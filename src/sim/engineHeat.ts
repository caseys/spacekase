/**
 * Heat from engines: what an engine's own running does to it, what a jet flown too fast does to itself, and what a flame
 * does to the parts in it. One piece of a `Flight` (`flight.engineHeat`). It keeps a temperature only for the parts that
 * are being heated so (the hot spots), on top of the ship's skin where each sits, and hands them to re-entry
 * (`reentry.spots`), whose limits, warning and burning are the only ones: a part has one limit, whatever heats it.
 */
import { G0 } from "../config";
import { partDef, type EngineSpec } from "../vessel/catalog";
import type { CEngine, Compiled } from "../vessel/craft";
import { bitOf } from "../vessel/shell";
import { difficulty } from "./difficulty";
import { skinAfter } from "./limits";
import { add, dot, len, qRotate, scale, sub, type Vec3 } from "./vec";
import type { Flame } from "./crowd";
import type { Flight } from "./flight";

/** s between two looks: heat is slow. */
const EVERY = 0.25;
/** s a part that another player's flame is about to burn off waits for the server's word: after that it burns as if it had none to ask. */
const UNANSWERED = 2;
/** s a flame the server said no to does nothing here. */
const REFUSED = 5;
/** The share of a jet's power that goes into what stands in it. */
export const TAKEN = 0.1;
/** m a flame widens by for each m behind the nozzle. */
export const SPREAD = 0.2;
/**
 * K an engine's own running holds it at, where its part doesn't say, by its kind: a rocket cooled by its propellant, a solid's
 * casing, a jet, a propeller's motor, one run on electricity, and a reactor, which is the only one that comes near a limit.
 */
const OWN = 500;
const OWN_SOLID = 600;
const OWN_JET = 550;
const OWN_PROP = 400;
const OWN_ELECTRIC = 400;
const OWN_REACTOR = 900;
/**
 * J/(m²·K) of an engine warmed by its own running alone: thin metal, which gets near what it is held at within a burn of
 * a few minutes. A reactor is heavy and takes the skin's (limits.ts).
 */
const OWN_C = 2000;
/** m/s of a jet's exhaust: much slower than a rocket's, and most of it air. */
const JET_OUT = 600;
/** A reactor with no radiator on the ship, where the difficulty asks for one: so much hotter. */
const UNCOOLED = 1.6;
/** Below this share of what the part takes, a spot is nothing to warn of or to show: re-entry isn't told of it. */
const WORTH = 0.5;
/** A jet at its Mach limit is at this share of what it takes; past it, hotter as the air it takes in is. */
const AT_LIMIT = 0.9;
/** As limits.ts has them: a skin at T loses EMITS·SIGMA·T⁴. */
const EMITS = 0.8;
const SIGMA = 5.67e-8;
/** W/m² that holds a skin at K, with nothing else on it. */
const holds = (K: number) => EMITS * SIGMA * K ** 4;

/** A propeller, not a jet: its push is all gone short of the speed of sound. */
const propeller = (air: NonNullable<EngineSpec["air"]>) => {
  const [mach, push] = air.mach[air.mach.length - 1];
  return mach < 1 && push === 0;
};
/** How far behind its nozzle an engine's flame heats, m. A jet's is half a rocket's; a propeller has none. */
export const flameOf = (e: Pick<EngineSpec, "flame" | "thrustVac" | "air">) => {
  const root = Math.sqrt(e.thrustVac / 1000);
  if (e.flame !== undefined) return e.flame;
  if (!e.air) return Math.min(60, Math.max(2, 3 * root));
  return propeller(e.air) ? 0 : Math.min(30, Math.max(1, 1.5 * root));
};

/** A part in an engine's flame: W/m² on it at full throttle. */
interface Lit {
  part: number;
  q: number;
}
const lists = new WeakMap<Compiled, Map<number, Lit[]>>();
/**
 * The parts of the ship in an engine's flame, whatever is still fitted. Not what hangs on the engine, nor what is in line
 * under it, nor anything that is let go before the engine's own piece is: the stages below and the boosters beside it go
 * before it is lit, and lit early it doesn't burn them.
 */
export function inFlame(def: Compiled, e: CEngine): Lit[] {
  let m = lists.get(def);
  if (!m) lists.set(def, (m = new Map()));
  // (one that switches has a flame as a jet and another as a rocket)
  const key = e.air ? ~e.part : e.part;
  let l = m.get(key);
  if (l) return l;
  l = [];
  m.set(key, l);
  const d = partDef(def.parts[e.part].def);
  const spec = d.engine;
  const far = spec
    ? flameOf({ flame: spec.flame, thrustVac: e.thrustVac, air: e.air })
    : 0;
  if (!spec || far <= 0) return l;
  const out = e.air ? JET_OUT : e.ispVac * G0;
  const power = 0.5 * e.thrustVac * out * TAKEN;
  const back = scale(e.dir, -1);
  const mouth = Math.max(0.1, d.rBot);
  const under = (i: number) => {
    for (
      let k = def.parts[i].on;
      k !== undefined && k >= 0;
      k = def.parts[k].on
    )
      if (k === e.part) return true;
    return false;
  };
  const mine = def.segments[e.seg].detach;
  const goesFirst = (i: number) => {
    const d = def.segments[def.parts[i].seg].detach;
    return d >= 0 && (mine < 0 || d < mine);
  };
  def.parts.forEach((p, i) => {
    if (i === e.part || under(i) || goesFirst(i)) return;
    const b = bitOf(p, 1);
    const to = sub([b.x, b.y, b.z], e.pos);
    const along = dot(to, back);
    if (along <= 0 || along >= far) return;
    const off = len(sub(to, scale(back, along)));
    const wide = mouth + SPREAD * along;
    if (off < mouth + 0.1 || off > wide + b.r / 2) return; // (in line under it, or clear of it)
    l.push({
      part: i,
      q: (power / (Math.PI * wide * wide)) * (1 - along / far),
    });
  });
  return l;
}

/**
 * The flames of a ship's engines, each with how hard it burns (0 to 1), for what is not that ship: place and turn bring a
 * point and a direction of the ship's own into the frame the flames are wanted in.
 */
export function flamesOf(
  def: Compiled,
  burning: readonly (readonly [CEngine, number])[],
  place: (p: Vec3) => Vec3,
  turn: (d: Vec3) => Vec3,
): Flame[] {
  const out: Flame[] = [];
  for (const [e, power] of burning) {
    const d = partDef(def.parts[e.part].def);
    const far = d.engine
      ? flameOf({ flame: d.engine.flame, thrustVac: e.thrustVac, air: e.air })
      : 0;
    if (!(power > 0) || far <= 0) continue;
    out.push({
      at: place(e.pos),
      back: turn(scale(e.dir, -1)),
      far,
      mouth: Math.max(0.1, d.rBot),
      spread: SPREAD,
      power:
        0.5 * e.thrustVac * (e.air ? JET_OUT : e.ispVac * G0) * TAKEN * power,
    });
  }
  return out;
}

type Ship = Pick<
  Flight,
  | "airflow"
  | "body"
  | "bottomAt"
  | "crowd"
  | "def"
  | "engines"
  | "fitted"
  | "mode"
  | "q"
  | "r"
  | "reentry"
  | "stageIdx"
  | "t"
>;

export class EngineHeat {
  /** K of each part an engine is heating now, by part number. */
  private readonly spots = new Map<number, number>();
  /** Those of them hot enough to matter to re-entry, which looks at each of its own at every step. */
  private readonly hot = new Map<number, number>();
  /** s each has been at or past what it takes. */
  private readonly over = new Map<number, number>();
  /** W/m² on each this time round. */
  private readonly flux = new Map<number, number>();
  /**
   * The parts whose last heat was an engine's own running and nothing else, a reactor's apart: they warm, and cool again,
   * as thin metal (OWN_C). A part that was last under a flame or overheated by its air does both as the skin does.
   */
  private readonly thin = new Set<number>();
  /** Of the parts heated this time round, those that are not to be counted among them. */
  private readonly other = new Set<number>();
  /** Parts that another player's flame has warmed, and whose ship's it was (crowd.ts Flame.of), for as long as they are warm. */
  private readonly by = new Map<number, { of: string; hold: boolean }>();
  /** Parts such a flame is about to burn off, held until the server has had its say: when (the ship's clock) it was asked. */
  private readonly waits = new Map<number, number>();
  /** Of those, the ones it said yes to. And ships whose flame it said no to: until when theirs burns nothing here. */
  private readonly yes = new Set<number>();
  private readonly refused = new Map<string, number>();
  private since = 0;
  constructor(private readonly ship: Ship) {}
  /** A new flight. */
  reset() {
    this.spots.clear();
    this.hot.clear();
    this.over.clear();
    this.thin.clear();
    this.by.clear();
    this.waits.clear();
    this.yes.clear();
    this.refused.clear();
    this.since = 0;
  }
  /**
   * The server's word on parts that another player's flame was about to burn off (waits). yes: they burn now, as they
   * would have. No: they don't, and that ship's flame does nothing here for a little while.
   */
  word(parts: number[], yes: boolean) {
    for (const i of parts) {
      if (!this.waits.has(i)) continue;
      if (yes) {
        this.yes.add(i);
        continue;
      }
      const of = this.by.get(i)?.of;
      if (of !== undefined) this.refused.set(of, this.ship.t + REFUSED);
      this.waits.delete(i);
      this.over.delete(i);
    }
  }

  /** Has the ship a radiator still on it? */
  private cooled() {
    const { def } = this.ship;
    return def.parts.some(
      (p, i) => partDef(p.def).modules?.radiator && this.ship.fitted(i),
    );
  }

  /** K an engine of this kind is held at by running. */
  private kindOf(e: CEngine, spec: EngineSpec) {
    if (spec.nuclear) return OWN_REACTOR;
    if (e.air) return propeller(e.air) ? OWN_PROP : OWN_JET;
    if (partDef(this.ship.def.parts[e.part].def).kind === "solid")
      return OWN_SOLID;
    return spec.watts ? OWN_ELECTRIC : OWN;
  }

  /** W/m² an engine's own running puts on it now: what takes its skin from where it is to what the engine holds it at. */
  private own(e: CEngine, spec: EngineSpec, power: number, limit: number) {
    let K =
      (spec.heat ?? this.kindOf(e, spec)) *
      (spec.nuclear && difficulty().engineHeat === "radiator" && !this.cooled()
        ? UNCOOLED
        : 1);
    const skin = this.ship.reentry.skinAt(e.part);
    let q = Math.max(0, holds(K) - holds(skin)) * power;
    const mach = this.ship.airflow.mach;
    if (e.air && spec.maxMach && mach > spec.maxMach) {
      K =
        (AT_LIMIT * limit * (1 + 0.2 * mach * mach)) /
        (1 + 0.2 * spec.maxMach * spec.maxMach);
      q = Math.max(q, holds(K));
    }
    return q;
  }

  /** The flames as the ships round this one meet them (crowd.ts scorch), other players' with them. */
  private onOthers(
    lit: readonly CEngine[],
    theirs: readonly Flame[],
    dt: number,
    ahead: number,
  ) {
    const { ship } = this;
    const low = ship.bottomAt(ship.stageIdx);
    const flames = flamesOf(
      ship.def,
      lit.map((e) => [e, ship.engines.throttleOf(e)]),
      (p) => add(ship.r, qRotate(ship.q, sub(p, [0, low, 0]))),
      (d) => qRotate(ship.q, d),
    );
    // (the ship has been moved on by this step already, and its clock has not)
    if (flames.length + theirs.length)
      ship.crowd.scorch(ship.body, ship.t + ahead, [...flames, ...theirs], dt);
  }
  /** What other players' flames put on this ship's own parts, W/m², into `flux`. */
  private fromOthers(theirs: readonly Flame[]) {
    const { ship, flux } = this;
    const low = ship.bottomAt(ship.stageIdx);
    ship.def.parts.forEach((p, i) => {
      if (!ship.fitted(i)) return;
      const b = bitOf(p, 1);
      const at = add(
        ship.r,
        qRotate(ship.q, sub([b.x, b.y, b.z], [0, low, 0])),
      );
      let q = 0;
      for (const f of theirs) {
        if (f.of && (this.refused.get(f.of) ?? -Infinity) > ship.t) continue;
        const to = sub(at, f.at);
        const along = dot(to, f.back);
        if (along <= 0 || along >= f.far) continue;
        const wide = f.mouth + f.spread * along;
        if (len(sub(to, scale(f.back, along))) > wide + b.r / 2) continue;
        q += (f.power / (Math.PI * wide * wide)) * (1 - along / f.far);
        if (f.of) this.by.set(i, { of: f.of, hold: !!f.hold });
      }
      if (q > 0) {
        flux.set(i, (flux.get(i) ?? 0) + q);
        this.other.add(i);
      }
    });
  }

  /**
   * One tick of the flight. Nothing but a count while no engine burns and nothing is warm. ahead: s the ship has been moved
   * on past its clock by now (a step in flight: all of it; standing: none).
   */
  step(h: number, ahead = h) {
    const { ship, spots, flux, hot } = this;
    this.since += h;
    if (this.since < EVERY) return;
    const dt = this.since;
    this.since = 0;
    const lit =
      ship.mode !== "destroyed"
        ? ship.engines.engs.filter((e) => ship.engines.burning(e))
        : [];
    // (other players' ships that burn near this one: their flames are worked out here, from what their pose says)
    const theirs =
      ship.crowd.size && dt <= 30 && ship.mode !== "destroyed"
        ? ship.crowd.theirFlames(ship.body, ship.t + ahead, ship.r)
        : [];
    if (!lit.length && !spots.size && !theirs.length) return;
    if ((lit.length || theirs.length) && ship.crowd.size && dt <= 30)
      this.onOthers(lit, theirs, dt, ahead);
    if (dt > 30 || ship.mode === "destroyed") {
      // (a long step of a coast: it has all gone cold)
      spots.clear();
      hot.clear();
      this.thin.clear();
      this.over.clear();
      return;
    }
    flux.clear();
    hot.clear();
    const { thin, other } = this;
    other.clear();
    for (const i of this.by.keys()) if (!spots.has(i)) this.by.delete(i);
    for (const i of spots.keys()) flux.set(i, 0);
    for (const e of lit) {
      const power = ship.engines.throttleOf(e);
      const spec = partDef(ship.def.parts[e.part].def).engine;
      if (!spec || !(power > 0)) continue;
      const own = this.own(e, spec, power, ship.reentry.limitOf(e.part));
      if (own > 0) {
        flux.set(e.part, (flux.get(e.part) ?? 0) + own);
        const fast = e.air && spec.maxMach && ship.airflow.mach > spec.maxMach;
        if (spec.nuclear || fast) other.add(e.part);
        else thin.add(e.part);
      }
      for (const l of inFlame(ship.def, e))
        if (ship.fitted(l.part)) {
          flux.set(l.part, (flux.get(l.part) ?? 0) + l.q * power);
          other.add(l.part);
        }
    }
    if (theirs.length) this.fromOthers(theirs);
    for (const i of other) thin.delete(i);
    for (const [i, q] of flux) {
      if (!ship.fitted(i)) {
        spots.delete(i);
        thin.delete(i);
        this.over.delete(i);
        continue;
      }
      const skin = ship.reentry.skinAt(i);
      const c = thin.has(i) ? OWN_C : undefined;
      const K = skinAfter(spots.get(i) ?? skin, q, Infinity, dt, skin, c);
      if (!q && K < skin + 5) {
        spots.delete(i);
        thin.delete(i);
        this.over.delete(i);
        continue;
      }
      spots.set(i, K);
      const limit = ship.reentry.limitOf(i);
      if (K >= WORTH * limit) hot.set(i, K);
      if (K < limit) {
        this.over.delete(i);
        continue;
      }
      const over = (this.over.get(i) ?? 0) + dt;
      const whose = this.by.get(i);
      // Another player's flame: it burns when the server has said so, or has said nothing for too long.
      const told = this.yes.has(i);
      if (whose?.hold && !told) {
        if (!ship.reentry.burnsNow(i, over)) {
          this.over.set(i, over);
          continue;
        }
        const asked = this.waits.get(i);
        if (asked === undefined) {
          this.waits.set(i, ship.t);
          ship.crowd.burning(whose.of, i);
        }
        if (ship.t - (asked ?? ship.t) < UNANSWERED) {
          this.over.set(i, over);
          continue;
        }
      }
      const had =
        whose === undefined
          ? null
          : ship.def.parts.map((_, k) => ship.fitted(k));
      const done = ship.reentry.burnUp(i, K, over);
      this.over.set(i, done ? 0 : over);
      // Another player's flame had a part in it: what it burned is told (crowd.ts harmed()).
      if (!done) continue;
      this.yes.delete(i);
      this.waits.delete(i);
      if (had)
        ship.crowd.burnt(
          whose!.of,
          had.flatMap((on, k) => (on && !ship.fitted(k) ? [k] : [])),
          (ship.mode as string) === "destroyed", // (burnUp may have ended it)
        );
    }
    ship.reentry.spots = hot;
  }
}
