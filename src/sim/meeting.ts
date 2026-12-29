/** Meeting other ships: near enough to matter, touched, struck. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { PHYSICS_WARP_MAX } from "../config";
import { takes } from "./difficulty";
import { MassProps } from "./massprops";
import { type Rigid } from "./contact";
import { type Me, radiusOf, type Bump } from "./crowd";
import { stillOn } from "./knock";
import { type Hit } from "./impact";
import { plainly } from "../vessel/breaking";
import { isAdrift } from "../vessel/craft";
import { qRotate, Vec3, add, qmul, scale } from "./vec";
import { conj } from "./turning";
import { atWorld, qAtWorld } from "./axis";
import { surfaceVelocity } from "./bodies";
import { propagate } from "./kepler";
import type { Flight } from "./flight";

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "mode"
  | "altitude"
  | "body"
  | "thrusting"
  | "rcs"
  | "def"
  | "stageIdx"
  | "lost"
  | "hulls"
  | "gear"
  | "survival"
  | "realTime"
  | "say"
  | "fitted"
  | "prop"
  | "docked"
  | "crew"
  | "emit"
  | "t"
  | "broken"
  | "wear"
  | "wheels"
  | "pad"
  | "massProps"
  | "aboard"
  | "rigid"
  | "crowd"
  | "leaveRest"
  | "v"
  | "w"
  | "q"
  | "bottomAt"
  | "pf"
  | "qpf"
  | "warp"
  | "warpTarget"
  | "effWarp"
  | "r"
>;

/** Near another ship: when it matters, whether the two touch, and what a blow does. One piece of a `Flight` (`flight.meeting`). */
export class Meeting {
  constructor(private readonly ship: Ship) {}
  /** Some ship is close enough to be simulated with: small steps, no rails, little warp. */
  engaged = false;
  /** It coasts in space, and is only simulated because another ship is close: left alone it stays on its orbit, so that is how it is saved and told to others. */
  get drifts() {
    return (
      this.ship.mode === "flight" &&
      this.ship.altitude > this.ship.body.railsFloor &&
      !this.ship.thrusting &&
      !this.ship.rcs.rcsTranslating
    );
  }
  /** It as the crowd sees it. asleep: it is where it is, whatever touches it. */
  me(mp: MassProps, b: Rigid, asleep: boolean): Me {
    const on = stillOn(this.ship.def, this.ship.stageIdx, this.ship.lost);
    return Object.assign(b, {
      invM: asleep ? 0 : 1 / b.m,
      mid: mp.com,
      hulls: this.ship.hulls,
      radius: radiusOf(this.ship.hulls, mp.com, on),
      on,
      def: this.ship.def,
      stage: this.ship.stageIdx,
      gear: this.ship.gear,
      aboard: () => this.ship.aboard(),
      seats: () => this.ship.crew.aboard.map((c) => c.part),
      thrusting: this.ship.thrusting || this.ship.rcs.rcsTranslating,
    });
  }
  /** A blow from another ship, a piece or a wall (name). False: it is destroyed. */
  struck = (hit: Hit, name: string, quiet?: boolean): boolean => {
    const def = this.ship.def;
    if (isAdrift(def.parts[0]?.def)) return true;
    // (a blast strikes group after group: this one may have left with an earlier)
    if (hit.blast && hit.part >= 0 && !this.ship.fitted(hit.part)) return true;
    if (this.ship.survival) {
      if (hit.speed < 0.5) return true;
      this.ship.realTime();
      if (!quiet)
        this.ship.say(`Bumped into ${name} at ${hit.speed.toFixed(1)} m/s`);
      return true;
    }
    // One message for the whole blow (wear.ts).
    const { wear } = this.ship;
    const at = (v: number) => `${v.toFixed(1)} m/s`;
    if (hit.speed >= 0.5) this.ship.realTime();
    const { got, told } = wear.ram(
      hit,
      `${name === "the blast" ? "Caught by" : "Hit"} ${name}`,
      (v, burst) =>
        burst
          ? `a tank burst, hit by ${name} at ${at(v)}`
          : `run into ${name} at ${at(v)}`,
    );
    if (got === Infinity) return false;
    if (got !== null) hit.gave = got;
    // (what has just come off it rolls about under it: not worth talking over the rest for)
    if (
      !told &&
      !wear.said &&
      hit.speed >= 0.5 &&
      !name.startsWith("a torn-off") &&
      !quiet
    )
      this.ship.say(`Bumped into ${name} at ${at(hit.speed)}`);
    return true;
  };
  /**
   * The server's word on what another player's ship (by) did to this one, as both games told it: whatever of that this
   * game hasn't done yet is done now.
   */
  harmed(parts: number[], gone: boolean, by: string) {
    if (this.ship.mode === "destroyed") return;
    if (gone) {
      const why = `run into ${by}`;
      this.ship.mode = "destroyed";
      this.ship.say(`Vessel destroyed: ${why}. Backspace to reset.`);
      this.ship.emit({ type: "destroyed", reason: why });
      return;
    }
    const off = parts.filter(
      (i) => i < this.ship.def.parts.length && this.ship.fitted(i),
    );
    if (off.length) this.ship.say(`Hit by ${by}: ${this.tear(off)} torn off`);
  }
  /** These leave the ship. Their names. */
  private tear(parts: number[]) {
    this.ship.emit({ type: "tornOff", parts });
    return [...new Set(this.ship.wear.breakOff(parts).map(plainly))].join(", ");
  }
  /** Another player's browser says it ran into this ship. */
  bumped(b: Bump) {
    if (
      this.ship.mode === "destroyed" ||
      this.ship.pad?.held ||
      this.ship.docked.dock
    )
      return;
    const as = () => {
      const mp = this.ship.massProps();
      return this.me(mp, this.ship.rigid(mp), false);
    };
    let moved: Me | null = null;
    this.ship.crowd.bumped(as(), b, this.ship.t, this.struck, () => {
      if (this.ship.mode === "landed") {
        this.ship.mode = "flight";
        this.ship.leaveRest();
        this.quiet = true;
      } else if (this.ship.mode === "rails") this.ship.mode = "flight";
      return (moved = as());
    });
    const me = moved as Me | null;
    if (me) {
      this.ship.v = me.v;
      this.ship.w = qRotate(conj(this.ship.q), me.w);
    }
  }
  /** s until a ship is near enough to matter, at most dt. */
  meets(dt: number): number {
    const { crowd, body } = this.ship;
    if (
      (!crowd.size &&
        !crowd.statics.may(body.id) &&
        !crowd.ending(this.ship.t)) ||
      !this.ship.hulls.length ||
      this.ship.mode === "destroyed"
    )
      return dt;
    const mp = this.ship.massProps();
    const c: Vec3 = [
      mp.com[0],
      mp.com[1] - this.ship.bottomAt(this.ship.stageIdx),
      mp.com[2],
    ];
    const me = (s: number): { com: Vec3; v: Vec3 } => {
      if (this.ship.mode === "landed") {
        const r = atWorld(this.ship.body, this.ship.t + s, this.ship.pf);
        return {
          com: add(
            r,
            qRotate(
              qmul(qAtWorld(this.ship.body, this.ship.t + s), this.ship.qpf),
              c,
            ),
          ),
          v: surfaceVelocity(this.ship.body, r),
        };
      }
      const at =
        this.ship.mode === "rails"
          ? propagate(this.ship.r, this.ship.v, s, this.ship.body.mu)
          : { r: add(this.ship.r, scale(this.ship.v, s)), v: this.ship.v };
      return { com: add(at.r, qRotate(this.ship.q, c)), v: at.v };
    };
    const moving =
      this.ship.mode === "flight" ||
      this.ship.thrusting ||
      this.ship.rcs.rcsTranslating;
    return this.ship.crowd.meets(
      this.ship.body.id,
      this.ship.t,
      dt,
      radiusOf(
        this.ship.hulls,
        mp.com,
        stillOn(this.ship.def, this.ship.stageIdx, this.ship.lost),
      ),
      me,
      moving,
      // Warping: debris never holds it back (the same test as advance's).
      this.ship.warp > PHYSICS_WARP_MAX || this.ship.warpTarget !== null,
      this.ship.effWarp > PHYSICS_WARP_MAX,
    );
  }
  shaped = "";
  /** Since when, how long it has hardly moved, and whether it has counted as a touchdown. */
  touched: { t: number; calm: number; told?: boolean } | null = null;
  quiet = false; // gone back to: what it touches already is no touchdown
  steady = 0; // s left of steadying it on its legs
  off = 0; // s since it was clear of the ground
  legsIn: Record<number, number> = {}; // m each leg is pressed in, by part; kept while it stands
}
