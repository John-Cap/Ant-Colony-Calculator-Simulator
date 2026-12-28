import type { Vec2 } from "../world/geometry.js";
import type { Ant } from "./ant.js";

export interface MovementPolicy {
  move(ant: Ant, to: Vec2, speed?: number): void;       // updates ant position over time or instantly
}

/** Straight line, at most `speed` per tick, by default the ant's own. No obstacles or ant-ant collisions yet. */
export const walkStraight: MovementPolicy = {
  move(ant, to, speed = ant.speed) {
    const dx = to.x - ant.pos.x, dy = to.y - ant.pos.y;
    const dist = Math.hypot(dx, dy);
    ant.pos = dist <= speed
      ? { ...to }
      : { x: ant.pos.x + (dx / dist) * speed, y: ant.pos.y + (dy / dist) * speed };
  },
};
