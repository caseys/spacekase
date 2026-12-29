import { BODIES } from "./bodies";
import { Flight } from "./flight";
import { propagate, timeToRadius } from "./kepler";
import { AHEAD, predict, type Patch } from "./predict";
import type { FlightSave } from "./protocol";
import {
  cross,
  dot,
  len,
  qAxisAngle,
  qmul,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";
import { able, type Compiled, type Craft } from "../vessel/craft";
import { savedAs } from "../vessel/feed";
import { followed, snapApart } from "../vessel/weld";

/**
 * What the air does to a path: a copy of the ship is flown through it (idleWorker.ts), so drag, heat and what burns or
 * tears off are the flight's own. It goes in the way it will face by then, and its steering does what it is set to.
 */
export interface PassOrder {
  /** Where it comes to the air, or is in it already. */
  at: { body: number; r: Vec3; v: Vec3; t: number };
  /** m/s of burns planned before that: what they use, and the stages they empty, are gone by then. */
  dv: number;
  /** The way the last of them points (null: none). */
  burnt: Vec3 | null;
  /** Its design, for when it breaks in two: the half that is still flown is followed. */
  craft: Craft;
  /** It is in the air now: it goes on from just as it is. */
  now: boolean;
  /** The pass this goes on with (its rest's `id`). */
  on?: number;
}
export interface Sample {
  t: number;
  r: Vec3;
  v: Vec3;
}
export interface Pass {
  body: number;
  pts: Sample[];
  /** The path it comes out with; none if it stays down. */
  after: Patch[];
  /** It ends on the ground: when. */
  down: number | null;
  /** It is lost in the air: why. */
  lost: "Burns up" | "Breaks up" | null;
  /** Where the first part of it goes, while the rest flies on. */
  torn: Sample | null;
  /** It isn't over: this look had no more time. The ship as it is at the end of pts, to be flown on from there (`now`). */
  rest: { id: number; save: FlightSave; c: Compiled; craft: Craft } | null;
}

/** Where a path first comes down to the air (null: it doesn't), from time t on. */
export function meetsAir(
  ps: Patch[],
  t: number,
): { i: number; at: PassOrder["at"]; now: boolean } | null {
  for (const [i, p] of ps.entries()) {
    const B = BODIES[p.body];
    if (!B.atmosphere) continue;
    const edge = B.radius + Math.min(B.railsFloor, B.atmosphere.top);
    if (p.el.periapsis >= edge) continue;
    const now = len(p.r0) < edge && i === 0;
    const dt = now ? 0 : timeToRadius(p.r0, p.v0, B.mu, edge - 1);
    if (dt === null || p.t0 + dt > p.t1 || p.t0 + dt < t - 1) continue;
    const s = now ? { r: p.r0, v: p.v0 } : propagate(p.r0, p.v0, dt, B.mu);
    return { i, at: { body: p.body, ...s, t: p.t0 + dt }, now };
  }
  return null;
}

const NOSE: Vec3 = [0, 1, 0];
/**
 * Its attitude there: as its steering has it, where that goes by the path; else as it is now, for it keeps facing the same way in
 * space all the way round. After a burn planned it faces the way it burned.
 */
function turned(f: Flight, s: FlightSave, { at, burnt }: PassOrder): Quat {
  const to = f.attitude.wayAt(at.r, at.v) ?? burnt;
  if (!to) return s.q;
  const nose = qRotate(s.q, NOSE);
  const axis = cross(nose, to);
  const sin = len(axis);
  if (sin < 1e-6 && dot(nose, to) > 0) return s.q;
  const side = sin < 1e-6 ? qRotate(s.q, [1, 0, 0]) : scale(axis, 1 / sin);
  return qmul(qAxisAngle(side, Math.atan2(sin, dot(nose, to))), s.q);
}

/** Burns dv m/s far from the air, staging as a pilot does, and gives the ship as that leaves it. */
function burned(f: Flight, s: FlightSave, dv: number): FlightSave {
  f.restore({ ...s, mode: "flight", throttle: 1, sas: "radialout" }, "");
  let left = dv;
  let idle = 0;
  for (let i = 0; i < 6000 && left > 0; i++) {
    const was = f.thrustDv;
    f.warp = 4;
    f.tick(0.05);
    if (f.mode === "destroyed") return s;
    const got = len(sub(f.thrustDv, was));
    left -= got;
    idle = got > 1e-4 ? 0 : idle + 1;
    if (idle < 15) continue;
    idle = 0;
    // Dry: on to the next stage that has any push left.
    const { def, stageIdx } = f;
    if (
      stageIdx >= def.nStages ||
      !able(def, savedAs(def, f.save())).some((p) => p.dv > 1)
    )
      break;
    f.fireStage();
  }
  return f.save();
}

const PATIENCE = 1500; // ms of work at one look: a newer path waits no longer than that
/** s. Longer than the steps the ship itself is flown in: over eight passes measured it costs a third, and comes out within 1.5%. */
const STRIDE = 0.05;

/**
 * The ships of passes that aren't over, just as they are: a save leaves out how long each part has been too hot or strained, and
 * a ship breaking up would come out otherwise. The line ahead and the one after a burn take turns; more than a few are old ones.
 */
const halted = new Map<number, Flight>();
const KEPT = 4;

/** Puts the ship where the pass begins. */
function begin(f: Flight, s: FlightSave, o: PassOrder) {
  const B = BODIES[o.at.body];
  const { r, v, t } = o.at;
  const from: FlightSave = {
    ...(o.dv > 0 ? burned(f, s, o.dv) : s),
    ...(o.now ? { t: s.t, r: s.r, v: s.v } : { body: B.id, r, v, t }),
    q: s.q,
    w: o.now ? s.w : [0, 0, 0],
    mode: "flight",
    throttle: 0,
    sas: s.sas,
  };
  f.restore(from, "");
  // (only the ship itself knows what can turn it)
  if (!o.now) f.restore({ ...from, q: turned(f, s, o) }, "");
}

export function flyPass(f: Flight, s: FlightSave, o: PassOrder): Pass {
  let { craft } = o;
  const B = BODIES[o.at.body];
  const same = o.on === undefined ? undefined : halted.get(o.on);
  if (o.on !== undefined) halted.delete(o.on);
  if (same) f = same;
  else {
    f.stride = STRIDE;
    begin(f, s, o); // (from its save, if the worker that had it is gone)
  }
  const here = (): Sample => ({ t: f.t, r: [...f.r], v: [...f.v] });
  const out: Pass = {
    body: B.id,
    pts: [here()],
    after: [],
    down: null,
    lost: null,
    torn: null,
    rest: null,
  };
  const since = performance.now();
  f.snapshot(); // (what was said while it burned is not about the pass)
  for (let told = false; ; told = false) {
    const last = here();
    f.warp = 4;
    f.tick(0.05);
    if (f.t === last.t && f.mode === "flight") break;
    const gone = f.mode === "destroyed";
    if (gone || f.t - out.pts[out.pts.length - 1].t >= 1) {
      out.pts.push(gone ? last : here());
      told = true;
      let parts: number | null = null;
      for (const e of f.snapshot().events) {
        if (e.type === "tornOff" || e.type === "split") out.torn ??= last;
        if (e.type === "split") parts = e.part;
        if (e.type !== "destroyed") continue;
        if (e.reason === "burnup") out.lost = "Burns up";
        else if (e.reason === "aero") out.lost = "Breaks up";
      }
      // (the sim only says that it parts: whoever runs it makes two of it, as app/solid.ts does)
      const two =
        gone || parts === null
          ? null
          : snapApart({ name: "", craft, c: f.def, s: f.save() }, parts);
      if (two) {
        const { kept } = followed(two);
        craft = kept.craft;
        f = new Flight(kept.c);
        f.modules.watched = false;
        f.stride = STRIDE;
        f.restore(kept.s, "");
      }
    }
    if (gone || f.mode === "landed") {
      if (!out.lost) out.down = last.t;
      break;
    }
    if (f.mode === "rails" && dot(f.r, f.v) > 0) {
      const end = here();
      out.pts.push(end);
      out.after = predict(f.body.id, end.r, end.v, end.t, undefined, AHEAD);
      break;
    }
    // (only once all that has happened to it has been heard: its save leaves that out)
    if (told && performance.now() - since > PATIENCE) {
      const id = Math.random();
      halted.set(id, f);
      for (const old of halted.keys())
        if (halted.size > KEPT) halted.delete(old);
      out.rest = { id, save: f.save(), c: f.def, craft };
      break;
    }
  }
  // (parts that come off as it hits the ground are no news)
  if (out.torn && out.down !== null && out.down - out.torn.t < 2)
    out.torn = null;
  return out;
}
