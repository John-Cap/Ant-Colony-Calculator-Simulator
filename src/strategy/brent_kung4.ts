import { keyOf, type SymbolKey } from "../domain/symbols.js";

/**
 * 4-bit Brent-Kung adder as data: which value is made at which gate from which values.
 * Contains no arithmetic; the answer only appears when ants work the gates.
 */
export type GateKind = "GateXOR" | "GateAND" | "GateORAND";

export type StrategyStep =
  | { kind: "compute"; target: SymbolKey; gate: GateKind; operands: SymbolKey[] }
  | { kind: "output"; source: SymbolKey; bit: number };

const xor = (target: SymbolKey, x: SymbolKey, y: SymbolKey): StrategyStep =>
  ({ kind: "compute", target, gate: "GateXOR", operands: [x, y] });
const and = (target: SymbolKey, x: SymbolKey, y: SymbolKey): StrategyStep =>
  ({ kind: "compute", target, gate: "GateAND", operands: [x, y] });
/** x | (y & z) */
const orAnd = (target: SymbolKey, x: SymbolKey, y: SymbolKey, z: SymbolKey): StrategyStep =>
  ({ kind: "compute", target, gate: "GateORAND", operands: [x, y, z] });

const G = (hi: number, lo = hi) => keyOf("G", hi === lo ? hi : [hi, lo]);
const P = (hi: number, lo = hi) => keyOf("P", hi === lo ? hi : [hi, lo]);
const C = (i: number) => keyOf("C", i);
const S = (i: number) => keyOf("S", i);

const bit = (i: number) => [
  xor(P(i), keyOf("A", i), keyOf("B", i)),
  and(G(i), keyOf("A", i), keyOf("B", i)),
];
/** [hi:lo] = [hi:mid] o [mid-1:lo]; the HIGHER half supplies the lone G and the gating P. */
const combine = (hi: number, mid: number, lo: number) => [
  and(P(hi, lo), P(hi, mid), P(mid - 1, lo)),
  orAnd(G(hi, lo), G(hi, mid), P(hi, mid), G(mid - 1, lo)),
];
/** C(i+1) = G[i:0] | (P[i:0] & C0) */
const carry = (i: number) => orAnd(C(i + 1), G(i, 0), P(i, 0), C(0));
const sum = (i: number): StrategyStep[] => [
  xor(S(i), P(i), C(i)),
  { kind: "output", source: S(i), bit: i },
];

/**
 * Every step's operands are produced by earlier steps. Steps start when their operands are
 * known; this order only decides who goes first when several become available together.
 */
export const BRENT_KUNG_4: readonly StrategyStep[] = [
  ...bit(0), ...sum(0), carry(0),
  ...bit(1), ...sum(1), ...combine(1, 1, 0), carry(1),
  ...bit(2), ...sum(2), ...combine(2, 2, 0), carry(2),
  ...bit(3), ...sum(3), ...combine(3, 3, 2), ...combine(3, 2, 0), carry(3),
  { kind: "output", source: C(4), bit: 4 },
];
