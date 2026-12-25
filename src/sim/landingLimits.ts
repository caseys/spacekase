import { asBlow, difficulty, lands, takes } from "./difficulty";
import { numberOr } from "./values";
import {
  MAX_TILT,
  MAX_TILT_LEGS,
  SAFE_SPEED,
  SAFE_SPEED_LEGS,
  SAFE_SPEED_TOUGH,
  SAFE_TIRE,
} from "./limits";

/** m/s of coming down that the wheels of a ship take. drives: some of them have motors: a rover's. */
export const wheelTakes = (drives: boolean) =>
  drives ? lands(SAFE_TIRE) : difficulty().wheels;

/** How hard it may land on rock, m/s (own: without a world's softness), and how far over, degrees. podSpeed: a survival pod takes this and any tilt. */
export const landingLimits = (
  body: number,
  legs: boolean,
  tough: boolean,
  podSpeed: number | null,
) => {
  const real =
    podSpeed ??
    (legs ? SAFE_SPEED_LEGS : tough ? SAFE_SPEED_TOUGH : SAFE_SPEED);
  const tilt =
    podSpeed !== null || tough ? 180 : legs ? MAX_TILT_LEGS : MAX_TILT;
  return {
    speed: numberOr("landingSpeed", lands(real), "rock"),
    own: numberOr("landingSpeed", takes(real), "rock"),
    tilt: numberOr("landingTilt", tilt, "rock"),
  };
};

/** What the ground asks of a ship before it says how hard a point of it hit. */
export interface Comer {
  /** Its legs are down, and all there. */
  legs: boolean;
  tough: boolean;
  /** A survival pod: what it takes. */
  pod: number | null;
  /** Its wheels have motors. */
  drives: boolean;
  /** Legs whose damper is spent. */
  flat: ReadonlySet<number>;
}
/**
 * A point of a ship comes against the ground: how hard a blow that is, and how hard a one it takes, m/s. into, along: how
 * fast it goes into the ground and along it; tilt: deg of the nose from the ground's normal; level: the ground is. as: the
 * safe speed to judge it by (asBlow); own: what goes with a thing that gives way.
 */
export function against(
  s: Comer,
  body: number,
  point: { leg: boolean; part: number; wheel?: unknown },
  into: number,
  along: number,
  tilt: number,
  level: boolean,
): { speed: number; safe: number; as: number; own: number; legs: boolean } {
  // A wheel rolls, whatever the speed over the ground: only a drop hurts it.
  if (point.wheel) {
    const safe = wheelTakes(s.drives);
    const own = Math.min(safe, takes(s.drives ? SAFE_TIRE : SAFE_SPEED));
    return { speed: into, safe, own, as: asBlow(into, safe, own), legs: false };
  }
  const legs = point.leg ? !s.flat.has(point.part) : s.legs;
  const limit = landingLimits(body, legs, s.tough, s.pod);
  // What it stands on takes more than its side does: that far over, it counts as bare.
  const over = tilt > limit.tilt;
  const safe = over ? Math.min(limit.speed, lands(SAFE_SPEED)) : limit.speed;
  const own = over ? Math.min(limit.own, takes(SAFE_SPEED)) : limit.own;
  // Sliding along the ground is easier on it than running into it: on its belly over level ground most of all.
  const lies = level ? Math.max(0, Math.min(1, (tilt - 35) / 40)) : 0;
  const speed = Math.hypot(into, along / (2 + 22 * lies));
  return { speed, safe, own, as: asBlow(speed, safe, own), legs };
}
