/** The engines: which burn, how hard, their modes and limits, and the throttle that holds a height. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import {
  CEngine,
  burns,
  Compiled,
  engineMdot,
  heldTo,
  inMode,
} from "../vessel/craft";
import { haveShip } from "./shipStore";
import { partDef } from "../vessel/catalog";
import { len, scale, dot, Vec3, sub, add } from "./vec";
import { ownThrottle } from "../modules/tuning";
import { AIR_OUT } from "../vessel/engineAir";
import { leanFor } from "./turning";
import { faulted } from "./values";
import type { Flight } from "./flight";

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
  | "mode"
  | "r"
  | "v"
  | "body"
  | "nose"
  | "mass"
  | "mods"
  | "airflow"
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
      e.stage >= 0 &&
      e.stage < this.ship.stageIdx &&
      this.sound(e) &&
      (!burns(e) || this.stocked(e)) &&
      !this.engOff.has(e.part)
    );
  }
  /** Lit, attached and fuelled. */
  burning(e: CEngine) {
    return (
      e.stage >= 0 &&
      e.stage < this.ship.stageIdx &&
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
  /** Per-engine settings from the part menu (by part index): switched off, a thrust limit, and which mode (the number in its own list). */
  engOff = new Set<number>();
  engLimit = new Map<number, number>();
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
  /** Asked to run with no start left: said once. */
  refuse(e: CEngine) {
    if (this.told.has(e.part)) return;
    this.told.add(e.part);
    this.ship.say(
      `${partDef(this.ship.def.parts[e.part].def).short}: no starts left`,
    );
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
  private changes = (e: CEngine) => this.auto.get(e.part) ?? !!e.auto;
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
    return e.stage >= 0 && e.stage < this.ship.stageIdx && this.sound(e);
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
    this.auto.set(part, k === -1);
    if (k !== -1) this.shift(part, k);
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
  get throttle() {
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
    const pr = this.ship.breathing.pressure;
    let fixed = 0;
    let full = 0;
    let least = 0;
    for (const e of this.engs) {
      if (!this.burning(e) || this.engOff.has(e.part) || this.spent(e))
        continue;
      const limit = this.engLimit.get(e.part) ?? 1;
      const F = this.ship.breathing.engineThrust(
        e,
        e.throttleable ? heldTo(e, limit) : 1,
        pr,
      );
      const own = e.throttleable
        ? ownThrottle(this.ship.mods.get(e.part))
        : undefined;
      if (own !== undefined) fixed += F * own;
      else if (e.throttleable) {
        full += F;
        if (F > 0)
          least = Math.max(least, Math.min(1, (e.throttleMin ?? 0) / limit));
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
    return e.throttleable
      ? heldTo(
          e,
          (ownThrottle(this.ship.mods.get(e.part)) ?? this.throttle) *
            (this.engLimit.get(e.part) ?? 1),
        )
      : 1;
  }
  setEngine(part: number, on: boolean, limit: number) {
    const e = this.engs.find((x) => x.part === part);
    if (!e) return;
    // A solid motor can't be shut down or throttled once lit.
    if (!e.throttleable)
      return this.ship.say("A solid motor burns to the end once lit");
    if (on) this.engOff.delete(part);
    else this.engOff.add(part);
    this.engLimit.set(part, Math.max(0, Math.min(1, limit)));
  }

  get engineLit() {
    return this.engs.some((e) => this.burning(e));
  }
}
