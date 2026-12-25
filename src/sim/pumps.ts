/** Propellant and stores: pumped between tanks, filled from a depot or the water, loaded and thrown out. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { type Held } from "./lockers";
import { RESOURCES, fmtKg } from "../vessel/resources";
import { poolShare } from "../vessel/propellants";
import { partDef, type Exhaust } from "../vessel/catalog";
import { alike } from "../vessel/fuelCheck";
import { beside, sitesBy } from "../terrain/sites";
import { dot, norm } from "./vec";
import type { Flight } from "./flight";
import type { Depot } from "./protocol";

const HOSE = 30; // m a fuel depot's hoses reach past its plot

const WATER = 60;

const PUMP_TIME = 40; // s to pump the smaller of two tanks full

const REPORT = 2000; // kg moved to or from a depot before the page is told, and whatever is left when the pumping ends

/** What the page says the depots hold, by site. A site that isn't here has a bottomless one. Kept from flight to flight. */
let depots: Record<string, Depot> = {};
export function setDepots(all: Record<string, Depot>) {
  depots = all;
}

/** A jet's tanks hold what most do. */
const usual = (x?: Exhaust) => (x === "jet" ? undefined : x);

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "fitted"
  | "stores"
  | "def"
  | "engines"
  | "attached"
  | "prop"
  | "say"
  | "mode"
  | "pad"
  | "body"
  | "pf"
  | "rcs"
  | "rcsProp"
  | "power"
  | "emit"
>;

/** What moves between tanks: transfers, pumps, filling at a depot or from the water; and the stores in the bins. One piece of a `Flight` (`flight.pumps`). */
export class Pumps {
  constructor(private readonly ship: Ship) {}
  /** Lockers whose contents differ from the design (src/sim/lockers.ts). */
  packed: Held = {};
  binParts: { i: number; holds: Record<string, number> }[] = [];
  bins() {
    const out: Record<string, number> = {};
    for (const { i, holds } of this.binParts) {
      if (this.ship.fitted(i))
        for (const [s, kg] of Object.entries(holds))
          out[s] = (out[s] ?? 0) + kg;
    }
    return out;
  }
  /** Parts left the ship: what they held went with them. */
  keepStores(was: Record<string, number>) {
    const now = this.bins();
    for (const id of Object.keys(this.ship.stores)) {
      const s = RESOURCES.get(id)?.store ?? "";
      const k = was[s] > 0 ? (now[s] ?? 0) / was[s] : 1;
      this.ship.stores[id] *= k;
    }
  }
  storesMass() {
    let m = 0;
    for (const id in this.ship.stores) m += this.ship.stores[id];
    return m;
  }
  /** Tanks propellant can be made into: every stage still here that isn't a solid motor. The first decides what is made. */
  fillable() {
    return this.ship.def.pools.flatMap((pl, pool) => {
      const own = this.ship.engines.engs.filter((e) => e.pool === pool);
      if (
        pl.cap <= 0 ||
        !this.ship.attached(pl.seg) ||
        own.some((e) => !e.throttleable)
      )
        return [];
      return [
        {
          pool,
          cap: pl.cap,
          fuelKind: pl.fuel,
          fuel: poolShare(
            pl.fuel,
            own.length
              ? usual(
                  partDef(this.ship.def.parts[own[0].part].def).engine!.exhaust,
                )
              : undefined,
          ),
        },
      ];
    });
  }
  /** What is being pumped, by one tank part of each stage. */
  flows: { from: number; to: number }[] = [];
  private tankOf(part: number) {
    const pool = this.ship.def.parts[part]?.pool;
    return pool !== undefined &&
      this.ship.attached(this.ship.def.pools[pool].seg) &&
      !this.ship.engines.engs.some((e) => e.pool === pool && !e.throttleable)
      ? {
          pool,
          cap: this.ship.def.pools[pool].cap,
          name: partDef(this.ship.def.parts[part].def).short,
        }
      : null;
  }
  transfer(from: number, to: number, on: boolean) {
    const pool = (i: number) => this.ship.def.parts[i]?.pool;
    const a = pool(from);
    const b = pool(to);
    this.flows = this.flows.filter(
      (f) =>
        !(
          (pool(f.from) === a && pool(f.to) === b) ||
          (pool(f.from) === b && pool(f.to) === a)
        ),
    );
    if (
      on &&
      a !== b &&
      alike(this.ship.def, this.tankOf(from), this.tankOf(to))
    )
      this.flows.push({ from, to });
  }
  pump(dt: number) {
    if (!this.flows.length) return;
    this.flows = this.flows.filter((f) => {
      const a = this.tankOf(f.from);
      const b = this.tankOf(f.to);
      if (!a || !b) return false;
      const room = b.cap - this.ship.prop[b.pool];
      const kg = Math.min(
        this.ship.prop[a.pool],
        room,
        (Math.max(150, Math.min(a.cap, b.cap)) / PUMP_TIME) * dt,
      );
      this.ship.prop[a.pool] -= kg;
      this.ship.prop[b.pool] += kg;
      if (this.ship.prop[a.pool] > 1e-6 && room - kg > 1e-6) return true;
      this.ship.say(room - kg <= 1e-6 ? `${b.name} full` : `${a.name} empty`);
      return false;
    });
  }
  filling = false;
  /** The other way: the tanks are pumped into the depot. */
  draining = false;
  depotNear = false;
  /** kg into the depot (less than 0: taken) that the page hasn't been told of. */
  private moved = { site: "", kg: 0 };
  /** The site of the depot in reach, if what it holds is counted. */
  private get depotSite() {
    if (!this.byDepot) return undefined;
    const d = norm(this.ship.pf);
    const near = sitesBy(this.ship.body.id, d)
      .filter((s) => s.built?.some((b) => b.kind === "depot"))
      .sort((a, b) => dot(b.up, d) - dot(a.up, d))[0];
    return near && depots[near.id] ? near.id : undefined;
  }
  private holds(site: string): Depot {
    const d = depots[site];
    const kg = this.moved.site === site ? this.moved.kg : 0;
    return {
      fuel: Math.max(0, d.fuel + kg),
      room: Math.max(0, d.room - kg),
    };
  }
  /** What the depot in reach holds now (undefined: none in reach, or a bottomless one). */
  depot() {
    const site = this.depotSite;
    return site ? { ...this.holds(site), into: this.draining } : undefined;
  }
  private count(site: string, kg: number) {
    if (this.moved.site !== site) this.report();
    this.moved = { site, kg: this.moved.kg + kg };
    if (Math.abs(this.moved.kg) >= REPORT) this.report();
  }
  /** What the page hasn't been told of, handed over for it to book: until its next word, this is taken as done. */
  unreported() {
    const { site, kg } = this.moved;
    this.moved = { site: "", kg: 0 };
    if (!kg) return;
    const d = depots[site];
    if (d) depots[site] = { fuel: d.fuel + kg, room: d.room - kg };
    return { site, kg };
  }
  private report() {
    const moved = this.unreported();
    if (moved) this.ship.emit({ type: "depot", ...moved });
  }
  /** It stands within reach of a fuel depot's hoses. */
  get byDepot() {
    if (this.ship.mode !== "landed" || this.ship.pad?.held) return false;
    return beside(
      this.ship.body.id,
      norm(this.ship.pf),
      this.ship.body.radius,
      "depot",
      HOSE,
    );
  }
  lacks() {
    return (
      this.fillable().some(
        ({ pool, cap }) => cap - this.ship.prop[pool] > 1e-3,
      ) ||
      this.ship.rcs.rcsCap() - this.ship.rcsProp > 1e-3 ||
      (!this.ship.power.unpowered &&
        this.ship.power.powerCap() - this.ship.power.charge >
          0.004 * this.ship.power.powerCap())
    );
  }
  fill(on: boolean, into = false) {
    this.report();
    this.draining =
      on && into && !!this.depotSite && this.ship.mode === "landed";
    this.filling = on && !into && this.byDepot && this.lacks();
  }
  fillUp(dt: number) {
    const by = this.byDepot;
    if (by && !this.depotNear && this.lacks())
      this.ship.say("Fuel depot in reach: fill up from the menu of any part");
    this.depotNear = by;
    if (this.draining) return this.drain(dt);
    if (!this.filling) return this.report();
    if (!by) {
      this.filling = false;
      if (this.ship.mode === "landed")
        this.ship.say("Out of reach of the fuel depot");
      return this.report(); // it has left
    }
    const part = dt / PUMP_TIME;
    const more = (now: number, cap: number, least: number) =>
      Math.max(now, Math.min(cap, now + Math.max(least, cap) * part));
    const tanks = this.fillable().map(({ pool, cap }) => {
      const now = this.ship.prop[pool];
      return { pool, add: more(now, cap, 150) - now };
    });
    const rcs =
      more(this.ship.rcsProp, this.ship.rcs.rcsCap(), 10) - this.ship.rcsProp;
    const want = tanks.reduce((m, t) => m + t.add, rcs);
    // A depot that is counted gives no more than it has, shared out over what is asking.
    const site = this.depotSite;
    const has = site ? this.holds(site).fuel : Infinity;
    const k = want > has ? has / want : 1;
    for (const { pool, add } of tanks) this.ship.prop[pool] += add * k;
    this.ship.rcsProp += rcs * k;
    if (site && want > 0) this.count(site, -want * k);
    let charging = false;
    if (!this.ship.power.unpowered) {
      this.ship.power.charge = more(
        this.ship.power.charge,
        this.ship.power.powerCap(),
        0,
      );
      if (this.ship.power.charge > 0) this.ship.power.dead = false;
      charging =
        this.ship.power.powerCap() - this.ship.power.charge >
        0.004 * this.ship.power.powerCap();
    }
    if (!this.lacks()) {
      this.filling = false;
      this.ship.say("Filled up");
    } else if (site && this.holds(site).fuel < 0.5 && !charging) {
      this.filling = false;
      this.ship.say("The depot is empty");
    }
    if (!this.filling) this.report();
  }
  private drain(dt: number) {
    const site = this.depotSite;
    const tanks = this.fillable().filter(
      ({ pool }) => this.ship.prop[pool] > 1e-3,
    );
    const room = site ? this.holds(site).room : 0;
    if (!site || !tanks.length || room < 0.5) {
      this.draining = false;
      this.ship.say(
        !site
          ? "Out of reach of the fuel depot"
          : !tanks.length
            ? "All pumped into the depot"
            : "The depot is full",
      );
      return this.report();
    }
    const out = tanks.map(({ pool, cap }) => ({
      pool,
      kg: Math.min(this.ship.prop[pool], (Math.max(150, cap) * dt) / PUMP_TIME),
    }));
    const all = out.reduce((m, t) => m + t.kg, 0);
    const k = all > room ? room / all : 1;
    for (const { pool, kg } of out) this.ship.prop[pool] -= kg * k;
    this.count(site, all * k);
  }
  /** It stands where a water tower cools it. */
  get byWater() {
    return (
      this.ship.mode === "landed" &&
      beside(
        this.ship.body.id,
        norm(this.ship.pf),
        this.ship.body.radius,
        "tower",
        WATER,
      )
    );
  }
  /** Throw a resource out, or hand it over: all of it, or `most` kg. */
  dump(id: string, to?: { id: string; name: string }, most = Infinity) {
    const kg = Math.min(this.ship.stores[id], most);
    if (!(kg > 0) || (to && this.ship.mode !== "landed")) return;
    this.ship.stores[id] -= kg;
    if (to) {
      this.ship.emit({ type: "unloaded", resource: id, kg, to: to.id });
      return this.ship.say(
        `${fmtKg(kg)} of ${(RESOURCES.get(id)?.name ?? id).toLowerCase()} unloaded at ${to.name}`,
      );
    }
    this.ship.say(`${RESOURCES.get(id)?.name ?? id} thrown out`);
  }
  /** Take some aboard from the base it stands at, as far as there is room. */
  load(id: string, kg: number, from: { id: string; name: string }) {
    const r = RESOURCES.get(id);
    const none = () =>
      this.ship.emit({ type: "loaded", resource: id, kg: 0, from: from.id }); // (the answer is waited for)
    if (!r || this.ship.mode !== "landed") return none();
    const held = Object.entries(this.ship.stores).reduce(
      (m, [k, x]) => m + (RESOURCES.get(k)?.store === r.store ? x : 0),
      0,
    );
    const n = Math.min(kg, (this.bins()[r.store] ?? 0) - held);
    if (!(n > 0)) return none();
    this.ship.stores[id] = (this.ship.stores[id] ?? 0) + n;
    this.ship.emit({ type: "loaded", resource: id, kg: n, from: from.id });
    this.ship.say(
      `${fmtKg(n)} of ${r.name.toLowerCase()} loaded at ${from.name}`,
    );
  }
}
