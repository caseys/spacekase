import { atBody } from "./axis";
import { BODIES, density, surfaceVelocity } from "./bodies";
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

/** m over the ground from where somebody with nobody at the controls pulls: low enough that they are slow by then. */
const PULL_AT = 2000;
/**
 * Nobody at the controls (nobody flies them, or the player is away): falling, they pull their own, once the wind is under
 * what tears it.
 */
export function pullsOwn(o: Out, s: CrewShip) {
  if (!s.unmanned || o.mode !== "free" || o.hull) return;
  if (o.chute >= 0 || o.used || o.torn) return;
  const B = BODIES[o.body];
  const rho = B.atmosphere ? density(B, len(o.r) - B.radius) : 0;
  if (rho < 1e-4) return;
  const rel = sub(o.v, surfaceVelocity(B, o.r));
  if (dot(rel, norm(o.r)) > -8 || 0.5 * rho * dot(rel, rel) >= CHUTE_Q) return;
  const ground = s.ground(B, norm(atBody(B, s.t, o.r))).R;
  if (len(o.r) - ground < PULL_AT) ripcord(o, s);
}
