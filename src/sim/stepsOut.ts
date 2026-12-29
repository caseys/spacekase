import { suitAir, type CrewShip, type Out } from "./eva";
import type { CCrew } from "../vessel/craft";
import { atBody } from "./axis";
import type { Body } from "./bodies";
import { len, sub, type Quat, type Vec3 } from "./vec";

/** Somebody who was aboard, now outside: where the ship is, as yet. */
export const stepsOut = (
  c: CCrew,
  s: CrewShip,
  mode: Out["mode"],
  dv: number,
): Out => ({
  id: c.id,
  name: c.name,
  role: c.role,
  level: c.level,
  from: { part: c.part, seat: c.seat },
  body: s.body.id,
  r: [...s.r],
  v: [...s.v],
  q: [...s.q] as Quat,
  w: [0, 0, 0],
  mode,
  pf: [1, 0, 0],
  gv: [0, 0, 0],
  face: [0, 0, 1],
  ladder: c.part,
  s: 0.12,
  hull: false,
  pack: false,
  dv,
  jet: [0, 0, 0],
  match: false,
  chute: -1,
  torn: !!c.torn,
  used: !!c.used,
  o2: c.o2 ?? suitAir(),
  air: c.air,
  ...(c.queasy && { queasy: c.queasy }),
  lamp: false,
  still: 0,
  graceT: 0,
});

/** Does somebody stand at this place (planet's frame) already? */
export const crowded = (out: Out[], B: Body, t: number, pf: Vec3) =>
  out.some((o) => o.body === B.id && len(sub(atBody(B, t, o.r), pf)) < 0.6);
