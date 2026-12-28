import type { Id, RowKey } from "../blackboard/types.js";

export type Job =
  | { kind: 'FillRow'; key: RowKey; count: number }     // place N grains
  | { kind: 'ClearRow'; rowId: Id };                    // evict grains

/** FIFO board; J defaults to the teleport demo's jobs, the colony posts its own kind. */
export class JobBoard<J = Job> {
  private q: J[] = [];
  enqueue(j: J) { this.q.push(j); }
  take(): J | undefined { return this.q.shift(); }
  get length() { return this.q.length; }
}
