/** Wheels and legs: driving, braking, standing on them, and folding them away. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { Driving, type Pedals } from "./driving";
import { standsOn } from "./wheels";
import { groundHeight } from "../terrain/height";
import { len, sub } from "./vec";
import { folds, footOf, partDef } from "../vessel/catalog";
import { isGear } from "../vessel/breaking";
import { type Vec3, norm, qRotate, dot, cross, scale, add } from "./vec";
import { ROLLS } from "./launchPad";
import { orient } from "../vessel/craft";
import { runAction } from "../modules";
import { wheelsOf } from "./reactionWheels";
import { type Snapshot } from "./protocol";
import { faulted } from "./values";
import type { Flight } from "./flight";

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "grounded"
  | "pad"
  | "engines"
  | "afloat"
  | "upright"
  | "stageIdx"
  | "lost"
  | "def"
  | "fitted"
  | "gear"
  | "command"
  | "unmanned"
  | "input"
  | "r"
  | "q"
  | "power"
  | "thrustNow"
  | "weight"
  | "attached"
  | "say"
  | "gearParts"
  | "bottomAt"
  | "modules"
  | "nose"
  | "docked"
  | "mode"
  | "pf"
  | "breathing"
  | "setEpoch"
  | "body"
  | "wear"
  | "emit"
  | "mods"
  | "broken"
  | "meeting"
  | "massProps"
  | "rigid"
  | "contact"
  | "crowd"
  | "outline"
  | "stir"
  | "t"
>;

/** Wheels and legs: up and down, what the ship rests on, and driving. One piece of a `Flight` (`flight.wheels`). */
export class Undercarriage {
  constructor(private readonly ship: Ship) {}
  // On wheels (driving.ts).
  driving!: Driving;
  /** The controls are the wheels': on the ground, with motors that work, and no engine on that the throttle is for. */
  get rover() {
    if (
      !this.driving.wheels?.motor ||
      !this.ship.grounded ||
      this.ship.pad?.held ||
      !this.driving.works((i) => this.rolls(i))
    ) {
      return false;
    }
    return (
      !this.ship.engines.engs.some(
        (e) =>
          this.ship.engines.burning(e) && !this.ship.engines.engOff.has(e.part),
      ) && !this.ship.afloat()
    );
  }
  /** It lies on its wheels, belly down, and it isn't they that drive it: a plane on the ground. */
  get rolling() {
    return (
      this.lies &&
      this.ship.grounded &&
      !this.ship.pad?.held &&
      !this.rover &&
      this.ship.upright &&
      this.driving.wheels!.list.some((w) => this.rolls(w.part))
    );
  }
  /** It is built to stand on its wheels with its nose ahead. */
  get lies() {
    const W = this.driving.wheels;
    if (!W || W.list.length < 3 || Math.abs(W.up[1]) >= 0.5) return false;
    const key = `${this.ship.stageIdx}/${this.ship.lost.size}`;
    if (this.lowest.key === key) return this.lowest.wheels;
    const wheels = standsOn(W, this.ship.def.parts, (i) => this.ship.fitted(i)); // with a big tank under it, it stands on its tail
    this.lowest = { key, wheels };
    return wheels;
  }
  lowest = { key: "", wheels: false };
  /** How far a folding wheel is open, 0..1; 1 for one that doesn't fold. */
  readonly open = (i: number): number =>
    partDef(this.ship.def.parts[i].def).tire?.fold
      ? (this.ship.mods.get(i)?.deploy?.at ?? 1)
      : 1;
  /** Folding wheels on their way: what the ship rests on changes. */
  get moving() {
    return this.ship.def.parts.some((_, i) => {
      const at = this.open(i);
      return at > 0 && at < 1;
    });
  }
  /** Some of these folding wheels has its tire on the ground. */
  bears(parts: number[]) {
    const s = this.ship;
    const B = s.body;
    return (
      s.grounded &&
      parts.some((i) => {
        const p = s.def.parts[i];
        const t = partDef(p.def).tire;
        if (!t?.fold || !s.fitted(i) || this.open(i) < 1) return false;
        const rim = add(add(p.pos, orient(p, t.hub)), [0, -t.radius, 0]);
        const at = add(
          s.r,
          qRotate(s.q, sub(rim, [0, s.bottomAt(s.stageIdx), 0])),
        );
        const pf = s.breathing.fixedOf(at);
        return (
          len(pf) - B.radius - groundHeight(B.id, norm(pf), B.radius) < 0.35
        );
      })
    );
  }
  /** This part is there, and no leg or wheel that has folded under the ship: it can bear on the ground. */
  holds(i: number) {
    const s = this.ship;
    return (
      s.fitted(i) && !(s.broken.has(i) && isGear(partDef(s.def.parts[i].def)))
    );
  }
  /** This wheel is there, whole enough to roll, and down. */
  rolls(i: number) {
    return (
      this.holds(i) &&
      this.open(i) === 1 &&
      (this.ship.gear || !folds(partDef(this.ship.def.parts[i].def)))
    );
  }
  pedals(): Pedals {
    const on = this.rover;
    const rolls = !on && this.rolling;
    const manned = this.ship.command.manned && !this.ship.unmanned;
    const { yaw, sas, targetQ, throttle, brake } = this.ship.input;
    let steer = -yaw; // D: to the right
    if (on && !yaw && sas === "target" && targetQ) {
      // dragged to a heading: steered there
      const { fwd } = this.driving.wheels!;
      const up = norm(this.ship.r);
      const a = qRotate(this.ship.q, fwd);
      const b = qRotate(targetQ, fwd);
      steer = Math.max(
        -1,
        Math.min(
          1,
          -2 *
            Math.atan2(
              dot(cross(a, b), up),
              dot(a, b) - dot(a, up) * dot(b, up),
            ),
        ),
      );
    }
    return {
      gas: on ? throttle : 0,
      brake: (on || rolls) && !!brake,
      steer: on || rolls ? steer : 0,
      manned,
      power: !this.ship.power.dead,
      ...(rolls
        ? { pushed: this.ship.thrustNow() > ROLLS * this.ship.weight }
        : {}),
    };
  }
  /** Landing legs on the vessel. */
  get hasLegs() {
    return this.ship.def.parts.some(
      (p, i) => partDef(p.def).kind === "leg" && this.ship.fitted(i),
    );
  }
  /** And none torn off or folded under it. */
  get legsOk() {
    return (
      this.hasLegs &&
      ![...this.ship.lost, ...this.ship.broken].some(
        (p) =>
          partDef(this.ship.def.parts[p].def).kind === "leg" &&
          this.ship.attached(this.ship.def.parts[p].seg),
      )
    );
  }
  toggleGear() {
    this.setGear(!this.ship.gear);
  }
  /** How far each leg and wheel is pressed in, m: those with a spent damper all the way, on the ground or off it. */
  press(): Record<number, number> {
    const s = this.ship;
    const out = s.grounded ? { ...s.meeting.legsIn } : {};
    for (const i of this.driving.flat) {
      const d = partDef(s.def.parts[i].def);
      if (d.kind === "leg" && this.holds(i)) out[i] = footOf(d).travel;
    }
    return out;
  }
  /** One that folded is straightened, or a flat one mended: the ship is stood on it again, and finds its feet. */
  mend(i: number) {
    const s = this.ship;
    this.driving.flat.delete(i);
    s.broken.delete(i);
    if (s.mode !== "landed" || s.afloat() || s.pad?.held) return;
    const mp = s.massProps();
    const b = s.rigid(mp);
    s.contact.shape(s.outline(), mp.com);
    s.contact.look(s.body, s.t, b, mp.com);
    const deep = -s.contact.clear;
    s.stir();
    if (deep > 0) s.r = add(s.r, scale(norm(s.r), deep + 0.02));
    s.wear.eased = s.t;
    s.meeting.shaped = "";
  }
  /** Legs out or up, all of them: what the vessel stands on changes with them. */
  setGear(on: boolean) {
    if (!this.ship.def.legs[this.ship.stageIdx])
      return this.ship.say("No landing legs");
    // (`grounded` lasts on for two seconds after it has lifted off)
    const { grounded, mode, contact, crowd } = this.ship;
    const stands =
      grounded && (mode === "landed" || contact.touching || crowd.bears);
    if (
      stands &&
      this.ship.gear &&
      this.ship.def.bottom[this.ship.stageIdx] <
        this.ship.def.bottomStowed[this.ship.stageIdx] - 1e-3
    ) {
      return this.ship.say("Cannot fold up what the ship is standing on");
    }
    if (
      stands &&
      this.ship.gear &&
      this.lies &&
      this.ship.upright &&
      this.ship.gearParts.some((i) => {
        const t = partDef(this.ship.def.parts[i].def).tire?.up;
        return (
          t &&
          this.ship.fitted(i) &&
          Math.abs(orient(this.ship.def.parts[i], t)[1]) < 0.7
        );
      })
    ) {
      return this.ship.say("Cannot fold up what the ship is standing on");
    }
    if (on === this.ship.gear) return;
    const before = this.ship.bottomAt(this.ship.stageIdx);
    runAction(
      this.ship.modules.acting(this.ship.gearParts),
      "deploy",
      "toggle",
      on,
    );
    // r is the bottom of the stack: keep the vessel itself where it is.
    const moved = scale(
      this.ship.nose,
      this.ship.bottomAt(this.ship.stageIdx) - before,
    );
    this.ship.r = add(this.ship.r, moved);
    if (this.ship.docked.dock)
      this.ship.docked.dock = {
        ...this.ship.docked.dock,
        off: add(this.ship.docked.dock.off, moved),
      };
    if (this.ship.mode === "landed") {
      this.ship.pf = this.ship.breathing.fixedOf();
    }
    if (this.ship.mode === "rails") this.ship.setEpoch();
    const what = this.hasLegs ? "Landing legs" : "Wheels";
    this.ship.say(this.ship.gear ? `${what} deployed` : `${what} stowed`);
    this.ship.emit({ type: "gear", deployed: this.ship.gear });
  }
  /** What the reaction wheels can turn the ship with about pitch, roll and yaw, N·m (before the crew's hand), and what they draw, W. */
  wheelsNow() {
    return this.ship.power.powerLevel >= 2
      ? { wheel: [0, 0, 0] as Vec3, watts: 0 }
      : wheelsOf(
          this.ship.def.parts,
          (i) =>
            this.ship.fitted(i) && !faulted(this.ship.def.parts, i, "gyro"),
          this.ship.mods,
        );
  }

  wheelSnap(): Pick<Snapshot, "drive" | "wheels"> {
    const d = this.driving;
    if (!d.wheels) return {};
    const still = this.ship.mode === "landed";
    const wheels: Snapshot["wheels"] = {};
    for (const w of d.wheels.list) {
      if (this.ship.fitted(w.part)) {
        const down = this.open(w.part) === 1;
        wheels[w.part] = {
          turn: down ? d.turnOf(w) : 0,
          spin:
            !down || still || !this.ship.grounded ? 0 : d.speed / w.tire.radius,
          flat: d.flat.has(w.part),
        };
      }
    }
    return {
      wheels,
      ...(this.rover
        ? {
            drive: {
              speed: still ? 0 : d.speed,
              tip: d.tip,
              reverse: d.reverse,
              parked: still || d.parked,
            },
          }
        : {}),
    };
  }
}
