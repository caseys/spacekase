// @ts-nocheck: a tool to measure with, not part of the game
/** Flies a stock ship from the pad to orbit, through the real simulation. Its best turn is kept in node_modules/.fly. */
import { Flight } from "/src/sim/flight";
import { density, lowHeight, surfaceVelocity, TELLUS } from "/src/sim/bodies";
import { levelBy } from "/src/sim/climb";
import { poleOf } from "/src/sim/pole";
import { elements, timeToPeAp } from "/src/sim/kepler";
import { compile, phases, type Compiled, type Craft } from "/src/vessel/craft";
import {
  add,
  cross,
  dot,
  len,
  norm,
  scale,
  sub,
  type Vec3,
} from "/src/sim/vec";
export const inp = {
  pitch: 0,
  yaw: 0,
  roll: 0,
  throttle: 0,
  sas: "stability" as any,
  targetDir: null as Vec3 | null,
  hold: null as number | null,
};
export const G0 = 9.80665;
export const total = (c: Compiled, k = 0, prop = c.pools.map((s) => s.cap)) =>
  phases(c, k, prop).reduce((a, p) => a + p.dv, 0);
export const left = (f: Flight) => total(f.def, f.stageIdx, f.prop);
export const el = (f: Flight) => elements(f.r, f.v, f.body.mu);
export const alt = (x: number, f: Flight) =>
  ((x - f.body.radius) / 1000).toFixed(0);
export const say = (f: Flight, m: string) =>
  console.log(
    `   T+${f.t.toFixed(0)}s ${f.body.name} h=${(f.altitude / 1000).toFixed(1)}km v=${len(f.v).toFixed(0)} Pe/Ap=${alt(el(f).periapsis, f)}/${alt(el(f).apoapsis, f)} left=${left(f).toFixed(0)} m=${(f.mass / 1000).toFixed(1)}t k=${f.stageIdx} : ${m}`,
  );
export const set = (f: Flight, o: Partial<typeof inp>) =>
  f.setInput({ ...inp, ...o } as any);
const lit = (f: Flight) =>
  f.def.engines.filter(
    (e) =>
      e.stage >= 0 &&
      e.stage < f.stageIdx &&
      (f.def.segments[e.seg].detach < 0 ||
        f.def.segments[e.seg].detach >= f.stageIdx),
  );
const isFair = (f: Flight, k: number) =>
  f.def.fairings.some((x) => f.def.segments[x.seg].detach === k) &&
  !f.def.engines.some((e) => e.stage === k);
/** Fire what is due: a burnt-out stage, or a fairing above the air. */
export function autoStage(f: Flight, last: number) {
  const k = f.stageIdx;
  const act = lit(f);
  const dropping = act.filter((e) => f.def.segments[e.seg].detach === k);
  // After the last ignition only boosters beside a burning core are still let go (Sparrow's side tanks).
  if (k >= last && (!dropping.length || dropping.length === act.length)) return;
  if (isFair(f, k)) {
    if (f.altitude > 80_000) f.stageDirect();
    return;
  }
  if (
    act.length === 0 ||
    (dropping.length ? dropping : act).every((e) => f.prop[e.pool] <= 0)
  )
    f.stageDirect();
}
export const lastIgn = (f: Flight) =>
  f.def.engines.reduce((m, e) => Math.max(m, e.stage), -1) + 1;
/** kick: m/s speed the turn starts; shape: how it leans with height. Returns stats, or why it failed. */
export interface Asc {
  v0: number;
  H: number;
  p: number;
  target: number;
  log?: boolean;
  gmax?: number;
  coast?: boolean;
}
/** As the climb is meant to be flown: half over by 20 km, level by `levelBy`, cut for a low orbit. */
export const CLIMB: Asc = {
  v0: 50,
  H: levelBy(TELLUS),
  p: 0.5,
  target: lowHeight(TELLUS) + 2_000,
  coast: true,
};
export function ascend(
  c: Craft,
  a: Asc,
  opt: { vertical?: boolean; with?: (f: Flight) => void } = {},
) {
  const f = new Flight(compile(c));
  f.reset("pad", 0);
  opt.with?.(f);
  const tz = f.t;
  f.stageNext();
  while (f.mode === "landed" && f.t < tz + 20) f.tick(1 / 60);
  if (f.mode === "landed")
    return { f, ok: false, why: "never lifted: " + (f as any).message };
  const last = lastIgn(f);
  let maxQ = 0;
  let maxStress = 0;
  let maxT = 0;
  let maxG = 0;
  let vmax = 0;
  let cut = false;
  let going = false;
  const tgt = f.body.radius + a.target;
  for (let i = 0; i < 60 * 900; i++) {
    f.warp = 4; // a separation puts it back to 1
    const up = norm(f.r);
    const vs = sub(f.v, surfaceVelocity(f.body, f.r));
    const s = len(vs);
    const h = f.altitude;
    const e3 = norm(cross(poleOf(f.body), up));
    const F = f.thrustNow();
    const acc = F / f.mass;
    autoStage(f, last);
    let dir: Vec3 = up;
    let thr = 1;
    if (a.coast && !opt.vertical) {
      // As a player does it: lean over to the height wanted, coast up, then burn level at the top.
      const E = el(f);
      const vt = dot(f.v, e3);
      const vr = dot(f.v, up);
      if (!cut) {
        const pitch =
          s < a.v0 ? 0 : (Math.PI / 2) * Math.min(1, h / a.H) ** a.p;
        dir = add(scale(up, Math.cos(pitch)), scale(e3, Math.sin(pitch)));
        const q = 0.5 * density(f.body, h) * s * s;
        if (s > 50 && q > 2000) {
          const vn = scale(vs, 1 / s);
          const lim = Math.min(0.35, (2000 / q) * 1.2 + 0.03);
          const ang = Math.acos(Math.min(1, dot(vn, dir)));
          if (ang > lim) {
            dir = norm(
              add(
                scale(vn, Math.sin(ang - lim) / Math.sin(ang)),
                scale(dir, Math.sin(lim) / Math.sin(ang)),
              ),
            );
          }
        }
        if (E.apoapsis >= tgt) cut = true;
      }
      if (cut) {
        const vc = Math.sqrt(f.body.mu / len(f.r));
        const F0 = lit(f).reduce(
          (m, e) => m + (f.prop[e.pool] > 0 ? e.thrustVac * (e.limit ?? 1) : 0),
          0,
        );
        const am = Math.max(1, F0 / f.mass);
        const toAp = vr > 0 ? timeToPeAp(f.r, f.v, f.body.mu).toAp : 0;
        const burn = (vc - vt) / am;
        thr = going || toAp < burn * 0.55 ? 1 : 0;
        if (thr) going = true;
        const g = f.body.mu / dot(f.r, f.r) - (vt * vt) / len(f.r);
        const sp = Math.max(
          -0.4,
          Math.min(0.6, going && vr < 30 ? (g - vr * 0.1) / am : 0),
        );
        dir = add(scale(up, sp), scale(e3, Math.sqrt(1 - sp * sp)));
        if (vc - vt < am) thr *= Math.max(0.05, (vc - vt) / am);
        if (E.periapsis > f.body.radius + f.body.atmosphere.top + 2000) {
          set(f, { throttle: 0 });
          f.tick(1 / 60);
          return { f, ok: true, why: "", maxQ, maxStress, maxT, maxG };
        }
      }
    } else if (!opt.vertical) {
      const rl = len(f.r);
      const vr = dot(f.v, up);
      const vt = dot(f.v, e3);
      const vc = Math.sqrt(f.body.mu / tgt);
      if (h < 0.7 * levelBy(TELLUS)) {
        const pitch =
          s < a.v0 ? 0 : (Math.PI / 2) * Math.min(1, h / a.H) ** a.p; // from vertical
        dir = add(scale(up, Math.cos(pitch)), scale(e3, Math.sin(pitch)));
        const q = 0.5 * density(f.body, h) * s * s;
        if (s > 50 && q > 2000) {
          // keep close to the airflow
          const vn = scale(vs, 1 / s);
          const lim = Math.min(0.35, (2000 / q) * 1.2 + 0.03);
          const ang = Math.acos(Math.min(1, dot(vn, dir)));
          if (ang > lim) {
            dir = norm(
              add(
                scale(vn, Math.sin(ang - lim) / Math.sin(ang)),
                scale(dir, Math.sin(lim) / Math.sin(ang)),
              ),
            );
          }
        }
      } else {
        // Closed loop: reach the height wanted, level, when the speed is there.
        const need = Math.max(1, vc - vt);
        const ac = Math.max(acc, 2);
        const ve = 3100;
        const T = Math.max(4, (ve / ac) * (1 - Math.exp(-need / ve)));
        const ar = (6 * (tgt - rl - vr * T)) / (T * T) + (2 * vr) / T; // position and speed both met
        const g = f.body.mu / (rl * rl) - (vt * vt) / rl;
        const sp = Math.max(
          -0.5,
          Math.min(0.95, ((T > 6 ? ar : -vr / 4) + g) / ac),
        );
        dir = add(scale(up, sp), scale(e3, Math.sqrt(1 - sp * sp)));
        if (need < ac * 1.5) thr = Math.max(0.15, need / (ac * 1.5));
        if (vt > vc + 60) {
          set(f, { throttle: 0 });
          return {
            f,
            ok: false,
            why: "too fast, too low",
            maxQ,
            maxStress,
            maxT,
            maxG,
          };
        }
        const E = el(f);
        if (
          E.periapsis > f.body.radius + f.body.atmosphere.top + 500 &&
          vt > 0 &&
          E.apoapsis > tgt - 8000
        ) {
          set(f, { throttle: 0 });
          f.tick(1 / 60);
          return { f, ok: true, why: "", maxQ, maxStress, maxT, maxG };
        }
      }
    }
    if (f.stageIdx >= last && left(f) < 1) {
      return {
        f,
        ok: false,
        why: `out of propellant`,
        maxQ,
        maxStress,
        maxT,
        maxG,
      };
    }
    const g = a.gmax ?? 1e9;
    set(f, {
      sas: "maneuver",
      targetDir: norm(dir),
      throttle: thr * (acc > g * G0 ? (g * G0) / acc : 1),
    });
    f.tick(1 / 60);
    const sn = f.snapshot();
    maxStress = Math.max(maxStress, sn.stress);
    maxQ = Math.max(maxQ, 0.5 * sn.density * s * s);
    maxT = Math.max(maxT, sn.heat.top / sn.heat.topLimit);
    maxG = Math.max(maxG, acc / G0);
    vmax = Math.max(vmax, s);
    if (a.log && i % 120 === 0) {
      console.log(
        f.t.toFixed(0),
        (h / 1000).toFixed(1),
        s.toFixed(0),
        "k",
        f.stageIdx,
        "acc",
        acc.toFixed(1),
        "dv",
        left(f).toFixed(0),
        "stress",
        sn.stress.toFixed(2),
      );
    }
    if (f.mode === "destroyed")
      return {
        f,
        ok: false,
        why: (f as any).message,
        maxQ,
        maxStress,
        maxT,
        maxG,
      };
    if (f.altitude < 0 || (i > 600 && h < 1000))
      return { f, ok: false, why: "fell back", maxQ, maxStress, maxT, maxG };
  }
  return { f, ok: false, why: "timeout" };
}
/** The best way up found, over a few turns. */
import fs from "node:fs";
import crypto from "node:crypto";
const CACHE = "node_modules/.fly/";
export function bestAscent(c: Craft, target = CLIMB.target) {
  fs.mkdirSync(CACHE, { recursive: true });
  const key =
    CACHE +
    crypto
      .createHash("md5")
      .update(JSON.stringify([target, compile(c)]))
      .digest("hex");
  if (fs.existsSync(key)) {
    const a = JSON.parse(fs.readFileSync(key, "utf8"));
    if (!a) return { a: null, r: null, l: NaN, why: "known: none" };
    const r = ascend(c, a);
    return { a, r, l: left(r.f) };
  }
  const b = search(c, target);
  fs.writeFileSync(key, JSON.stringify(b.a));
  return b;
}
function search(c: Craft, target: number): any {
  let best: { a: Asc; r: ReturnType<typeof ascend>; l: number } | null = null;
  let why = "";
  for (const coast of [true, false]) {
    for (const H of coast
      ? [60_000, 80_000, 100_000, 130_000]
      : [60_000, 80_000, 110_000, 140_000]) {
      for (const p of [0.5, 0.65]) {
        const a = { v0: 50, H, p, target, coast };
        const r = ascend(c, a);
        if (!r.ok) {
          why = r.why + ` (H${H} p${p}, Pe ${alt(el(r.f).periapsis, r.f)})`;
          continue;
        }
        const l = left(r.f);
        if (!best || l > best.l) best = { a, r, l };
      }
    }
  }
  return best ?? { a: null, r: null, l: NaN, why };
}
