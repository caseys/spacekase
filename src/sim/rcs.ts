/** The RCS thrusters: what they can push, do push, and burn. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { type RcsKinds, haveShip, sumOf, burnOthers } from "./shipStore";
import { Vec3, cross, sub, norm } from "./vec";
import { RCS_POD, G0 } from "../config";
import { partDef } from "../vessel/catalog";
import { type Thruster } from "./massprops";
import { gimbalShare } from "../modules/tuning";
import { faulted } from "./values";
import type { Flight } from "./flight";

const RCS_ISP = 220;

// RCS adds RCS_ARM metres of lever on its thrust.
const RCS_ARM = 1.5;

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "def"
  | "attached"
  | "fitted"
  | "rcsProp"
  | "stores"
  | "rcsThrust"
  | "works"
  | "rcsOn"
  | "power"
  | "input"
  | "breathing"
  | "engines"
  | "gimbalNow"
  | "mods"
  | "haze"
  | "say"
  | "emit"
>;

/** The RCS jets: which fire, how hard they push and turn, and what they burn. One piece of a `Flight` (`flight.rcs`). */
export class Rcs {
  constructor(private readonly ship: Ship) {}
  /** Thrusters that burn something else than monopropellant: its id, the share of the thrust that is theirs, their Isp. */
  rcsK: RcsKinds = { fuels: ["mono"], isp: [0], of: [], parts: [] };
  rcsW = new Float64Array(1);
  /** RCS thrusters and fins by part index (which never changes; the segment is looked up live). */
  jets: { i: number; pos: Vec3; dir: Vec3; F: number }[] = [];
  /** Last tick's thruster use, [pitch, roll, yaw, x, y, z], signed 0..1. */
  rcsFire: [number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0,
  ];
  /** Monopropellant capacity still attached, kg: the pods' own, and tanks. */
  rcsCap() {
    return this.ship.def.parts.reduce(
      (m, p) =>
        m +
        (this.ship.attached(p.seg)
          ? (RCS_POD[p.def]?.prop ?? 0) + (partDef(p.def).mono ?? 0)
          : 0),
      0,
    );
  }
  get hasRcs() {
    return (
      this.jets.some((j) => this.ship.fitted(j.i)) ||
      this.ship.def.parts.some(
        (p) => RCS_POD[p.def] && this.ship.attached(p.seg),
      )
    );
  }
  /** How much lighter the monopropellant tanks are than full, kg (a pod's own is part of its mass). */
  monoUsed() {
    const t = this.ship.def.parts.reduce(
      (m, p) =>
        m + (this.ship.attached(p.seg) ? (partDef(p.def).mono ?? 0) : 0),
      0,
    );
    return t > 0 ? t * (1 - this.ship.rcsProp / this.rcsCap()) : 0;
  }
  /** The thruster of part i has what it burns. */
  private rcsOk(i: number) {
    return (
      !faulted(this.ship.def.parts, i, "rcs") &&
      haveShip(
        this.rcsK.fuels[this.rcsK.of[i]],
        this.ship.rcsProp,
        this.ship.stores,
      )
    );
  }
  private get podF() {
    // (none without monopropellant)
    return this.ship.def.parts.reduce(
      (f, p, i) =>
        f +
        (partDef(p.def).kind === "pod" && this.ship.attached(p.seg)
          ? this.ship.rcsThrust(i, RCS_POD[p.def]?.F ?? 0) *
            +(this.ship.rcsProp > 0)
          : 0),
      0,
    );
  }
  /** RCS push along body axis a, N: the pods, and the blocks that fire that way. (Off-centre blocks are taken as balanced.) */
  rcsPush(a: number, sign: number) {
    return this.jets.reduce(
      (f, j) =>
        f +
        (this.ship.works(j.i) && this.rcsOk(j.i)
          ? Math.max(0, sign * j.dir[a]) * this.ship.rcsThrust(j.i, j.F)
          : 0),
      this.podF,
    );
  }
  /** RCS torque about body axis a, N·m: blocks count by their lever about the centre of mass. */
  rcsTorque(a: number, sign: number, com: Vec3) {
    return this.jets.reduce(
      (t, j) =>
        t +
        (this.ship.works(j.i) && this.rcsOk(j.i)
          ? Math.max(0, sign * cross(sub(j.pos, com), j.dir)[a]) *
            this.ship.rcsThrust(j.i, j.F)
          : 0),
      this.podF * RCS_ARM,
    );
  }
  /** RCS thrust, N: pods and one thruster of each block (0 when off or dry). */
  get rcsF() {
    return this.ship.rcsOn && !this.ship.power.dead ? this.rcsWorking() : 0;
  }
  /** What thrust there is now, N: by kind of thruster into rcsW (monopropellant's first, with the pods'), and in all. */
  private rcsWorking() {
    const k = this.rcsK;
    this.rcsW.fill(0);
    for (const i of k.parts)
      if (this.ship.fitted(i) && this.rcsOk(i))
        this.rcsW[k.of[i]] += this.ship.rcsThrust(
          i,
          partDef(this.ship.def.parts[i].def).rcs!.F,
        );
    this.rcsW[0] += this.podF;
    return sumOf(this.rcsW);
  }
  get rcsTranslating() {
    const i = this.ship.input;
    return this.rcsF > 0 && !!(i.tx || i.ty || i.tz);
  }
  /** Burning engines as thrusters, with this tick's deflection applied (none when `defl` is omitted). */
  thrusters(defl?: boolean): (Thruster & { idx: number; g: number })[] {
    const pr = this.ship.breathing.pressure;
    const out: (Thruster & { idx: number; g: number })[] = [];
    this.ship.engines.engs.forEach((e, idx) => {
      if (!this.ship.engines.burning(e)) return;
      const T = this.ship.breathing.engineThrust(
        e,
        this.ship.engines.throttleOf(e),
        pr,
      );
      if (T <= 0) return;
      const [dx, dz] = defl ? (this.ship.gimbalNow[idx] ?? [0, 0]) : [0, 0];
      // One lying across the ship (on an arm) turns about its own axis: its deflection is across that, not along it.
      const side = Math.abs(e.dir[1]) < 0.7;
      const along = side ? e.dir[0] * dx + e.dir[2] * dz : 0;
      out.push({
        idx,
        g: e.gimbal * gimbalShare(this.ship.mods.get(e.part)),
        pos: e.pos,
        dir: norm([
          e.dir[0] + dx - along * e.dir[0],
          e.dir[1] - along * e.dir[1],
          e.dir[2] + dz - along * e.dir[2],
        ]),
        thrust: T,
      });
    });
    return out;
  }
  rcsBurn(all: number, h: number) {
    const most = this.rcsWorking();
    if (most > 0) this.ship.haze.jets(Math.min(1, all / most) * h);
    const F = burnOthers(this.ship.stores, this.rcsK, this.rcsW, all, h); // what the thrusters of other propellants use; the rest is monopropellant's
    if (F <= 0 || this.ship.rcsProp <= 0) return;
    this.ship.rcsProp = Math.max(
      0,
      this.ship.rcsProp - (F / (RCS_ISP * G0)) * h,
    );
    if (this.ship.rcsProp === 0) {
      this.ship.say("RCS propellant depleted");
      this.ship.emit({ type: "rcsEmpty" });
    }
  }
}
