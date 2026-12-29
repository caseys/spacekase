/**
 * The crew of a ship that is destroyed are thrown clear in their suits and have to be fetched. Each is a ship of one
 * from then on (persons.ts), saved, shown on the map and switched to like any other, and from where they are they walk
 * or fly to a free seat somewhere. With a life raft, four of them sit in it instead: a ship of its own, with a beacon.
 */
import { isGuest } from "../crew/roster";
import type { Kit } from "../vessel/kit";
import { BODIES, spin, surfaceVelocity } from "../sim/bodies";
import { HALF, stand } from "../sim/evaPose";
import { suitAir, PACK_DV, type Out } from "../sim/eva";
import { elements } from "../sim/kepler";
import { stillSave } from "../sim/idle";
import type { FlightSave } from "../sim/protocol";
import { Vec3, add, cross, len, norm, qmul, scale } from "../sim/vec";
import { groundHeight } from "../terrain/height";
import {
  BEACON,
  RAFT,
  attachedAt,
  compile,
  isAdrift,
  isPerson,
  type CCrew,
  type Compiled,
  type Craft,
} from "../vessel/craft";
import type { Side } from "../vessel/dock";
import { atBody, atWorld, qBodyTurn } from "../sim/axis";

/** It is a beacon or a raft with people by it, not a ship. */
export const isBeacon = (c: Craft) => isAdrift(c.parts[0]?.part);
/** The ship carries a life raft still, somewhere on what is left of it. A raft always comes through. */
export const hasRaft = (c: Compiled, stage: number) =>
  c.parts.some((p) => p.def === "raft.pack" && attachedAt(c, p.seg, stage));

interface Person {
  id: string;
  name: string;
  role: string;
  level?: number;
  /** What they wear and carry stays with them. */
  kit?: Kit;
}

/**
 * Where the crew of a ship destroyed at r, moving at v (about its body, at time t) end up: on its orbit if that is
 * clear of the air and the ground, else down beneath where it happened. side: the raft, where there is one. out: those
 * on their own (the player's own people: a guest is seen to by their own page).
 */
export function castaways(
  people: (Person | CCrew | Out)[],
  ship: string,
  at: { t: number; body: number; r: Vec3; v: Vec3 },
  raft = false,
): { side: Side | null; out: Out[] } {
  const B = BODIES[at.body];
  const orbiting =
    len(at.r) - B.radius > B.railsFloor &&
    elements(at.r, at.v, B.mu).periapsis - B.radius > B.railsFloor;
  const down = norm(atBody(B, at.t, at.r));
  const gh = orbiting ? 0 : groundHeight(B.id, down, B.radius);
  const afloat = !orbiting && !!B.ocean && gh <= 0;
  const level = B.radius + (afloat ? 0 : gh);
  // Two ways along the ground, to stand them round where it was.
  const east = norm(
    cross(Math.abs(down[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], down),
  );
  const north = cross(down, east);
  // Four sit in the raft; whoever doesn't fit floats beside it, as all do without one.
  const sitting = raft ? people.slice(0, 4) : [];
  const beside = people.slice(sitting.length).filter((p) => !isGuest(p.id));
  const far = raft ? 2 : 1.5;
  const out: Out[] = beside.map((p, i) => {
    const a = (i * 2 * Math.PI) / beside.length;
    const side = add(
      scale(east, Math.cos(a) * far),
      scale(north, Math.sin(a) * far),
    );
    const pf = scale(norm(add(scale(down, level), side)), level + HALF);
    const r: Vec3 = orbiting
      ? add(at.r, [far * Math.cos(a), 0, far * Math.sin(a)])
      : atWorld(B, at.t, pf);
    return {
      id: p.id,
      name: p.name,
      role: p.role,
      level: p.level,
      ...(p.kit && { kit: p.kit }),
      from: { part: 0, seat: 0 },
      body: B.id,
      r,
      v: orbiting ? [...at.v] : surfaceVelocity(B, r),
      q: orbiting ? [0, 0, 0, 1] : stand(norm(r), atWorld(B, at.t, north)),
      w: [0, 0, 0],
      mode: orbiting ? "free" : afloat ? "swim" : "ground",
      pf,
      gv: [0, 0, 0],
      face: north,
      ladder: 0,
      s: 0,
      hull: false,
      pack: true,
      dv: PACK_DV,
      jet: [0, 0, 0],
      match: false,
      chute: -1,
      torn: false,
      used: false,
      o2: suitAir(),
      cast: true,
      lamp: true,
      still: 0,
      graceT: 0,
    };
  });
  if (!raft || !sitting.length) return { side: null, out };
  const craft: Craft = {
    name: `${ship.slice(0, 22)} survivors`,
    parts: [
      {
        id: 1,
        part: RAFT,
        parent: -1,
        node: "top",
        pos: [0, 0, 0],
        rot: 0,
        stage: -1,
        sym: 0,
      },
      // On the rim, between two seats.
      {
        id: 2,
        part: BEACON,
        parent: 1,
        node: "surface",
        pos: [0.68, 0.38, 0.68],
        rot: 0,
        stage: -1,
        sym: 0,
      },
    ],
  };
  const c = compile(craft);
  const turn = spin(B, at.t);
  const s: FlightSave = {
    ...stillSave({ t: at.t, body: B.id, r: at.r, v: at.v }, c),
    orbited: orbiting,
  };
  if (!orbiting) {
    s.mode = "landed";
    s.pf = scale(down, level);
    s.gh = gh;
    const up = atWorld(B, at.t, down);
    s.q = stand(up, atWorld(B, at.t, north));
    s.qpf = qmul(qBodyTurn(B, turn), s.q);
    s.r = atWorld(B, at.t, s.pf);
    s.v = surfaceVelocity(B, s.r);
  }
  s.crew = {
    aboard: sitting.map((p, seat) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      level: p.level,
      ...(p.kit && { kit: p.kit }),
      part: 0,
      seat,
    })),
    out: [],
  };
  return { side: { name: craft.name, craft, c, s }, out };
}
/** Who to be where nobody is left aboard to fly it: somebody on their own, by a beacon, or where all of them have got out on the ground. */
export const leftAlone = (c: Craft, s: FlightSave) =>
  isBeacon(c) ||
  isPerson(c.parts[0]?.part) ||
  (s.mode === "landed" && !s.crew?.aboard.length)
    ? s.crew?.out.find((o) => !isGuest(o.id))
    : undefined;
