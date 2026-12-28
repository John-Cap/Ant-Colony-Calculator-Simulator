import test from "node:test";
import assert from "node:assert/strict";
import { Colony, runColony, type ColonySettings } from "./colony.js";
import type { LogEvent } from "./colony_log.js";

/** A colony plus the pebble count of every cell, kept from the log alone. */
function living(settings: ColonySettings = {}) {
  const cells = new Map<string, number>(), events: LogEvent[] = [];
  const colony = new Colony(settings, e => {
    events.push(e);
    if (e.type === "pick") cells.set(e.cell!, (cells.get(e.cell!) ?? 0) - 1);
    if (e.type === "drop" || (e.type === "stray" && e.pos)) cells.set(e.cell!, (cells.get(e.cell!) ?? 0) + 1);
  });
  const until = (done: () => boolean) => { for (let i = 0; !done(); i++) { assert.ok(i < 60000, `still ${colony.phase}`); colony.step(); } };
  const settle = () => until(() => colony.phase === "ready" || colony.phase === "dead");
  const allHome = () => [...cells].every(([, n]) => n === 0);           // counted from a full store
  return { colony, cells, events, until, settle, allHome };
}

test("life: one colony does many sums, and every pebble goes home in between", () => {
  const { colony, settle, allHome, until } = living();
  for (let i = 0; i < 40; i++) {
    const a = (i * 7) % 16, b = (i * 11 + 3) % 16;
    colony.start({ a, b });
    until(() => !!colony.outcome);
    assert.equal(colony.outcome!.sum, a + b, `sum ${i}`);
    assert.equal(colony.phase, "tidying");
    settle();
    assert.ok(allHome(), `after ${a}+${b}`);
  }
});

test("life: no new sum until everything is back in the store", () => {
  const { colony, settle } = living();
  colony.start({ a: 5, b: 3 });
  for (let i = 0; colony.phase !== "ready"; i++) {
    if (i % 50 === 0) assert.throws(() => colony.start({ a: 1, b: 1 }), /not ready/);
    colony.step();
  }
  colony.start({ a: 1, b: 1 });
  settle();
  assert.equal(colony.outcome!.sum, 2);
});

test("life: a sum can be called off at any moment", () => {
  const { colony, events, settle, allHome } = living({ ants: 7 });
  for (let after = 0; after < 3600; after += 97) {
    colony.start({ a: 15, b: 11 });
    for (let i = 0; i < after && colony.phase === "working"; i++) colony.step();
    if (colony.phase !== "working") break;
    colony.cancel();
    assert.equal(colony.phase, "tidying");
    const from = events.length;
    settle();
    assert.equal(colony.outcome, undefined);
    assert.ok(allHome(), `called off after ${after}`);
    const steps = new Set(events.slice(from).filter(e => e.type === "take-job").map(e => e.step));
    assert.ok([...steps].every(s => s === "Tidy up"), [...steps].join());       // all other work is dropped
    colony.start({ a: 9, b: 5 });
    settle();
    assert.equal(colony.outcome!.sum, 14, `sum after calling off at ${after}`);
  }
});

test("life: failing and going wrong are followed by tidying up too", () => {
  for (const [settings, wanted] of [
    [{ memoryRows: 6 }, "error"], [{ grains: 40 }, "error"],
    [{ memoryRows: 8, whenOut: "carry-on" }, "done"], [{ grains: 40, whenOut: "carry-on" }, "done"], [{ memoryRows: 5, cleanup: false, whenOut: "carry-on" }, "done"],
  ] as Array<[ColonySettings, string]>) {
    const { colony, settle, allHome } = living(settings);
    for (let i = 0; i < 12; i++) {
      colony.start({ a: 11, b: (i * 5) % 16 });
      settle();
      assert.equal(colony.phase, "ready", JSON.stringify(settings));
      assert.equal(colony.outcome!.status, wanted);
      assert.ok(allHome(), JSON.stringify(settings));
    }
  }
});

test("life: the dead stay dead, their pebbles come home, and the last death ends it", () => {
  const { colony, settle, allHome, until } = living({ ants: 3 });
  colony.start({ a: 7, b: 6 });
  until(() => colony.tick === 700);
  colony.kill(2);
  settle();
  assert.equal(colony.outcome!.sum, 13);
  assert.ok(allHome());

  colony.start({ a: 3, b: 2 });
  for (let i = 0; i < 300; i++) colony.step();
  colony.cancel();
  for (let i = 0; i < 20; i++) colony.step();
  colony.kill(3);                                          // while tidying up
  settle();
  assert.equal(colony.phase, "ready");
  assert.ok(allHome());

  colony.kill(1);
  colony.step();
  assert.equal(colony.phase, "dead");
  assert.throws(() => colony.start({ a: 1, b: 1 }), /dead/);
  for (let i = 0; i < 10; i++) colony.step();              // time goes on without them
});

test("life: the first sum of a colony is what runColony reports", () => {
  for (const settings of [{}, { ants: 3, memoryRows: 13, seed: 5 }, { memoryRows: 12, whenOut: "carry-on" as const }]) {
    const { colony, until } = living(settings);
    colony.start({ a: 5, b: 3 });
    until(() => !!colony.outcome);
    assert.deepEqual(colony.outcome, runColony({ a: 5, b: 3, ...settings }));
  }
});
