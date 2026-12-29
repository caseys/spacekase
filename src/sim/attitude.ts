/** Turning the ship: what the controls, SAS and plane mode ask for, and the gimbals, flaps, wheels and RCS that do it. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { burnAim, holdTorque, type TorqueHeld } from "./burnWarp";
import { CABLE_MOST } from "./winch";
import {
  cableClimb,
  firm,
  Ordered,
  flyLevel,
  wingsOf,
  type Level,
} from "./planeMode";
import { turnedBy } from "./gusts";
import { misalignTorque } from "./misalign";
import { toward } from "../vessel/engineAir";
import { type MassProps, thrustLoads } from "./massprops";
import { partDef, wingLimits } from "../vessel/catalog";
import { shareOut, type Flap } from "./aero";
import {
  conj,
  damping,
  levelRate,
  swingRate,
  turnRateTo,
  swungTo,
} from "./turning";
import { FRONTED } from "./sas";
import { factor } from "./values";
import { pointed } from "./steering";
import {
  type Quat,
  type Vec3,
  add,
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qmul,
  qNorm,
  qRotate,
  scale,
  sub,
} from "./vec";
import type { Flight } from "./flight";

const SWING = 0.6; // rad/s: how fast a nozzle swivels
const TURN_RATE = 0.5; // rad/s, max commanded rotation rate

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "airflow"
  | "altitude"
  | "body"
  | "bottomAt"
  | "breathing"
  | "chutes"
  | "climb"
  | "command"
  | "contact"
  | "crew"
  | "def"
  | "engines"
  | "faller"
  | "fins"
  | "fitted"
  | "fuelShare"
  | "getUp"
  | "input"
  | "mass"
  | "massProps"
  | "mode"
  | "modules"
  | "nose"
  | "power"
  | "q"
  | "r"
  | "rcs"
  | "say"
  | "stageIdx"
  | "slowestNow"
  | "stallAt"
  | "t"
  | "thrustNow"
  | "thrusting"
  | "v"
  | "w"
  | "weight"
  | "wheels"
  | "winch"
  | "wingArea"
  | "winged"
>;

/** How the ship turns: the rate it is asked for, and the torque for it. One piece of a `Flight` (`flight.attitude`). */
export class Attitude {
  constructor(private readonly ship: Ship) {}

  /** How far each wing's or fin's flap is turned, rad, in the order of `fins`; and what that adds, N, in its own axes. */
  flapAt: number[] = [];
  /** How far each flap is turned to steer, -1 to 1, by fin: where one that takes time to turn starts from. */
  flapTurn: number[] = [];
  flapF: Vec3 = [0, 0, 0];
  wPrev: Vec3 = [0, 0, 0];
  /** What the RCS gives this step about each axis, as a share of the most it can: -1 to 1, by the way it turns (angularAccel). */
  private rcsAsk: Vec3 = [0, 0, 0];
  /** Per-engine thrust deflection [about X, about Z] (rad), compiled engine order. Zero when fixed or off. */
  gimbalNow: [number, number][] = [];

  /** Not turning, its nozzles straight: a fresh ship. */
  reset() {
    this.wPrev = [0, 0, 0];
    this.gimbalNow = [];
  }

  private get turnRate() {
    const { hand, edge } = this.ship.crew;
    return TURN_RATE * (1 + Math.max(edge, 0.08 * hand)) * factor("turnRate");
  }
  /** Times their own torque that the reaction wheels give with whoever is at the controls. */
  private get wheelHand() {
    const { hand, edge } = this.ship.crew;
    return 1 + Math.max(edge, 0.06 * hand);
  }

  /** The emergency brake for a tumble: no physics, the spin is simply gone. */
  stopSpin() {
    if (this.ship.mode === "landed" || this.ship.mode === "destroyed") return;
    this.ship.w = [0, 0, 0];
    this.wPrev = [0, 0, 0];
    this.ship.say("Rotation stopped");
  }

  /** Whether the ship's turning is held against the engines' own torque: why not (null: it is), and how hard wheels and RCS work. */
  holding(): TorqueHeld {
    const com = this.ship.massProps().com;
    return holdTorque(
      this.ship.rcs.thrusters(false),
      com,
      scale(this.ship.wheels.wheelsNow().wheel, this.wheelHand),
      (a, sign) =>
        this.ship.rcs.rcsF > 0
          ? this.ship.rcs.rcsTorque(a, sign, com) * (1 + this.ship.crew.edge)
          : 0,
    );
  }

  /** Burning at speed, the ship is only held (or slewed) where it points: the dynamics of turning don't survive long steps. */
  slew(h: number) {
    const q0 = this.ship.q;
    const sas = this.ship.command.holds(this.ship.input.sas);
    this.aim = burnAim({ ...this.ship.input, sas }, this.ship.r, this.ship.v);
    const held = this.holding(); // what wheels and RCS do to hold it
    this.ship.power.wheelWork = held.work;
    this.ship.rcs.rcsFire.fill(0);
    if (held.rcs > 0)
      this.ship.rcs.rcsBurn(this.ship.rcs.rcsF * 0.3 * held.rcs, h);
    this.ship.w = [0, 0, 0];
    this.wPrev = [0, 0, 0];
    this.gimbalNow = [];
    this.flapF = [0, 0, 0];
    if (!this.aim) return;
    const from = qRotate(q0, this.front);
    this.ship.q = swungTo(q0, from, this.aim, this.turnRate * h);
    this.swing(q0);
  }
  /** Which way its steering would hold it on a path at r, v, coasting. Null: none, or nothing aboard can turn it. */
  wayAt(r: Vec3, v: Vec3): Vec3 | null {
    if (this.ship.command.control === "none") return null;
    const turns = this.ship.wheels.wheelsNow().wheel.some((x) => x > 0);
    if (!turns && !(this.ship.rcs.rcsF > 0)) return null;
    const sas = this.ship.command.holds(this.ship.input.sas);
    return burnAim({ sas, targetDir: null }, r, v);
  }
  /** How it points there, held to its path like that, turned by `most` rad at the most. Null: it stays as it is. */
  turnedAt(r: Vec3, v: Vec3, most = Infinity): Quat | null {
    const aim = this.wayAt(r, v);
    return (
      aim && swungTo(this.ship.q, qRotate(this.ship.q, this.front), aim, most)
    );
  }
  /** Coasting at speed: what steers by the path (prograde, retrograde...) goes on doing so, or it would come to the air the wrong way round. */
  keepWay(h: number) {
    const q = this.turnedAt(this.ship.r, this.ship.v, this.turnRate * h);
    if (!q) return;
    this.ship.q = q;
    this.ship.w = [0, 0, 0];
    this.wPrev = [0, 0, 0];
  }
  /** The vessel turned about its centre of mass, from q0; r is the bottom of the stack, so it swings. */
  private swing(q0: Quat) {
    const mp = this.ship.massProps();
    const c: Vec3 = [
      mp.com[0],
      mp.com[1] - this.ship.bottomAt(this.ship.stageIdx),
      mp.com[2],
    ];
    this.ship.r = add(
      this.ship.r,
      sub(qRotate(q0, c), qRotate(this.ship.q, c)),
    );
  }

  // ---- Attitude: what the controls, SAS and plane mode ask for -----------------------------------------------------
  /** near: the ground takes part, so this only gives it its turning rate (integrate does the rest). */
  updateAttitude(h: number, near = false) {
    this.aim = null;
    this.flapF = [0, 0, 0];
    if (this.ship.mode === "landed" || this.ship.mode === "destroyed") return;
    const { pitch, yaw, roll, targetDir } = this.ship.input;
    const bears = near && this.ship.contact.touching;
    const rises = this.ship.getUp.looks(
      this.ship,
      near ? this.ship.faller() : null,
    );
    // Standing, there is nothing to point at: it keeps the way it lies. But fallen over, up is the way to get up.
    const sas =
      bears && this.ship.input.sas !== "off" && !this.ship.thrusting && !rises
        ? "stability"
        : this.ship.command.holds(this.ship.input.sas);
    // Under an open parachute the capsule hangs below the canopy, nose (chute) into the airflow.
    // Only once it pulls with a good part of the vessel's weight: a chute opened in space, or in the
    // thin upper air, pulls on nothing, and the vessel steers as usual.
    const canopy = this.ship.chutes.chuteArea();
    if (canopy > 0 && !bears) {
      const vrel = sub(
        this.ship.airflow.overAir(),
        this.ship.airflow.gust?.v ?? [0, 0, 0],
      );
      if (
        len(vrel) > 1 &&
        0.5 * this.ship.breathing.air() * dot(vrel, vrel) * canopy >
          (0.25 * this.ship.mass * this.ship.body.mu) /
            dot(this.ship.r, this.ship.r)
      ) {
        this.ship.w = [0, 0, 0];
        const hangs = this.ship.chutes.rocked(scale(norm(vrel), -1));
        this.ship.q = swungTo(this.ship.q, this.ship.nose, hangs, 1.2 * h);
        return;
      }
    }
    // Body axes: +X pitch (nose toward +Z), +Y roll, +Z yaw.
    let wDes: Vec3 | null = null;
    const to = pointed(sas, targetDir, this.ship.climb);
    this.ordered.heed(sas, this.ship.input);
    if (
      (sas !== "plane" && !(this.ship.winch.cable && sas !== "off")) ||
      !this.flies()
    )
      this.level = null; // chosen again, it keeps what it finds then
    const ride =
      near && this.ship.wheels.rover ? this.ship.wheels.driving.wheels! : null;
    const down = ride
      ? ride.list.filter((x) => this.ship.contact.wheels.get(x.part)?.on).length
      : 0;
    if (ride) {
      // Driving: W/S and Q/E lean it, A/D steers (off the ground, it turns it). On its wheels nothing else takes part;
      // on two of them, or in the air, SAS brings it level with the ground.
      const r = this.turnRate;
      const lean = pitch || roll || (yaw && !bears);
      if (lean) {
        wDes = add(
          scale(ride.right, -pitch * r),
          add(scale(ride.fwd, roll * r), scale(ride.up, bears ? 0 : yaw * r)),
        );
      } else if (
        (down < 3 ||
          (this.ship.wheels.driving.tip > 0.8 &&
            !this.ship.wheels.driving.parked)) &&
        this.ship.wheels.driving.stood < 8 &&
        this.ship.input.sas !== "off"
      ) {
        const n = this.ship.contact.slope;
        const up = n ? this.ship.breathing.worldOf(n) : norm(this.ship.r);
        wDes = levelRate(this.ship.q, ride.up, up, r);
      }
    } else if (this.ship.wheels.rolling && this.ship.contact.touching) {
      // on its wheels they steer, and the pilot only lifts or lowers the nose
      this.level = null;
      if (
        this.ship.winch.cable &&
        sas !== "off" &&
        pitch <= 0 &&
        len(this.ship.airflow.overAir()) > 1.25 * this.ship.winch.slowest
      ) {
        wDes = [-3, 0, 0]; // up, off the ground
      } else if (pitch || (roll && sas !== "plane"))
        // Its weight on the front wheel holds the nose down: all the tail can do, till it comes up.
        wDes = [
          pitch *
            (this.turnRate + Math.max(0, 2 - 8 * Math.abs(this.ship.w[0]))),
          0,
          0,
        ];
    } else if (
      (sas === "plane" || (this.ship.winch.cable && sas !== "off")) &&
      this.flies()
    )
      wDes = this.flyLevel(h);
    else if (pitch || yaw || roll) {
      const w = this.turnRate;
      wDes = [pitch * w, -roll * w, -yaw * w];
    } else if (sas !== "off") {
      wDes = [0, 0, 0];
      if (sas === "prograde" || sas === "retrograde") {
        const surf = this.ship.altitude < this.ship.body.surfaceRefAlt;
        const ref = surf ? this.ship.airflow.overAir() : this.ship.v;
        if (len(ref) > 1)
          wDes = this.rateToward(scale(norm(ref), sas === "prograde" ? 1 : -1));
      } else if (to) {
        wDes = this.rateToward(to);
      } else if (sas === "radialout" || sas === "radialin") {
        wDes = this.rateToward(
          rises ?? scale(norm(this.ship.r), sas === "radialout" ? 1 : -1),
        );
      } else if (sas === "normal" || sas === "antinormal") {
        const n = cross(this.ship.r, this.ship.v);
        if (len(n) > 1)
          wDes = this.rateToward(scale(norm(n), sas === "normal" ? 1 : -1));
      } else if (sas === "detranslate") {
        wDes = this.rateToward(this.ship.engines.brakeDir());
      } else if (sas === "target" && this.ship.input.targetQ) {
        wDes =
          (bears || !this.ship.winged
            ? null
            : this.ordered.fly(
                this.ship,
                this.asPlane(),
                this.ship.input.course,
                h,
              )) ??
          turnRateTo(this.ship.q, this.ship.input.targetQ, this.turnRate * 0.5);
        this.level = this.ordered.kept();
      }
      wDes = this.ship.chutes.damped(wDes);
    }
    if (this.ship.command.control === "none") wDes = null; // nobody and nothing there to steer it
    const mp = this.ship.massProps();
    const alpha = this.angularAccel(h, wDes, mp); // on rails too: coasting in orbit still turns
    this.ship.w = add(this.ship.w, scale(alpha, h));
    if (this.ship.airflow.jolt)
      this.ship.w = turnedBy(this.ship.w, this.ship.airflow.jolt.tau, mp.I, h);
    // RCS: fires as hard as it pushes, what the wheels can't give of a change of rotation rate (commanded turns
    // and SAS damping/steering); a turn held steady asks nothing of it. With it off the wheels do the job silently.
    if (this.ship.rcs.rcsF > 0) {
      this.ship.rcs.rcsFire[0] = this.rcsAsk[0];
      this.ship.rcs.rcsFire[1] = this.rcsAsk[1];
      this.ship.rcs.rcsFire[2] = this.rcsAsk[2];
      this.ship.rcs.rcsBurn(
        this.ship.rcs.rcsF *
          0.3 *
          (Math.abs(this.ship.rcs.rcsFire[0]) +
            Math.abs(this.ship.rcs.rcsFire[1]) +
            Math.abs(this.ship.rcs.rcsFire[2])),
        h,
      );
    } else
      this.ship.rcs.rcsFire[0] =
        this.ship.rcs.rcsFire[1] =
        this.ship.rcs.rcsFire[2] =
          0;
    const i = this.ship.input;
    const tr = this.ship.rcs.rcsTranslating;
    this.ship.rcs.rcsFire[3] = tr ? (i.tx ?? 0) : 0;
    this.ship.rcs.rcsFire[4] = tr ? (i.ty ?? 0) : 0;
    this.ship.rcs.rcsFire[5] = tr ? (i.tz ?? 0) : 0;
    this.wPrev = [...this.ship.w];
    if (near) return;
    const wm = len(this.ship.w);
    if (wm > 1e-9) {
      const q0 = this.ship.q;
      this.ship.q = qNorm(
        qmul(q0, qAxisAngle(scale(this.ship.w, 1 / wm), wm * h)),
      );
      if (this.ship.mode === "flight") this.swing(q0);
    }
  }

  /** The bank, and the climb (rad) or the height (m) that plane mode keeps while the stick is let go. */
  level: Level | null = null;
  /** How near its wings are to stalling, however it is steered: 1 as near as plane mode lets it, or past that. */
  nearStall() {
    const { gust } = this.ship.airflow;
    const calm = this.ship.airflow.overAir();
    // (With the gust it is in, as its wings feel it: against a sinking one the nose is higher, and nothing nearer the stall.)
    const v = qRotate(conj(this.ship.q), gust ? sub(calm, gust.v) : calm);
    return Math.max(
      0,
      Math.min(
        1,
        Math.atan2(v[2], Math.max(0.1, v[1])) / (0.85 * this.ship.stallAt),
      ),
    );
  }

  /** It has wings, and goes fast enough through enough air for them to do something. */
  flies() {
    if (!this.ship.winged) return false;
    const s = this.ship.airflow.mach * this.ship.airflow.sound();
    return (
      0.5 * this.ship.breathing.air() * s * s * this.ship.wingArea >
      0.15 * this.ship.weight
    );
  }
  readonly ordered = new Ordered();

  /** It as plane mode sees it. */
  private asPlane(): Parameters<typeof flyLevel>[0] {
    const cable = this.ship.winch.cable;
    return {
      input: this.ship.input,
      q: this.ship.q,
      up: norm(this.ship.r),
      v: this.ship.airflow.overAir(),
      weight: this.ship.weight,
      mass: this.ship.mass,
      air: this.ship.breathing.air(),
      wings: this.ship.wingArea,
      ...wingsOf(
        this.ship.def,
        this.ship.fins,
        (i) => this.ship.fitted(i),
        this.ship.fuelShare,
      ),
      most: this.wingG(),
      glides: this.ship.thrustNow() < 0.03 * this.ship.weight,
      glider: this.ship.winch.glider,
      stall: this.ship.stallAt,
      flaps: this.ship.fins.some((f) => f.out),
      altitude: this.ship.altitude,
      clear: this.ship.contact.clear,
      carried: -this.ship.airflow.airF[2] / this.ship.weight,
      level: this.level,
      cable: cable && {
        pull: cable.pull,
        way: norm(sub(this.ship.breathing.worldOf(cable.at), this.ship.r)),
        climb: (s, hung) =>
          cableClimb(
            this.ship.contact.clear,
            s / (this.ship.winch.slowest * Math.sqrt(1 + hung)),
            CABLE_MOST - this.ship.winch.cableDown,
          ),
      },
    };
  }
  /** Plane mode (planeMode.ts). */
  private flyLevel(h: number): Vec3 {
    const [rate, level] = flyLevel(this.asPlane(), h);
    this.level = level;
    return rate;
  }
  /** The g plane mode turns and climbs with: 4, or eight tenths of what its wings take (catalog.ts wingLimits), all of them holding it up together. */
  private wingG() {
    let g = 0;
    for (const f of this.ship.fins) {
      if (f.body || Math.abs(f.n[2]) <= 0.7 || !this.ship.fitted(f.i)) continue;
      const { lift } = wingLimits(partDef(this.ship.def.parts[f.i].def));
      // (a tail without a limit of its own carries next to nothing)
      if (lift < Infinity) g += (0.8 * lift * f.area) / this.ship.weight;
    }
    return g ? Math.max(1.3, Math.min(4, g)) : 4;
  }

  aim: Vec3 | null = null;
  /** The body-frame rate that would swing the nose to `dir` (world), at the usual turn rate. */
  private rateToward(dir: Vec3): Vec3 {
    this.aim = dir;
    const grip = this.ship.rcs.grip(true);
    return swingRate(this.ship.q, dir, this.turnRate, this.front, grip);
  }
  /** What a hold points, in the ship's axes: the port it is flown from, or the nose. */
  private get front(): Vec3 {
    const { front, hold } = this.ship.input;
    return front &&
      hold === null &&
      FRONTED.has(this.ship.command.holds(this.ship.input.sas))
      ? front
      : [0, 1, 0];
  }
  /**
   * Turn the wanted rate into torque. Thrust through the engines' real positions makes a torque of its
   * own (off-centre or tilted engines); gimbal deflects to meet what's asked, then wheels and RCS top it up.
   * Returns the angular acceleration (rad/s²) and sets gimbalNow.
   */
  private angularAccel(h: number, wDes: Vec3 | null, mp: MassProps): Vec3 {
    const I = mp.I;
    const base = this.ship.rcs.thrusters(false);
    const was = this.gimbalNow;
    this.gimbalNow = this.ship.engines.engs.map(() => [0, 0]);
    const fins = this.ship.airflow.loads.air;
    const windy = fins && add(fins.tau, damping(I, this.ship.w, fins.damp, h));
    // (what turns it that no engine is: parts that push, and thrusters translating off the middle)
    const mine = add(
      this.ship.modules.pushTorque(mp.com) ?? [0, 0, 0],
      this.ship.rcs.translationTorque(mp.com),
    );
    const push = add(
      add(thrustLoads(base, mp.com).tau, misalignTorque(base, mp.com)),
      mine,
    );
    const dist = windy ? add(push, windy) : push;
    this.flapF = [0, 0, 0];
    this.rcsAsk = [0, 0, 0];
    if (!wDes) this.ship.power.wheelWork = 0;
    if (!wDes) {
      const all = fins ? this.turnFlaps(h, fins.flaps, dist) : dist;
      return [all[0] / I[0], all[1] / I[1], all[2] / I[2]];
    }
    // (a fast plane in plane mode more firmly: planeMode.ts firm)
    const s = this.ship.airflow.mach * this.ship.airflow.sound();
    const q = 0.5 * this.ship.breathing.air() * s * s;
    const level = this.level
      ? firm((q * this.ship.wingArea * 4) / this.ship.weight)
      : 1;
    const { edge } = this.ship.crew;
    // (with a pilot the stability assist answers sooner)
    const k = Math.min(5 * level * (1 + edge), 1 / Math.max(h, 1e-6));
    const hard = this.ship.getUp.effort(this.ship, k, h);
    const want: Vec3 = [0, 1, 2].map(
      (a) =>
        I[a] * (wDes[a] - this.ship.w[a]) * hard.k -
        (this.ship.airflow.feltJolt?.[a] ?? 0),
    ) as Vec3; // torque for the wanted change
    // Gimbal: pitch (about X) deflects thrust along Z, yaw (about Z) along X; each engine by its lever up/down the stack.
    let ax = 0;
    for (const t of base) ax += t.thrust * t.g * Math.abs(t.pos[1] - mp.com[1]);
    if (ax > 0) {
      const fx = Math.max(-1, Math.min(1, (want[0] - dist[0]) / ax));
      const fz = Math.max(-1, Math.min(1, (want[2] - dist[2]) / ax));
      for (const t of base) {
        const s = Math.sign(t.pos[1] - mp.com[1]) || 1;
        this.gimbalNow[t.idx] = [-fz * t.g * s, fx * t.g * s].map((to, i) =>
          toward(
            was[t.idx]?.[i] ?? 0,
            to,
            (this.ship.engines.engs[t.idx].swing ?? SWING) * h,
          ),
        ) as [number, number];
      }
    }
    let tau = add(
      add(thrustLoads(this.ship.rcs.thrusters(true), mp.com).tau, mine),
      misalignTorque(base, mp.com),
    );
    if (windy) tau = add(tau, windy);
    // Wheels and RCS take what gimbal can't (and roll, which engines on the axis can't do).
    let work = 0;
    const { wheel: w0, watts } = this.ship.wheels.wheelsNow();
    const wheels = scale(w0, this.wheelHand * hard.wheel);
    this.ship.power.wheelWatts = watts;
    // the flaps first
    if (fins) tau = this.turnFlaps(h, fins.flaps, tau, want);
    const rcs = this.ship.rcs.rcsF > 0;
    const out: Vec3 = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const need = want[a] - tau[a];
      const sign = Math.sign(need);
      const wheel = wheels[a];
      const byRcs =
        rcs && sign
          ? this.ship.rcs.rcsTorque(a, sign, mp.com) * (1 + edge) * hard.rcs
          : 0;
      const most = wheel + byRcs;
      if (wheel > 0) work = Math.max(work, Math.min(1, Math.abs(need) / wheel));
      // (the wheels first, the RCS what is left of it)
      if (byRcs > 0)
        this.rcsAsk[a] =
          sign * Math.min(1, Math.max(0, Math.abs(need) - wheel) / byRcs);
      out[a] = (tau[a] + Math.max(-most, Math.min(most, need))) / I[a];
    }
    this.ship.power.wheelWork = work;
    return out;
  }
  /** Turns the flaps to give this much torque, or back to rest, as far as each gets in h seconds. Returns tau, what turns the ship without them, with what they give. */
  private turnFlaps(h: number, flaps: Flap[], tau: Vec3, want?: Vec3): Vec3 {
    const reach = flaps.map((f): [number, number] => {
      // (its share is of what the air lets it turn, so that much less takes that much less time)
      const rate = this.ship.fins[f.k].rate ?? Infinity;
      const by = (rate * (1 + this.ship.crew.edge) * h) / (f.give ?? 1);
      const was = this.flapTurn[f.k] ?? 0;
      return [Math.max(-1, was - by), Math.min(1, was + by)];
    });
    const slow = flaps.some((f) => this.ship.fins[f.k].rate);
    const turn = want
      ? shareOut(flaps, sub(want, tau), slow ? reach : undefined)
      : reach.map(([lo, hi]) => Math.max(lo, Math.min(hi, 0)));
    for (const [i, f] of flaps.entries()) {
      const t = (this.flapTurn[f.k] = turn[i]);
      if (!t) continue;
      const { swing, most = 1 } = this.ship.fins[f.k];
      this.flapAt[f.k] += t * swing * most * (f.give ?? 1);
      this.flapF = add(this.flapF, add(scale(f.F, t), scale(f.drag, t * t)));
      tau = add(tau, scale(f.tau, t));
    }
    return tau;
  }
}
