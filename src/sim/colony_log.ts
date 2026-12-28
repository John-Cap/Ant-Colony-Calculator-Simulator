// What an onlooker would see on the board, event by event, in the words of the design slides.
import type { Vec2 } from "../world/geometry.js";
import type { StrategyStep } from "../strategy/brent_kung4.js";

export type LogType =
  // the life of the colony: a sum comes in; it is called off; everything goes back to the store; ready again
  | "sum" | "cancel" | "tidy" | "ready" | "all-dead"
  // the step list and job board
  | "step-start" | "gate-taken" | "gate-free" | "step-done" | "row-clearing" | "row-free" | "take-job"
  // an ant at a cell
  | "pick" | "drop" | "read" | "gate" | "find-row"
  // for drawing only, left out of the written log
  | "walk" | "idle" | "wander" | "look"
  // an ant dies, and its unfinished job goes back on the job board
  | "die" | "job-back"
  // a pebble lies somewhere without purpose and is marked for collection
  | "stray"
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
  sum?: { a: number; b: number; c0: number };        // for "sum"
  cell?: string;         // board cell the ant is at; for "walk", where it is heading; for "stray", where the pebble is
  pos?: Vec2;            // for "walk" and "wander", where the ant sets off; for "look", where it stands; for a pebble on the floor, where it lies
  to?: Vec2;             // for "walk" and "wander", where it is going, in a straight line; for "look", what it looks at
  speed?: number;        // for "walk" and "wander", board units per tick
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
  if (place === "floor") return `the spot where Ant ${role} died`;
  if (place === "inputs") return `input ${role}`;
  if (place === "output") return `output bit ${role}`;
  if (role === "pin") return `the ${gateName(place)} door`;
  if (place.startsWith("Gate")) return `${gateName(place)} input ${"ABC".indexOf(role.slice(-1)) + 1}`;
  if (place.startsWith("mem/")) return `${rowName(place)} '${COLUMNS[role] ?? role.replace(/^i/, "")}'`;
  return "the store";
}

export function stepName(s: StrategyStep): string {
  return s.kind === "output" ? `Output ${s.source}` : `Calculate ${s.target}`;
}

export function formula(s: Extract<StrategyStep, { kind: "compute" }>): string {
  const [x, y, z] = s.operands;
  if (s.gate === "GateORAND") return `${s.target} = ${x} OR (${y} AND ${z})`;
  return `${s.target} = ${x} ${s.gate === "GateXOR" ? "XOR" : "AND"} ${y}`;
}

const TROUBLE: ReadonlySet<LogType> = new Set(["die", "wait", "no-pebble", "overwrite", "lost-value", "cell-full", "stuck"]);
const UNWRITTEN: ReadonlySet<LogType> = new Set(["walk", "idle", "wander", "look"]);
/** Events for the full written log. */
export const isWritten = (e: LogEvent) => !UNWRITTEN.has(e.type);
/** Events for the short log: steps, trouble and the ending. */
export const isHeadline = (e: LogEvent) => !e.ant || TROUBLE.has(e.type);

export function formatEvent(e: LogEvent): string {
  const mark = TROUBLE.has(e.type) ? "!" : " ";
  return `${String(e.tick).padStart(6)} ${mark} ${(e.ant ?? "").padEnd(7)} ${(e.step ?? "").padEnd(17)} ${e.text}`;
}
