import { BODIES, density } from "./bodies";
import type { CrewShip, Out } from "./eva";
import { len } from "./vec";

export const CHUTE_Q = 9000; // Pa: opened faster than this, the canopy tears
const CDA = 0.45;
const CHUTE_CDA = 45; // m²
/** m² they have against the air. chute: s since it opened (less than 0: it is packed). */
export const airOn = (chute: number) =>
  CDA + (chute >= 0 ? CHUTE_CDA * Math.min(1, chute / 2.5) ** 2 : 0);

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
