import test from "node:test";
import assert from "node:assert/strict";
import { calculatorBoard } from "../config/calculator_board.js";
import { runColony, type ColonyConfig } from "./colony.js";
import type { LogEvent } from "./colony_log.js";

function logged(cfg: ColonyConfig) {
  const events: LogEvent[] = [];
  return { result: runColony(cfg, e => events.push(e)), events };
}

const setups: ColonyConfig[] = [
  { a: 5, b: 3 }, { a: 15, b: 15, c0: 1, ants: 1 }, { a: 11, b: 3, ants: 20, gatesPerKind: 2 },
  { a: 11, b: 3, memoryRows: 12, ants: 2 }, { a: 11, b: 3, grains: 50 },
  { a: 11, b: 3, memoryRows: 11 }, { a: 11, b: 3, cleanup: false },
  { a: 11, b: 3, memoryRows: 12, whenOut: "carry-on" }, { a: 15, b: 9, grains: 90, whenOut: "carry-on" },
];

test("log: listening does not change the run", () => {
  for (const cfg of setups) assert.deepEqual(logged(cfg).result, runColony(cfg));
});

test("log: replaying only the logged pebble moves rebuilds the answer", () => {
  for (const cfg of setups) {
    const { result, events } = logged(cfg);
    const cells = new Map<string, number>();
    for (const e of events) {
      if (e.type === "pick") cells.set(e.cell!, (cells.get(e.cell!) ?? 0) - 1);
      if (e.type === "drop") cells.set(e.cell!, (cells.get(e.cell!) ?? 0) + 1);
    }
    for (const [id, n] of cells) if (!id.startsWith("repo")) assert.ok(n === 0 || n === 1, `${id}: ${n}`);
    if (result.status !== "done") continue;
    const sum = [0, 1, 2, 3, 4].reduce((acc, i) => acc + (cells.get(`output/${i}`) ?? 0) * 2 ** i, 0);
    assert.equal(sum, result.sum, JSON.stringify(cfg));
  }
});

test("log: in time order, every step starts and ends once, every job is taken once", () => {
  for (const cfg of setups) {
    const { result, events } = logged(cfg);
    events.forEach((e, i) => assert.ok(i === 0 || e.tick >= events[i - 1]!.tick));
    const steps = (type: string) => events.filter(e => e.type === type).map(e => e.step).sort();
    const taken = events.filter(e => e.type === "take-job").map(e => e.job);
    assert.equal(new Set(taken).size, taken.length);
    assert.equal(events[events.length - 1]!.type, result.status === "done" ? "finish" : "stuck");
    if (result.status !== "done") continue;
    assert.equal(taken.length, result.stats.jobs);
    assert.equal(steps("step-start").length, 32);          // lay out C0, A, B; 24 values; 5 output bits
    assert.deepEqual(steps("step-done"), steps("step-start"));
  }
});

test("log: ants only act where they last walked to", () => {
  for (const cfg of setups) {
    const at = new Map<string, string>();
    for (const e of logged(cfg).events) {
      if (!e.ant) continue;
      if (e.type === "walk") at.set(e.ant, e.cell!);
      else assert.equal(e.cell, at.get(e.ant) ?? "repo:main/bin", `${e.ant} ${e.text}`);
    }
  }
});

test("log: an ant on its way somewhere is busy, and arrives when its own speed says", () => {
  for (const cfg of setups) {
    const spot = new Map(calculatorBoard({ memoryRows: cfg.memoryRows ?? 24, gatesPerKind: cfg.gatesPerKind ?? 1 }).sectors
      .flatMap(s => s.components).flatMap(c => [c, ...(c.children ?? [])]).flatMap(c => c.cells)
      .map(c => [c.id, { x: c.x + c.w / 2, y: c.y + c.h / 2 }]));
    const { result, events } = logged(cfg);
    const at = new Map<string, string>(), walk = new Map<string, LogEvent>();
    for (const e of events) {
      if (!e.ant) continue;
      const w = walk.get(e.ant);
      if (w) {
        assert.equal(e.job, w.job, `${e.ant} got another job while walking`);
        const from = spot.get(at.get(e.ant) ?? "repo:main/bin")!, to = spot.get(w.cell!)!;
        const ticks = Math.hypot(to.x - from.x, to.y - from.y) / result.antSpeeds[Number(e.ant.slice(4)) - 1]!;
        assert.ok(Math.abs(e.tick - w.tick - Math.ceil(ticks)) <= 1, `${e.ant} took ${e.tick - w.tick} ticks, not ${ticks}`);
        walk.delete(e.ant);
      }
      if (e.type === "walk") walk.set(e.ant, e); else at.set(e.ant, e.cell!);
    }
  }
});

test("log: trouble is named, and only when there is some", () => {
  const types = (cfg: ColonyConfig) => new Set(logged(cfg).events.map(e => e.type));
  const calm = types({ a: 11, b: 3 });
  for (const t of ["wait", "no-pebble", "overwrite", "lost-value", "cell-full", "stuck"] as const) assert.ok(!calm.has(t), t);
  assert.ok(types({ a: 11, b: 3, memoryRows: 12 }).has("wait"));
  const wrong = types({ a: 11, b: 3, memoryRows: 12, cleanup: false, whenOut: "carry-on" });
  assert.ok(wrong.has("overwrite") && wrong.has("lost-value"));
  assert.ok(types({ a: 11, b: 3, grains: 50, whenOut: "carry-on" }).has("no-pebble"));
});
