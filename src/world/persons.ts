/**
 * Somebody out of any ship and holding on to none is a ship of their own: of one part, the suit, with them alone outside
 * it. So they are saved, listed, switched to and coast like any other.
 */
import type { CrewStore } from "../crew/roster";
import { BODIES, spin } from "../sim/bodies";
import { qBodyTurn } from "../sim/axis";
import type { Out } from "../sim/eva";
import { stillSave } from "../sim/idle";
import { elements } from "../sim/kepler";
import type { FlightSave } from "../sim/protocol";
import { len, norm, qmul } from "../sim/vec";
import { groundHeight } from "../terrain/height";
import { compile, type Craft } from "../vessel/craft";
import suit from "../vessel/suitDesign.json";
import { hashOf, newId, type Design, type Vessel } from "./store";

/** Never to differ: the server knows a person by the very text of it (SHA-256). */
const SUIT_DESIGN = suit as Craft;

/** The design a person's ship has, as the world keeps it. */
export const suitDesign = (): Design => ({
  hash: hashOf(SUIT_DESIGN),
  craft: SUIT_DESIGN,
});

/** The ship id of this member of the crew while on their own: made once and kept, so that each is one and the same ship every time. */
export function personId(crew: CrewStore, who: string): string {
  const ids = (crew.vessels ??= {});
  return Object.hasOwn(ids, who) ? ids[who] : (ids[who] = newId());
}

/** Them as a ship, as they are at t. Its design is the suit's, which the world it goes into has to keep. */
export function personVessel(o: Out, t: number, id: string): Vessel {
  const B = BODIES[o.body];
  const s: FlightSave = {
    ...stillSave(
      { t, body: o.body, r: [...o.r], v: [...o.v] },
      compile(SUIT_DESIGN),
    ),
    q: [...o.q],
    w: [...o.w],
    crew: { aboard: [], out: [o] },
  };
  if (o.mode === "ground" || o.mode === "swim") {
    s.mode = "landed";
    s.pf = [...o.pf];
    s.gh = groundHeight(B.id, norm(o.pf), B.radius);
    s.qpf = qmul(qBodyTurn(B, spin(B, t)), o.q);
    s.orbited = false;
  } else {
    const coasts = len(o.r) - B.radius > B.railsFloor;
    s.mode = coasts ? "rails" : "flight";
    s.orbited =
      coasts && elements(o.r, o.v, B.mu).periapsis - B.radius > B.railsFloor;
  }
  return {
    id,
    name: o.name,
    design: hashOf(SUIT_DESIGN),
    state: s,
    rolledOut: t,
    flown: true,
    person: true,
  };
}
