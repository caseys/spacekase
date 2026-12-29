/**
 * Gas fouling on spacewalks: gas let out beside the ship flown hangs about it as a haze,
 * fouls the suits of whoever is outside near it, and comes inside on a fouled suit as fumes. On every level; what it costs
 * goes by the level (difficulty.ts). The sim's own numbers, never read from the drawing, and first guesses, to tune by playing.
 */
import { partDef } from "../vessel/catalog";
import { orient } from "../vessel/craft";
import { BODIES } from "./bodies";
import { sunlight } from "./power";
import { add, conj, len, qRotate, sub, type Vec3 } from "./vec";
import type { Out } from "./eva";
import type { Fault } from "./faults";
import type { Flight } from "./flight";
import type { FlightSave } from "./protocol";

/** What the haze gains: a second of thrusters at full, an engine lighting or stopping. */
const JETS = 0.04;
const PUFF = 0.25;
/** Where cold tanks venting hold it, on their own. */
const TRICKLE = 0.1;
/** s: how fast it thins by itself, and while a burning engine leaves it behind. */
const THIN = 90;
const LEFT = 5;
/** A suit fouls this near the ship (m) in a haze over this, right through in this many s of the thickest. */
const NEAR = 15;
const DIRTY = 0.3;
const FOUL = 120;
/** s to bake clean in sunlight, and how much longer in shadow. */
const BAKE = 600;
const SHADE = 3;
const FOULED = 0.5;
/** s the cabin's air smells of it. */
const FUMES = 600;
/** Thinner air than this (kg/m³) takes nothing away. */
const AIR = 1e-4;
/** Less haze than this is none. */
const TRACE = 0.001;
/** s of game time from one look to the next: it is slow. */
const EVERY = 0.25;

/** A suit dirty enough to run hot in the sun (suitHeat.ts) and to bring fumes inside. */
const fouled = (o: { foul?: number }) => (o.foul ?? 0) >= FOULED;

/** What is left of the haze and the fumes on a ship left alone until t. */
export function thinnedBy(
  s: FlightSave,
  t: number,
): Pick<FlightSave, "haze" | "fumes"> {
  const dt = Math.max(0, t - s.t);
  const haze = (s.haze ?? 0) * Math.exp(-dt / THIN);
  const fumes = (s.fumes ?? 0) - dt;
  return {
    ...(s.haze && { haze: haze > TRACE ? haze : undefined }),
    ...(s.fumes && { fumes: fumes > 0 ? fumes : undefined }),
  };
}

type Ship = Pick<
  Flight,
  | "def"
  | "fitted"
  | "engines"
  | "breathing"
  | "crew"
  | "mode"
  | "body"
  | "r"
  | "q"
  | "t"
  | "stageIdx"
  | "bottomAt"
  | "say"
>;

export class Haze {
  /** 0..1, about the ship. */
  private thick = 0;
  /** s the cabin still smells of fumes. */
  fumes = 0;
  /** Cold tanks are venting: as boiloff.ts last saw them. */
  venting = false;
  /** The engines burning at the last look, by part: absent just after a load or a new flight. */
  private lit?: Set<number>;
  /** s since the last look. */
  private since = 0;
  constructor(private readonly ship: Ship) {}

  /** Thrusters ran: s seconds' worth at full. */
  jets(s: number) {
    this.thick = Math.min(1, this.thick + JETS * s);
  }
  /** Each engine that lit or stopped gives a puff. Returns whether any burns. */
  private puffs() {
    const { engines } = this.ship;
    const fresh = !this.lit;
    const lit = (this.lit ??= new Set());
    let changed = 0;
    for (const e of engines.engs) {
      const on = engines.burning(e) && engines.throttleOf(e) > 0;
      if (on === lit.has(e.part)) continue;
      if (on) lit.add(e.part);
      else lit.delete(e.part);
      changed++;
    }
    if (!fresh) this.thick = Math.min(1, this.thick + PUFF * changed);
    return lit.size > 0;
  }
  /** h s more, once everyone outside has moved. The ship's haze goes on with nobody out: who comes out next is met by it. */
  step(h: number) {
    this.since += h;
    if (this.since < EVERY) return;
    const dt = this.since;
    this.since = 0;
    const tau = this.puffs() ? LEFT : THIN;
    const none = this.ship.breathing.air() > AIR;
    const thick = none ? 0 : this.thick;
    // s of this step the haze is thick enough to foul, and how much of it goes by in them
    const foulFor =
      thick > DIRTY ? Math.min(dt, tau * Math.log(thick / DIRTY)) : 0;
    const dose = thick * tau * (1 - Math.exp(-foulFor / tau));
    const k = Math.exp(-dt / tau);
    const vents = this.venting && !none && this.ship.mode !== "destroyed";
    this.thick = thick * k + (vents ? TRICKLE * (1 - k) : 0);
    this.fumes = Math.max(0, this.fumes - dt);
    for (const o of this.ship.crew.out) this.suit(o, dt, foulFor, dose);
  }
  private near(o: Out) {
    const s = this.ship;
    if (s.mode === "destroyed" || o.body !== s.body.id) return false;
    const l = qRotate(conj(s.q), sub(o.r, s.r));
    const at: Vec3 = [l[0], l[1] + s.bottomAt(s.stageIdx), l[2]];
    return s.def.parts.some((p, i) => {
      const d = partDef(p.def);
      const mid = add(p.pos, orient(p, [0, d.h / 2, 0]));
      const wide = Math.max(d.rTop, d.rBot, d.h / 2);
      return s.fitted(i) && len(sub(at, mid)) - wide < NEAR;
    });
  }
  /** Their suit fouls in the haze, or bakes clean away from it. */
  private suit(o: Out, dt: number, foulFor: number, dose: number) {
    const near = foulFor > 0 && this.near(o);
    let foul = (o.foul ?? 0) + (near ? dose / FOUL : 0);
    const away = near ? dt - foulFor : dt;
    if (foul > 0 && away > 0) {
      const sun = sunlight(BODIES[o.body], o.r, this.ship.t) > 0;
      foul -= away / (sun ? BAKE : BAKE * SHADE);
    }
    const was = fouled(o);
    if (foul > 0) o.foul = Math.min(1, foul);
    else delete o.foul;
    if (!was && fouled(o))
      this.ship.say(`${o.name}'s suit is fouled: it will run hot in the sun`);
  }
  /** Somebody has come in through a hatch: a fouled suit brings the fumes with it. */
  came(o: { name: string; foul?: number }) {
    if (!fouled(o)) return;
    this.fumes = FUMES;
    this.ship.say(`${o.name} is aboard, and brought fumes inside`);
  }
  /** What the cockpit meters show. */
  faults(): Fault[] {
    return this.fumes > 0 ? [{ system: "cabin", level: 2 }] : [];
  }
  /** Snapshot.haze: absent with none. */
  view(): { haze?: number } {
    return this.thick > TRACE ? { haze: this.thick } : {};
  }
  save(): Pick<FlightSave, "haze" | "fumes"> {
    return { ...this.view(), ...(this.fumes > 0 && { fumes: this.fumes }) };
  }
  restore(s: Pick<FlightSave, "haze" | "fumes"> | undefined) {
    this.thick = s?.haze ?? 0;
    this.fumes = s?.fumes ?? 0;
    this.venting = false;
    this.lit = undefined;
    this.since = 0;
  }
}
