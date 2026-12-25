import { BODIES, density } from "./bodies";
import type { CrewShip, Out } from "./eva";
import { add, cross, dot, len, norm, scale, sub, type Vec3 } from "./vec";

export const CHUTE_Q = 9000; // Pa: opened faster than this, the canopy tears
const CDA = 0.45;
const CHUTE_CDA = 45; // m²
/** m² they have against the air. chute: s since it opened (less than 0: it is packed). */
export const airOn = (chute: number) =>
  CDA + (chute >= 0 ? CHUTE_CDA * Math.min(1, chute / 2.5) ** 2 : 0);

/** m across and up or down within which one canopy steers clear of another, and the hardest it does, m/s². */
const ROOM = 7;
const TALL = 40;
const VEER = 6;

/**
 * The push (m/s²) that takes somebody under a canopy away from the others' canopies: those who jumped one after
 * another fall the same way and would else open through each other.
 */
export function steerClear(o: Out, others: readonly Out[]): Vec3 {
  let push: Vec3 = [0, 0, 0];
  if (o.chute < 0 || o.mode !== "free") return push;
  const up = norm(o.r);
  for (const x of others) {
    if (x === o || x.body !== o.body || x.chute < 0) continue;
    const from = sub(o.r, x.r);
    const rise = dot(from, up);
    const across = sub(from, scale(up, rise));
    const d = len(across);
    if (d >= ROOM || Math.abs(rise) >= TALL) continue;
    // Dead in line: one goes one way and the other the other.
    const way =
      d > 0.1
        ? scale(across, 1 / d)
        : scale(
            norm(cross(up, Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
            o.id < x.id ? 1 : -1,
          );
    push = add(push, scale(way, VEER * (1 - d / ROOM)));
  }
  const l = len(push);
  return l > VEER ? scale(push, VEER / l) : push;
}

/**
 * Is another's open canopy where theirs would come out, close across and just over or under? Those who left a slow or
 * falling ship are in one line, and fall past it before they pull.
 */
export const canopyBy = (o: Out, others: readonly Out[]) =>
  others.some((x) => {
    if (x === o || x.body !== o.body || x.chute < 0 || x.mode !== "free")
      return false;
    const from = sub(o.r, x.r);
    const up = norm(o.r);
    const rise = dot(from, up);
    return Math.abs(rise) < 15 && len(sub(from, scale(up, rise))) < 4;
  });

/**
 * The ripcord of an astronaut's own parachute. The same pull stows it again, packed: opened by accident, it costs
 * nothing. After landing under it, it is packed again on something firm.
 */
export function ripcord(o: Out, s: CrewShip) {
  const firm = o.mode === "ground" || o.hull;
  if (o.torn)
    return s.say(
      "The parachute is torn: an engineer can mend theirs on the ground, or climb in for a new one",
    );
  if (o.chute >= 0) {
    o.chute = -1;
    return s.say("Parachute stowed");
  }
  if (o.used) {
    if (!firm)
      return s.say(
        "The parachute has to be repacked first, standing on something firm",
      );
    o.used = false;
    return s.say(`${o.name} repacked their parachute`);
  }
  const B = BODIES[o.body];
  if (!B.atmosphere || density(B, len(o.r) - B.radius) < 1e-4)
    return s.say("No air here for a parachute");
  if (o.mode !== "free" || o.hull)
    return s.say("The parachute opens once falling");
  o.chute = 0;
  s.emit({ type: "eva", what: "chute", id: o.id });
}
