/**
 * Suit heat on spacewalks: how hot or cold each spacewalker is, 100 (overheated) to -100 (frozen through), 0 comfortable.
 * A thruster jet or an engine's plume on them, the flash of an explosion, a fouled suit in the sun and hot air heat them;
 * cold air and the dark chill them. Shade cools an overheated one fastest, sunlight warms a chilled one, and coming inside
 * sets them right at once. At 50 either way: the suit uses oxygen twice as fast. At 75: a level worse at repairs. At 100:
 * no work until back under 50. It never kills by itself. On Easy it only shows, and costs nothing (difficulty.ts). First
 * guesses, to tune by playing.
 */
import { partDef } from "../vessel/catalog";
import { orient } from "../vessel/craft";
import { BODIES } from "./bodies";
import { difficulty } from "./difficulty";
import { sunlight } from "./power";
import { around } from "./temperature";
import { conj, cross, dot, len, qRotate, scale, sub, type Vec3 } from "./vec";
import type { Out } from "./eva";
import type { Flight } from "./flight";

const WARM = 50;
const HOT = 75;
const OVER = 100;
/** The warm alarm is over below this. */
const CALM = 40;
/** A thruster's jet reaches this far (m), within this cosine of where it blows, at most this much a second. */
const JET = 6;
const CONE = 0.75;
const JET_HEAT = 12;
/** An engine's plume: this long (m), at most this much a second. */
const PLUME = 30;
const PLUME_HEAT = 30;
/** A flash gives this times the cube root of the fuel (kg) over the distance (m), and at most this; a moment's flash warms,
 * it doesn't overheat (nobody is sent to find shade after a crash). */
const FLASH = 40;
const FLASH_MOST = 80;
/** A fouled suit in sunlight gains this a second, up to HOT. */
const DIRT = 1;
/** Lost a second in sunlight, and in shadow. */
const COOL = 1 / 3;
const SHADE = 1;
/** K: air a suit takes in its stride. Colder or hotter, it loses or gains a second by how far out, and at most MOST. */
const COLD_AIR = 255;
const HOT_AIR = 330;
const PER_COLD = 1 / 100;
const PER_HOT = 1 / 400;
const MOST = 0.35;
/** Lost a second in the dark with no air round them. */
const DARK = 0.05;

/** How fast their oxygen goes: a warm suit's cooling works harder. */
export const oxygenUse = (o: { heat?: number }) =>
  difficulty().costs && Math.abs(o.heat ?? 0) >= WARM ? 2 : 1;

type Ship = Pick<
  Flight,
  | "def"
  | "fitted"
  | "rcsThrust"
  | "engines"
  | "rcs"
  | "crew"
  | "mode"
  | "body"
  | "r"
  | "q"
  | "t"
  | "stageIdx"
  | "bottomAt"
  | "say"
  | "alarm"
  | "clearAlarm"
>;

/** What is said at each stage. */
function said(name: string, stage: number, cold: boolean) {
  const costs = difficulty().costs;
  const out = cold ? "Get into the sun or go inside" : "Find shade";
  if (stage === 1)
    return `${name} is getting ${cold ? "cold" : "hot"}${costs ? `: the suit's ${cold ? "heater" : "cooling"} uses oxygen twice as fast` : ""}`;
  if (stage === 2)
    return `${name} is too ${cold ? "cold" : "hot"}${costs ? ": clumsy at repairs" : ""}. ${out}`;
  return `${name} ${cold ? "is frozen through" : "has overheated"}${costs ? `: no work until they ${cold ? "warm up" : "cool"}` : ""}. ${cold ? out : "Find shade or go inside"}`;
}

export class SuitHeat {
  /** The stage each has been told of: 1 warm, 2 too hot, 3 overheated. */
  private readonly told = new Map<string, number>();
  constructor(private readonly ship: Ship) {}

  /** One step of dt s. near: the ship is being flown close up, so its jets and plumes reach people. */
  step(dt: number, near: boolean) {
    if (!(dt > 0)) return;
    for (const o of this.ship.crew.out) this.one(o, dt, near);
    this.hush();
  }

  private one(o: Out, dt: number, near: boolean) {
    const sun = sunlight(BODIES[o.body], o.r, this.ship.t) > 0;
    let heat = o.heat ?? 0;
    const blown = near ? this.blown(o) : 0;
    const dirt = (o.foul ?? 0) >= 0.5 && sun ? DIRT : 0;
    const air = this.weather(o, sun);
    // What sets them back to comfortable: shade for the hot, sunlight for the chilled.
    const eases = heat > 0 === sun ? COOL : SHADE;
    if (blown > 0) heat += blown * dt;
    else if (dirt && air >= 0 && heat < HOT)
      heat = Math.min(HOT, heat + dirt * dt);
    else if (air) heat += (air * heat < 0 ? Math.sign(air) * eases : air) * dt;
    else if (!dirt)
      heat -= Math.sign(heat) * Math.min(Math.abs(heat), eases * dt);
    this.set(o, heat);
  }

  /** Heat a second from where they are: the air, and the dark where there is little of it. Under 0: they are chilled. */
  private weather(o: Out, sun: boolean) {
    const { K, air } = around(BODIES[o.body], o.r, this.ship.t);
    const dark = sun ? 0 : -DARK * (1 - air);
    if (!air) return dark;
    // (around() has already taken the air's share of how far it is from a mild day)
    const off =
      K < COLD_AIR
        ? (K - COLD_AIR) * PER_COLD
        : K > HOT_AIR
          ? (K - HOT_AIR) * PER_HOT
          : 0;
    return Math.max(-MOST, Math.min(MOST, off)) + dark;
  }

  /** Heat a second from the ship's jets and plumes where they are. */
  private blown(o: Out) {
    const s = this.ship;
    if (s.mode === "destroyed" || o.body !== s.body.id) return 0;
    const l = qRotate(conj(s.q), sub(o.r, s.r));
    const at: Vec3 = [l[0], l[1] + s.bottomAt(s.stageIdx), l[2]];
    return this.jets(at) + this.plumes(at);
  }

  private jets(at: Vec3) {
    const s = this.ship;
    const [p, r, y, ...move] = s.rcs.rcsFire;
    const mid: Vec3 = [
      0,
      (s.def.top[s.stageIdx] + s.def.bottom[s.stageIdx]) / 2,
      0,
    ];
    let heat = 0;
    for (const j of s.rcs.jets) {
      if (!s.fitted(j.i) || !s.rcsThrust(j.i, j.F, j.k)) continue;
      const firing =
        dot(j.dir, move) > 0.1 ||
        dot(cross(sub(j.pos, mid), j.dir), [p, r, y]) > 0.1;
      if (!firing) continue;
      const to = sub(at, j.pos);
      const d = len(to);
      if (d < JET && d > 0 && -dot(to, j.dir) / d > CONE)
        heat = Math.max(heat, JET_HEAT * (1 - d / JET));
    }
    return heat;
  }

  private plumes(at: Vec3) {
    const s = this.ship;
    let heat = 0;
    for (const e of s.engines.engs) {
      if (!s.engines.burning(e)) continue;
      const power = s.engines.throttleOf(e);
      const p = s.def.parts[e.part];
      const back = orient(p, [0, -1, 0]);
      const to = sub(at, p.pos);
      const along = dot(to, back);
      if (power <= 0 || along <= 0 || along >= PLUME) continue;
      const wide = partDef(p.def).rBot + 1.5 + 0.2 * along;
      if (len(sub(to, scale(back, along))) < wide)
        heat += PLUME_HEAT * power * (1 - along / PLUME);
    }
    return heat;
  }

  /** An explosion's flash on those outside, at: relative to the ship's body. */
  flash(at: Vec3, fuel: number, who: readonly Out[]) {
    if (!(fuel > 0)) return;
    for (const o of who) {
      if (o.body !== this.ship.body.id) continue;
      const d = Math.max(5, len(sub(o.r, at)));
      const gain = Math.min(FLASH_MOST, (FLASH * Math.cbrt(fuel)) / d);
      const was = o.heat ?? 0;
      if (gain > 1) this.set(o, Math.max(was, Math.min(HOT - 1, was + gain)));
    }
  }

  private set(o: Out, to: number) {
    const heat = Math.min(OVER, Math.max(-OVER, to));
    if (heat) o.heat = heat;
    else delete o.heat;
    if (Math.abs(heat) >= OVER) o.cooked = true;
    else if (Math.abs(heat) < WARM) delete o.cooked;
    this.tell(o, heat);
  }

  private tell(o: Out, heat: number) {
    const far = Math.abs(heat);
    const was = this.told.get(o.id) ?? 0;
    const now = o.cooked ? 3 : far >= HOT ? 2 : far >= WARM ? 1 : 0;
    if (now === 0 && far >= CALM) return;
    if (now === 0) {
      if (was) this.over(o.id);
      return;
    }
    if (now <= was) return;
    this.told.set(o.id, now);
    const cold = heat < 0;
    if (!was)
      this.ship.alarm(
        "heat",
        `suit:${o.id}`,
        `${o.name} is ${cold ? "cold" : "hot"}`,
      );
    this.ship.say(said(o.name, now, cold));
  }

  private over(id: string) {
    this.told.delete(id);
    this.ship.clearAlarm(`suit:${id}`);
  }
  /** Gone inside or lost: that alarm is over. */
  private hush() {
    for (const id of this.told.keys())
      if (!this.ship.crew.out.some((o) => o.id === id)) this.over(id);
  }
  /** A new flight or a load: the alarms that had sounded before are known, not new. Their keys and words. */
  restore(): [key: string, text: string][] {
    this.told.clear();
    return this.ship.crew.out
      .filter((o) => Math.abs(o.heat ?? 0) >= WARM || o.cooked)
      .map((o) => {
        const heat = o.heat ?? 0;
        this.told.set(o.id, o.cooked ? 3 : Math.abs(heat) >= HOT ? 2 : 1);
        return [`suit:${o.id}`, `${o.name} is ${heat < 0 ? "cold" : "hot"}`];
      });
  }
}
