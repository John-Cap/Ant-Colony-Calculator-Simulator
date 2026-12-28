import test from "node:test";
import assert from "node:assert/strict";
import { runColony } from "./colony.js";
import { compareColonies } from "./compare.js";

test("compare: ants differ in speed by at most the spread, and the seed fixes them", () => {
  const speeds = (seed: number) => runColony({ a: 1, b: 1, ants: 30, seed }).antSpeeds;
  assert.deepEqual(speeds(4), speeds(4));
  assert.notDeepEqual(speeds(4), speeds(5));
  assert.ok(speeds(4).every(v => v >= 17 && v <= 23) && new Set(speeds(4)).size > 25);
  assert.deepEqual(runColony({ a: 1, b: 1, speedSpread: 0 }).antSpeeds, Array(6).fill(20));
});

test("compare: with enough supplies every colony gets it right", () => {
  for (const whenOut of ["error", "carry-on"] as const) {
    const all = compareColonies({ a: 11, b: 3, whenOut }, 100);
    assert.deepEqual(all.map(o => [o.kind, o.sum, o.count]), [["right", 14, 100]]);
  }
});

test("compare: when supplies are tight, who gets back first decides the outcome", () => {
  const jam = compareColonies({ a: 5, b: 3, ants: 3, memoryRows: 13 }, 100);
  assert.deepEqual(jam.map(o => o.kind).sort(), ["error", "right"]);
  const mess = compareColonies({ a: 5, b: 3, memoryRows: 12, whenOut: "carry-on" }, 100);
  assert.ok(new Set(mess.map(o => o.sum)).size >= 5, JSON.stringify(mess));
  for (const o of [...jam, ...mess]) {               // any listed colony can be replayed to the same end
    const again = runColony(o.kind === "error" || jam.includes(o)
      ? { a: 5, b: 3, ants: 3, memoryRows: 13, seed: o.seeds[0]! } : { a: 5, b: 3, memoryRows: 12, whenOut: "carry-on", seed: o.seeds[0]! });
    assert.equal(again.sum, o.sum);
  }
});
