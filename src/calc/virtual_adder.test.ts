import test from "node:test";
import assert from "node:assert/strict";
import { computeVirtual4, type Bit } from "./virtual_adder.js";

test("virtual adder: all 512 inputs, with the design doc's identities", () => {
  for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) for (const c0 of [0, 1] as Bit[]) {
    const v = computeVirtual4(a, b, { c0 });
    const at = `${a}+${b}+${c0}`;
    const sum = v.S.reduce<number>((acc, s, i) => acc + s * 2 ** i, v.C[4]! * 16);
    assert.equal(sum, a + b + c0, at);

    const G = [v.G[0]!, v.prefixG["1:0"]!, v.prefixG["2:0"]!, v.prefixG["3:0"]!];
    const P = [v.P[0]!, v.prefixP["1:0"]!, v.prefixP["2:0"]!, v.prefixP["3:0"]!];
    for (let i = 0; i < 4; i++) {
      assert.ok(!(v.G[i] && v.P[i]), `${at}: G${i} and P${i} both 1`);
      assert.equal(v.C[i + 1], v.G[i]! | (v.P[i]! & v.C[i]!), `${at}: ripple identity ${i}`);
      // Note the index: the carry INTO bit i+1 uses the prefix ENDING at bit i.
      assert.equal(v.C[i + 1], G[i]! | (P[i]! & c0), `${at}: prefix identity ${i}`);
    }
  }
});
