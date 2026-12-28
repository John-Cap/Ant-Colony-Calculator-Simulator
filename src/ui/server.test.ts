import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createViewer } from "./server.js";

test("viewer: serves the page and the simulator, compares colonies, refuses bad input", async () => {
  const server = createViewer();
  server.keepAliveTimeout = 0;   // on a busy computer /compare can outlast the usual 5 s, and the next request would find its connection closed
  server.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const get = (path: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
  try {
    assert.match(await (await get("/")).text(), /<title>Ant colony calculator/);
    const lib = await get("/lib/sim/colony.js");
    assert.match(lib.headers.get("content-type")!, /javascript/);
    assert.match(await lib.text(), /class Colony/);
    const sticker = await get("/ants-inside.png");
    assert.equal(sticker.headers.get("content-type"), "image/png");
    assert.equal(Buffer.from(await sticker.arrayBuffer()).toString("latin1", 1, 4), "PNG");
    const groups = await (await get("/compare?a=5&b=3&ants=3&memoryRows=13")).json() as Array<{ count: number }>;
    assert.equal(groups.reduce((n, g) => n + g.count, 0), 100);
    for (const q of ["a=16&b=1", "b=1", "a=1&b=1&ants=1000", "a=1&b=1&whenOut=no", "a=x&b=1", "a=1&b=1&deathRisk=100"]) {
      assert.equal((await get(`/compare?${q}`)).status, 400, q);
    }
    for (const p of ["/../package.json", "/lib/../package.json", "/lib/%2e%2e/package.json", "/lib/nothing.js", "/run"]) {
      assert.equal((await get(p)).status, 404, p);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
