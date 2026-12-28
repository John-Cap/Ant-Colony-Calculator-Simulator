// The little adding machine in front of the colony. It only knows its keys and its display;
// the ants do the sums.
import type { Colony } from "../sim/colony.js";

/** The ants have four bits per number. */
const MOST = 15;

export class Calculator {
  private a = "";
  private b: string | undefined;           // unset until "+" is pressed
  /** What is on the display was given to the ants. */
  asked = false;
  /** Why the last key did nothing. */
  hint = "";

  constructor(private readonly colony: Pick<Colony, "phase" | "outcome" | "start" | "cancel">) {}

  /** Keys: "0".."9", "+", "=", "C". */
  press(key: string) {
    this.hint = "";
    if (key === "C") {
      this.colony.cancel();                // does nothing unless a sum is being worked out
      this.clear();
      return;
    }
    if (this.colony.phase !== "ready") {
      this.hint = this.colony.phase === "dead" ? "There are no ants left to do sums." : "Wait until every pebble is back in the store.";
      return;
    }
    if (/^[0-9]$/.test(key)) this.digit(key);
    else if (key === "+") this.plus();
    else if (key === "=") this.equals();
  }

  /** Whether this key can do anything now. */
  enabled(key: string): boolean { return key === "C" || this.colony.phase === "ready"; }

  get display(): string {
    const sum = this.b === undefined ? this.a || "0" : `${this.a} + ${this.b}`;
    if (!this.asked) return sum;
    const { outcome } = this.colony;
    return `${sum} = ${!outcome ? "…" : outcome.sum ?? "Error"}`;
  }

  private clear() { this.a = ""; this.b = undefined; this.asked = false; }

  private digit(d: string) {
    if (this.asked) this.clear();
    const next = String(Number((this.b ?? this.a) + d));
    if (Number(next) > MOST) { this.hint = `The ants count in four bits: ${MOST} at most.`; return; }
    if (this.b === undefined) this.a = next; else this.b = next;
  }

  private plus() {
    if (this.asked) {                      // carry on with the ants' answer, right or wrong
      const answer = this.colony.outcome?.sum;
      this.clear();
      if (answer !== undefined && answer <= MOST) this.a = String(answer);
      else if (answer !== undefined) { this.hint = `${answer} is too big to add to: ${MOST} at most.`; return; }
    }
    if (!this.a) { this.hint = "Type a number first."; return; }
    this.b ??= "";
  }

  private equals() {
    if (this.asked) return;
    if (!this.a || !this.b) { this.hint = "Type a sum first, such as 5 + 3."; return; }
    this.asked = true;
    this.colony.start({ a: Number(this.a), b: Number(this.b) });
  }

  /** The numbers last given to the ants. */
  get sum(): { a: number; b: number } | undefined {
    return this.asked ? { a: Number(this.a), b: Number(this.b) } : undefined;
  }
}
