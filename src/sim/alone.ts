/** A ship whose player has dropped out: what becomes of the controls. It keeps its momentum. */
import type { Flight } from "./flight";
import type { ControlInput } from "./protocol";
import { dot, len, norm } from "./vec";

/** s an open throttle takes to fade from full to idle. */
const FADE = 5;
/** The sine of the steepest way it goes that is still a plane's: steeper, it is a rocket with fins. */
export const STEEP = 0.7;

/** Each step while nobody is at the controls, after the controls are worked out. first: it has just begun. */
export function leftAlone(f: Flight, dt: number, first: boolean) {
  const set = (i: Partial<ControlInput>) => {
    Object.assign(f.pilot, i);
    Object.assign(f.input, i);
  };
  set({ pitch: 0, yaw: 0, roll: 0, tx: 0, ty: 0, tz: 0, brake: false });
  if (f.docked.dock) return;
  if (f.winch.cable) f.winch.letGo("");
  // On the ground it eases to a stop (driving.ts has the brake). The pad's countdown goes on as it was.
  if (f.wheels.rover || f.mode === "landed" || f.contact.touching) {
    if (!f.pad || f.pad.seq < 0) set({ throttle: 0, hold: null });
    return;
  }
  const v = f.airflow.overAir();
  if (
    f.winged &&
    f.attitude.flies() &&
    len(v) > 1 &&
    Math.abs(dot(norm(v), norm(f.r))) < STEEP
  ) {
    // A plane: wings level, its heading and height held, the throttle as it was.
    if (f.command.control !== "full") return;
    set({ sas: "plane" });
    if (first || !f.attitude.level)
      f.attitude.level = { bank: 0, climb: 0, height: null };
    return;
  }
  // A burn with its end ordered goes on to it; a height held is held. Else an open throttle fades.
  if (!f.engines.planned && f.input.hold === null && f.input.throttle > 0)
    set({ throttle: Math.max(0, f.input.throttle - dt / FADE) });
}
