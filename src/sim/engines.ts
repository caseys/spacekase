/** The engines: which burn, how hard, their modes and limits, and the throttle that holds a height. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import {
  CEngine,
  burns,
  Compiled,
  engineMdot,
  heldTo,
  shareOf,
  inMode,
} from "../vessel/craft";
import { haveShip } from "./shipStore";
import { partDef } from "../vessel/catalog";
import { misfed } from "../vessel/fuelCheck";
import { wrongFuel } from "../vessel/feed";
import { blows } from "./boom";
import { FUMES } from "./limits";
import { G0 } from "../config";
import { len, scale, dot, Vec3, sub, add } from "./vec";
import { modeOf } from "../modules/buttons";
import { ownThrottle } from "../modules/tuning";
import { AIR_OUT } from "../vessel/engineAir";
import { leanFor } from "./turning";
import { faulted, numberOr } from "./values";
import type { Flight } from "./flight";
import type { CutOrder, FlightSave } from "./protocol";

/** s between a decoupler letting go and the engines of that staging lighting: what was dropped is clear of the nozzle by then. */
export const STAGE_GAP = 0.3;
/** Hot staging: s the engines of the staging burn, with the stage below still on, before its decoupler lets go. */
const HOT_LEAD = 0.6;
/** The share of its push at home above which an engine that changes by itself goes back to the air. */
const AIR_BACK = 0.25;
/** s the air has to be too thin for: a gust or a skid isn't it. */
const THIN_FOR = 2;
/** At full throttle with the nose up, m/s of climb (or its worth in speed) below which a plane is as high as its jets take it. */
const TOP_OUT = 22;
/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "rcsProp"
  | "stores"
  | "tanks"
  | "def"
  | "stageIdx"
  | "prop"
  | "works"
  | "power"
  | "breathing"
  | "say"
  | "input"
  | "pilot"
  | "mode"
  | "grounded"
  | "meeting"
  | "r"
  | "v"
  | "body"
  | "nose"
  | "mass"
  | "thrustDv"
  | "thrustForce"
  | "mods"
  | "airflow"
  | "t"
  | "wear"
  | "emit"
  | "realTime"
>;

/** The engines: which burn, their switches, limits and modes, and the throttle that is held for them. One piece of a `Flight` (`flight.engines`). */
export class Engines {
  constructor(private readonly ship: Ship) {}
  /** Lit, attached, fuelled and not switched off: running if it had power. */
  /** Something to burn: of its stage's, or of the ship's own propellant. */
  private stocked(e: CEngine) {
    return e.ship
      ? !e.starved && haveShip(e.ship, this.ship.rcsProp, this.ship.stores)
      : this.ship.tanks.fueled(
          this.ship.def,
          e,
          this.ship.stageIdx,
          this.ship.prop,
        );
  }
  /** It is there, whole, and no mod's fault holds it. */
  private sound(e: CEngine) {
    return (
      this.ship.works(e.part) && !faulted(this.ship.def.parts, e.part, "engine")
    );
  }
  litOn(e: CEngine) {
    return (
      this.fired(e) &&
      this.sound(e) &&
      (!burns(e) || this.stocked(e)) &&
      !this.engOff.has(e.part)
    );
  }
  /** The staging whose engines light before its decoupler lets go (hot staging): -1 none. And when it lets go. */
  early = -1;
  hotAt?: number;
  /**
   * Staging k is asked for (flight.ts fireStage). True: it is a hot one that starts now, engines first; the flight comes back
   * with `now` when hotAt has come. Not on the ground, where nothing is dropped to get clear of.
   */
  staging(k: number, now: boolean, flying: boolean, t: number) {
    const hot =
      !now &&
      flying &&
      this.ship.def.hot[k] &&
      this.engs.some((e) => e.stage === k);
    this.early = hot ? k : -1;
    this.hotAt = hot ? t + numberOr("hotStageLead", HOT_LEAD) : undefined;
    return hot;
  }
  /** Staging k has let go of what it drops: its engines wait for that to get clear (a hot one has them lit). Says whether any light now. */
  staged(k: number, now: boolean, flying: boolean, t: number) {
    const lights = !now && this.engs.some((e) => e.stage === k);
    if (lights && flying && this.ship.def.detaches[k])
      this.wait(k, t + numberOr("stageGap", STAGE_GAP));
    return lights;
  }
  /** Stagings whose engines wait for what was dropped to get clear: until when, by event. */
  private waits = new Map<number, number>();
  /** The engines of this staging light only at this time. */
  wait(stage: number, until: number) {
    this.waits.set(stage, until);
  }
  /** The flight starts anew, or goes on as another ship: no staging is under way, and nothing is left of what the last one's engines were at. */
  reset() {
    this.early = -1;
    this.hotAt = undefined;
    this.waits.clear();
    this.told.clear();
    this.thin.clear();
    this.energy = NaN;
    this.gain = 0;
    this.soon = false;
    this.holdThr = this.holdErr = 0;
    this.holdAlt = null;
    this.left = false;
    this.cut = null;
  }
  /** It has been off the ground since it was launched. */
  private left = false;
  /** Before launch: it stands where it was put, and nothing has been fired. */
  get unflown() {
    const { grounded, stageIdx } = this.ship;
    return grounded && stageIdx === 0 && !this.left;
  }
  /** Whether it has left the ground, and a staging under way: in s from now, so that it goes on the same wherever the clock is put. */
  saveStaging(): Pick<FlightSave, "staging" | "left"> {
    const { t } = this.ship;
    const waits = [...this.waits]
      .filter(([, until]) => until > t)
      .map(([k, until]): [number, number] => [k, until - t]);
    const hot = this.hotAt !== undefined;
    const left = this.left ? { left: true as const } : {};
    if (!hot && !waits.length) return left;
    return {
      ...left,
      staging: {
        of: this.ship.def.parts.length,
        ...(hot && { hot: Math.max(0, this.hotAt! - t) }),
        ...(waits.length && { waits }),
      },
    };
  }
  restoreStaging({ staging: s, left }: FlightSave) {
    this.left = !!left;
    const { t, stageIdx, def } = this.ship;
    if (s?.of !== def.parts.length) return;
    if (s.hot !== undefined && stageIdx < def.nStages) {
      this.early = stageIdx;
      this.hotAt = t + s.hot;
    }
    for (const [k, left] of s.waits ?? []) this.waits.set(k, t + left);
  }
  /** Its staging has been fired, and it may light: not while it waits for what was dropped, and already while a hot staging brings it up. */
  private fired(e: CEngine) {
    if (e.stage < 0) return false;
    if (e.stage === this.early) return true;
    if (e.stage >= this.ship.stageIdx) return false;
    const until = this.waits.get(e.stage);
    if (until === undefined) return true;
    if (until > this.ship.t) return false;
    this.waits.delete(e.stage);
    return true;
  }
  /** Lit, attached and fuelled. */
  burning(e: CEngine) {
    return (
      this.fired(e) &&
      this.sound(e) &&
      (!burns(e) || this.stocked(e)) &&
      this.fed(e)
    );
  }
  /** An electric engine needs a battery with something in it. */
  runs(part: number) {
    return this.engs.some((e) => e.part === part && this.burning(e));
  }
  fed(e: CEngine) {
    return (
      !e.watts ||
      (!this.ship.power.unpowered &&
        this.ship.power.powerLevel < 2 &&
        this.ship.power.powerCap() > 0 &&
        this.ship.power.charge > 0)
    );
  }
  /** Per-engine settings from the part menu (by part index): switched off, a thrust limit, and which mode (the number in its own list). Never changed in place: whatever goes by one makes it anew when it is another (engs; switches.ts report). */
  engOff = new Set<number>();
  engLimit = new Map<number, number>();
  /** The lower end of each limit that has one, by part (vessel/craft.ts shareOf). */
  engLeast = new Map<number, number>();
  engMode = new Map<number, number>();
  /** How often each has been lit, by part: only those with a number of starts. */
  used = new Map<number, number>();
  /** It is out, and has no start left to be lit with. */
  spent(e: CEngine) {
    return (
      e.starts !== undefined &&
      (this.used.get(e.part) ?? 0) >= e.starts &&
      !this.ship.breathing.spun.get(e.part)
    );
  }
  /** It has been lit since it was last full and is out now: it can be given its starts back. */
  primable(e: CEngine) {
    return (
      e.starts !== undefined &&
      !!this.used.get(e.part) &&
      !this.ship.breathing.spun.get(e.part)
    );
  }
  reprime(part: number) {
    this.used.delete(part);
    this.told.delete(part);
  }
  /** Out of starts, and told so. */
  private told = new Set<number>();
  /** It goes from standing still to running: one start less. */
  light(e: CEngine) {
    if (e.starts === undefined) return;
    this.told.delete(e.part);
    this.used.set(e.part, (this.used.get(e.part) ?? 0) + 1);
  }
  /** Asked for what it can't do, by default to run with no start left: said once. */
  refuse(e: CEngine, why = "no starts left") {
    if (this.told.has(e.part)) return;
    this.told.add(e.part);
    this.ship.say(`${partDef(this.ship.def.parts[e.part].def).short}: ${why}`);
  }
  /** A reactor that stops from this share of its thrust lets propellant through till it is cool: gone at once, and it doesn't push. */
  cool(e: CEngine, from: number) {
    if (!e.nuclear || !this.isLit(e) || !this.stocked(e)) return;
    this.ship.tanks.burn(
      this.ship.def,
      e,
      this.ship.stageIdx,
      this.ship.prop,
      engineMdot(e) * e.nuclear.cool * from,
    );
  }
  /** The used starts as saved: [part, times lit, 1 if it is running]. */
  saveStarts(): [number, number, number][] {
    return [...this.used].map(([i, n]) => [
      i,
      n,
      this.ship.breathing.spun.get(i) ? 1 : 0,
    ]);
  }
  restoreStarts(s: [number, number, number][] | undefined, parts: number) {
    const all = (s ?? []).filter(([i]) => i < parts);
    this.used = new Map(all.map(([i, n]) => [i, n]));
    this.told.clear();
    // Running on its last start: it goes on.
    for (const [i, , lit] of all) if (lit) this.ship.breathing.spun.set(i, 1);
  }
  /** The engines as they are run now: each in the mode chosen (the one it was built in if none). */
  private engsMade: {
    def: Compiled;
    modes: Map<number, number>;
    list: CEngine[];
  } | null = null;
  /** The ship itself has changed (its stages, what feeds what): one in another mode is a copy with those in it. */
  remake() {
    this.engsMade = null;
  }
  get engs(): CEngine[] {
    const m = this.engsMade;
    if (m?.def !== this.ship.def || m.modes !== this.engMode) {
      this.engsMade = {
        def: this.ship.def,
        modes: this.engMode,
        list: this.ship.def.engines.map((e) =>
          e.modes && this.engMode.has(e.part)
            ? inMode(e, this.engMode.get(e.part)!)
            : e,
        ),
      };
    }
    return this.engsMade!.list;
  }
  /** By part, where the pilot has said so since: whether it changes by itself. */
  auto = new Map<number, boolean>();
  changes = (e: CEngine) => this.auto.get(e.part) ?? !!e.auto;
  private thin = new Map<number, number>();
  /** Height and speed as one height, m, and how fast that grows, m/s, evened out over some seconds. */
  private energy = NaN;
  private gain = 0;
  private soon = false;
  /** The engine in its mode that breathes air, or in the one that doesn't, if it has both. */
  private bothWays(e: CEngine) {
    const air = e.modes?.findIndex((m) => m.air) ?? -1;
    const none = e.modes?.findIndex((m) => !m.air) ?? -1;
    return air < 0 || none < 0
      ? null
      : { jet: inMode(e, air), rocket: inMode(e, none) };
  }
  /** Those that change by themselves: to the rocket when the air is too thin, the jet has no fuel or takes the plane no higher, and back when they are idle and the air will do. */
  change(dt: number) {
    if (!this.engs.some((e) => e.modes)) return;
    const v = this.ship.airflow.overAir();
    const g = this.ship.body.mu / dot(this.ship.r, this.ship.r);
    const now = len(this.ship.r) + dot(v, v) / (2 * g);
    const rate = (now - this.energy) / dt;
    // A jump (just put here, or just lit) starts it again, from more than enough.
    this.gain =
      Math.abs(rate) < 2000
        ? this.gain + (rate - this.gain) * Math.min(1, dt / 3)
        : 100;
    this.energy = now;
    const nose = dot(this.ship.nose, this.ship.r) / len(this.ship.r);
    const pushing =
      this.throttle > 0.99 && nose > 0.12 && this.ship.mode === "flight";
    for (const e of this.engs) {
      const both = this.changes(e) && this.isLit(e) && this.bothWays(e);
      if (!both) continue;
      const { jet, rocket } = both;
      const share = this.stocked(jet) ? this.ship.breathing.breath(jet) : 0;
      const out =
        !!e.air &&
        (share < AIR_OUT || (pushing && this.gain < TOP_OUT && share < 0.6)) &&
        this.stocked(rocket);
      this.soon =
        !!e.air &&
        (share < 2 * AIR_OUT ||
          (pushing && this.gain < 2 * TOP_OUT && share < 0.6));
      const for_ = out ? (this.thin.get(e.part) ?? 0) + dt : 0;
      this.thin.set(e.part, for_);
      if (for_ > THIN_FOR) this.shift(e.part, rocket.mode!);
      else if (!e.air && share > AIR_BACK && this.throttle <= 0)
        this.shift(e.part, jet.mode!);
    }
  }
  private isLit(e: CEngine) {
    return this.fired(e) && this.sound(e);
  }
  /** Those that have burned what they take, by part. */
  burned = new Set<number>();
  /** One that is first lit on what it doesn't burn (feed.ts wrongFuel) explodes, on the pad too: it goes, with all that hangs on it. One that has burned its own only goes out. */
  misfire() {
    const s = this.ship;
    if (!s.grounded && s.meeting.off > 2) this.left = true;
    for (const e of this.engs) {
      if (!burns(e) || !(this.asked(e) > 0) || !this.isLit(e)) continue;
      if (this.burned.has(e.part) || !this.fed(e)) continue;
      if (e.air && s.breathing.breath(e) <= 0) continue; // (no air: it doesn't light)
      if (this.stocked(e)) {
        this.burned.add(e.part);
        continue;
      }
      const free = s.tanks.freeNow(s.def, s.prop);
      const wrong = misfed(s.def, e, s.stageIdx, free);
      if (!wrong) continue;
      // What goes off: a second of what it was fed, at the throttle asked, and enough to go off at all, as a battery is (boom.ts volatile; the piece's blast is the crowd's, FUSE after).
      const [pool] = wrongFuel(s.def, e, s.stageIdx, free);
      const fed = blows(
        s.def.pools[pool].fuel,
        (this.asked(e) * e.thrustVac) / (e.ispVac * G0),
      );
      const kg = fed > 0 ? Math.max(FUMES + 10, fed) : 0;
      const why = `${partDef(s.def.parts[e.part].def).short} exploded: ${wrong}`;
      // (with somebody's seat on it the ship parts there, or holds: the engine itself is gone all the same)
      const off = s.wear.comesAway(e.part, why);
      const parts = off?.length ? off : [e.part];
      s.realTime();
      s.emit({ type: "tornOff", parts });
      s.wear.breakOff(parts, { part: e.part, kg });
      s.say(why);
    }
  }
  /** What the air gives the first of the lit engines that can also run without it. */
  airPush() {
    for (const e of this.engs) {
      const both = this.isLit(e) && this.bothWays(e);
      if (both)
        return {
          share: this.ship.breathing.breath(both.jet),
          air: !!e.air,
          auto: this.changes(e),
          soon: this.changes(e) && this.soon,
        };
    }
    return undefined;
  }
  /** Run an engine in another of its modes, and leave it there; k -1: it changes by itself. */
  setMode(part: number, k: number) {
    this.auto = new Map(this.auto).set(part, k === -1);
    if (k !== -1) this.shift(part, k);
  }
  /** The mode of this name, if it has one such. */
  runAs(part: number, id: unknown) {
    const e = this.engs.find((x) => x.part === part);
    const k = modeOf(e?.modes, id, 0);
    if (k >= 0) this.setMode(part, k);
  }
  private shift(part: number, k: number) {
    const e = this.ship.def.engines.find((x) => x.part === part);
    if (!e?.modes?.[k] || !Number.isInteger(k)) return;
    if (
      this.engMode.get(part) === k ||
      (!this.engMode.has(part) && e.mode === k)
    )
      return;
    this.engMode = new Map(this.engMode).set(part, k); // a new map: engs is made again
    this.ship.breathing.spun.delete(part); // it starts from nothing in it
    this.ship.say(
      `${partDef(this.ship.def.parts[part].def).short}: ${e.modes[k].name}`,
    );
  }
  /** The order to cut them after so many m/s, and whether that is done. */
  private cut: (CutOrder & { done: boolean }) | null = null;
  cutAfter(order: CutOrder | null) {
    const was = this.cut;
    // (what the page has said of the throttle since the cut was said before it knew)
    if (was?.done && was.n !== order?.n) this.letGo();
    this.cut = order && { ...order, done: !!was?.done && was.n === order.n };
  }
  /** The throttle at zero, and no height held with it. */
  private letGo() {
    for (const i of [this.ship.input, this.ship.pilot]) {
      i.throttle = 0;
      i.hold = null;
    }
  }
  /** Of a step of h s, as much as there is till the cut that is ordered: the step after that begins with them out. burns: kg/s that the step takes off the ship's mass. */
  toCut(h: number, burns: () => number) {
    const c = this.cut;
    if (!c || c.done) return h;
    const given = sub(this.ship.thrustDv, c.from);
    if (len(given) > c.dv - 1e-5) {
      c.done = true;
      this.letGo();
      // Those that build up go by how far up they are, which is looked at once a tick: these are out now.
      for (const e of this.engs) {
        const at = this.ship.breathing.spun.get(e.part);
        if (e.air || !at || this.asked(e) > 0) continue;
        this.cool(e, at);
        this.ship.breathing.spun.set(e.part, 0);
      }
      return h;
    }
    const F = this.ship.thrustForce();
    const push = len(F);
    if (push <= 0) return h;
    // m/s more, the way it pushes now, until all of it together is as much as was ordered.
    const on = dot(given, F) / push;
    const more = Math.sqrt(on * on + c.dv * c.dv - dot(given, given)) - on;
    return Math.min(h, (more * this.ship.mass) / (push + (more * burns()) / 2));
  }
  /** A cut is ordered and not yet made: a burn that has its end. */
  get planned() {
    return !!this.cut && !this.cut.done;
  }
  /** Cut as ordered: they stay out, whatever the pilot's throttle says till the order is another. */
  get isCut() {
    return !!this.cut?.done;
  }
  get throttle() {
    if (this.isCut) return 0;
    return this.ship.input.hold === null
      ? this.ship.input.throttle
      : this.holdThr;
  }
  private holdThr = 0;
  private holdErr = 0; // integral: makes up for drag and anything else not modelled
  private holdAlt: number | null = null; // the height being kept, once the climb rate has settled at 0
  /**
   * Altitude hold: the throttle whose vertical thrust cancels gravity (less what the sideways speed
   * already carries) and brings the climb rate to the one asked for. It only works the throttle:
   * the nose has to point up (SAS radial out), and it can't push down, only let gravity do it.
   */
  updateHold(h: number) {
    const want = this.ship.input.hold;
    if (want === null) {
      this.holdErr = 0;
      this.holdAlt = null;
      this.holdThr = this.ship.input.throttle;
      return;
    }
    // Standing on the ground and not asked to climb: engines idle.
    if (this.ship.mode === "landed" && want <= 0) {
      this.holdThr = 0;
      this.holdErr = 0;
      this.holdAlt = null;
      return;
    }
    const rl = len(this.ship.r);
    const up = scale(this.ship.r, 1 / rl);
    const vs = dot(this.ship.v, up);
    let rate = want;
    if (want !== 0) this.holdAlt = null;
    else {
      if (this.holdAlt === null && Math.abs(vs) < 0.3) this.holdAlt = rl;
      if (this.holdAlt !== null)
        rate = Math.max(-2, Math.min(2, 0.4 * (this.holdAlt - rl)));
    }
    const err = rate - vs;
    const weight =
      this.ship.body.mu / (rl * rl) -
      (dot(this.ship.v, this.ship.v) - vs * vs) / rl;
    const { fixed, full, least } = this.thrustRange();
    const lift = dot(this.ship.nose, up);
    const need =
      lift > 0.17
        ? (this.ship.mass *
            (weight +
              1.5 * err +
              this.holdErr +
              (this.ship.input.holdPush ?? 0))) /
          lift
        : 0;
    const thr = full > 0 ? (need - fixed) / full : 0;
    // Below what the engines can go down to, they stay there, and are cut only once it climbs too fast: each cut costs a start.
    const to =
      thr >= least
        ? Math.max(0, Math.min(1, thr))
        : this.holdThr > 0 && err > -3
          ? least
          : 0;
    // Only while the throttle has room to act: otherwise the error would wind up and overshoot.
    if (thr === to)
      this.holdErr = Math.max(-3, Math.min(3, this.holdErr + 0.4 * err * h));
    this.holdThr += Math.max(-4 * h, Math.min(4 * h, to - this.holdThr));
  }
  /** Thrust of the lit engines, N: what can't be throttled (solids), and the rest wide open. least: the throttle below which some stay at their lowest. */
  private thrustRange() {
    let fixed = 0;
    let full = 0;
    let least = 0;
    for (const e of this.engs) {
      if (!this.burning(e) || this.engOff.has(e.part) || this.spent(e))
        continue;
      const limit = this.engLimit.get(e.part) ?? 1;
      const floor = this.floorOf(e);
      const F = this.ship.breathing.engineThrust(e, heldTo(e, limit));
      const under =
        floor > 0 ? this.ship.breathing.engineThrust(e, heldTo(e, floor)) : 0;
      const own = e.throttleable
        ? ownThrottle(this.ship.mods.get(e.part))
        : undefined;
      if (own !== undefined) fixed += own > 0 ? under + (F - under) * own : 0;
      else if (e.throttleable) {
        // (a floor is there whenever it is lit: the throttle works what is above it, and it is lit however little is asked)
        fixed += under;
        full += floor > 0 ? Math.max(F - under, F / 1000) : F;
        if (F > 0)
          least = Math.max(
            least,
            floor > 0 ? 0.001 : 0,
            limit > floor
              ? Math.min(1, ((e.throttleMin ?? 0) - floor) / (limit - floor))
              : 0,
          );
      } else fixed += F;
    }
    return { fixed, full, least };
  }
  /**
   * Detranslate: up, leaning against the sideways speed over the ground so the thrust that holds the
   * altitude also brakes it. It leans no further than still leaves enough thrust to hold the ship up,
   * and less and less as it slows, so it comes upright as it stops.
   */
  brakeDir(): Vec3 {
    const rl = len(this.ship.r);
    const up = scale(this.ship.r, 1 / rl);
    const vs = this.ship.airflow.overAir();
    const side = sub(vs, scale(up, dot(vs, up)));
    const s = len(side);
    const { fixed, full } = this.thrustRange();
    const most = (fixed + full) / this.ship.mass;
    if (s < 0.02 || most <= 0) return up;
    const vUp = dot(this.ship.v, up);
    const weight = Math.max(
      0.3,
      this.ship.body.mu / (rl * rl) -
        (dot(this.ship.v, this.ship.v) - vUp * vUp) / rl,
    );
    const lean = leanFor(s, weight, most);
    return add(scale(up, Math.cos(lean)), scale(side, -Math.sin(lean) / s));
  }
  throttleOf(e: CEngine) {
    return e.air || e.spool
      ? (this.ship.breathing.spun.get(e.part) ?? 0)
      : this.asked(e);
  }
  /** What the pilot asks of it. */
  asked(e: CEngine) {
    return this.spent(e) ? 0 : this.wanted(e);
  }
  /** The same, whether or not it can still be lit. */
  wanted(e: CEngine) {
    if (this.engOff.has(e.part)) return 0;
    const own = e.throttleable
      ? (ownThrottle(this.ship.mods.get(e.part)) ?? this.throttle)
      : 1;
    return shareOf(e, own, this.floorOf(e), this.engLimit.get(e.part) ?? 1);
  }
  private floorOf(e: CEngine) {
    return e.throttleable
      ? Math.min(this.engLeast.get(e.part) ?? 0, this.engLimit.get(e.part) ?? 1)
      : 0;
  }
  /** What isn't given stays. */
  setEngine(part: number, on?: boolean, limit?: number, least?: number) {
    const e = this.engs.find((x) => x.part === part);
    if (!e) return;
    // A solid motor can't be shut down, and is made for its thrust: that is set before launch.
    if (!e.throttleable) {
      const lit = this.burned.has(part);
      if (lit || on === false)
        return this.refuse(e, "burns to the end once lit");
      if (!this.unflown)
        return this.refuse(e, "its thrust is set before launch");
    }
    if (on !== undefined) {
      const off = new Set(this.engOff);
      if (on) off.delete(part);
      else off.add(part);
      this.engOff = off;
    }
    if (limit !== undefined)
      this.engLimit = new Map(this.engLimit).set(
        part,
        Math.max(0, Math.min(1, limit)),
      );
    if (least !== undefined && e.throttleable)
      this.engLeast = new Map(this.engLeast).set(
        part,
        Math.max(0, Math.min(1, least)),
      );
  }

  /** Of the pools that have just run dry, those to tell of: of solid motors lit together only the last. */
  burnouts(e: CEngine, dry: number[]) {
    const { prop, def } = this.ship;
    const more = (o: CEngine) =>
      o.stage === e.stage &&
      def.pools[o.pool].part !== undefined &&
      prop[o.pool] > 0 &&
      this.burning(o);
    return dry.length &&
      def.pools[e.pool].part !== undefined &&
      this.engs.some(more)
      ? []
      : dry;
  }

  get engineLit() {
    return this.engs.some((e) => this.burning(e));
  }
}
