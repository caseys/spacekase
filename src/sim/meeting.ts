/** Meeting other ships: near enough to matter, touched, struck. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { PHYSICS_WARP_MAX } from "../config";
import { takes } from "./difficulty";
import { MassProps } from "./massprops";
import { type Rigid } from "./contact";
import { type Me, radiusOf, type Bump } from "./crowd";
import { stillOn } from "./knock";
import { spentText } from "./wear";
import { judge, type Hit } from "./impact";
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
        seats: this.ship.crew.aboard.map((c) => c.part),
      },
      hit,
    );
    hit.gave = verdicts[0].gave;
    // A graze to the ship can still be a blow to a light part.
    if (hit.speed < 0.5 && verdicts.every((r) => r.what === "bump"))
      return true;
    // A bump is told at the ship's speed; a part that gives, at its own.
    const told = verdicts[0].what === "bump" ? hit.speed : verdicts[0].speed;
    const at = `${told.toFixed(1)} m/s`;
    this.ship.realTime();
    const end = verdicts.find((r) => r.what === "destroy");
    if (end) {
      this.ship.mode = "destroyed";
      const speed = `${end.speed.toFixed(1)} m/s`;
      const why = end.burst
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
    const spent = { tyre: 0, damper: 0 };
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
    const { wear, broken, wheels } = this.ship;
    for (const r of verdicts) {
      const { part, speed } = r;
      if (r.what === "bump") continue;
      if (r.what === "off") {
        if (!this.ship.lost.has(part)) (r.shatter ? smashed : off).push(part);
        continue;
      }
      tear();
      if (r.what === "split") {
        said.push(...wear.dents(r.what, -1, speed, r.safe));
        // (Held to another ship, it holds together too.)
        if (!wear.maySplit()) continue;
        said.push("broken in two");
        this.ship.emit({ type: "split", part });
      } else if (r.what === "flat") {
        if (!wheels.driving.flat.has(part)) spent[wear.spends(part)]++;
      } else if (r.what === "fold") said.push(`${wear.fold([part])} folded`);
      else if (r.what === "snap") {
        if (!broken.has(part)) said.push(`${wear.damage([part])} broken`);
      } else said.push(...wear.dents(r.what, part, speed, r.safe));
    }
    tear();
    for (const what of ["tyre", "damper"] as const)
      if (spent[what]) said.push(spentText(what, spent[what]));
    // Hard enough to jolt them out of an open seat (the ship's speed, not the part's).
    const who = hit.speed > takes(3) && wear.throws(hit.speed * 0.6);
    if (who) said.push(who);
    if (said.length)
      wear.leads(
        `${name === "the blast" ? "Caught by" : "Hit"} ${name} at ${at}: ${said.join("; ")}`,
      );
    // (what has just come off it rolls about under it: not worth talking over the rest for)
    else if (!name.startsWith("a torn-off"))
      this.ship.say(`Bumped into ${name} at ${at}`);
    return true;
  };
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
  /** Since when, how long it has hardly moved, and whether it has counted as a touchdown. */
  touched: { t: number; calm: number; told?: boolean } | null = null;
  quiet = false; // gone back to: what it touches already is no touchdown
  steady = 0; // s left of steadying it on its legs
  off = 0; // s since it was clear of the ground
  legsIn: Record<number, number> = {}; // m each leg is pressed in, by part; kept while it stands
}
