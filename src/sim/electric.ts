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
  type PowerRun,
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
  SAVING,
  CRITICAL,
} from "./power";
import { type Snapshot } from "./protocol";
import { type Work } from "../vessel/resources";
import { boils, shielded, sunOn } from "./boiloff";
import { partDef } from "../vessel/catalog";
import { asleep } from "../modules/tuning";
import { moduleWork } from "../modules";
import { addPanel } from "./aims";
import { orient } from "../vessel/craft";
import { groundPowered } from "./padMistakes";
import { atWorld, qAtWorld } from "./axis";
import { surfaceVelocity, type Body } from "./bodies";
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
  | "lost"
  | "broken"
  | "stageIdx"
  | "engines"
  | "switches"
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
  | "attitude"
  | "prop"
  | "stores"
  | "warp"
  | "warpTarget"
  | "stopped"
  | "say"
  | "alarm"
  | "clearAlarm"
>;

/** W a mirror or relay sends on at most, of what it takes by beam. */
const RELAY_W = 1e6;
/** How often the battery is worked out while nothing is switched, a second of game time: at the beats of the clock, so that a restored flight keeps them. */
const BEATS = 4;
/** s: a step this long goes by where the ship is all along it, and is worked out before it is taken (until). */
const FAR = 10;
const same = (a: number, b: number) => Math.abs(a - b) < 1e-3;
const beat = (t: number) => Math.floor((t + 1e-6) * BEATS); // (a clock added up in steps may fall a hair short)

/** What until() worked out: from t0 to t1, with this drawn, these fuels and stores, and how it comes out. quick: W of quickWatts. */
interface Ahead {
  t0: number;
  t1: number;
  draw: Draw;
  quick: number;
  prop: number[];
  stores: Flight["stores"];
  o: PowerRun;
}
/** What a stretch of time is worked out with: the load less what changes from tick to tick, the works in it and those that can't, whether the tower feeds the ship, and the base's share and the beam it had then. */
interface Draw {
  load: PowerLoad;
  list: { i: number; name: string; work: Work }[];
  idle: { i: number; name: string; why: string }[];
  tower: boolean;
  grid: Grid | undefined;
  beam: number | undefined;
}
/** The alarm at each battery level (power.ts batteryLevel): further down sounds again. */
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
  workNow(): Pick<Draw, "list" | "idle"> {
    const list: Draw["list"] = [];
    const idle: Draw["idle"] = [];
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
  /** A fresh ship: on no base's power, and in no beam. */
  reset() {
    this.grid = this.beam = undefined;
  }
  /** A base's power is dealt out, or it is on its own again. part: how full the battery is then. */
  join(grid: Grid | undefined, part?: number) {
    this.settle(); // what it drew till now is paid from what it had
    part ??= this.charge / (this.powerCap() || 1);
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
  /** Counts what was switched aboard: raised by whoever does it (shipModules.ts), and the battery is worked out at once. */
  switched = 0;
  /** What the load hangs on, besides what is only looked at on the beat: as it is now, at the last step, and at the load last shown. */
  private readonly now: unknown[] = [];
  private readonly stepped: unknown[] = [];
  private readonly shown: unknown[] = [];
  /** Is anything of it another than it was? */
  private differs(was: readonly unknown[]) {
    const { ship, now } = this;
    now[0] = this.switched;
    now[1] = this.electric; // (a new flight has a new list)
    now[2] = this.dead;
    now[3] = this.powerLevel;
    now[4] = this.grid;
    now[5] = this.beam;
    now[6] = ship.mode;
    now[7] = ship.stageIdx;
    now[8] = ship.lost.rev;
    now[9] = ship.broken.size;
    now[10] = ship.gear;
    now[11] = ship.switches.lights;
    now[12] = ship.crew.aboard.length;
    now[13] = ship.engines.engOff.size;
    now[14] = Math.ceil(ship.engines.throttle * 20); // on and off, and every 5% between
    for (let i = 0; i < now.length; i++) if (now[i] !== was[i]) return true;
    return false;
  }
  private keep(as: unknown[]) {
    for (let i = 0; i < this.now.length; i++) as[i] = this.now[i];
  }
  /** The load as last worked out: what the display shows. */
  private load: PowerLoad | null = null;
  /** resting: with nobody at the controls (what a ship left to itself uses), worked out now. Otherwise what the last step had, or a new one if something was switched since. */
  powerLoad(resting = false, works: Work[] = []): PowerLoad {
    if (resting) return this.loadNow(true, works);
    const other = this.differs(this.shown);
    if (this.load && (this.unpowered || !other)) return this.load;
    this.keep(this.shown);
    const load = this.loadNow(false, works);
    this.load = { ...load, use: load.use + this.quickWatts() };
    return this.load;
  }
  /** W of what changes from tick to tick: wheels that drive, reaction wheels, thrusters, and engines that run on charge (billed a beat late, a big one would push on an empty battery). */
  private quickWatts() {
    if (this.dead) return 0;
    // what is the whole ship's takes only what is said of all parts (reaction wheels by part: reactionWheels.ts)
    let watts =
      this.ship.wheels.driving.watts * this.drain +
      (WHEEL_W * this.drain + this.wheelWatts) * this.wheelWork;
    for (const f of this.ship.rcs.rcsFire) {
      if (Math.abs(f) <= 0.01) continue;
      watts += RCS_W * this.drain;
      break;
    }
    const { engines, breathing, def } = this.ship;
    for (const e of engines.engs)
      if (e.watts && engines.burning(e))
        watts +=
          e.watts *
          engines.throttleOf(e) *
          breathing.share(e) *
          partRate("drain", def.parts, e.part);
    return watts;
  }
  /** A mod's rate for what the whole ship uses, as of the last load. */
  private drain = 1;
  private loadNow(resting: boolean, works: Work[]): PowerLoad {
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
      const use =
        ((asleep(this.ship.mods.get(i)) ? p.sleep : undefined) ?? p.use ?? 0) *
        partRate("drain", parts, i);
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
          this.ship.switches.lights &&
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
      out.steady += madeBy(e, pull) * partRate("power", parts, e.part);
    }
    this.drain = partRate("drain");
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
  private sun = { of: this.electric, body: null as Body | null, at: 0, lit: 0 };
  /** Sunlight on the ship (power.ts sunlight), looked at on the beat, for whoever asks. */
  sunNow() {
    const { ship, sun } = this;
    const at = beat(ship.t);
    if (sun.at !== at || sun.body !== ship.body || sun.of !== this.electric) {
      sun.lit = sunlight(ship.body, ship.r, ship.t);
      sun.at = at;
      sun.body = ship.body;
      sun.of = this.electric;
    }
    return sun.lit;
  }
  /** How far the battery is worked out, and the ship's time at the last tick. */
  private from = 0;
  private till = NaN;
  /** J of quickWatts used since `from`. */
  private quick = 0;
  /** W into the battery at the last step (out of it: less than 0), without what is in `quick`. */
  private flow = 0;
  /** What was found at the last step: what goes on until something is switched. */
  private draw: Draw | null = null;
  private drawNow(): Draw {
    const { list, idle } = this.workNow();
    const load = this.loadNow(
      false,
      list.map((x) => x.work),
    );
    const tower = groundPowered(this.ship.pad, this.ship.thrusting);
    return { load, list, idle, tower, grid: this.grid, beam: this.beam };
  }
  /** A tick has gone by, from t0. The battery is worked out on the beat for the time since it last was, and at once when something is switched: then what was on before counts up to t0. */
  powerStep(t0: number) {
    const t1 = this.ship.t;
    if (this.unpowered || this.ship.mode === "destroyed" || t1 <= t0) return;
    if (this.till !== t0 || this.stepped[1] !== this.electric) {
      // (a new flight, or the clock was set)
      this.from = t0;
      this.quick = this.flow = 0;
    }
    if (this.grid && this.ship.mode !== "landed") {
      // It has left the base: what it drew there is paid with the base's share.
      if (this.draw && this.from < t0) this.stretch(this.draw, t0);
      this.join(undefined);
    }
    this.till = t1;
    const { ahead } = this;
    this.ahead = this.sunny = null;
    const other = this.differs(this.stepped);
    if (other) this.keep(this.stepped);
    if (other && this.draw && this.from < t0) this.stretch(this.draw, t0);
    this.quick += this.quickWatts() * (t1 - t0);
    if (ahead && !other && this.held(ahead, t0, t1)) {
      this.draw = ahead.draw;
      this.stretch(this.draw, t1, ahead.o);
      this.keep(this.shown);
      return;
    }
    if (!other && beat(t1) === beat(t0) && !this.crosses(t1)) return;
    this.draw = this.drawNow();
    this.stretch(this.draw, t1);
    this.keep(this.shown);
  }
  /** Is it about to go down a level or come back up one? Then it is worked out now, not at the beat: what stops for want of power stops, and starts again, on the tick. */
  /** The tick went by as it was worked out: as long, and with nothing changed aboard. */
  private held(a: Ahead, t0: number, t1: number) {
    const { prop, stores } = this.ship;
    return (
      a.t0 === t0 &&
      same(a.t1, t1) &&
      this.from === t0 &&
      a.quick === this.quickWatts() &&
      a.stores === stores &&
      a.prop.every((x, i) => x === prop[i])
    );
  }
  /** How much of the battery takes it down a level, and back up one. */
  private lines(): [down: number, up: number] {
    // (a hair past the line: works that keep it right on one would have it worked out every tick)
    return [
      [SAVING[0], CRITICAL[0], 0, -Infinity][this.powerLevel] - 1e-9,
      [Infinity, SAVING[1], CRITICAL[1], REVIVES][this.powerLevel] + 1e-9,
    ];
  }
  private crosses(t1: number) {
    const cap = this.powerCap();
    if (!(cap > 0)) return false;
    const soon =
      (this.charge + (this.flow * (t1 - this.from) - this.quick) / 3600) / cap;
    const [low, high] = this.lines();
    return soon < low || soon > high;
  }
  /** Before a save: the battery brought up to the last tick, or what was used since the beat would be lost with the load. */
  settle() {
    // (only its own: a ship just loaded into this flight owes nothing of the one before)
    const own = this.stepped[1] === this.electric && this.till === this.ship.t;
    if (own && this.draw && this.from < this.till)
      this.stretch(this.draw, this.till);
  }
  /** Where the ship was and will be, going on as it is now: standing on its world, or on its orbit, held as it steers there. far: more than a few seconds off. */
  path(far: boolean): PowerPath {
    const { ship } = this;
    const { body, t: now, r, v } = ship;
    const shield = shielded(ship);
    const look: PowerPath["look"] = boils(ship)
      ? (at, t, light) => sunOn({ body: body.id, ...at }, t, shield, light)
      : undefined;
    if (ship.mode === "landed")
      return {
        look,
        cycle: body.rotationPeriod,
        at: (t) => {
          const r = atWorld(body, t, ship.pf);
          return {
            body,
            r,
            v: surfaceVelocity(body, r),
            q: qmul(qAtWorld(body, t), ship.qpf),
          };
        },
      };
    if (ship.mode !== "rails" || !far)
      return { cycle: Infinity, at: () => ({ body, r, v, q: ship.q }) };
    const el = elements(r, v, body.mu);
    return {
      look,
      cycle: el.e < 1 ? 2 * Math.PI * Math.sqrt(el.a ** 3 / body.mu) : Infinity,
      at: (t) => {
        const on = propagate(r, v, t - now, body.mu);
        return { body, ...on, q: ship.attitude.turnedAt(on.r, on.v) ?? ship.q };
      },
    };
  }
  /** A long tick, worked out before it goes by. */
  private ahead: Ahead | null = null;
  /** What the star saw of the ship over the tick that has just gone by, from t0 to t1 (boiloff.ts sunOn), if the battery's way was gone over for it. */
  private sunny: { t0: number; t1: number; seen: number } | null = null;
  seenOver(t0: number, t1: number): number | null {
    const x = this.sunny;
    return x && same(x.t0, t0) && same(x.t1, t1) ? x.seen : null;
  }
  /** How much of the next s seconds may go by in one tick, coasting: no more than up to where the battery comes to its next level, down or up, so each is told and what it switches is switched in time. */
  until(s: number): number {
    this.ahead = null;
    const { ship } = this;
    const { mode } = ship;
    const cap = this.powerCap();
    if (!(s > FAR) || this.unpowered || !(cap > 0)) return s;
    if (mode !== "landed" && (mode !== "rails" || this.grid)) return s;
    this.settle();
    if (ship.stopped) return Math.min(s, FAR); // (that took it down a level)
    const { t: t0, prop, stores } = ship;
    const draw = this.drawNow();
    if (draw.tower) return s;
    const quick = this.quickWatts();
    const load = { ...draw.load, use: draw.load.use + quick };
    const [low, high] = this.lines();
    const run = (t1: number, lines?: { low: number; high: number }) =>
      runPower(
        beamed(shared(load, draw.grid), draw.beam),
        Math.min(cap, this.charge),
        cap,
        prop,
        t0,
        t1,
        this.path(true),
        stores,
        lines,
      );
    let o = run(t0 + s, { low: low * cap, high: high * cap });
    if (o.met !== null) {
      s = Math.min(s, Math.max(1, o.met - t0 + 1 / BEATS)); // (just past it)
      o = run(t0 + s);
    }
    this.ahead = { t0, t1: t0 + s, draw, quick, prop: [...prop], stores, o };
    return s;
  }
  /** The battery from where it is worked out to, up to t1. */
  private stretch(
    { load: steady, list, idle, tower, grid, beam }: Draw,
    t1: number,
    done?: PowerRun,
  ) {
    const t0 = this.from;
    const cap = this.powerCap();
    this.load = { ...steady, use: steady.use + this.quick / (t1 - t0) };
    const quick = this.quick;
    this.from = t1;
    this.quick = this.flow = 0;
    if (tower) {
      this.charge = cap;
      this.dead = false;
      this.powerLevel = 0;
      return;
    } // the tower feeds it, until its umbilicals go or the engines are lit
    const load = beamed(shared(this.load, grid), beam);
    const was = Math.min(cap, this.charge);
    const o =
      done ??
      runPower(
        load,
        was,
        cap,
        this.ship.prop,
        t0,
        t1,
        this.path(t1 - t0 > FAR),
        this.ship.stores,
      );
    if (o.seen !== null) this.sunny = { t0, t1, seen: o.seen };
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
    this.flow = ((o.charge - was) * 3600 + quick) / (t1 - t0);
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
    this.light = load.sun > 0 || load.panels ? o.light : this.sunNow();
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
