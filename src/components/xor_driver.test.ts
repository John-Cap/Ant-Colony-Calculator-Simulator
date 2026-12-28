import test from "node:test";
import assert from "node:assert/strict";
import { calculatorBoard } from "../config/calculator_board.js";
import { loadBoard } from "../config/loader.js";
import { buildIndex } from "../world/board_utils.js";
import { GateXORDriver } from "./xor_driver.js";

test("XOR gate: opens for exactly one grain", () => {
  const idx = buildIndex(loadBoard(calculatorBoard({ memoryRows: 1, gatesPerKind: 1 })));
  const gate = idx.findComponent("GateXOR:0");
  const ports = GateXORDriver.ports(gate);
  for (const [a, b, out] of [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 0]] as const) {
    ports.inA.occupancy = a;
    ports.inB.occupancy = b;
    assert.equal(GateXORDriver.evaluate!(gate).out, out, `${a} xor ${b}`);
  }
});

test("calculator board: no two cells overlap and every cell is in its sector", () => {
  const board = loadBoard(calculatorBoard({ memoryRows: 24, gatesPerKind: 3 }));
  const cells = [...buildIndex(board).cells.values()];
  for (const s of board.sectors) for (const c of s.components.flatMap(c => [c, ...c.children]).flatMap(c => c.cells)) {
    const { x, y, w, h } = c.bounds, r = s.bounds;
    assert.ok(x >= r.x && y >= r.y && x + w <= r.x + r.w && y + h <= r.y + r.h, `${c.id} outside ${s.id}`);
  }
  cells.forEach((p, i) => cells.slice(i + 1).forEach(q => {
    const a = p.bounds, b = q.bounds;
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${p.id} overlaps ${q.id}`);
  }));
});
