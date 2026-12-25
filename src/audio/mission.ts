/**
 * Coaching a trip to Selene, on Easy and Standard only: what this rocket can do, the burn to plan next, how the path
 * looks, and whether there's fuel left to get home. It watches the flight and names each call once; how a line behaves
 * is in lines.ts, its words in scripts/voice-manifest.json.
 */
import { level, SELENE, TELLUS } from "../sim/bodies";
import { lowOrbit } from "../sim/transfer";
import { reaches } from "./ascent";
import type { VoiceFrame } from "./voice";

/** What each part of the journey costs, m/s, from the worlds as they are (down and up with room to spare). */
export function costs() {
  const r1 = lowOrbit(TELLUS);
  const r2 = lowOrbit(SELENE);
  const a = SELENE.orbit!.a;
  const mu = TELLUS.mu;
  const at = (r1 + a) / 2;
  const v1 = Math.sqrt(mu / r1);
  const v2 = Math.sqrt(SELENE.mu / r2);
  const vinf = Math.sqrt(mu / a) - Math.sqrt(mu * (2 / a - 1 / at));
  const cap = Math.sqrt(vinf ** 2 + (2 * SELENE.mu) / r2) - v2;
  return {
    ascent: 1.5 * v1,
    out: Math.sqrt(mu * (2 / r1 - 1 / at)) - v1,
    cap,
    home: cap,
    down: 1.2 * v2,
    up: 1.15 * v2,
  };
}

export type Trip = "land" | "orbit" | "small";
/** Which trip a rocket with this much delta-v can make, from the pad or from orbit. back: and come home, as it has to with somebody aboard. */
export function sizeUp(
  dv: number,
  legs: boolean,
  orbiting: boolean,
  back = true,
): Trip {
  const c = costs();
  if (!back) c.home = c.up = 0;
  const there = (orbiting ? 0 : c.ascent) + c.out + c.cap + c.home;
  return legs && dv >= there + c.down + c.up
    ? "land"
    : dv >= there
      ? "orbit"
      : "small";
}

// m/s on the pad: over this it is built for the planets.
const FAR_DV = 10_000;

/**
 * The welcome says what the rocket is evidently for, so nobody is sent where it can't go (false: the plain one, which
 * means orbit). Selene is only named to a ship that can get there and back, and not on Hard.
 */
export function opener(f: VoiceFrame) {
  if (!reaches(f)) return "welcome_hop";
  if (level === "hard") return false;
  // (nobody aboard: a satellite, as far as anybody knows, unless Selene is what it aims at)
  if (!f.crewed)
    return f.target === SELENE.id ? "welcome_selene" : "welcome_orbit";
  const trip = sizeUp(f.dvLeft, f.legs, false);
  if (trip !== "small" && f.target === SELENE.id) return "welcome_moon";
  if (f.dvLeft >= FAR_DV) return "welcome_far";
  return trip === "land"
    ? "welcome_lander"
    : trip === "orbit"
      ? "welcome_selene"
      : "welcome_orbit";
}

const WIDE = 200_000; // m: passing Selene further out than this wants a correction
const STEEP = 5_000; // m: coming home with the low point under this is coming in steep

/** How far a trip has got, kept with the world. */
export interface TripNote {
  trip: Trip | null;
  visited: boolean;
  captured: boolean;
  beenDown: boolean;
  said: string[];
}

export class Mission {
  /** What was said, under which key, and the line it was. */
  private said = new Map<string, string>();
  private trip: Trip | null = null;
  private visited = false; // been in Selene's pull
  private captured = false; // in orbit there
  private beenDown = false;
  private steady = 0; // s the path has been left alone
  private ship = "";

  /** On the way back from Selene: a low point inside the air is meant, so the launch's orbit coaching stays quiet. */
  get homebound() {
    return this.visited && this.aim;
  }
  private aim = false; // aimed at Selene, home or nothing: not on the way to another world

  reset() {
    this.said.clear();
    this.trip = null;
    this.visited = this.captured = this.beenDown = false;
    this.steady = 0;
  }
  /** This line wasn't heard: it can be said again. */
  unsay(id: string) {
    for (const [k, v] of this.said) if (v === id) this.said.delete(k);
  }
  note(ship: string): TripNote | null {
    const { trip, visited, captured, beenDown } = this;
    return ship === this.ship && (trip || visited)
      ? {
          trip,
          visited,
          captured,
          beenDown,
          said: [...this.said.keys()].filter((k) => !k.startsWith("now")),
        }
      : null; // burns are numbered anew
  }
  recall(ship: string, n?: TripNote | null) {
    this.reset();
    this.ship = ship;
    if (!n || typeof n !== "object") return;
    this.trip =
      n.trip === "land" || n.trip === "orbit" || n.trip === "small"
        ? n.trip
        : null;
    this.visited = n.visited === true;
    this.captured = n.captured === true;
    this.beenDown = n.beenDown === true;
    if (Array.isArray(n.said))
      for (const k of n.said) this.said.set(String(k), "");
  }

  update(f: VoiceFrame): string[] {
    const out: string[] = [];
    if (f.ship !== this.ship) {
      this.reset();
      this.ship = f.ship;
    }
    if (level === "hard") return out;
    const say = (id: string, key = id) => {
      if (!this.said.has(key)) {
        this.said.set(key, id);
        out.push(id);
      }
    };
    const atHome = f.body === TELLUS.id;
    const atSelene = f.body === SELENE.id;
    this.aim =
      f.target === null || f.target === SELENE.id || f.target === TELLUS.id;
    if (
      f.target !== SELENE.id &&
      !(this.aim && (this.visited || (atSelene && this.trip)))
    )
      return out;
    if (!atSelene && !atHome) return out;
    const c = costs();
    const low = SELENE.terrain.maxHeight + 1_500;
    const next = f.plan[0];
    if (f.plan.length && !f.enough && !f.thrusting) say("moon_over");
    // Flying a burn by hand: when to light it.
    if (
      next &&
      (next.kind === "intercept" ||
        next.kind === "capture" ||
        next.kind === "return") &&
      next.state === "ready" &&
      !f.auto &&
      !f.thrusting &&
      !f.landed &&
      f.toBurn <= 1 &&
      f.toBurn > -20
    ) {
      say("moon_now", `now${next.id}`);
    }
    /** Says it once the engine has been off a few seconds, so the path has settled. */
    const settled = (quiet: boolean) => {
      this.steady = quiet ? this.steady + f.dt : 0;
      return this.steady > 4;
    };

    if (atSelene) {
      this.visited = true;
      this.trip ??= f.legs ? "land" : "orbit"; // a flight taken up there
      const bound = f.apAlt < SELENE.soi - SELENE.radius;
      if (f.landed) {
        this.captured = false;
        if (f.rest) {
          this.beenDown = true;
          say("moon_landed");
          if (f.dvLeft >= c.up + c.home && f.dvLeft < 1.1 * (c.up + c.home))
            say("moon_fuel", "fuel_ground");
        }
      } else if (!bound) {
        if (
          !this.captured &&
          !this.beenDown &&
          f.vDown > 0 &&
          settled(!f.thrusting)
        ) {
          // on the way in, not leaving
          say(
            f.plan.some((m) => m.kind === "capture")
              ? "moon_arrive_set"
              : "moon_arrive",
          );
          if (f.peAlt < low) say("moon_low_near");
        }
      } else if (!f.thrusting && f.peAlt > low) {
        this.captured = true;
        if (f.dvLeft < c.home || (!f.crewed && !f.legs)) {
          /* every line here says to go home, and it can't, or has nobody to bring there */
        } else if (this.beenDown) say("moon_again");
        else if (this.trip !== "land") say("moon_around");
        else
          say(
            f.legs && f.dvLeft >= c.down + c.up + c.home
              ? "moon_down"
              : "moon_no_land",
          );
      } else if (this.beenDown && f.vDown < -3) say("moon_up");
      else if (
        !this.beenDown &&
        this.captured &&
        f.peAlt < low &&
        f.dvLeft >= c.up + c.home &&
        f.dvLeft < c.up + c.home + f.speed
      ) {
        say("moon_fuel", "fuel_descent"); // on the way down, with that speed still to brake
      }
      return out;
    }

    // Falling back from as far out as Selene, and not to pass it again: that is the way home, whatever was known of the trip.
    const far = 0.7 * SELENE.orbit!.a;
    if (
      !f.landed &&
      !f.thrusting &&
      f.passSelene === null &&
      f.apAlt > far &&
      f.peAlt < f.atmoTop &&
      f.vDown > 0
    ) {
      this.visited = true;
    }
    if (this.visited) {
      // on the way home
      if (f.landed && f.rest) {
        this.reset();
        return out;
      } // and back
      if (
        settled(
          !f.thrusting && !f.landed && !f.plan.length && f.altitude > f.atmoTop,
        )
      ) {
        say(
          f.peAlt > 0.7 * f.atmoTop
            ? "moon_home_high"
            : f.peAlt < STEEP
              ? "moon_home_steep"
              : "moon_home",
        );
      }
      return out;
    }

    // On the way out. What the rocket can do: on the pad, and again once in orbit.
    const orbiting =
      !f.landed &&
      !f.thrusting &&
      f.peAlt > f.atmoTop &&
      Number.isFinite(f.apAlt);
    const gone = f.passSelene !== null || f.apAlt > far;
    // (its lines tell of coming home: for a ship that can only go there, nothing is said)
    const sizing = (trip: Trip) => {
      if (trip !== "small" && sizeUp(f.dvLeft, f.legs, orbiting) !== trip)
        return;
      say(trip === "small" ? "moon_small" : `moon_can_${trip}`, `size_${trip}`);
    };
    if (f.padSeq !== null && f.padSeq < 0) {
      this.trip = sizeUp(f.dvLeft, f.legs, false, f.crewed);
      if (![...this.said.keys()].some((k) => k.startsWith("size_")))
        sizing(this.trip);
      return out;
    }
    const intercept = f.plan.some((m) => m.kind === "intercept");
    if (orbiting && !gone) {
      const can = sizeUp(f.dvLeft, f.legs, true, f.crewed);
      if (can === "small") {
        if (this.trip && this.trip !== "small") say("moon_spent");
        else sizing(can);
        this.trip = can;
        return out;
      }
      if (
        !this.trip ||
        this.trip === "small" ||
        (this.trip === "land" && can === "orbit")
      ) {
        sizing(can);
        this.trip = can;
      }
      if (!intercept) say("moon_plan");
      else {
        if (!f.auto) say("moon_leave");
        if (f.crewed && !f.plan.some((m) => m.kind === "return"))
          say("moon_more");
      }
    }
    if (settled(gone && !f.thrusting && !f.landed && !intercept)) {
      const pass = f.passSelene;
      say(
        pass === null
          ? "moon_miss"
          : pass < low
            ? "moon_low"
            : pass > WIDE
              ? "moon_wide"
              : "moon_coast",
      );
      if (f.dvLeft < 1.1 * (c.cap + c.home)) say("moon_fuel", "fuel_coast");
    }
    return out;
  }
}
