/**
 * Mission Control on the way up: when this ship has to turn and how far, whether the climb it flies will do, and when the
 * pilot is off doing something else. Nothing is known of any ship beforehand: the climb is flown ahead of time from what
 * the ship is now (its stages, thrust, weight, drag) and the world it is on. How a line behaves is in lines.ts, its words
 * in scripts/voice-manifest.json.
 */
import {
  BODIES,
  density,
  level,
  SELENE,
  soundSpeed,
  type Body,
} from "../sim/bodies";
import { waveDrag } from "../sim/aero";
import type { Compiled, Phase } from "../vessel/craft";
import type { VoiceFrame } from "./voice";

/** What a stage does for the climb. */
export interface ClimbStage {
  k: number; // stage events fired by then
  m0: number; // kg at its start
  F: number; // N in vacuum
  FSL: number; // and at the home world's sea level
  mdot: number; // kg/s
  burn: number; // s at full throttle
  dv: number; // m/s
  cdA: number; // m², nose first
  wave?: readonly number[];
}

export const climbStages = (c: Compiled, ph: Phase[]): ClimbStage[] =>
  ph
    .filter((p) => p.F > 0 && p.burn > 0)
    .map((p) => ({
      k: p.k,
      m0: p.m0,
      F: p.F,
      FSL: p.dv > 0 ? (p.F * p.dvSL) / p.dv : p.F,
      mdot:
        p.dv > 0
          ? (p.m0 - p.m0 * Math.exp((-p.dv * p.mdot) / p.F)) / p.burn
          : p.mdot, // over the whole of it
      burn: p.burn,
      dv: p.dv,
      cdA: c.cd[p.k] * c.area[p.k],
      wave: c.wave[p.k],
    }));

type Sky = Pick<
  VoiceFrame,
  "body" | "altitude" | "vDown" | "drift" | "sideways" | "climb"
>;
/** turn: tip this far (rad) once this fast upward, m/s, then follow the path. lean: held this far (rad) flatter than the path. */
interface How {
  speed?: number;
  turn?: number;
  lean?: number;
}
/** spare: m/s left once the orbit is round (less than none: it falls short); -Infinity: it falls back first. */
interface Climb {
  spare: number;
  /** s until the turn */ turnIn: number;
  /** rad from vertical the path is on, a third of the way up through the air */ low: number;
}

/** Room over the air for an orbit, m. */
const OVER = 15_000;
/** The climb flown ahead of time, at full throttle, flat, from where the ship is. */
export function foresee(f: Sky, how: How): Climb {
  const B: Body = BODIES[f.body];
  const top = B.atmosphere?.top ?? 0;
  const goal = B.radius + top + OVER;
  const turning = f.sideways - f.drift; // m/s the ground goes round here
  let r = B.radius + f.altitude;
  let vr = -f.vDown;
  let vt = f.sideways;
  let t = 0;
  let turnIn = 0;
  let turned = how.turn === undefined;
  let low = -1;
  let following = turned;
  let left = f.climb.reduce((a, s) => a + s.dv, 0);
  const out = (spare: number) => ({ spare, turnIn, low });
  for (const s of f.climb) {
    let m = s.m0;
    for (let b = 0; b < s.burn;) {
      const h = r - B.radius;
      const dt = Math.min(
        h < 3_000 && !following ? 0.25 : 1,
        s.burn - b + 1e-6,
      );
      const side = vt - turning;
      const v = Math.hypot(vr, side);
      if (!turned && vr >= how.speed! && h - f.altitude >= 0) {
        turned = true;
        turnIn = t;
      }
      const path = v > 1 ? Math.atan2(side, vr) : 0;
      if (turned && !following && path >= 0.95 * how.turn!) following = true;
      const nose = !turned ? 0 : following ? path + (how.lean ?? 0) : how.turn!;
      const rho = density(B, h);
      const F = s.F - (s.F - s.FSL) * Math.min(1, rho / 1.225);
      const drag =
        rho > 0 && v > 0
          ? (0.5 * rho * v * s.cdA * waveDrag(v / soundSpeed(B, h), s.wave)) / m
          : 0;
      const g = B.mu / (r * r);
      vr += ((F / m) * Math.cos(nose) - drag * vr - g + (vt * vt) / r) * dt;
      vt += ((F / m) * Math.sin(nose) - drag * side - (vr * vt) / r) * dt;
      r += vr * dt;
      m -= s.mdot * dt;
      left -= (s.F / m) * dt;
      t += dt;
      b += dt;
      if (low < 0 && h > top / 3) low = path;
      if (vr < 0 && r < goal && t > 5) return out(-Infinity);
      // The path as it is now, with the engine off.
      const E = (vr * vr + vt * vt) / 2 - B.mu / r;
      if (E >= 0) return out(left);
      const L = r * vt;
      const e = Math.sqrt(Math.max(0, 1 + (2 * E * L * L) / (B.mu * B.mu)));
      const ap = (-B.mu / (2 * E)) * (1 + e);
      if (ap >= goal)
        return out(left - Math.sqrt(B.mu / ap) * (1 - Math.sqrt(1 - e)));
    }
  }
  return out(-Infinity);
}

const DEG = Math.PI / 180;
const SPEEDS = [40, 70, 110]; // m/s upward the turn may start at
const ANGLES = [5, 10, 20]; // deg, one line each
const FLATTEST = 60 * DEG; // a third of the way up through the air: any flatter and it heats up and comes down
export interface Turn extends Climb {
  speed: number;
  angle: (typeof ANGLES)[number];
}
/** The best turn from here: when, how far. One that goes wrong if it is tipped half as far again is no good. Null: none gets it up. */
export function bestTurn(f: Sky): Turn | null {
  let best: Turn | null = null;
  const up = -f.vDown;
  const speeds = SPEEDS.filter((v) => v > up);
  for (const speed of speeds.length ? speeds : [Math.max(0, up)]) {
    for (const angle of ANGLES) {
      const c = foresee(f, { speed, turn: angle * DEG });
      if (c.spare <= (best?.spare ?? -Infinity) || c.low > FLATTEST) continue;
      const more = foresee(f, { speed, turn: 1.5 * angle * DEG });
      if (more.spare === -Infinity || more.low > 1.25 * FLATTEST) continue;
      best = { ...c, speed, angle };
    }
  }
  return best;
}

let asked = "";
let answer = false;
/** Has the ship on the pad the fuel to get to orbit? */
export function reaches(f: VoiceFrame) {
  const key = `${f.ship} ${f.body} ${f.dvLeft.toFixed(0)} ${f.climb.length}`;
  if (key !== asked) {
    asked = key;
    answer = (bestTurn(f)?.spare ?? -1) > 0;
  }
  return answer;
}

/** What is still said when the pilot is off on a joyride: danger, and the way down. */
const STILL =
  /^(crash|h_|land_|vac_|chute|no_chute|touchdown|splash|reentry|fuel|overheat|hazard|pod|help|joy|cd\d|ignition|clamps)/;
const JOKES = 4;
const ASTRAY = 6; // s of it before it is said
const ANSWER = 7; // s a pilot has to do as told, once it has been said
const WORTH = 90; // m/s to be gained before it is worth a word
const LEAD = 1.5; // s from the start of the call to its first word done as told

export class Ascent {
  private on = false; // on the way up from the ground, not in orbit yet
  private goal: "orbit" | "hop" | null = null;
  private turn: Turn | null = null;
  private said = new Map<string, number>(); // line → when it was last heard
  private t = 0;
  private look = 0; // s until the climb is gone through again
  private astray = 0;
  private short = 0;
  private flat = 0;
  private steep = 0;
  private stage = -1; // the stage whose end has been called
  private joke = Math.floor(Math.random() * JOKES);
  private off = false;
  private was = { node: false, throttle: 0 };

  reset() {
    this.on = this.off = false;
    this.goal = this.turn = null;
    this.said.clear();
    this.t = this.look = this.astray = this.short = this.flat = this.steep = 0;
    this.stage = -1;
  }
  /** This line is being said. */
  heard(id: string) {
    this.said.set(id, this.t);
  }
  /** Not to be said to somebody on a joyride. */
  hushes(id: string) {
    return this.off && !STILL.test(id);
  }
  /** It isn't going to orbit: nothing is said of the burns that make one. */
  get noOrbit() {
    return this.goal === "hop";
  }
  /** s until the next call that is planned: nothing else may still be talking then. */
  next(f: VoiceFrame) {
    if (!this.on || this.off || !f.thrusting) return Infinity;
    const turn =
      this.goal === "orbit" && !this.called
        ? Math.max(0, this.due(f))
        : Infinity;
    const dry = this.dry(f);
    return Math.min(turn, dry > 5 ? dry - 5 : Infinity);
  }
  private get called() {
    return this.ago("turn") < Infinity;
  }
  /** s since the turn (or its repeat) was called; Infinity: not yet. */
  private ago(what: "turn" | "turn_late") {
    let at = -Infinity;
    for (const [id, t] of this.said)
      if (what === "turn" ? /^turn_\d/.test(id) : id === what)
        at = Math.max(at, t);
    return this.t - at;
  }
  /** s until the turn has to be called, by the speed and how fast it grows. */
  private due(f: VoiceFrame) {
    const s = f.climb[0];
    if (!this.turn || !s) return Infinity;
    const B = BODIES[f.body];
    const r = B.radius + f.altitude;
    const a = (f.throttle * s.FSL) / s.m0 - B.mu / (r * r);
    return a > 0.1 ? (this.turn.speed + f.vDown) / a - LEAD : Infinity;
  }
  /** s until the burning stage is empty, if another waits behind it. */
  private dry(f: VoiceFrame) {
    const s = f.climb[0];
    return s && f.climb.length > 1 && f.throttle > 0 && this.stage !== s.k
      ? s.burn / f.throttle
      : Infinity;
  }

  /** On the pad, once the welcome is over: what will be asked, and how soon. */
  brief(f: VoiceFrame): string[] {
    if (level === "hard" || !f.climb.length || !reaches(f)) return [];
    const wait = bestTurn(f)?.turnIn ?? 0;
    return [
      "brief_turn",
      ...(wait < 5 ? ["brief_quick"] : wait > 12 ? ["brief_heavy"] : []),
    ];
  }

  /** The lines due now. */
  update(f: VoiceFrame): string[] {
    this.t += f.dt;
    if (level === "hard") return [];
    if (f.landed || (f.padSeq !== null && f.padSeq < 0)) {
      if (this.on) this.reset();
      return [];
    }
    const up = f.vDown < 0;
    const round = f.peAlt > f.atmoTop;
    if (!this.on) {
      // Up from the ground, under its own power. Taken up on the way, or leaving Selene (mission.ts has that): not for here.
      if (!(f.thrusting && up && f.height < 300 && f.body !== SELENE.id))
        return [];
      this.on = true;
      this.turn = bestTurn(f);
      this.goal = (this.turn?.spare ?? -1) > 0 ? "orbit" : "hop";
    }
    if (round) {
      this.on = this.off = false;
      return [];
    }
    if (this.off) return this.back(f);
    const out: string[] = [];
    this.look -= f.dt;
    const looks = this.look <= 0;
    if (looks) this.look = 1;
    if (f.thrusting && this.dry(f) < 5) {
      if (this.dry(f) > 2 && f.climb[0].burn > 2) out.push("stage_soon");
      this.stage = f.climb[0].k;
    }
    if (this.goal !== "orbit") return out;
    const gone = this.joyride(f);
    if (gone) return [gone];
    if (looks && !this.called && f.thrusting)
      this.turn = bestTurn(f) ?? this.turn;
    if (!this.called) {
      if (f.thrusting && f.tilt < 10 * DEG && this.due(f) <= 0)
        out.push(`turn_${this.turn!.angle}`);
    } else out.push(...this.correct(f, looks));
    if (looks && this.outOfReach(f)) {
      this.goal = "hop";
      out.push("orbit_short");
    }
    return out;
  }

  private path = (f: VoiceFrame) => Math.atan2(f.drift, -f.vDown);

  /** The turn has been called: is it being made, and does it lead there? */
  private correct(f: VoiceFrame, looks: boolean): string[] {
    const since = this.ago("turn");
    const want = (this.turn?.angle ?? 5) * DEG;
    if (!f.thrusting || f.altitude > f.atmoTop) return [];
    const tipped = f.tilt > 0.7 * want;
    if (
      tipped &&
      !f.sasPrograde &&
      f.vDown < 0 &&
      !this.said.has("turn_hold")
    ) {
      if (this.path(f) > 0.5 * want) return ["turn_hold"];
    }
    if (f.tilt < 0.4 * want && this.path(f) < 0.4 * want)
      return since > 5 + ANSWER && !this.said.has("turn_late")
        ? ["turn_late"]
        : [];
    if (!looks || since < 5 + ANSWER) return [];
    const now = foresee(f, {});
    // Low in the air a little is a lot: higher up it takes more.
    const lean = foresee(f, { lean: 8 * DEG });
    this.flat =
      now.spare === -Infinity || now.low > 1.2 * FLATTEST ? this.flat + 1 : 0;
    // Only where it pays, and where twice as much would still do no harm.
    this.steep =
      this.path(f) < 45 * DEG &&
      lean.spare > now.spare + WORTH &&
      lean.low < FLATTEST &&
      foresee(f, { lean: 16 * DEG }).low < 1.25 * FLATTEST &&
      foresee(f, { lean: 16 * DEG }).spare > -Infinity
        ? this.steep + 1
        : 0;
    if (this.flat > 2 && this.again("turn_flat")) return ["turn_flat"];
    if (this.steep > 2 && this.again("turn_more")) return ["turn_more"];
    return [];
  }
  /** It has just been told to move the nose. */
  lately() {
    return !this.again("turn_flat") || !this.again("turn_more");
  }
  private again(id: string) {
    return this.t - (this.said.get(id) ?? -Infinity) > 20;
  }

  /** Not even flown well from here. */
  private outOfReach(f: VoiceFrame) {
    if (this.astray || f.altitude < 1_000) return false;
    let most: number;
    if (!f.thrusting && f.apAlt > f.atmoTop && f.vDown < 0) {
      const B = BODIES[f.body];
      const a = (2 * B.radius + f.apAlt + f.peAlt) / 2;
      const ap = B.radius + f.apAlt;
      most =
        f.dvLeft -
        Math.sqrt(B.mu / ap) +
        Math.sqrt(Math.max(0, B.mu * (2 / ap - 1 / a)));
    } else if (f.thrusting) {
      most = Math.max(
        ...[-20, 0, 15, 35].map((d) => foresee(f, { lean: d * DEG }).spare),
      );
    } else return false;
    this.short = most < -200 ? this.short + 1 : 0;
    return this.short > 3;
  }

  /** Flying that fits no way to orbit, for long enough. */
  private joyride(f: VoiceFrame): string | null {
    const trouble =
      f.turn > 40 * DEG ||
      !f.control ||
      !f.power ||
      (f.ends === "impact" && !f.thrusting && f.throttle > 0);
    const late = this.ago("turn_late");
    const straight =
      late < Infinity &&
      late > 5 + ANSWER - ASTRAY &&
      f.tilt < 3 * DEG &&
      this.path(f) < 5 * DEG;
    const air = f.altitude < f.atmoTop;
    const away =
      f.thrusting &&
      air &&
      (f.tilt > 100 * DEG || (f.tilt > 25 * DEG && f.east < -0.35));
    const level =
      f.thrusting &&
      f.altitude < 0.2 * f.atmoTop &&
      f.speed > 60 &&
      Math.abs(f.vDown) < 0.15 * f.speed &&
      !f.sasPrograde &&
      !this.lately(); // following, or doing as told, is no joyride
    const cut =
      !f.thrusting &&
      f.throttle === 0 &&
      f.climb.length > 0 &&
      f.fuelFrac > 0.05 &&
      f.apAlt < f.atmoTop;
    this.astray =
      !trouble && !f.node && (straight || away || level || cut)
        ? this.astray + f.dt
        : Math.max(0, this.astray - 2 * f.dt);
    if (this.astray < ASTRAY) return null;
    this.off = true;
    this.astray = 0;
    this.was = { node: f.node, throttle: f.throttle };
    this.joke = (this.joke + 1) % JOKES;
    return `joy_${this.joke + 1}`;
  }
  /** After a joyride: on the way to orbit after all. */
  private back(f: VoiceFrame) {
    const going =
      (f.node && !this.was.node) ||
      (f.apAlt > f.atmoTop && f.sideways > 0.5 * f.orbitSpeed && f.vDown < 0);
    if (!going) return [];
    this.off = false;
    return ["joy_back"];
  }
}
