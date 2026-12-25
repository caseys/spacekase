/** Who is in command: crew and computers, and what the crew has to do with the ship. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { type KitShip } from "./kitCrew";
import { wayOut } from "./wayOut";
import { groundAt } from "./groundAt";
import { listAt, putAt } from "./lockerAt";
import { type Fix } from "./eva";
import {
  len,
  sub,
  add,
  scale,
  dot,
  norm,
  qRotate,
  conj,
  type Vec3,
} from "./vec";
import { partDef, isProbe } from "../vessel/catalog";
import { orient } from "../vessel/craft";
import { isComputer, isGear } from "../vessel/breaking";
import type { Flight } from "./flight";

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "leaks"
  | "engines"
  | "clearAlarm"
  | "power"
  | "crew"
  | "def"
  | "works"
  | "fitted"
  | "broken"
  | "sea"
  | "t"
  | "body"
  | "r"
  | "v"
  | "q"
  | "w"
  | "bottomAt"
  | "stageIdx"
  | "mode"
  | "gear"
  | "grounded"
  | "felt"
  | "thrustNow"
  | "pad"
  | "inWind"
  | "mods"
  | "crowd"
  | "say"
  | "emit"
  | "modules"
  | "pumps"
  | "mpStage"
  | "wheels"
  | "wear"
  | "chutes"
  | "strength"
  | "rcsProp"
  | "haze"
  | "suitHeat"
  | "unwell"
>;

/** Who or what is in charge: the crew aboard, a computer, and how much control that gives. One piece of a `Flight` (`flight.command`). */
export class Command {
  constructor(private readonly ship: Ship) {}

  crewShip(): KitShip {
    const f = this.ship;
    return {
      def: f.def,
      ride: (o) => f.sea.ride(o),
      get t() {
        return f.t;
      },
      get body() {
        return f.body;
      },
      get r() {
        return f.r;
      },
      get v() {
        return f.v;
      },
      get q() {
        return f.q;
      },
      get w() {
        return f.w;
      },
      get base() {
        return f.bottomAt(f.stageIdx);
      },
      get stageIdx() {
        return f.stageIdx;
      },
      get whole() {
        return f.mode !== "destroyed";
      },
      get loose() {
        return f.mode === "flight";
      },
      get felt() {
        return f.felt;
      },
      get gear() {
        return f.gear;
      },
      get way() {
        return wayOut(f, f.grounded, f.thrustNow() > 0);
      },
      get arms() {
        return !!f.pad && !f.pad.armsAway;
      },
      fitted: (i) => f.fitted(i),
      inWind: (i) => f.inWind(i),
      deployed: (i) => f.mods.get(i)?.deploy?.at ?? 0,
      ground: groundAt,
      get pieces() {
        return f.crowd.loose.count > 0;
      },
      get stirred() {
        return f.crowd.busy;
      },
      other: (p, R, b, t, ships = true) =>
        (ships ? f.crowd.size : f.crowd.loose.count)
          ? f.crowd.solidAt(p, R, b, t, ships)
          : null,
      say: (m) => f.say(m),
      emit: (e) => f.emit(e),
      came: (o) => f.haze.came(o),
      unwell: (o) => f.unwell.stage(o),
      hands: (o) => f.unwell.hands(o),
      flash: (at, fuel, who) => f.suitHeat.flash(at, fuel, who),
      stow: (m) => f.modules.stow(m),
      locker: (i) => listAt(f.def, f.pumps.packed, i),
      setLocker: (i, l) => {
        putAt(f.def, f.pumps.packed, i, l);
        f.mpStage = -1; // it weighs what it now does
      },
      fixable: (at, reach, onFoot) => {
        const out: Fix[] = [];
        // At the foot of a landed ship, what is above is mended from the ground: only how far off to the side counts.
        const up =
          onFoot && f.mode === "landed" ? qRotate(conj(f.q), norm(f.r)) : null;
        const off = (to: Vec3) => {
          const d = sub(to, at);
          const high = up ? dot(d, up) : 0;
          return len(high > 0 ? sub(d, scale(up!, high)) : d);
        };
        const far = (i: number) => {
          const p = f.def.parts[i];
          const d = partDef(p.def);
          return (
            off(add(p.pos, orient(p, [0, d.h / 2, 0]))) -
            Math.max(d.rTop, d.rBot, d.h / 2)
          );
        };
        const hubs = f.wheels.driving.wheels?.list ?? [];
        const flat = [...f.wheels.driving.flat].find((i) => {
          const hub = hubs.find((x) => x.part === i)?.hub;
          return (
            f.wheels.holds(i) && (hub ? len(sub(at, hub)) : far(i)) < reach
          );
        });
        if (flat !== undefined)
          out.push({
            kind: "tire",
            part: flat,
            name: hubs.some((x) => x.part === flat) ? "Wheel" : "Leg",
          });
        for (const i of [...f.broken]
          .filter((i) => f.fitted(i) && far(i) < reach)
          .sort((a, b) => far(a) - far(b))) {
          out.push(f.wear.fault(i)!);
        }
        const c = f.def.chutes.find(
          (c, i) =>
            !isNaN(f.chutes.chuteT[i]) &&
            f.fitted(c.part) &&
            off(f.def.parts[c.part].pos) < reach,
        );
        if (c) out.push({ kind: "chute", part: c.part, name: "Parachute" });
        if (
          (f.strength < 1 || f.leaks.any) &&
          f.def.parts.some(
            (p, i) =>
              f.fitted(i) &&
              Math.hypot(at[0] - p.pos[0], at[2] - p.pos[2]) < reach &&
              at[1] > p.pos[1] - 1 &&
              at[1] < p.pos[1] + partDef(p.def).h + 1,
          )
        ) {
          out.push({ kind: "hull", part: -1, name: "Hull", job: "engineer" });
        }
        const [e] = f.engines.engs
          .filter(
            (e) =>
              f.fitted(e.part) && far(e.part) < reach && f.engines.primable(e),
          )
          .sort((a, b) => far(a.part) - far(b.part));
        if (e)
          out.push({
            kind: "engine",
            part: e.part,
            name: partDef(f.def.parts[e.part].def).short,
            job: "engineer",
            out: f.engines.spent(e),
          });
        return out;
      },
      fault: (i) => f.wear.fault(i),
      mono: (kg) => {
        const m = Math.min(kg, f.rcsProp);
        f.rcsProp -= m;
        return m;
      },
      fix: (x, hand) => {
        if (x.kind === "hull") {
          const leak = f.leaks.mend();
          if (f.strength >= 1 && leak) return true;
          f.strength = 1 + 0.05 * hand;
          f.clearAlarm("damage:hull");
          f.say(
            hand
              ? `Hull patched: stronger than new, at ${Math.round(f.strength * 100)}%`
              : "Hull patched: the airframe is sound again",
          );
        } else if (x.kind === "part") {
          const gear = isGear(partDef(f.def.parts[x.part].def));
          if (gear) f.wheels.mend(x.part);
          f.broken.delete(x.part);
          f.clearAlarm(`damage:broken:${x.part}`);
          f.say(`${x.name} ${gear ? "straightened" : "mended"}`);
        } else if (x.kind === "engine") {
          f.engines.reprime(x.part);
          f.say(`${x.name} reprimed`);
        } else if (x.kind === "tire") {
          f.wheels.mend(x.part);
          f.say(`${x.name} mended`);
        } else {
          if (f.mode === "flight") {
            f.say("The ship has to be at rest to repack a parachute");
            return false;
          }
          f.chutes.chuteT[f.def.chutes.findIndex((c) => c.part === x.part)] =
            NaN;
          f.say("Parachute repacked");
        }
        return true;
      },
    };
  }
  /** The control it had last tick: when that changes, step() takes up the pilot's own input again. */
  wasControl = "";
  /** With a flat battery a probe core can't fly, and a crew flies without help: no SAS, wheels or RCS. Staging has batteries of its own. */
  get control() {
    return !this.manned ? "none" : this.ship.power.dead ? "basic" : "full";
  }
  get manned() {
    return this.piloted && (!this.ship.power.dead || this.ship.crew.manned);
  }
  /** Someone aboard, or a probe core: without either nobody is at the controls. */
  get piloted() {
    return (
      ((!this.ship.def.crew || this.ship.crew.auto) && this.computer) ||
      this.ship.crew.manned ||
      this.ship.def.parts.some(
        (p, i) => isProbe(partDef(p.def)) && this.ship.works(i),
      )
    );
  }
  /** Something to run SAS: a capsule's or a probe core's computer that works. A ship built without either manages on its own. */
  get computer() {
    let any = false;
    for (const [i, p] of this.ship.def.parts.entries()) {
      if (this.ship.fitted(i) && isComputer(partDef(p.def))) {
        if (!this.ship.broken.has(i)) return true;
        any = true;
      }
    }
    return !any;
  }
}
