/** The air at the ship and through its engines: pressure, intakes, spinning up, thrust. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import {
  burnsIn,
  burnsLike,
  density,
  atmospheres,
  pressureRatio,
  Body,
} from "./bodies";
import {
  CEngine,
  CPart,
  burnShare,
  engineMdot,
  ispIn,
  orient,
} from "../vessel/craft";
import { HOME_AIR, along } from "../vessel/curve";
import { G0 } from "../config";
import { factor } from "./values";
import {
  airShare,
  buildUp,
  facing,
  intakeAir,
  toward,
} from "../vessel/engineAir";
import type { EngineAir } from "../vessel/catalog";
import { atBody, atWorld } from "./axis";
import { Vec3, conj, dot, len, qRotate } from "./vec";
import { noAir } from "./noAir";
import { partDef } from "../vessel/catalog";
import type { Flight } from "./flight";

/** m/s: below the first an intake takes air from any way, above the second only from ahead of its mouth. */
const SLOW = 30;
const FAST = 100;

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "altitude"
  | "body"
  | "prop"
  | "def"
  | "airflow"
  | "inWind"
  | "q"
  | "r"
  | "t"
  | "engines"
  | "say"
>;

/** The air around the ship, and the engines that live on it: intakes, and propellers' and turbines' spin. One piece of a `Flight` (`flight.breathing`). */
export class Breathing {
  constructor(private readonly ship: Ship) {}
  air(altitude = this.ship.altitude) {
    if (altitude === this.airAt && this.ship.body === this.airBody)
      return this.airNow;
    const rho = density(this.ship.body, altitude);
    if (altitude === this.ship.altitude) {
      this.airAt = altitude;
      this.airBody = this.ship.body;
      this.airNow = rho;
    }
    return rho;
  }
  /** The air worked out last at this altitude and body: asked for again and again in a step, it is read once. */
  airAt = NaN;
  private airBody: Body | null = null;
  private airNow = 0;
  /** How hard it presses, against home's at the sea. */
  get pressed() {
    return atmospheres(this.ship.body, this.ship.altitude, this.air());
  }
  /** Air pressure as a fraction of the body's sea level. */
  get pressure() {
    const { body, altitude } = this.ship;
    return pressureRatio(body, altitude, this.air());
  }
  share(e: CEngine) {
    return e.burn
      ? burnShare(
          e,
          this.ship.prop[e.pool] / (this.ship.def.pools[e.pool].cap || 1),
        )
      : 1;
  }
  engineThrust(e: CEngine, throttle: number) {
    return (
      (e.air
        ? e.thrustVac * throttle * this.share(e) * this.breath(e)
        : engineMdot(e) *
          throttle *
          this.share(e) *
          ispIn(e, this.pressed) *
          G0) * factor("thrust", this.ship.def.parts[e.part].def)
    );
  }
  /** What there is of air for such an engine, 1 as at home: of its oxygen, where it burns that. */
  private airFor(a: EngineAir) {
    const rho = this.air();
    return (a.oxygen ? burnsLike(this.ship.body, rho) : rho) / HOME_AIR;
  }
  /** How an engine that works by air does in this air at this speed, as a share of what it gives standing still at home. */
  breath(e: CEngine) {
    const a = e.air!;
    const rho = this.air();
    if (rho <= 0 || this.airFor(a) <= 0 || (a.oxygen && !this.breathes()))
      return 0;
    const share = airShare(a, this.ship.airflow.mach, this.airFor(a));
    return a.flow && share > 0 ? share * this.fed(e, share) : share;
  }
  /**
   * The share of the air it needs that an engine gets, its own push here being `share`: the intakes' air goes round by need,
   * among it and whatever else is lit.
   */
  private fed(e: CEngine, share: number) {
    const all = this.intakeFlow();
    if (all === Infinity) return 1;
    // (kg of ordinary air with as much in it for this engine)
    const got = (all * this.airFor(e.air!) * HOME_AIR) / this.air();
    const { mach } = this.ship.airflow;
    const { engines } = this.ship;
    let need = e.air!.flow! * share;
    for (const o of engines.engs)
      if (
        o.part !== e.part &&
        o.air?.flow &&
        engines.litOn(o) &&
        engines.fed(o)
      )
        need += o.air.flow * airShare(o.air, mach, this.airFor(o.air));
    return Math.min(1, got / need);
  }
  /** kg/s the open intakes take in. Infinity: one of them says no size, and is enough for all. */
  private intakeFlow() {
    const rho = this.air();
    let speed = -1;
    let mach = 0;
    let way: Vec3 | null = null; // the way it goes through the air, its own axes
    let sum = 0;
    for (const i of this.intakes) {
      if (!this.ship.inWind(i)) continue;
      const p = this.ship.def.parts[i];
      const intake = partDef(p.def).intake;
      if (typeof intake !== "object") return Infinity;
      if (speed < 0) {
        const v = qRotate(conj(this.ship.q), this.ship.airflow.overAir());
        speed = len(v);
        mach = this.ship.airflow.mach;
        if (speed > SLOW) way = v;
      }
      // Slow, the engine draws the air in from wherever it blows.
      const turned = way ? Math.min(1, (speed - SLOW) / (FAST - SLOW)) : 0;
      const cos = turned ? dot(this.mouth(p), way!) / speed : 1;
      sum +=
        intakeAir(intake.area, rho, speed, mach) *
        (1 - turned * (1 - facing(cos)));
    }
    return sum;
  }
  /** Which way each intake's mouth looks, the ship's axes. */
  private mouths = new WeakMap<CPart, Vec3>();
  private mouth(p: CPart) {
    let m = this.mouths.get(p);
    if (!m) this.mouths.set(p, (m = orient(p, [0, 1, 0])));
    return m;
  }
  /** An intake is open. */
  private breathes() {
    return this.intakes.some((i) => this.ship.inWind(i));
  }
  intakes: number[] = [];
  /** How far up each jet or propeller has spun, by part: 0 to 1, after the throttle. */
  spun = new Map<number, number>();
  fixedOf(v = this.ship.r) {
    return atBody(this.ship.body, this.ship.t, v);
  }
  worldOf(v: Vec3) {
    return atWorld(this.ship.body, this.ship.t, v);
  }
  spin(dt: number) {
    this.ship.engines.change(dt);
    this.ship.engines.misfire();
    for (const e of this.ship.engines.engs) {
      if (!e.air) {
        // A rocket takes a moment to build up, and stops at once. A jet that has been one starts from nothing.
        const to = this.ship.engines.burning(e)
          ? this.ship.engines.asked(e)
          : 0;
        const at = this.spun.get(e.part);
        if (to > 0 && !at) this.ship.engines.light(e);
        else if (at && !to) this.ship.engines.cool(e, at);
        else if (
          this.ship.engines.spent(e) &&
          this.ship.engines.burning(e) &&
          this.ship.engines.wanted(e) > 0
        )
          this.ship.engines.refuse(e);
        this.spun.set(e.part, buildUp(at ?? 0, to, dt, e.spool));
        continue;
      }
      const want =
        this.ship.engines.litOn(e) && this.ship.engines.fed(e)
          ? this.ship.engines.asked(e)
          : 0;
      const none = want > 0 && this.breath(e) <= 0;
      const to = none ? 0 : want;
      const at = this.spun.get(e.part) ?? 0;
      const most = e.air.spool ? dt / e.air.spool : 1;
      const now = toward(at, to, most);
      this.spun.set(e.part, now);
      if (none && !this.choked.has(e.part)) this.ship.say(this.whyNot(e));
      if (none) this.choked.add(e.part);
      else if (want > 0) this.choked.delete(e.part);
    }
  }
  /** Those that have been told they can't run here. */
  choked = new Set<number>();
  private whyNot(e: CEngine) {
    const name = partDef(this.ship.def.parts[e.part].def).short.toLowerCase();
    if (e.air!.flow && this.breathes() && this.intakeFlow() <= 0)
      return `The ${name}'s intake faces away from the wind`;
    return noAir(
      name,
      !!e.air!.oxygen,
      this.air() > 0,
      burnsIn(this.ship.body),
      this.breathes(),
      along(e.air!.mach, this.ship.airflow.mach) > 0,
    );
  }
}
