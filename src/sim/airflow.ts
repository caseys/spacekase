/** The air rushing past: gusts, how rough it is, its forces on wings and flaps. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { Rising } from "./thermals";
import {
  Vec3,
  add,
  dot,
  norm,
  qRotate,
  scale,
  sub,
  len,
  type Quat,
} from "./vec";
import { type AirLoads, airLoads, swing } from "./aero";
import { conj } from "./turning";
import { airLimit } from "./difficulty";
import {
  type Gust,
  type Jolt,
  blowing,
  roughness,
  gustOn,
  joltOf,
} from "./gusts";
import {
  surfaceVelocity,
  windAt,
  soundSpeed,
  Body,
  turbulenceAt,
  level,
} from "./bodies";
import { brakeOut, setFlap } from "../modules/tuning";
import { type StageShape, stageShape } from "../vessel/craft";
import { factor } from "./values";
import { GUSTIER, conditions } from "./weather";
import { atBody } from "./axis";
import type { Flight } from "./flight";

/** Calm on Easy, light on Standard, strong on Hard. */
const GUSTS = { easy: 0.15, standard: 1, hard: 1.8 };
/** Times the side load the airframe takes (difficulty.ts airLimit): the air's push up to which its flaps turn all the way. */
const FLAPS = 0.5;

/** How a ship meets the air end on and from the side. */
type Hull = Pick<StageShape, "area" | "cd" | "wave" | "back" | "side">;

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "breathing"
  | "q"
  | "w"
  | "def"
  | "stageIdx"
  | "lost"
  | "wheels"
  | "fins"
  | "inWind"
  | "brakes"
  | "r"
  | "v"
  | "body"
  | "altitude"
  | "mode"
  | "grounded"
  | "winch"
  | "contact"
  | "t"
  | "massProps"
  | "input"
  | "mods"
  | "crew"
>;

/** What the air does to the ship: drag, flaps, gusts and the sound barrier's jolt. One piece of a `Flight` (`flight.airflow`). */
export class Airflow {
  constructor(private readonly ship: Ship) {}

  /** Air on the hull, wings and fins, body axes (aero.ts). What parachutes and the drag straight against the wind do is in accel. Without gusts: what steers it reckons with that. roll, gust: with one that blows so. */
  airOn(com: Vec3, roll = 0, gust?: Vec3): AirLoads | null {
    const rho = this.ship.breathing.air();
    if (rho <= 0) return null;
    const still = this.overAir();
    const vb = qRotate(conj(this.ship.q), gust ? sub(still, gust) : still);
    return airLoads(
      vb,
      [this.ship.w[0], this.ship.w[1] - roll, this.ship.w[2]],
      com,
      rho,
      len(vb) / this.sound(),
      this.hull.side,
      this.ship.wheels.rover ? 0 : this.dragShare(),
      this.ship.fins,
      this.ship.inWind,
      this.ship.brakes,
      this.over < Infinity
        ? {
            h: this.over,
            up: qRotate(conj(this.ship.q), norm(this.ship.r)),
          }
        : undefined,
      airLimit() * FLAPS * (1 + this.ship.crew.edge),
    );
  }
  /** The air on it in this step, and the way it lay in it. Worked out once a step, before it turns: what turns it and what pushes it are of the same moment. */
  get loads() {
    return (this.held ??= {
      air: this.airOn(this.ship.massProps().com),
      q: this.ship.q,
    });
  }
  private held: { air: AirLoads | null; q: Quat } | null = null;
  /** How what is left of it meets the air: as its stage was built, until parts come off besides (Flight.lost). Worked out only when that changes. */
  get hull(): Hull {
    const { def, stageIdx: k, lost } = this.ship;
    const was = this.shaped;
    if (
      was?.def === def &&
      was.k === k &&
      was.lost === lost &&
      was.gone === lost.size
    )
      return was.hull;
    const hull = lost.size
      ? stageShape(def, k, lost)
      : {
          area: def.area[k],
          cd: def.cd[k],
          wave: def.wave[k],
          back: def.back[k],
          side: def.side[k],
        };
    this.shaped = { def, k, lost, gone: lost.size, hull };
    return hull;
  }
  private shaped: {
    def: Flight["def"];
    k: number;
    lost: Flight["lost"];
    gone: number;
    hull: Hull;
  } | null = null;
  /** A new flight: the ship is whole again. */
  reset() {
    this.feltJolt = this.shaped = null;
  }
  /** m the center of mass is above the ground or water (Flight.nearGround finds it each step; Infinity: far up). */
  over = Infinity;
  /** The gust it is in, and what that does to it (sim/gusts.ts). Worked out once a step. */
  gust: Gust | null = null;
  jolt: Jolt | null = null;
  /** How hard it blows about here, m/s. */
  rough = 0;
  /** Its speed through still air, which turns with the ground: world, m/s. */
  overAir() {
    return this.throughAir(this.ship.r, this.ship.v);
  }
  /** The same for a ship there, going so. A mod may have a wind blow. */
  throughAir(r: Vec3, v: Vec3) {
    const still = sub(v, surfaceVelocity(this.ship.body, r));
    const { body, altitude, t } = this.ship;
    const wind = windAt(body, altitude);
    const calm = wind ? sub(still, blowing(body, r, wind)) : still;
    const up = this.rising.up(body, atBody(body, t, r), t);
    return up ? sub(calm, scale(norm(r), up)) : calm;
  }
  /** The warm air that goes up about here (thermals.ts). */
  private readonly rising = new Rising();
  /** Speed of sound about here, m/s. */
  sound() {
    const alt = this.ship.altitude;
    if (alt !== this.soundAt || this.ship.body !== this.soundBody) {
      this.soundAt = alt;
      this.soundBody = this.ship.body;
      this.soundNow = soundSpeed(this.ship.body, alt);
    }
    return this.soundNow;
  }
  /** The speed of sound worked out last, with where: read once a step, not at every use. */
  soundAt = NaN;
  private soundBody: Body | null = null;
  private soundNow = 0;
  /** What steers it has felt of that: it makes up for a gust a moment late, or a slow one would push the nose over for good. */
  feltJolt: Vec3 | null = null;
  /** The weather it is in (weather.ts CONDITIONS): it changes over many minutes, so it is looked up now and then. */
  get weather() {
    const { body, altitude, r, t } = this.ship;
    if (body !== this.skyBody || Math.abs(t - this.skyT) >= 2) {
      this.skyBody = body;
      this.skyT = t;
      this.skyNow = conditions(t, body, norm(atBody(body, t, r)), altitude);
    }
    return this.skyNow;
  }
  private skyBody: Body | null = null;
  private skyT = NaN;
  private skyNow: 0 | 1 | 2 = 0;
  /** A new step: the gust it is in now, and the air on it anew. */
  blow() {
    this.held = null;
    const { body, altitude, r } = this.ship;
    this.gust = this.jolt = null;
    this.rough = 0;
    if (
      this.ship.breathing.air() <= 0 ||
      this.ship.mode !== "flight" ||
      this.ship.grounded ||
      this.ship.winch.cable
    )
      return;
    const height = Math.max(0, Math.min(altitude, this.ship.contact.clear));
    const hard = turbulenceAt(
      body,
      altitude,
      roughness(body, r, altitude, height, this.ship.t) *
        GUSTIER[this.weather] *
        GUSTS[level],
    );
    const lifts = this.lifted();
    if (hard < 0.02 && !lifts) return;
    if (hard >= 0.02) this.rough = hard;
    const { q, t, fins } = this.ship;
    this.gust =
      hard >= 0.02
        ? gustOn(body, r, q, height, hard, t, fins)
        : { v: [0, 0, 0], roll: 0 };
    this.gust.roll += lifts;
    const jolt = joltOf(
      this.loads.air,
      this.airOn(this.ship.massProps().com, this.gust.roll, this.gust.v),
    );
    // (a pilot catches a gust before it has turned the ship so far: what steers it makes up for no more than that)
    if (jolt) jolt.tau = scale(jolt.tau, 1 / (1 + this.ship.crew.edge));
    this.jolt = jolt;
  }
  /** At the edge of rising air one wing is lifted more than the other: how the air turns about its length for that, rad/s. */
  private lifted() {
    const { body, r, q, t, fins } = this.ship;
    if (!fins.length) return 0;
    const half = fins.reduce((m, f) => Math.max(m, Math.abs(f.pos[0])), 1);
    const x = scale(qRotate(q, [1, 0, 0]), half);
    const up = (at: Vec3) => this.rising.up(body, atBody(body, t, at), t);
    const more = up(add(r, x)) - up(sub(r, x));
    return more && (-more * dot(norm(r), qRotate(q, [0, 0, 1]))) / (2 * half);
  }
  /** The flaps as they were told to work, and how far each stands out, rad. */
  setFlaps(h: number) {
    for (const b of this.ship.brakes)
      if (b.gear) b.out = this.ship.mods.get(b.i)?.deploy?.at ?? 1;
      else
        swing(b, this.ship.input.brake || brakeOut(this.ship.mods.get(b.i)), h);
    return this.ship.fins.map((f) => setFlap(f, this.ship.mods.get(f.i), h));
  }
  /** Drag end on as a mod would have it, against the ship's own. */
  private dragShare() {
    const own = this.hull.cd * this.hull.area;
    return own > 0 ? Math.max(0, own * factor("drag")) / own : 1;
  }
  /** The air's push on it in the last step, all but the drag straight against the wind, N, in its own axes. */
  airF: Vec3 = [0, 0, 0];
  /** Speed through the air against that of sound; 0 without air. */
  get mach() {
    return this.ship.breathing.air() > 0
      ? len(this.overAir()) / this.sound()
      : 0;
  }
}
