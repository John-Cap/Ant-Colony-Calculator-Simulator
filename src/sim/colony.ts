// Headless ant colony: ants carry pebbles ("grains") between cells and work gates until the
// sum is laid out.
//
// The ants follow their procedure and nothing protects them from running out:
//  - pebbles come from one shared pile, first come, first served;
//  - each of the 24 values takes a memory row. A row has two flags, read by every ant:
//      Reserved  Read ready
//         -          -        free
//         x          -        being filled
//         x          x        holds a value
//         -          x        no longer needed: to be cleared, "Read ready" last
//    With `cleanup` off, rows keep their value until the sum is done.
// What an ant does when the pile or the table has run out is the `whenOut` setting.
//
// The only inputs to the arithmetic are pebbles lying in cells. A value becomes "known" on the
// blackboard by looking at the cell an ant filled, never by calculating it here.
import { Blackboard } from "../blackboard/blackboard.js";
import type { RowKey } from "../blackboard/types.js";
import { driverFor } from "../components/drivers.js";
import "../components/index.js";
import {
  calculatorBoard, gateId, inputCell, memoryRowId, outputCell, REPO_CELL,
} from "../config/calculator_board.js";
import { loadBoard } from "../config/loader.js";
import { parseKey, type Bit, type SymbolKey } from "../domain/symbols.js";
import { JobBoard } from "../engine/job_board.js";
import { BRENT_KUNG_4, type GateKind, type StrategyStep } from "../strategy/brent_kung4.js";
import type { Cell } from "../world/board.js";
import { buildIndex, type BoardIndex } from "../world/board_utils.js";
import type { Ant } from "./ant.js";
import {
  antName, cellName, formula, gateName, rowName, stepName, type LogEvent, type LogType,
} from "./colony_log.js";
import { walkStraight } from "./movement.js";

/**
 * "error":    the ant waits for a pebble or row. If the whole colony ends up waiting, the run
 *             fails with "out of memory" / "out of pebbles".
 * "carry-on": the ant shrugs. No pebble: it leaves the cell empty, which reads as 0.
 *             No free row: it overwrites the oldest one. The run always ends, maybe wrongly.
 */
export type WhenOut = "error" | "carry-on";

export interface ColonyConfig {
  a: number;              // 0..15
  b: number;              // 0..15
  c0?: Bit;
  ants?: number;
  grains?: number;        // total pebbles in existence
  memoryRows?: number;
  gatesPerKind?: number;
  speed?: number;         // average ant speed, board units per tick
  speedSpread?: number;   // each ant is up to this much faster or slower, e.g. 0.15 = 15%
  seed?: number;          // which random colony: same seed, same ant speeds, same run
  whenOut?: WhenOut;
  cleanup?: boolean;      // clear rows whose value has been read for the last time
}

export const DEFAULTS = {
  c0: 0 as Bit, ants: 6, grains: 250, memoryRows: 24, gatesPerKind: 1, speed: 20, speedSpread: 0.15, seed: 1,
  whenOut: "error" as WhenOut, cleanup: true,
};

export interface ColonyResult {
  status: "done" | "error";
  error?: string;
  sum?: number;                          // read from the output cells, right or wrong; only when done
  values: Record<SymbolKey, Bit>;        // every value, as it was when an ant announced it
  /** carry-on: reads of a value whose row had been overwritten by `found`, or cleared. */
  lostReads: Array<{ wanted: SymbolKey; found?: SymbolKey }>;
  antSpeeds: number[];                   // Ant 1, Ant 2, ...
  ticks: number;                         // until the last output bit was settled, or the colony got stuck
  stats: {
    jobs: number;
    distance: number;
    peakGrainsOut: number;               // most pebbles away from the pile at once
    rowsTaken: number;                   // times a free row was taken
    peakRows: number;                    // most rows not free at once
    rowsCleared: number;
    waitedForRow: number;                // ant-ticks spent waiting for a free row
    utilization: number;                 // share of ant-ticks spent on a job (waiting included)
    pebblesMissed: number;               // carry-on: times an ant went on without a pebble
    rowsOverwritten: number;             // carry-on: times a row was taken from an earlier value
  };
}

// ---- Actions and jobs: a job is a strictly serial list of actions done by one ant ----
type Action =
  | { do: "goto"; cell: Cell }
  | { do: "pick"; cell: Cell }
  | { do: "drop"; cell: Cell }
  | { do: "inspect"; cell: Cell; key: SymbolKey; ifGrain: Action[] }       // read a value, then maybe act
  | { do: "operate"; gate: string; ifPass: Action[]; ifBlocked: Action[]; then: () => void }
  | { do: "findRow"; taken: (row: Row) => void }                           // look for a free row
  | { do: "takeRow"; row: Row; overwrite: boolean; taken: (row: Row) => void };

interface NewJob { label: string; actions: Action[]; }
interface ColonyJob extends NewJob { id: number; step: string; onDone: () => void; }
interface Worker { ant: Ant; at: Cell; job?: ColonyJob | undefined; heading?: Action | undefined; waitingFor?: "pebble" | "row" | undefined; }

type ComputeStep = Extract<StrategyStep, { kind: "compute" }>;
interface Row { id: string; cells: Map<string, Cell>; owner?: SymbolKey; takenAt: number; clearing: boolean; }

/** A compute step that has its memory row. */
interface Started { step: ComputeStep; row: Row; labelled: boolean; computed: boolean; }

const GATE_INPUTS = ["inA", "inB", "inC"];

class Colony {
  private readonly idx: BoardIndex;
  private readonly bb = new Blackboard();
  private readonly jobs = new JobBoard<ColonyJob>();
  private readonly workers: Worker[];
  private readonly pile: Cell;
  private readonly allCells: Cell[];
  private readonly rows: Row[];
  private readonly freeGates = new Map<GateKind, string[]>();

  private locked: StrategyStep[] = [...BRENT_KUNG_4];       // steps whose operands are not known yet
  private readonly atGate: Started[] = [];                  // steps waiting for a gate
  private readonly sourceOf = new Map<SymbolKey, Cell>();   // cell whose pebble means "1"
  private readonly values: Record<SymbolKey, Bit> = {};
  private readonly lostReads: ColonyResult["lostReads"] = [];
  private readonly rowOf = new Map<SymbolKey, Row>();
  private readonly readsLeft = new Map<SymbolKey, number>();

  private takeCount = 0;
  private outputsLeft = this.locked.filter(s => s.kind === "output").length;
  private answerTick = 0;
  private tick = 0;
  private busy = 0;
  private stats = {
    jobs: 0, distance: 0, peakGrainsOut: 0, rowsTaken: 0, peakRows: 0, rowsCleared: 0, waitedForRow: 0, pebblesMissed: 0, rowsOverwritten: 0,
  };

  constructor(private readonly cfg: Required<ColonyConfig>, private readonly onEvent?: (e: LogEvent) => void) {
    this.idx = buildIndex(loadBoard(calculatorBoard(cfg)));
    this.allCells = [...this.idx.cells.values()];
    this.pile = this.idx.findCell(REPO_CELL);
    this.pile.occupancy = cfg.grains;
    this.rows = Array.from({ length: cfg.memoryRows }, (_, r) => {
      const comp = this.idx.findComponent(memoryRowId(r));
      return { id: comp.id, cells: new Map(comp.cells.map(c => [c.tags[0]!, c])), takenAt: 0, clearing: false };
    });
    for (const s of this.locked) {
      for (const k of s.kind === "output" ? [s.source] : s.operands) this.readsLeft.set(k, (this.readsLeft.get(k) ?? 0) + 1);
    }
    for (const kind of ["GateXOR", "GateAND", "GateORAND"] as const) {
      this.freeGates.set(kind, Array.from({ length: cfg.gatesPerKind }, (_, n) => gateId(kind, n)));
    }
    const random = seededRandom(cfg.seed);
    this.workers = Array.from({ length: cfg.ants }, (_, i) => ({
      ant: { id: antName(i), pos: { ...this.pile.dock }, speed: cfg.speed * (1 + cfg.speedSpread * (2 * random() - 1)), state: "idle" }, at: this.pile,
    }));
  }

  run(): ColonyResult {
    this.layOut("C0", this.cfg.c0, ["C0"]);
    this.layOut("A", this.cfg.a, ["A0", "A1", "A2", "A3"]);
    this.layOut("B", this.cfg.b, ["B0", "B1", "B2", "B3"]);

    for (;;) {
      this.unlockSteps();
      this.fillGates();
      for (const w of this.workers) {
        if (w.job) continue;
        w.job = this.jobs.take();
        if (!w.job) {
          if (w.ant.state !== "idle") this.onEvent?.({ tick: this.tick, type: "idle", ant: w.ant.id, text: "has nothing to do", cell: w.at.id });
          w.ant.state = "idle";
          continue;
        }
        this.logAnt(w, "take-job", `takes job ${w.job.id}: ${w.job.label}`);
      }
      if (this.workers.every(w => !w.job)) {
        if (this.outputsLeft) throw new Error("colony went idle with work left");
        return this.result();
      }
      this.tick++;
      let moved = false;
      for (const w of this.workers) if (this.act(w)) moved = true;
      this.countGrains();
      // Only ants change the board, so if none of them could do anything, none ever will.
      if (!moved) return this.result(this.whyStuck());
    }
  }

  // ------------------------------ Steps -> jobs ------------------------------

  /** `keys` are the input cells for `value`, lowest bit first. */
  private layOut(name: string, value: number, keys: SymbolKey[]) {
    const step = `Lay out ${name}`;
    const ones = keys.filter((_, i) => (value >> i) & 1);
    this.log("step-start", step, `${name} = ${value}, binary ${value.toString(2).padStart(keys.length, "0")}: ` +
      (ones.length ? `a pebble is needed in ${ones.join(", ")}` : "no pebbles needed"));
    for (const k of keys) {
      this.sourceOf.set(k, this.idx.findCell(inputCell(k)));
      if (!ones.includes(k)) this.publish(k);      // an empty cell already means 0
    }
    let left = ones.length;
    if (!left) this.log("step-done", step, `${name} is laid out`);
    for (const k of ones) {
      this.post(step, { label: `place pebble in ${k}`, actions: this.fetchTo(this.sourceOf.get(k)!) }, () => {
        this.publish(k);
        if (--left === 0) this.log("step-done", step, `${name} is laid out`);
      });
    }
  }

  /** A step becomes available as soon as the values it works on are known. */
  private unlockSteps() {
    const ready = (s: StrategyStep) =>
      s.kind === "output" ? this.isKnown(s.source) : s.operands.every(k => this.isKnown(k));
    const unlocked = this.locked.filter(ready);
    if (!unlocked.length) return;
    this.locked = this.locked.filter(s => !unlocked.includes(s));
    for (const s of unlocked) if (s.kind === "output") this.startOutput(s); else this.startCompute(s);
  }

  private startOutput(s: Extract<StrategyStep, { kind: "output" }>) {
    const step = stepName(s);
    const out = this.idx.findCell(outputCell(s.bit));
    this.log("step-start", step, `${s.source} is known; copy it to output bit ${s.bit}`);
    this.post(step, { label: `copy ${s.source} to output bit ${s.bit}`, actions: this.copyGrain(s.source, out) }, () => {
      this.log("step-done", step, `output bit ${s.bit} shows ${out.occupancy}`);
      this.outputsLeft--;
      this.answerTick = this.tick;
    });
  }

  /** Fetch a pebble, find the first unreserved row, reserve it; then label it and queue at the gate. */
  private startCompute(step: ComputeStep) {
    const name = stepName(step);
    this.log("step-start", name, `${step.operands.join(", ")} known; ${formula(step)}`);
    let row!: Row;
    this.post(name, { label: `reserve a memory row for ${step.target}`, actions: [
      ...this.takeGrain(),
      { do: "goto", cell: this.rows[0]!.cells.get("Reserved")! },
      { do: "findRow", taken: r => { row = r; } },
    ] }, () => {
      if (row.owner) this.stats.rowsOverwritten++; else this.stats.rowsTaken++;
      row.owner = step.target;
      this.rowOf.set(step.target, row);
      this.stats.peakRows = Math.max(this.stats.peakRows, this.rows.filter(r => !isFree(r)).length);
      this.sourceOf.set(step.target, row.cells.get("Val")!);
      this.bb.setRowAllocated(rowKey(step.target), row.id);
      this.bb.setRowState(row.id, "Reserved");

      const leftovers = [...row.cells].filter(([role, c]) => role !== "Reserved" && c.occupancy > 0);
      this.postAll(name, leftovers.map(([, c]) => this.clearJob(c)), () => {
        const started: Started = { step, row, labelled: false, computed: false };
        this.atGate.push(started);
        this.postAll(name, labelRoles(step.target).map(role => this.placeJob(row.cells.get(role)!)), () => { started.labelled = true; this.finishRow(started); });
      });
    });
  }

  /** A gate holds one calculation at a time: load inputs, operate, clear, hand over. */
  private fillGates() {
    for (let i = 0; i < this.atGate.length; ) {
      const started = this.atGate[i]!;
      const { step, row } = started;
      const gates = this.freeGates.get(step.gate)!;
      if (!gates.length) { i++; continue; }
      this.atGate.splice(i, 1);
      const gate = gates.shift()!;
      const inputs = step.operands.map((_, n) => this.idx.findCell(`${gate}/${GATE_INPUTS[n]}`));
      const pin = this.idx.findCell(`${gate}/pin`);
      const val = row.cells.get("Val")!;
      const name = stepName(step);

      this.log("gate-taken", name, `the ${gateName(gate)} is free; load ${step.operands.join(", ")}`, pin.id);
      this.postAll(name, step.operands.map((k, n) => ({
        label: `load ${k} into ${cellName(inputs[n]!.id)}`, actions: this.copyGrain(k, inputs[n]!),
      })), () => {
        // The ant tries to walk its own pebble through; if it gets out, that pebble is the result.
        this.post(name, { label: `operate the ${gateName(gate)} for ${step.target}`, actions: [
          ...this.takeGrain(), { do: "goto", cell: pin },
          { do: "operate", gate,
            ifPass: [{ do: "goto", cell: val }, { do: "drop", cell: val }],
            ifBlocked: this.returnGrain(),
            then: () => this.postAll(
              name, inputs.filter(c => c.occupancy > 0).map(c => this.clearJob(c)),
              () => { gates.push(gate); this.log("gate-free", name, `the ${gateName(gate)} is empty again`, pin.id); },
            ) },
        ] }, () => { started.computed = true; this.finishRow(started); });
      });
    }
  }

  private finishRow({ step, row, labelled, computed }: Started) {
    if (!labelled || !computed) return;
    this.post(stepName(step), this.placeJob(row.cells.get("Ready")!), () => {
      this.bb.setRowState(row.id, "Ready");
      this.publish(step.target);
      this.log("step-done", stepName(step), `${rowName(row.id)} is read ready: ${step.target} = ${this.values[step.target]}`);
    });
  }

  // ------------------------------ Clearing rows ------------------------------

  /** An ant has read `key`. If nobody needs it any more, its row gives up the Reserved pebble. */
  private doneReading(key: SymbolKey) {
    const left = this.readsLeft.get(key)! - 1;
    this.readsLeft.set(key, left);
    const row = this.rowOf.get(key);
    if (!this.cfg.cleanup || left > 0 || row?.owner !== key) return;       // an input, or overwritten since
    const reserved = row.cells.get("Reserved")!;
    this.post(`Clear ${rowName(row.id)}`, {
      label: `${key} is no longer needed: remove 'Reserved' from ${rowName(row.id)}`, actions: this.emptyCell(reserved),
    }, () => this.clearIfDone(row));
  }

  /** Read ready but not Reserved: any ant that sees this puts the row up for clearing. */
  private clearIfDone(row: Row) {
    if (!this.cfg.cleanup || row.clearing || has(row, "Reserved") || !has(row, "Ready")) return;
    row.clearing = true;
    const step = `Clear ${rowName(row.id)}`;
    this.bb.setRowState(row.id, "Clearing");
    this.log("row-clearing", step, `${rowName(row.id)} is read ready but not reserved: clear it`);
    const rest = [...row.cells].filter(([role, c]) => role !== "Ready" && c.occupancy > 0);
    this.postAll(step, rest.map(([, c]) => this.clearJob(c)), () => {
      this.post(step, this.clearJob(row.cells.get("Ready")!), () => { row.clearing = false; });
    });
  }

  /** Lifting "Read ready" off an unreserved row is what makes it free, that very tick. */
  private freeIfCleared(lifted: Cell) {
    const row = this.rows.find(r => r.cells.get("Ready") === lifted);
    if (!row || !isFree(row)) return;
    row.clearing = false;
    delete row.owner;
    this.stats.rowsCleared++;
    this.bb.setRowState(row.id, "Free");
    this.log("row-free", `Clear ${rowName(row.id)}`, `${rowName(row.id)} is free again`);
  }

  // ------------------------------ Job helpers ------------------------------

  private takeGrain = (): Action[] => [{ do: "goto", cell: this.pile }, { do: "pick", cell: this.pile }];
  private returnGrain = (): Action[] => [{ do: "goto", cell: this.pile }, { do: "drop", cell: this.pile }];
  private fetchTo = (cell: Cell): Action[] => [...this.takeGrain(), { do: "goto", cell }, { do: "drop", cell }];
  private emptyCell = (cell: Cell): Action[] => [{ do: "goto", cell }, { do: "pick", cell }, ...this.returnGrain()];
  /** Look at a known value; if there is a pebble, put one in `to` as well. */
  private copyGrain = (key: SymbolKey, to: Cell): Action[] => {
    const cell = this.sourceOf.get(key)!;
    return [{ do: "goto", cell }, { do: "inspect", cell, key, ifGrain: this.fetchTo(to) }];
  };
  private placeJob = (cell: Cell): NewJob => ({ label: `place pebble in ${cellName(cell.id)}`, actions: this.fetchTo(cell) });
  private clearJob = (cell: Cell): NewJob => ({ label: `clear ${cellName(cell.id)}`, actions: this.emptyCell(cell) });

  private post(step: string, job: NewJob, onDone: () => void) {
    this.jobs.enqueue({ ...job, id: ++this.stats.jobs, step, onDone });
  }

  /** Post jobs that may run in parallel; `onAll` fires when the last one completes. */
  private postAll(step: string, list: NewJob[], onAll: () => void) {
    let left = list.length;
    if (!left) return onAll();
    for (const j of list) this.post(step, j, () => { if (--left === 0) onAll(); });
  }

  // ------------------------------ Ants ------------------------------

  /** One tick of one ant: walk a stretch, or do one thing. False if it is idle or has to wait. */
  private act(w: Worker): boolean {
    const { ant, job } = w;
    if (!job) return false;
    this.busy++;
    const action = job.actions[0]!;
    ant.state = action.do === "goto" ? "moving" : "working";

    if (action.do === "goto") {
      if (w.heading !== action && w.at !== action.cell) {
        w.heading = action;
        this.logAnt(w, "walk", `is heading to ${cellName(action.cell.id)}`, action.cell);
      }
      const from = ant.pos;
      walkStraight.move(ant, action.cell.dock);
      this.stats.distance += Math.hypot(ant.pos.x - from.x, ant.pos.y - from.y);
      if (ant.pos.x !== action.cell.dock.x || ant.pos.y !== action.cell.dock.y) return true;
      w.at = action.cell;
    }
    const next = this.perform(w, action);
    if (next === "pebble" || next === "row") {
      if (!w.waitingFor) {
        this.logAnt(w, "wait", next === "row" ? `finds no free row and waits` : "finds the pile empty and waits");
      }
      w.waitingFor = next;
      if (next === "row") this.stats.waitedForRow++;
      return false;
    }
    w.waitingFor = undefined;

    job.actions.splice(0, 1, ...next);
    if (job.actions.length === 0) {
      w.job = undefined;
      job.onDone();
    }
    return true;
  }

  /** Do the action. Returns the extra actions it leads to, or what the ant has to wait for. */
  private perform(w: Worker, action: Action): Action[] | "pebble" | "row" {
    const { ant } = w;
    const carryOn = this.cfg.whenOut === "carry-on";
    switch (action.do) {
      case "goto":
        return [];

      case "pick":
        if (ant.carrying) throw new Error(`${ant.id} already carries a pebble`);
        if (action.cell.occupancy === 0) {
          if (!carryOn) {
            if (action.cell === this.pile) return "pebble";
            throw new Error(`nothing to pick up at ${action.cell.id}`);
          }
          if (action.cell === this.pile) {
            this.stats.pebblesMissed++;
            this.logAnt(w, "no-pebble", "finds the pile empty and goes on without a pebble");
          }
          return [];
        }
        action.cell.occupancy--;
        ant.carrying = "pebble";
        this.logAnt(w, "pick", action.cell === this.pile
          ? `takes a pebble from the pile (${this.pile.occupancy} left)`
          : `lifts the pebble out of ${cellName(action.cell.id)}`);
        this.freeIfCleared(action.cell);
        return [];

      case "drop":
        return this.dropAt(w, action.cell);

      case "inspect": {
        const bit = action.cell.occupancy;
        const row = this.rowOf.get(action.key);    // none for an input
        if (row && row.owner !== action.key) {
          this.lostReads.push({ wanted: action.key, ...(row.owner && { found: row.owner }) });
          this.logAnt(w, "lost-value", `wants ${action.key}, but its row ${row.owner ? `now holds ${row.owner}` : "has been cleared"}; reads ${bit}`);
        } else {
          this.logAnt(w, "read", `looks at ${cellName(action.cell.id)}: ${bit ? "pebble" : "empty"}, so ${action.key} = ${bit}`);
        }
        this.doneReading(action.key);
        return bit ? action.ifGrain : [];
      }

      case "operate": {
        const gate = this.idx.findComponent(action.gate);
        const passed = driverFor(gate.kind).evaluate!(gate).out === 1;
        const loaded = gate.cells.filter(c => c.tags[0] !== "pin").map(c => c.occupancy).join(", ");
        this.logAnt(w, "gate", `tries the ${gateName(action.gate)} loaded with ${loaded}: ` + (!passed ? "blocked, so 0"
          : ant.carrying ? "gets through, so 1" : "gets through, but has no pebble to record the 1"));
        action.then();
        return passed ? action.ifPass : action.ifBlocked;
      }

      case "findRow": {
        for (const r of this.rows) this.clearIfDone(r);
        const free = this.rows.find(isFree);
        if (!free && !carryOn) return "row";
        const row = free ?? this.oldestRow();
        if (free) this.logAnt(w, "find-row", `finds ${rowName(row.id)} free`);
        else this.logAnt(w, "overwrite", `finds no free row and overwrites ${rowName(row.id)}, which held ${row.owner ?? "nothing"}`);
        return [
          { do: "goto", cell: row.cells.get("Reserved")! },
          { do: "takeRow", row, overwrite: !free, taken: action.taken },
        ];
      }

      case "takeRow": {
        const reserved = action.row.cells.get("Reserved")!;
        // Another ant may have reserved it while this one was walking over: look again.
        if (!isFree(action.row) && !action.overwrite) {
          this.logAnt(w, "find-row", `sees ${rowName(action.row.id)} was just taken by another ant and looks again`);
          return [{ do: "findRow", taken: action.taken }];
        }
        if (!action.overwrite) action.row.takenAt = ++this.takeCount;
        action.taken(action.row);
        return this.dropAt(w, reserved);         // same tick, so nobody can get in between
      }
    }
  }

  /** The row taken longest ago, leaving rows that are being cleared alone if possible. */
  private oldestRow(): Row {
    const settled = this.rows.filter(r => !r.clearing);
    const row = (settled.length ? settled : this.rows).reduce((x, y) => y.takenAt < x.takenAt ? y : x);
    row.takenAt = ++this.takeCount;                // so the next ant picks another one
    return row;
  }

  private dropAt(w: Worker, cell: Cell): Action[] {
    const { ant } = w;
    const carryOn = this.cfg.whenOut === "carry-on";
    if (!ant.carrying) {
      if (!carryOn) throw new Error(`${ant.id} has nothing to drop at ${cell.id}`);
      return [];
    }
    if (cell.occupancy >= cell.capacity) {
      if (!carryOn) throw new Error(`${cell.id} is full`);
      this.logAnt(w, "cell-full", `finds a pebble already in ${cellName(cell.id)} and takes its own back`);
      return this.returnGrain();                   // two values ended up sharing a row
    }
    cell.occupancy++;
    delete ant.carrying;
    this.logAnt(w, "drop", cell === this.pile
      ? `puts the pebble back on the pile (${cell.occupancy} there)`
      : `puts the pebble in ${cellName(cell.id)}`);
    return [];
  }

  private whyStuck(): string {
    const waiting = (what: "pebble" | "row") => this.workers.filter(w => w.waitingFor === what);
    const forRow = waiting("row"), forPebble = waiting("pebble");
    const list = (ws: Worker[]) => ws.map(w => w.job!.label).join(", ");
    return [
      forRow.length && `out of memory: none of the ${this.rows.length} rows is free (${list(forRow)})`,
      forPebble.length && `out of pebbles: all ${this.cfg.grains} are in use (${list(forPebble)})`,
      this.jobs.length && `no ant is left for the other ${this.jobs.length} jobs`,
    ].filter(Boolean).join("; ");
  }

  // ------------------------------ Log ------------------------------

  private log(type: LogType, step: string, text: string, cell?: string) {
    this.onEvent?.({ tick: this.tick, type, step, text, ...(cell && { cell }) });
  }
  private logAnt(w: Worker, type: LogType, text: string, cell = w.at) {
    if (!this.onEvent) return;
    const { step, id } = w.job!;
    this.onEvent({ tick: this.tick, type, ant: w.ant.id, step, job: id, text, cell: cell.id });
  }

  /** Pebbles are never created or destroyed, whatever goes wrong with the sum. */
  private countGrains() {
    let total = 0;
    for (const c of this.allCells) total += c.occupancy;
    for (const w of this.workers) if (w.ant.carrying) total++;
    if (total !== this.cfg.grains) throw new Error(`pebble count changed: ${total} != ${this.cfg.grains}`);
    this.stats.peakGrainsOut = Math.max(this.stats.peakGrainsOut, total - this.pile.occupancy);
  }

  // ------------------------------ Blackboard ------------------------------

  /** Read the finished cell and announce its value. */
  private publish(key: SymbolKey) {
    const bit: Bit = this.sourceOf.get(key)!.occupancy > 0 ? 1 : 0;
    const { kind, idx, span } = parseKey(key);
    if (span) this.bb.setKnownPrefix(kind as "G" | "P", { hi: span[0], lo: span[1] }, bit);
    else this.bb.setKnownVar(kind, idx!, bit);
    this.values[key] = bit;
  }

  private isKnown(key: SymbolKey): boolean {
    const { kind, idx, span } = parseKey(key);
    return span
      ? this.bb.isKnownPrefix(kind as "G" | "P", { hi: span[0], lo: span[1] })
      : this.bb.isKnownVar(kind, idx!);
  }

  private result(error?: string): ColonyResult {
    const base = {
      values: this.values,
      lostReads: this.lostReads,
      antSpeeds: this.workers.map(w => w.ant.speed),
      ticks: error === undefined ? this.answerTick : this.tick,
      stats: {
        ...this.stats,
        distance: Math.round(this.stats.distance),
        utilization: this.tick ? this.busy / (this.tick * this.cfg.ants) : 0,
      },
    };
    if (error !== undefined) {
      this.log("stuck", "", `nobody can go on: ${error}`);
      return { status: "error", error, ...base };
    }
    const bits = [4, 3, 2, 1, 0].map(i => this.idx.findCell(outputCell(i)).occupancy).join("");
    const sum = parseInt(bits, 2);
    this.log("finish", "", `all ants idle; the output cells show ${bits}, so the answer is ${sum}`);
    return { status: "done", sum, ...base };
  }
}

/** Small repeatable random generator (mulberry32), 0 <= x < 1. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const has = (row: Row, role: string) => row.cells.get(role)!.occupancy > 0;
const isFree = (row: Row) => !has(row, "Reserved") && !has(row, "Ready");

/** Row columns to tick for a symbol, e.g. G[2:0] -> G, i2, i0. */
function labelRoles(key: SymbolKey): string[] {
  const { kind, idx, span } = parseKey(key);
  return [kind, ...(span ?? [idx!]).map(i => `i${i}`)];
}

function rowKey(key: SymbolKey): RowKey {
  const { kind, idx, span } = parseKey(key);
  if (kind === "G" || kind === "P") return { kind, span: span ? { hi: span[0], lo: span[1] } : { hi: idx!, lo: idx! } };
  if (kind === "C" || kind === "S") return { kind, index: idx! };
  throw new Error(`${key} is an input, not a memory row`);
}

/** `onEvent` receives everything visible on the board as it happens; it does not affect the run. */
export function runColony(config: ColonyConfig, onEvent?: (e: LogEvent) => void): ColonyResult {
  const cfg = { ...DEFAULTS, ...config };
  const need = (name: "a" | "b" | "c0" | "ants" | "grains" | "memoryRows" | "gatesPerKind" | "seed", min: number, max = Infinity) => {
    const v = cfg[name];
    if (!Number.isInteger(v) || v < min || v > max) {
      throw new RangeError(`${name} must be a whole number ${max === Infinity ? `>= ${min}` : `from ${min} to ${max}`}, got ${v}`);
    }
  };
  need("a", 0, 15); need("b", 0, 15); need("c0", 0, 1);
  need("ants", 1); need("grains", 0); need("memoryRows", 1); need("gatesPerKind", 1); need("seed", 0);
  if (!(cfg.speed > 0)) throw new RangeError(`speed must be > 0, got ${cfg.speed}`);
  if (!(cfg.speedSpread >= 0 && cfg.speedSpread < 1)) throw new RangeError(`speedSpread must be from 0 up to 1, got ${cfg.speedSpread}`);
  if (cfg.whenOut !== "error" && cfg.whenOut !== "carry-on") {
    throw new RangeError(`whenOut must be "error" or "carry-on", got ${String(cfg.whenOut)}`);
  }
  return new Colony(cfg, onEvent).run();
}
