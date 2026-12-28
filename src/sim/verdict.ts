// Judges a finished run against theory. The ants never see any of this.
import { computeVirtual4 } from "../calc/virtual_adder.js";
import type { Bit, SymbolKey } from "../domain/symbols.js";
import type { ColonyConfig, ColonyResult } from "./colony.js";

export interface Verdict {
  /** "accident": the right sum, although a value on the way was wrong or was read from a lost row. */
  kind: "right" | "accident" | "wrong" | "error";
  text: string;
}

/** What every value should be, by symbol. */
export function theory(a: number, b: number, c0: Bit): Record<SymbolKey, Bit> {
  const v = computeVirtual4(a, b, { c0 });
  const t: Record<SymbolKey, Bit> = {};
  for (const k of ["A", "B", "P", "G", "C", "S"] as const) v[k].forEach((x, i) => { t[`${k}${i}`] = x; });
  for (const [s, x] of Object.entries(v.prefixP)) t[`P[${s}]`] = x;
  for (const [s, x] of Object.entries(v.prefixG)) t[`G[${s}]`] = x;
  return t;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function judge({ a, b, c0 = 0 }: ColonyConfig, r: ColonyResult): Verdict {
  if (r.status === "error") return { kind: "error", text: `Failed: ${r.error}` };

  const sum = `${a} + ${b}${c0 ? " + 1" : ""}`, want = a + b + c0;
  const should = theory(a, b, c0);
  const bad = Object.keys(r.values).filter(k => r.values[k] !== should[k]);     // in the order announced
  const first = bad[0] && `${bad[0]} came out as ${r.values[bad[0]]} instead of ${should[bad[0]]}`;
  const lost = r.lostReads[0];
  const lostText = lost && `an ant went to read ${lost.wanted}, but its row ${lost.found ? `already held ${lost.found}` : "had been cleared"}`;

  if (r.sum !== want) {
    const why = first ? `First to go wrong: ${first}.`
      : lostText ? `Every value was worked out correctly, but ${lostText}.`
      : "Every value was worked out correctly, but not every pebble made it to the output.";
    return { kind: "wrong", text: `The ants say ${sum} = ${r.sum}. It should be ${want}. ${why}` };
  }
  if (first || lostText) {
    const why = first ? first + (bad.length > 1 ? `, and ${count(bad.length - 1, "other value was", "other values were")} wrong too` : "")
      : `${lostText}. What it read happened to fit`;
    return { kind: "accident", text: `${sum} = ${want} is correct, but only by accident: ${why}.` };
  }
  const { pebblesMissed, rowsOverwritten } = r.stats;
  const trouble = [
    pebblesMissed && count(pebblesMissed, "missing pebble", "missing pebbles"),
    rowsOverwritten && count(rowsOverwritten, "overwritten row", "overwritten rows"),
  ].filter(Boolean).join(" and ");
  return { kind: "right", text: `${sum} = ${want}. The ants got it right${trouble ? `, and ${trouble} did no harm` : ""}.` };
}
