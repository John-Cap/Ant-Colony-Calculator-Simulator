import test from "node:test";
import assert from "node:assert/strict";
import type { Bit } from "../domain/symbols.js";
import { runColony, type ColonyConfig } from "./colony.js";

test("cleanup: all 512 sums fit in 13 rows with 6 ants, by queueing for cleared rows", () => {
  let waited = 0;
  for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) for (const c0 of [0, 1] as Bit[]) {
    const r = runColony({ a, b, c0, memoryRows: 13 });
    assert.equal(r.sum, a + b + c0, `${a}+${b}+${c0}: ${r.error}`);
    assert.ok(r.stats.peakRows <= 13);
    assert.deepEqual([r.stats.rowsCleared, r.stats.rowsOverwritten], [24, 0]);
    waited += r.stats.waitedForRow;
  }
  assert.ok(waited > 0);
});

test("cleanup: too few ants all end up in the queue, with nobody left to clear", () => {
  for (const ants of [1, 2]) assert.match(runColony({ a: 11, b: 3, memoryRows: 12, ants }).error!, /out of memory.*no ant is left/);
  assert.equal(runColony({ a: 11, b: 3, memoryRows: 12, ants: 6 }).sum, 14);
});

test("cleanup: Reserved goes first, Read ready last, and only empty rows are taken", () => {
  for (const cfg of [{ a: 5, b: 3 }, { a: 15, b: 15, c0: 1, memoryRows: 12 }, { a: 11, b: 6, ants: 20, memoryRows: 11 }] as ColonyConfig[]) {
    const rows = new Map<string, Set<string>>();
    let freed = 0;
    const r = runColony(cfg, e => {
      if (e.type !== "pick" && e.type !== "drop") return;
      const m = /^(mem\/row-\d+)\/(\w+)$/.exec(e.cell!);
      if (!m) return;
      const [, id, role] = m as unknown as [string, string, string];
      const row = rows.get(id) ?? new Set<string>();
      rows.set(id, row);
      if (e.type === "drop") {
        if (role === "Reserved") assert.equal(row.size, 0, `${id} taken while it held ${[...row]}`);
        else assert.ok(row.has("Reserved"), `${id}: ${role} filled without Reserved`);
        row.add(role);
      } else {
        assert.equal(row.has("Reserved"), role === "Reserved", `${id}: ${role} removed out of order`);
        assert.ok(row.has("Ready"), `${id}: ${role} removed after Read ready`);
        row.delete(role);
        if (role === "Ready") { assert.equal(row.size, 0, `${id} freed while it held ${[...row]}`); freed++; }
      }
    });
    if (r.status !== "done") continue;
    assert.equal(freed, 24);
    assert.ok([...rows.values()].every(s => s.size === 0), "table is empty at the end");
  }
});

test("cleanup off: nothing is cleared", () => {
  const { stats } = runColony({ a: 11, b: 3, cleanup: false });
  assert.deepEqual([stats.rowsCleared, stats.peakRows, stats.waitedForRow], [0, 24, 0]);
});
