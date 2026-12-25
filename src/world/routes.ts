import { BODIES, spin, surfaceVelocity, type Body } from "../sim/bodies";
import type { Play, Pose, Track } from "../sim/idle";
import { elements, propagate, timeToPeAp } from "../sim/kepler";
import { planBurn } from "../sim/plan";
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
  asItIs,
  attachedAt,
  compile,
  engineMdot,
  phases,
  type Compiled,
  type Craft,
} from "../vessel/craft";
import { drawsFrom, fueled } from "../vessel/feed";
import { drawn } from "../vessel/pools";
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
 * safely, can be flown again by itself. Its launch and its landing are the player's own, played back; between them the
 * burns are planned anew for how the worlds stand. Nothing is simulated: where it is at any time follows from the trip
 * and the moment it was sent (planFlight), so that is all that is kept of it.
 *
 * A hop is a trip between two sites of the same world without air. Nobody has to have flown it: the whole of it is worked out,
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
  body: number;
  up: Stretch;
  /** In a steady orbit after the launch. */ orbit?: FlightSave;
  /** Coasting, after each burn since: the last at home, and the last two where it went. */ out?: FlightSave;
  low?: FlightSave[];
  to?: number;
  down?: Stretch;
  /** At rest there. */ end?: FlightSave;
}
/** To another world, flown by hand once. */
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
  /** m/s left in the tanks after landing, and what the burns between took as the planner has them. */
  spare: number;
  cost: number;
  sent: number;
  up: Stretch;
  orbit: FlightSave;
  out: FlightSave;
  low: FlightSave;
  down: Stretch;
}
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
/** What is wished of a route, kept by its id (World.runs). load: kg of material to take at most (absent: all it can). every: s between sendings. low: kg; sent when the base it goes to has less left and none is on the way. next: world time of the next sending by `every`, or of the next try by `low`. ship: the one that flies a hop. note: why the last try did not go. */
export interface Run {
  load?: number;
  every?: number;
  low?: number;
  next?: number;
  ship?: string;
  note?: string;
  /** Its ship isn't where it starts from: the clock doesn't wait for it. */
  away?: boolean;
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
      ...(more(r?.load, 1) && { load: r.load }),
      ...(more(r?.every, 3600) && { every: r.every }),
      ...(more(r?.low, 1) && { low: r.low }),
      ...(typeof r?.ship === "string" && { ship: r.ship }),
      ...(typeof r?.note === "string" && { note: r.note.slice(0, 200) }),
    };
    if ((run.every || run.low) && more(r?.next, 0)) run.next = r.next;
    return run.load || run.every || run.low ? [[id, run] as const] : [];
  });
  return out.length ? Object.fromEntries(out) : undefined;
}
/** What a ship that flies by itself keeps. spot: where it lands, m north and east of the pad. short: it will run out of what it needs to land. own: the ship as it stood before a hop. */
export interface Auto {
  route: string;
  t0: number;
  spot: [n: number, e: number];
  short: boolean;
  own?: FlightSave;
}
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
  /** With every snapshot. rec: what there is of the trip; from: the site it stands on the pad of. keep: what there is now; down: it has just come to rest somewhere else. */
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
    // Off the pad: a trip begins.
    if (from && s.mode !== "landed" && (!was || was.mode === "landed")) {
      return get((x) =>
        keep({
          from,
          body: x.body,
          up: { at: [sample(x, x.t)], states: [[0, x]] },
        }),
      );
    }
    if (!rec) return;
    if (rec.end) {
      if (s.mode !== "landed") keep(undefined);
      return;
    } // off again: that trip is over
    if (!rec.orbit) {
      if (s.mode === "landed" || s.body !== rec.body) return keep(undefined); // down again, or straight out: not what can be flown again
      if (this.steady(s)) {
        return get((x) => {
          rec.up.at.push(sample(x, rec.up.states[0][1].t));
          rec.orbit = x;
          rec.out = x;
          keep(rec);
        });
      }
      return this.follow(rec.up, s, was, get);
    }
    if (s.mode === "landed") {
      if (s.body === rec.body || !rec.down || !rec.low?.length)
        return keep(undefined);
      return get((x) => {
        if (x.mode !== "landed") return;
        const d = rec.down!;
        d.at.push(sample(x, d.states[0][1].t));
        rec.end = x;
        keep(rec, true);
      });
    }
    const rails = s.mode === "rails";
    if (rails && was && was.mode !== "rails") {
      return get((x) => {
        // a burn is over
        if (x.mode !== "rails") return;
        if (x.body === rec.body) {
          rec.out = x;
          delete rec.low;
        } else {
          if (rec.to !== x.body) rec.low = [];
          rec.to = x.body;
          rec.low = [...(rec.low ?? []), x].slice(-2);
        }
        delete rec.down;
        keep(rec);
      });
    }
    if (!rails && s.body !== rec.body) {
      if (!rec.down) {
        return get((x) => {
          if (x.mode !== "rails") {
            rec.down = { at: [sample(x, x.t)], states: [[0, x]] };
            keep(rec);
          }
        });
      }
      return this.follow(rec.down, s, was, get);
    }
  }
  /** Clear of the air and the mountains, all the way round. */
  private steady(s: Snapshot) {
    const B = BODIES[s.body];
    if (s.mode !== "rails") return false;
    const el = elements(s.r, s.v, B.mu);
    return el.e < 1 && el.periapsis > B.radius + B.railsFloor;
  }
  private follow(
    x: Stretch,
    s: Snapshot,
    was: Pick<Snapshot, "stageIdx"> | null,
    get: (f: (x: FlightSave) => void) => Promise<void>,
  ) {
    const t0 = x.states[0][1].t;
    const last = x.at[x.at.length - 1][0];
    if (was && was.stageIdx !== s.stageIdx) {
      return get((f) => {
        x.at.push(sample(f, t0));
        x.states.push([f.t - t0, f]);
      });
    }
    if (s.t - t0 - last >= 1) {
      x.at.push(sample(s, t0));
      thin(x);
    }
  }
}

/** The trip that has just ended at rest, as one that can be flown again. A string says why it can't. */
export function prove(
  rec: Rec,
  to: string,
  craft: Craft,
  ship: string,
  id: string,
): Route | string {
  const end = rec.end!;
  const A = BODIES[rec.body];
  const B = BODIES[end.body];
  if (B.parent !== A.id)
    return `Flights by themselves go to the moons of ${A.name} for now`;
  if (!rec.orbit || !rec.out || !rec.low?.length || !rec.down)
    return "Go into orbit there first, then land";
  const start = rec.down.states[0][1];
  const el = elements(start.r, start.v, B.mu);
  if (!(el.e < 1) || el.apoapsis > B.soi * 0.5)
    return `Go into orbit round ${B.name} first, then land`;
  if (dot(qRotate(end.qpf!, [0, 1, 0]), norm(end.pf!)) < 0.85)
    return "It has to be left standing upright";
  const c = compile(craft);
  const spare = phases(
    c,
    end.stageIdx,
    end.prop,
    end.stores ?? {},
    undefined,
    end.rcsProp,
  ).reduce((a, p) => a + p.dv, 0);
  const r: Far = {
    id,
    from: rec.from,
    to,
    craft,
    ship,
    t: end.t,
    t0: rec.up.states[0][1].t,
    up: rec.up,
    orbit: rec.orbit,
    out: rec.out,
    low: rec.low[0],
    down: rec.down,
    end: nobody(end),
    spare,
    cost: 0,
    sent: 0,
  };
  const p = planFlight(r, {
    route: id,
    t0: r.t0,
    spot: spotOf(r),
    short: false,
  });
  return typeof p === "string" ? p : { ...r, cost: p.cost };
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

/** Standing at another spot than the first one did. turn: there from where that stood; drop: how much higher the ground is; right: what sets it upright. */
function standAt(r: Far, spot: [number, number]) {
  const s = siteById(r.to);
  const B = BODIES[s.body];
  const R = B.radius;
  const from = norm(r.end.pf!);
  const n = spot[0] / R;
  const e = spot[1] / R;
  const to = norm(fromPad(s, [Math.sqrt(1 - n * n - e * e), n, -e]));
  const turn = turnTo(from, to);
  const gh = groundUnder(B.id, scale(to, R));
  const drop =
    R +
    gh +
    (len(r.end.pf!) - R - (r.end.gh ?? groundUnder(B.id, r.end.pf!))) -
    len(r.end.pf!);
  // It stands upright on level ground, however the first one stood.
  const q1 = qmul(turn, r.end.qpf!);
  const up = qRotate(q1, [0, 1, 0]);
  const right = turnTo(up, to);
  const leans = Math.acos(Math.min(1, dot(up, to))) < 0.6;
  return {
    turn,
    drop,
    right,
    leans,
    end: {
      ...r.end,
      gh,
      pf: scale(to, len(r.end.pf!) + drop),
      qpf: leans ? qmul(right, q1) : q1,
    },
  };
}
/** k of the way into rotation r. */
const partly = (r: Quat, k: number): Quat =>
  qNorm([r[0] * k, r[1] * k, r[2] * k, 1 - k + r[3] * k]);
/** The landing as it is played back at another spot: turned there, and let down to the ground as it is there. */
function landingAt(
  r: Far,
  spot: [number, number],
): { at: Sample[]; end: FlightSave } {
  const { turn, drop, right, leans, end } = standAt(r, spot);
  const T = r.down.at[r.down.at.length - 1][0];
  const at = r.down.at.map((x): Sample => {
    const p = qRotate(turn, [x[1], x[2], x[3]]);
    const v = qRotate(turn, [x[4], x[5], x[6]]);
    const l = len(p);
    const w = ease(x[0] / (0.6 * T));
    const k = leans ? ease((x[0] - T + 6) / 6) : 0;
    const q = qmul(partly(right, k), qmul(turn, [x[7], x[8], x[9], x[10]]));
    return [x[0], ...scale(p, (l + drop * w) / l), ...v, ...q] as Sample;
  });
  return { at, end };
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

/** The whole flight, sent at auto.t0. A string says why it can't go then. */
export function planFlight(
  r: Route,
  auto: Auto,
  craft?: Craft,
): AutoPlan | string {
  if (r.hop)
    return craft ? planHop(r, auto, compile(craft)) : "There is no ship for it";
  const A = BODIES[siteById(r.from).body];
  const B = BODIES[siteById(r.to).body];
  const Tup = r.up.at[r.up.at.length - 1][0];
  const t1 = auto.t0 + Tup;
  const land = landingAt(r, auto.spot);
  const Tdown = land.at[land.at.length - 1][0];
  // Up as before, only that the planet has turned since.
  const a0 = spin(A, t1) - spin(A, r.orbit.t);
  const r1 = turnedAbout(A, r.orbit.r, a0);
  const v1 = turnedAbout(A, r.orbit.v, a0);
  const q1 = qmul(qAbout(A, a0), r.orbit.q);
  const P = elements(r1, v1, A.mu).period;

  /** The landing's own orbit at the time it begins, and where it was highest before that: there it was let down from a round one. */
  const before = (tD: number) => {
    const s = outOf(B, land.at[0], tD);
    const el = elements(s.r, s.v, B.mu);
    const back = el.period - timeToPeAp(s.r, s.v, B.mu).toAp;
    const top = propagate(s.r, s.v, -back, B.mu);
    return { back, top, n: norm(cross(s.r, s.v)), R: len(top.r) };
  };
  let why = `No way to ${B.name} from that orbit now`;
  for (let late = 0; late < 6; late++) {
    const ts = t1 + lead + late * P;
    const s0 = propagate(r1, v1, ts - t1, A.mu);
    const got = planBurn({
      kind: "intercept",
      body: A.id,
      r: s0.r,
      v: s0.v,
      t: ts,
      target: B.id,
      tMax: Infinity,
    });
    if ("error" in got) {
      why = got.error;
      continue;
    }
    const tB = got.node.t;
    const sB = propagate(r1, v1, tB - t1, A.mu);
    const f = frameAt(sB.r, sB.v);
    const dB = add(
      add(scale(f.P, got.node.pg), scale(f.N, got.node.nm)),
      scale(f.R, got.node.rd),
    );
    const vB = add(sB.v, dB);
    // A small correction on the way, so that it arrives at the height and in the plane its landing begins from.
    const tc = tB + 900;
    const sC = propagate(sB.r, vB, tc - tB, A.mu);
    const arrive = (d: Vec3) => {
      const ps = predict(A.id, sC.r, add(sC.v, d), tc, 2);
      return ps[1]?.body === B.id ? ps : null;
    };
    const first = arrive([0, 0, 0]);
    if (!first) {
      why = `Something is in the way to ${B.name}`;
      continue;
    }
    const D = before(first[1].t0 + 4 * 3600);
    /** How its way in differs from the one wanted: the turning of its orbit, in shares of what it should be. */
    const miss = (ps: Patch[]) => {
      const p = ps[1];
      const h = cross(p.r0, p.v0);
      const E = dot(p.v0, p.v0) / 2 - B.mu / len(p.r0);
      const inb = norm(p.v0);
      const n = norm(sub(D.n, scale(inb, dot(D.n, inb))));
      const H = D.R * Math.sqrt(2 * (E + B.mu / D.R));
      return scale(sub(h, scale(n, H)), 1 / H);
    };
    let d: Vec3 = [0, 0, 0];
    let ps = first;
    let m = miss(ps);
    for (let k = 0; k < 12 && len(m) > 1e-4; k++) {
      const e = 0.02;
      const J = [0, 1, 2].map((i) => {
        const x = arrive(d.map((y, j) => (j === i ? y + e : y)) as Vec3);
        return x && scale(sub(miss(x), m), 1 / e);
      });
      if (J.some((x) => !x)) break;
      const M = [0, 1, 2].map((i) =>
        [0, 1, 2].map((j) => dot(J[i]!, J[j]!) + (i === j ? 1e-7 : 0)),
      );
      const step = solve3(
        M,
        [0, 1, 2].map((i) => -dot(J[i]!, m)),
      );
      if (!step) break;
      let ok = false;
      for (let g = 1; g > 0.05 && !ok; g /= 2) {
        const d2 = add(d, scale(step, g));
        const x = arrive(d2);
        const m2 = x && miss(x);
        if (x && len(m2!) < len(m)) {
          d = d2;
          ps = x;
          m = m2!;
          ok = true;
        }
      }
      if (!ok) break;
    }
    const inn = ps[1];
    const tp = inn.t0 + timeToPeAp(inn.r0, inn.v0, B.mu).toPe;
    const sP = propagate(inn.r0, inn.v0, tp - inn.t0, B.mu);
    if (
      !isFinite(tp) ||
      Math.abs(len(sP.r) - D.R) > 0.1 * D.R ||
      dot(norm(cross(sP.r, sP.v)), D.n) < 0.2
    ) {
      why = `It would not arrive at ${B.name} as it has to`;
      continue;
    }
    // Round until the landing begins where it did: the orbit is left at the time that brings both together.
    const w = Math.sqrt(B.mu / D.R ** 3);
    const soon = auto.short ? 0 : 900;
    let tA = tp + soon;
    for (let k = 0; k < 10; k++) {
      const x = before(tA + D.back);
      const pd = norm(sub(sP.r, scale(x.n, dot(sP.r, x.n))));
      const to = norm(x.top.r);
      const ang =
        (Math.atan2(dot(cross(pd, to), x.n), dot(pd, to)) + 2 * Math.PI) %
        (2 * Math.PI);
      let next = tp + ang / w;
      while (next < tp + soon) next += (2 * Math.PI) / w;
      if (Math.abs(next - tA) < 0.01) break;
      tA = next;
    }
    const x = before(tA + D.back);
    const tD = tA + x.back;
    const tL = tD + Tdown;
    const vc = Math.sqrt(B.mu / x.R);
    const along = norm(x.top.v);
    const circle = { r: x.top.r, v: scale(along, vc) };
    const c0 = propagate(circle.r, circle.v, tp - tA, B.mu);
    const off = sub(sP.r, c0.r); // it can't arrive in quite the plane of its landing
    const cost =
      len(dB) + len(d) + Math.abs(len(sP.v) - vc) + Math.abs(vc - len(x.top.v));
    const fly = (
      s: FlightSave,
      t: number,
      r: Vec3,
      v: Vec3,
      body: number,
    ): FlightSave => ({
      ...s,
      t,
      r,
      v,
      body,
      q: pointed(v),
      w: [0, 0, 0],
      mode: "rails",
      pad: null,
    });
    const still = (patches: Patch[], until: number): Track => ({
      patches,
      stop: null,
      until,
    });
    const play = (
      body: number,
      at: Sample[],
      t0: number,
      until: number,
      patches: Patch[],
    ): Track => ({
      patches,
      stop: null,
      until,
      play: { body, at, t0 },
    });
    const park = patch(A.id, r1, v1, t1, tB);
    const ell = patch(B.id, x.top.r, x.top.v, tA, tD);
    const stages = (
      st: Stretch,
      at: Sample[],
      t0: number,
      end: number,
      body: number,
      p: Patch[],
      what: Phase["what"],
    ): Phase[] =>
      st.states.map(([dt, s], i) => {
        const until = i + 1 < st.states.length ? t0 + st.states[i + 1][0] : end;
        const track = play(body, at, t0, until, p);
        const o = played(track.play!, t0 + dt);
        return {
          t: t0 + dt,
          what,
          track,
          state: { ...s, ...o, t: t0 + dt, mode: "flight" as const, pad: null },
        };
      });
    const phases: Phase[] = [
      ...stages(r.up, r.up.at, auto.t0, t1, A.id, [park], "launch"),
      {
        t: t1,
        what: "orbit",
        state: { ...r.orbit, t: t1, r: r1, v: v1, q: q1 },
        track: still([park], tB),
      },
      {
        t: tB,
        what: "transfer",
        state: fly(r.out, tB, sB.r, vB, A.id),
        track: still(
          [
            { ...patch(A.id, sB.r, vB, tB, tc), end: "none" },
            ps[0],
            { ...inn, t1: tp, end: "none" },
          ],
          tp,
        ),
      },
      {
        t: tp,
        what: "arrived",
        state: fly(r.low, tp, c0.r, c0.v, B.id),
        track: {
          ...still(
            [patch(B.id, c0.r, c0.v, tp, tA)],
            auto.short ? Infinity : tA,
          ),
          slip: {
            d: off,
            t0: tp,
            T: Math.min(
              Math.max(600, len(off) / 40),
              auto.short ? Infinity : tA - tp,
            ),
          },
        },
      },
    ];
    if (auto.short) {
      const s = phases[phases.length - 1];
      s.state = { ...s.state, prop: s.state.prop.map((p) => p * 0.05) };
      return { phases, cost, arrive: tp };
    }
    const last = r.down.states[0][1];
    phases.push(
      {
        t: tA,
        what: "landing",
        state: fly(last, tA, x.top.r, x.top.v, B.id),
        track: still([ell], tD),
      },
      ...stages(r.down, land.at, tD, tL, B.id, [ell], "landing"),
      {
        t: tL,
        what: "down",
        state: {
          ...land.end,
          t: tL,
          ...outOf(
            B,
            [0, ...land.end.pf!, 0, 0, 0, ...land.end.qpf!] as Sample,
            tL,
          ),
        },
        track: still([], Infinity),
      },
    );
    return { phases, cost, arrive: tL };
  }
  return why;
}

// ---- Hops -------------------------------------------------------------------------------------------------------

/** m/s a hop has to have left over. */
export const LEAST = 40;
/** The ship with the engines that state leaves it. */
const inState = (c: Compiled, s: FlightSave) => {
  const limit = new Map(s.engLimit);
  const mode = new Map(s.engMode);
  const spent = (i: number) =>
    s.engStarts?.some(
      ([p, n, lit]) =>
        p === i &&
        !lit &&
        n >= (c.engines.find((e) => e.part === i)?.starts ?? Infinity),
    ) ?? false;
  return asItIs(c, {
    off: (i) => s.engOff.includes(i) || spent(i),
    limit: (i) => limit.get(i),
    mode: (i) => mode.get(i),
    gone: (i) => s.lost.includes(i) || !!s.broken?.includes(i),
    flat: !!s.power?.dead,
  });
};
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
  let m = phases(c, s.stageIdx, prop, s.stores ?? {}, undefined, s.rcsProp)[0]
    .m0;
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
  const c = own ? inState(whole, own) : whole;
  const site = siteById(r.to);
  const B = BODIES[site.body];
  const R = B.radius;
  if (site.id !== r.to) return "That base is no longer there";
  if (!own?.pf || !own.qpf || own.mode !== "landed" || own.body !== B.id)
    return "It has to stand on the ground there";
  if (dot(qRotate(own.qpf, [0, 1, 0]), norm(own.pf)) < 0.85)
    return "It has to stand upright";
  const now = phases(
    c,
    own.stageIdx,
    own.prop,
    own.stores ?? {},
    undefined,
    own.rcsProp,
  )[0];
  if (!now || !(now.F > 0)) {
    return !(
      phases(
        whole,
        own.stageIdx,
        own.prop,
        own.stores ?? {},
        undefined,
        own.rcsProp,
      )[0]?.F > 0
    )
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
