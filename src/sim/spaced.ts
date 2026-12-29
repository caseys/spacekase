/** A message that is not repeated within so many game seconds and so many ticks: warp makes the first short, the second never is. */
export class Spaced {
  private at = -Infinity;
  private ticks = Infinity;
  /** Call every tick. True when `now` (wanted) should be said. */
  due(now: boolean, t: number, secs: number, ticks: number) {
    this.ticks++;
    if (!now || Math.abs(t - this.at) <= secs || this.ticks <= ticks)
      return false;
    this.at = t;
    this.ticks = 0;
    return true;
  }
}
