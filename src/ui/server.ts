// Local viewer: serves the page, and the simulator for the page to run.  npm run view
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import type { Bit } from "../domain/symbols.js";
import { DEFAULTS, type WhenOut } from "../sim/colony.js";
import { compareColonies } from "../sim/compare.js";

const PAGE = new URL("../../src/ui/index.html", import.meta.url);   // from dist/ui/
/** /lib/sim/colony.js is dist/sim/colony.js. No dots in the path, so nothing outside dist/ can be asked for. */
const LIBRARY = /^\/lib\/([a-z0-9_]+\/)*[a-z0-9_]+\.js$/i;
const library = (path: string) => new URL(`..${path.slice(4)}`, import.meta.url);
const STICKER = new URL("../../assets/Hand-Drawn Ants Inside Doodle.png", import.meta.url);
/** Keeps the page readable and the browser responsive; the simulator itself has no such limits. */
const MAX = { ants: 40, grains: 5000, memoryRows: 60, gatesPerKind: 3 };

function settings(q: URLSearchParams) {
  const num = (name: string, fallback?: number) => {
    const raw = q.get(name);
    return raw === null || raw === "" ? fallback ?? NaN : Number(raw);
  };
  const flag = (name: string, fallback: boolean) => {
    const raw = q.get(name) ?? String(fallback);
    if (raw !== "true" && raw !== "false") throw new RangeError(`${name} must be true or false, got ${raw}`);
    return raw === "true";
  };
  const cfg = {
    a: num("a"), b: num("b"), c0: num("c0", 0) as Bit,
    ants: num("ants", DEFAULTS.ants), grains: num("grains", DEFAULTS.grains),
    memoryRows: num("memoryRows", DEFAULTS.memoryRows), gatesPerKind: num("gatesPerKind", DEFAULTS.gatesPerKind),
    seed: num("seed", DEFAULTS.seed),
    deathRisk: num("deathRisk", 0) / 100,          // the page asks for a percentage
    cleanup: flag("cleanup", DEFAULTS.cleanup),
    whenOut: (q.get("whenOut") ?? DEFAULTS.whenOut) as WhenOut,
  };
  for (const [k, max] of Object.entries(MAX) as Array<[keyof typeof MAX, number]>) {
    if (cfg[k] > max) throw new RangeError(`${k} can be at most ${max} in the viewer`);
  }
  return cfg;
}

export function createViewer() {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, type: string, body: string) =>
      res.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" }).end(body);
    try {
      if (url.pathname === "/") send(200, "text/html", readFileSync(PAGE, "utf8"));
      else if (url.pathname === "/ants-inside.png") res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=3600" }).end(readFileSync(STICKER));
      else if (LIBRARY.test(url.pathname) && existsSync(library(url.pathname))) send(200, "text/javascript", readFileSync(library(url.pathname), "utf8"));
      else if (url.pathname === "/compare") send(200, "application/json", JSON.stringify(compareColonies(settings(url.searchParams), 100)));
      else send(404, "text/plain", "not found");
    } catch (e) {
      const bad = e instanceof RangeError;
      if (!bad) console.error(e);
      send(bad ? 400 : 500, "application/json", JSON.stringify({ error: bad ? e.message : "the simulator crashed; see the terminal" }));
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4173);
  const host = process.env.HOST ?? "127.0.0.1";   // this computer only; the Dockerfile sets 0.0.0.0
  createViewer()
    .on("error", (e: NodeJS.ErrnoException) => {
      console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use; set PORT to another number.` : e);
      process.exitCode = 1;
    })
    .listen(port, host, () => console.log(`Ant colony viewer: http://localhost:${port}  (Ctrl+C to stop)`));
}
