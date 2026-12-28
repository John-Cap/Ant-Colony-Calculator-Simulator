// Running out of pebbles or memory rows is part of the show, so its outcomes are tested too.
import test from "node:test";
import assert from "node:assert/strict";
import { runColony, type ColonyConfig } from "./colony.js";

/** Outcome of all 256 sums with C0 = 0. runColony itself throws if a pebble ever gets lost. */
function tally(cfg: Partial<ColonyConfig>) {
  const t = { correct: 0, wrong: 0, memory: 0, pebbles: 0 };
  for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
    const r = runColony({ ...cfg, a, b });
    if (r.error) {
      assert.equal(r.sum, undefined);
      if (r.error.includes("out of memory")) t.memory++;
      if (r.error.includes("out of pebbles")) t.pebbles++;
    } else t[r.sum === a + b ? "correct" : "wrong"]++;
  }
  return t;
}

test("no cleanup: 24 values need 24 rows; with 23 every sum runs out of memory", () => {
  assert.deepEqual(tally({ cleanup: false, memoryRows: 24 }), { correct: 256, wrong: 0, memory: 0, pebbles: 0 });
  assert.deepEqual(tally({ cleanup: false, memoryRows: 23 }), { correct: 0, wrong: 0, memory: 256, pebbles: 0 });
});

test("error: too few pebbles gets stuck, never wrong", () => {
  const some = tally({ grains: 60 });
  assert.ok(some.correct > 0 && some.pebbles > 0 && some.wrong === 0, JSON.stringify(some));
  assert.deepEqual(tally({ cleanup: false, grains: 80 }), { correct: 0, wrong: 0, memory: 0, pebbles: 256 });
  assert.match(runColony({ a: 1, b: 0, grains: 0 }).error!, /^out of pebbles/);
});

test("carry-on: too few rows always finishes, sometimes with the wrong answer", () => {
  const t = tally({ cleanup: false, memoryRows: 20, whenOut: "carry-on" });
  assert.equal(t.correct + t.wrong, 256);
  assert.ok(t.correct > 0 && t.wrong > 0, JSON.stringify(t));
  assert.equal(runColony({ a: 5, b: 3, cleanup: false, memoryRows: 20, whenOut: "carry-on" }).stats.rowsOverwritten, 4);
});

test("carry-on: too few pebbles always finishes, usually with the wrong answer", () => {
  const t = tally({ grains: 50, whenOut: "carry-on" });
  assert.equal(t.correct + t.wrong, 256);
  assert.ok(t.wrong > t.correct, JSON.stringify(t));
  assert.ok(runColony({ a: 5, b: 3, grains: 50, whenOut: "carry-on" }).stats.pebblesMissed > 0);
});

test("carry-on: a wrong answer only happens when something ran out", () => {
  for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) for (const short of [{ memoryRows: 13 }, { grains: 60 }]) {
    const r = runColony({ a, b, whenOut: "carry-on", ...short });
    if (r.sum !== a + b) assert.ok(r.stats.pebblesMissed + r.stats.rowsOverwritten > 0, `${a}+${b}`);
  }
});

test("carry-on: hopeless colonies still finish", () => {
  for (const ants of [1, 7, 40]) for (const grains of [0, 1, 5, 250]) for (const memoryRows of [1, 2]) for (const cleanup of [true, false]) {
    assert.equal(runColony({ a: 15, b: 15, c0: 1, cleanup, ants, grains, memoryRows, whenOut: "carry-on" }).status, "done");
  }
});
