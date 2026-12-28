import test from "node:test";
import assert from "node:assert/strict";
import { calculatorBoard } from "../config/calculator_board.js";
import { BRENT_KUNG_4 } from "../strategy/brent_kung4.js";
import { gateTable, overview, TOPICS, workedExample, type Block } from "./help.js";

test("help: every part of the board has its own explanation", () => {
  const types = new Set(calculatorBoard({ memoryRows: 2, gatesPerKind: 2 }).sectors.flatMap(s => s.components).map(c => c.type));
  for (const t of types) assert.equal(TOPICS.filter(x => x.id === t).length, 1, t);
  for (const id of ["calculator", "ants", "jobs", "gates"]) assert.ok(TOPICS.some(t => t.id === id), id);
  assert.equal(new Set(TOPICS.map(t => t.id)).size, TOPICS.length);
});

test("help: the gate tables show the logic they are supposed to", () => {
  const opens = (kind: "GateXOR" | "GateAND" | "GateORAND") => gateTable(kind).rows.map(r => r[r.length - 1]!.startsWith("gets through") ? 1 : 0).join("");
  assert.deepEqual([opens("GateXOR"), opens("GateAND"), opens("GateORAND")], ["0110", "0001", "00011111"]);
});

test("help: the formulas listed with the gates are all 24 calculations", () => {
  const lists = TOPICS.filter(t => t.id.startsWith("Gate")).flatMap(t => t.blocks).flatMap(b => "ul" in b ? b.ul : []);
  assert.equal(lists.length, 24);
  assert.equal(BRENT_KUNG_4.filter(s => s.kind === "compute").length, 24);          // the number quoted in the texts
  assert.ok(lists.includes("P0 = A0 XOR B0") && lists.includes("C3 = G[2:0] OR (P[2:0] AND C0)"), lists.join("; "));
});

test("help: the worked example adds up for every sum", () => {
  for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
    const { rows } = workedExample(a, b), answer = rows[rows.length - 1]!;
    assert.equal(parseInt(answer.slice(1).join(""), 2), a + b);
    assert.equal(parseInt(rows[0]!.slice(2).join(""), 2), a);
  }
  assert.ok(overview({ a: 9, b: 7 }).some((x: Block) => "h" in x && x.h === "Worked example: 9 + 7"));
});
