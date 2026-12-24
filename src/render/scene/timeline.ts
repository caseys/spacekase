/**
 * A cut scene: steps on a timeline, each of which moves one thing. It only draws: the simulation goes on and never
 * hears of it, so when it lets go, however early, everything is where it would have been without it.
 */
export interface Step {
  /** When it begins, and how long it takes, s. */
  at: number;
  for: number;
  /** k: 0 to 1, eased; t: s into it. From its beginning to the scene's end it is called each frame, at 1 once it is through. */
  run: (k: number, t: number) => void;
}
/** Slow at both ends. */
export const smooth = (k: number) => k * k * (3 - 2 * k);

export class Timeline {
  t = 0;
  private readonly end: number;
  constructor(private readonly steps: readonly Step[]) {
    this.end = Math.max(...steps.map((s) => s.at + s.for));
  }
  get over() {
    return this.t >= this.end;
  }
  /** A frame on, dt real seconds. */
  frame(dt: number) {
    this.t += dt;
    for (const s of this.steps) {
      const t = Math.min(s.for, this.t - s.at);
      if (t >= 0) s.run(smooth(t / s.for), t);
    }
  }
}
