# The rules, and what changed

This describes what the simulator does today. The documents in [brainstorming](brainstorming) and [calculations_necessary](calculations_necessary) are the original design and have been left as they were. Where they say something else, this document and the code are right.

## What the pebbles do, and what they don't

The arithmetic is done with pebbles only. A value exists because an ant got through a gate and put a pebble in a memory row, or was blocked and didn't. The simulator reads values by looking at the spot; it never works them out. The tests check this by breaking a gate, which breaks the answer.

These things are **not** done with pebbles:

- **Organising.** The simulator keeps the job board, hands out jobs, and remembers which values are ready, which row holds which value and how many readers a value still has. Ants don't find a value by reading the labels in the table.
- **Gates as mechanisms.** A gate is a rule about which of its spots hold a pebble. There are no moving pins.
- **Judging.** The right values are calculated separately, after the sum is over, to give the verdict.

## The rules

**The colony**
1. The colony lives on between sums. It is ready, working, or clearing up.
2. A sum is over when all five output bits have been dealt with, when no ant can do anything any more, when all ants are dead, or when it is called off with C.
3. Then all ants drop what they were doing, and every pebble goes back to the store, including those of the inputs and the output. Only then can a new sum start.

**Pebbles**

4. There is a fixed number of pebbles. An ant carries one at a time. All pebbles come from the store, first come, first served, and nothing is set aside for work under way.
5. A pebble lying somewhere without purpose is marked, and an ant takes it back to the store: one dropped by a dying ant, or one in a row whose value nobody needs. If used rows stay taken, pebbles in rows are left alone.

**Steps and jobs**

6. A step ("Calculate P0") starts as soon as the values it needs are known. The steps are fixed: 24 values and 5 output bits, after laying out the inputs.
7. A step consists of jobs. Jobs go on the board in the order in which they come up. A free ant takes the first one; if several are free, the one with the lowest number goes first, wherever it is.
8. An ant does one job at a time and can't be given another until it is finished. Walking is part of the job.

**Making a value**

9. An ant reserves a memory row. The row is labelled with the kind of value and its column, or the two ends of a block of columns.
10. When a gate of the right kind is free, the values needed are copied into it. A gate holds one calculation at a time. Ants don't queue at gates; the calculation waits.
11. An ant tries the gate with a pebble of its own. If it gets through, that pebble goes into the row as the value. If not, it goes back to the store.
12. When the row is labelled and the gate has been tried, the row is marked read ready, and the value is known. The gate is emptied straight after the try.

**Memory rows**

13. A row is free if it has neither a Reserved nor a Read ready pebble. An ant picks the first free row from the top, and looks again if another ant got there first.
14. When a value has been read for the last time, an ant removes the Reserved pebble. A row that is read ready but not reserved is cleared, Read ready last.
15. This can be switched off. Rows then stay taken until the sum is over.

**When something runs out** (a setting)

16. *Wait, then error*: the ant waits, holding whatever it holds. If no ant can do anything any more, the sum fails with "out of pebbles", "out of memory" or both. The answer is never wrong.
17. *Carry on regardless*: without a pebble, the ant does its job anyway and the spot stays empty, which reads as 0. Without a free row, it takes the row that was taken longest ago, needed or not. The sum always finishes if ants are left, but the answer can be wrong, or right by accident.

**Ants**

18. Ants walk in straight lines at a constant speed, up to 15% faster or slower than average. The seed decides who is how fast. They walk through walls and each other.
19. Idle ants stroll and look around. They can be given a job at any moment and set off from where they are.
20. Ants can die, on command or at random. What is left of a dead ant's job goes to the front of the job board. Only the unfinished part is redone: a gate that has been tried is not tried again.

## What changed from the original design

| Original | Now | Why |
|---|---|---|
| A row stays until its Reserved pebble is removed; not said by whom or when (ant_board, slide 5) | An ant removes it after the value has been read for the last time | A rule was needed, and this frees rows without losing anything |
| An ant that comes across an unreserved row clears it (ant_board, slide 6) | Clearing is put on the job board, one job per pebble, Read ready last | Several ants can help, and nobody can take a half-cleared row |
| G0 is calculated once P0 is available (calc.docx; spawning_jobs, slide 13) | G and P both start when A and B are known | G doesn't depend on P |
| Place a grain in A0, A1, A2 and A3 (calc.docx) | Only where the number has a 1 | An empty spot is a 0 |
| No step for emptying the gate (calc.docx) | The gate is emptied after every try | Left-over pebbles would spoil the next calculation. The slides do have this step |
| P of a block at the combo gate (ant_board, slide 4) or the AND gate (slide 8) | At the AND gate | The slides disagree; the AND gate is enough |
| Trying the gate and recording the result are separate jobs (spawning_jobs, slides 11 and 12) | One job: the pebble that gets through becomes the value | Fits the idea of walking through with a pebble |
| Each S is carried to the output (ant_board, slide 8) | C4 as well | Without it, answers above 15 are wrong |
| "Out-of-memory behavior for demonstrations" (game_plan) | Two settings: fail, or carry on and perhaps be wrong | Both turned out to be worth watching |
| Retry, timeout and backoff when blocked (game_plan) | An ant that has to wait keeps waiting | Getting stuck is part of the show |

**New since the original design:** different speeds, idle ants that wander, dying ants and returned jobs, collecting stray pebbles, the colony that lives on between sums, the calculator, and the verdict "right by accident".

**Planned but not built:** walls and routes around them, ants avoiding each other, the sector grid, special roles for ants, saving and restoring a colony, and numbers of more than four bits. More bits also need more index columns in the memory table.

## Mistakes in the original documents

The code uses the right versions. As written:

- **ant_board, slide 4:** `C_i = G_i:0 OR (P_i:0 AND C0)` should be `C_i+1 = ...`. Slide 10 and the game plan have it right.
- **ant_board, slide 10:** (G,P)3:0 needs (G,P)3:2 and (G,P)1:0, not (G,P)3 and (G,P)0. And (G,P)2:0 needs (G,P)2 as well as (G,P)1:0.
- **ant_board, slide 9e:** only C3 has to wait for (G,P)2:0.
- **ant_board, slide 1:** the combo gate also opens for 1 OR (0 AND 1) and 1 OR (1 AND 1).
- **ant_board, slide 4:** in the block formulas, R is the half with the *higher* columns. The slide doesn't say so, and it is on the left when written down.
- **game_plan, 7.2:** the final check should be A + B + C0.

## How much is enough

Measured with 6 ants and one gate of each kind, over all 512 sums (A and B from 0 to 15, C0 0 or 1), each with one of 50 colonies:

| Supplies | Sums that failed |
|---|---|
| 24 rows, 250 pebbles | 0 |
| 13 rows | 0 |
| 12 rows | 6 |
| 11 rows | 158 |
| 80 pebbles | 0 |
| 70 pebbles | 25 |
| 23 rows that stay taken | 512 |

These are measurements, not guarantees: other colonies can turn out differently when supplies are this tight. Fewer ants need more rows, because an ant waiting for a row can't help to clear one.

## Old code

`npm run demoCLA4` is the demo from before the ants worked. It calculates every value in advance and moves no pebbles. `src/demo`, `src/oracle`, `src/drivers` and `src/engine/step_engine.ts` exist only for that demo. `src/memory`, `src/examples`, `src/world/reservations.ts`, `src/components/memrow_driver.ts` and `src/components/oa21_driver.ts` are not used by the simulator either.
