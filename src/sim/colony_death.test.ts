import test from "node:test";
import assert from "node:assert/strict";
import { runColony, type ColonyConfig } from "./colony.js";
import type { LogEvent } from "./colony_log.js";

function logged(cfg: ColonyConfig) {
  const events: LogEvent[] = [];
  return { result: runColony(cfg, e => events.push(e)), events };
}
const base = { a: 11, b: 3 };

test("death: whenever an ant dies, the others finish its job and the sum is still right", () => {
  const seen = new Set<string>();
  for (let tick = 1; tick < 3600; tick += 29) for (const ant of [1, 4]) {
    const { result, events } = logged({ ...base, kills: [{ ant, tick }] });
    assert.equal(result.sum, 14, `ant ${ant} at tick ${tick}: ${result.error}`);
    const at = events.findIndex(e => e.type === "die");
    if (at < 0) continue;                                     // the sum was done before
    const { job } = events[at]!;
    const later = events.slice(at + 1);
    assert.ok(!later.some(e => e.ant === `Ant ${ant}`), "the dead do nothing");
    if (!job) continue;                                       // it was idle
    const back = later[0]!;
    assert.equal(back.type, "job-back");
    const redone = later.find(e => e.type === "take-job" && e.job === job);
    assert.equal(!!redone, !back.text.startsWith("nothing is left"), back.text);
    seen.add(redone ? "redone" : "nothing left");
  }
  assert.deepEqual([...seen].sort(), ["nothing left", "redone"]);
});

test("death: a gate that was already tried is not tried again", () => {
  const { events } = logged(base);
  const tries = events.filter(e => e.type === "gate" && e.text.includes("so 1"));
  assert.ok(tries.length > 3);
  for (const g of tries) {                                    // die right after getting through
    const { result, events: now } = logged({ ...base, kills: [{ ant: Number(g.ant!.slice(4)), tick: g.tick + 1 }] });
    assert.equal(result.sum, 14);
    assert.equal(now.filter(e => e.type === "gate" && e.step === g.step).length, 1, g.step);
    assert.ok(now.some(e => e.type === "job-back" && e.text.includes("record the 1")), g.step);
  }
});

test("stray pebbles: with only just enough, collecting them saves the sum", () => {
  const { result, events } = logged({ ...base, kills: [{ ant: 3, tick: 640 }] });
  const stray = events.find(e => e.type === "stray")!;
  assert.equal(events.filter(e => e.cell === stray.cell && e.type === "pick").length, 1);
  assert.equal(result.sum, 14);
});

test("death: a kill changes nothing before it happens", () => {
  const before = (e: LogEvent) => e.tick < 900;
  assert.deepEqual(logged({ ...base, kills: [{ ant: 2, tick: 900 }] }).events.filter(before), logged(base).events.filter(before));
});

test("death: the last ant takes the sum with it, unless the answer is already out", () => {
  const r = runColony({ ...base, ants: 1, kills: [{ ant: 1, tick: 400 }] });
  assert.match(r.error!, /^all ants are dead, with \d+ jobs on the board/);
  const { ticks } = runColony({ ...base, ants: 1 });          // the answer, before the last tidying up
  assert.equal(runColony({ ...base, ants: 1, kills: [{ ant: 1, tick: ticks + 1 }] }).sum, 14);
});

test("death: random deaths never cause a wrong answer in 'error' mode, even when supplies are tight", () => {
  let died = 0;
  for (const short of [{}, { memoryRows: 12 }, { grains: 70 }] as Partial<ColonyConfig>[]) for (let seed = 1; seed <= 80; seed++) {
    const a = seed % 16, b = (seed * 7) % 16, r = runColony({ a, b, seed, deathRisk: 0.2, ...short });
    if (!r.error) assert.equal(r.sum, a + b, JSON.stringify({ a, b, seed, ...short }));
    died += r.stats.antsDied;
  }
  assert.ok(died > 200);
});

test("death: impossible orders are refused", () => {
  for (const bad of [{ kills: [{ ant: 7, tick: 5 }] }, { kills: [{ ant: 1, tick: 0 }] }, { deathRisk: 1 }, { deathRisk: -0.1 }, { deathRisk: NaN }]) {
    assert.throws(() => runColony({ ...base, ...bad }), RangeError, JSON.stringify(bad));
  }
});
