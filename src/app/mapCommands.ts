/**
 * mapCommands.ts: the map as data, for mods and AI agents: one body, with what goes round it and stands on it,
 * now or at a later time. The bodies it names are asked for in their turn.
 */
import type { Command } from "../plugins/api";
import {
  BODIES,
  WORLDS,
  bodyPos,
  bodyVel,
  childrenOf,
  planetOf,
  type Body,
} from "../sim/bodies";
import { elements } from "../sim/kepler";
import { stateAt } from "../sim/predict";
import { lowOrbit } from "../sim/transfer";
import { cross, dot, len, sub, type Vec3 } from "../sim/vec";
import { northOf, tiltFrom } from "../sim/axis";
import { live, patches, snap } from "./ctx";
import type { SpaceHooks } from "./spaceCommands";

interface State {
  r: Vec3;
  v: Vec3;
}
const DEG = 180 / Math.PI;
const km = (m: number) => Number((m / 1000).toPrecision(7));
const round = (x: number, digits = 0) => Number(x.toFixed(digits));
/** How far round it is, counted the way planets and moons go. */
const angle = (r: Vec3) => (Math.atan2(-r[2], r[0]) * DEG + 360) % 360;
/** From one such angle on to another, the shorter way: -180 to 180. */
const ahead = (from: Vec3, to: Vec3) =>
  ((angle(to) - angle(from) + 540) % 360) - 180;

const of = (b: Body, t: number): State => ({
  r: bodyPos(b, t),
  v: bodyVel(b, t),
});
const about = (b: Body, s: State, t: number): State => {
  const at = of(b, t);
  return { r: sub(s.r, at.r), v: sub(s.v, at.v) };
};

/** Where something is about b. */
const place = (b: Body, s: State) => ({
  distance_km: km(len(s.r)),
  angle: round(angle(s.r), 1),
  north_km: km(northOf(b, s.r)),
  speed: round(len(s.v)),
});
/** Its orbit about b, heights above the ground. */
function orbit(b: Body, s: State) {
  const e = elements(s.r, s.v, b.mu);
  const h = cross(s.r, s.v);
  return {
    periapsis_km: km(e.periapsis - b.radius),
    apoapsis_km: e.e < 1 ? km(e.apoapsis - b.radius) : "escape",
    tilt: round(tiltFrom(b, h) * DEG, 1),
    period: e.e < 1 ? round(e.period) : null,
  };
}

/** The ship flown, about b at t; null if its path isn't there then. */
function flownAt(b: Body, t: number): State | null {
  if (!snap) return null;
  if (t === snap.t) return snap.body === b.id ? { r: snap.r, v: snap.v } : null;
  const s = stateAt(patches, t);
  return s?.patch.body === b.id ? { r: s.r, v: s.v } : null;
}

function mapOf(h: SpaceHooks, b: Body, t: number) {
  const me = flownAt(b, t);
  /** Where it is from the ship that is flown. */
  const fromShip = (s: State) =>
    me && {
      from_ship: {
        distance_km: km(len(sub(s.r, me.r))),
        speed: round(len(sub(s.v, me.v))),
        ahead: round(ahead(me.r, s.r), 1),
      },
    };
  const body = (c: Body) => {
    const s = about(b, of(c, t), t);
    return {
      name: c.name,
      ...place(b, s),
      orbit: orbit(b, s),
      reach_km: km(c.soi),
      ...(childrenOf(c).length && {
        moons: childrenOf(c).map((m) => m.name),
      }),
      ...fromShip(s),
    };
  };
  const ships = [...live.idle.values()].flatMap(({ v }) => {
    const w = h.whereShip(v.id, t);
    if (!w || v.state.body !== b.id) return [];
    const s = about(b, w, t);
    const landed = v.state.mode === "landed";
    return {
      name: v.name,
      ...place(b, s),
      ...(landed ? { landed } : { orbit: orbit(b, s) }),
      ...fromShip(s),
    };
  });
  const sites = live.world.sites
    .filter((s) => s.body === b.id)
    .flatMap((x) => {
      const w = h.whereShip(`site:${x.id}`, t);
      if (!w) return [];
      const s = about(b, w, t);
      return { name: x.name, angle: round(angle(s.r), 1), ...fromShip(s) };
    });
  const parent = b.parent === null ? null : BODIES[b.parent];
  return {
    around: b.name,
    time: round(t),
    radius_km: km(b.radius),
    air_up_to_km: b.atmosphere ? km(b.atmosphere.top) : 0,
    low_orbit_km: km(lowOrbit(b) - b.radius),
    reach_km: Number.isFinite(b.soi) ? km(b.soi) : null,
    goes_round: parent && {
      name: parent.name,
      ...place(parent, about(parent, of(b, t), t)),
      orbit: orbit(parent, about(parent, of(b, t), t)),
    },
    your_ship: me && {
      ...place(b, me),
      altitude_km: km(len(me.r) - b.radius),
      ...(snap?.mode !== "landed" && { orbit: orbit(b, me) }),
      outward: round(dot(me.r, me.v) / len(me.r)),
    },
    bodies: childrenOf(b).map(body),
    ...(b.star && {
      other_stars: WORLDS.filter((x) => x.star && !x.orbit && x !== b).map(
        (x) => {
          const s = about(b, of(x, t), t);
          return { name: x.name, ...place(b, s), reach_km: km(x.soi) };
        },
      ),
    }),
    ships,
    sites,
  };
}

export function bodyNamed(name: string): Body {
  const b = WORLDS.find(
    (x) => x.name.toLowerCase() === name.trim().toLowerCase(),
  );
  if (!b)
    throw new Error(
      `There is no body "${name}". There are: ${WORLDS.map((x) => x.name).join(", ")}`,
    );
  return b;
}

export const mapCommands = (h: SpaceHooks): Command[] => [
  {
    name: "read_map",
    description:
      "The map as JSON, one body at a time: the body, what goes round it (moons or planets, your ships), its launch sites, and what it goes round itself. For more, ask again with a name from the answer. A star also lists other stars. Distances are from the body's middle; orbit heights are above its ground; reach_km is how far its pull counts. angle: degrees round it, counted the way moons and planets go. ahead: that angle from your ship, negative behind it. speed in m/s, times in seconds.",
    readOnly: true,
    anywhere: true,
    input: {
      around: {
        type: "string",
        optional: true,
        description:
          "The body's name. Left out: the one the ship is at, or the home planet",
      },
      in_seconds: {
        type: "number",
        optional: true,
        min: 0,
        description:
          "Where everything will be then, if nothing burns. Left out: now",
      },
    },
    run: ({ around, in_seconds }) => {
      const now = snap?.t ?? live.world.t;
      const b =
        around === undefined
          ? BODIES[snap?.body ?? planetOf(BODIES[0]).id]
          : bodyNamed(around as string);
      return JSON.stringify(mapOf(h, b, now + ((in_seconds as number) ?? 0)));
    },
  },
];
