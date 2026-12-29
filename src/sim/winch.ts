/** The winch that tows a glider up: hooked on, pulling, let go. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { Vec3, len, sub, dot, scale } from "./vec";
import { winchAhead, fromWinch } from "../terrain/winch";
import { carriers } from "./aero";
import { cablePull } from "./planeMode";
import type { Flight } from "./flight";

/** The heaviest the winch pulls up, kg; and how steeply its cable may go down before the hook opens, rad. */
const WINCH_MOST = 1600;

export const CABLE_MOST = 1.2;

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "winged"
  | "engines"
  | "pad"
  | "mass"
  | "wheels"
  | "upright"
  | "mode"
  | "contact"
  | "meeting"
  | "airflow"
  | "body"
  | "breathing"
  | "nose"
  | "leaveRest"
  | "t"
  | "say"
  | "input"
  | "emit"
  | "attitude"
  | "weight"
  | "wingArea"
  | "fins"
  | "fitted"
  | "r"
  | "altitude"
>;

/** The winch that pulls a glider up: its cable, hooked on and let go. One piece of a `Flight` (`flight.winch`). */
export class Winch {
  constructor(private readonly ship: Ship) {}

  /** On the cable: the drum, turning with the planet; how hard it pulls now, N, and since when. */
  cable: { at: Vec3; pull: number; t: number } | null = null;
  /** Its wings carry it and no engine of it breathes air: the winch is how it gets up. */
  get glider() {
    return this.ship.winged && !this.ship.engines.engs.some((e) => e.air);
  }
  /** The drum of a winch that could pull it up from where it stands, if it stands ready on its wheels. */
  winchNear(): Vec3 | null {
    if (
      this.cable ||
      this.ship.pad ||
      this.ship.mass > WINCH_MOST ||
      !this.ship.winged ||
      !this.ship.wheels.lies ||
      !this.ship.upright ||
      (this.ship.mode === "flight" &&
        !this.ship.contact.touching &&
        !this.ship.meeting.quiet) ||
      (this.ship.mode !== "flight" && this.ship.mode !== "landed")
    ) {
      return null;
    }
    if (len(this.ship.airflow.overAir()) > 2) return null;
    return winchAhead(
      this.ship.body.id,
      this.ship.breathing.fixedOf(),
      this.ship.breathing.fixedOf(this.ship.nose),
    );
  }
  hookOn(at: Vec3) {
    if (this.ship.mode === "landed") {
      this.ship.mode = "flight";
      this.ship.leaveRest();
    }
    this.ship.meeting.quiet = false;
    this.cable = { at, pull: 0, t: this.ship.t };
    this.ship.say(
      this.ship.input.sas === "off"
        ? "Up you go. SAS is off. Lift the nose with {pitchUp}. The cable lets go by itself at the top"
        : "Up you go: it climbs, and the cable lets go at the top, all by itself. {stage} drops it sooner",
    );
    this.ship.emit({ type: "winch", on: true });
  }
  letGo(say: string) {
    this.cable = null;
    this.ship.attitude.level = { bank: 0, climb: -0.05, height: null }; // over the top, into a glide
    if (say) this.ship.say(say);
    this.ship.emit({ type: "winch", on: false });
  }
  /** Slowest it flies straight ahead here, m/s. */
  get slowest() {
    return Math.sqrt(
      this.ship.weight /
        Math.max(
          1e-6,
          0.5 *
            this.ship.breathing.air() *
            this.ship.wingArea *
            2.4 *
            carriers(this.ship.fins, (i) => this.ship.fitted(i)).clean,
        ),
    );
  }
  /** How steeply the cable goes down to the drum, rad. */
  get cableDown() {
    const { up, flat } = fromWinch(
      this.cable!.at,
      this.ship.breathing.fixedOf(),
    );
    return Math.atan2(up, flat);
  }
  /**
   * The cable's pull, world axes, N. The one at the winch pulls up to about the glider's weight and eases off as it comes to
   * a good speed; the hook is near its center of mass, so it doesn't turn it. It lets go by itself when the drum is nearly below.
   */
  cableForce(): Vec3 {
    const c = this.cable!;
    const to = sub(this.ship.breathing.worldOf(c.at), this.ship.r);
    const far = len(to);
    const vw = this.ship.airflow.overAir();
    const high = this.ship.contact.clear > 20;
    const height = Math.round(
      this.ship.altitude - (len(c.at) - this.ship.body.radius),
    );
    if (
      this.cableDown > CABLE_MOST ||
      far < 60 ||
      (dot(to, vw) < 0 && this.ship.t - c.t > 4 && high)
    ) {
      this.letGo(
        `Off the cable at ${height} m. Turn with {turn}: stay near the runway`,
      );
      return [0, 0, 0];
    }
    if (
      !this.ship.winged ||
      this.ship.mode !== "flight" ||
      (this.ship.t - c.t > 25 && !high)
    ) {
      this.letGo("The cable has let go");
      return [0, 0, 0];
    }
    c.pull =
      this.ship.weight * cablePull(this.ship.t - c.t, len(vw), this.slowest);
    return scale(to, c.pull / far);
  }
}
