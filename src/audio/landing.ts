/**
 * The way down: which height calls are due, and what's wrong with the approach. The heights are called on any
 * descent; the last metres and the speed, fuel and drift warnings only when landing on the engine. Where there is
 * no air, also (not on Hard) whether to land at all, whether the path down can be landed, and when to brake.
 */
import { BODIES, level, toOrbit } from "../sim/bodies";
import { landCost } from "../sim/transfer";
import { partDef } from "../vessel/catalog";
import { attachedAt, type Compiled } from "../vessel/craft";
import type { VoiceFrame } from "./voice";

const HEIGHTS = [10000, 5000, 1000, 500, 100]; // m above the ground
const FINAL = [20, 10, 5, 3, 1];
/** To spare, over what the way down and the way up cost. */
const SPARE = 1.03;
const WINGS = [1000, 500, 100, 20, 10, 5]; // a plane's, whatever its engine does

/** How a ship in orbit comes home under its parachute. drops: the next stage lets something go, and opens none. */
export interface WayHome {
  drops: boolean;
}
/** Null: it has no parachute, or no heat shield left with it, k stage events fired. */
export function wayHome(c: Compiled, k: number): WayHome | null {
  const opens = c.chutes.map((x) => x.stage).filter((n) => n >= k);
  if (!opens.length) return null;
  const last = Math.max(...opens);
  const shield = c.parts.some(
    (p) => partDef(p.def).kind === "shield" && attachedAt(c, p.seg, last + 1),
  );
  return shield
    ? {
        drops: !opens.includes(k) && c.segments.some((s) => s.detach === k),
      }
    : null;
}

export class Landing {
  /** s since the ship last stood on something. */
  airT = 0;
  private burnAgo = Infinity;
  private was = 0;
  private passed = new Set<number>();
  private warned = new Map<string, number>(); // warning → airT when last given
  private told = new Set<string>(); // airless advice given on this way down
  private steady = 0; // s the engine has been off, so the judgement is of the path as left
  private at = ""; // the ship and body being watched
  private judged = false; // and whether it has had its word on landing there (or has just left it)

  reset() {
    this.airT = 0;
    this.burnAgo = Infinity;
    this.was = 0;
    this.passed.clear();
    this.warned.clear();
    this.told.clear();
    this.steady = 0;
  }

  /** Coming down on the engine: no canopy, fuel left, and either burning or with nothing else to stop us. */
  private powered(f: VoiceFrame) {
    return (
      f.fuelFrac > 0.001 &&
      !f.chutes.some((c) => c > 0) &&
      (this.burnAgo < 8 || f.atmoTop === 0 || !f.chutes.some((c) => c === 0))
    );
  }

  /** Falling to an airless world (the path meets the ground): can it be landed, and if so how. */
  private airless(f: VoiceFrame): string[] {
    if (!f.ends && f.vDown < -5) this.told.clear(); // back up and away: the next way down is news again
    this.steady = f.thrusting ? 0 : this.steady + f.dt;
    // Not on the way up, and not while still arriving from afar (mission.ts has that).
    if (level === "hard" || f.atmoTop > 0 || f.pod || BODIES[f.body]?.star)
      return []; // a pod has nothing to brake with, and needn't; nobody lands on a star
    const { down, back } = this.fit(f);
    // Arriving (the path doesn't meet the ground yet): whether to land at all.
    if (!f.ends) {
      if (this.judged || this.steady <= 6) return [];
      this.judged = true;
      if (down === null && back)
        return [f.base ? "land_cleared_base" : "land_cleared"];
      if (down === null) return [f.base ? "land_base_only" : "land_no_return"];
      return [`land_no_${down}`];
    }
    if (f.vDown < -1 || !(f.apAlt > 0 && f.apAlt < Infinity)) return [];
    const out: string[] = [];
    const can = f.ends !== "impact";
    const once = (key: string, id = key) => {
      if (!this.told.has(key)) {
        this.told.add(key);
        out.push(id);
      }
    };
    // Too late for retrograde: the lines that ask for it would fly it into the ground.
    if (f.noseUp) {
      if (!f.thrusting) once("brake_up", "vac_brake_up");
      return out;
    }
    if (this.steady > 3) {
      if (can && !back && !f.base) once("can", "vac_oneway");
      else if (can) once("can", f.ends === "tight" ? "vac_tight" : "vac_can");
      else {
        once(
          "cannot",
          f.lacks === "fuel" || f.lacks === "thrust" || f.lacks === "late"
            ? `vac_no_${f.lacks}`
            : "vac_no",
        );
      }
    }
    // A little ahead of the last moment (the judged burn is one at full throttle), so there is some to ease off with.
    if (can && f.brakeIn !== null) {
      if (f.brakeIn <= 4) once("vac_brake");
      else if (f.brakeIn <= 35) once("vac_brake_soon");
    }
    if (
      f.thrusting &&
      this.told.has("can") &&
      f.height > 100 &&
      f.vDown > 5 &&
      f.drift < Math.max(3, 0.15 * f.speed)
    ) {
      once("vac_straight");
    }
    return out;
  }

  /**
   * Is this ship fit to land at this airless world (`down`: null, or the first thing against it), and with enough to get
   * back up afterwards. From a low orbit, with room to spare.
   */
  private fit(f: VoiceFrame) {
    const B = BODIES[f.body];
    const lands = SPARE * landCost(B);
    const g = B.mu / (B.radius * B.radius);
    const thrust = f.brake + B.mu / (B.radius + f.altitude) ** 2; // m/s² at full throttle
    const down = !f.control
      ? "control"
      : !f.power
        ? "power"
        : thrust < 1.3 * g
          ? "engine"
          : !f.legs
            ? "legs"
            : f.dvLeft < lands
              ? "fuel"
              : null;
    return {
      down,
      back: down === null && f.dvLeft >= lands + SPARE * toOrbit(B),
    };
  }

  private levels(f: VoiceFrame) {
    if (f.wings) return WINGS;
    return this.powered(f) ? [...HEIGHTS, ...FINAL] : HEIGHTS;
  }

  /** The calls due this frame, in the order to say them. */
  update(f: VoiceFrame): string[] {
    const key = `${f.ship}:${f.body}`;
    // News only to a ship seen arriving: not to one just switched to, or loaded, that is there already.
    if (key !== this.at) {
      this.judged = !this.at.startsWith(`${f.ship}:`);
      this.at = key;
      this.steady = 0;
    }
    if (f.landed || f.padSeq !== null) {
      this.judged = true;
      this.reset();
      return [];
    } // lifting off again is not arriving
    this.airT += f.dt;
    this.burnAgo = f.thrusting ? 0 : this.burnAgo + f.dt;
    for (const h of this.passed)
      if (f.height > h * 1.3 + 5) this.passed.delete(h); // climbed away: call it again
    const was = this.was;
    this.was = f.height;
    const advice = this.airless(f);
    if (f.vDown < 0.2) return advice;
    const crossed = this.levels(f).filter(
      (h) => was > h && f.height <= h && !this.passed.has(h),
    );
    if (!crossed.length) return advice;
    for (const h of crossed) this.passed.add(h);
    const h = crossed[crossed.length - 1];
    // The most urgent thing not said just now, so one complaint doesn't crowd out the rest. At one metre it's too late.
    const wrong =
      h > 1
        ? this.wrong(f, h).find(
            (id) => this.airT - (this.warned.get(id) ?? -Infinity) >= 6,
          )
        : undefined;
    if (!wrong) return [`h_${h}`, ...advice];
    this.warned.set(wrong, this.airT);
    return [`h_${h}`, wrong, ...advice];
  }

  /** What's wrong with the approach at this height, most urgent first. */
  private wrong(f: VoiceFrame, h: number) {
    const powered = !f.wings && this.powered(f);
    // Too fast: more than full thrust can stop with room to spare, or than anyone can react to near the ground.
    const safe =
      (f.brake > 0 ? Math.min(Math.sqrt(1.2 * f.brake * h), h / 4) : h / 4) + 4;
    return [
      powered && (f.vDown > safe || f.late) && "land_fast",
      f.gear === false && h <= 1000 && "land_gear",
      powered && h <= 500 && f.drift > Math.max(2, h / 20) && "land_drift",
      powered &&
        f.thrusting &&
        h >= 100 &&
        f.vDown < Math.min(h / 40, 30) &&
        "land_waste",
    ].filter((x): x is string => !!x);
  }

  /** Game seconds until the next height call or the ground, so chatter doesn't run into it. */
  next(f: VoiceFrame) {
    if (f.landed || f.padSeq !== null || f.vDown < 1) return Infinity;
    return (
      (f.height - (this.levels(f).find((h) => h < f.height) ?? 0)) / f.vDown
    );
  }
}
