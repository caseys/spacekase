// @ts-nocheck: a tool to measure with, not part of the game
/** A whole delivery: pad, orbit, Selene, and down beside the pad of a site there. */
import { HOME, setSites, placed, fromPad } from "/src/terrain/sites";
import { findRoom } from "/src/world/sites";
import { EXAMPLES } from "/src/vessel/stock";
import { BODIES, surfaceVelocity } from "/src/sim/bodies";
import { Flight } from "/src/sim/flight";
import { propagate, timeToPeAp } from "/src/sim/kepler";
import {
  add,
  dot,
  len,
  norm,
  scale,
  sub,
  cross,
  type Vec3,
} from "/src/sim/vec";
import { atBody, atWorld } from "/src/sim/axis";
import { ascend, left, el, set, autoStage, lastIgn, total, CLIMB } from "./ap";
import { toSelene, burn, coast, agl, tickN, msg } from "./mis";
export interface Leg {
  up: number;
  go: number;
  land: number;
  spare: number;
  t: number;
  touch: number;
  tilt: number;
  drift: number;
  lat: number;
  lon: number;
  bat: number;
  ok: boolean;
  why: string;
  mode: string;
}
const thrust = (f: Flight) =>
  f.def.engines.reduce(
    (m, e) =>
      m +
      (e.stage >= 0 &&
      e.stage < f.stageIdx &&
      f.prop[e.pool] > 0 &&
      (f as any).attached(e.seg)
        ? e.thrustVac * (e.limit ?? 1)
        : 0),
    0,
  );
/** Down from a low orbit to a spot (planet-fixed direction): brake flat over the way there, then steer the last bit. wait: s until the burn that lowers the orbit. */
export function down(f: Flight, spot: Vec3, wait: number, stray: Stray = NONE) {
  const B = f.body;
  const s0 = propagate(f.r, f.v, wait, B.mu);
  const r = len(s0.r);
  const rp =
    B.radius +
    Math.min(Math.max(9_000, 1.6 * B.terrain.maxHeight), 0.6 * (r - B.radius));
  const at = () => atWorld(B, f.t, spot);
  burn(
    f,
    f.t + wait,
    scale(norm(s0.v), Math.sqrt(2 * B.mu * (1 / r - 1 / (r + rp))) - len(s0.v)),
  );
  const { toPe } = timeToPeAp(f.r, f.v, B.mu);
  const last = lastIgn(f);
  autoStage(f, last);
  // Half of what it takes to stop.
  const stop = (0.56 * Math.sqrt(B.mu / rp) * f.mass) / Math.max(1, thrust(f));
  const from = f.t + toPe - Math.min(140, stop) + stray.late;
  // (air brings it down sooner than its orbit says)
  while (f.t < from - 0.1 && (!B.atmosphere || agl(f) > 18_000))
    coast(f, B.atmosphere ? Math.min(from, f.t + 5) : from, {
      sas: B.atmosphere ? "retrograde" : "stability",
    });
  if (!f.gear) f.wheels.toggleGear();
  let phase = 0;
  let touch = 0;
  let way = NaN;
  let low = Infinity;
  for (let i = 0; i < 60 * 3600 && f.mode !== "destroyed"; i++) {
    autoStage(f, last);
    const up = norm(f.r);
    const vs = sub(f.v, surfaceVelocity(B, f.r));
    const vr = dot(vs, up);
    const side = sub(vs, scale(up, vr));
    const s = len(side);
    const hh = agl(f);
    const a = Math.max(0.1, thrust(f) / f.mass);
    const gg = B.mu / dot(f.r, f.r);
    if (left(f) < 0.5)
      throw new Error(`dry at ${hh.toFixed(0)} m, ${len(vs).toFixed(0)} m/s`);
    const T = at();
    const off = scale(sub(T, scale(up, dot(T, up))), len(f.r));
    const d = len(off);
    if (phase === 0) {
      const g = gg - (s * s) / len(f.r);
      const need = g + ((-hh / 250) * 0.6 - vr) * 0.1;
      const sp = Math.max(0, Math.min(0.9, need / a));
      set(f, {
        sas: "maneuver",
        targetDir: norm(
          add(scale(up, sp), scale(side, -Math.sqrt(1 - sp * sp) / s)),
        ),
        throttle: 1,
      });
      if (s < 12) {
        phase = 1;
        const fw = norm(cross(norm(cross(f.r, f.v)), up));
        way = dot(off, fw);
        if (stray.look) return { touch, way, d };
      }
    } else {
      const room = Math.max(0, hh - 12);
      const far = d > 60 ? Math.min(1, 60 / d) : 1;
      const rate = -Math.max(
        1.3,
        Math.min(45, 0.7 * Math.sqrt(2 * (a - gg) * room * 0.6)) *
          (hh < 400 ? far : 1),
      );
      const want =
        hh > 60
          ? scale(off, Math.min(0.05, 5 / Math.max(1, d)))
          : ([0, 0, 0] as Vec3);
      const lat = scale(sub(want, side), 0.5);
      const ll = len(lat);
      const up1 = Math.max(0.15 * gg, gg + (rate - vr) * 0.8);
      const cap = Math.max(0.1, up1 * (hh < 6 ? 0.15 : 0.5));
      const acc = add(scale(up, up1), ll > cap ? scale(lat, cap / ll) : lat);
      set(f, {
        sas: "maneuver",
        targetDir: norm(acc),
        throttle: Math.min(1, len(acc) / a),
      });
    }
    const v0 = len(vs);
    f.tick(1 / 60);
    if ((f.mode as string) === "landed" || f.snapshot().ground) {
      touch = v0;
      low = d;
      break;
    }
  }
  set(f, {});
  tickN(f, 900);
  return { touch, way, d: low };
}
export interface Stray {
  late: number;
  look?: boolean;
}
const NONE: Stray = { late: 0 };
/** The wait that brings the braking out over the spot: tried on copies of the flight. */
export function waitFor(f: Flight, spot: Vec3): number {
  const B = f.body;
  const keep = f.save();
  const P = el(f).period;
  const turn = (2 * Math.PI) / P - (2 * Math.PI) / B.rotationPeriod;
  const n = norm(cross(f.r, f.v));
  const try1 = (w: number) => {
    const g = new Flight(f.def);
    g.restore(structuredClone(keep), "");
    return down(g, spot, w, { late: 0, look: true }).way;
  };
  const T = atWorld(B, f.t, spot);
  const fw = cross(n, norm(f.r));
  const ang = Math.atan2(dot(T, fw), dot(T, norm(f.r))); // now, ahead along the orbit
  let w = (ang / turn - P * 0.55) % P;
  while (w < 150) w += P;
  for (let k = 0; k < 5; k++) {
    const miss = try1(w);
    if (!Number.isFinite(miss) || Math.abs(miss) < 15) break;
    w += miss / (B.radius * turn);
    while (w < 130) w += P;
  }
  return w;
}
export function trip(
  name: string,
  asc: any,
  t0: number,
  log = false,
  late = 0,
): Leg {
  const c = EXAMPLES.find((x) => x.name === name)!;
  const out: any = { t: t0, ok: false, why: "" };
  const L = console.log;
  if (!log) console.log = () => {};
  try {
    const R = Flight.prototype.reset as any;
    const old = R;
    (Flight.prototype as any).reset = function (s: any, _t: any) {
      return old.call(this, s, t0);
    };
    let r: any;
    try {
      r = ascend(c, asc);
    } finally {
      (Flight.prototype as any).reset = old;
    }
    if (!r.ok) throw new Error("ascent: " + r.why);
    const f = r.f as Flight;
    f.warp = 1;
    const all = total(f.def);
    const a = left(f);
    out.up = all - a;
    toSelene(f);
    const b = left(f);
    out.go = a - b;
    const g = down(f, SPOT(), waitFor(f, SPOT()), { late });
    out.off = g.d;
    out.land = b - left(f);
    out.spare = left(f);
    out.touch = g.touch;
    out.days = (f.t - t0) / 86400;
    const at = norm(atBody(f.body, f.t, f.r));
    out.lat = Math.asin(at[1]) * 57.3;
    out.lon = Math.atan2(-at[2], at[0]) * 57.3;
    const s = f.snapshot() as any;
    out.bat = s.power?.charge ?? s.power;
    out.mode = f.mode;
    out.why = msg(f);
    out.ok = f.mode === "landed";
    out.tilt =
      Math.acos(
        Math.min(
          1,
          dot(
            norm(f.r),
            (() => {
              const q = f.q;
              return [
                2 * (q[0] * q[1] - q[3] * q[2]),
                1 - 2 * (q[0] ** 2 + q[2] ** 2),
                2 * (q[1] * q[2] + q[3] * q[0]),
              ] as Vec3;
            })(),
          ),
        ),
      ) * 57.3;
  } catch (e) {
    out.why = (e as Error).message;
  } finally {
    console.log = L;
  }
  return out;
}
let spot: Vec3 = [1, 0, 0];
export const SPOT = () => spot;
/** A site on Selene, and the landing ground beside its pad. */
export function settle(body: number, lat: number, lon: number) {
  const a = lat / 57.3;
  const o = lon / 57.3;
  const g: any = findRoom(body, [
    Math.cos(a) * Math.cos(o),
    Math.sin(a),
    -Math.cos(a) * Math.sin(o),
  ]);
  if (typeof g === "string") throw new Error(g);
  const site = { id: "col", name: "Colony", body, ...g };
  setSites([HOME, site]);
  const s = placed(site);
  const R = BODIES[body].radius;
  spot = norm(fromPad(s, [1, 0, 95 / R]));
  return site;
}
export const ASC: Record<string, any> = {
  Mule: CLIMB,
  "Pathfinder L": CLIMB,
  Drover: CLIMB,
  Magpie: CLIMB,
};
