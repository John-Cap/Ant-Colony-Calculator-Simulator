import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createViewer } from "./server.js";

test("viewer: serves the page, runs sums, refuses bad input", async () => {
  const server = createViewer().listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const get = (path: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
  try {
    assert.match(await (await get("/")).text(), /<title>Ant colony calculator/);
    const run = await (await get("/run?a=5&b=3&ants=2")).json() as { result: { sum: number }; events: unknown[]; cfg: { ants: number } };
    assert.equal(run.result.sum, 8);
    assert.equal(run.cfg.ants, 2);
    assert.ok(run.events.length > 500);
    const groups = await (await get("/compare?a=5&b=3&ants=3&memoryRows=13")).json() as Array<{ count: number }>;
    assert.equal(groups.reduce((n, g) => n + g.count, 0), 100);
    for (const q of ["a=16&b=1", "b=1", "a=1&b=1&ants=1000", "a=1&b=1&whenOut=no", "a=x&b=1"]) {
      assert.equal((await get(`/run?${q}`)).status, 400, q);
    }
    assert.equal((await get("/../package.json")).status, 404);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
