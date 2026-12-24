import { BODIES } from "../sim/bodies";
import { conj, len, qRotate, type Quat, type Vec3 } from "../sim/vec";

/**
 * What pushes someone aboard against the ship, m/s² in its axes (+Y the nose): on the ground the floor holds them
 * up against the world's own pull, and burning the engines carries them along. In free fall nothing does.
 */
export function felt(s: {
  ground: boolean;
  thrust: number;
  mass: number;
  body: number;
  r: Vec3;
  q: Quat;
}): Vec3 {
  if (!s.ground) return [0, s.thrust / s.mass, 0];
  const d = len(s.r);
  const g = BODIES[s.body].mu / (d * d);
  const up = qRotate(conj(s.q), [s.r[0] / d, s.r[1] / d, s.r[2] / d]);
  return [up[0] * g, up[1] * g, up[2] * g];
}
