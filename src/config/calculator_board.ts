import type { CellSpec, ComponentSpec, BoardSpec } from "./schema.js";
import { buildMemoryHousing, MEM_ROW_ROLES } from "../components/memory_table.js";
import type { GateKind } from "../strategy/brent_kung4.js";

/**
 * The full board from the concept deck: inputs, three gate types, memory, grain repo, output.
 * This is the one map: ants walk it in the simulator and the viewer draws it as is, so a walk
 * looks exactly as long as it takes. Units are pixels at full size.
 */
export interface CalculatorBoardOptions {
  memoryRows: number;
  gatesPerKind: number;
}

export const REPO_CELL = "repo:main/bin";
export const inputCell = (symbol: string) => `inputs/${symbol}`;       // A0..A3, B0..B3, C0
export const outputCell = (bit: number) => `output/${bit}`;            // 4..0
export const memoryRowId = (r: number) => `mem/row-${String(r).padStart(2, "0")}`;
export const gateId = (kind: GateKind, n: number) => `${kind}:${n}`;

const cell = (id: string, role: string, x: number, y: number, w = 32, h = 28, capacity = 1): CellSpec =>
  ({ id, role, x, y, w, h, capacity });

const COLUMN = 200, GAP = 15, GATE_W = 180, GATE_H = 110;

function gate(kind: GateKind, n: number, x: number, y: number): ComponentSpec {
  const id = gateId(kind, n);
  const inputs = kind === "GateORAND" ? ["inA", "inB", "inC"] : ["inA", "inB"];
  return {
    id, type: kind, x, y, w: GATE_W, h: GATE_H,
    cells: [
      ...inputs.map((role, i) => cell(`${id}/${role}`, role, x + 12 + i * 34, y + 30, 28)),
      cell(`${id}/pin`, "pin", x + GATE_W - 52, y + 30, 40),
    ],
  };
}

export function calculatorBoard({ memoryRows, gatesPerKind }: CalculatorBoardOptions): BoardSpec {
  // Bit 0 on the right, as drawn on the slides.
  const inputs: ComponentSpec = { id: "inputs", type: "InputTracks", x: 0, y: 0, w: COLUMN, h: 135, cells: [] };
  for (let i = 0; i < 4; i++) {
    const x = 60 + (3 - i) * 32;
    inputs.cells.push(cell(inputCell(`A${i}`), "in", x, 44), cell(inputCell(`B${i}`), "in", x, 72));
  }
  inputs.cells.push(cell(inputCell("C0"), "in", 156, 100));

  const output: ComponentSpec = {
    id: "output", type: "OutputTrack", x: 0, y: 150, w: COLUMN, h: 115,
    cells: [0, 1, 2, 3, 4].map(i => cell(outputCell(i), "out", 20 + (4 - i) * 32, 194)),
  };
  const repo: ComponentSpec = {
    id: "repo:main", type: "Repo", x: 0, y: 280, w: COLUMN, h: 150,
    cells: [cell(REPO_CELL, "bin", 10, 340, COLUMN - 20, 80, Number.MAX_SAFE_INTEGER)],
  };

  const gatesX = COLUMN + GAP;
  const gates: ComponentSpec[] = [];
  for (let n = 0; n < gatesPerKind; n++) {
    (["GateXOR", "GateAND", "GateORAND"] as const).forEach((kind, k) =>
      gates.push(gate(kind, n, gatesX + n * (GATE_W + GAP), k * (GATE_H + GAP))));
  }

  const memX = gatesX + gatesPerKind * (GATE_W + GAP);
  const pad = { l: 120, t: 56, r: 10, b: 12 }, cellSize = { w: 44, h: 20, gap: 0 }, rowGap = 2;
  const memW = pad.l + MEM_ROW_ROLES.length * cellSize.w + pad.r;
  const memH = pad.t + memoryRows * (cellSize.h + rowGap) + pad.b;
  const memory = buildMemoryHousing("mem", { x: memX, y: 0 }, { w: memW, h: memH }, memoryRows,
    { padding: pad, cell: cellSize, rowGap });

  const sector = (id: string, components: ComponentSpec[]) => {
    const x = Math.min(...components.map(c => c.x)), y = Math.min(...components.map(c => c.y));
    return {
      id, x, y, components,
      w: Math.max(...components.map(c => c.x + c.w)) - x, h: Math.max(...components.map(c => c.y + c.h)) - y,
    };
  };
  return {
    sectors: [
      sector("sec:inputs", [inputs]), sector("sec:output", [output]), sector("sec:repo", [repo]),
      sector("sec:gates", gates), sector("sec:memory", [memory]),
    ],
  };
}
