// Same sum, same supplies, different ants: does it matter who gets back first?
import { runColony, type ColonyConfig } from "./colony.js";
import { judge, type Verdict } from "./verdict.js";

export interface Outcome {
  kind: Verdict["kind"];
  sum?: number;           // the answer given; absent for "error"
  count: number;
  seeds: number[];        // the colonies it happened to
  ticks: number;          // average
}

/** Runs colonies (seeds) 1..n and groups them by outcome, most common first. */
export function compareColonies(cfg: ColonyConfig, n: number): Outcome[] {
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new RangeError(`compare from 1 to 1000 colonies, got ${n}`);
  const groups = new Map<string, Outcome>();
  for (let seed = 1; seed <= n; seed++) {
    const r = runColony({ ...cfg, seed });
    const { kind } = judge(cfg, r);
    const key = `${kind} ${r.sum}`;
    const g = groups.get(key) ?? { kind, ...(r.sum !== undefined && { sum: r.sum }), count: 0, seeds: [], ticks: 0 };
    groups.set(key, g);
    g.count++;
    g.seeds.push(seed);
    g.ticks += r.ticks;
  }
  return [...groups.values()].map(g => ({ ...g, ticks: Math.round(g.ticks / g.count) })).sort((x, y) => y.count - x.count);
}
