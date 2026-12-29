/**
 * Mission Control on the way up: how far the nose should be over by now (sim/climb.ts), whether the climb it flies will do,
 * and when the pilot is off doing something else. Nothing is known of any ship beforehand: the climb is flown ahead of time
 * from what the ship is now (its stages, thrust, weight, drag) and the world it is on. How a line behaves is in lines.ts, its words
 * in scripts/voice-manifest.json.
 */
import { BODIES, level, lowHeight, SELENE } from "../sim/bodies";
import {
  climbDone,
  climbHeights,
  runsAhead,
  climbTilt,
  climbing,
  coastsTo,
  type Rise,
} from "../sim/climb";
import { burnNowS, burnSoonS, tears } from "./lines";
import { attachedAt, type Compiled } from "../vessel/craft";
import type { VoiceFrame } from "./voice";

/** All that burns in what the next stage lets go of is dry, k stage events fired, while other engines burn on: where that is, at the sides or in line. Null: it isn't so. */
export function carriesEmpty(
  c: Compiled,
  k: number,
  prop: number[],
): "side" | "line" | null {
  const lit = c.engines.filter(
    (e) => e.stage >= 0 && e.stage < k && attachedAt(c, e.seg, k),
  );
  const goes = (e: { seg: number }) => c.segments[e.seg].detach === k;
  const next = lit.filter(goes);
  const empty =
    next.length > 0 &&
    next.every((e) => prop[e.pool] <= 0) &&
    lit.some((e) => !goes(e) && prop[e.pool] > 0);
  if (!empty) return null;
  // At the sides nothing of it stands on the ship's own axis.
  const [x, , z] = c.parts[0].pos;
  const inLine = c.parts.some(
    (p) =>
      next.some((e) => e.seg === p.seg) &&
      Math.hypot(p.pos[0] - x, p.pos[2] - z) < 0.1,
  );
  return inLine ? "line" : "side";
}

type Sky = Pick<
  VoiceFrame,
  | "body"
  | "altitude"
  | "height"
  | "vDown"
  | "drift"
  | "sideways"
  | "tilt"
  | "climb"
>;
const DEG = Math.PI / 180;
const riseOf = (f: Sky): Rise => ({
  height: f.altitude,
  up: -f.vDown,
  side: f.sideways,
  drift: f.drift,
});
/** How high the ground under it is, m. */
const groundOf = (f: Pick<Sky, "altitude" | "height">) => f.altitude - f.height;

/**
 * The climb flown ahead of time, at full throttle, from how the ship is now, by the mark, or `off` degrees further over.
 * m/s left once the orbit is round (less than none: it falls short, by so much); -Infinity: it falls back first.
 */
export function foresee(f: Sky, off = 0): number {
  if (!f.climb.length) return -Infinity;
  const from = { ...riseOf(f), tilt: f.tilt / DEG, ground: groundOf(f) };
  const x = climbing(BODIES[f.body], f.climb, { off, dt: 1, from });
  if (x.lacks !== undefined) return -x.lacks;
  return x.why ? -Infinity : f.climb.reduce((a, s) => a + s.dv, 0) - x.cost;
}

let asked = "";
let answer = false;
/** Has the ship on the pad the fuel to get to orbit? */
export function reaches(f: VoiceFrame) {
  const key = `${f.ship} ${f.body} ${f.dvLeft.toFixed(0)} ${f.climb.length}`;
  if (key !== asked) {
    asked = key;
    answer = foresee(f) > 0;
  }
  return answer;
}

/**
 * What a pilot on a joyride is spared: the talk of how to climb. All else is still said, the cut and the burns that make an
 * orbit too: those come only to a ship that is on its way there, so if the joke was wrong nothing that matters is missed.
 */
const SPARED = /^(turn_|lean_|pitch_|alt_|speed_fact|orbit_short)/;
const JOKES = 4;
const ASTRAY = 6; // s of it before it is said
const ANSWER = 7; // s a pilot has to do as told, once it has been said
const OFF = 10; // degrees the nose may be off before it is worth a word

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
  private dead = 0; // s that empty tanks or boosters have been carried along
  private arrived = false;
  private times = new Map<string, number>(); // line → how often it was heard
  private on = false; // on the way up from the ground, not in orbit yet
  private goal: "orbit" | "hop" | null = null;
  private meant: "orbit" | "hop" | null = null; // and what it was as it set out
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
    this.on = this.off = this.joked = this.arrived = false;
    this.topped = false;
    this.goal = this.meant = null;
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
  /** A stage was let go: the next engine has its time to light before anything is asked for. */
  staged() {
    this.engineOff = this.dead = 0;
    // (the next pair of tanks is asked for anew)
    this.times.delete("drop_dry");
    this.said.delete("drop_dry");
  }
  /** Back at an earlier moment of this flight: what was said since counts for nothing. */
  rewind() {
    this.times.clear();
    this.said.clear();
    this.on ||= this.arrived;
    this.arrived = this.topped = this.off = this.joked = false;
    this.goal = this.meant;
    this.part = "climb";
    this.engineOff = this.dead = this.look = 0;
    this.astray = this.short = this.flat = this.steep = 0;
    this.stage = -1;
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
    const dry = this.dry(f);
    return dry > 5 ? dry - 5 : Infinity;
  }
  /** s since this was said; Infinity: not yet. */
  private ago(id: string) {
    return this.t - (this.said.get(id) ?? -Infinity);
  }
  /** s until the burning stage is empty, if another waits behind it. */
  private dry(f: VoiceFrame) {
    const s = f.climb[0];
    return s && f.climb.length > 1 && f.throttle > 0 && this.stage !== s.k
      ? s.burn / f.throttle
      : Infinity;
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
      // Taken up on the way: orbit is what it is for.
      this.goal = this.meant = !ground || foresee(f) > 0 ? "orbit" : "hop";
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
    this.dead = f.spent ? this.dead + f.dt : 0;
    if (looks) this.high = this.coasts(f);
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
    const next = this.needs(f, looks);
    if (next && this.asks(next)) out.push(next.id);
    if (looks && this.outOfReach(f)) {
      this.goal = "hop";
      out.push("orbit_short");
    }
    return out;
  }
  private high = 0; // m it would coast up to from here
  private coasts(f: VoiceFrame) {
    const s = f.climb[0];
    if (!s) return f.apAlt;
    const slim = { mass: s.m0, cdA: s.cdA, wave: s.wave };
    return coastsTo(BODIES[f.body], riseOf(f), slim);
  }

  /** Which part of the climb this is, by what the ship does. */
  private follow(f: VoiceFrame) {
    const out = this.high > f.atmoTop + 3_000;
    if (this.part === "climb") {
      if (this.engineOff > 2 && out) this.part = "coast";
    } else if (!out && f.altitude < f.atmoTop)
      this.part = "climb"; // the air took too much: more is needed
    else if (this.part === "coast" && f.thrusting && this.atTop(f))
      this.part = "burn";
    else if (this.part === "burn" && this.engineOff > 2) this.part = "coast";
    // Lit again below the top with no burn asked for: a slow staging, and the climb goes on.
    else if (
      this.part === "coast" &&
      f.thrusting &&
      !["now", "point", "late", "plan"].some((w) => this.said.has(`burn_${w}`))
    )
      this.part = "climb";
  }
  /** Close enough to the top of the path to burn there, or over it. */
  private atTop = (f: VoiceFrame) =>
    f.altitude > f.atmoTop && (f.vDown > 0 || f.toAp < 2 * burnNowS(f));

  /** Falling so fast from the top that it is in the air soon: along its path the engine would only drive it down. */
  private late = (f: VoiceFrame) =>
    f.altitude > f.atmoTop &&
    f.vDown > 60 &&
    (f.altitude - f.atmoTop) / f.vDown < 3 * f.circBurn;

  /** The nose is well off the way it flies: a burn there would be spent for little. */
  private askew = (f: VoiceFrame) =>
    !f.sasPrograde &&
    Math.abs(f.tilt - Math.atan2(f.sideways, -f.vDown)) > 20 * DEG;

  /** A planned burn is gone by, and not where the path is: voice.ts has what is said of it, until it is due and nobody has lit it. */
  private planned(f: VoiceFrame): Order | null {
    if (f.thrusting || !(f.toBurn <= 0) || !f.climb.length) return null;
    if (f.throttle > 0 && this.engineOff > 1)
      return { id: "burnout", every: 12, most: 3 };
    return { id: f.map ? "burn_coming" : "burn_plan", every: 12, most: 6 };
  }

  /** The one thing needed most just now; null: it goes well, or somebody else flies it. */
  private needs(f: VoiceFrame, looks: boolean): Order | null {
    if (f.auto) return null;
    if (f.spent && f.thrusting && this.dead > 1)
      return { id: "drop_dry", every: 12, most: 3 };
    if (f.node) return this.planned(f);
    if (this.part === "coast") {
      if (f.thrusting || f.atmoTop === 0 || !f.climb.length) return null;
      // The throttle is up and nothing burns: the stage ran dry in the burn, and "burn" would be no help.
      if (f.throttle > 0 && f.climb.length && this.engineOff > 1)
        return { id: "burnout", every: 12, most: 3 };
      if (this.late(f)) return { id: "burn_late", every: 12, most: 3 };
      const due =
        f.altitude > f.atmoTop && (f.vDown > 0 || f.toAp < burnNowS(f));
      // (in the map the number keys choose worlds, not where SAS points)
      if (f.map && (due || f.toAp < burnSoonS(f)))
        return { id: "burn_coming", every: 12, most: 3 };
      if (due)
        return {
          id: this.askew(f) ? "burn_point" : "burn_now",
          every: 12,
          most: 6,
        };
      if (f.toAp < burnSoonS(f)) return { id: "burn_soon" };
      // A cut leaves half the job: said before anything about the map, so it is not taken for the whole.
      if (
        this.engineOff > 4 &&
        !this.short &&
        !this.off &&
        !this.said.has("burn_ahead")
      )
        return { id: "burn_ahead" };
      return this.engineOff > 5 && f.altitude > 0.55 * f.atmoTop
        ? { id: "coast" }
        : null;
    }
    if (this.part === "burn") {
      // (pe_ok ends it)
      if (f.tilt > 80 * DEG && this.late(f))
        return { id: "burn_late", every: 12, most: 3 };
      if (this.said.has("burn_late"))
        return f.vDown < 0 && !f.sasPrograde ? { id: "burn_saved" } : null;
      return this.askew(f) ? { id: "burn_point", every: 12, most: 3 } : null;
    }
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
    const B = BODIES[f.body];
    if (f.atmoTop > 0 && climbDone(B, this.high, f.sideways))
      return { id: "ap_ok", every: 12, most: 3 };
    // (not to somebody on a joyride: he has been told it is all his)
    if (
      f.atmoTop > 0 &&
      this.high > lowHeight(B) &&
      !this.off &&
      !tears(f) &&
      f.tilt < 70 * DEG
    )
      return { id: "not_yet", every: 25, most: 2 };
    // (without air there is no telling it by these; in the hold's hands there is nothing to say)
    if (f.wings || f.sasClimb || f.altitude > f.atmoTop) return null;
    const { start, half, level: flat } = climbHeights(B, groundOf(f));
    const call =
      f.altitude > (half + flat) / 2
        ? "lean_level"
        : f.altitude > half
          ? "lean_on"
          : "lean_45";
    if (f.altitude > start && !this.said.has(call)) return { id: call };
    // (who flies by the mark is as low as he should be)
    if (
      runsAhead(B, riseOf(f)) &&
      f.tilt / DEG < climbTilt(B, riseOf(f), groundOf(f)) - 5
    )
      return { id: "lean_flat", every: 15, most: 3 };
    const [id] = this.correct(f, looks);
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

  /** Is the nose where it belongs, or near enough? */
  private correct(f: VoiceFrame, looks: boolean): string[] {
    if (f.tilt > 10 * DEG && f.east < 0.1) return []; // it leans some other way: nothing here is about that
    if (!looks) return [];
    const B = BODIES[f.body];
    const belongs = climbTilt(B, riseOf(f), groundOf(f));
    const off = f.tilt / DEG - belongs;
    this.flat = off > OFF && !runsAhead(B, riseOf(f)) ? this.flat + 1 : 0;
    this.steep = off < -OFF ? this.steep + 1 : 0;
    if (this.flat > 2 && this.again("turn_flat")) return ["turn_flat"];
    if (this.steep > 2 && !tears(f) && !this.lately())
      return [f.tilt < 5 * DEG ? "turn_late" : "turn_more"];
    return [];
  }
  /** It has just been told to move the nose. */
  private lately() {
    return ["turn_flat", "turn_more", "turn_late"].some((x) => !this.again(x));
  }
  private again(id: string) {
    return this.t - (this.said.get(id) ?? -Infinity) > 20;
  }

  /** Not even flown well from here. */
  private outOfReach(f: VoiceFrame) {
    if (this.astray || f.altitude < 1_000) return false;
    let most: number;
    // Up there already, burning or not: what the top of the path lacks. (Gone through as a climb, a small engine's long burn there looks hopeless.)
    if (
      f.apAlt > f.atmoTop &&
      (f.altitude > f.atmoTop || (!f.thrusting && f.vDown < 0))
    ) {
      const B = BODIES[f.body];
      const a = (2 * B.radius + f.apAlt + f.peAlt) / 2;
      const ap = B.radius + f.apAlt;
      most =
        f.dvLeft -
        Math.sqrt(B.mu / ap) +
        Math.sqrt(Math.max(0, B.mu * (2 / ap - 1 / a)));
    } else if (f.thrusting) {
      most = Math.max(
        // (pulled well up too: a flight gone flat can still be saved)
        ...[-45, -30, -15, 0, 15].map((d) => foresee(f, d)),
      );
    } else return false;
    this.short = most < -200 ? this.short + 1 : 0;
    return this.short > 3;
  }

  /** Doing as told, or on the way there: whatever it looks like, that is no joyride. */
  private following(f: VoiceFrame) {
    return (
      f.sasPrograde ||
      f.sasClimb ||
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
    if (!f.node && !(looks && climbs && foresee(f) > 0)) return [];
    this.off = false;
    return ["joy_back"];
  }
}
