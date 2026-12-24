import type { Compiled, CEngine } from "../vessel/craft";
import { drawsFrom, fueled } from "../vessel/feed";
import {
  drawPlan,
  freeOf,
  planShares,
  settle,
  tanksOf,
  type DrawPlan,
} from "../vessel/tanks";
import { airPart, tankScores } from "../vessel/tankBalance";
import type { Vec3 } from "./vec";

/** How often the balance is worked out again, game seconds. */
const EVERY = 0.25;
/** Less than this much (kg) in a tank or a pool is nothing. More than sync lets the two drift apart, or a pool whose tanks are all empty keeps a crumb, and its engine burns on it for ever. */
const DUST = 1e-5;

/** What the balance needs of the flight, when it is due: the centre of mass, the thrust's force and torque about it, the force of the air on it (N). */
export interface Balancer {
  balance(): { com: Vec3; loads: { F: Vec3; tau: Vec3 }; air: number };
}

/**
 * Where a flight's propellant is, tank by tank (kg, by part number): beside Flight.prop, which says how much each pool holds.
 * The tanks of a pool add up to it (vessel/tanks.ts settle), whoever wrote prop[]; only the engines' draw writes tanks first.
 * `free` is each pool less what its locked tanks hold, what the engines may draw.
 */
export class TankState {
  tank: number[] = [];
  free: number[] = [];
  private score: number[] | undefined;
  private clock = 0;
  private stale = true;
  private dirty = true;
  private multi = false;
  private used = false; // an engine has drawn since the last tick
  private plans = new Map<number, DrawPlan>(); // by engine part, until something changes

  /** Forget everything (a fresh ship, or a changed design): the next sync spreads each pool by size. */
  reset() {
    this.tank = [];
    this.free = [];
    this.score = undefined;
    this.plans.clear();
    this.stale = this.dirty = true;
  }
  /** Something that decides which tank is drawn changed (a lock, a priority, a stage dropped): look again at once. */
  touch() {
    this.plans.clear();
    this.stale = this.dirty = true;
  }
  /** Make the tanks add up to prop[] again where a writer of prop[] moved it. Returns the tank levels. */
  sync(c: Compiled, prop: readonly number[], tank?: readonly number[]) {
    let ok =
      !this.dirty &&
      !tank &&
      this.tank.length === c.parts.length &&
      this.free.length === c.pools.length;
    for (let j = 0; ok && j < c.pools.length; j++) {
      let sum = 0;
      for (const i of tanksOf(c, j)) sum += this.tank[i];
      ok = Math.abs(sum - (prop[j] ?? 0)) < 1e-6;
    }
    if (ok) return this.tank;
    const real = this.dirty;
    this.plans.clear();
    this.tank = settle(c, prop, tank ?? this.tank);
    this.free = freeOf(c, prop, this.tank);
    this.multi = this.tank.filter((x) => x > 0).length > 1;
    this.dirty = false;
    if (real) this.stale = true; // (drift alone waits for the clock)
    return this.tank;
  }
  /** What each pool has that an engine may draw (see sync). */
  freeNow(c: Compiled, prop: readonly number[]) {
    this.sync(c, prop);
    return this.free;
  }
  /** Is there anything for this engine to burn (feed.ts fueled), of what is free? */
  fueled(
    c: Compiled,
    e: Pick<CEngine, "part" | "pool" | "starved" | "ship">,
    k: number,
    prop: readonly number[],
  ) {
    return fueled(c, e, k, this.freeNow(c, prop));
  }
  /** What the pools an engine draws on now have that it may draw, kg. */
  have(c: Compiled, e: Pick<CEngine, "part" | "pool" | "ship">, k: number) {
    return drawsFrom(c, e, k, this.free).map((j) => this.free[j]);
  }
  /** Work the scores out again when they are due (every EVERY of game time, or at once when something changed). */
  tick(h: number, c: Compiled, prop: readonly number[], src: Balancer) {
    this.sync(c, prop);
    this.clock -= h;
    const used = this.used;
    this.used = false;
    if (!used && this.score) return; // (nothing burning: nothing to lean)
    if (!this.multi || (!this.stale && this.clock > 0)) return;
    this.clock = EVERY;
    this.stale = false;
    this.plans.clear();
    const b = src.balance();
    this.score = tankScores(
      c.parts,
      this.tank,
      b.com,
      b.loads,
      airPart(b.air, Math.hypot(...b.loads.F)),
    );
  }
  /**
   * An engine burns kg from what it draws on now: out of the tanks drawPlan picks, and out of prop[] the same. The pools it emptied.
   * (Nothing locked, no priority and no score: the same from each pool, by level inside it, as it always was.)
   */
  burn(
    c: Compiled,
    e: Pick<CEngine, "part" | "pool" | "ship">,
    k: number,
    prop: number[],
    kg: number,
  ): number[] {
    this.used = true;
    let plan = this.plans.get(e.part);
    if (!plan) {
      plan = drawPlan(c, drawsFrom(c, e, k, this.free), this.tank, this.score);
      this.plans.set(e.part, plan);
    }
    const w = planShares(c, plan, this.tank);
    const out: number[] = [];
    for (const j of plan.from) {
      let took = 0;
      for (let n = 0; n < plan.picks.length; n++) {
        const i = plan.picks[n];
        if (c.parts[i].pool !== j) continue;
        const t = this.tank[i];
        let d = Math.min(t, kg * w[n]);
        if (t - d <= DUST) {
          d = t;
          this.stale = true;
          this.plans.clear();
        }
        this.tank[i] = t - d;
        took += d;
      }
      const had = this.free[j];
      let left = had - took;
      if (left <= DUST) {
        left = 0;
        for (const i of tanksOf(c, j)) if (!c.parts[i].lock) this.tank[i] = 0;
      }
      prop[j] = prop[j] - had + left;
      this.free[j] = left;
      if (had > 0 && left === 0) {
        out.push(j);
        this.plans.clear();
      }
    }
    return out;
  }
  /** The tanks for a save, only where they are not each pool spread by size (else a save has none, and loads as that). */
  save(c: Compiled, prop: readonly number[]): { tank?: number[] } {
    const spread = settle(c, prop);
    const lv = this.sync(c, prop);
    return lv.some((x, i) => Math.abs(x - spread[i]) > 1e-6)
      ? { tank: [...lv] }
      : {};
  }
  /** From a save (none: each pool spread by size). */
  restore(c: Compiled, prop: readonly number[], saved?: readonly number[]) {
    this.reset();
    this.sync(c, prop, saved);
  }
}
