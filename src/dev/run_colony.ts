// Headless colony runner.
//   node dist/dev/run_colony.js <A> <B> [C0] [--ants N] [--grains N] [--rows N] [--gates N]
//                               [--seed N] [--compare N]   N colonies with different ant speeds
//                               [--risk PERCENT]   chance that an ant dies per 1000 ticks
//                               [--kill ANT@TICK]  a certain death; may be repeated
//                               [--no-cleanup] [--when-out error|carry-on] [--log steps|all] [--log-file FILE]
//   node dist/dev/run_colony.js --sweep       comparison table for a range of colonies
import { writeFileSync } from "node:fs";
import { computeVirtual4 } from "../calc/virtual_adder.js";
import type { Bit } from "../domain/symbols.js";
import { DEFAULTS, runColony, type ColonyConfig, type ColonyResult, type WhenOut } from "../sim/colony.js";
import { compareColonies } from "../sim/compare.js";
import { judge } from "../sim/verdict.js";
import { formatEvent, isHeadline, isWritten } from "../sim/colony_log.js";

const FLAGS = { "--ants": "ants", "--grains": "grains", "--rows": "memoryRows", "--gates": "gatesPerKind", "--seed": "seed" } as const;

function describe(cfg: ColonyConfig, r: ColonyResult) {
  const check = {
    right: "ok", accident: "ok BY ACCIDENT", wrong: `WRONG (${cfg.a + cfg.b + (cfg.c0 ?? 0)})`, error: r.error?.split(":")[0],
  };
  return {
    "A+B+C0": `${cfg.a}+${cfg.b}+${cfg.c0 ?? 0}`,
    ants: cfg.ants ?? DEFAULTS.ants,
    grains: cfg.grains ?? DEFAULTS.grains,
    rows: cfg.memoryRows ?? DEFAULTS.memoryRows,
    gates: cfg.gatesPerKind ?? DEFAULTS.gatesPerKind,
    answer: r.sum ?? "-",
    check: check[judge(cfg, r).kind],
    ticks: r.ticks,
    jobs: r.stats.jobs,
    peakGrains: r.stats.peakGrainsOut,
    peakRows: r.stats.peakRows,
    rowWait: r.stats.waitedForRow,
    died: r.stats.antsDied,
    missed: r.stats.pebblesMissed,
    overwritten: r.stats.rowsOverwritten,
  };
}

/** How all 256 sums (C0 = 0) turn out for one colony. */
function tally(cfg: Partial<ColonyConfig>) {
  const t = { right: 0, accident: 0, wrong: 0, error: 0, ticks: 0 };
  for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
    const r = runColony({ ...cfg, a, b });
    t[judge({ a, b }, r).kind]++;
    t.ticks += r.ticks / 256;
  }
  return { ...cfg, ...t, ticks: Math.round(t.ticks) };
}

function sweep() {
  const base = { a: 11, b: 3 };
  const show = (title: string, cfgs: ColonyConfig[]) => {
    console.log(`\n${title}`);
    console.table(cfgs.map(c => describe(c, runColony(c))));
  };
  show("Plenty of everything", [[0, 0, 0], [5, 3, 0], [11, 3, 0], [9, 6, 1], [15, 1, 0], [15, 15, 1]]
    .map(([a, b, c0]) => ({ a: a!, b: b!, c0: c0 as Bit })));
  show("Number of ants", [1, 2, 4, 6, 12, 24].map(ants => ({ ...base, ants })));
  show("Gates of each kind (24 ants)", [1, 2, 3].map(gatesPerKind => ({ ...base, ants: 24, gatesPerKind })));

  for (const whenOut of ["error", "carry-on"] as WhenOut[]) {
    console.log(`\nAll 256 sums, running short, whenOut = ${whenOut} (ticks = average)`);
    console.table([
      ...[24, 20].map(memoryRows => tally({ whenOut, cleanup: false, ants: 6, grains: 250, memoryRows })),
      ...[20, 12, 10, 8].map(memoryRows => tally({ whenOut, cleanup: true, ants: 6, grains: 250, memoryRows })),
      ...[1, 3, 24].map(ants => tally({ whenOut, cleanup: true, ants, grains: 250, memoryRows: 12 })),
      tally({ whenOut, cleanup: true, ants: 6, grains: 60, memoryRows: 24 }),
    ]);
  }
}

function single(args: string[]) {
  const nums: number[] = [];
  const opts: Partial<Record<(typeof FLAGS)[keyof typeof FLAGS], number>> & { whenOut?: WhenOut; cleanup?: boolean; deathRisk?: number } = {};
  const kills: Array<{ ant: number; tick: number }> = [];
  let compare: number | undefined, detail: string | undefined, logFile: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const flag = FLAGS[args[i] as keyof typeof FLAGS];
    if (flag) opts[flag] = Number(args[++i]);
    else if (args[i] === "--when-out") opts.whenOut = args[++i] as WhenOut;    // checked by runColony
    else if (args[i] === "--risk") opts.deathRisk = Number(args[++i]) / 100;
    else if (args[i] === "--kill") {
      const [ant, tick] = (args[++i] ?? "").split("@").map(Number);
      kills.push({ ant: ant ?? NaN, tick: tick ?? NaN });
    } else if (args[i] === "--no-cleanup") opts.cleanup = false;
    else if (args[i] === "--compare") compare = Number(args[++i]);
    else if (args[i] === "--log") detail = args[++i] ?? "";
    else if (args[i] === "--log-file") logFile = args[++i] ?? "";
    else nums.push(Number(args[i]));
  }
  const [a, b, c0 = 0] = nums;
  if (a === undefined || b === undefined || nums.length > 3) {
    throw new RangeError("usage: run_colony <A> <B> [C0] [--ants N] [--grains N] [--rows N] [--gates N] [--seed N] [--compare N] [--risk PERCENT] [--kill ANT@TICK] [--no-cleanup] [--when-out error|carry-on] [--log steps|all] [--log-file FILE]  |  --sweep");
  }
  const cfg: ColonyConfig = { a, b, c0: c0 as Bit, kills, ...opts };
  if (compare !== undefined) {
    console.log(`${a} + ${b}, same supplies, ${compare} colonies with different ant speeds:`);
    console.table(compareColonies(cfg, compare).map(({ kind, sum, count, seeds, ticks }) =>
      ({ outcome: kind, answer: sum ?? "-", colonies: count, "average ticks": ticks, "try --seed": seeds.slice(0, 5).join(", ") })));
    return;
  }
  if (logFile !== undefined) detail ??= "all";
  if (detail !== undefined && detail !== "steps" && detail !== "all") throw new RangeError("--log must be steps or all");
  if (logFile === "") throw new RangeError("--log-file needs a file name");

  const lines = [`  tick   who     step              what happens`];
  const r = runColony(cfg, detail && (e => { if (detail === "all" ? isWritten(e) : isHeadline(e)) lines.push(formatEvent(e)); }));
  if (logFile) {
    writeFileSync(logFile, lines.join("\n") + "\n");
    console.log(`Log: ${lines.length - 1} events written to ${logFile}`);
  } else if (detail) console.log(lines.join("\n"));
  console.table([describe(cfg, r)]);
  console.log(judge(cfg, r).text);
  if (r.error) {
    process.exitCode = 1;
    return;
  }
  const v = computeVirtual4(a, b, { c0: cfg.c0! });
  const row = (k: "A" | "B" | "P" | "G" | "C" | "S") => ({
    ants: Array.from({ length: k === "C" ? 5 : 4 }, (_, i) => r.values[`${k}${i}`]).reverse().join(""),
    theory: [...v[k]].reverse().join(""),
  });
  console.log("Bits, highest first (ants = read off the board, theory = virtual adder):");
  console.table({ A: row("A"), B: row("B"), P: row("P"), G: row("G"), C: row("C"), S: row("S") });
  if (r.sum !== a + b + c0) process.exitCode = 1;
}

try {
  const args = process.argv.slice(2);
  if (args[0] === "--sweep") sweep(); else single(args);
} catch (e) {
  if (!(e instanceof RangeError)) throw e;
  console.error(e.message);
  process.exitCode = 1;
}
