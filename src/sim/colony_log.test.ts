import test from "node:test";
import assert from "node:assert/strict";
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
    assert.ok(taken.length <= result.stats.jobs);          // the answer can be out before the tidying is done
    assert.equal(steps("step-start").length, 32);          // lay out C0, A, B; 24 values; 5 output bits
    assert.deepEqual(steps("step-done"), steps("step-start"));
  }
});

test("log: ants only act where they last walked to", () => {
  for (const cfg of setups) {
    const at = new Map<string, string>();
    for (const e of logged(cfg).events) {
      if (!e.ant || e.type === "take-job" || e.type === "idle") continue;
      if (e.type === "walk") at.set(e.ant, e.cell!);
      else if (e.type === "look") continue;
      else if (e.type === "wander") at.set(e.ant, "nowhere");  // it may not do anything until it walks somewhere
      else assert.equal(e.cell, at.get(e.ant) ?? "repo:main/bin", `${e.ant} ${e.text}`);
    }
  }
});

test("log: an ant on its way somewhere is busy, and arrives when its own speed says", () => {
  for (const cfg of setups) {
    const { result, events } = logged(cfg);
    const walk = new Map<string, LogEvent>();
    for (const e of events) {
      if (!e.ant) continue;
      const w = walk.get(e.ant);
      if (w) {
        assert.equal(e.job, w.job, `${e.ant} got another job while walking`);
        const ticks = Math.hypot(w.to!.x - w.pos!.x, w.to!.y - w.pos!.y) / result.antSpeeds[Number(e.ant.slice(4)) - 1]!;
        assert.ok(Math.abs(e.tick - w.tick - Math.ceil(ticks)) <= 1, `${e.ant} took ${e.tick - w.tick} ticks, not ${ticks}`);
        walk.delete(e.ant);
      }
      if (e.type === "walk") walk.set(e.ant, e);
    }
  }
});

test("log: idle ants stroll slowly at varying speeds, stop to look around, and leave for a job from where they got to", () => {
  let strolls = 0, called = 0, looks = 0;
  const paces = new Set<number>();
  for (const cfg of setups) {
    const last = new Map<string, LogEvent>();
    for (const e of logged(cfg).events) {
      if (!e.ant || !e.to) continue;
      const w = last.get(e.ant);
      if (w) {                                        // where the previous leg had got to by now
        const dist = Math.hypot(w.to!.x - w.pos!.x, w.to!.y - w.pos!.y);
        const part = dist ? Math.min(1, (w.speed ?? 0) * (e.tick - w.tick) / dist) : 1;
        const x = w.pos!.x + (w.to!.x - w.pos!.x) * part, y = w.pos!.y + (w.to!.y - w.pos!.y) * part;
        assert.ok(Math.hypot(e.pos!.x - x, e.pos!.y - y) < 1e-6, `${e.ant} jumped at tick ${e.tick}`);
        if (w.type !== "walk" && e.type === "walk") called++;
        if (w.type === "wander" && e.type === "walk") {
          const pace = w.speed! / e.speed!;
          assert.ok(pace >= 0.07 && pace <= 0.17, `pace ${pace}`);
          paces.add(Math.round(pace * 100));
        }
      }
      if (e.type === "wander") strolls++;
      if (e.type === "look") looks++;
      last.set(e.ant, e);
    }
  }
  assert.ok(strolls > 50 && looks > 50 && called > 50, `${strolls} strolls, ${looks} looks, ${called} called away`);
  assert.ok(paces.size > 5, [...paces].join());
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
