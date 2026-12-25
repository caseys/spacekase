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
import { CUT_SHARE, burnNowS, burnSoonS } from "./lines";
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

/**
 * What a pilot on a joyride is spared: the talk of how to climb. All else is still said, the cut and the burns that make an
 * orbit too: those come only to a ship that is on its way there, so if the joke was wrong nothing that matters is missed.
 */
const SPARED = /^(turn_|pitch_|brief_|alt_|speed_fact|orbit_short)/;
const JOKES = 4;
const ASTRAY = 6; // s of it before it is said
const ANSWER = 7; // s a pilot has to do as told, once it has been said
const WORTH = 90; // m/s to be gained before it is worth a word
const LEAD = 1.5; // s from the start of the call to its first word done as told

/** Where the climb is: under the engine; the engine shut and the path out of the air; the burn at its top. */
type Part = "climb" | "coast" | "burn";
/** Something asked of the pilot: again while it is still needed, after `every` s, at most `most` times. */
interface Order {
  id: string;
  every?: number;
  most?: number;
}

/**
 * The climb as one thing: what part of it this is, what is needed next, and what was asked and not yet done. All of it is
 * told from how the ship flies now, never from what was said before, so a line that wasn't heard, or a pilot who does it in
 * another order, doesn't throw it off.
 */
export class Ascent {
  private part: Part = "climb";
  private engineOff = 0; // s
  private turned = false; // it leans on its way, told to or not
  private arrived = false;
  private times = new Map<string, number>(); // line → how often it was heard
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
  private topped = false; // the path has led above the air: the engine may go off, though drag pulls it back in
  private joked = false;

  reset() {
    this.on = this.off = this.joked = this.turned = this.arrived = false;
    this.topped = false;
    this.goal = this.turn = null;
    this.said.clear();
    this.times.clear();
    this.part = "climb";
    this.engineOff = 0;
    this.t = this.look = this.astray = this.short = this.flat = this.steep = 0;
    this.stage = -1;
  }
  /** This line is being said. */
  heard(id: string) {
    this.said.set(id, this.t);
    this.times.set(id, (this.times.get(id) ?? 0) + 1);
  }
  /** Not to be said to somebody on a joyride. */
  hushes(id: string) {
    return this.off && SPARED.test(id);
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
    return this.turned || this.ago("turn") < Infinity;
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
      if (this.on || this.arrived) this.reset();
      return [];
    }
    const up = f.vDown < 0;
    const round = f.peAlt > f.atmoTop;
    if (!this.on) {
      // Leaving Selene is mission.ts's.
      if (!f.thrusting || !up || round || f.body === SELENE.id) return [];
      if (this.arrived || (f.height >= 300 && f.altitude > f.atmoTop))
        return [];
      this.on = true;
      // (On wings pilot.ts has the way up; from the cut on it is as for any other.)
      const ground = f.height < 300 && !f.wings;
      this.turn = ground ? bestTurn(f) : null;
      // Taken up on the way: it was turned already, and orbit is what it is for.
      this.goal = !ground || (this.turn?.spare ?? -1) > 0 ? "orbit" : "hop";
      this.turned = !ground;
    }
    if (round) {
      this.arrived = true; // (what comes after is not a launch, until it has stood on the ground again)
      this.on = this.off = false;
      return [];
    }
    this.look -= f.dt;
    const looks = this.look <= 0;
    if (looks) this.look = 1;
    this.engineOff = f.thrusting ? 0 : this.engineOff + f.dt;
    if (looks) this.high = coastsTo(f);
    this.topped ||= f.apAlt > f.atmoTop;
    this.follow(f);
    const out: string[] = [];
    if (f.wings) {
      const next = this.needs(f, looks);
      return next && this.asks(next) ? [next.id] : [];
    }
    if (this.off) out.push(...this.back(f, looks));
    if (f.thrusting && this.dry(f) < 5) {
      if (this.dry(f) > 2 && f.climb[0].burn > 2) out.push("stage_soon");
      this.stage = f.climb[0].k;
    }
    if (this.goal !== "orbit") return out;
    const gone = this.off ? null : this.joyride(f);
    if (gone) return [gone];
    if (looks && !this.called && f.thrusting)
      this.turn = bestTurn(f) ?? this.turn;
    const next = this.needs(f, looks);
    if (next && this.asks(next)) out.push(next.id);
    if (looks && this.outOfReach(f)) {
      this.goal = "hop";
      out.push("orbit_short");
    }
    return out;
  }
  private high = 0; // m it would coast up to from here

  /** Which part of the climb this is, by what the ship does. */
  private follow(f: VoiceFrame) {
    if (f.altitude > 300 && this.path(f) > 5 * DEG) this.turned = true;
    const out = this.high > f.atmoTop + 3_000;
    if (this.part === "climb") {
      if (this.engineOff > 2 && out) this.part = "coast";
    } else if (!out && f.altitude < f.atmoTop)
      this.part = "climb"; // the air took too much: more is needed
    else if (this.part === "coast" && f.thrusting && this.atTop(f))
      this.part = "burn";
    else if (this.part === "burn" && this.engineOff > 2) this.part = "coast";
  }
  /** Close enough to the top of the path to burn there, or over it. */
  private atTop = (f: VoiceFrame) =>
    f.altitude > f.atmoTop && (f.vDown > 0 || f.toAp < 2 * burnNowS(f));

  /** The one thing needed most just now; null: it goes well, or somebody else flies it. */
  private needs(f: VoiceFrame, looks: boolean): Order | null {
    if (f.node || f.auto) return null; // (voice.ts has what is said of a planned burn)
    if (this.part === "coast") {
      if (f.thrusting || f.atmoTop === 0) return null;
      if (f.altitude > f.atmoTop && (f.vDown > 0 || f.toAp < burnNowS(f)))
        return { id: "burn_now", every: 12, most: 3 };
      if (f.toAp < burnSoonS(f)) return { id: "burn_soon" };
      return this.engineOff > 5 && f.altitude > 0.55 * f.atmoTop
        ? { id: "coast" }
        : null;
    }
    if (this.part === "burn") return null; // (pe_ok ends it)
    if (f.wings && !f.thrusting) return null;
    if (!f.thrusting) {
      // No push, and not out of the air yet: the next stage, or the throttle.
      if (this.engineOff < 5 || !f.climb.length || f.vDown > 0) return null;
      return {
        id: f.throttle > 0 ? "burnout" : "moon_now",
        every: 12,
        most: 2,
      };
    }
    if (!this.called)
      return f.tilt < 10 * DEG && this.due(f) <= 0
        ? { id: `turn_${this.turn!.angle}` }
        : null;
    const enough = f.atmoTop > 0 && this.high > f.atmoTop + 10_000;
    if (enough && f.sideways >= CUT_SHARE * f.orbitSpeed)
      return { id: "ap_ok", every: 12, most: 3 };
    if (enough && f.altitude > 0.3 * f.atmoTop && f.tilt < 70 * DEG)
      return { id: "not_yet", every: 25, most: 2 };
    const [id] = f.wings ? [] : this.correct(f, looks);
    return id ? { id, every: 20, most: 3 } : null;
  }
  /** Asked already, and is it time to ask again? */
  private asks(o: Order) {
    return (
      (this.times.get(o.id) ?? 0) < (o.most ?? 1) &&
      this.t - (this.said.get(o.id) ?? -Infinity) > (o.every ?? 0) + 5
    );
  }

  private path = (f: VoiceFrame) => Math.atan2(f.drift, -f.vDown);

  /** The turn has been called: is it being made, and does it lead there? */
  private correct(f: VoiceFrame, looks: boolean): string[] {
    const since = this.ago("turn");
    const want = (this.turn?.angle ?? 5) * DEG;
    if (!f.thrusting || f.altitude > f.atmoTop) return [];
    if (f.tilt > 10 * DEG && f.east < 0.1) return []; // it leans some other way: nothing here is about that
    const tipped = f.tilt > 0.7 * want;
    if (
      tipped &&
      !f.sasPrograde &&
      f.vDown < 0 &&
      !this.said.has("turn_hold")
    ) {
      // (gone far past it, that is no angle to hold: it is told of below)
      const at = this.path(f);
      if (at > 0.5 * want && at < 1.5 * want) return ["turn_hold"];
    }
    if (
      tipped &&
      !f.sasPrograde &&
      this.t - (this.said.get("turn_hold") ?? this.t) > 25
    )
      return ["pitch_follow"];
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
  /** Too low for how far it leans, or told so a moment ago. */
  get flattened() {
    return this.flat > 0 || !this.again("turn_flat");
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

  /** Doing as told, or on the way there: whatever it looks like, that is no joyride. */
  private following(f: VoiceFrame) {
    return (
      f.sasPrograde ||
      f.node ||
      f.auto ||
      this.topped ||
      this.part !== "climb" ||
      this.said.has("ap_ok") ||
      this.said.has("not_yet") ||
      this.lately()
    );
  }
  /** Flying that can only be meant, for long enough: against what was asked, not just short of it. Said once a flight. */
  private joyride(f: VoiceFrame): string | null {
    const trouble = f.turn > 40 * DEG || !f.control || !f.power;
    const late = this.ago("turn_late");
    const straight =
      late < Infinity &&
      late > 5 + ANSWER - ASTRAY &&
      f.thrusting &&
      f.tilt < 3 * DEG &&
      this.path(f) < 5 * DEG;
    const away =
      f.thrusting &&
      f.altitude < f.atmoTop &&
      // By where it goes too: a rocket that swings round against its pilot's will still goes up and east.
      ((f.tilt > 100 * DEG && f.vDown > 0) ||
        (f.tilt > 25 * DEG && f.east < -0.35 && f.vEast < 0));
    const level =
      f.thrusting &&
      f.altitude < 0.2 * f.atmoTop &&
      f.speed > 60 &&
      Math.abs(f.vDown) < 0.15 * f.speed;
    // Over the top with the engine shut and fuel left. (On the way up it may be a stage change, or a cut that was asked for.)
    const down =
      !f.thrusting &&
      f.throttle === 0 &&
      f.climb.length > 0 &&
      f.fuelFrac > 0.12 && // (under that he is told to think about it: fuel_low)
      f.vDown > 20;
    this.astray =
      !trouble && !this.following(f) && (straight || away || level || down)
        ? this.astray + f.dt
        : 0;
    if (this.astray < ASTRAY || this.joked) return null;
    this.off = this.joked = true;
    this.astray = 0;
    this.joke = (this.joke + 1) % JOKES;
    return `joy_${this.joke + 1}`;
  }
  /** After a joyride: on the way to orbit after all, by a burn planned or by where the climb leads from here. */
  private back(f: VoiceFrame, looks: boolean) {
    const climbs =
      f.thrusting && f.vDown < 0 && f.east > 0.1 && this.path(f) > 5 * DEG;
    if (!f.node && !(looks && climbs && foresee(f, {}).spare > 0)) return [];
    this.off = false;
    return ["joy_back"];
  }
}

/**
 * How high it gets with the engine shut off now, m: the air still slows it on the way, so the path's own top is too much
 * to promise.
 */
export function coastsTo(f: Sky & Pick<VoiceFrame, "apAlt">) {
  const B = BODIES[f.body];
  const s = f.climb[0];
  const top = B.atmosphere?.top ?? 0;
  if (!s || f.altitude >= top || f.vDown >= 0) return f.apAlt;
  const turning = f.sideways - f.drift;
  let r = B.radius + f.altitude;
  let vr = -f.vDown;
  let vt = f.sideways;
  for (let i = 0; i < 1_200 && vr > 0 && r < B.radius + top; i++) {
    const h = r - B.radius;
    const side = vt - turning;
    const v = Math.hypot(vr, side);
    const mach = v / soundSpeed(B, h);
    const drag =
      (0.5 * density(B, h) * v * s.cdA * waveDrag(mach, s.wave)) / s.m0;
    const up = (vt * vt) / r - B.mu / (r * r) - drag * vr;
    vt -= (drag * side + (vr * vt) / r) * 0.5;
    vr += up * 0.5;
    r += vr * 0.5;
  }
  if (vr <= 0) return r - B.radius;
  const E = (vr * vr + vt * vt) / 2 - B.mu / r;
  if (E >= 0) return Infinity;
  const L = r * vt;
  const e = Math.sqrt(Math.max(0, 1 + (2 * E * L * L) / (B.mu * B.mu)));
  return (-B.mu / (2 * E)) * (1 + e) - B.radius;
}
