/** Propellant and stores: pumped between tanks, filled from a depot or the water, loaded and thrown out. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { type Held } from "./lockers";
import { RESOURCES, fmtKg } from "../vessel/resources";
import { poolShare } from "../vessel/propellants";
import { partDef, type Exhaust } from "../vessel/catalog";
import { alike } from "../vessel/fuelCheck";
import { beside, sitesBy } from "../terrain/sites";
import { dot, norm } from "./vec";
import type { Flight } from "./flight";
import { EVERY, type Depot } from "./protocol";
import { fuelBill, fuelPrice } from "../progress/bill";

const HOSE = 30; // m a fuel depot's hoses reach past its plot

const WATER = 60;

const PUMP_TIME = 40; // s to pump the smaller of two tanks full

const REPORT = 2000; // kg moved to or from a depot before the page is told, and whatever is left when the pumping ends

/** What the page says the depots hold, by site, or EVERY other. A site that isn't here has a bottomless one. null: it hasn't said yet, in a world where they may be paid, and nothing comes out of them. Kept from flight to flight. */
let depots: Record<string, Depot> | null = {};
const depotOf = (site: string): Depot | undefined =>
  depots?.[site] ?? depots?.[EVERY];
export function setDepots(all: Record<string, Depot> | null) {
  depots = all;
}

const NOTHING = { kg: 0, mono: 0 };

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
  | "tanks"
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
  keepStores(was: Record<string, number>, mono?: number) {
    // (mono: what there was room for of monopropellant; no room, nothing aboard)
    if (mono !== undefined)
      this.ship.rcsProp *= this.ship.rcs.rcsCap() / Math.max(mono, 1e-9);
    const now = this.bins();
    for (const id of Object.keys(this.ship.stores)) {
      const s = RESOURCES.get(id)?.store ?? "";
      const k = was[s] > 0 ? (now[s] ?? 0) / was[s] : 1;
      this.ship.stores[id] *= k;
    }
  }
  private steps: number[] = [];
  /** Has any one store gone a 5 kg step up or down since this was last asked? (Two that change places weigh the same and lie elsewhere.) */
  storesStepped() {
    let [n, is] = [0, false];
    for (const id in this.ship.stores) {
      const now = Math.round(this.ship.stores[id] / 5);
      if (this.steps[n] !== now) is = true;
      this.steps[n++] = now;
    }
    if (this.steps.length !== n) is = true;
    this.steps.length = n;
    return is;
  }
  /** Tanks propellant can be made into: every stage still here that isn't a solid motor. The first decides what is made. */
  fillable() {
    return this.ship.def.pools.flatMap((pl, pool) => {
      const own = this.ship.engines.engs.filter((e) => e.pool === pool);
      const cap = this.ship.tanks.room(this.ship.def, pool);
      if (
        cap <= 0 ||
        !this.ship.attached(pl.seg) ||
        own.some((e) => !e.throttleable)
      )
        return [];
      return [
        {
          pool,
          cap,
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
  /** What is being pumped, by one tank part of each stage. upto: kg the filled one is to hold, where not all it can. */
  flows: { from: number; to: number; upto?: number }[] = [];
  private tankOf(part: number) {
    const pool = this.ship.def.parts[part]?.pool;
    return pool !== undefined &&
      this.ship.attached(this.ship.def.pools[pool].seg) &&
      !this.ship.engines.engs.some((e) => e.pool === pool && !e.throttleable)
      ? {
          pool,
          cap: this.ship.tanks.room(this.ship.def, pool),
          name: partDef(this.ship.def.parts[part].def).short,
        }
      : null;
  }
  transfer(from: number, to: number, on: boolean, upto?: number) {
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
      this.flows.push({ from, to, upto });
  }
  pump(dt: number) {
    if (!this.flows.length) return;
    this.flows = this.flows.filter((f) => {
      const a = this.tankOf(f.from);
      const b = this.tankOf(f.to);
      if (!a || !b) return false;
      const full = Math.min(b.cap, f.upto ?? b.cap);
      const room = full - this.ship.prop[b.pool];
      // (another tank has brought it there)
      if (f.upto !== undefined && room <= 0) return false;
      const kg = Math.min(
        this.ship.prop[a.pool],
        room,
        (Math.max(150, Math.min(a.cap, b.cap)) / PUMP_TIME) * dt,
      );
      this.ship.prop[a.pool] -= kg;
      this.ship.prop[b.pool] += kg;
      if (this.ship.prop[a.pool] > 1e-6 && room - kg > 1e-6) return true;
      this.ship.say(
        room - kg > 1e-6
          ? `${a.name} empty`
          : full < b.cap
            ? `${b.name}: enough pumped in`
            : `${b.name} full`,
      );
      return false;
    });
  }
  filling = false;
  /** The other way: the tanks are pumped into the depot. */
  draining = false;
  depotNear = false;
  /** kg into the depot (less than 0: taken) that the page hasn't been told of, and how much of it is monopropellant. */
  private moved = { site: "", kg: 0, mono: 0 };
  /** The site of the depot in reach, if what it holds is counted. */
  private get depotSite() {
    if (!this.byDepot) return undefined;
    const d = norm(this.ship.pf);
    const near = sitesBy(this.ship.body.id, d)
      .filter((s) => s.built?.some((b) => b.kind === "depot"))
      .sort((a, b) => dot(b.up, d) - dot(a.up, d))[0];
    return near && depotOf(near.id) ? near.id : undefined;
  }
  private holds(site: string): Depot {
    const d = depotOf(site)!;
    const { kg, mono } = this.moved.site === site ? this.moved : NOTHING;
    const got = Math.min(fuelPrice(kg - mono, mono), d.purse?.back ?? 0);
    return {
      fuel: Math.max(0, d.fuel + kg),
      room: Math.max(0, d.room - kg),
      ...(d.purse && {
        purse: {
          credits: Math.max(0, d.purse.credits + got),
          back: d.purse.back - Math.max(0, got),
        },
      }),
    };
  }
  /** What the depot in reach holds now (undefined: none in reach, or a bottomless one). */
  depot() {
    const site = this.depotSite;
    if (!site) return undefined;
    const has = this.holds(site);
    const { rcsProp, rcs } = this.ship;
    const [aboard, room] = this.fillable().reduce(
      ([a, r], { pool, cap }) => [
        a + this.ship.prop[pool],
        r + Math.max(0, cap - this.ship.prop[pool]),
      ],
      [0, 0],
    );
    return {
      ...has,
      into: this.draining,
      ...(has.purse && {
        cost: 0 - fuelBill(room, Math.max(0, rcs.rcsCap() - rcsProp)),
        pays: Math.min(fuelBill(-aboard, -rcsProp), Math.floor(has.purse.back)),
      }),
    };
  }
  private count(site: string, kg: number, mono: number) {
    if (this.moved.site !== site) this.report();
    this.moved = { site, kg: this.moved.kg + kg, mono: this.moved.mono + mono };
    // (what is paid for is one sum: told when the pumping ends, or the flight is saved)
    if (Math.abs(this.moved.kg) >= REPORT && !depotOf(site)?.purse)
      this.report();
  }
  /** What the page hasn't been told of, handed over for it to book: until its next word, this is taken as done. */
  unreported() {
    const { site, kg, mono } = this.moved;
    if (kg && depots && depotOf(site)) {
      const { purse, ...d } = this.holds(site);
      const credits = Math.floor((purse?.credits ?? 0) + 1e-6);
      depots[depots[site] ? site : EVERY] = purse
        ? { ...d, purse: { ...purse, credits } }
        : d;
    }
    this.moved = { site: "", kg: 0, mono: 0 };
    return kg ? { site, kg, mono } : undefined;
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
    if (!depots) return;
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
    const k = site ? this.share(site, want, rcs) : 1;
    for (const { pool, add } of tanks) this.ship.prop[pool] += add * k;
    this.ship.rcsProp += rcs * k;
    if (site && want > 0) this.count(site, -want * k, -rcs * k);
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
    } else if (site && !charging && this.dry(site)) {
      this.filling = false;
      this.ship.say(this.dry(site)!);
    }
    if (!this.filling) this.report();
  }
  /** How much of this the depot gives: no more than it has, nor than there are credits for. */
  private share(site: string, want: number, mono: number) {
    const { fuel, purse } = this.holds(site);
    const price = purse ? fuelPrice(want - mono, mono) : 0;
    return Math.min(
      1,
      want > fuel ? fuel / want : 1,
      purse && price > purse.credits ? purse.credits / price : 1,
    );
  }
  /** Why no more comes out of it (null: it does). */
  private dry(site: string): string | null {
    const { fuel, purse } = this.holds(site);
    if (purse && purse.credits < 1e-3) return "No credits left for fuel";
    return fuel < 0.5 ? "The depot is empty" : null;
  }
  private drain(dt: number) {
    const site = this.depotSite;
    const tanks = this.fillable().filter(
      ({ pool }) => this.ship.prop[pool] > 1e-3,
    );
    const room = site ? this.holds(site).room : 0;
    const none = !tanks.length && this.ship.rcsProp <= 1e-3;
    if (!site || none || room < 0.5) {
      this.draining = false;
      this.ship.say(
        !site
          ? "Out of reach of the fuel depot"
          : none
            ? "All pumped into the depot"
            : "The depot is full",
      );
      return this.report();
    }
    const out = tanks.map(({ pool, cap }) => ({
      pool,
      kg: Math.min(this.ship.prop[pool], (Math.max(150, cap) * dt) / PUMP_TIME),
    }));
    const mono = Math.min(
      this.ship.rcsProp,
      (Math.max(10, this.ship.rcs.rcsCap()) * dt) / PUMP_TIME,
    );
    const all = out.reduce((m, t) => m + t.kg, mono);
    const k = all > room ? room / all : 1;
    for (const { pool, kg } of out) this.ship.prop[pool] -= kg * k;
    this.ship.rcsProp -= mono * k;
    this.count(site, all * k, mono * k);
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
