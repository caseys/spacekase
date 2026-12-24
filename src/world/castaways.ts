/**
 * The crew of a ship that is destroyed are thrown clear in their suits and have to be fetched.
 * What is left to find them by is their beacon: a ship of one part, a strobe, with them outside it. Being a ship,
 * it is saved, shown on the map, aimed at and switched to like any other, and from it they walk or fly to a free
 * seat somewhere.
 */
import { isGuest } from "../crew/roster";
import type { Kit } from "../vessel/kit";
import { BODIES, spin, surfaceVelocity } from "../sim/bodies";
import { HALF, stand } from "../sim/evaPose";
import { O2_FULL, PACK_DV, type Out } from "../sim/eva";
import { elements } from "../sim/kepler";
import { T_AMBIENT } from "../sim/limits";
import type { FlightSave } from "../sim/protocol";
import { Vec3, add, cross, len, norm, qRotate, qmul, scale } from "../sim/vec";
import { groundHeight } from "../terrain/height";
import {
  BEACON,
  RAFT,
  attachedAt,
  compile,
  isAdrift,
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
 * clear of the air and the ground, else down beneath where it happened. null: there was nobody.
 */
export function castaways(
  people: (Person | CCrew | Out)[],
  ship: string,
  at: { t: number; body: number; r: Vec3; v: Vec3 },
  raft = false,
): Side | null {
  if (!people.length) return null;
  const B = BODIES[at.body];
  const craft: Craft = {
    name: `${ship.slice(0, 22)} survivors`,
    parts: raft
      ? [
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
        ]
      : [
          {
            id: 1,
            part: BEACON,
            parent: -1,
            node: "top",
            pos: [0, 0, 0],
            rot: 0,
            stage: -1,
            sym: 0,
          },
        ],
  };
  // Four sit in the raft; whoever doesn't fit floats beside it, as all do without one.
  const sitting = raft ? people.slice(0, 4) : [];
  const beside = people.slice(sitting.length);
  const c = compile(craft);
  const orbiting =
    len(at.r) - B.radius > B.railsFloor &&
    elements(at.r, at.v, B.mu).periapsis - B.radius > B.railsFloor;
  const s: FlightSave = {
    t: at.t,
    body: B.id,
    r: at.r,
    v: at.v,
    q: [0, 0, 0, 1],
    w: [0, 0, 0],
    mode: "rails",
    stageIdx: 0,
    prop: c.pools.map(() => 0),
    chuteT: [],
    rcsOn: false,
    rcsProp: 0,
    tTop: T_AMBIENT,
    tBot: T_AMBIENT,
    thrustDv: [0, 0, 0],
    strength: 1,
    lost: [],
    engOff: [],
    engLimit: [],
    pad: null,
    throttle: 0,
    sas: "off",
    orbited: orbiting,
  };
  const turn = spin(B, at.t);
  const down = norm(atBody(B, at.t, at.r));
  const gh = orbiting ? 0 : groundHeight(B.id, down, B.radius);
  const afloat = !orbiting && !!B.ocean && gh <= 0;
  const level = B.radius + (afloat ? 0 : gh);
  // Two ways along the ground, to stand them round the beacon.
  const east = norm(
    cross(Math.abs(down[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], down),
  );
  const north = cross(down, east);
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
  const far = raft ? 2 : 1.5;
  const out: Out[] = beside.map((p, i) => {
    const a = (i * 2 * Math.PI) / beside.length;
    const side = add(
      scale(east, Math.cos(a) * far),
      scale(north, Math.sin(a) * far),
    );
    const pf = scale(norm(add(scale(down, level), side)), level + HALF);
    const r = orbiting
      ? add(at.r, qRotate(s.q, [far * Math.cos(a), 0, far * Math.sin(a)]))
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
      o2: O2_FULL,
      lamp: true,
      still: 0,
      graceT: 0,
    };
  });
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
    out,
  };
  return { name: craft.name, craft, c, s };
}
/** Who to be where nobody is left aboard to fly it: by a beacon, or where all of them have got out on the ground. */
export const leftAlone = (c: Craft, s: FlightSave) =>
  isBeacon(c) || (s.mode === "landed" && !s.crew?.aboard.length)
    ? s.crew?.out.find((o) => !isGuest(o.id))
    : undefined;
