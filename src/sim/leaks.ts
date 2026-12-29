/**
 * Leaks and tank implosion: two outcomes of the damage tree (damage.ts), not systems of their own. A leak is minor: a fuel
 * leak drains one tank slowly, a cabin leak lets the air thin (never past what a crew can live in), and neither needs a fix
 * to survive. An engineer can patch a leak outside (the "hull" work, command.ts). Both spray out of the hole
 * (`Snapshot.leaking`), and what comes out of a tank adds to the gas about the ship (haze.ts). Both show in `Snapshot.faults` (so the
 * cockpit glitches) and sound an alarm that stops time warp, once (alarm.ts). Tanks have vent valves that let them
 * back up to pressure while the ship has power. On a flat battery the valves stay shut, and a tank left hollow in a
 * vacuum crushes when it meets thick air: the catastrophic end of the same tree.
 */
import { partDef } from "../vessel/catalog";
import { PROPELLANTS } from "../vessel/propellants";
import { ATM } from "./bodies";
import { damageOf, HURT_WORDS, type DamageLevel } from "./damage";
import type { AlarmKind } from "./alarm";
import type { Fault } from "./faults";
import type { Flight } from "./flight";

/** The share of a tank that leaks out each second at each size 1..3. */
const FUEL_RATE = [0, 0.0002, 0.0006, 0.002];
/** 1/s: how fast the cabin air follows the floor it leaks towards, by size. */
const AIR_RATE = [0, 1 / 1800, 1 / 600, 1 / 200];
/** The cabin air a leak lets down to, never lower (so nobody dies of a minor leak), and how fast a mended cabin fills. */
const AIR_FLOOR = 0.7;
const REFILL = 1 / 60;
/** What a tank leak of each size adds to the gas about the ship, as seconds of thrusters a second (haze.ts). */
const GAS = [0, 0.05, 0.12, 0.22];
/** What a tank's walls take against outside pressure, kPa (a cold soak makes them weaker), and how empty "hollow" is. */
const WALLS = 40;
const WALLS_COLD = 24;
const COLD = 150;
const HOLLOW = 0.1;
const REFILLED = 0.3;
const VACUUM = 2;

type Ship = Pick<
  Flight,
  | "def"
  | "power"
  | "prop"
  | "fitted"
  | "body"
  | "breathing"
  | "say"
  | "wear"
  | "tTop"
  | "tBot"
  | "realTime"
  | "mode"
  | "crew"
  | "haze"
> & {
  alarm(kind: AlarmKind, key: string, text: string): boolean;
  clearAlarm(key: string): void;
};

/** A hole something is coming out of: the part it is in, how bad it is, and the propellant (absent: the cabin's air). */
export interface Leaking {
  part: number;
  size: number;
  fuel?: string;
}

export interface LeakSave {
  fuel?: [number, number][];
  cabin?: number;
  /** The part that was hit. */
  cabinAt?: number;
  /** Cabin pressure, twice over: the second was its oxygen, and the shape of a save stays. */
  air?: [number, number];
  sealed?: number[];
}

export class Leaks {
  /** Tank part → size 1..3. */
  private fuel = new Map<number, number>();
  private cabin = 0;
  private cabinAt?: number;
  /** Cabin pressure, 1 is normal. */
  private air = 1;
  /** Tanks left hollow with a vacuum in them. */
  private sealed = new Set<number>();
  constructor(private readonly ship: Ship) {}

  get cabinLeaking() {
    return this.cabin > 0;
  }
  get any() {
    return this.fuel.size > 0 || this.cabin > 0;
  }
  private isTank(i: number) {
    return partDef(this.ship.def.parts[i].def).prop > 0;
  }
  /** A closed capsule with somebody aboard the ship, a passenger too: a probe core has no air to lose, and an empty ship nobody to tell. */
  private isCabin(i: number) {
    const d = partDef(this.ship.def.parts[i].def);
    return (
      d.kind === "pod" &&
      !!d.crew &&
      !d.crew.sit &&
      this.ship.crew.aboard.some((c) => this.ship.fitted(c.part))
    );
  }
  /** The leak, hurt by a blow, as a level of damage at a part (-1: the ship). A tank leaks fuel, a capsule leaks air. */
  hurt(level: DamageLevel, part: number) {
    if (level < 1) return;
    const p = this.ship.def.parts;
    let i = part;
    if (i < 0 || !p[i] || !this.ship.fitted(i)) {
      i = p.findIndex((_, k) => this.ship.fitted(k) && this.isCabin(k));
      if (i < 0)
        i = p.findIndex((_, k) => this.ship.fitted(k) && this.isTank(k));
    }
    if (i < 0) return;
    if (this.isTank(i)) this.startFuel(i, level);
    else if (this.isCabin(i)) this.startCabin(level, i);
  }
  /** The alarm's words: what is coming out of that tank. */
  named(i: number) {
    const fuel = this.ship.def.pools[this.ship.def.parts[i]?.pool]?.fuel;
    const p = PROPELLANTS[fuel ?? ""];
    return `${p ? p.name : "Fuel"} leak`;
  }
  private startFuel(i: number, size: number) {
    if (this.fuel.has(i)) return;
    this.fuel.set(i, size);
    this.ship.say(
      `A tank is ${HURT_WORDS[size]} and leaking, slowly. An engineer can patch it`,
    );
    this.ship.alarm("leak", `leak:fuel:${i}`, this.named(i));
  }
  private startCabin(size: number, i: number) {
    if (this.cabin) return;
    this.cabin = size;
    this.cabinAt = i;
    this.ship.say(
      `The cabin is ${HURT_WORDS[size]} and leaking air, slowly. An engineer can patch it`,
    );
    this.ship.alarm("air", "leak:cabin", "Cabin leak");
  }
  /** The air load on the hull has gone past its limit: it may spring a seam in the cabin. */
  overpressure(load: number) {
    if (damageOf({ kind: "air", load }).level === 3) this.hurt(1, -1);
  }
  /** An engineer patches every leak. False: none to patch. */
  mend() {
    if (!this.any) return false;
    for (const i of this.fuel.keys()) this.ship.clearAlarm(`leak:fuel:${i}`);
    this.ship.clearAlarm("leak:cabin");
    this.fuel.clear();
    this.cabin = 0;
    this.ship.say("Leak patched");
    return true;
  }
  /** One step of dt s: fuel drains, the cabin air follows its floor, and a hollow tank may crush. */
  step(dt: number) {
    if (dt <= 0) return;
    const { def, prop } = this.ship;
    for (const [i, size] of this.fuel) {
      const d = partDef(def.parts[i].def);
      if (!this.ship.fitted(i)) {
        this.fuel.delete(i);
        this.ship.clearAlarm(`leak:fuel:${i}`);
      } else if (prop[def.parts[i].pool] > 0) {
        prop[def.parts[i].pool] = Math.max(
          0,
          prop[def.parts[i].pool] - d.prop * FUEL_RATE[size] * dt,
        );
        this.ship.haze.jets(GAS[size] * dt);
      }
    }
    const goal = this.cabin ? AIR_FLOOR : 1;
    const k = this.cabin ? AIR_RATE[this.cabin] : REFILL;
    if (this.air !== goal) {
      this.air = goal + (this.air - goal) * Math.exp(-k * dt);
      if (Math.abs(this.air - goal) < 0.002) this.air = goal;
    }
    this.crush();
  }
  /** Hollow tanks in thick air: marked, creased (a leak), then crushed and gone. Vent valves prevent it with power. */
  private crush() {
    if (!this.ship.power.dead) return this.sealed.clear();
    const { def, prop } = this.ship;
    const outside = (ATM / 1000) * this.ship.breathing.pressed;
    const cold = Math.min(this.ship.tTop, this.ship.tBot) < COLD;
    const caps = new Map<number, number>();
    def.parts.forEach((p, i) => {
      if (this.ship.fitted(i))
        caps.set(p.pool, (caps.get(p.pool) ?? 0) + partDef(p.def).prop);
    });
    const crushed: number[] = [];
    def.parts.forEach((p, i) => {
      if (!this.isTank(i) || !this.ship.fitted(i)) return;
      const fill = prop[p.pool] / Math.max(1, caps.get(p.pool) ?? 1);
      if (fill > REFILLED) this.sealed.delete(i);
      else if (fill < HOLLOW && outside < VACUUM) this.sealed.add(i);
      if (!this.sealed.has(i)) return;
      const hurt = damageOf({
        kind: "crush",
        outside,
        inside: 0,
        walls: cold ? WALLS_COLD : WALLS,
      }).level;
      if (hurt === 3) crushed.push(i);
      else if (hurt === 2) this.startFuel(i, 1);
    });
    if (!crushed.length) return;
    for (const i of crushed) this.sealed.delete(i);
    // With what hangs on each; one that holds somebody's seat up is not lost.
    const gave: number[] = [];
    const off = crushed.flatMap((i) => {
      const parts = this.ship.wear.comesAway(i, "a tank imploded") ?? [];
      if (parts.length) gave.push(i);
      return parts;
    });
    if (!off.length) return;
    this.ship.realTime();
    const names = this.ship.wear.breakOff(off);
    this.ship.alarm("implosion", `implode:${gave.join(",")}`, "Tank imploded");
    this.ship.say(
      `${names.join(", ")} imploded: the battery was flat, so the vent valves stayed shut and the empty tank couldn't take thick air`,
    );
  }
  /** Snapshot.leaking: what comes out where, for the drawing. Absent: nothing does. */
  view(): { leaking?: Leaking[] } {
    const { def, prop } = this.ship;
    const out: Leaking[] = [];
    for (const [i, size] of this.fuel) {
      const { pool } = def.parts[i];
      if (this.ship.fitted(i) && prop[pool] > 0)
        out.push({ part: i, size, fuel: def.pools[pool].fuel });
    }
    if (this.cabin) {
      const pod = (i: number) =>
        this.ship.fitted(i) && partDef(def.parts[i].def).kind === "pod";
      // (a save from before the part was kept: the first cabin there is)
      const at = def.parts[this.cabinAt ?? -1]
        ? this.cabinAt!
        : def.parts.findIndex((_, i) => pod(i));
      if (at >= 0 && pod(at)) out.push({ part: at, size: this.cabin });
    }
    return out.length ? { leaking: out } : {};
  }
  /** What the cockpit meters show. */
  faults(): Fault[] {
    const out: Fault[] = [];
    const fuel = Math.max(0, ...this.fuel.values());
    if (fuel) out.push({ system: "fuel", level: fuel as 1 | 2 | 3 });
    if (this.cabin)
      out.push({ system: "cabin", level: this.cabin as 1 | 2 | 3 });
    return out;
  }
  /** Snapshot.cabin: absent while it is normal. */
  cabinAir() {
    return this.air < 1 ? { pressure: this.air } : undefined;
  }
  save(): { leaks?: LeakSave } {
    if (!this.any && !this.sealed.size) return {};
    return {
      leaks: {
        ...(this.fuel.size ? { fuel: [...this.fuel] } : {}),
        ...(this.cabin ? { cabin: this.cabin, cabinAt: this.cabinAt } : {}),
        ...(this.air < 1
          ? { air: [this.air, this.air] as [number, number] }
          : {}),
        ...(this.sealed.size ? { sealed: [...this.sealed] } : {}),
      },
    };
  }
  restore(s: LeakSave | undefined, parts: number) {
    this.fuel = new Map((s?.fuel ?? []).filter(([i]) => i < parts));
    this.cabinAt = s?.cabinAt;
    // (a save may say a probe core leaks air)
    const at = this.cabinAt ?? -1;
    const def = at >= 0 && at < parts ? this.ship.def.parts[at] : null;
    this.cabin = def && !partDef(def.def).crew ? 0 : (s?.cabin ?? 0);
    this.air = s?.air?.[0] ?? 1;
    this.sealed = new Set((s?.sealed ?? []).filter((i) => i < parts));
  }
}
