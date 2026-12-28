// Headless ant colony: ants carry pebbles ("grains") between cells and work gates until the
// sum is laid out.
//
// The colony lives on between sums. Its board, ants, pebbles and clock stay; it is
//   ready -> working (a sum came in) -> tidying (right, wrong, failed or called off) -> ready ...
// While tidying, the ants have dropped whatever they were doing and carry every pebble back to the
// store. Only then can the next sum come in.
//
// The ants follow their procedure and nothing protects them from running out:
//  - pebbles come from one shared store, first come, first served;
//  - each of the 24 values takes a memory row. A row has two flags, read by every ant:
//      Reserved  Read ready
//         -          -        free
//         x          -        being filled
//         x          x        holds a value
//         -          x        no longer needed: to be cleared, "Read ready" last
//    With `cleanup` off, rows keep their value until the sum is done.
// What an ant does when the store or the table has run out is the `whenOut` setting.
//
// Ants can die. What was left of a dead ant's job goes back on the job board for the next free ant.
// Any pebble lying somewhere without purpose is marked for collection and taken back to the store:
// one dropped by a dying ant, or one left in a memory row that nobody needs.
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
import type { Rect, Vec2 } from "../world/geometry.js";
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

export interface Sum {
  a: number;              // 0..15
  b: number;              // 0..15
  c0?: Bit;
}

export type ColonyConfig = ColonySettings & Sum;

export type Phase = "ready" | "working" | "tidying" | "dead";

export interface ColonySettings {
  ants?: number;
  grains?: number;        // total pebbles in existence
  memoryRows?: number;
  gatesPerKind?: number;
  speed?: number;         // average ant speed, board units per tick
  speedSpread?: number;   // each ant is up to this much faster or slower, e.g. 0.15 = 15%
  seed?: number;          // which random colony: same seed, same ant speeds, same run
  deathRisk?: number;     // chance that an ant dies within any 1000 ticks, 0 up to 1
  kills?: Array<{ ant: number; tick: number }>;    // certain deaths; ant 1 is "Ant 1"
  whenOut?: WhenOut;
  cleanup?: boolean;      // clear rows whose value has been read for the last time
}

export const DEFAULTS = {
  ants: 6, grains: 250, memoryRows: 24, gatesPerKind: 1, speed: 20, speedSpread: 0.15, seed: 1, deathRisk: 0,
  kills: [] as Array<{ ant: number; tick: number }>,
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
    peakGrainsOut: number;               // most pebbles away from the store at once
    rowsTaken: number;                   // times a free row was taken
    peakRows: number;                    // most rows not free at once
    rowsCleared: number;
    waitedForRow: number;                // ant-ticks spent waiting for a free row
    utilization: number;                 // share of ant-ticks spent on a job (waiting included)
    antsDied: number;
    jobsRedone: number;                  // jobs a dead ant left unfinished
    pebblesMissed: number;               // carry-on: times an ant went on without a pebble
    rowsOverwritten: number;             // carry-on: times a row was taken from an earlier value
  };
}

// ---- Actions and jobs: a job is a strictly serial list of actions done by one ant ----
type Action =
  | { do: "goto"; cell: Cell }
  | { do: "pick"; cell: Cell; onlyIf?: () => boolean }
  | { do: "drop"; cell: Cell }
  | { do: "inspect"; cell: Cell; key: SymbolKey; ifGrain: Action[] }       // read a value, then maybe act
  | { do: "operate"; gate: string; val: Cell; ifPass: Action[]; ifBlocked: Action[]; then: () => void }
  | { do: "findRow"; taken: (row: Row) => void }                           // look for a free row
  | { do: "takeRow"; row: Row; overwrite: boolean; taken: (row: Row) => void };

interface NewJob { label: string; actions: Action[]; }
/** `left` is what another ant would still have to do if this one died now. */
interface ColonyJob extends NewJob { id: number; step: string; onDone: () => void; left: NewJob; redo?: boolean; }
interface Stroll { to: Vec2; speed: number; }
interface Pause { until: number; nextLook: number; }
/** `at` is unset once an idle ant has wandered off. */
interface Worker { ant: Ant; at?: Cell | undefined; idling?: Stroll | Pause | undefined; facing: number; diesAt: number; dead?: boolean; job?: ColonyJob | undefined; heading?: Action | undefined; waitingFor?: "pebble" | "row" | undefined; }

type ComputeStep = Extract<StrategyStep, { kind: "compute" }>;
interface Row { id: string; cells: Map<string, Cell>; owner?: SymbolKey; takenAt: number; clearing: boolean; }

/** A compute step that has its memory row. */
interface Started { step: ComputeStep; row: Row; labelled: boolean; computed: boolean; }

/**
 * What idle ants do. A stroll goes at most `reach` far, at a pace (a share of the ant's own speed)
 * that differs each time. Pauses and the looks within them are in ticks; `turn` is in radians.
 */
const IDLE = { reach: 90, pace: [0.07, 0.17], pauseChance: 0.6, pause: [25, 110], look: [8, 30], turn: 1.2 } as const;
const GATE_INPUTS = ["inA", "inB", "inC"];

export class Colony {
  phase: Phase = "ready";
  tick = 0;
  /** How the latest sum ended; unset while it is being worked out or if it was called off. */
  outcome: ColonyResult | undefined;

  private readonly cfg: Required<ColonySettings>;
  private readonly idx: BoardIndex;
  private readonly workers: Worker[];
  private readonly pile: Cell;
  private readonly allCells: Cell[];
  private readonly rows: Row[];
  private readonly whim: () => number;             // where idle ants stroll to
  private readonly size: Vec2;
  private stopDue = false;                         // the sum is over: drop everything at the next tick

  // ---- Everything below belongs to one sum; see forget() ----
  private bb!: Blackboard;
  private jobs!: JobBoard<ColonyJob>;
  private freeGates!: Map<GateKind, string[]>;
  private locked!: StrategyStep[];                 // steps whose operands are not known yet
  private atGate!: Started[];                      // steps waiting for a gate
  private sourceOf!: Map<SymbolKey, Cell>;         // cell whose pebble means "1"
  private values!: Record<SymbolKey, Bit>;
  private lostReads!: ColonyResult["lostReads"];
  private marked!: Set<Cell>;                      // stray pebbles waiting to be collected
  private rowOf!: Map<SymbolKey, Row>;
  private readsLeft!: Map<SymbolKey, number>;
  private takeCount!: number;
  private outputsLeft!: number;
  private startTick!: number;
  private busy!: number;
  private stats!: Omit<ColonyResult["stats"], "utilization">;

  constructor(settings: ColonySettings, private readonly onEvent?: (e: LogEvent) => void) {
    const cfg = this.cfg = checkSettings(settings);
    const board = loadBoard(calculatorBoard(cfg));
    this.idx = buildIndex(board);
    const corner = (f: (r: Rect) => number) => Math.max(...board.sectors.map(s => f(s.bounds)));
    this.size = { x: corner(r => r.x + r.w), y: corner(r => r.y + r.h) };
    this.whim = seededRandom(cfg.seed ^ 0x3a11);
    this.allCells = [...this.idx.cells.values()];
    this.pile = this.idx.findCell(REPO_CELL);
    this.pile.occupancy = cfg.grains;
    this.rows = Array.from({ length: cfg.memoryRows }, (_, r) => {
      const comp = this.idx.findComponent(memoryRowId(r));
      return { id: comp.id, cells: new Map(comp.cells.map(c => [c.tags[0]!, c])), takenAt: 0, clearing: false };
    });
    this.forget();
    const random = seededRandom(cfg.seed), fate = seededRandom(cfg.seed ^ 0x5eed);
    const lifespan = () => cfg.deathRisk ? Math.ceil(1000 * Math.log(1 - fate()) / Math.log(1 - cfg.deathRisk)) : Infinity;
    this.workers = Array.from({ length: cfg.ants }, (_, i) => ({
      ant: { id: antName(i), pos: { ...this.pile.dock }, speed: cfg.speed * (1 + cfg.speedSpread * (2 * random() - 1)), state: "idle" }, at: this.pile, facing: -Math.PI / 2,
      diesAt: Math.max(1, Math.min(lifespan(), ...cfg.kills.filter(k => k.ant === i + 1).map(k => k.tick))),
    }));
  }

  get antSpeeds(): number[] { return this.workers.map(w => w.ant.speed); }

  /** Give the colony a sum. Only possible when it is ready: every pebble in the store. */
  start({ a, b, c0 = 0 }: Sum) {
    needWhole("a", a, 0, 15); needWhole("b", b, 0, 15); needWhole("c0", c0, 0, 1);
    if (this.phase !== "ready") throw new Error(`the colony is ${this.phase}, not ready for a sum`);
    this.forget();
    this.phase = "working";
    this.outcome = undefined;
    this.onEvent?.({ tick: this.tick, type: "sum", text: `a new sum: ${a} + ${b}${c0 ? " + 1" : ""}`, sum: { a, b, c0 } });
    this.layOut("C0", c0, ["C0"]);
    this.layOut("A", a, ["A0", "A1", "A2", "A3"]);
    this.layOut("B", b, ["B0", "B1", "B2", "B3"]);
  }

  /** Call the current sum off. */
  cancel() {
    if (this.phase !== "working") return;
    this.log("cancel", "", "the sum is called off");
    this.phase = "tidying";
    this.stopDue = true;
  }

  /** Ant `n` (1 is "Ant 1") dies at the next tick. */
  kill(n: number) {
    needWhole("ant", n, 1, this.workers.length);
    this.workers[n - 1]!.diesAt = this.tick + 1;
  }

  /** One tick of life. */
  step() {
    if (this.stopDue) this.dropEverything();
    if (this.phase === "working") { this.unlockSteps(); this.fillGates(); }
    this.handOutJobs();

    this.tick++;
    let moved = false;
    for (const w of this.workers) {
      if (w.dead) continue;
      if (this.tick >= w.diesAt) { this.die(w); moved = true; }
      else if (this.act(w)) moved = true;
    }
    this.countGrains();

    const allDead = this.workers.every(w => w.dead);
    if (this.phase === "working") {
      if (!this.outputsLeft) this.decide();
      else if (allDead) this.decide(`all ants are dead, with ${this.jobs.length} jobs on the board`);
      // Only ants change the board, so if none of them could do anything, none ever will.
      else if (!moved) this.decide(this.whyStuck());
    } else if (this.phase === "tidying" && !this.stopDue && !this.jobs.length && this.workers.every(w => !w.job)) {
      if (!allDead && this.pile.occupancy !== this.cfg.grains) throw new Error("tidied up, but pebbles are missing from the store");
      if (this.pile.occupancy === this.cfg.grains) {
        this.phase = "ready";
        this.log("ready", "", "every pebble is back in the store: ready for the next sum");
      }
    }
    if (allDead && this.phase !== "dead") {
      this.phase = "dead";
      this.stopDue = false;
      this.log("all-dead", "", "all ants are dead");
    }
  }

  private handOutJobs() {
    for (const w of this.workers) {
      if (w.job || w.dead) continue;
      w.job = this.jobs.take();
      if (!w.job) {
        if (w.ant.state !== "idle") this.onEvent?.({ tick: this.tick, type: "idle", ant: w.ant.id, text: "has nothing to do" });
        w.ant.state = "idle";
        continue;
      }
      this.logAnt(w, "take-job", `takes ${w.job.redo ? "over " : ""}job ${w.job.id}: ${w.job.label}`);
    }
  }

  /** The sum has come to an end, one way or the other. */
  private decide(error?: string) {
    this.outcome = this.result(error);
    this.phase = "tidying";
    this.stopDue = true;
  }

  /** All ants stop what they are doing, and every pebble has to go back to the store. */
  private dropEverything() {
    this.stopDue = false;
    this.log("tidy", "Tidy up", `the ants drop what they were doing; ${this.cfg.grains - this.pile.occupancy} pebbles go back to the store`);
    this.forget();
    for (const w of this.workers) {
      if (w.dead) continue;
      w.job = w.waitingFor = w.heading = undefined;
      if (w.at && (w.ant.pos.x !== w.at.dock.x || w.ant.pos.y !== w.at.dock.y)) w.at = undefined;     // was on its way
      if (!w.ant.carrying) continue;
      // Its own pebble. Should it die on the way, the pebble falls and is collected like any other.
      const label = "bring its pebble back to the store";
      w.job = { id: ++this.stats.jobs, step: "Tidy up", label, actions: this.returnGrain(), onDone: () => {}, left: { label, actions: [] } };
      this.logAnt(w, "take-job", `takes job ${w.job.id}: ${label}`);
    }
    for (const c of this.allCells) if (c !== this.pile && c.occupancy) this.post("Tidy up", this.clearJob(c), () => {});
  }

  /** A clean slate for the next sum. Pebbles and ants stay where they are. */
  private forget() {
    this.bb = new Blackboard();
    this.jobs = new JobBoard<ColonyJob>();
    this.freeGates = new Map((["GateXOR", "GateAND", "GateORAND"] as const).map(kind =>
      [kind, Array.from({ length: this.cfg.gatesPerKind }, (_, n) => gateId(kind, n))]));
    for (const r of this.rows) { delete r.owner; r.takenAt = 0; r.clearing = false; }
    this.locked = [...BRENT_KUNG_4];
    this.atGate = [];
    this.sourceOf = new Map();
    this.values = {};
    this.lostReads = [];
    this.marked = new Set();
    this.rowOf = new Map();
    this.readsLeft = new Map();
    for (const s of this.locked) {
      for (const k of s.kind === "output" ? [s.source] : s.operands) this.readsLeft.set(k, (this.readsLeft.get(k) ?? 0) + 1);
    }
    this.takeCount = 0;
    this.outputsLeft = this.locked.filter(s => s.kind === "output").length;
    this.startTick = this.tick;
    this.busy = 0;
    this.stats = {
      jobs: 0, distance: 0, peakGrainsOut: 0, rowsTaken: 0, peakRows: 0, rowsCleared: 0, waitedForRow: 0,
      antsDied: 0, jobsRedone: 0, pebblesMissed: 0, rowsOverwritten: 0,
    };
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
          { do: "operate", gate, val,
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
    }, () => {
      this.clearIfDone(row);
      this.collectStrays(row);                     // if it never got a Ready pebble, its flags don't show it is done with
      if (row.owner === key && isFree(row)) delete row.owner;
    });
  }

  /** A pebble in a row has a purpose only as long as somebody still needs the row's value. */
  private isNeeded(row: Row): boolean { return !!row.owner && this.readsLeft.get(row.owner)! > 0; }

  /** Mark pebbles without purpose for collection. Rows being cleared the normal way are left to that. */
  private collectStrays(row: Row, cells: Iterable<Cell> = row.cells.values()) {
    if (!this.cfg.cleanup || row.clearing || this.isNeeded(row)) return;
    for (const c of cells) {
      if (!c.occupancy || this.marked.has(c)) continue;
      this.marked.add(c);
      this.log("stray", "Collect pebbles", `nobody needs the pebble in ${cellName(c.id)}: collect it`, c.id);
      const [go, pick, ...home] = this.emptyCell(c);
      const stillStray = () => !this.isNeeded(row);        // the row may have a new value by then
      this.post("Collect pebbles", { label: `collect the pebble in ${cellName(c.id)}`,
        actions: [go!, { ...pick!, onlyIf: stillStray } as Action, ...home] }, () => { this.marked.delete(c); });
    }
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
      this.post(step, this.clearJob(row.cells.get("Ready")!), () => {
        row.clearing = false;
        this.collectStrays(row);                   // anything that arrived in the meantime
      });
    });
  }

  /** Lifting "Read ready" off an unreserved row is what makes it free, that very tick. */
  private freeIfCleared(lifted: Cell) {
    const row = this.rows.find(r => r.cells.get("Ready") === lifted);
    if (row && isFree(row)) this.setFree(row);
  }

  private setFree(row: Row) {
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
    this.jobs.enqueue({ ...job, id: ++this.stats.jobs, step, onDone, left: { ...job, actions: [...job.actions] } });
  }

  /** Post jobs that may run in parallel; `onAll` fires when the last one completes. */
  private postAll(step: string, list: NewJob[], onAll: () => void) {
    let left = list.length;
    if (!left) return onAll();
    for (const j of list) this.post(step, j, () => { if (--left === 0) onAll(); });
  }

  // ------------------------------ Ants ------------------------------

  private die(w: Worker) {
    const { job, ant } = w;
    w.dead = true;
    w.job = w.waitingFor = undefined;
    this.stats.antsDied++;
    const load = ant.carrying ? ", and drops the pebble it carried" : "";
    this.onEvent?.({
      tick: this.tick, type: "die", ant: ant.id, ...(w.at && { cell: w.at.id }),
      text: (job?.actions[0]?.do === "goto" ? `dies on its way to ${cellName(job.actions[0].cell.id)}` : "dies") + load,
      ...(job && { step: job.step, job: job.id }),
    });
    if (job) this.handBack(job);
    if (!ant.carrying) return;

    delete ant.carrying;
    const floor: Cell = {
      id: `floor/${ant.id.slice(4)}`, bounds: { ...ant.pos, w: 0, h: 0 }, dock: { ...ant.pos }, capacity: 1, occupancy: 1, tags: ["Floor"],
    };
    this.allCells.push(floor);
    this.onEvent?.({
      tick: this.tick, type: "stray", step: "Collect pebbles", cell: floor.id, pos: { ...ant.pos },
      text: `a pebble lies where ${ant.id} died: collect it`,
    });
    this.post("Collect pebbles", { label: `collect the pebble ${ant.id} dropped`, actions: this.emptyCell(floor) }, () => {});
  }

  private handBack(job: ColonyJob) {
    if (!job.left.actions.length) {                // only had to bring its own pebble home
      this.log("job-back", job.step, `nothing is left to do of job ${job.id}`);
      job.onDone();
      return;
    }
    this.stats.jobsRedone++;
    this.log("job-back", job.step, `job ${job.id} goes back on the job board: ${job.left.label}`);
    this.jobs.putBack({ ...job, ...job.left, actions: [...job.left.actions], redo: true });
  }

  /** From here on, a successor would only have to do this. */
  private nowLeft(w: Worker, actions: Action[], label = w.job!.label) { w.job!.left = { label, actions }; }

  /** One tick of one ant: walk a stretch, or do one thing. False if it is idle or has to wait. */
  private act(w: Worker): boolean {
    const { ant, job } = w;
    if (!job) { this.idle(w); return false; }
    w.idling = undefined;
    this.busy++;
    const action = job.actions[0]!;
    ant.state = action.do === "goto" ? "moving" : "working";

    if (action.do === "goto") {
      if (w.heading !== action && w.at !== action.cell) {
        w.heading = action;
        w.facing = Math.atan2(action.cell.dock.y - ant.pos.y, action.cell.dock.x - ant.pos.x);
        this.logAnt(w, "walk", `is heading to ${cellName(action.cell.id)}`, action.cell,
          { pos: { ...ant.pos }, to: { ...action.cell.dock }, speed: ant.speed });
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
        this.logAnt(w, "wait", next === "row" ? `finds no free row and waits` : "finds the store empty and waits");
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

  /**
   * Nothing to do: now stroll a bit, now stop and look around. The ant can be given a job at any
   * moment and then leaves from where it is.
   */
  private idle(w: Worker): void {
    const { ant } = w, between = ([lo, hi]: readonly [number, number]) => lo + (hi - lo) * this.whim();
    const tell = (type: LogType, text: string, to: Vec2, speed?: number) => this.onEvent?.({
      tick: this.tick, type, ant: ant.id, text, pos: { ...ant.pos }, to, ...(speed !== undefined && { speed }),
    });

    if (w.idling && "until" in w.idling) {
      const pause = w.idling;
      if (this.tick < pause.until) {
        if (this.tick < pause.nextLook) return;
        pause.nextLook = this.tick + Math.round(between(IDLE.look));
        w.facing += (2 * this.whim() - 1) * IDLE.turn;
        tell("look", "looks around", { x: ant.pos.x + Math.cos(w.facing) * 50, y: ant.pos.y + Math.sin(w.facing) * 50 });
        return;
      }
      w.idling = undefined;                        // enough looking: stroll on
    } else if (!w.idling && this.whim() < IDLE.pauseChance) {
      w.idling = { until: this.tick + Math.round(between(IDLE.pause)), nextLook: this.tick };
      return this.idle(w);
    }

    if (!w.idling) {
      const near = (v: number, max: number) => Math.min(max, Math.max(0, v + (2 * this.whim() - 1) * IDLE.reach));
      const to = { x: near(ant.pos.x, this.size.x), y: near(ant.pos.y, this.size.y) }, speed = ant.speed * between(IDLE.pace);
      w.idling = { to, speed };
      w.at = undefined;
      w.facing = Math.atan2(to.y - ant.pos.y, to.x - ant.pos.x);
      tell("wander", "wanders about", to, speed);
    }
    const { to, speed } = w.idling as Stroll;
    walkStraight.move(ant, to, speed);
    if (ant.pos.x === to.x && ant.pos.y === to.y) w.idling = undefined;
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
        if (action.onlyIf && action.cell.occupancy && !action.onlyIf()) {
          this.logAnt(w, "read", `sees the pebble in ${cellName(action.cell.id)} is needed again and leaves it`);
          return [];
        }
        if (action.cell.occupancy === 0) {
          if (!carryOn) {
            if (action.cell === this.pile) return "pebble";
            throw new Error(`nothing to pick up at ${action.cell.id}`);
          }
          if (action.cell === this.pile) {
            this.stats.pebblesMissed++;
            this.logAnt(w, "no-pebble", "finds the store empty and goes on without a pebble");
          }
          return [];
        }
        action.cell.occupancy--;
        ant.carrying = "pebble";
        this.logAnt(w, "pick", action.cell === this.pile
          ? `takes a pebble from the store (${this.pile.occupancy} left)`
          : `lifts the pebble out of ${cellName(action.cell.id)}`);
        if (action.cell !== this.pile) this.nowLeft(w, []);                 // the cell is clear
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
        this.nowLeft(w, bit ? action.ifGrain : []);                        // the value may be gone later
        this.doneReading(action.key);
        return bit ? action.ifGrain : [];
      }

      case "operate": {
        const gate = this.idx.findComponent(action.gate);
        const passed = driverFor(gate.kind).evaluate!(gate).out === 1;
        const loaded = gate.cells.filter(c => c.tags[0] !== "pin").map(c => c.occupancy).join(", ");
        this.logAnt(w, "gate", `tries the ${gateName(action.gate)} loaded with ${loaded}: ` + (!passed ? "blocked, so 0"
          : ant.carrying ? "gets through, so 1" : "gets through, but has no pebble to record the 1"));
        this.nowLeft(w, passed ? this.fetchTo(action.val) : [], `record the 1 in ${cellName(action.val.id)}`);
        action.then();                                                     // empties the gate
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
      this.nowLeft(w, []);
      return this.returnGrain();                   // two values ended up sharing a row
    }
    cell.occupancy++;
    delete ant.carrying;
    this.logAnt(w, "drop", cell === this.pile
      ? `puts the pebble back in the store (${cell.occupancy} there)`
      : `puts the pebble in ${cellName(cell.id)}`);

    // A straggler from an earlier value, dropped in a row that has been given up since.
    const role = cell.tags[0]!, row = cell.id.startsWith("mem/") && this.rows.find(r => r.cells.get(role) === cell);
    if (row && role !== "Reserved") this.collectStrays(row, [cell]);
    return [];
  }

  private whyStuck(): string {
    const waiting = (what: "pebble" | "row") => this.workers.filter(w => w.waitingFor === what);
    const forRow = waiting("row"), forPebble = waiting("pebble");
    if (!forRow.length && !forPebble.length) throw new Error("colony went idle with work left");
    const list = (ws: Worker[]) => ws.map(w => w.job!.label).join(", ");
    return [
      forRow.length && `out of memory: none of the ${this.rows.length} rows is free (${list(forRow)})`,
      forPebble.length && `out of pebbles: all ${this.cfg.grains} are in use (${list(forPebble)})`,
      this.jobs.length && `no ant is left for the other ${this.jobs.length} jobs`,
      this.stats.antsDied && `${this.stats.antsDied} of ${this.workers.length} ants are dead`,
    ].filter(Boolean).join("; ");
  }

  // ------------------------------ Log ------------------------------

  private log(type: LogType, step: string, text: string, cell?: string) {
    this.onEvent?.({ tick: this.tick, type, step, text, ...(cell && { cell }) });
  }
  private logAnt(w: Worker, type: LogType, text: string, cell = w.at, walk?: Pick<LogEvent, "pos" | "to" | "speed">) {
    if (!this.onEvent) return;
    const { step, id } = w.job!;
    this.onEvent({ tick: this.tick, type, ant: w.ant.id, step, job: id, text, ...(cell && { cell: cell.id }), ...walk });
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
    const ticks = this.tick - this.startTick;
    const base = {
      values: this.values,
      lostReads: this.lostReads,
      antSpeeds: this.antSpeeds,
      ticks,
      stats: {
        ...this.stats,
        distance: Math.round(this.stats.distance),
        utilization: this.busy / (ticks * this.cfg.ants),
      },
    };
    if (error !== undefined) {
      this.log("stuck", "", `nobody can go on: ${error}`);
      return { status: "error", error, ...base };
    }
    const bits = [4, 3, 2, 1, 0].map(i => this.idx.findCell(outputCell(i)).occupancy).join("");
    const sum = parseInt(bits, 2);
    this.log("finish", "", `the output cells show ${bits}, so the answer is ${sum}`);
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

function needWhole(name: string, v: number, min: number, max = Infinity) {
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new RangeError(`${name} must be a whole number ${max === Infinity ? `>= ${min}` : `from ${min} to ${max}`}, got ${v}`);
  }
}

function checkSettings(settings: ColonySettings): Required<ColonySettings> {
  const cfg = { ...DEFAULTS, ...settings };
  for (const name of ["ants", "memoryRows", "gatesPerKind"] as const) needWhole(name, cfg[name], 1);
  needWhole("grains", cfg.grains, 0);
  needWhole("seed", cfg.seed, 0);
  if (!(cfg.speed > 0)) throw new RangeError(`speed must be > 0, got ${cfg.speed}`);
  if (!(cfg.speedSpread >= 0 && cfg.speedSpread < 1)) throw new RangeError(`speedSpread must be from 0 up to 1, got ${cfg.speedSpread}`);
  if (!(cfg.deathRisk >= 0 && cfg.deathRisk < 1)) throw new RangeError(`deathRisk must be from 0 up to 1, got ${cfg.deathRisk}`);
  for (const k of cfg.kills) {
    if (!Number.isInteger(k.ant) || k.ant < 1 || k.ant > cfg.ants || !Number.isInteger(k.tick) || k.tick < 1) {
      throw new RangeError(`kills need an ant from 1 to ${cfg.ants} and a tick from 1, got ant ${k.ant} at tick ${k.tick}`);
    }
  }
  if (cfg.whenOut !== "error" && cfg.whenOut !== "carry-on") {
    throw new RangeError(`whenOut must be "error" or "carry-on", got ${String(cfg.whenOut)}`);
  }
  return cfg;
}

/**
 * One sum in a brand new colony, up to the moment it is right, wrong or stuck.
 * `onEvent` receives everything visible on the board as it happens; it does not affect the run.
 */
export function runColony(config: ColonyConfig, onEvent?: (e: LogEvent) => void): ColonyResult {
  const colony = new Colony(config, onEvent);
  colony.start(config);
  while (!colony.outcome) colony.step();
  return colony.outcome;
}
