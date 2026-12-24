/** Meeting other ships: near enough to matter, touched, struck. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { PHYSICS_WARP_MAX } from "../config";
import { takes } from "./difficulty";
import { MassProps } from "./massprops";
import { type Rigid } from "./contact";
import { type Me, radiusOf, type Bump } from "./crowd";
import { stillOn, joint, hanging } from "./knock";
import { judge, type Hit } from "./impact";
import { isAdrift } from "../vessel/craft";
import { bursts, cracks } from "./boom";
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
  | "alarm"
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
  | "splitAt"
  | "broken"
  | "wear"
  | "strength"
  | "pad"
  | "massProps"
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
      thrusting: this.ship.thrusting || this.ship.rcs.rcsTranslating,
    });
  }
  /** A blow from another ship, a piece or a wall (name). False: it is destroyed. */
  struck = (hit: Hit, name: string): boolean => {
    const def = this.ship.def;
    if (isAdrift(def.parts[0]?.def)) return true;
    if (this.ship.survival) {
      if (hit.speed < 0.5) return true;
      this.ship.realTime();
      this.ship.say(`Bumped into ${name} at ${hit.speed.toFixed(1)} m/s`);
      return true;
    }
    const verdicts = judge(
      {
        def,
        stage: this.ship.stageIdx,
        gear: this.ship.gear,
        fitted: (i) => this.ship.fitted(i),
        prop: this.ship.prop,
      },
      hit,
    );
    // A graze to the ship can still be a blow to a light part.
    if (hit.speed < 0.5 && verdicts.every((r) => r.what === "bump"))
      return true;
    // A bump is told at the ship's speed; a part that gives, at its own.
    const told = verdicts[0].what === "bump" ? hit.speed : verdicts[0].speed;
    const at = `${told.toFixed(1)} m/s`;
    this.ship.realTime();
    for (const r of verdicts) {
      const burst = bursts(def, this.ship.prop, r.part, r.speed, r.safe);
      const cut =
        r.what === "split"
          ? joint(def, r.part, (i) => this.ship.fitted(i))
          : -1;
      // It can't come apart there with somebody aboard what would leave, or held to another ship: it is smashed.
      const held =
        cut >= 0 &&
        (!!this.ship.docked.dock ||
          this.ship.crew.aboard.some((p) => hanging(def, cut).has(p.part)));
      if (!burst && !held && r.what !== "destroy") continue;
      this.ship.mode = "destroyed";
      const speed = `${r.speed.toFixed(1)} m/s`;
      const why = burst
        ? `a tank burst, hit by ${name} at ${speed}`
        : `run into ${name} at ${speed}`;
      this.ship.say(`Vessel destroyed: ${why}. Backspace to reset.`);
      this.ship.emit({ type: "destroyed", reason: why });
      return false;
    }
    // One message for the whole blow.
    const said: string[] = [];
    const off: number[] = [];
    const smashed: number[] = [];
    // What comes off goes before anything further in is done.
    const tear = () => {
      const whole = off.splice(0);
      const bits = smashed.splice(0);
      if (whole.length) said.push(`${this.tear(whole)} torn off`);
      if (!bits.length) return;
      const { crowd, body, t } = this.ship;
      const had = new Set(crowd.loose.at(body, t));
      said.push(`${this.tear(bits)} smashed to bits`);
      for (const p of crowd.loose.at(body, t))
        if (!had.has(p)) crowd.loose.chaff(p);
    };
    let split = false;
    for (const r of verdicts) {
      const { part, speed } = r;
      if (r.what === "off") {
        if (!this.ship.lost.has(part)) (r.shatter ? smashed : off).push(part);
        continue;
      }
      tear();
      if (r.what === "split") {
        split = true;
        if (
          this.ship.t - this.ship.splitAt > 2 ||
          this.ship.t < this.ship.splitAt
        ) {
          this.ship.splitAt = this.ship.t;
          said.push("broken in two");
          this.ship.emit({
            type: "split",
            part: joint(def, part, (i) => this.ship.fitted(i)),
          });
        }
      } else if (
        cracks(def, this.ship.prop, part, speed, r.safe) &&
        !this.ship.broken.has(part)
      ) {
        said.push(`${this.ship.wear.damage([part])} cracked, and venting`);
      } else if (r.what === "snap" && !this.ship.broken.has(part)) {
        said.push(`${this.ship.wear.damage([part])} broken`);
      } else if (r.what === "dent") {
        this.ship.strength = Math.max(0.4, this.ship.strength - 0.15);
        this.ship.alarm("damage", "damage:hull", "Hull dented");
        const jarred = this.ship.wear.jar(0.6, part);
        said.push(
          `hull dented (airframe at ${Math.round(this.ship.strength * 100)}%)${jarred ? `, ${jarred} broken` : ""}`,
        );
      }
    }
    tear();
    if (said.length) this.ship.say(`Hit ${name} at ${at}: ${said.join(", ")}`);
    else if (!split) this.ship.say(`Bumped into ${name} at ${at}`);
    // Hard enough to jolt them out of an open seat (the ship's speed, not the part's).
    if (hit.speed > takes(3))
      this.ship.crew.throwClear(Math.min(8, hit.speed * 0.6));
    return true;
  };
  /** These leave the ship. Their names. */
  private tear(parts: number[]) {
    this.ship.emit({ type: "tornOff", parts });
    return this.ship.wear.breakOff(parts).join(", ");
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
      (!crowd.size && !crowd.statics.may(body.id)) ||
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
    );
  }
  shaped = "";
  touched: { t: number; calm: number } | null = null; // since when, and how long it has hardly moved
  quiet = false; // gone back to: what it touches already is no touchdown
  steady = 0; // s left of steadying it on its legs
  off = 0; // s since it was clear of the ground
  legsIn: Record<number, number> = {}; // m each leg is pressed in, by part; kept while it stands
}
