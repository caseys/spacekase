import type { Compiled, CEngine } from "../vessel/craft";
import { drawsFrom, fueled } from "../vessel/feed";
import {
  drawPlan,
  freeOf,
  planShares,
  roomOf,
  settle,
  tanksOf,
  type DrawPlan,
} from "../vessel/tanks";
import { airPart, tankScores } from "../vessel/tankBalance";
import type { Gone } from "./soak";
import type { Vec3 } from "./vec";

/** How often the balance is worked out again, game seconds. */
const EVERY = 0.25;
/** Less than this much (kg) in a tank or a pool is nothing. More than sync lets the two drift apart, or a pool whose tanks are all empty keeps a crumb, and its engine burns on it for ever. */
const DUST = 1e-5;

/** kg a tank gains or loses before the ship is weighed again (stepped). */
const STEP = 5;
/** Propellant can come from this stage piece to another. */
const isFed = (s: { feeds?: number }) => s.feeds !== undefined;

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
  constructor(private readonly ship: { readonly lost: Gone }) {}
  tank: number[] = [];
  free: number[] = [];
  private score: number[] | undefined;
  private clock = 0;
  /** The parts torn off, as they were when the tanks were last settled: their tanks have no room. */
  private lost?: Gone;
  private rev = 0;
  private readonly gone = (i: number) => this.ship.lost.has(i);
  private stale = true;
  private dirty = true;
  private multi = false;
  private used = false; // an engine has drawn since the last tick
  private plans = new Map<number, DrawPlan>(); // by engine part, until something changes
  /** prop[] as each pool's tanks were last found to add up to it: a pool is only added up again when it is another, or its tanks were drawn on (NaN). */
  private seen: number[] = [];
  private moved = true; // a tank has changed since stepped() last looked
  private steps: number[] = [];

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
    const { lost } = this.ship;
    if (lost !== this.lost || lost.rev !== this.rev) {
      this.lost = lost;
      this.rev = lost.rev;
      this.dirty = true;
    }
    if (!this.dirty && !tank && this.addsUp(c, prop)) return this.tank;
    const real = this.dirty;
    this.plans.clear();
    this.tank = settle(c, prop, tank ?? this.tank, this.gone);
    this.free = freeOf(c, prop, this.tank);
    this.multi = this.tank.filter((x) => x > 0).length > 1;
    this.dirty = false;
    this.seen.length = 0;
    this.moved = true;
    if (real) this.stale = true; // (drift alone waits for the clock)
    return this.tank;
  }
  private addsUp(c: Compiled, prop: readonly number[]) {
    if (
      this.tank.length !== c.parts.length ||
      this.free.length !== c.pools.length
    )
      return false;
    for (let j = 0; j < c.pools.length; j++) {
      const want = prop[j] ?? 0;
      if (want === this.seen[j]) continue;
      let sum = 0;
      for (const i of tanksOf(c, j)) sum += this.tank[i];
      if (!(Math.abs(sum - want) < 1e-6)) return false;
      this.seen[j] = want;
    }
    return true;
  }
  /** Has a tank gone a step up or down since this was last asked? (After a sync.) */
  stepped() {
    if (!this.moved) return false;
    this.moved = false;
    const { tank, steps } = this;
    let is = steps.length !== tank.length;
    steps.length = tank.length;
    for (let i = 0; i < tank.length; i++) {
      const now = Math.round(tank[i] / STEP);
      if (steps[i] === now) continue;
      steps[i] = now;
      is = true;
    }
    return is;
  }
  /** What a pool can hold, kg: the tanks of it still on the ship. */
  room(c: Compiled, pool: number) {
    return roomOf(c, pool, this.gone);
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
    const free = this.freeNow(c, prop);
    if (e.starved) return false;
    if (e.ship || free[e.pool] > 0) return true;
    return c.segments.some(isFed) && fueled(c, e, k, free);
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
    this.used = this.moved = true;
    let plan = this.plans.get(e.part);
    if (!plan) {
      plan = drawPlan(c, drawsFrom(c, e, k, this.free), this.tank, this.score);
      this.plans.set(e.part, plan);
    }
    const w = planShares(c, plan, this.tank);
    const out: number[] = [];
    for (const j of plan.from) {
      this.seen[j] = NaN;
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
    const spread = settle(c, prop, undefined, this.gone);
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
