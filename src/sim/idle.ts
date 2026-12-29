import { lag } from "./clock";
import { usedUnflown } from "./eva";
import { boiledBy } from "./boiloff";
import { thinnedBy } from "./haze";
import {
  BODIES,
  mayChangeSoi,
  nextSoi,
  reframe,
  spin,
  starOf,
  surfaceVelocity,
} from "./bodies";
import { propagate, timeToRadius } from "./kepler";
import { predict, type Patch } from "./predict";
import { beamed, runPower, shared } from "./power";
import type { FlightSave } from "./protocol";
import { played, type Sample } from "../world/routes";
import { fromOrbit, orbitPoint } from "../vessel/moor";
import { Quat, Vec3, add, len, norm, qmul, scale, sub } from "./vec";
import { T_AMBIENT } from "./limits";
import { VERSION } from "../world/migrate";
import type { Compiled } from "../vessel/craft";
import { surfaceHeight } from "../terrain/height";
import { atBody, atWorld, qFixedTurn } from "./axis";

/**
 * Ships nobody is flying. They aren't simulated: one on the ground turns with its planet, one coasting follows its
 * orbit, and both are exact at any time. What can't be left to a formula is worked out ahead as the time it happens.
 */
export interface Track {
  patches: Patch[];
  /** When it comes down to the air or the mountains, where forces take over (null: not within `until`). */
  stop: number | null;
  /** How far ahead this is good for: look again then. Infinity: the orbit never changes. */
  until: number;
  /** Under power, its way is one that was flown before. */
  play?: Play;
  /** It starts this far off its path, and is on it T s later. up: how much of that is height, where it is far. */
  slip?: { d: Vec3; t0: number; T: number; up?: number };
}
/** A stretch flown before, from time t0 on. */
export interface Play {
  body: number;
  at: Sample[];
  t0: number;
  /** Its engines are off: it can be taken over. */ free?: true;
}

/**
 * The save of a ship with nothing going on: whole, empty, all of it off, coasting at r and v. Whoever makes a new one starts from
 * this and says what is different. c: absent where the design isn't compiled yet; its tanks and parachutes are then still to be filled in.
 */
export const stillSave = (
  { t, body, r, v }: Pick<FlightSave, "t" | "body" | "r" | "v">,
  c?: Compiled,
): FlightSave => ({
  ver: VERSION.flight,
  t,
  body,
  r,
  v,
  q: [0, 0, 0, 1],
  w: [0, 0, 0],
  mode: "rails",
  stageIdx: 0,
  prop: c?.pools.map(() => 0) ?? [],
  chuteT: c?.chutes.map(() => NaN) ?? [],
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
  orbited: true,
});

/** A coasting ship's path from here. The search for moons and the ground can take some ms: run it in the predict worker. */
export function trackOf(s: FlightSave): Track {
  const patches = predict(s.body, orbitPoint(s.r, s.dock), s.v, s.t, 6);
  for (const [i, p] of patches.entries()) {
    const B = BODIES[p.body];
    const dt = timeToRadius(p.r0, p.v0, B.mu, B.radius + B.railsFloor);
    if (dt === null || (p.end === "soi" && p.t0 + dt > p.t1)) continue;
    return {
      patches: patches.slice(0, i + 1),
      stop: p.t0 + dt,
      until: p.t0 + dt,
    };
  }
  const last = patches[patches.length - 1];
  const forever =
    last.end === "none" &&
    last.el.e < 1 &&
    !mayChangeSoi(BODIES[last.body], last.el.periapsis, last.el.apoapsis);
  return { patches, stop: null, until: forever ? Infinity : last.t1 };
}

/** Within 10 m of the ground: where it is, turning with the world (null: it isn't). On its cable the sim has a glider as flying. */
export function low(s: FlightSave): Vec3 | null {
  const B = BODIES[s.body];
  const pf = atBody(B, s.t, s.r);
  const up = len(pf) - B.radius - surfaceHeight(B.id, norm(pf), B.radius);
  return up < 10 ? pf : null;
}
/** Left alone, it stays as it is for good: it stands somewhere, or its orbit meets no air, no ground and no other world. */
export const lasting = (s: FlightSave, track: Track | null) =>
  s.mode === "landed" ||
  (!!track && track.stop === null && track.until === Infinity);

function slipped(r: Vec3, { slip }: Track, t: number): Vec3 {
  if (!slip || t >= slip.t0 + slip.T) return r;
  const x = Math.max(0, (t - slip.t0) / slip.T);
  const k = 1 - x * x * (3 - 2 * x);
  const p = add(r, scale(slip.d, k));
  // Over round the world, and not straight through it.
  return slip.up === undefined
    ? p
    : scale(p, (len(r) + slip.up * k) / Math.max(1, len(p)));
}
export interface Pose {
  body: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
}
/** Where an idle ship is at time t. */
export function poseAt(s: FlightSave, track: Track | null, t: number): Pose {
  if (track?.play) {
    const at = played(track.play, t);
    return { ...at, r: slipped(at.r, track, t) };
  }
  const B = BODIES[s.body];
  if (s.mode === "landed") {
    const a = spin(B, t);
    const r = atWorld(B, t, s.pf!);
    return {
      body: s.body,
      r,
      v: surfaceVelocity(B, r),
      q: qmul(qFixedTurn(B, a), s.qpf!),
    };
  }
  const p = track?.patches.reduce(
    (best, x) => (t >= x.t0 ? x : best),
    track.patches[0],
  );
  const on = (x: { r: Vec3; v: Vec3 }) => ({
    r: fromOrbit(x.r, s.dock),
    v: x.v,
  });
  if (!p)
    return {
      body: s.body,
      ...on(propagate(orbitPoint(s.r, s.dock), s.v, t - s.t, B.mu)),
      q: s.q,
    };
  const at = propagate(p.r0, p.v0, t - p.t0, BODIES[p.body].mu);
  // At the very end of the last piece it is already in the next world's hands.
  if (p.end === "soi" && t >= p.t1) {
    const to = nextSoi(BODIES[p.body], t, at.r);
    if (to)
      return {
        body: to.id,
        ...on(reframe(BODIES[p.body], to, t, at.r, at.v)),
        q: s.q,
      };
  }
  at.r = slipped(at.r, track!, t);
  return { body: p.body, ...on(at), q: s.q };
}

/** s after which an idle ship is back where it was: its orbit, or the day of the ground it stands on. */
function cycleOf(s: FlightSave, track: Track | null) {
  const last = track?.patches[track.patches.length - 1];
  if (s.mode === "landed") return BODIES[s.body].rotationPeriod;
  return last?.el && last.el.e < 1
    ? 2 * Math.PI * Math.sqrt(last.el.a ** 3 / BODIES[last.body].mu)
    : Infinity;
}
/** Its battery after the time from s.t to t, and what its fuel cells left in the tanks. */
export function charged(
  s: FlightSave,
  track: Track | null,
  t: number,
): Partial<FlightSave> {
  if (!s.power || t < s.t) return {};
  const cycle = cycleOf(s, track);
  const at = (x: number) => {
    const p = poseAt(s, track, x);
    return { ...p, body: BODIES[p.body] };
  };
  const { charge, prop, dry, stores } = runPower(
    beamed(shared(s.power.load, s.power.grid), s.power.beam),
    s.power.charge,
    s.power.cap + (s.power.grid?.cap ?? 0),
    s.prop,
    s.t,
    t,
    { cycle, at },
    s.stores,
  );
  return {
    prop,
    ...(s.stores ? { stores } : {}),
    power: { ...s.power, charge, dead: dry },
  };
}
/** A ship whose battery, tanks or stores went NaN (a bug once let a cut-off piece keep its mother's load) has them empty again. Same object when nothing is wrong. */
export function mended(s: FlightSave): FlightSave {
  const bad = (x: number) => !Number.isFinite(x);
  const kgs = Object.entries(s.stores ?? {});
  if (!(
    s.prop.some(bad) ||
    bad(s.rcsProp) ||
    (s.power && bad(s.power.charge)) ||
    kgs.some(([, kg]) => bad(kg))
  )) {
    return s;
  }
  return {
    ...s,
    prop: s.prop.map((x) => (bad(x) ? 0 : x)),
    rcsProp: bad(s.rcsProp) ? 0 : s.rcsProp,
    ...(s.power
      ? {
          power: {
            ...s.power,
            charge: bad(s.power.charge) ? 0 : s.power.charge,
          },
        }
      : {}),
    ...(s.stores
      ? {
          stores: Object.fromEntries(
            kgs.map(([id, kg]) => [id, bad(kg) ? 0 : kg]),
          ),
        }
      : {}),
  };
}
/** Its own clock at time t: only near the black hole is there anything to it. */
function fallenBehind(
  s: FlightSave,
  track: Track | null,
  t: number,
  body: number,
): Partial<FlightSave> {
  if (!starOf(BODIES[body]).hole) return s.behind ? { behind: undefined } : {};
  const n = 200;
  let behind = s.behind ?? 0;
  for (let i = 0; i < n; i++) {
    const p = poseAt(s, track, s.t + ((t - s.t) * (i + 0.5)) / n);
    behind += lag(BODIES[p.body], p.r, p.v, (t - s.t) / n);
  }
  return { behind };
}
/** An idle ship's state carried on to time t, ready to fly from there (or to be saved). Not past its track's `until`. */
export function carryOn(
  s: FlightSave,
  track: Track | null,
  t: number,
): FlightSave {
  if (t === s.t) return s;
  const cooled = Math.abs(t - s.t) > 30 ? { tTop: 260, tBot: 260 } : {};
  const to = poseAt(s, track, t);
  // Anyone adrift outside keeps station with the ship; on a ladder or the ground they find their own place. A person on
  // their own (world/persons.ts) is where the ship is, so they go with it. Their suits' air goes by the clock.
  const moved = s.crew?.out.map((o) => {
    if (o.mode !== "free" && o.mode !== "tumble") return o;
    const off = sub(o.r, s.r);
    const d = o.body === s.body ? len(off) : Infinity;
    return {
      ...o,
      body: to.body,
      r: add(to.r, d < 200 ? off : scale(norm(to.r), 20)),
      v: [...to.v] as Vec3,
      mode: "free" as const,
      w: [0, 0, 0] as Vec3,
    };
  });
  const out = moved?.map((o) => usedUnflown(o, t - s.t));
  // What its fuel cells burned is gone before what boils off is taken: or the cells would run on nothing.
  const fed = charged(s, track, t);
  return {
    ...s,
    ...to,
    ...cooled,
    ...(s.float && { float: undefined }), // it lies still by then
    t,
    ...fed,
    ...boiledBy(
      { ...s, prop: fed.prop ?? s.prop },
      t,
      (x) => poseAt(s, track, x),
      cycleOf(s, track),
    ),
    ...thinnedBy(s, t),
    ...fallenBehind(s, track, t, to.body),
    ...(s.crew && out ? { crew: { ...s.crew, out } } : {}),
  };
}
