import type { Vec3 } from "./vec";

/** How a ship rocked on the water, as saves had it before float.ts. Nothing reads it any more. */
export interface Bob {
  y: number;
  vy: number;
  lean: Vec3;
  turn: Vec3;
  draft: number;
  tall: number;
  low: number;
  under: boolean;
  density: number;
}
