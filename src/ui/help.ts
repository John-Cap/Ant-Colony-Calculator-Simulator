// The texts behind "How does this work?" and the ? buttons. Gate tables, formulas and the worked
// example are taken from the simulator itself, so they always say what the ants really do.
import { calculatorBoard } from "../config/calculator_board.js";
import { loadBoard } from "../config/loader.js";
import { driverFor } from "../components/drivers.js";
import "../components/index.js";
import { formula } from "../sim/colony_log.js";
import { theory } from "../sim/verdict.js";
import { BRENT_KUNG_4, type GateKind } from "../strategy/brent_kung4.js";

export interface Table { head: string[]; rows: string[][]; }
/** One piece of a text; the page decides how it looks. A "●" in a table is a pebble. */
export type Block = { h: string } | { p: string } | { ul: string[] } | { ol: string[] } | { table: Table } | { topics: true };
export interface Topic { id: string; title: string; short: string; blocks: Block[]; }

const PEBBLE = "●";

/** Every way to load a gate, and what the simulator's gate then does. */
export function gateTable(kind: GateKind): Table {
  const board = loadBoard(calculatorBoard({ memoryRows: 1, gatesPerKind: 1 }));
  const gate = board.sectors.flatMap(s => s.components).find(c => c.kind === kind)!;
  const inputs = gate.cells.filter(c => c.tags[0] !== "pin");
  const rows = Array.from({ length: 2 ** inputs.length }, (_, n) => {
    inputs.forEach((c, i) => { c.occupancy = (n >> (inputs.length - 1 - i)) & 1; });
    const out = driverFor(kind).evaluate!(gate).out;
    return [...inputs.map(c => c.occupancy ? PEBBLE : ""), out ? "gets through: 1" : "blocked: 0"];
  });
  return { head: [...inputs.map((_, i) => `in ${i + 1}`), "The ant"], rows };
}

const worksOut = (kind: GateKind): string[] =>
  BRENT_KUNG_4.flatMap(s => s.kind === "compute" && s.gate === kind ? [formula(s)] : []);

/** All values of one sum, column by column. */
export function workedExample(a: number, b: number): Table {
  const t = theory(a, b, 0), row = (label: string, key: string, columns: number[]) =>
    [label, ...[4, 3, 2, 1, 0].map(i => columns.includes(i) ? String(t[`${key}${i}`]) : "")];
  const bits = [3, 2, 1, 0];
  const carry = row("Carry coming in (C)", "C", [4, ...bits]);
  return {
    head: ["Column", "16", "8", "4", "2", "1"],
    rows: [
      row(`A = ${a}`, "A", bits), row(`B = ${b}`, "B", bits),
      row("Exactly one has a 1 (P)", "P", bits), row("Both have a 1 (G)", "G", bits),
      carry,
      [`Answer = ${a + b}`, carry[1]!, ...row("", "S", bits).slice(2)],
    ],
  };
}

export function overview({ a, b } = { a: 5, b: 3 }): Block[] {
  return [
    { p: "The ants can't add. All they do is carry pebbles from one spot to another and try to walk through doors. A pebble in a spot means 1 and an empty spot means 0. Whether a door opens depends on the pebbles in front of it, and that is what does the arithmetic." },

    { h: "From = to the answer" },
    { ol: [
      "The two numbers are laid out in binary on the input tracks: one pebble for every 1.",
      "For each of the four columns the ants work out two values. P is 1 if exactly one of the numbers has a 1 there. G is 1 if both do, which means the column makes a carry.",
      "The P's and G's of neighbouring columns are combined into blocks. G[1:0], for example, says whether columns 1 and 0 together make a carry. This saves working out the carries one after the other.",
      "From those blocks follow the carries, C1 to C4.",
      "Each bit of the answer, S0 to S3, is worked out from that column's P and the carry coming in.",
      "S0 to S3 and the last carry, C4, are copied to the output, where they can be read as one binary number.",
    ] },
    { p: "Engineers call this a Brent-Kung adder. The ants work on many values at once: a calculation starts as soon as the values it needs are known." },

    { h: `Worked example: ${a} + ${b}` },
    { table: workedExample(a, b) },

    { h: "How one value is made" },
    { p: "A sum takes 24 values, and each is made in the same way, by whichever ants happen to be free:" },
    { ol: [
      "Reserve a free row in the memory table.",
      "Label the row with pebbles, so that it says which value it is for.",
      "When the right gate is free, copy the values that are needed into it.",
      "Try to walk through the gate with a pebble. Getting through means 1, and that pebble goes into the row as its value. Being blocked means 0, and the pebble goes back to the store.",
      "Mark the row as read ready. Now other calculations can use the value.",
      "Meanwhile, empty the gate for the next calculation. When nobody needs the value any more, the row is cleared as well.",
    ] },

    { h: "When it goes wrong" },
    { p: "The ants stick to their procedure, whatever happens. With too few pebbles or memory rows they can all end up waiting for each other. If they are told to carry on regardless, they can also give a wrong answer, or the right one by accident. No two ants are equally fast, so who happens to be back first can decide how a tight sum ends. With plenty of pebbles and rows, the answer is right as long as there are ants alive to finish it." },

    { h: "What is not done with pebbles" },
    { ul: [
      "The organising. The simulator keeps the job board, hands out the jobs, and remembers which values are ready, which row they are in and who still needs them.",
      "The gates have no moving parts here. The simulator looks at which spots hold a pebble and applies the gate's rule.",
      "The check. The right answer is looked up only after the ants have finished, to say whether they got it right.",
    ] },

    { h: "The parts" },
    { topics: true },
  ];
}

export const TOPICS: Topic[] = [
  {
    id: "calculator", title: "The calculator", short: "Starting and stopping sums",
    blocks: [
      { p: "Type a sum of two numbers from 0 to 15 and press =. The ants count in four bits per number, so 15 is as far as they go. Your keyboard works too: Enter is =, and Escape is C." },
      { h: "The colony is always doing one of three things" },
      { ul: [
        "Ready. You can type a sum. The ants have nothing to do and wander about.",
        "Working. The ants work on the sum. Only C can be pressed.",
        "Clearing up. The ants have dropped whatever they were doing and carry every pebble back to the store, also those of the numbers and the answer. Only then can the next sum come in.",
      ] },
      { p: "Clearing up starts as soon as the last bit of the answer is in place, when the sum fails, or when you press C. If all ants are dead, nothing happens any more until you start a new colony." },
      { h: "The verdict" },
      { ul: [
        "Right: the answer is correct, and so was every value on the way.",
        "Right by accident: the answer is correct, but a value on the way was wrong or was read from a row that had been lost.",
        "Wrong: with the first value that went wrong, if there is one.",
        "Error: all ants were stuck or dead before the answer was complete.",
      ] },
    ],
  },
  {
    id: "InputTracks", title: "Input tracks", short: "The two numbers in binary",
    blocks: [
      { p: "This is where the two numbers are laid out, A above B. The columns are worth 8, 4, 2 and 1. A pebble means that the column counts: pebbles in columns 2 and 0 make 4 + 1 = 5." },
      { p: "Ants only bring pebbles for the ones. A spot that should stay empty counts as 0 from the start; a 1 counts once its pebble lies there. As soon as both bits of a column are known, the ants can start on that column, even if the rest is still being laid out." },
      { p: "The pebbles stay until the sum is over, because the ants come back to look at them." },
      { p: "C0 is a carry coming in from the right. The calculator never uses it, so here it is always empty. On the command line it can be set to 1." },
    ],
  },
  {
    id: "Repo", title: "Pebble store", short: "Where all pebbles come from and go back to",
    blocks: [
      { p: "Every pebble comes from here and goes back here. Between sums they are all in the store. Pebbles are never made or lost: the simulator counts them at every tick." },
      { p: "An ant carries one pebble at a time and doesn't have a stock of its own, so almost every job means a trip to the store. It is first come, first served; nothing is set aside for work already under way." },
      { h: "When the store is empty" },
      { ul: [
        "Wait, then error: the ant waits here until somebody brings a pebble back. If nobody can do anything any more, the sum fails: out of pebbles.",
        "Carry on regardless: the ant does its job without a pebble. The spot it was for stays empty, and that reads as 0.",
      ] },
      { p: "A pebble that lies somewhere without purpose is marked, and an ant brings it back. That goes for a pebble dropped by a dying ant, which gets a yellow ring, and for one left in a memory row that nobody needs. If used rows are set to stay taken, pebbles in rows stay where they are until the sum is over." },
    ],
  },
  {
    id: "GateXOR", title: "XOR gate", short: "Opens for exactly one pebble",
    blocks: [
      { p: "This door opens if exactly one pebble has been put in. The idea is a pin with a hole in it, resting on the pebbles. With none the hole is too low, with two it is too high, and with one it lines up with the passage." },
      { table: gateTable("GateXOR") },
      { h: "What it is used for" },
      { p: "P: does exactly one of the two numbers have a 1 in this column? And S, the bits of the answer: P together with the carry coming in." },
      { ul: worksOut("GateXOR") },
    ],
  },
  {
    id: "GateAND", title: "AND gate", short: "Opens for two pebbles",
    blocks: [
      { p: "This door opens only if both spots hold a pebble. The idea is two pins one behind the other. Each lets the ant past only when a pebble has lifted it, so one closed pin is enough to stop it." },
      { table: gateTable("GateAND") },
      { h: "What it is used for" },
      { p: "G: do both numbers have a 1 in this column? And P for a block of columns: would a carry coming in on the right pass through the whole block?" },
      { ul: worksOut("GateAND") },
    ],
  },
  {
    id: "GateORAND", title: "AND/OR gate", short: "Two ways through",
    blocks: [
      { p: "This door has two ways through: past the pin of spot 1, or past the pins of spots 2 and 3 one after the other. So it opens for 1 OR (2 AND 3)." },
      { table: gateTable("GateORAND") },
      { h: "What it is used for" },
      { p: "G for a block of columns: the left half makes a carry itself, OR the left half passes on a carry AND the right half makes one. The carries C1 to C4 work the same way, with C0 as the carry coming in." },
      { ul: worksOut("GateORAND") },
      { p: "Columns that make a carry themselves never pass one on as well. So as long as nothing goes wrong, spots 1 and 2 are never both filled." },
    ],
  },
  {
    id: "gates", title: "Using a gate", short: "Load, try, empty",
    blocks: [
      { p: "All three kinds of gate are used in the same way, for one calculation at a time:" },
      { ol: [
        "Load. For each value that is needed, an ant looks at where it is kept. If there is a pebble, the ant fetches another one from the store and puts it in the gate. The original stays where it is, for others who need it. If there is no pebble, nothing has to be put in.",
        "Try. When everything is loaded, an ant fetches a pebble and tries the door. If it gets through, it takes that pebble to the memory row: the value is 1. If it is blocked, it takes the pebble back to the store: the value is 0.",
        "Empty. Right after the try, ants take the pebbles out of the gate. Only when it is empty can the next calculation use it.",
      ] },
      { p: "Ants don't queue at a gate. A calculation that has its memory row waits until a gate of the right kind is free, and the ants do other jobs in the meantime. With more gates of each kind, more calculations can go on at once." },
    ],
  },
  {
    id: "MemoryHousing", title: "Memory table", short: "Where values are kept",
    blocks: [
      { p: "Every value that is worked out gets a row. The row says what it is by means of pebbles: one for the kind of value (P, G, C or S), and one for its column, or two for the ends of a block. A pebble under Value means 1; no pebble means 0. The text under \"Reads as\" is only there for you." },
      { p: "Two more pebbles tell what state the row is in:" },
      { table: { head: ["Reserved", "Read ready", "The row is"], rows: [
        ["", "", "free"],
        [PEBBLE, "", "being filled in; its value can't be used yet"],
        [PEBBLE, PEBBLE, "holding a value"],
        ["", PEBBLE, "no longer needed and being cleared"],
      ] } },
      { h: "Taking and clearing rows" },
      { ul: [
        "An ant that needs a row fetches a pebble, goes to the top of the table and picks the first free row. If another ant takes that row before it gets there, it looks again.",
        "When a value has been read for the last time, an ant takes away the Reserved pebble. Other jobs then clear the rest of the row, with Read ready last, so nobody can take a row that is half cleared.",
        "You can also set used rows to stay taken. Then a row is only cleared when the sum is over, and a sum needs 24 rows.",
      ] },
      { h: "When no row is free" },
      { ul: [
        "Wait, then error: the ant waits at the table, holding its pebble. An ant that waits doesn't clear rows either, so a small colony can get stuck with everybody waiting. Then the sum fails: out of memory.",
        "Carry on regardless: the ant takes over the row that was taken longest ago, needed or not. Whoever comes for the old value reads whatever is there by then.",
      ] },
    ],
  },
  {
    id: "OutputTrack", title: "Output", short: "The answer in binary",
    blocks: [
      { p: "The five spots are worth 16, 8, 4, 2 and 1. As soon as a bit of the answer is known, an ant looks at it in the memory table and, if it is a 1, brings a pebble here. S0 to S3 go to columns 0 to 3. The last carry, C4, goes to column 4: it is worth 16." },
      { p: "The sum is over once all five bits have been dealt with. The answer is whatever the pebbles here say at that moment, right or wrong." },
    ],
  },
  {
    id: "ants", title: "The ants", short: "Speed, idling and dying",
    blocks: [
      { p: "An ant does one job at a time, and nobody can give it another until that one is done. Walking is part of the job, and it takes time: ants walk in a straight line at a constant speed. The percentage in the list shows how much faster or slower an ant is than average, up to 15%. The colony number decides who gets which speed." },
      { ul: [
        "Brown: busy. A blue pebble at its head means it is carrying one.",
        "Red: in trouble, such as waiting for a pebble or a memory row.",
        "Grey: idle. It strolls about or stops to look around, and can be given a job at any moment. It then sets off from where it is.",
        "Crossed out: dead.",
      ] },
      { p: "Ants can die: by the Kill button, or at random if you set a risk of dying. A dead ant stays where it fell and drops the pebble it was carrying. What was left of its job goes back to the front of the job board, for the next free ant. Only the unfinished part is done again. An ant that takes over after a gate was tried, for example, doesn't try the gate again." },
      { p: "Ants walk through walls and through each other. They only have to wait for pebbles and memory rows." },
    ],
  },
  {
    id: "jobs", title: "Steps and jobs", short: "How the work is divided",
    blocks: [
      { p: "The work is cut up in three layers:" },
      { ul: [
        "A sum consists of steps, such as \"Calculate P0\" or \"Output S3\". The list of steps is fixed. A step starts once the values it needs are known.",
        "A step consists of jobs, such as \"place pebble in row 3 'Reserved'\". One ant does one job. Some jobs of a step can be done at the same time; others appear only when earlier ones are finished.",
        "A job consists of actions: go somewhere, pick up a pebble, put it down, look at a spot, try a gate.",
      ] },
      { p: "Jobs go on the job board in the order in which they come up, and free ants take them from the front. If several ants are free, the one with the lowest number goes first, however far away it is. An unfinished job of a dead ant goes back to the front." },
      { p: "When the sum is over, everything left on the board is wiped off and replaced by the jobs of clearing up." },
    ],
  },
];
