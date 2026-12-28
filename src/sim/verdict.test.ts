import test from "node:test";
import assert from "node:assert/strict";
import { runColony, type ColonyConfig, type ColonyResult } from "./colony.js";
import { judge, theory } from "./verdict.js";

/** A flawless 5 + 3, to be tampered with. */
const flawless = () => runColony({ a: 5, b: 3 });
const verdict = (change: (r: ColonyResult) => void) => {
  const r = flawless();
  change(r);
  return judge({ a: 5, b: 3 }, r);
};

test("verdict: right, with or without harmless trouble", () => {
  assert.deepEqual(verdict(() => {}), { kind: "right", text: "5 + 3 = 8. The ants got it right." });
  assert.deepEqual(verdict(r => { r.stats.rowsOverwritten = 2; r.stats.pebblesMissed = 1; }),
    { kind: "right", text: "5 + 3 = 8. The ants got it right, and 1 missing pebble and 2 overwritten rows did no harm." });
});

test("verdict: right sum by accident", () => {
  const wrongInside = verdict(r => { r.values["P[1:0]"] = 1; });
  assert.deepEqual(wrongInside, { kind: "accident", text: "5 + 3 = 8 is correct, but only by accident: P[1:0] came out as 1 instead of 0." });
  const lucky = verdict(r => { r.lostReads.push({ wanted: "P2", found: "S1" }); });
  assert.equal(lucky.kind, "accident");
  assert.match(lucky.text, /read P2, but its row already held S1/);
  assert.match(verdict(r => { r.lostReads.push({ wanted: "P2" }); }).text, /had been cleared/);
});

test("verdict: wrong sum names the first value that went wrong", () => {
  const v = verdict(r => { r.sum = 0; r.values.C3 = 0; });
  assert.equal(v.kind, "wrong");
  assert.match(v.text, /= 0\. It should be 8\. First to go wrong: C3 came out as 0 instead of 1/);
  assert.match(verdict(r => { r.sum = 0; }).text, /not every pebble made it to the output/);
});

test("verdict: agrees with the board for all 256 sums in several short colonies", () => {
  for (const short of [{ memoryRows: 12 }, { memoryRows: 20, cleanup: false }, { grains: 60 }] as Partial<ColonyConfig>[]) {
    const seen = { right: 0, accident: 0, wrong: 0, error: 0 };
    for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
      const r = runColony({ a, b, whenOut: "carry-on", ...short });
      const { kind } = judge({ a, b }, r);
      seen[kind]++;
      const t = theory(a, b, 0);
      const flawed = r.lostReads.length > 0 || Object.keys(t).some(k => t[k] !== r.values[k]);
      assert.equal(kind, r.sum !== a + b ? "wrong" : flawed ? "accident" : "right", `${a}+${b}`);
    }
    assert.ok(seen.accident > 0 && seen.wrong > 0, JSON.stringify(seen));
  }
});

test("verdict: 'wait, then error' colonies are never right by accident or wrong", () => {
  for (const short of [{ memoryRows: 11 }, { grains: 60 }, { cleanup: false }] as Partial<ColonyConfig>[])
    for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
      const { kind } = judge({ a, b }, runColony({ a, b, ...short }));
      assert.ok(kind === "right" || kind === "error", `${a}+${b}: ${kind}`);
    }
});
