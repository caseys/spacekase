/** The air rushing past: gusts, how rough it is, its forces on wings and flaps. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { Vec3, norm, qRotate, sub, len } from "./vec";
import { type AirLoads, airLoads, swing } from "./aero";
import { conj } from "./turning";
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
import { factor } from "./values";
import { GUSTIER, conditions } from "./weather";
import { atBody } from "./axis";
import type { Flight } from "./flight";

/** Calm on Easy, light on Standard, strong on Hard. */
const GUSTS = { easy: 0.15, standard: 1, hard: 1.8 };

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "breathing"
  | "q"
  | "w"
  | "def"
  | "stageIdx"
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
      this.ship.def.side[this.ship.stageIdx],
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
    );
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
    const wind = windAt(this.ship.body, this.ship.altitude);
    return wind ? sub(still, blowing(this.ship.body, r, wind)) : still;
  }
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
  blow() {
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
    if (hard < 0.02) return;
    this.rough = hard;
    this.gust = gustOn(
      body,
      r,
      this.ship.q,
      height,
      hard,
      this.ship.t,
      this.ship.fins,
    );
    this.jolt = joltOf(this.gust, (w, v) =>
      this.airOn(this.ship.massProps().com, w, v),
    );
  }
  /** The flaps as they were told to work, and how far each stands out, rad. */
  setFlaps(h: number) {
    for (const b of this.ship.brakes)
      if (b.gear) b.out = this.ship.mods.get(b.i)?.deploy?.at ?? 1;
      else
        swing(b, this.ship.input.brake || brakeOut(this.ship.mods.get(b.i)), h);
    return this.ship.fins.map((f) => setFlap(f, this.ship.mods.get(f.i)));
  }
  /** Drag end on as a mod would have it, against the ship's own. */
  private dragShare() {
    const own =
      this.ship.def.cd[this.ship.stageIdx] *
      this.ship.def.area[this.ship.stageIdx];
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
