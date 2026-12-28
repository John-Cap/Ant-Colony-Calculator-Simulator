import test from "node:test";
import assert from "node:assert/strict";
import type { Bit } from "../domain/symbols.js";
import { driverFor, registerDriver } from "../components/drivers.js";
import { runColony, type ColonyConfig } from "./colony.js";
import { theory } from "./verdict.js";

const allInputs: Array<{ a: number; b: number; c0: Bit }> = [];
for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) for (const c0 of [0, 1] as Bit[]) allInputs.push({ a, b, c0 });

function assertCorrect(cfg: ColonyConfig) {
  const r = runColony(cfg);
  assert.equal(r.status, "done", `${JSON.stringify(cfg)}: ${r.error}`);
  assert.equal(r.sum, cfg.a + cfg.b + (cfg.c0 ?? 0), JSON.stringify(cfg));
  return r;
}

test("colony: all 512 sums, every intermediate bit matches theory", () => {
  for (const q of allInputs) {
    const { values } = assertCorrect(q);
    assert.deepEqual(values, theory(q.a, q.b, q.c0), JSON.stringify(q));
  }
});

test("colony: with enough pebbles and rows, ants and gates only change the speed", () => {
  const some = allInputs.filter((_, i) => i % 23 === 0 || i === 511);
  for (const q of some)
    for (const ants of [1, 3, 20])
      for (const gatesPerKind of [1, 3])
        for (const whenOut of ["error", "carry-on"] as const) {
          const { stats } = assertCorrect({ ...q, ants, gatesPerKind, whenOut });
          assert.deepEqual([stats.rowsTaken, stats.rowsOverwritten, stats.pebblesMissed], [24, 0, 0]);
        }
});

test("colony: more ants finish sooner", () => {
  const ticks = [1, 2, 6].map(ants => assertCorrect({ a: 11, b: 3, ants }).ticks);
  assert.ok(ticks[0]! > ticks[1]! && ticks[1]! > ticks[2]!, ticks.join(" > "));
});

test("colony: the answer comes from the gates (a broken gate breaks the sum)", () => {
  for (const kind of ["GateXOR", "GateAND", "GateORAND"]) {
    const good = driverFor(kind);
    registerDriver(kind, { ...good, evaluate: () => ({ out: 0 }) });
    try {
      assert.notEqual(runColony({ a: 15, b: 15, c0: 1 }).sum, 31, `${kind} stuck at 0 went unnoticed`);
    } finally {
      registerDriver(kind, good);
    }
  }
});

test("colony: same setup, same run", () => {
  for (const whenOut of ["error", "carry-on"] as const) {
    const cfg = { a: 9, b: 6, c0: 1 as Bit, ants: 5, grains: 70, memoryRows: 15, whenOut };
    assert.deepEqual(runColony(cfg), runColony(cfg));
  }
});

test("colony: rejects impossible setups", () => {
  for (const bad of [{ a: 16 }, { a: -1 }, { b: 2.5 }, { a: NaN }, { ants: 0 }, { grains: -1 }, { memoryRows: 0 }, { speed: 0 }, { whenOut: "panic" as never }]) {
    assert.throws(() => runColony({ a: 1, b: 1, ...bad }), RangeError, JSON.stringify(bad));
  }
});
