/** On the launch pad: the countdown, the clamps, lifting off, and heating the pad. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { PadHeat, meanOf, burnedNote, HEAT_WARN } from "./padMistakes";
import { whatBurns } from "./tearing";
import { dot, norm } from "./vec";
import type { Flight } from "./flight";

export const ROLLS = 0.015; // of its weight: a push that starts it rolling on free wheels

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "alarm"
  | "clearAlarm"
  | "pad"
  | "engines"
  | "t"
  | "def"
  | "fins"
  | "fitted"
  | "say"
  | "emit"
  | "wear"
  | "mode"
  | "command"
  | "thrusting"
  | "modules"
  | "input"
  | "pilot"
  | "fireStage"
  | "wheels"
  | "thrustNow"
  | "weight"
  | "nose"
  | "r"
  | "mass"
  | "body"
>;

/** The start from the pad: the countdown, the clamps, and the heat on the pad under the engines. One piece of a `Flight` (`flight.launch`). */
export class LaunchPad {
  constructor(private readonly ship: Ship) {}
  private padHot = new PadHeat();
  /**
   * Engines left running on the pad (underpowered, or never throttled down) heat it and themselves: a warning, then what
   * stands out near the engines burns off (whatBurns, the same limits as in flight), then the ship is lost.
   */
  padHeating(dt: number) {
    if (!this.ship.pad) return;
    const burn = meanOf(
      this.ship.engines.engs
        .filter((e) => this.ship.engines.burning(e))
        .map((e) => this.ship.engines.throttleOf(e)),
    );
    const r = this.padHot.step(this.ship.pad, burn, dt, this.ship.t, (heat) =>
      whatBurns(this.ship.def, this.ship.fins, "bottom", heat, 1, (i) =>
        this.ship.fitted(i),
      ),
    );
    if (r.say) this.ship.say(r.say);
    if ((this.ship.pad.heat ?? 0) < HEAT_WARN) this.ship.clearAlarm("heat:pad");
    else this.ship.alarm("heat", "heat:pad", "Engines hot");
    if (r.part >= 0) {
      this.ship.emit({ type: "tornOff", parts: [r.part] });
      this.ship.say(burnedNote(this.ship.wear.breakOff([r.part])));
    } else if (r.lost) {
      this.ship.mode = "destroyed";
      this.ship.say(r.lost);
      this.ship.emit({ type: "destroyed", reason: "pad" });
    }
  }

  /** Launch infrastructure controls (stage 0 of the palette, or the tower's menu). */
  padAct(act: "sequence" | "arms" | "release") {
    const p = this.ship.pad;
    if (!p || this.ship.mode !== "landed") return;
    if (act === "sequence") {
      if (!p.held) return this.ship.say("Clamps already open");
      if (p.seq >= 0) return this.ship.say("Countdown in progress");
      if (!this.ship.command.piloted)
        return this.ship.say(
          "Nobody aboard to fly it: it needs crew or a probe core",
        );
      p.seq = 0;
      this.ship.emit({ type: "countdown" });
      this.ship.say("Launch sequence started: T−6 s");
    } else if (act === "arms") {
      p.armsAway = !p.armsAway;
      if (p.armsAway) this.ship.emit({ type: "umbilical" });
      this.ship.say(
        p.armsAway ? "Tower arms swinging away" : "Tower arms connecting",
      );
    } else if (p.held) this.releaseClamps();
  }

  holdT = 0;
  private releaseClamps() {
    const p = this.ship.pad!;
    p.held = false;
    this.ship.emit({ type: "clampRelease" });
    if (!p.armsAway) {
      p.armsAway = true;
      this.ship.emit({ type: "umbilical" });
      this.ship.say("Umbilicals torn free");
    }
  }

  /**
   * T−6 umbilical arms swing away (if connected), T−4 venting stops, T−3 water deluge, T−0 ignition (engines lit
   * and run up while clamped; throttle goes to full, as at a real launch), then the clamps let
   * go once thrust beats weight and has had ~1.5 s to build.
   */
  padSequence(dt: number) {
    const p = this.ship.pad!;
    if (p.seq < 0) {
      // Engines lit without the sequence, or a module's push: let go once it has beaten weight for 1.5 s.
      this.holdT =
        p.held &&
        ((this.ship.thrusting && this.liftoffAccel() > 0) ||
          this.ship.modules.lifts())
          ? this.holdT + dt
          : 0;
      if (this.holdT > 1.5) this.releaseClamps();
      return;
    }
    const was = p.seq;
    p.seq += dt;
    const at = (s: number) => was < s && p.seq >= s;
    if (at(0.8) && !p.armsAway) {
      p.armsAway = true;
      this.ship.emit({ type: "umbilical" });
      this.ship.say("T−5: umbilicals retracting");
    }
    if (at(2.2)) {
      p.vent = false;
      this.ship.emit({ type: "ventStop" });
    }
    if (at(3.0)) {
      p.deluge = true;
      this.ship.emit({ type: "deluge" });
      this.ship.say("T−3: water deluge on");
    }
    if (at(6.0)) {
      this.ship.input.throttle = this.ship.pilot.throttle = 1; // a part-open throttle could leave it clamped below liftoff thrust
      if (!this.ship.engines.engineLit) this.ship.fireStage(); // the next one up, even if something (a parachute) was staged early
    }
    if (
      p.held &&
      p.seq >= 7.5 &&
      this.ship.thrusting &&
      this.liftoffAccel() > 0
    ) {
      p.held = false;
      this.ship.emit({ type: "clampRelease" });
    } else if (
      p.held &&
      p.seq >= 9 &&
      Math.floor(was / 3) !== Math.floor(p.seq / 3)
    ) {
      if (!this.ship.engines.engineLit)
        this.ship.say("Held down: no engine lit, {stage} fires the next stage");
      else if (!this.ship.thrusting)
        this.ship.say("Held down: throttle up to release");
      else if (this.liftoffAccel() <= 0)
        this.ship.say("Held down: not enough thrust to lift off, throttle up");
    }
  }

  /** Its engines lift it; or it lies over, and they push hard enough to drag it along or stand it up. */
  pushesOff() {
    if (!this.ship.thrusting) return false;
    if (this.ship.wheels.rolling)
      return this.ship.thrustNow() > ROLLS * this.ship.weight;
    return (
      this.liftoffAccel() > 0 ||
      (dot(this.ship.nose, norm(this.ship.r)) < 0.9 &&
        this.ship.thrustNow() >
          (0.3 * this.ship.mass * this.ship.body.mu) /
            dot(this.ship.r, this.ship.r))
    );
  }
  liftoffAccel() {
    const up = norm(this.ship.r);
    const g = this.ship.body.mu / dot(this.ship.r, this.ship.r);
    return (
      (this.ship.thrustNow() / this.ship.mass) * dot(this.ship.nose, up) - g
    );
  }
}
