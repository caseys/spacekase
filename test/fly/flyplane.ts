// @ts-nocheck: a tool to measure with, not part of the game
/** Flies a KSP plane through the real sim: roll out, take off, climb, hold level, come round and land. node test/fly/run.mjs flyplane   (KSP_SHIPS=the Ships folder of a KSP installation, ONLY=name, DIR=SPH, V=1 for a line a second) */
import fs from "node:fs";
import { Flight } from "/src/sim/flight";
import { surfaceVelocity } from "/src/sim/bodies";
import { atBody } from "/src/sim/axis";
import { fromCraftFile } from "/src/ksp/craftFile";
import { compile } from "/src/vessel/craft";
import { planeFacts } from "/src/vessel/plane";
import { cross, dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { set } from "./ap";
import { agl } from "./mis";
const DS = +process.env.DS || 1;
const SR = +process.env.SR || -1;
const PS = +process.env.PS || -1;
const RS = +process.env.RS || -1;
const YS = +process.env.YS || 1; // stick back is a negative pitch
/** The Ships folder of a Kerbal Space Program installation: the one that holds SPH and VAB. */
const ROOT = process.env.KSP_SHIPS;
/** file: a .craft file's path, or a ship of ours. */
export function fly(
  file: any,
  log = false,
  /** s to hold level and then stop; 0: go round and land */ only = 0,
  /** the runway it starts on */ spot?: string,
) {
  const o =
    typeof file === "string"
      ? fromCraftFile(fs.readFileSync(file, "utf8"))
      : { craft: file };
  const c = compile(o.craft);
  const pf = planeFacts(c);
  const f = new Flight(c);
  if (spot) f.reset("pad", 0, undefined, spot);
  const say = (m) => log && console.log(m);
  const st = () => {
    const up = norm(f.r);
    const vs = sub(f.v, surfaceVelocity(f.body, f.r));
    const nose = qRotate(f.q, [0, 1, 0]);
    const x = qRotate(f.q, [1, 0, 0]);
    const h = sub(vs, scale(up, dot(vs, up)));
    return {
      up,
      vs,
      v: len(vs),
      climb: dot(vs, up),
      pitch: Math.asin(dot(nose, up)),
      roll: Math.asin(Math.max(-1, Math.min(1, dot(x, up)))),
      nose,
      h,
      h0: agl(f),
      grounded: f.snapshot().ground,
    };
  };
  const Rf = (v) => atBody(f.body, f.t, v);
  const s0 = st();
  const start = Rf(f.r);
  const res: any = {
    name: o.craft.name,
    stall: pf?.stall,
    warn: pf?.warn,
    mass: f.mass,
  };
  const stall = pf?.stall ?? 60;
  const vr = Math.max(40, stall * 1.25);
  const fwd0 = Rf(norm(sub(s0.nose, scale(s0.up, dot(s0.nose, s0.up)))));
  f.stageNext(); // engines on
  set(f, { throttle: 1, sas: "stability" });
  let dist = 0;
  let phase = "roll";
  const t0 = f.t;
  let hold = 0;
  let minAlt = 1e9;
  let maxAlt = 0;
  let maxRoll = 0;
  let maxPitch = 0;
  let lastLog = -9;
  let landedT = 0;
  for (let i = 0; i < 60 * 800 && f.mode !== "destroyed"; i++) {
    const s = st();
    const t = f.t - t0;
    const fwd = Rf(norm(sub(s.nose, scale(s.up, dot(s.nose, s.up)))));
    const upR = Rf(s.up);
    // heading error to the runway line: signed about up
    const err = Math.atan2(dot(cross(fwd0, fwd), upR), dot(fwd0, fwd));
    const auth = Math.max(0.3, Math.min(1.5, (vr / Math.max(20, s.v)) ** 1.5)); // the faster, the less stick
    let pitch = 0;
    let roll = 0;
    let yaw = 0;
    let thr = 1;
    let brake = false;
    const level = () => {
      roll = Math.max(
        -1,
        Math.min(1, RS * (-s.roll * 0.5 - DS * 0.6 * f.w[1])),
      );
    };
    if (phase === "roll" && t > 40 && s.v < 20) {
      res.fail = "too slow on the runway: " + s.v.toFixed(0);
      break;
    }
    if (phase === "roll") {
      yaw = Math.max(-1, Math.min(1, -err * 3)) * YS;
      if (s.v > vr) {
        phase = "rotate";
        res.vr = s.v;
        res.rollDist = +dist.toFixed(0);
      }
    }
    if (phase === "rotate") {
      pitch = PS * Math.max(-1, Math.min(1, (0.2 - s.pitch) * 3 * auth));
      level();
      if (!s.grounded && s.h0 > 3) {
        phase = "climb";
        res.liftoff = t;
      }
      if (t > 90) {
        res.fail = "never lifted";
        break;
      }
    }
    if (phase === "climb") {
      const want = Math.min(8, Math.max(-3, (350 - s.h0) * 0.05));
      pitch = PS * Math.max(-1, Math.min(1, (want - s.climb) * 0.025));
      level();
      yaw = Math.max(-1, Math.min(1, -err * 1));
      if (s.h0 > 330) {
        phase = "level";
        hold = t;
      }
    }
    const rel = sub(Rf(f.r), start);
    const along = dot(rel, fwd0);
    const lat = sub(sub(rel, scale(upR, dot(rel, upR))), scale(fwd0, along));
    const vTarget = Math.min(1.5 * stall, 130);
    const speed = () => Math.max(0, Math.min(1, (vTarget - s.v) * 0.05 + 0.4));
    /** Bank toward a direction on the ground, and a pitch for a climb rate. */
    const steer = (T) => {
      let e = Math.atan2(dot(cross(fwd, T), upR), dot(fwd, T));
      if (Math.abs(e) > 2.6) e = 2.6;
      /* dead astern: a turn to the left */ roll = Math.max(
        -1,
        Math.min(
          1,
          RS *
            ((SR * Math.max(-0.35, Math.min(0.35, e * 1.5)) - s.roll) * 0.5 -
              DS * 0.6 * f.w[1]),
        ),
      );
      return e;
    };
    const climbTo = (want, g = 0.025) => {
      pitch = PS * Math.max(-1, Math.min(1, (want - s.climb) * g * auth));
    };
    if (phase === "level") {
      climbTo((350 - s.h0) * 0.1);
      level();
      thr = speed();
      yaw = Math.max(-1, Math.min(1, -err * 1));
      minAlt = Math.min(minAlt, s.h0);
      maxAlt = Math.max(maxAlt, s.h0);
      maxRoll = Math.max(maxRoll, Math.abs(s.roll));
      maxPitch = Math.max(maxPitch, Math.abs(s.pitch));
      res.levelSpeed = s.v;
      if (t - hold > (only || 12)) {
        phase = only ? "held" : "turn";
        res.held = {
          min: +minAlt.toFixed(0),
          max: +maxAlt.toFixed(0),
          roll: +(maxRoll * 57.3).toFixed(0),
          pitch: +(maxPitch * 57.3).toFixed(0),
          v: +s.v.toFixed(0),
        };
        if (only) break;
      }
    }
    /** Aim at the extended runway line 3.5 km out, then at the touchdown point 1.6 km along it. */
    const aim = () => {
      const I = [0, 1, 2].map((k) => start[k] + fwd0[k] * 5100);
      const P = [0, 1, 2].map((k) => start[k] + fwd0[k] * 1600);
      const tgt = along > 5100 + 600 ? I : P;
      const d = sub(tgt, Rf(f.r));
      return norm(sub(d, scale(upR, dot(d, upR))));
    };
    if (phase === "turn" || phase === "back") {
      // round to the runway line, going the other way
      thr = speed();
      const e = steer(phase === "turn" ? scale(fwd0, -1) : aim());
      climbTo((350 - s.h0) * 0.1 + 1.5 * Math.abs(s.roll), 0.04);
      res.maxBank = Math.max(
        res.maxBank ?? 0,
        +(Math.abs(s.roll) * 57.3).toFixed(0),
      );
      minAlt = Math.min(minAlt, s.h0);
      if (phase === "turn" && Math.abs(e) < 0.3) phase = "back";
      if (
        phase === "back" &&
        along < 7000 &&
        along > 3000 &&
        len(lat) < 400 &&
        Math.abs(e) < 0.15
      ) {
        phase = "descend";
        res.turned = {
          along: +along.toFixed(0),
          lat: +len(lat).toFixed(0),
          minAlt: +minAlt.toFixed(0),
        };
      }
    }
    if (phase === "descend") {
      // down a 3 degree slope to a touchdown 1600 m along the runway, then flare
      thr = s.v > stall * 1.35 ? 0 : 0.35;
      steer(aim());
      const glide = Math.min(s.h0 + 20, Math.max(0, along - 1600) * 0.055);
      climbTo(
        s.h0 > 40
          ? Math.max(-6, Math.min(2, (glide - s.h0) * 0.1 - s.v * 0.055))
          : -0.4 - s.h0 * 0.1,
        s.h0 > 40 ? 0.06 : 0.04,
      );
      if (s.grounded) {
        phase = "rollout";
        res.touch = {
          v: +s.v.toFixed(0),
          sink: +s.climb.toFixed(1),
          along: +along.toFixed(0),
          lat: +len(lat).toFixed(0),
        };
        landedT = t;
      }
    }
    if (phase === "rollout") {
      thr = 0;
      brake = true;
      yaw = Math.max(
        -1,
        Math.min(
          1,
          -Math.atan2(
            dot(cross(fwd, scale(fwd0, -1)), upR),
            dot(fwd, scale(fwd0, -1)),
          ) * 3,
        ),
      );
      pitch = 0;
      if (s.v < 2 || t - landedT > 120) {
        res.rollout = +(t - landedT).toFixed(0);
        phase = "done";
        break;
      }
    }
    set(f, { throttle: thr, pitch, roll, yaw, brake, sas: "stability" } as any);
    f.tick(1 / 60);
    if (phase === "roll" || phase === "rotate") dist += s.v / 60;
    if (log && t - lastLog >= 1) {
      lastLog = t;
      say(
        `${phase.padEnd(7)} t${t.toFixed(0).padStart(4)} v${s.v.toFixed(0).padStart(4)} h${s.h0.toFixed(0).padStart(4)} climb${s.climb.toFixed(1).padStart(5)} pitch${(s.pitch * 57.3).toFixed(0).padStart(4)} roll${(s.roll * 57.3).toFixed(0).padStart(4)} err${(err * 57.3).toFixed(0).padStart(4)} thr${thr} ${f.mode} ${(f as any).message?.slice(0, 40) ?? ""}`,
      );
    }
  }
  res.end = phase;
  res.mode = f.mode;
  res.msg = (f as any).message;
  return res;
}
export function main() {
  if (!ROOT) {
    console.error(
      "KSP_SHIPS is not set. Set it to the Ships folder of a Kerbal Space Program installation (the one that holds SPH and VAB):\n  KSP_SHIPS=/path/to/KSP/Ships node test/fly/run.mjs flyplane",
    );
    process.exitCode = 1;
    return;
  }
  const dir = `${ROOT.replace(/\/$/, "")}/${process.env.DIR ?? "SPH"}`;
  for (const n of fs
    .readdirSync(dir)
    .filter(
      (f) =>
        f.endsWith(".craft") &&
        (!process.env.ONLY || f.includes(process.env.ONLY)),
    )) {
    try {
      console.log(n, JSON.stringify(fly(`${dir}/${n}`, !!process.env.V)));
    } catch (e) {
      console.log(n, "ERR", e.message);
    }
  }
}
