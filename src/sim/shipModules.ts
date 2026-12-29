/** The parts' modules: what they are told, what they see of the ship, and what of it they hear. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { partDef, packs } from "../vessel/catalog";
import {
  sameGroup,
  runAction,
  actsAlone,
  isModuleEvent,
  moduleEvent,
  plainModules,
  hasPush,
  modulePushes,
} from "../modules";
import { type Env, type ModuleEvents } from "../modules/types";
import {
  type Vec3,
  sub,
  add,
  scale,
  cross,
  conj,
  norm,
  len,
  dot,
  qRotate,
} from "./vec";
import { surfaceVelocity } from "./bodies";
import { sightFrom } from "./aims";
import { makeEnv, forPart, renewEnv, versionOf } from "../modules/env";
import { atBody } from "./axis";
import { groundAt } from "./groundAt";
import { scientistsOf, takeSamples, stow } from "../science/samples";
import { inTheOpen, ratesAt } from "../science/radiation";
import { type Sample } from "../progress/jobs";
import { cutSeg, orient, unorient } from "../vessel/craft";
import { type DockWith, type SimEvent } from "./protocol";
import type { Flight } from "./flight";

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "def"
  | "mods"
  | "fitted"
  | "wear"
  | "say"
  | "realTime"
  | "stageIdx"
  | "wheels"
  | "mode"
  | "grounded"
  | "works"
  | "crew"
  | "emit"
  | "body"
  | "breathing"
  | "r"
  | "t"
  | "power"
  | "v"
  | "afloat"
  | "pf"
  | "altitude"
  | "airflow"
  | "mass"
  | "engines"
  | "input"
  | "rcsOn"
  | "gear"
  | "stores"
  | "pumps"
  | "prop"
  | "targetAt"
  | "q"
  | "modules"
  | "bottomAt"
  | "tTop"
  | "tBot"
  | "weight"
>;

const silent = () => {};

/** The part modules: what each is told of the ship, and what it may do to it. One piece of a `Flight` (`flight.modules`). */
export class ShipModules {
  constructor(private readonly ship: Ship) {}
  /** The player used a module's switch, button, slider or choice: the part does it, with its symmetric copies and its group. */
  moduleAct(
    part: number,
    module: string,
    action: string,
    on: boolean,
    value?: number | string,
  ) {
    const p = this.ship.def.parts[part];
    if (!p || !this.ship.mods.has(part) || !this.ship.fitted(part)) return;
    const d = partDef(p.def);
    if (this.ship.wear.idleBroken(part))
      return this.ship.say(
        `${d.name}: broken. An engineer outside can mend it`,
      );
    if (
      module === "deploy" &&
      d.modules!.deploy?.group === "gear" &&
      this.ship.def.legs[this.ship.stageIdx]
    ) {
      return this.ship.wheels.setGear(on);
    }
    if (
      module === "deploy" &&
      on &&
      d.modules!.deploy?.grounded &&
      this.ship.mode !== "landed" &&
      !this.ship.grounded
    ) {
      return this.ship.say(`${d.name}: only on the ground`);
    }
    const alone = actsAlone(d, module, action);
    const group = [...this.ship.mods.keys()].filter((i) => {
      const q = this.ship.def.parts[i];
      return (
        !alone &&
        i !== part &&
        ((p.sym && q.sym === p.sym && q.def === p.def && this.ship.works(i)) ||
          sameGroup(d, partDef(q.def), module))
      );
    });
    if (module === "deploy" && !on && this.ship.wheels.bears([part, ...group]))
      return this.ship.say("Cannot fold up what the ship is standing on");
    const folds = (i: number) => packs(partDef(this.ship.def.parts[i].def));
    if (
      module === "deploy" &&
      !on &&
      this.ship.crew.aboard.some(
        (c) => [part, ...group].includes(c.part) && folds(c.part),
      )
    )
      return this.ship.say("Somebody is in it");
    runAction(this.acting([part, ...group]), module, action, value ?? on);
  }
  acting(parts: number[]) {
    const ship = this.newShip((sound) =>
      this.ship.emit({ type: "partSound", part: parts[0], sound }),
    );
    this.ship.power.switched++;
    return parts.map((i) => ({
      d: partDef(this.ship.def.parts[i].def),
      states: this.ship.mods.get(i)!,
      env: this.partEnv(ship, i),
    }));
  }
  /** The ship is being flown, not left to itself: its modules hear of what happens to it. */
  watched = true;
  /** The ship as its modules see it, silent, and its parts', by part: kept from one tick to the next, as they are asked for many times a second. */
  private kept: { ship: Env; parts: Env[] } | null = null;
  /** The ship as it is now, for its modules: the same one each time, so what an earlier call gave is as things are now too. */
  shipEnv(): Env {
    this.kept ??= { ship: this.newShip(), parts: [] };
    renewEnv(this.kept.ship);
    return this.kept.ship;
  }
  /** One of its own, for what may come in the middle of a tick. */
  private newShip(play: (sound: string) => void = silent): Env {
    const f = this.ship;
    const vs = () => sub(f.v, surfaceVelocity(f.body, f.r));
    return makeEnv(
      true,
      play,
      {
        landed: () => f.mode === "landed",
        water: () => f.afloat(),
        situation: () =>
          f.mode !== "landed" ? "flying" : f.afloat() ? "afloat" : "landed",
        body: () => ({ id: f.body.id, name: f.body.name }),
        radius: () => f.body.radius,
        place: () =>
          norm(f.mode === "landed" ? f.pf : atBody(f.body, f.t, f.r)),
        time: () => f.t,
        altitude: () => f.altitude,
        height: () =>
          Math.max(
            0,
            len(f.r) - groundAt(f.body, norm(atBody(f.body, f.t, f.r))).R,
          ),
        speed: () => len(vs()),
        climb: () => dot(vs(), norm(f.r)),
        orbitSpeed: () => len(f.v),
        airDensity: () => f.breathing.air(),
        mach: () => f.airflow.mach,
        pressure: () => f.breathing.pressure,
        g: () => f.body.mu / len(f.r) ** 2,
        mass: () => f.mass,
        throttle: () => f.engines.throttle,
        stage: () => f.stageIdx,
        sas: () => f.input.sas,
        rcs: () => f.rcsOn,
        gear: () => f.gear,
        crew: () => f.crew.aboard.length,
        scientist: () => f.crew.scientist,
        scientists: () => scientistsOf(f.crew.aboard, (i) => f.works(i)),
        fitted: () =>
          f.def.parts.filter((_, i) => f.works(i)).map((p) => p.def),
        radiation: () => inTheOpen(ratesAt(f.body.id, f.r, f.t)),
        battery: () => {
          const cap = f.power.powerCap();
          return f.power.unpowered || cap <= 0
            ? null
            : Math.max(0, Math.min(1, f.power.charge / cap));
        },
        stores: () => ({ ...f.stores }),
        fuelShare: () => {
          const tanks = f.pumps.fillable();
          return (
            (tanks.find((x) => f.prop[x.pool] < x.cap - 1e-3) ?? tanks[0])
              ?.fuel ?? null
          );
        },
        sights: () =>
          sightFrom(
            { body: f.body, r: f.r, v: f.v, t: f.t, target: f.targetAt() },
            f.q,
          ),
      },
      (most, boxes) => takeSamples(f.modules.holders(), most, boxes),
    );
  }
  /** Parts that are there and work, with what their modules keep. */
  holders = () => [...this.ship.mods].filter(([i]) => this.ship.works(i));
  /** Somebody on foot brings a sample. */
  stow(m: Sample) {
    return stow(
      this.holders(),
      (i) => partDef(this.ship.def.parts[i].def).modules ?? {},
      m,
    );
  }
  /** play: where this part's sounds go (default: the ship's). */
  partEnv(ship: Env, i: number, play?: (sound: string) => void): Env {
    if (ship !== this.kept?.ship) return this.newPart(ship, i, play);
    const env = (this.kept.parts[i] ??= this.newPart(ship, i, play));
    env.play = play ?? silent;
    env.flat = this.ship.power.dead;
    return env;
  }
  private newPart(ship: Env, i: number, play?: (sound: string) => void): Env {
    const f = this.ship;
    const p = this.ship.def.parts[i];
    const at = p.pos;
    const to = (name: string) => {
      const s = ship.to(name);
      return s && { ...s, dir: unorient(p, s.dir) };
    };
    const env = forPart(
      ship,
      {
        version: () => versionOf(p.def),
        stage: () => {
          const k = f.def.segments[cutSeg(f.def, i)].detach;
          return k >= 0 ? k + 1 : null;
        },
        temperature: () =>
          at[1] > (f.bottomAt(f.stageIdx) + f.def.top[f.stageIdx]) / 2
            ? f.tTop
            : f.tBot,
        sunlit: () => f.power.sunNow() > 0,
        running: () => f.engines.runs(i),
        open: () => (f.mods.get(i)?.deploy?.at ?? 1) >= 1,
        to,
      },
      () =>
        f.mode === "landed"
          ? Math.max(
              0,
              dot(
                qRotate(f.q, [at[0], at[1] - f.bottomAt(f.stageIdx), at[2]]),
                norm(f.r),
              ),
            )
          : 0,
      play,
    );
    const warn = (message: string) => {
      f.realTime();
      f.say(message);
    };
    return Object.assign(env, {
      flat: f.power.dead,
      warn,
      fail: (store: string, message: string) => {
        f.stores = { ...f.stores, [store]: 0 };
        warn(`${message}. ${f.wear.damage([i])} broken`);
      },
    });
  }
  /** The flight starts as a ship that has just docked or come apart. */
  joined(how: "dock" | "undock", who?: DockWith) {
    this.ship.emit({ type: how, ...who });
  }
  toModules(e: SimEvent) {
    if (!this.watched || !this.ship.mods.size || !isModuleEvent(e.type)) return;
    let ship: Env | null = null;
    for (const [i, s] of this.ship.mods) {
      if (!this.ship.fitted(i)) continue;
      moduleEvent(
        partDef(this.ship.def.parts[i].def),
        s,
        e as ModuleEvents[keyof ModuleEvents],
        () => {
          this.ship.power.switched++;
          return this.partEnv((ship ??= this.newShip()), i, (sound) =>
            this.ship.emit({ type: "partSound", part: i, sound }),
          );
        },
      );
    }
  }
  /** What the ship goes through that isn't a moment of its own: into and out of the air, the sun and a flat battery. */
  was: { air: boolean; sun: boolean; dead: boolean } | null = null;
  watch() {
    if (!this.watched || this.ship.mode === "destroyed") return;
    const air = this.ship.breathing.air() > 0;
    const sun = this.ship.power.sunNow() > 0;
    const { dead } = this.ship.power;
    const was = this.was;
    if (was?.air === air && was.sun === sun && was.dead === dead) return;
    this.was = { air, sun, dead };
    if (!was) return;
    if (air !== was.air) this.ship.emit({ type: air ? "airIn" : "airOut" });
    if (sun !== was.sun) this.ship.emit({ type: sun ? "sunrise" : "sunset" });
    if (dead !== was.dead)
      this.ship.emit({ type: dead ? "batteryEmpty" : "batteryBack" });
  }
  /** Parts with a module that pushes, for this craft. */
  private pushers: { def: Ship["def"]; parts: number[] } | null = null;
  /** Parts already said to have pushed wrongly. */
  private wrong = new Set<number>();
  private pushed: { t: number; is: { F: Vec3; tau: Vec3 } | null } | null =
    null;
  /**
   * What the modules push with now, in the ship's axes: force N, and its torque about the ship's origin N·m. null: nothing
   * pushes. Only for the ship being flown; worked out once a moment, however often it is asked.
   */
  pushes(): { F: Vec3; tau: Vec3; carry?: Vec3 } | null {
    const f = this.ship;
    if (!this.watched || !f.mods.size) return null;
    if (this.pushed?.t === f.t) return this.pushed.is;
    if (this.pushers?.def !== f.def)
      this.pushers = {
        def: f.def,
        parts: [...f.mods.keys()].filter((i) =>
          hasPush(partDef(f.def.parts[i].def)),
        ),
      };
    let is: { F: Vec3; tau: Vec3; carry?: Vec3 } | null = null;
    let ship: Env | null = null;
    let air: Vec3 | null = null;
    for (const i of this.pushers.parts) {
      if (f.wear.idleBroken(i) || !f.fitted(i)) continue;
      const p = f.def.parts[i];
      const d = partDef(p.def);
      const all = modulePushes(
        d,
        f.mods.get(i)!,
        () =>
          this.partEnv((ship ??= this.shipEnv()), i, (sound) =>
            f.emit({ type: "partSound", part: i, sound }),
          ),
        (plugin) => {
          if (this.wrong.has(i)) return;
          this.wrong.add(i);
          f.say(
            `${plugin ? `${plugin}'s ` : ""}${d.name} pushed wrongly and was stopped`,
          );
        },
      );
      for (const u of all) {
        const at = add(
          p.pos,
          orient(p, [
            u.at?.[0] ?? 0,
            d.h / 2 + (u.at?.[1] ?? 0),
            u.at?.[2] ?? 0,
          ]),
        );
        let F: Vec3 = u.force ? orient(p, u.force) : [0, 0, 0];
        const cdA = u.drag ? u.drag.area * u.drag.cd : 0;
        if (cdA > 0) {
          const rho = f.breathing.air();
          if (rho > 0) {
            air ??= qRotate(
              conj(f.q),
              sub(f.airflow.overAir(), f.airflow.gust?.v ?? [0, 0, 0]),
            );
            F = add(F, scale(air, -0.5 * rho * len(air) * cdA));
          }
        }
        is ??= { F: [0, 0, 0], tau: [0, 0, 0] };
        is.F = add(is.F, F);
        is.tau = add(is.tau, cross(at, F));
        if (u.torque) is.tau = add(is.tau, orient(p, u.torque));
        if (u.carry) is.carry = add(is.carry ?? [0, 0, 0], orient(p, u.carry));
      }
    }
    this.pushed = { t: f.t, is };
    return is;
  }
  /** The modules' torque about the centre of mass com, ship axes, N·m. */
  pushTorque(com: Vec3): Vec3 | null {
    const p = this.pushes();
    return p && sub(p.tau, cross(com, p.F));
  }
  /** Landed: the modules push it up harder than it weighs. */
  lifts() {
    const p = this.pushes();
    return (
      !!p &&
      dot(qRotate(this.ship.q, p.F), norm(this.ship.r)) > this.ship.weight
    );
  }
  plainMods() {
    return this.ship.mods.size
      ? Object.fromEntries(
          [...this.ship.mods].map(([i, s]) => [i, plainModules(s)]),
        )
      : undefined;
  }
}
