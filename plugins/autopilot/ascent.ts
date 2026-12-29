import type { Parts } from "../../src/gate/surface";
import type { BodyView, FlightState } from "../../src/plugins/api";
import { GaveUp, Pilot, Taken } from "./pilot";

// The way from a launch to an orbit, flown with the game's orders (ctx), as a player or an AI agent
// would: look at how the ship is, give an order or two, wait a moment, look again.

export interface Wish {
  /** How high, m. */
  altitude: number;
  /** How far the orbit leans over the equator, degrees; over 90 it goes west. */
  inclination: number;
  /** The very plane to come up in, by the way it is gone round (a unit vector); left out: any that leans so. */
  plane?: readonly number[];
}
/** What is off a plane that was asked for is to be made good in about so long, s. */
const BACK = 150;
const clamp = (x: number, min: number, max: number) =>
  Math.max(min, Math.min(max, x));
/** Air this dense on the nose, kPa, is enough to hold back for. */
const PRESSED = 35;
/** In air that presses, the nose stays this near to the way the ship goes, degrees. */
const LEAN = 6;
/** And this near while that doesn't strain the ship. */
const LEAN_MORE = 12;
/** Staged this often with no thrust to show for it, something is wrong with the ship. */
const TRIES = 4;
/** Looks at full engines that give no thrust, before that counts as broken. */
const PATIENCE = 25;
/** The planned orbit is shown in the map this long before time is made to go faster, s. */
const LOOK = 8;

const DEG = 180 / Math.PI;
/**
 * Which way to steer for an orbit that leans so far: the push still missing between how the ship goes round the body now
 * (its ground's turning included) and how it is to go. Compass degrees; null: hardly anything is missing.
 */
function headingFor(f: FlightState, b: BodyView, wish: Wish): number | null {
  const R = Math.hypot(...f.position);
  const [x, y, z] = f.position.map((v) => v / R);
  const [px, py, pz] = b.pole; // a world leans: east and north are round its own axis
  const eastward = [py * z - pz * y, pz * x - px * z, px * y - py * x];
  const flat = Math.hypot(...eastward) || 1e-9; // the cosine of the latitude
  const east = eastward.map((v) => v / flat);
  const north = [
    y * east[2] - z * east[1],
    z * east[0] - x * east[2],
    x * east[1] - y * east[0],
  ];
  const along = (d: number[]) =>
    d.reduce((n, v, i) => n + v * f.velocity[i], 0);
  // As seen from here; an orbit that leans less than the latitude can't be had, and due east is nearest to it.
  const sin = clamp(Math.cos(wish.inclination / DEG) / flat, -1, 1);
  const speed = Math.sqrt(b.mu / (b.radius + wish.altitude));
  if (wish.plane) {
    // Along the plane, and back to it from where the ship is.
    const [a, c, d] = wish.plane;
    const way = [c * z - d * y, d * x - a * z, a * y - c * x];
    const back = clamp(
      (-R * (a * x + c * y + d * z)) / BACK,
      -speed / 5,
      speed / 5,
    );
    const missing = wish.plane.map(
      (n, i) => speed * way[i] + back * n - f.velocity[i],
    );
    const to = (d: number[]) => d.reduce((n, v, i) => n + v * missing[i], 0);
    const [e, n] = [to(east), to(north)];
    if (Math.hypot(e, n) < speed * 0.1) return null;
    return (Math.atan2(e, n) * DEG + 360) % 360;
  }
  const e = speed * sin - along(east);
  const n = speed * Math.sqrt(1 - sin * sin) - along(north);
  if (Math.hypot(e, n) < speed * 0.2) return null;
  return (Math.atan2(e, n) * DEG + 360) % 360;
}
/** How high to point: where the climb has the nose belong (climb_pitch), within what the ship and the air allow. */
export function pitchFor(s: FlightState, space: number): number {
  if (s.climb < 25 && s.altitude < space / 4 && s.speed < 60) return 90;
  let pitch = s.climb_pitch;
  // The air there is hot at this speed: get out of it sooner.
  if (s.heat > 40) pitch = Math.max(pitch, clamp(s.heat - 40, 0, 35));
  if (s.pressure > 2 && s.path_pitch !== null && s.speed > 60)
    pitch = clamp(
      pitch,
      s.path_pitch - (s.stress < 15 ? LEAN_MORE : LEAN),
      s.path_pitch + LEAN,
    );
  return clamp(pitch, -90, 90);
}
/** Less of it where the air presses hard or the ship runs away, and all of it elsewhere. Percent. */
export function throttleFor(s: FlightState): number {
  const pressed = 1 - (s.pressure - PRESSED) / PRESSED;
  const hot = s.heat > 75 || s.stress > 70 ? 0.5 : 1;
  const full = s.throttle > 5 ? (s.thrust_to_weight / s.throttle) * 100 : 0;
  const racing = s.pressure > 2 && full > 2.5 ? 2.5 / full : 1;
  return Math.round(clamp(Math.min(pressed, racing, hot), 0.35, 1) * 20) * 5;
}
export class Ascent {
  private readonly pilot: Pilot;
  private body!: BodyView;
  private space = 0;
  /** What it last asked of the throttle: once the lever has been there, anything else is somebody else's doing. */
  private throttle = -1;
  /**
   * What the lever may read with nobody else's hand on it: what was asked, and until it is seen there, all on the way. It moves
   * over a few frames, which a slow computer takes seconds for, and it isn't seen to move while the game stands still.
   */
  private lever = [0, 0];
  private pitch = NaN;
  private heading = 90;
  /** The map is open because it opened it. */
  private map = false;
  private dry = 0;
  private dead = 0;
  /** It switched Auto burn on. */
  private auto = false;
  /** The stage after this one would lose something: what is empty comes along. */
  private kept = -1;
  constructor(
    private readonly ctx: Parts,
    private readonly wish: Wish,
    signal: AbortSignal,
    private readonly doing: (what: string) => void,
  ) {
    this.pilot = new Pilot(ctx, signal, doing);
  }

  private get s() {
    return this.pilot.s;
  }
  private order(ask: () => Promise<unknown>) {
    return this.pilot.order(ask);
  }
  private wait(until: string[], seconds: number) {
    return this.pilot.wait(until, seconds);
  }
  private async push(percent: number) {
    if (percent === this.throttle) return;
    const way = [...this.lever, this.s.throttle, percent];
    await this.order(() => this.ctx.ship.throttle({ percent }));
    this.throttle = percent;
    this.lever = [Math.min(...way), Math.max(...way)];
  }
  private leverMoved() {
    const at = this.s.throttle;
    if (Math.abs(at - this.throttle) <= 1)
      this.lever = [this.throttle, this.throttle];
    const [low, high] = this.lever;
    return this.throttle > 0 && (at < low - 12 || at > high + 12);
  }
  private async point(pitch: number) {
    const heading = headingFor(this.s, this.body, this.wish) ?? this.heading;
    const turned = Math.abs(((heading - this.heading + 540) % 360) - 180);
    if (Math.abs(pitch - this.pitch) < 1.5 && turned < 1.5) return;
    await this.order(() => this.ctx.ship.pointNose({ pitch, heading }));
    this.pitch = pitch;
    this.heading = heading;
  }
  /** Shows the map, and puts the view back later. If the player has opened or closed it meanwhile, it stays so. */
  private async show(map: boolean) {
    if (map ? this.s.map : !this.map || !this.s.map) return;
    await this.order(() => this.ctx.screen.showMap({ open: map }));
    this.map = map;
  }
  /** Lets spent boosters go: straight along the path and at full thrust, so that they fall behind without touching. */
  private async shed() {
    const { s } = this;
    if (s.altitude < this.space && s.path_pitch !== null) {
      await this.push(100);
      await this.point(clamp(s.path_pitch, 0, 90));
      await this.wait(["pointed"], 4);
    }
    try {
      await this.fire();
    } catch (e) {
      // (it burns on as it is, as under Auto burn)
      if (!(e instanceof GaveUp)) throw e;
      this.kept = s.stage;
      return;
    }
    await this.wait(["burnout"], 4);
  }
  /** The next stage, only if nothing is lost by it: never a parachute, nor a tank with fuel in it. */
  private fire() {
    return this.order(() => this.ctx.ship.stage({ keep: true }));
  }
  /** Fires the next stage when nothing burns, or when it only drops what is spent. */
  private async stageIfSpent() {
    const { s } = this;
    if (s.thrust_to_weight > 0.01) {
      this.dry = this.dead = 0;
      if (s.next_drops_spent && s.stage !== this.kept) await this.shed();
      return;
    }
    // Full engines that give nothing are only starting, or the burn hasn't begun.
    if (s.engines_fueled) {
      if (++this.dead > PATIENCE) throw new GaveUp("No engine runs");
      return;
    }
    if (s.delta_v < 1 || s.stage >= s.stages)
      throw new GaveUp("Not enough fuel to reach orbit");
    if (++this.dry > TRIES) throw new GaveUp("No engine lights");
    await this.fire();
    await this.wait(["thrust_to_weight > 0.01"], 4);
  }

  async fly(): Promise<string> {
    await this.pilot.look();
    this.body = this.ctx.world.bodies.find((b) => b.name === this.s.body)!;
    const { space } = this.body;
    this.space = space;
    if ((this.s.periapsis ?? -1) > space) return "Already in orbit";
    this.throttle = this.s.throttle;
    this.lever = [this.throttle, this.throttle];
    if (this.wish.altitude < space * 1.05)
      throw new GaveUp(
        `An orbit of ${this.s.body} has to be higher than ${Math.ceil((space * 1.05) / 1000)} km`,
      );
    if (this.s.burns)
      throw new GaveUp("Delete the burns planned first: it plans its own");
    await this.order(() => this.ctx.ship.sas({ mode: "stability" }));
    for (let i = 0; i < 4; i++) {
      await this.climb(space);
      if (await this.coast(space)) break;
    }
    await this.round(space);
    const km = (m: number | null) => Math.round((m ?? 0) / 1000);
    return `In orbit: ${km(this.s.periapsis)} by ${km(this.s.apoapsis)} km`;
  }
  /** Under thrust until it coasts up as high as wished, with the drag still to come. */
  private async climb(space: number) {
    const top = `coasts_to > ${Math.round(this.wish.altitude)}`;
    while ((this.s.coasts_to ?? 0) < this.wish.altitude) {
      this.doing("climbing");
      if (this.leverMoved()) throw new GaveUp("the throttle was moved");
      await this.point(pitchFor(this.s, space));
      // Gently at the end, or it goes too high.
      const near = (this.s.coasts_to ?? 0) > this.wish.altitude * 0.9;
      await this.push(Math.min(throttleFor(this.s), near ? 40 : 100));
      await this.stageIfSpent();
      if (await this.wait([top], 0.7)) break;
    }
    await this.push(0);
  }
  /** Up out of the air. False: it has eaten too much of the height, so climb again. */
  private async coast(space: number) {
    this.doing("coasting up");
    if (this.s.altitude < space)
      await this.order(() => this.ctx.ship.sas({ mode: "prograde" }));
    this.pitch = NaN;
    await this.show(true);
    const low = Math.max(space * 1.03, this.wish.altitude * 0.97);
    const from = this.s.time;
    while (this.s.altitude < space) {
      if (this.s.warp <= 1 && this.s.time > from + LOOK && this.s.heat < 80)
        await this.order(() => this.ctx.clock.setWarp({ rate: 5 }));
      if ((this.s.apoapsis ?? 0) < low) {
        await this.order(() => this.ctx.clock.setWarp({ rate: 1 }));
        await this.show(false);
        await this.order(() => this.ctx.ship.sas({ mode: "stability" }));
        return false;
      }
      await this.wait(
        [`altitude > ${Math.round(space)}`, `apoapsis < ${Math.round(low)}`],
        this.s.warp > 1 ? 10 : 3,
      );
    }
    if (this.s.warp > 1)
      await this.order(() => this.ctx.clock.setWarp({ rate: 1 }));
    return true;
  }
  /** The player has the ship: nothing of the autopilot's may go on flying it. */
  async letGo() {
    if (this.auto) await this.ctx.ship.autoBurn({ on: false }).catch(() => {});
  }
  /**
   * The burn at the top flown by hand: level, and only as much up or down as keeps the height. For a ship too heavy to turn
   * in time for Auto burn: with the engines running it turns fast.
   */
  private async pushRound(space: number) {
    await this.order(() => this.ctx.ship.autoBurn({ on: false }));
    if (this.s.burns) await this.order(() => this.ctx.ship.deleteBurn());
    await this.order(() => this.ctx.ship.sas({ mode: "stability" }));
    this.throttle = this.s.throttle;
    const b = this.body;
    const done = Math.max(space * 1.03, this.wish.altitude * 0.95);
    while ((this.s.periapsis ?? -1) < done) {
      const R = b.radius + this.s.altitude;
      const g = b.mu / R ** 2;
      const falls = g - this.s.orbit_speed ** 2 / R;
      const push = Math.max(this.s.thrust_to_weight, 0.3) * g;
      const up = clamp((falls - this.s.climb / 10) / push, -0.4, 0.8);
      await this.point(Math.asin(up) * DEG);
      const near = (this.s.periapsis ?? -1) > -b.radius * 0.1;
      await this.push(near && this.s.thrust_to_weight > 1 ? 50 : 100);
      await this.stageIfSpent();
      if (await this.wait([`periapsis > ${Math.round(done)}`], 0.7)) break;
      if ((this.s.apoapsis ?? Infinity) > this.wish.altitude * 3) break;
    }
    await this.push(0);
  }
  /** The burn at the top that makes it an orbit; again if it fell short. */
  private async round(space: number) {
    for (let i = 0; i < 3 && (this.s.periapsis ?? -1) < space; i++) {
      this.doing("making the orbit round");
      if (!this.s.burns)
        await this.order(() =>
          this.ctx.ship.planCircularize({ at: "apoapsis" }),
        );
      if (!this.s.auto_burn) {
        this.auto = true;
        await this.order(() => this.ctx.ship.autoBurn({ on: true }));
      }
      // Time to look at the orbit it will be, and for Mission Control to tell of it.
      if ((this.s.to_burn ?? 0) > 60) await this.wait(["burnDone"], LOOK);
      if ((this.s.to_burn ?? 0) > 40) {
        await this.order(() => this.ctx.clock.warpTo({ what: "burn" }));
        await this.wait(["warp <= 1"], 15);
      }
      while ((this.s.to_burn ?? 0) > 10) await this.wait(["to_burn < 10"], 10);
      await this.show(false);
      let waited = 0;
      while (this.s.burns) {
        if (await this.wait(["burnDone"], 2)) break;
        const problem = this.s.plan.at(0)?.problem;
        if (problem) throw new GaveUp(problem);
        if (!this.s.auto_burn) throw new GaveUp("Auto burn stopped");
        const late = (this.s.to_burn ?? 0) < -4;
        const idle = late && this.s.thrust_to_weight < 0.01;
        waited = idle ? waited + 1 : 0;
        // (a stage let go of takes a moment to drift off, and Auto burn waits for that)
        if (waited > 2 && this.s.engines_fueled) {
          await this.pushRound(space);
          break;
        }
      }
    }
    await this.order(() => this.ctx.ship.autoBurn({ on: false }));
    if ((this.s.periapsis ?? -1) < space)
      throw new GaveUp("The orbit is still too low");
  }
}
