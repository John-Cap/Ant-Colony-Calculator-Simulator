import type { Vec2 } from "../world/geometry.js";
import type { Ant } from "./ant.js";

export interface MovementPolicy {
  move(ant: Ant, to: Vec2): void;       // updates ant position over time or instantly
}

/** Straight line, at most `ant.speed` per tick. No obstacles or ant-ant collisions yet. */
export const walkStraight: MovementPolicy = {
  move(ant, to) {
    const dx = to.x - ant.pos.x, dy = to.y - ant.pos.y;
    const dist = Math.hypot(dx, dy);
    ant.pos = dist <= ant.speed
      ? { ...to }
      : { x: ant.pos.x + (dx / dist) * ant.speed, y: ant.pos.y + (dy / dist) * ant.speed };
  },
};
