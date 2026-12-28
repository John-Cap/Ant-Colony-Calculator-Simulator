import test from "node:test";
import assert from "node:assert/strict";
import { Colony, type ColonySettings } from "../sim/colony.js";
import { Calculator } from "./calculator.js";

function machine(settings: ColonySettings = {}) {
  const colony = new Colony(settings), calc = new Calculator(colony);
  const type = (keys: string) => { for (const k of keys) calc.press(k); };
  const answer = () => { while (!colony.outcome) colony.step(); };
  const ready = () => { while (colony.phase !== "ready") colony.step(); };
  return { colony, calc, type, answer, ready };
}

test("calculator: 5 + 3 = 8, then locked until the pebbles are back", () => {
  const { colony, calc, type, answer, ready } = machine();
  assert.equal(calc.display, "0");
  type("5+3");
  assert.equal(calc.display, "5 + 3");
  assert.equal(colony.phase, "ready");                     // nothing starts before "="
  type("=");
  assert.deepEqual([calc.display, colony.phase], ["5 + 3 = …", "working"]);
  type("9");
  assert.equal(calc.display, "5 + 3 = …");
  answer();
  assert.equal(calc.display, "5 + 3 = 8");
  type("7");
  assert.equal(calc.display, "5 + 3 = 8");
  assert.match(calc.hint, /back in the store/);
  assert.deepEqual(["7", "+", "=", "C"].map(k => calc.enabled(k)), [false, false, false, true]);
  ready();
  type("7");
  assert.deepEqual([calc.display, calc.hint], ["7", ""]);
});

test("calculator: C calls the sum off, and there is no new input until all is tidy", () => {
  const { colony, calc, type, ready } = machine();
  type("12+13=");
  for (let i = 0; i < 500; i++) colony.step();
  type("C");
  assert.deepEqual([calc.display, colony.phase], ["0", "tidying"]);
  type("4");
  assert.equal(calc.display, "0");
  ready();
  type("4+4=");
  assert.equal(colony.phase, "working");
});

test("calculator: only sums the ants can handle", () => {
  const { colony, calc, type } = machine();
  type("16");
  assert.equal(calc.display, "1");
  assert.match(calc.hint, /15 at most/);
  type("C=");
  assert.match(calc.hint, /Type a sum/);
  type("+");
  assert.match(calc.hint, /number first/);
  type("007+=");
  assert.equal(calc.display, "7 + ");
  assert.equal(colony.phase, "ready");
  type("15");
  assert.equal(calc.display, "7 + 15");
});

test("calculator: + goes on with the answer; a failure shows Error", () => {
  const { calc, type, answer, ready } = machine();
  type("5+3="); answer(); ready(); type("+4=");
  assert.equal(calc.display, "8 + 4 = …");
  answer(); ready();
  assert.equal(calc.display, "8 + 4 = 12");
  type("+9="); answer(); ready(); type("+");
  assert.match(calc.hint, /21 is too big/);

  const poor = machine({ memoryRows: 4 });
  poor.type("5+3="); poor.answer();
  assert.equal(poor.calc.display, "5 + 3 = Error");
});
