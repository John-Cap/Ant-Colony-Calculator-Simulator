// What an onlooker would see on the board, event by event, in the words of the design slides.
import type { StrategyStep } from "../strategy/brent_kung4.js";

export type LogType =
  // the step list and job board
  | "step-start" | "gate-taken" | "gate-free" | "step-done" | "row-clearing" | "row-free" | "take-job"
  // an ant at a cell
  | "pick" | "drop" | "read" | "gate" | "find-row"
  // for drawing only, left out of the written log
  | "walk" | "idle"
  // trouble
  | "wait" | "no-pebble" | "overwrite" | "lost-value" | "cell-full"
  // the end
  | "finish" | "stuck";

export interface LogEvent {
  tick: number;
  type: LogType;
  text: string;
  ant?: string;          // "Ant 1"; absent for step-level events
  step?: string;         // "Calculate P0"
  job?: number;
  cell?: string;         // board cell the ant is at; for "walk", where it is heading
}

const GATE_NAMES: Record<string, string> = { GateXOR: "XOR gate", GateAND: "AND gate", GateORAND: "AND/OR gate" };
const COLUMNS: Record<string, string> = { Val: "Value", Reserved: "Reserved", Ready: "Read ready" };

export const antName = (index: number) => `Ant ${index + 1}`;
/** "mem/row-00" -> "row 1", as numbered on the slides */
export const rowName = (rowId: string) => `row ${Number(rowId.slice(-2)) + 1}`;
/** "GateXOR:0" -> "XOR gate"; further gates of the same kind are numbered from 2 */
export const gateName = (gate: string) => {
  const [kind, n] = gate.split(":");
  return GATE_NAMES[kind!]! + (n === "0" ? "" : ` ${Number(n) + 1}`);
};

export function cellName(cellId: string): string {
  const at = cellId.lastIndexOf("/");
  const place = cellId.slice(0, at), role = cellId.slice(at + 1);
  if (place === "inputs") return `input ${role}`;
  if (place === "output") return `output bit ${role}`;
  if (role === "pin") return `the ${gateName(place)} door`;
  if (place.startsWith("Gate")) return `${gateName(place)} input ${"ABC".indexOf(role.slice(-1)) + 1}`;
  if (place.startsWith("mem/")) return `${rowName(place)} '${COLUMNS[role] ?? role.replace(/^i/, "")}'`;
  return "the pile";
}

export function stepName(s: StrategyStep): string {
  return s.kind === "output" ? `Output ${s.source}` : `Calculate ${s.target}`;
}

export function formula(s: Extract<StrategyStep, { kind: "compute" }>): string {
  const [x, y, z] = s.operands;
  if (s.gate === "GateORAND") return `${s.target} = ${x} OR (${y} AND ${z})`;
  return `${s.target} = ${x} ${s.gate === "GateXOR" ? "XOR" : "AND"} ${y}`;
}

const TROUBLE: ReadonlySet<LogType> = new Set(["wait", "no-pebble", "overwrite", "lost-value", "cell-full", "stuck"]);
/** Events for the full written log. */
export const isWritten = (e: LogEvent) => e.type !== "walk" && e.type !== "idle";
/** Events for the short log: steps, trouble and the ending. */
export const isHeadline = (e: LogEvent) => !e.ant || TROUBLE.has(e.type);

export function formatEvent(e: LogEvent): string {
  const mark = TROUBLE.has(e.type) ? "!" : " ";
  return `${String(e.tick).padStart(6)} ${mark} ${(e.ant ?? "").padEnd(7)} ${(e.step ?? "").padEnd(17)} ${e.text}`;
}
