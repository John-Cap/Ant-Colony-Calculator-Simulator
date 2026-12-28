// Local viewer: serves the page and runs the sums it asks for.  npm run view
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { calculatorBoard } from "../config/calculator_board.js";
import type { Bit } from "../domain/symbols.js";
import { DEFAULTS, runColony, type WhenOut } from "../sim/colony.js";
import type { LogEvent } from "../sim/colony_log.js";
import { compareColonies } from "../sim/compare.js";
import { judge } from "../sim/verdict.js";

const PAGE = new URL("../../src/ui/index.html", import.meta.url);   // from dist/ui/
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
    a: num("a"), b: num("b"), c0: num("c0", DEFAULTS.c0) as Bit,
    ants: num("ants", DEFAULTS.ants), grains: num("grains", DEFAULTS.grains),
    memoryRows: num("memoryRows", DEFAULTS.memoryRows), gatesPerKind: num("gatesPerKind", DEFAULTS.gatesPerKind),
    seed: num("seed", DEFAULTS.seed),
    cleanup: flag("cleanup", DEFAULTS.cleanup),
    whenOut: (q.get("whenOut") ?? DEFAULTS.whenOut) as WhenOut,
  };
  for (const [k, max] of Object.entries(MAX) as Array<[keyof typeof MAX, number]>) {
    if (cfg[k] > max) throw new RangeError(`${k} can be at most ${max} in the viewer`);
  }
  return cfg;
}

function run(cfg: ReturnType<typeof settings>) {
  const events: LogEvent[] = [];
  const result = runColony(cfg, e => events.push(e));
  return { cfg, board: calculatorBoard(cfg), events, result, verdict: judge(cfg, result) };
}

export function createViewer() {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, type: string, body: string) =>
      res.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" }).end(body);
    try {
      if (url.pathname === "/") send(200, "text/html", readFileSync(PAGE, "utf8"));
      else if (url.pathname === "/run") send(200, "application/json", JSON.stringify(run(settings(url.searchParams))));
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
  createViewer()
    .on("error", (e: NodeJS.ErrnoException) => {
      console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use; set PORT to another number.` : e);
      process.exitCode = 1;
    })
    .listen(port, "127.0.0.1", () => console.log(`Ant colony viewer: http://localhost:${port}  (Ctrl+C to stop)`));
}
