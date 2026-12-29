import { BODIES, spin, surfaceVelocity, type Body } from "../sim/bodies";
import type { Play, Pose, Track } from "../sim/idle";
import { elements, propagate, timeToPeAp, timeToRadius } from "../sim/kepler";
import { planReturn } from "../sim/goHome";
import { planBurn, type Plan, type PlanNode } from "../sim/plan";
import {
  lowOrbit,
  planTransfer,
  transferWindows,
  tripTo,
} from "../sim/transfer";
import { predict, type Patch } from "../sim/predict";
import { suborbital } from "../sim/suborbital";
import type { FlightSave, Snapshot } from "../sim/protocol";
import { frameAt } from "../sim/queue";
import {
  Quat,
  Vec3,
  add,
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
} from "../sim/vec";
import { plot } from "../terrain/base";
import { groundUnder } from "../terrain/height";
import { ease, fromPad, siteById, type Placed } from "../terrain/sites";
import {
  able,
  asItIs,
  attachedAt,
  compile,
  engineMdot,
  inTanks,
  phases,
  type CCrew,
  type Compiled,
  type Craft,
} from "../vessel/craft";
import { MATERIAL } from "./stock";
import { poleOf } from "../sim/pole";
import { VERSION, lift } from "./migrate";
import { drawsFrom, fueled, savedAs } from "../vessel/feed";
import { drawn, relaid } from "../vessel/pools";
import {
  atBody,
  atWorld,
  qAbout,
  qBodyTurn,
  qFixedTurn,
  turnedAbout,
} from "../sim/axis";

/**
 * Automated flights. A trip from one of your sites to another, flown by hand and landed
 * safely, can be flown again by itself. It is a list of legs: leave the ground, up the tree of worlds to where both meet and
 * down again, go down. Leaving the ground and going down are the player's own, played back: the same ship, air, weight and
 * ground, on any world. Each step between worlds is planned anew, by the planner the maneuver panel has for it. Which steps
 * there are follows from the tree alone. Nothing is simulated: where it is at any time follows from the trip
 * and the moment it was sent (planFlight), so that is all that is kept of it.
 *
 * A hop is a trip between two sites of the same world without air: one leg. Nobody has to have flown it: the whole of it is worked out,
 * leaving and landing (src/sim/suborbital.ts). It is made by a ship that stands there, not by a new one, and it can carry on to and fro.
 */

/** Seconds from the start, then place, speed and attitude in the turning planet's frame. */
export type Sample = [
  t: number,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
];
/** A stretch under power. states: the ship at its start and from each staging on, by seconds from the start. */
export interface Stretch {
  at: Sample[];
  states: [t: number, s: FlightSave][];
}
/** A trip being flown, as far as it has got. It is kept with the ship. */
export interface Rec {
  from: string;
  /** The world it left, and how many were aboard. */ body: number;
  people?: number;
  up: Stretch;
  /** Coasting for the first time, or in its first steady orbit; upT: s into the launch that was. */ orbit?: FlightSave;
  upT?: number;
  /** Coasting there for the last time before another world's pull. */ out?: FlightSave;
  /** The world it has got to, if it left the first. */ to?: number;
  /** Coasting, after each burn since it came to the world it is at; next: the last of them, not yet known to be more than a pause in its landing. */
  coasts?: FlightSave[];
  next?: FlightSave;
  /** m/s, the fastest it came into the air there. */ fast?: number;
  down?: Stretch;
  /** At rest there. */ end?: FlightSave;
}
/** Flown by hand once, between any two sites. */
export interface Far {
  hop?: undefined;
  id: string;
  from: string;
  to: string;
  craft: Craft;
  ship: string;
  /** World time it was proven, and launched. */
  t: number;
  t0: number;
  /** At rest at the end. */
  end: FlightSave;
  /** m/s left in the tanks after landing, and what the burns between the worlds took. */
  spare: number;
  cost: number;
  sent: number;
  /** All of it, where it never coasted; else as far as its first orbit. */
  up: Stretch;
  orbit?: FlightSave;
  /** After its last burn on the world it left (absent: it never left that). */
  out?: FlightSave;
  coasts?: FlightSave[];
  fast?: number;
  down?: Stretch;
  /** It can't be read any more (liftRoutes): it is never sent again. A ship already on its way by it flies on if that can still be planned, else it is left to itself. */
  lost?: true;
}
/** What is said of a trip that is lost. */
export const LOST = "Its trip can't be read any more: fly it again";
/** To another site of the same world. It is never kept: its id says all of it. */
export interface Hop {
  hop: true;
  id: string;
  from: string;
  to: string;
}
export const hopTo = (from: string, to: string): Hop => ({
  hop: true,
  id: `${from}>${to}`,
  from,
  to,
});
/** The hop of that id, if it is one's. */
export const hopOf = (id: string): Hop | undefined => {
  const [from, to] = id.split(">");
  return to ? hopTo(from, to) : undefined;
};
export type Route = Far | Hop;
/** What a flight brings, at most: kg by kind of store, and by the two names below. */
export type Load = Record<string, number>;
/** kg out of its own tanks, for the depot; and settlers, a number of them. */
export const PROPELLANT = "propellant";
export const PEOPLE = "people";
/** What becomes of the ship once it is unloaded: it goes back, is taken apart for material, or stays. */
export type After = "home" | "scrap" | "stay";
/** What is wished of a route, kept by its id (World.runs). load: what to take at most (absent: all the material it can). then: what the ship does after (absent: goes home if it can, else is taken apart). every: s between sendings. low: kg; sent when the base it goes to has less material left and none is on the way. next: world time of the next sending by `every`, or of the next try by `low`. ship: the one that flies a hop. note: why the last try did not go. go: when it leaves, where it waits for the worlds to stand right: planned already, and `next` is just before it. once: it is sent then, and not again. */
export interface Run {
  load?: Load;
  then?: After;
  every?: number;
  low?: number;
  next?: number;
  go?: { t0: number; windows?: Windows };
  once?: true;
  /** Crew who go along with the next one, by id. */
  who?: string[];
  ship?: string;
  note?: string;
  /** Its ship isn't where it starts from: the clock doesn't wait for it. */
  away?: boolean;
}
/** Is there anything to it but a note? */
export const wishes = (r: Run) =>
  !!(r.load ?? r.then ?? r.every ?? r.low ?? r.once);
const AFTERS: After[] = ["home", "scrap", "stay"];
function soundLoad(x: unknown): { load?: Load } {
  if (typeof x === "number") return x >= 1 ? { load: { [MATERIAL]: x } } : {}; // (before it was a list)
  if (!x || typeof x !== "object") return {};
  const load = Object.entries(x).filter(
    ([k, n]) => k.length < 80 && typeof n === "number" && n >= 0 && n < 1e12,
  );
  return { load: Object.fromEntries(load.slice(0, 40)) };
}
function soundWindows(x: unknown): { windows?: Windows } {
  if (!x || typeof x !== "object") return {};
  const ok = Object.entries(x).filter(
    (e): e is [string, [number, number]] =>
      Array.isArray(e[1]) && e[1].length === 2 && e[1].every(Number.isFinite),
  );
  return { windows: Object.fromEntries(ok) };
}
/** From a file: what is wrong is left out, and so are wishes for routes or sites that aren't there. */
export function soundRuns(
  x: unknown,
  routes: readonly Far[],
  sites: readonly { id: string }[],
): Record<string, Run> | undefined {
  if (!x || typeof x !== "object") return;
  const has = (id: string) => sites.some((s) => s.id === id);
  const more = (n: unknown, least: number): n is number =>
    typeof n === "number" && n >= least && n < 1e12;
  const out = Object.entries(x).flatMap(([id, r]: [string, Run | null]) => {
    const h = hopOf(id);
    if (h ? !has(h.from) || !has(h.to) : !routes.some((y) => y.id === id))
      return [];
    const run: Run = {
      ...soundLoad(r?.load),
      ...(AFTERS.some((x) => x === r?.then) && { then: r?.then }),
      ...(more(r?.every, 3600) && { every: r.every }),
      ...(more(r?.low, 1) && { low: r.low }),
      ...(typeof r?.ship === "string" && { ship: r.ship }),
      ...(typeof r?.note === "string" && { note: r.note.slice(0, 200) }),
    };
    if (more(r?.next, 0)) {
      if (r.once) run.once = true;
      if (run.every || run.low || run.once) run.next = r.next;
      const go = r.go;
      if (run.next && go && more(go.t0, 0))
        run.go = { t0: go.t0, ...soundWindows(go.windows) };
    }
    return wishes(run) ? [[id, run] as const] : [];
  });
  return out.length ? Object.fromEntries(out) : undefined;
}
/** What a ship that flies by itself keeps. spot: where it lands, m north and east of the pad. short: it will run out of what it needs to land. own: the ship as it stood, where it isn't a new one. stores, crew: what and who is aboard. windows: from which world to leave when, and how long to take, s: as first planned. give: kg of its propellant for the depot there. then: what it does after. */
export interface Auto {
  route: string;
  t0: number;
  spot: [n: number, e: number];
  short: boolean;
  own?: FlightSave;
  stores?: Record<string, number>;
  crew?: CCrew[];
  windows?: Windows;
  give?: number;
  then?: After;
}
type Windows = Record<number, [td: number, tof: number]>;
/** Hops, there and back: their routes. */
export interface Ferry {
  out: string;
  back: string;
}
/** The ship from time t on, and the track it is on until the next. */
export interface Phase {
  t: number;
  state: FlightSave;
  track: Track;
  what: "launch" | "orbit" | "transfer" | "arrived" | "landing" | "down";
}
export interface AutoPlan {
  phases: Phase[];
  cost: number;
  arrive: number;
  /** m/s left at the end, where that is worked out for the ship itself. */ spare?: number;
  /** s it waits on the way for worlds to stand right: better waited before it leaves. */ wait?: number;
  windows?: Windows;
}

const round = (x: number, k: number) => Math.round(x * k) / k;
const nobody = (s: FlightSave): FlightSave => ({
  ...s,
  crew: { aboard: [], out: [], auto: true },
});

// ---- Recording ---------------------------------------------------------------------------------------------

/** The ship in the turning frame of its planet, t0 being the start of the stretch. */
function sample(
  s: Pick<Snapshot, "t" | "body" | "r" | "v" | "q">,
  t0: number,
): Sample {
  const B = BODIES[s.body];
  const a = -spin(B, s.t);
  const r = atBody(B, s.t, s.r);
  const v = atBody(B, s.t, sub(s.v, surfaceVelocity(B, s.r)));
  const q = qmul(qBodyTurn(B, -a), s.q);
  return [
    round(s.t - t0, 100),
    ...r.map((x) => round(x, 100)),
    ...v.map((x) => round(x, 1000)),
    ...q.map((x) => round(x, 1e4)),
  ] as Sample;
}
/** Between two samples, at second u. */
function between(a: Sample, b: Sample, u: number): Sample {
  const h = Math.max(1e-3, b[0] - a[0]);
  const x = Math.max(0, Math.min(1, (u - a[0]) / h));
  const x2 = x * x;
  const x3 = x2 * x;
  const c = [
    2 * x3 - 3 * x2 + 1,
    (x3 - 2 * x2 + x) * h,
    -2 * x3 + 3 * x2,
    (x3 - x2) * h,
  ];
  const d = [
    (6 * x2 - 6 * x) / h,
    3 * x2 - 4 * x + 1,
    (-6 * x2 + 6 * x) / h,
    3 * x2 - 2 * x,
  ];
  const near =
    a[7] * b[7] + a[8] * b[8] + a[9] * b[9] + a[10] * b[10] < 0 ? -x : x;
  const mid = (w: number[], k: number) =>
    w[0] * a[k] + w[1] * a[k + 3] + w[2] * b[k] + w[3] * b[k + 3];
  const q = qNorm(
    [7, 8, 9, 10].map((k) => a[k] * (1 - x) + b[k] * near) as Quat,
  );
  return [
    u,
    mid(c, 1),
    mid(c, 2),
    mid(c, 3),
    mid(d, 1),
    mid(d, 2),
    mid(d, 3),
    ...q,
  ];
}
/** A stretch that has grown long loses the samples its others tell as well: long coasts need few, a landing keeps its own. */
function thin(x: Stretch) {
  if (x.at.length <= 900) return;
  for (
    let m = 0.3, turn = 0.9999;
    x.at.length > 600 && m < 300;
    m *= 2, turn = 1 - (1 - turn) * 4
  ) {
    for (let n = 0, was = Infinity; n < 8 && x.at.length < was; n++) {
      was = x.at.length;
      let gone = false;
      x.at = x.at.filter((s, i, all) => {
        if (gone || i === 0 || i === all.length - 1) {
          gone = false;
          return true;
        }
        const o = between(all[i - 1], all[i + 1], s[0]);
        return !(gone =
          Math.hypot(o[1] - s[1], o[2] - s[2], o[3] - s[3]) < m &&
          Math.abs(o[7] * s[7] + o[8] * s[8] + o[9] * s[9] + o[10] * s[10]) >
            turn);
      });
    }
  }
}
/** Watches the ship being flown and notes the trip it makes. save: the whole state of the flight, as it is now. */
export class Recorder {
  private was: Pick<Snapshot, "mode" | "stageIdx" | "body"> | null = null;
  private busy = false;
  constructor(private readonly save: () => Promise<FlightSave | null>) {}
  /** Another ship, or the same one as it was before. */
  forget() {
    this.was = null;
  }
  /** With every snapshot. rec: what there is of the trip; from: the site it stands at, or has just left. keep: what there is now; down: it has just come to rest somewhere. */
  async feed(
    s: Snapshot,
    rec: Rec | undefined,
    from: string | null,
    keep: (r: Rec | undefined, down?: true) => void,
  ) {
    const was = this.was;
    if (this.busy) return; // what changes meanwhile is noticed with the next one
    this.was = { mode: s.mode, stageIdx: s.stageIdx, body: s.body };
    if (s.mode === "destroyed") return;
    const get = async (then: (x: FlightSave) => void) => {
      this.busy = true;
      try {
        const x = await this.save();
        if (x) then(nobody(x));
      } finally {
        this.busy = false;
      }
    };
    // Off the ground at a site: a trip begins.
    if (from && s.mode !== "landed" && (!was || was.mode === "landed")) {
      return get((x) =>
        keep({
          from,
          body: x.body,
          people: s.crew?.aboard.length ?? 0,
          up: { at: [sample(x, x.t)], states: [[0, x]] },
        }),
      );
    }
    if (!rec) return;
    if (rec.end) {
      if (s.mode !== "landed") keep(undefined);
      return;
    } // off again: that trip is over
    const at = rec.to ?? rec.body;
    if (s.body !== at) {
      if (!rec.orbit) return keep(undefined); // (never coasted: nothing to go by)
      return get((x) => {
        if (rec.to === undefined) {
          rec.out = rec.next ?? rec.coasts?.at(-1) ?? rec.orbit;
          cutUp(rec);
        }
        delete rec.next;
        rec.to = x.body;
        rec.coasts = [x];
        delete rec.down;
        delete rec.fast;
        keep(rec);
      });
    }
    const home = rec.to === undefined;
    if (s.mode === "landed") {
      const last = rec.down ?? (home ? rec.up : undefined);
      if (!last || (home && !BODIES[s.body].atmosphere)) return keep(undefined); // (without air a hop does it, and that is worked out)
      return get((x) => {
        if (x.mode !== "landed") return;
        last.at.push(sample(x, last.states[0][1].t));
        delete rec.next;
        if (rec.down) cutUp(rec);
        rec.end = x;
        keep(rec, true);
      });
    }
    const rails = s.mode === "rails";
    if (rails && (!rec.orbit || (was && was.mode !== "rails"))) {
      return get((x) => {
        if (x.mode !== "rails") return;
        if (home && (!rec.orbit || (!steady(rec.orbit) && steady(x)))) {
          rec.upT = x.t - rec.up.states[0][1].t;
          rec.up.at.push(sample(x, rec.up.states[0][1].t));
          rec.orbit = x;
          rec.coasts = [x];
          delete rec.next;
          delete rec.down;
        } else rec.next = x;
        keep(rec);
      });
    }
    const on = home && !(rec.orbit && steady(rec.orbit)) ? [rec.up] : [];
    const again = rec.next && !rails && this.begins(rec.next, s.t);
    if (rec.down && !again) return this.follow([...on, rec.down], s, was, get);
    if (rails || (home && !rec.orbit)) return this.follow(on, s, was, get);
    return get((x) => {
      if (x.mode === "rails") return;
      if (rec.next) {
        const all = [...(rec.coasts ?? []), rec.next];
        if (all.length > 12) all.splice(5, 1);
        rec.coasts = all;
        delete rec.next;
      }
      const B = BODIES[x.body];
      if (B.atmosphere && len(x.r) < B.radius + B.railsFloor + 3000)
        rec.fast = Math.max(rec.fast ?? 0, len(x.v));
      rec.down = { at: [sample(x, x.t)], states: [[0, x]] };
      keep(rec);
    });
  }
  /** Is what comes after this coast, at time t, a landing (or a burn) of its own? Not after a moment without engines, nor where it is as good as falling already. */
  private begins(o: FlightSave, t: number) {
    const B = BODIES[o.body];
    const el = elements(o.r, o.v, B.mu);
    const falls =
      el.e < 1 && el.apoapsis < B.soi * 0.5 && el.periapsis < 0.5 * B.radius;
    return t - o.t > 30 && !falls;
  }
  private follow(
    xs: Stretch[],
    s: Snapshot,
    was: Pick<Snapshot, "stageIdx"> | null,
    get: (f: (x: FlightSave) => void) => Promise<void>,
  ) {
    if (!xs.length) return;
    if (was && was.stageIdx !== s.stageIdx) {
      return get((f) => {
        for (const x of xs) {
          const t0 = x.states[0][1].t;
          x.at.push(sample(f, t0));
          x.states.push([f.t - t0, f]);
        }
      });
    }
    for (const x of xs) {
      const t0 = x.states[0][1].t;
      if (s.t - t0 - x.at[x.at.length - 1][0] < 1) continue;
      x.at.push(sample(s, t0));
      thin(x);
    }
  }
}
/** Clear of the air and the mountains, all the way round. */
function steady(s: Pick<FlightSave, "body" | "r" | "v">) {
  const B = BODIES[s.body];
  const el = elements(s.r, s.v, B.mu);
  return el.e < 1 && el.periapsis > B.radius + B.railsFloor;
}
/** What was kept of leaving the ground ends where it first coasted. */
function cutUp({ up, upT = Infinity }: Pick<Rec, "up" | "upT">) {
  up.at = up.at.filter((p) => p[0] <= upT + 0.01);
  up.states = up.states.filter(([t]) => t <= upT + 0.01);
}

/** m/s in its tanks. */
export const pushOf = (c: Compiled, s: FlightSave) =>
  inTanks(c, s).reduce((a, p) => a + p.dv, 0);
/** One that left without ever being in orbit waits in a round one instead, from where it was first as fast as that. Returns the m/s it had over that at the end. */
function throughOrbit(r: Far): number {
  const o = r.orbit!;
  const A = BODIES[o.body];
  const floor = A.radius + A.railsFloor + 1000;
  const states = r.up.at.map((x) => ({ x, ...outOf(A, x, r.t0 + x[0]) }));
  const k = states.findIndex(
    ({ r, v }) => len(r) > floor && len(v) >= Math.sqrt(A.mu / len(r)),
  );
  const s = states.at(k)!; // (-1: the last)
  const up = norm(s.r);
  const flat = sub(s.v, scale(up, dot(s.v, up)));
  const R = Math.max(len(s.r), floor);
  const vc = Math.sqrt(A.mu / R);
  const way = len(flat) > 1 ? norm(flat) : norm(cross(poleOf(A), up));
  r.up = {
    at: r.up.at.filter((x) => x[0] <= s.x[0]),
    states: r.up.states.filter(([t]) => t <= s.x[0]),
  };
  r.orbit = {
    ...o,
    t: r.t0 + s.x[0],
    r: scale(up, R),
    v: scale(way, vc),
    q: s.q,
  };
  const same = Math.sqrt(
    Math.max(0, vc * vc + 2 * A.mu * (1 / len(o.r) - 1 / R)),
  );
  return len(o.v) - same;
}

/** m/s from one orbit to another that lies as it does and is nowhere lower: the high point first, then the low one. */
function raises(B: Body, from: FlightSave, to: FlightSave) {
  const a = elements(from.r, from.v, B.mu);
  const b = elements(to.r, to.v, B.mu);
  const speed = (r: number, far: number) =>
    Math.sqrt(2 * B.mu * (1 / r - 1 / (r + far)));
  const [p0, p1, q0, q1] = [a.periapsis, b.periapsis, a.apoapsis, b.apoapsis];
  return (
    Math.max(0, speed(p0, q1) - speed(p0, q0)) +
    Math.max(0, speed(q1, p1) - speed(q1, p0))
  );
}
/**
 * Trips flown when the air was not as deep: the orbit one waits in is lifted out of it (migrate.ts), and what that takes comes off
 * the fuel it had left. One that hadn't so much isn't sent any more, and says why; nor is one between bases of one world that went
 * through what is air now: its landing was flown from that very orbit; nor one that can't be read.
 */
export function liftRoutes(w: { routes?: Far[]; runs?: Record<string, Run> }) {
  for (const r of w.routes ?? []) {
    if (!r.orbit) continue;
    const was = [r.orbit, ...(r.out ? [] : (r.coasts ?? []))];
    let to: FlightSave[];
    try {
      to = was.map((s) => lift(s));
    } catch {
      const { load, then } = w.runs?.[r.id] ?? {};
      (w.runs ??= {})[r.id] = {
        ...(load && { load }),
        ...(then && { then }),
        note: LOST,
      };
      r.lost = true;
      r.spare = Math.min(r.spare, -1);
      r.orbit = { ...r.orbit, ver: VERSION.flight }; // (or its world counts as an old one every time)
      continue;
    }
    if (r.orbit.ver === to[0].ver) continue;
    const moved = was.some((s, i) => len(sub(to[i].r, s.r)) > 1);
    if (moved && r.out) {
      const dv = raises(BODIES[r.orbit.body], r.orbit, to[0]);
      r.spare -= dv;
      try {
        r.end = drained(r, dv);
      } catch {
        // (a part of a mod that is off: what is left is only told)
      }
    } else if (moved) r.spare = Math.min(r.spare, -1);
    r.orbit = to[0];
    if (!moved || r.spare >= 0) continue;
    const { load, then } = w.runs?.[r.id] ?? {};
    (w.runs ??= {})[r.id] = {
      ...(load && { load }),
      ...(then && { then }),
      note: r.out
        ? "The air reaches higher now, and it hasn't the fuel to wait above it: fly it again"
        : "The air reaches higher now, up to where it coasted: fly it again",
    };
  }
}

/** The trip that has just ended at rest, as one that can be flown again. A string says why it can't. */
export function prove(
  rec: Rec,
  to: string,
  craft: Craft,
  ship: string,
  id: string,
): Far | string {
  const end = rec.end!;
  const away = rec.to !== undefined;
  if (away && end.body === rec.body)
    return `Fly from base to base without leaving ${BODIES[rec.body].name}`;
  if (away && (!rec.orbit || !rec.coasts?.length || !rec.down))
    return "Too little of the way was seen: fly it once more";
  const c = compile(craft);
  const spare = pushOf(c, end);
  const r: Far = {
    id,
    from: rec.from,
    to,
    craft,
    ship,
    t: end.t,
    t0: rec.up.states[0][1].t,
    up: rec.up,
    ...(rec.down && {
      orbit: rec.orbit,
      coasts: rec.coasts,
      down: rec.down,
      ...(away && { out: rec.out ?? rec.orbit, fast: rec.fast }),
    }),
    end: nobody(end),
    spare,
    cost: 0,
    sent: 0,
  };
  let used = 0;
  if (away) {
    used = pushOf(c, r.orbit!) - pushOf(c, r.down!.states[0][1]);
    if (!steady(r.orbit!)) used += throughOrbit(r);
  }
  const p = planFlight(r, {
    route: id,
    t0: r.t0,
    spot: spotOf(r),
    short: false,
  });
  if (typeof p === "string") return p;
  // The planners' own way may take a little more than the player's did: that much is let pass.
  r.cost = used + Math.max(0, Math.min(p.cost - used, 0.1 * p.cost));
  const over = spareOf(r, p);
  return over < 0
    ? `By itself it stops in orbit on the way, and needs ${Math.ceil(-over / 10) * 10} m/s more for that than you had: take more fuel`
    : r;
}
/** Where the first one came down, m north and east of the pad. */
function spotOf(r: Far): [number, number] {
  const s = siteById(r.to);
  const d = norm(r.end.pf!);
  const L = BODIES[s.body].radius;
  return [dot(d, s.north) * L, -dot(d, s.z) * L];
}

// ---- Where they land ------------------------------------------------------------------------------------------

/** The landing ground round a pad: places clear of what stands there. taken: where ships are, or are going (m north and east). */
export function freeSpots(
  s: Placed,
  taken: [number, number][],
): [number, number][] {
  const out: [number, number][] = [];
  for (const m of [90, 130]) {
    for (let k = 0; k < 8; k++) {
      const a = ((k + (m > 100 ? 0.5 : 0)) * Math.PI) / 4;
      const n = Math.cos(a) * m;
      const e = Math.sin(a) * m;
      if (taken.some(([x, y]) => Math.hypot(x - n, y - e) < 30)) continue;
      if (
        (s.built ?? []).some((b) => {
          const [hn, he] = plot(b);
          return Math.abs(n - b.n) < hn + 12 && Math.abs(e - b.e) < he + 12;
        })
      ) {
        continue;
      }
      out.push([round(n, 10), round(e, 10)]);
    }
  }
  return out;
}

// ---- Flying it again --------------------------------------------------------------------------------------------

/** The rotation that takes unit vector a to b. */
function turnTo(a: Vec3, b: Vec3): Quat {
  const c = cross(a, b);
  const l = len(c);
  return l < 1e-12
    ? [0, 0, 0, 1]
    : qAxisAngle(scale(c, 1 / l), Math.atan2(l, dot(a, b)));
}
/** Solves a 3 by 3 system; null if it can't be. */
function solve3(m: number[][], b: number[]): Vec3 | null {
  const det = (x: number[][]) =>
    x[0][0] * (x[1][1] * x[2][2] - x[1][2] * x[2][1]) -
    x[0][1] * (x[1][0] * x[2][2] - x[1][2] * x[2][0]) +
    x[0][2] * (x[1][0] * x[2][1] - x[1][1] * x[2][0]);
  const d = det(m);
  if (!(Math.abs(d) > 1e-30)) return null;
  return [0, 1, 2].map(
    (k) => det(m.map((row, i) => row.map((x, j) => (j === k ? b[i] : x)))) / d,
  ) as Vec3;
}

/** A stretch as it is flown from, or down to, another place than the first time. turn: there from where that stood; drop: how much higher the ground is. */
interface Shift {
  turn: Quat;
  drop: number;
}
/** From where a ship stood (its save) to standing at another place, by the ground there: pf is that place, or the unit direction to it. */
function shiftTo(s: FlightSave, d: Vec3): Shift & { gh: number } {
  const B = BODIES[s.body];
  const to = norm(d);
  const gh = groundUnder(B.id, scale(to, B.radius));
  return {
    turn: turnTo(norm(s.pf!), to),
    drop: gh - (s.gh ?? groundUnder(B.id, s.pf!)),
    gh,
  };
}
/** Standing at another spot than the first one did. right: what sets it upright. */
function standAt(r: Far, spot: [number, number]) {
  const s = siteById(r.to);
  const B = BODIES[s.body];
  const n = spot[0] / B.radius;
  const e = spot[1] / B.radius;
  const to = norm(fromPad(s, [Math.sqrt(1 - n * n - e * e), n, -e]));
  // Afloat it comes down where it did: there is no other ground to set it on.
  const by = r.end.wet
    ? { turn: [0, 0, 0, 1] as Quat, drop: 0, gh: r.end.gh }
    : shiftTo(r.end, to);
  const { turn, drop, gh } = by;
  // It stands upright on level ground, if the first one stood at all.
  const q1 = qmul(turn, r.end.qpf!);
  const up = qRotate(q1, [0, 1, 0]);
  const right = turnTo(up, to);
  const leans = !r.end.wet && Math.acos(Math.min(1, dot(up, to))) < 0.6;
  return {
    turn,
    drop,
    right,
    leans,
    end: {
      ...r.end,
      gh,
      pf: r.end.wet ? r.end.pf! : scale(to, len(r.end.pf!) + drop),
      qpf: leans ? qmul(right, q1) : q1,
    },
  };
}
/** k of the way into rotation r. */
const partly = (r: Quat, k: number): Quat =>
  qNorm([r[0] * k, r[1] * k, r[2] * k, 1 - k + r[3] * k]);
/** A stretch as it is played back at other places. from: where it starts there, coming in little by little on the way; to: where it ends. whole: it is one flight from ground to ground, and is brought over to its end on the way too. */
function moved(
  B: Body,
  x0: Sample[],
  from?: Shift & { q: Quat },
  to?: ReturnType<typeof standAt>,
  whole = false,
): Sample[] {
  const T = x0[x0.length - 1][0];
  const far = Math.max(
    from ? 1 - from.turn[3] ** 2 : 0,
    to ? 1 - to.turn[3] ** 2 : 0,
  );
  const hills = Math.sqrt(far) * 2 * B.radius > 300;
  return x0.map((x): Sample => {
    const start = from ? 1 - ease(x[0] / (0.5 * T)) : 0;
    const w = to ? ease(x[0] / (0.6 * T)) : 0;
    let by: Quat = to ? partly(to.turn, whole ? w : 1) : [0, 0, 0, 1];
    if (start) by = qmul(by, partly(from!.turn, start));
    const p = qRotate(by, [x[1], x[2], x[3]]);
    const v = qRotate(by, [x[4], x[5], x[6]]);
    const l = len(p);
    let up = l + (to ? to.drop * w : 0) + (from ? from.drop * start : 0);
    if (hills && l < B.radius + B.terrain.maxHeight + 500) {
      // Over other hills than the first time: as high above them as it was, up to a point.
      const was = l - B.radius - groundUnder(B.id, [x[1], x[2], x[3]]);
      up = Math.max(up, B.radius + groundUnder(B.id, p) + Math.min(was, 300));
    }
    let q = qmul(by, [x[7], x[8], x[9], x[10]]);
    if (to?.leans) q = qmul(partly(to.right, ease((x[0] - T + 6) / 6)), q);
    if (from && x[0] < 15) q = qmul(partly(from.q, 1 - ease(x[0] / 15)), q);
    return [x[0], ...scale(p, up / l), ...v, ...q] as Sample;
  });
}
/** In the planet's own frame to as it is at time t. */
function outOf(B: Body, x: Sample, t: number): { r: Vec3; v: Vec3; q: Quat } {
  const a = spin(B, t);
  const r = atWorld(B, t, [x[1], x[2], x[3]]);
  return {
    r,
    v: add(atWorld(B, t, [x[4], x[5], x[6]]), surfaceVelocity(B, r)),
    q: qmul(qFixedTurn(B, a), [x[7], x[8], x[9], x[10]]),
  };
}
/** Where a played-back ship is at time t. */
export function played(p: Play, t: number): Pose {
  const at = p.at;
  const u = Math.max(0, Math.min(at[at.length - 1][0], t - p.t0));
  let lo = 0;
  let hi = at.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (at[m][0] <= u) lo = m;
    else hi = m;
  }
  return {
    body: p.body,
    ...outOf(BODIES[p.body], between(at[lo], at[hi], u), p.t0 + u),
  };
}

const patch = (
  body: number,
  r: Vec3,
  v: Vec3,
  t0: number,
  t1: number,
): Patch => ({
  body,
  r0: r,
  v0: v,
  t0,
  t1,
  end: "none",
  el: elements(r, v, BODIES[body].mu),
});
const lead = 60;

/** An orbit round a world at a time. */
interface Way {
  body: number;
  r: Vec3;
  v: Vec3;
  t: number;
}
/** The next world on the way from one to another: down the tree if it is below, else up, or across to another planet. */
function nextTo(at: Body, to: Body): Body | null {
  for (let b: Body = to; b.parent !== null; b = BODIES[b.parent])
    if (b.parent === at.id) return b;
  if (at.parent === null) return null;
  const up = BODIES[at.parent];
  return up.star ? tripTo(at, to) : up;
}
/** The burn the maneuver panel plans from that orbit for the next world, passing it `pe` m from its middle where the way there can be told. */
function burnFor(
  o: Way,
  to: Body,
  pe: number,
  known: Windows,
  later: number,
): PlanNode | string {
  const at = BODIES[o.body];
  const said = (p: Plan) => ("error" in p ? p.error : p.node);
  if (to.parent === at.id)
    return said(
      planBurn({ ...o, kind: "intercept", target: to.id, tMax: Infinity }),
    );
  if (at.parent === to.id && !to.star)
    return said(planReturn(at.id, o.r, o.v, o.t, pe));
  const m = { from: at.id, to: to.id, t: o.t, r: o.r, v: o.v };
  const had = known[at.id];
  if (had && had[0] + later > o.t)
    return said(planTransfer(m, had[0] + later, had[1]));
  const windows = transferWindows(m).best;
  const least = Math.min(...windows.map((w) => w.out + w.in));
  let why = `No window to ${to.name} is coming`;
  // The soonest that costs about what the best does.
  for (const w of windows.filter((x) => x.out + x.in < 1.15 * least)) {
    const got = said(planTransfer(m, w.td + later, w.tof));
    if (typeof got !== "string") {
      known[at.id] = [w.td, w.tof];
      return got;
    }
    why = got;
  }
  return why;
}
/** How it is to come by the last world: the plane its landing begins in (the normal), for one that comes in along S and is lowest at time t; and how far from the middle. */
interface Aim {
  n(t: number, S: Vec3): Vec3;
  pe: number;
}
interface Leg {
  /** Each burn and the path after it, until the next. */
  burns: { t: number; r: Vec3; v: Vec3; patches: Patch[]; until: number }[];
  dv: number;
  /** Its way in: the piece of the path at the next world, and when it is lowest there. */
  inn: Patch;
  tp: number;
  /** Speed it has far from that world. */
  vinf: number;
}
const burned = (o: Way, n: PlanNode) => {
  const s = propagate(o.r, o.v, n.t - o.t, BODIES[o.body].mu);
  const f = frameAt(s.r, s.v);
  const d = add(add(scale(f.P, n.pg), scale(f.N, n.nm)), scale(f.R, n.rd));
  return { t: n.t, r: s.r, v: add(s.v, d), dv: len(d) };
};
/** One step of the tree: the burn, the coast, and how it comes by the next world. later: s it goes after the best time for it. */
function leg(
  o: Way,
  to: Body,
  later: number,
  known: Windows,
  aim?: Aim,
): Leg | string {
  const at = BODIES[o.body];
  const P = elements(o.r, o.v, at.mu).period;
  let why = `No way to ${to.name} from that orbit now`;
  let from = o;
  let first: ReturnType<typeof burned> | null = null;
  // (another planet looks the same an orbit later)
  const near = to.parent === at.id || at.parent === to.id;
  const tries = near ? 6 : 2;
  for (let late = 0; late < tries; late++) {
    const ts = from.t + lead + (near && from === o ? later : 0) + late * P;
    const now = {
      body: o.body,
      t: ts,
      ...propagate(from.r, from.v, ts - from.t, at.mu),
    };
    const got = burnFor(now, to, aim?.pe ?? lowOrbit(to), known, later);
    if (typeof got === "string") {
      why = got;
      // From an orbit across that world's, as the panel says: the planes first.
      if (!first && to.parent === at.id && late > 0) {
        const p = planBurn({
          ...now,
          kind: "planes",
          target: to.id,
          tMax: Infinity,
        });
        if ("node" in p) {
          first = burned(now, p.node);
          from = { body: o.body, t: first.t, r: first.r, v: first.v };
          late = -1;
        }
      }
      continue;
    }
    const b = burned(now, got);
    const ps = predict(o.body, b.r, b.v, b.t, 6);
    const i = ps.findIndex((p) => p.body === to.id);
    if (i < 1) {
      why = `Something is in the way to ${to.name}`;
      continue;
    }
    const way = aim ? aimed(ps, i, to, aim) : { patches: ps, dv: 0 };
    const inn = way.patches.at(aim ? -1 : i)!;
    const pe = timeToPeAp(inn.r0, inn.v0, to.mu).toPe;
    const tp = inn.t0 + (pe > 0 && isFinite(pe) ? pe : 0);
    const patches = [
      ...way.patches.slice(0, aim ? -1 : i),
      { ...inn, t1: tp, end: "none" as const },
    ];
    return {
      burns: [
        ...(first
          ? [
              {
                ...first,
                patches: [patch(o.body, first.r, first.v, first.t, b.t)],
                until: b.t,
              },
            ]
          : []),
        { ...b, patches, until: tp },
      ],
      dv: b.dv + (first?.dv ?? 0) + way.dv,
      inn,
      tp,
      vinf: Math.sqrt(
        Math.max(0, dot(inn.v0, inn.v0) - (2 * to.mu) / len(inn.r0)),
      ),
    };
  }
  return why;
}
/** The way it comes in from, as a unit vector along that. */
function comingIn(p: Patch): Vec3 {
  const { e, P, Q } = p.el;
  return e > 1
    ? add(scale(P, 1 / e), scale(Q, Math.sqrt(1 - 1 / (e * e))))
    : norm(p.v0);
}
/** A small correction on the way, so that it comes by world `to` (piece i of the path) in the plane and at the height its landing begins from. */
function aimed(
  ps: Patch[],
  i: number,
  to: Body,
  aim: Aim,
): { patches: Patch[]; dv: number } {
  const last = ps[i - 1];
  const long = last.t1 - last.t0;
  const tc = last.t0 + Math.min(long / 2, Math.max(900, 0.02 * long));
  const s = propagate(last.r0, last.v0, tc - last.t0, BODIES[last.body].mu);
  const arrive = (d: Vec3) => {
    const x = predict(last.body, s.r, add(s.v, d), tc, 2);
    return x[1]?.body === to.id ? x : null;
  };
  const whole = (x: Patch[]) => [
    ...ps.slice(0, i - 1),
    { ...last, t1: tc, end: "none" as const },
    x[0],
    x[1],
  ];
  let d: Vec3 = [0, 0, 0];
  let now = arrive(d);
  if (!now) return { patches: ps.slice(0, i + 1), dv: 0 };
  const inn = now[1];
  const pe = timeToPeAp(inn.r0, inn.v0, to.mu).toPe;
  const want = aim.n(inn.t0 + (pe > 0 && isFinite(pe) ? pe : 0), comingIn(inn));
  const big = Math.sqrt(2 * to.mu * aim.pe);
  /** How its way in differs from the one wanted: the turning of its orbit. */
  const miss = (x: Patch[]) => {
    const p = x[1];
    const E = dot(p.v0, p.v0) / 2 - to.mu / len(p.r0);
    const inb = comingIn(p);
    const n = norm(sub(want, scale(inb, dot(want, inb))));
    const H = aim.pe * Math.sqrt(Math.max(0, 2 * (E + to.mu / aim.pe)));
    return scale(sub(cross(p.r0, p.v0), scale(n, H)), 1 / big);
  };
  let m = miss(now);
  for (let k = 0; k < 12 && len(m) > 1e-4; k++) {
    const e = 0.02;
    const J = [0, 1, 2].map((j) => {
      const x = arrive(d.map((y, h) => (h === j ? y + e : y)) as Vec3);
      return x && scale(sub(miss(x), m), 1 / e);
    });
    if (J.some((x) => !x)) break;
    const M = [0, 1, 2].map((a) =>
      [0, 1, 2].map((b) => dot(J[a]!, J[b]!) + (a === b ? 1e-7 : 0)),
    );
    const step = solve3(
      M,
      [0, 1, 2].map((a) => -dot(J[a]!, m)),
    );
    if (!step) break;
    let ok = false;
    for (let g = 1; g > 0.05 && !ok; g /= 2) {
      const d2 = add(d, scale(step, g));
      const x = arrive(d2);
      const m2 = x && miss(x);
      if (x && len(m2!) < len(m)) {
        d = d2;
        now = x;
        m = m2!;
        ok = true;
      }
    }
    if (!ok) break;
  }
  return { patches: whole(now), dv: len(d) };
}
/** Speed at R of one that comes from far with vinf. */
const falling = (B: Body, vinf: number, R: number) =>
  Math.sqrt(vinf * vinf + (2 * B.mu) / R);

/** The whole flight, sent at auto.t0. A string says why it can't go then. */
export function planFlight(
  r: Route,
  auto: Auto,
  craft?: Craft,
): AutoPlan | string {
  if (r.hop)
    return craft ? planHop(r, auto, compile(craft)) : "There is no ship for it";
  const from = siteById(r.from);
  const to = siteById(r.to);
  if (from.id !== r.from || to.id !== r.to)
    return "That base is no longer there";
  const A = BODIES[from.body];
  const B = BODIES[to.body];
  const aboard = (s: FlightSave): FlightSave => ({
    ...s,
    ...(auto.stores && { stores: { ...s.stores, ...auto.stores } }),
    ...(auto.crew?.length && {
      crew: { aboard: auto.crew, out: [], auto: true as const },
    }),
  });
  const phases: Phase[] = [];
  /** Coasting on a path, from time t on. */
  const coast = (
    what: Phase["what"],
    s: FlightSave,
    o: Way,
    patches: Patch[],
    until: number,
    q = pointed(o.v),
  ) =>
    phases.push({
      t: o.t,
      what,
      state: { ...aboard(s), ...o, q, w: [0, 0, 0], mode: "rails", pad: null },
      track: { patches, stop: null, until },
    });
  /** A stretch played back from time t0 on. */
  const play = (
    st: Stretch,
    at: Sample[],
    t0: number,
    body: number,
    what: Phase["what"],
  ) => {
    const T = at[at.length - 1][0];
    const s = outOf(BODIES[body], at.at(-1)!, t0 + T);
    const p = patch(body, s.r, s.v, t0 + T, Infinity);
    st.states.forEach(([dt, s], i) => {
      const until = t0 + (st.states[i + 1]?.[0] ?? T);
      const track: Track = {
        patches: [p],
        stop: null,
        until,
        play: { body, at, t0 },
      };
      const o = played(track.play!, t0 + dt);
      phases.push({
        t: t0 + dt,
        what,
        track,
        state: { ...aboard(s), ...o, t: t0 + dt, mode: "flight", pad: null },
      });
    });
  };
  const end = standAt(r, auto.spot);
  const down = (t: number, over = 0) =>
    phases.push({
      t,
      what: "down",
      state: {
        ...aboard(over > 0 ? drained(r, over) : end.end),
        pf: end.end.pf,
        qpf: end.end.qpf,
        gh: end.end.gh,
        t,
        ...outOf(B, [0, ...end.end.pf, 0, 0, 0, ...end.end.qpf] as Sample, t),
      },
      track: { patches: [], stop: null, until: Infinity },
    });

  // Off the ground, from where the ship stands.
  const s0 = r.up.states[0][1];
  let start: (Shift & { q: Quat }) | undefined;
  if (auto.own?.pf && auto.own.qpf) {
    const x = r.up.at[0];
    const was = { ...s0, pf: [x[1], x[2], x[3]] as Vec3, gh: undefined };
    const by = shiftTo(was, auto.own.pf);
    const q0 = qmul(by.turn, [x[7], x[8], x[9], x[10]]);
    const q = qmul(auto.own.qpf, [-q0[0], -q0[1], -q0[2], q0[3]]);
    start = { ...by, q: q[3] < 0 ? (q.map((y) => -y) as Quat) : q };
  }
  const t1 = auto.t0 + r.up.at[r.up.at.length - 1][0];
  if (!r.down || !r.orbit) {
    const at = moved(A, r.up.at, start, end, true);
    play(r.up, at, auto.t0, A.id, "launch");
    down(t1);
    return { phases, cost: 0, arrive: t1 };
  }
  play(r.up, moved(A, r.up.at, start), auto.t0, A.id, "launch");
  const land = moved(B, r.down.at, undefined, end);
  const Tdown = land[land.length - 1][0];
  const down0 = r.down.states[0][1];

  // Never away from that world: its orbits turn along with it, so all of it is as it was.
  if (!r.out) {
    const a = spin(A, auto.t0) - spin(A, r.t0);
    const later = auto.t0 - r.t0;
    const tD = down0.t + later;
    const all = (r.coasts?.length ? r.coasts : [r.orbit]).map((s) => ({
      s,
      o: {
        body: A.id,
        t: s.t + later,
        r: turnedAbout(A, s.r, a),
        v: turnedAbout(A, s.v, a),
      },
    }));
    all.forEach(({ s, o }, k) => {
      const until = all[k + 1]?.o.t ?? tD;
      const p = patch(A.id, o.r, o.v, o.t, until);
      coast("orbit", s, o, [p], until, qmul(qAbout(A, a), s.q));
      // On from where the burn before it, or the way down after it, really is.
      const before = phases.at(-2);
      if (before) join(before.track, phases.at(-1)!.track, o.t, A);
    });
    play(r.down, land, tD, A.id, "landing");
    const last = phases[phases.length - 1 - r.down.states.length];
    join(last.track, phases.at(-r.down.states.length)!.track, tD, A);
    down(tD + Tdown);
    return { phases, cost: 0, arrive: tD + Tdown };
  }

  // In orbit, the planet having turned since.
  const a0 = spin(A, t1) - spin(A, r.orbit.t);
  let now: Way = {
    body: A.id,
    t: t1,
    r: turnedAbout(A, r.orbit.r, a0),
    v: turnedAbout(A, r.orbit.v, a0),
  };
  let held: FlightSave = r.orbit;
  let q: Quat | undefined = qmul(qAbout(A, a0), r.orbit.q);

  // How its landing begins: let down from an orbit there, or straight from the way in.
  const land0 = outOf(B, land[0], down0.t);
  const el0 = elements(land0.r, land0.v, B.mu);
  const round = auto.short || (el0.e < 1 && el0.apoapsis < B.soi * 0.5);
  /** Its own path at the time tD it begins, and where it was before that: at its highest, or well out on its way in. */
  const before = (tD: number) => {
    const s = outOf(B, land[0], tD);
    if (auto.short) {
      const R = lowOrbit(B);
      const top = { r: scale(norm(s.r), R), v: s.v };
      return { back: 0, top, n: norm(cross(s.r, s.v)), R };
    }
    const out = Math.min(0.4 * B.soi, 12 * B.radius);
    const back = round
      ? el0.period - timeToPeAp(s.r, s.v, B.mu).toAp
      : timeOut(s.r, scale(s.v, -1), B.mu, out);
    const top = propagate(s.r, s.v, -back, B.mu);
    return {
      back,
      top,
      n: norm(cross(s.r, s.v)),
      // (it waits in a low orbit at least, also where its landing began lower, before the air was as deep)
      R: round ? Math.max(len(top.r), lowOrbit(B)) : Math.max(1, el0.periapsis),
    };
  };
  const turn = Math.min(Math.abs(B.rotationPeriod), 30 * 86_400);
  const D = before(down0.t);
  /** When, within one turning of that world from t on, its landing's plane is nearest to holding direction S. */
  const lined = (t: number, S: Vec3) => {
    const of = Array.from({ length: 73 }, (_, k) => {
      const at = t + (turn * k) / 72;
      return { at, off: Math.abs(dot(before(at).n, S)) + 0.0002 * k };
    });
    return of.reduce((a, b) => (b.off < a.off ? b : a)).at;
  };

  const windows: Windows = { ...auto.windows };
  let cost = 0;
  let wait = 0;
  let last: Leg | null = null;
  for (let n = 0; now.body !== B.id; n++) {
    const next = nextTo(BODIES[now.body], B);
    if (!next || n > 8) return `No way from ${A.name} to ${B.name}`;
    const P = elements(now.r, now.v, BODIES[now.body].mu).period;
    let g: Leg | string;
    if (next.id !== B.id) g = leg(now, next, 0, windows);
    else {
      const aim: Aim = {
        pe: D.R,
        n: (tp, S) => before(round ? lined(tp + 900, S) : tp).n,
      };
      g = leg(now, next, 0, windows, aim);
      if (!round && typeof g !== "string") {
        // Straight down: it can only come in over the right side of that world by leaving at the right hour.
        const away = (l: Leg, later = 0) => {
          const x = before(l.tp + later);
          const s = propagate(
            l.inn.r0,
            l.inn.v0,
            l.tp - x.back - l.inn.t0,
            B.mu,
          );
          return Math.acos(
            Math.max(-1, Math.min(1, dot(norm(s.r), norm(x.top.r)))),
          );
        };
        let best = { g, off: away(g) };
        let hour = 0;
        for (let k = 0; k < 3 && best.off > 0.15; k++) {
          // (it comes as much later as it leaves later, nearly)
          const by = Array.from({ length: 72 }, (_, i) => (turn * i) / 72);
          const last = best.g;
          hour += by.reduce((a, b) => (away(last, b) < away(last, a) ? b : a));
          const x = leg(now, next, hour, windows, aim);
          if (typeof x === "string" || away(x) >= best.off) break;
          best = { g: x, off: away(x) };
        }
        g = best.g;
      }
    }
    if (typeof g === "string") return g;
    // Waiting for the moment (a window may be months off), then on the way.
    wait += Math.max(0, g.burns[0].t - now.t - 2 * P - turnHere(now.body));
    const t = g.burns[0].t;
    coast("orbit", held, now, [patch(now.body, now.r, now.v, now.t, t)], t, q);
    if (n) join(phases.at(-2)!.track, phases.at(-1)!.track, now.t, next, true);
    else join(phases.at(-2)!.track, phases.at(-1)!.track, now.t, A); // (lifted since, it isn't quite where the climb ended)
    q = undefined;
    for (const b of g.burns)
      coast(
        "transfer",
        r.out,
        { body: now.body, t: b.t, r: b.r, v: b.v },
        b.patches,
        b.until,
      );
    cost += g.dv;
    held = r.coasts!.at(-1)!;
    last = g;
    if (next.id === B.id) break;
    // Into an orbit there to go on from, as high as it comes by, a low one at least.
    const s = propagate(g.inn.r0, g.inn.v0, g.tp - g.inn.t0, next.mu);
    const R = Math.max(len(s.r), lowOrbit(next));
    const vc = Math.sqrt(next.mu / R);
    const up = norm(s.r);
    now = {
      body: next.id,
      t: g.tp,
      r: scale(up, R),
      v: scale(norm(cross(norm(cross(s.r, s.v)), up)), vc),
    };
    cost += falling(next, g.vinf, R) - vc;
  }
  if (!last) return `No way from ${A.name} to ${B.name}`;

  const { inn, tp, vinf } = last;
  const sP = propagate(inn.r0, inn.v0, tp - inn.t0, B.mu);
  const low = r.coasts!.at(-1)!;
  const inPlane = norm(cross(inn.r0, inn.v0));
  let tD: number;
  if (round) {
    // Round until the landing begins where it did: the orbit is left at the time that brings both together.
    const w = Math.sqrt(B.mu / D.R ** 3);
    const soon = lined(tp + 900, comingIn(inn));
    let tA = soon;
    for (let k = 0; k < 10; k++) {
      const x = before(tA + D.back);
      const pd = norm(sub(sP.r, scale(x.n, dot(sP.r, x.n))));
      const top = norm(x.top.r);
      const ang = Math.atan2(dot(cross(pd, top), x.n), dot(pd, top));
      let next = tp + ang / w;
      const T = (2 * Math.PI) / w;
      next += T * Math.max(0, Math.ceil((soon - T / 2 - next) / T));
      if (next < tp + 600) next += T;
      if (Math.abs(next - tA) < 0.01) break;
      tA = next;
    }
    const x = before(tA + D.back);
    tD = tA + x.back;
    const vc = Math.sqrt(B.mu / x.R);
    const along = norm(cross(x.n, norm(x.top.r)));
    const from = scale(norm(x.top.r), x.R);
    const c0 = propagate(from, scale(along, vc), tp - tA, B.mu);
    // What engines take for it, or what is over what the air took off it the first time.
    const engines =
      Math.abs(falling(B, vinf, D.R) - vc) +
      (auto.short ? 0 : Math.abs(vc - len(x.top.v)));
    const air = B.atmosphere && r.fast !== undefined;
    cost += air
      ? Math.min(
          engines,
          0.05 * vc +
            Math.max(0, falling(B, vinf, B.radius + B.railsFloor) - r.fast!),
        )
      : engines;
    // It can't always come in quite in the plane of its landing: the rest is a burn there.
    const tilt = Math.acos(Math.max(-1, Math.min(1, dot(inPlane, x.n))));
    if (tilt > 0.02) cost += 2 * vc * Math.sin(tilt / 2);
    const until = auto.short ? Infinity : tA;
    const here = { body: B.id, t: tp, ...c0 };
    coast(
      "arrived",
      auto.short ? { ...low, prop: low.prop.map((p) => p * 0.05) } : low,
      here,
      [patch(B.id, c0.r, c0.v, tp, until)],
      until,
    );
    const off = sub(sP.r, c0.r);
    phases.at(-1)!.track.slip = {
      d: off,
      up: len(sP.r) - len(c0.r),
      t0: tp,
      T: Math.min(Math.max(600, len(off) / 40), until - tp),
    };
    if (auto.short) return { phases, cost, arrive: tp, wait, windows };
    coast(
      "landing",
      down0,
      { body: B.id, t: tA, ...x.top },
      [patch(B.id, x.top.r, x.top.v, tA, tD)],
      tD,
    );
    join(phases.at(-2)!.track, phases.at(-1)!.track, tA, B);
  } else {
    // In as it came the first time, over to that path on the way.
    const x0 = before(tp);
    const lead = timeToRadius(inn.r0, inn.v0, B.mu, len(land0.r));
    tD = lead === null ? tp : inn.t0 + lead;
    const x = before(tD);
    const t = Math.max(inn.t0 + 1, tD - x0.back);
    const s = propagate(x.top.r, x.top.v, t - (tD - x.back), B.mu);
    const at = propagate(inn.r0, inn.v0, t - inn.t0, B.mu);
    const way = phases.at(-1)!;
    way.track.until = t;
    way.track.patches = way.track.patches.map((p) =>
      p.t1 > t ? { ...p, t1: t } : p,
    );
    coast(
      "arrived",
      low,
      { body: B.id, t, ...s },
      [patch(B.id, s.r, s.v, t, tD)],
      tD,
    );
    phases.at(-1)!.track.slip = {
      d: sub(at.r, s.r),
      up: len(at.r) - len(s.r),
      t0: t,
      T: Math.max(1, 0.8 * (tD - t)),
    };
    cost += Math.max(0, falling(B, vinf, len(land0.r)) - len(land0.v));
  }
  play(r.down, land, tD, B.id, "landing");
  down(tD + Tdown, r.cost > 0 ? cost - r.cost : 0);
  return { phases, cost, arrive: tD + Tdown, wait, windows };
}
/**
 * The best time to send it from auto.t0 on: waiting for a window on the ground and not in orbit, and at the hour the ground
 * turns under the way there. plan: planFlight, wherever that runs. most: m/s it may cost.
 */
export async function whenToGo(
  r: Far,
  auto: Auto,
  plan: (a: Auto) => Promise<AutoPlan | string>,
  most: number,
): Promise<{ auto: Auto; plan: AutoPlan } | string> {
  let at = auto;
  let first = await plan(at);
  for (let k = 0; k < 3; k++) {
    // (a little early: a few hours either way are weighed below)
    const wait = typeof first === "string" ? 0 : (first.wait ?? 0);
    if (wait < 86_400) break;
    const later = {
      ...at,
      t0: at.t0 + wait - 43_200,
      windows: (first as AutoPlan).windows,
    };
    const p = await plan(later);
    if (typeof p === "string") break;
    at = later;
    first = p;
  }
  if (typeof first !== "string") at = { ...at, windows: first.windows };
  let best = typeof first === "string" ? null : { auto: at, plan: first };
  if (!r.out) return best ?? (first as string);
  const turn = Math.min(
    86_400,
    Math.abs(BODIES[siteById(r.from).body].rotationPeriod),
  );
  for (let k = 1; k < 8; k++) {
    // Good enough, and sooner: what the first one took, or there is plenty.
    if (best && best.plan.cost < Math.max(r.cost + 30, most - 1500)) break;
    const a: Auto = { ...at, t0: at.t0 + (turn * k) / 8 };
    const p = await plan(a);
    if (typeof p !== "string" && p.cost < (best?.plan.cost ?? Infinity) - 20)
      best = { auto: { ...a, windows: p.windows }, plan: p };
  }
  return best ?? (first as string);
}
/** Until it is so far out, on its way there. */
const timeOut = (r: Vec3, v: Vec3, mu: number, R: number) => {
  let hi = 60;
  while (hi < 1e8 && len(propagate(r, v, hi, mu).r) < R) hi *= 1.5;
  return hi;
};
/** Waiting for that world to turn once is no waiting for a window. */
const turnHere = (body: number) =>
  Math.min(86_400, Math.abs(BODIES[body].rotationPeriod));
/** From one track to the next at time t without a jump, over the start of the next; or, where that is played back, over the end of the one before. rest: the first has come to the next one's world. */
function join(a: Track, b: Track, t: number, B: Body, rest = false) {
  const at = (x: Track) => {
    if (x.play) return played(x.play, t).r;
    const p = x.patches.at(-1)!;
    return propagate(p.r0, p.v0, t - p.t0, B.mu).r;
  };
  const d = sub(at(a), at(b));
  if (!rest && len(d) < 1) return;
  const long = (x: Track) =>
    Math.max(1, Math.min(x.until - (x.patches[0]?.t0 ?? t), 1200));
  if (!b.play) b.slip = { d, t0: t, T: long(b) };
  else {
    // The last coast is the landing's own path, back in time from where that begins.
    const s = played(b.play, t);
    const p = a.patches.at(-1)!;
    const now = propagate(s.r, s.v, p.t0 - t, B.mu);
    const was = add(p.r0, a.slip?.d ?? [0, 0, 0]);
    a.patches = [patch(p.body, now.r, now.v, p.t0, t)];
    a.slip = {
      d: sub(was, now.r),
      t0: p.t0,
      T: Math.max(1, Math.min(t - p.t0, 1200)),
    };
  }
}
/** The ship at rest after so many m/s more than the first one took, from the engines that are lit then. */
function drained(r: Far, dv: number): FlightSave {
  const c = compile(r.craft);
  const end = relaid(c, r.end);
  return { ...end, prop: burnt(c, end, dv) };
}

// ---- Hops -------------------------------------------------------------------------------------------------------

/** m/s a hop has to have left over. */
export const LEAST = 40;
/** What is in the tanks after so many m/s, from the engines that are lit now. */
function burnt(c: Compiled, s: FlightSave, dv: number): number[] {
  const prop = [...s.prop];
  const lit = c.engines.filter(
    (e) =>
      e.stage >= 0 &&
      e.stage < s.stageIdx &&
      !e.air &&
      attachedAt(c, e.seg, s.stageIdx),
  );
  let m = phases(c, s.stageIdx, prop, s.stores ?? {}, undefined, s)[0].m0;
  for (let k = 0; k < 64 && dv > 1e-6; k++) {
    const md = new Map<number, number>();
    let F = 0;
    let all = 0;
    for (const e of lit) {
      if (fueled(c, e, s.stageIdx, prop)) {
        const x = drawn(e, engineMdot(e) * (e.limit ?? 1));
        F += e.thrustVac * (e.limit ?? 1);
        all += x;
        const from = drawsFrom(c, e, s.stageIdx, prop);
        for (const i of from) md.set(i, (md.get(i) ?? 0) + x / from.length);
      }
    }
    if (!md.size) break;
    const ve = F / all;
    const dt = Math.min(
      (m * (1 - Math.exp(-dv / ve))) / all,
      ...[...md].map(([i, x]) => prop[i] / x),
    );
    const m1 = m - all * dt;
    for (const [i, x] of md) prop[i] = Math.max(0, prop[i] - x * dt);
    dv -= ve * Math.log(m / m1);
    m = m1;
  }
  return prop;
}
/** Turned from nose to nose the short way. */
const swung = (q: Quat, to: Vec3): Quat => {
  const n = qRotate(q, [0, 1, 0]);
  return qNorm(
    dot(n, to) < -0.9999
      ? qmul(qAxisAngle(qRotate(q, [1, 0, 0]), Math.PI), q)
      : qmul(turnTo(n, to), q),
  );
};
/** The hop by the ship that stands there as auto.own, with the engines it has lit. */
function planHop(r: Hop, auto: Auto, whole: Compiled): AutoPlan | string {
  const own = auto.own;
  const as = own && savedAs(whole, own);
  const c = as ? asItIs(whole, as) : whole;
  const site = siteById(r.to);
  const B = BODIES[site.body];
  const R = B.radius;
  if (site.id !== r.to) return "That base is no longer there";
  if (!as || !own?.pf || !own.qpf || own.mode !== "landed" || own.body !== B.id)
    return "It has to stand on the ground there";
  if (dot(qRotate(own.qpf, [0, 1, 0]), norm(own.pf)) < 0.85)
    return "It has to stand upright";
  const now = able(whole, as)[0];
  if (!now || !(now.F > 0)) {
    return !(inTanks(whole, own)[0]?.F > 0)
      ? own.stageIdx > 0
        ? "It hasn't the fuel for it"
        : "Its engines have never been lit"
      : "None of its engines works, or they are switched off";
  }
  if (
    c.engines.some(
      (e) =>
        !e.throttleable &&
        e.stage >= 0 &&
        e.stage < own.stageIdx &&
        fueled(c, e, own.stageIdx, own.prop) &&
        attachedAt(c, e.seg, own.stageIdx),
    )
  ) {
    return "It has a solid motor lit, which can't be throttled";
  }
  const n = auto.spot[0] / R;
  const e = auto.spot[1] / R;
  const d = norm(fromPad(site, [Math.sqrt(1 - n * n - e * e), n, -e]));
  const gh = groundUnder(B.id, d);
  const pf = scale(
    d,
    R + gh + len(own.pf) - R - (own.gh ?? groundUnder(B.id, own.pf)),
  );
  const f = suborbital(B, own.pf, pf, auto.t0, now, (p) =>
    groundUnder(B.id, p),
  );
  if (typeof f === "string") return f;
  const spare = now.dv - f.dv;
  if (spare < LEAST) return "It hasn't the fuel for it";
  // Its nose: the way it pushes, and in between it turns over, a few seconds after the engines stop.
  const c0 = f.leave.t1;
  const c1 = f.land.t0;
  const a = [...f.at].reverse().find((x) => x.t <= c0 && x.a)!.nose;
  const b = f.at.find((x) => x.t >= c1 - 1e-6 && x.a)!.nose;
  const over = turnTo(a, b);
  const t2 = c0 + Math.min(3, (c1 - c0) / 4);
  const T2 = Math.min(
    c1 - t2,
    Math.max(15, Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 12),
  );
  let q = qmul(qFixedTurn(B, spin(B, auto.t0)), own.qpf);
  const at = f.at.map((x): Sample => {
    q = swung(
      q,
      x.a ? x.nose : norm(qRotate(partly(over, ease((x.t - t2) / T2)), a)),
    );
    const s = sample({ t: x.t, body: B.id, r: x.r, v: x.v, q }, auto.t0);
    return [x.t - auto.t0, ...s.slice(1)] as Sample;
  });
  const end = at[at.length - 1];
  const qpf: Quat = [end[7], end[8], end[9], end[10]];
  const crew = {
    aboard: own.crew?.aboard ?? [],
    out: [],
    ...((own.crew?.auto || !own.crew?.aboard.length) && {
      auto: true as const,
    }),
  };
  const after = burnt(c, own, f.leave.dv);
  const last = burnt(c, own, f.dv);
  const on = (
    t: number,
    until: number,
    what: Phase["what"],
    prop: number[],
    free?: true,
  ): Phase => {
    const play: Play = { body: B.id, at, t0: auto.t0, ...(free && { free }) };
    const o = played(play, t);
    return {
      t,
      what,
      track: {
        patches: [patch(B.id, o.r, o.v, t, until)],
        stop: null,
        until,
        play,
      },
      state: {
        ...own,
        ...o,
        prop,
        crew,
        t,
        w: [0, 0, 0],
        mode: "flight",
        orbited: true,
        pad: null,
        throttle: 0,
      },
    };
  };
  return {
    cost: f.dv,
    arrive: f.arrive,
    spare,
    phases: [
      on(auto.t0, c0, "launch", own.prop),
      on(c0, c1, "transfer", after, true),
      on(c1, f.arrive, "landing", after),
      {
        t: f.arrive,
        what: "down",
        state: {
          ...own,
          prop: last,
          t: f.arrive,
          pf,
          qpf,
          gh,
          orbited: true,
          pad: null,
          throttle: 0,
          ...outOf(B, [0, ...pf, 0, 0, 0, ...qpf] as Sample, f.arrive),
        },
        track: { patches: [], stop: null, until: Infinity },
      },
    ],
  };
}
/** Nose the way it goes. */
const pointed = (v: Vec3): Quat => turnTo([0, 1, 0], norm(v));

/** m/s of fuel a flight sent now would land with, if it goes as the first one did. */
export const spareOf = (r: Far, p: AutoPlan) =>
  p.spare ?? r.spare - (p.cost - r.cost);
/** One that strays most takes about three times this much more: measured (test/fly/many.ts). */
export const STRAY = 66;
/** In a few words, how safe that is. */
export const safety = (spare: number) =>
  spare < 0
    ? "Not enough fuel"
    : spare < 3 * STRAY
      ? `Tight on fuel: ${Math.round(spare / 10) * 10} m/s to spare`
      : `Safe: ${Math.round(spare / 10) * 10} m/s to spare`;
/** What straying took, m/s. */
export function strayed(): number {
  return (
    Math.abs(
      Math.sqrt(-2 * Math.log(1 - Math.random())) *
        Math.cos(2 * Math.PI * Math.random()),
    ) * STRAY
  );
}
