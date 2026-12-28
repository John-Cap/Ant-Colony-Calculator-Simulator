import type { Cell, Component } from "../world/board.js";
import { registerDriver, type ComponentDriver } from "./drivers.js";

export interface XorPorts extends Record<string, Cell> {
    inA: Cell;
    inB: Cell;
    pin: Cell;
}

type XorEval = { out: 0 | 1 };

/**
 * XOR gate. In the concept both inputs drop into one chute, so the pin only lines up
 * with the hole when exactly one grain is loaded: 0 grains -> too low, 2 -> too high.
 */
export const GateXORDriver: ComponentDriver<XorPorts, XorEval> = {
    ports(comp: Component): XorPorts {
        const req = (role: string): Cell => {
            const c = comp.cells.find(c => c.tags[0] === role);
            if (!c) throw new Error(`GateXOR missing role '${role}' in ${comp.id}`);
            return c;
        };
        return { inA: req("inA"), inB: req("inB"), pin: req("pin") };
    },

    evaluateFromPorts(ports: XorPorts): XorEval {
        return { out: ports.inA.occupancy + ports.inB.occupancy === 1 ? 1 : 0 };
    },

    evaluate(comp: Component): XorEval {
        return this.evaluateFromPorts!(this.ports(comp));
    },
};

registerDriver<XorPorts, XorEval>("GateXOR", GateXORDriver);
