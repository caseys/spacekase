/** The RCS thrusters: what they can push, do push, and burn. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { type RcsKinds, haveShip, sumOf, burnOthers } from "./shipStore";
import { Vec3, add, cross, scale, sub, norm } from "./vec";
import { difficulty } from "./difficulty";
import { RCS_ARM } from "./jets";
import { RCS_POD, G0 } from "../config";
import { rcsCap } from "../vessel/dock";
import { partDef } from "../vessel/catalog";
import { thrustLoads, type Thruster } from "./massprops";
import { steersBy } from "./aero";
import type { Grip } from "./turning";
import { gimbalShare } from "../modules/tuning";
import { faulted } from "./values";
import type { Flight } from "./flight";

const RCS_ISP = 220;
/** m/s that so many kg of monopropellant are sure to give a ship of `mass` kg: a push askew takes as much along each axis of the ship, up to √3 of what is got. */
export const rcsDv = (kg: number, mass: number) =>
  (kg * RCS_ISP * G0) / mass / Math.sqrt(3);

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "def"
  | "attached"
  | "fitted"
  | "lost"
  | "rcsProp"
  | "stageIdx"
  | "stores"
  | "rcsThrust"
  | "works"
  | "rcsOn"
  | "power"
  | "input"
  | "breathing"
  | "engines"
  | "attitude"
  | "mods"
  | "haze"
  | "wheels"
  | "massProps"
  | "airflow"
  | "w"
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
  jets: { i: number; k: number; pos: Vec3; dir: Vec3; F: number }[] = [];
  /** Last tick's thruster use, [pitch, roll, yaw, x, y, z], signed 0..1. */
  rcsFire: [number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0,
  ];
  /** Monopropellant capacity still attached, kg: the pods' own, and tanks. */
  private cap?: {
    def: Ship["def"];
    k: number;
    rev: number;
    kg: number;
  };
  /** kg of thruster fuel the tanks still on it hold when full. */
  rcsCap() {
    const { def, stageIdx: k, lost } = this.ship;
    const c = this.cap;
    if (c?.def === def && c.k === k && c.rev === lost.rev) return c.kg;
    // (a tank torn off holds nothing for the ship, and weighs nothing in it)
    const kg = rcsCap(def, (i) => this.ship.fitted(i));
    this.cap = { def, k, rev: lost.rev, kg };
    return kg;
  }
  get hasRcs() {
    return (
      this.jets.some((j) => this.ship.fitted(j.i)) ||
      this.ship.def.parts.some(
        (p) => RCS_POD[p.def] && this.ship.attached(p.seg),
      )
    );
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
  /** RCS push along body axis a, N: the pods, and the blocks that fire that way. What they turn with it: translationTorque. */
  rcsPush(a: number, sign: number) {
    return this.jets.reduce(
      (f, j) =>
        f +
        (this.ship.works(j.i) && this.rcsOk(j.i)
          ? Math.max(0, sign * j.dir[a]) * this.ship.rcsThrust(j.i, j.F, j.k)
          : 0),
      this.podF,
    );
  }
  /** RCS torque about body axis a, N·m: blocks count by their lever about the centre of mass. */
  rcsTorque(a: number, sign: number, com: Vec3, pods = this.podF) {
    return this.jets.reduce(
      (t, j) =>
        t +
        (this.ship.works(j.i) && this.rcsOk(j.i)
          ? Math.max(0, sign * cross(sub(j.pos, com), j.dir)[a]) *
            this.ship.rcsThrust(j.i, j.F, j.k)
          : 0),
      pods * RCS_ARM,
    );
  }
  /** What translating turns the ship with about com, N·m: each nozzle that pushes the way asked, from where it sits. A pod's own are balanced. */
  translationTorque(com: Vec3): Vec3 {
    let tau: Vec3 = [0, 0, 0];
    if (!difficulty().jetSpin || !this.rcsTranslating) return tau;
    const { tx = 0, ty = 0, tz = 0 } = this.ship.input;
    for (const j of this.jets) {
      if (!this.ship.works(j.i) || !this.rcsOk(j.i)) continue;
      // (as rcsPush counts it: along each axis asked for, what of the nozzle points that way)
      const open = [tx, ty, tz].reduce(
        (sum, x, a) => sum + Math.max(0, x * j.dir[a]),
        0,
      );
      if (open)
        tau = add(
          tau,
          scale(
            cross(sub(j.pos, com), j.dir),
            open * this.ship.rcsThrust(j.i, j.F, j.k),
          ),
        );
    }
    return tau;
  }
  /**
   * All that turns it now (turning.ts): reaction wheels and RCS. now: this step's engines and air as well, that is gimbals, flaps,
   * the air's drag on turning, and what thrust and air turn it with by themselves, which helps the one way and hinders the other.
   */
  grip(now = false): Grip {
    const { com, I } = this.ship.massProps();
    const { wheel } = this.ship.wheels.wheelsNow();
    const { w } = this.ship;
    const on = this.rcsF > 0;
    const pods = on ? this.podF : 0;
    const lit = now ? this.thrusters(false) : [];
    const air = now ? this.ship.airflow.loads.air : null;
    const push = thrustLoads(lit, com).tau;
    const gimbal = lit.reduce(
      (a, t) => a + t.thrust * t.g * Math.abs(t.pos[1] - com[1]),
      0,
    );
    const flaps = air ? steersBy(air.flaps) : [];
    const way = (sign: number) =>
      I.map((i, a) => {
        const own =
          wheel[a] +
          (on ? this.rcsTorque(a, sign, com, pods) : 0) +
          (a === 1 ? 0 : gimbal) +
          flaps.reduce((s, f) => s + Math.abs(f[a]), 0);
        // (what the air brings it back with is gone when it gets there: half of it, on the way)
        const blown = sign * (air?.tau[a] ?? 0);
        const by = sign * push[a] + (blown < 0 ? blown / 2 : blown);
        return Math.max(own / 10, own + by) / i;
      }) as Vec3;
    return {
      up: way(1),
      down: way(-1),
      ...(air && {
        damp: I.map((i, a) =>
          Math.abs(w[a]) > 1e-6 ? Math.max(0, -air.damp[a] / w[a]) / i : 0,
        ) as Vec3,
      }),
    };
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
    const out: (Thruster & { idx: number; g: number })[] = [];
    this.ship.engines.engs.forEach((e, idx) => {
      if (!this.ship.engines.burning(e)) return;
      const T = this.ship.breathing.engineThrust(
        e,
        this.ship.engines.throttleOf(e),
      );
      if (T <= 0) return;
      const [dx, dz] = defl
        ? (this.ship.attitude.gimbalNow[idx] ?? [0, 0])
        : [0, 0];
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
