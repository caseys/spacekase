/** The battery, what makes power and what uses it. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import {
  type PartPower,
  MOTOR_W,
  madeBy,
  WHEEL_W,
  RCS_W,
} from "../vessel/power";
import {
  type BatteryLevel,
  type PowerLoad,
  type PowerPath,
  partRate,
  type Grid,
  shared,
  beamed,
  acrossOf,
  runPower,
  type Stopped,
  sunlight,
  batteryLevel,
  batteryNews,
} from "./power";
import { type Snapshot } from "./protocol";
import { type Work } from "../vessel/resources";
import { partDef } from "../vessel/catalog";
import { moduleWork } from "../modules";
import { addPanel } from "./aims";
import { orient } from "../vessel/craft";
import { groundPowered } from "./padMistakes";
import { atWorld, qAtWorld } from "./axis";
import { surfaceVelocity } from "./bodies";
import { qmul } from "./vec";
import { elements, propagate } from "./kepler";
import { REVIVES } from "./limits";
import { PHYSICS_WARP_MAX } from "../config";
import { faulted } from "./values";
import type { Flight } from "./flight";

const COOLED = 1.5;

const COOLS = 1e8; // m a water tower cools past its plot, how much faster things work there, and the W of heat it takes

/** The same work beside a water tower. */
const cooled = (w: Work): Work => ({
  ...w,
  power: w.power * COOLED,
  rates: Object.fromEntries(
    Object.entries(w.rates).map(([id, r]) => [id, r * COOLED]),
  ),
  ...(w.heat ? { heat: w.heat * COOLED } : {}),
  note: `${w.note ? `${w.note}. ` : ""}Water-cooled: 50% faster`,
});

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "emit"
  | "modules"
  | "pumps"
  | "fitted"
  | "wear"
  | "mods"
  | "def"
  | "engines"
  | "input"
  | "gear"
  | "crew"
  | "breathing"
  | "wheels"
  | "rcs"
  | "mode"
  | "t"
  | "pad"
  | "thrusting"
  | "body"
  | "r"
  | "v"
  | "q"
  | "pf"
  | "qpf"
  | "prop"
  | "stores"
  | "warp"
  | "warpTarget"
  | "stopped"
  | "say"
  | "alarm"
  | "clearAlarm"
>;

/** The alarm at each battery level (power.ts batteryLevel): further down sounds again. */
/** W a mirror or relay sends on at most, of what it takes by beam. */
const RELAY_W = 1e6;
const POWER_ALARMS = ["Low power", "Power critical", "No power"];

/** The electric charge: what makes it, what uses it, and what stands still without it. One piece of a `Flight` (`flight.power`). */
export class Electric {
  constructor(private readonly ship: Ship) {}
  electric: { i: number; p: PartPower }[] = [];
  charge = 0; // Wh
  /** Its share of a base's power, while it stands there. */
  grid: Grid | undefined;
  /** What a beam brings or takes (world/beam.ts). */
  beam: number | undefined;
  /** Its parts that send or take a beam, found once for a design. */
  private beamParts?: { of: unknown; list: number[] };
  behind = 0; // s, its clock against home's
  dead = false; // the battery went flat; things come back once it has a little in it
  /** How far down the battery is (power.ts batteryLevel): 0 fine, 1 saving, 2 critical, 3 flat. Other pieces (the pad) read this. */
  powerLevel: BatteryLevel = 0;
  unpowered = false; // launched before ships had batteries: it goes on without
  wheelWork = 0; // last step's use of the reaction wheels, 0..1
  wheelWatts = 0;
  light = 0; // sunlight on the ship, 1 at Tellus
  solar = 0; // W the sun is giving
  cellsNow = 0; // W the fuel cells are making
  flatSaid = false;
  workers: number[] = [];
  working: NonNullable<Snapshot["works"]> = {};
  workUse = 0;
  workMake = 0;
  /** What the working parts want to do. Those that can't say why. */
  workNow(): {
    list: { i: number; name: string; work: Work }[];
    idle: { i: number; name: string; why: string }[];
  } {
    const list: { i: number; name: string; work: Work }[] = [];
    const idle: { i: number; name: string; why: string }[] = [];
    if (!this.workers.length || this.unpowered) return { list, idle };
    const ship = this.ship.modules.shipEnv();
    const wet = this.ship.pumps.byWater;
    const parts = this.ship.def.parts;
    for (const i of this.workers) {
      if (!this.ship.fitted(i)) continue;
      if (this.ship.wear.idleBroken(i)) {
        idle.push({ i, name: "", why: "Broken" });
        continue;
      }
      const s = this.ship.mods.get(i)!;
      const shut = s.deploy && s.deploy.at < 1;
      const d = partDef(this.ship.def.parts[i].def);
      for (const [name, dry] of moduleWork(
        d,
        s,
        this.ship.modules.partEnv(ship, i),
      )) {
        // the battery is saving: only what keeps something held goes on
        if (this.powerLevel >= 1 && name !== "contain") continue;
        let w =
          typeof dry !== "string" &&
          wet &&
          !(dry.heat! < 0) &&
          !d.modules![name].always
            ? cooled(dry)
            : dry;
        if (typeof w !== "string") {
          // a mod's `partRate`: what it turns out and takes in, in step; its draw from the battery by "drain" too
          const gen = w.power < 0;
          const k = partRate(gen ? "power" : "make", parts, i);
          const draw = gen
            ? k
            : partRate("drain", parts, i) * partRate("make", parts, i, true);
          if (k !== 1 || draw !== 1)
            w =
              !k && !draw
                ? "Stopped"
                : {
                    ...w,
                    power: w.power * draw,
                    rates: Object.fromEntries(
                      Object.entries(w.rates).map(([id, r]) => [id, r * k]),
                    ),
                    ...(w.heat ? { heat: w.heat * k } : {}),
                  };
        }
        if (
          typeof w !== "string" &&
          w.where === "space" &&
          (ship.situation !== "flying" || ship.airDensity > 0)
        )
          w = "Only in space";
        if (typeof w === "string") idle.push({ i, name, why: w });
        else if (shut)
          idle.push({
            i,
            name,
            why: s.deploy.open ? "Still opening" : "Open it first",
          });
        else list.push({ i, name, work: w });
      }
    }
    return { list, idle };
  }
  powerCap() {
    return Math.max(0, this.ownCap() + (this.grid?.cap ?? 0));
  }
  /** A base's power is dealt out, or it is on its own again. part: how full the battery is then. */
  join(grid: Grid | undefined, part = this.charge / (this.powerCap() || 1)) {
    this.grid = grid;
    this.charge = part * this.powerCap();
  }
  ownCap() {
    return this.electric.reduce(
      (e, { i, p }) =>
        e +
        (this.ship.fitted(i) && !faulted(this.ship.def.parts, i, "battery")
          ? (p.store ?? 0)
          : 0),
      0,
    );
  }
  /** resting: with nobody at the controls (what a ship left to itself uses). */
  powerLoad(resting = false, works: Work[] = []): PowerLoad {
    if (works.some((w) => w.heat! > 0) && this.ship.pumps.byWater)
      works = [...works, { power: 0, rates: {}, heat: -COOLS }];
    const out: PowerLoad = {
      use: 0,
      steady: 0,
      sun: 0,
      cells: [],
      ...(works.length
        ? {
            works,
            bins: this.ship.pumps.bins(),
            tanks: this.ship.pumps
              .fillable()
              .map(({ pool, cap, fuelKind }) => ({
                seg: pool,
                cap,
                fuel: fuelKind,
              })),
          }
        : {}),
    };
    for (const { i, p } of this.electric) {
      if (!this.ship.fitted(i) || this.ship.wear.idleBroken(i)) continue;
      const part = this.ship.def.parts[i];
      const d = partDef(part.def);
      const m = this.ship.mods.get(i)?.deploy;
      const open = m ? (m.at as number) : 1;
      const parts = this.ship.def.parts;
      const make = faulted(parts, i, p.source === "sun" ? "panel" : "generator")
        ? 0
        : (p.make ?? 0) * partRate("power", parts, i);
      const use = (p.use ?? 0) * partRate("drain", parts, i);
      if (make && p.source === "sun" && open > 0) {
        if (p.face)
          addPanel((out.panels ??= []), d, make * open, (v) => orient(part, v));
        else out.sun += make * open;
      }
      if (make && p.source === "nuclear") out.steady += make * open;
      if (
        make &&
        p.source === "fuel" &&
        !this.ship.engines.engs.some(
          (e) => e.seg === part.seg && !e.throttleable,
        )
      ) {
        out.cells.push({ seg: part.pool, make: make * open });
      }
      if (d.light) {
        if (
          !resting &&
          this.ship.input.lights !== false &&
          this.powerLevel < 1 &&
          (d.light.type !== "landing" || this.ship.gear)
        )
          out.use += use;
      } else if (!d.crew || this.ship.crew.aboard.some((c) => c.part === i))
        out.use += use * (open > 0 ? 1 : 0); // an empty capsule sleeps
    }
    this.addBeam(out);
    if (resting) return out;
    for (const [i, s] of this.ship.mods)
      if (s.deploy && s.deploy.at !== (s.deploy.open ? 1 : 0))
        out.use += MOTOR_W * partRate("drain", this.ship.def.parts, i);
    for (const e of this.ship.engines.engs) {
      if (!this.ship.engines.burning(e) || this.ship.engines.throttleOf(e) <= 0)
        continue;
      const pull =
        this.ship.engines.throttleOf(e) * this.ship.breathing.share(e);
      const parts = this.ship.def.parts;
      if (e.watts) out.use += e.watts * pull * partRate("drain", parts, e.part);
      out.steady += madeBy(e, pull) * partRate("power", parts, e.part);
    }
    // what is the whole ship's takes only what is said of all parts (reaction wheels by part: reactionWheels.ts)
    const all = partRate("drain");
    out.use += this.ship.wheels.driving.watts * all;
    out.use +=
      (WHEEL_W * all + this.wheelWatts) * this.wheelWork +
      (this.ship.rcs.rcsFire.some((f) => Math.abs(f) > 0.01) ? RCS_W * all : 0);
    if (this.dead) out.use = 0;
    return out;
  }
  /** What it can send and take a beam with, as its parts stand. */
  private addBeam(out: PowerLoad) {
    const parts = this.ship.def.parts;
    if (this.beamParts?.of !== parts)
      this.beamParts = {
        of: parts,
        list: parts.flatMap((p, i) => (partDef(p.def).beam ? [i] : [])),
      };
    const cells = acrossOf(
      out.sun + (out.panels ?? []).reduce((m, p) => m + p.make, 0),
    );
    const sum = { area: cells ** 2, send: 0, dish: 0, relay: 0 };
    for (const i of this.beamParts.list) {
      if (!this.ship.fitted(i) || this.ship.wear.idleBroken(i)) continue;
      const b = partDef(parts[i].def).beam!;
      if (!(b.dish > 0)) continue;
      sum.area += b.dish ** 2;
      if (!this.ship.mods.get(i)?.beam?.on) continue;
      if (b.send! > 0) sum.send += b.send!;
      if (b.relay) sum.relay += RELAY_W;
      if (b.send! > 0 || b.relay) sum.dish = Math.max(sum.dish, b.dish);
    }
    if (sum.area)
      out.beam = {
        takes: Math.sqrt(sum.area),
        ...(sum.send && { send: sum.send }),
        ...(sum.dish && { dish: sum.dish }),
        ...(sum.relay && { relay: sum.relay }),
      };
  }
  powerStep(t0: number) {
    const cap = this.powerCap();
    if (this.unpowered || this.ship.mode === "destroyed" || this.ship.t <= t0)
      return;
    if (groundPowered(this.ship.pad, this.ship.thrusting)) {
      this.charge = cap;
      this.dead = false;
      this.powerLevel = 0;
      return;
    } // the tower feeds it, until its umbilicals go or the engines are lit
    const B = this.ship.body;
    if (this.grid && this.ship.mode !== "landed") this.join(undefined);
    const t1 = this.ship.t;
    const { list, idle } = this.workNow();
    const load = beamed(
      shared(
        this.powerLoad(
          false,
          list.map((x) => x.work),
        ),
        this.grid,
      ),
      this.beam,
    );
    let cycle = Infinity;
    let at: PowerPath["at"] = () => ({
      body: B,
      r: this.ship.r,
      v: this.ship.v,
      q: this.ship.q,
    });
    if (this.ship.mode === "landed") {
      cycle = B.rotationPeriod;
      at = (t) => {
        const r = atWorld(B, t, this.ship.pf);
        return {
          body: B,
          r,
          v: surfaceVelocity(B, r),
          q: qmul(qAtWorld(B, t), this.ship.qpf),
        };
      };
    } else if (this.ship.mode === "rails" && t1 - t0 > 10) {
      const el = elements(this.ship.r, this.ship.v, B.mu);
      if (el.e < 1) cycle = 2 * Math.PI * Math.sqrt(el.a ** 3 / B.mu);
      at = (t) => ({
        body: B,
        ...propagate(this.ship.r, this.ship.v, t - t1, B.mu),
        q: this.ship.q,
      });
    }
    const was = Math.min(cap, this.charge);
    const o = runPower(
      load,
      was,
      cap,
      this.ship.prop,
      t0,
      t1,
      { cycle, at },
      this.ship.stores,
    );
    this.cellsNow = Math.max(
      0,
      Math.min(
        load.cells.reduce(
          (w, c) => w + (this.ship.prop[c.seg] > 0 ? c.make : 0),
          0,
        ),
        ((o.charge - was) * 3600) / (t1 - t0) -
          load.steady -
          o.solar +
          load.use +
          o.workUse -
          o.workMake,
      ),
    );
    if (!load.cells.length || o.prop.every((x, i) => x === this.ship.prop[i]))
      this.cellsNow = 0;
    this.charge = o.charge;
    this.ship.prop = o.prop;
    this.ship.stores = o.stores;
    this.workUse = o.workUse;
    this.workMake = o.workMake;
    this.working = {};
    const WHY: Record<NonNullable<Stopped>, string> = {
      power: "short of power",
      charged: "the battery has enough",
      full: "nowhere to put more",
      empty: "nothing to work on",
      heat: "too hot, it needs radiators or a water tower",
      cold: "nothing is hot",
    };
    const hard = new Map<string, number>();
    const tellOf = (
      i: number,
      a: number,
      text: string,
      rates: Record<string, number>,
    ) => {
      const w = (this.working[i] ??= { a: 0, text: [], rates: {} });
      w.a = Math.max(w.a, a);
      w.text.push(text);
      for (const id in rates) w.rates[id] = (w.rates[id] ?? 0) + rates[id];
    };
    for (const { i, why } of idle) tellOf(i, 0, why, {});
    list.forEach(({ i, name, work }, k) => {
      const { a, why } = o.going[k];
      const pct = Math.round(a * 100);
      hard.set(`${i}/${name}`, a);
      tellOf(
        i,
        a,
        `${pct ? `Working${pct < 100 ? ` at ${pct}%` : ""}` : "Stopped"}${pct < 100 && why ? `: ${why === "empty" && pct ? "waiting for more" : WHY[why]}` : ""}${work.note ? `. ${work.note}` : ""}`,
        Object.fromEntries(
          Object.entries(work.rates).map(([id, r]) => [id, r * a]),
        ),
      );
    });
    for (const i of this.workers) {
      for (const [name, s] of Object.entries(this.ship.mods.get(i)!)) {
        if (typeof s.working === "number")
          s.working = hard.get(`${i}/${name}`) ?? 0;
      }
    }
    this.light =
      load.sun > 0 || load.panels ? o.light : sunlight(B, this.ship.r, t1);
    this.solar = o.solar;
    if (o.dry) this.dead = true;
    else if (this.charge > REVIVES * cap) this.dead = false;
    const part = cap > 0 ? this.charge / cap : 0;
    if (part > 0.5) this.flatSaid = false;
    const tell = (m: string) => {
      const fast =
        this.ship.warp > PHYSICS_WARP_MAX || this.ship.warpTarget !== null;
      if (fast) {
        this.ship.warp = 1;
        this.ship.warpTarget = null;
      }
      this.ship.stopped = fast ? `${m}: time warp stopped` : m;
    };
    if (this.dead && !this.flatSaid) {
      this.flatSaid = true;
      tell(
        `${this.ship.crew.manned ? "Battery flat. No SAS, wheels or RCS" : "Battery flat. The probe core is off"}${this.ship.engines.engs.some((e) => e.watts && this.ship.engines.litOn(e)) ? ". The electric engine has no thrust" : ""}`,
      );
    }
    // Each step down says what goes and the way back says so too; control (SAS, RCS, the probe core) goes last, when flat.
    const before = this.powerLevel;
    this.powerLevel = batteryLevel(part, before, this.dead);
    batteryNews(
      this.powerLevel,
      before,
      part,
      tell,
      (m) => this.ship.say(m),
      (level) => this.ship.emit({ type: "batteryLevel", level }),
    );
    POWER_ALARMS.forEach((text, i) => {
      if (this.powerLevel <= i) this.ship.clearAlarm(`power:${i + 1}`);
      else if (this.powerLevel === i + 1)
        this.ship.alarm("power", `power:${i + 1}`, text);
    });
  }
}
