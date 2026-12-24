/**
 * Mission Control for whoever flies on wings: the way off the ground, the glide, and the landing. When each line is due;
 * how it behaves is in lines.ts, its words in scripts/voice-manifest.json. The heights are landing.ts's.
 */
import { level } from "../sim/bodies";
import type { SimEvent } from "../sim/protocol";
import type { VoiceFrame } from "./voice";

/** Lines somebody says in other words just now: they are left out. */
export const hushed = new Set<string>();

export class Pilot {
  private idle = 0;
  private slow = 0;
  private high = 0;

  reset() {
    this.idle = this.slow = this.high = 0;
  }
  private ship = "";
  private wings = false;
  /** What to say of what happens to a plane; null: as of a rocket. The rest (countdown, staging, parachutes) is not for it, and no line has that name. */
  event(e: SimEvent) {
    if (!this.wings || e.type === "touchdown" || e.type === "destroyed")
      return null;
    if (e.type !== "winch") return "nothing";
    return e.on ? "winch_on" : "winch_off";
  }
  /** Whether this is another plane than the last time. */
  another(f: VoiceFrame) {
    const was = this.ship;
    this.ship = f.ship;
    this.wings = !!f.wings;
    return this.wings && was !== f.ship;
  }
  /** The lines due now; each is said once a flight. */
  update(f: VoiceFrame): string[] {
    const glider = f.wings === "glider";
    if (f.landed) {
      this.slow = 0;
      if (f.new) {
        this.idle = f.loading ? 0 : this.idle + f.dt;
        const hello = glider ? "welcome_glider" : "welcome_plane";
        return this.idle > 3 && !hushed.has(hello) ? [hello] : [];
      }
      return this.high > 15 && f.drift > 8 ? ["wheels_down"] : [];
    }
    this.high = Math.max(this.high, f.height);
    if (level === "hard") return [];
    const out: string[] = [];
    this.slow = f.stall > 0.9 && f.height > 15 ? this.slow + f.dt : 0;
    if (this.slow > 0.5) out.push("wing_slow");
    const down = f.vDown > 0.5 && this.high > 60;
    if (down && f.height < 60) out.push("wing_line_up");
    if (down && f.height < 8) out.push("wing_flare");
    return out;
  }
}
