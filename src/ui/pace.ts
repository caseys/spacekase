/** The player's frame limit: so many a second, every frame the screen has, or what we would choose. */
export type Limit = number | "auto" | "max";

/** When the screen's present frame began, ms: even steps, where performance.now() depends on how long the last one took. */
const screenTime = () =>
  Number(document.timeline.currentTime ?? performance.now());
/** What screens run at: a measurement this close to one is that. */
const SCREENS = [60, 72, 75, 90, 100, 120, 144, 165, 240];
const LEAST = 15;

/**
 * The rates worth offering on a screen of hz, slowest first: every second, third… of its frames, so that they come evenly
 * apart. Whole numbers (and half the screen's rate), not too close together.
 */
export function ratesOf(hz: number): number[] {
  const out: number[] = [];
  for (let k = Math.max(1, Math.floor(hz / LEAST)); k > 0; k--) {
    const r = hz / k;
    if (k > 2 && hz % k) continue;
    if (k === 1 || !out.length || r / out[out.length - 1] >= 1.3) out.push(r);
  }
  return out;
}
/** The rate a limit comes to there. auto: about 60, and never as low as 45. */
export function rateFor(hz: number, want: Limit): number {
  const all = ratesOf(hz);
  if (want === "max") return hz;
  if (want === "auto") return all.find((r) => r >= 50) ?? hz;
  return all.reduce((a, b) =>
    Math.abs(Math.log(b / want)) < Math.abs(Math.log(a / want)) ? b : a,
  );
}

/** Holds drawing to the player's limit. */
export class Pace {
  private last = 0;
  private drawn = -Infinity;
  private gaps: number[] = [];
  /** The screen's refresh rate, Hz, as measured (0: not yet). */
  screen = 0;
  /** Asked once every animation frame: draw this one? */
  due(want: Limit): boolean {
    const now = screenTime();
    const gap = now - this.last;
    this.last = now;
    if (gap > 2) this.gaps.push(gap);
    if (this.gaps.length > 30) this.gaps.shift();
    if (this.gaps.length < 20) return true;
    const tick = [...this.gaps].sort((a, b) => a - b)[this.gaps.length >> 2]; // a late frame only makes a gap longer
    const hz = 1000 / tick;
    const near = SCREENS.reduce((a, b) =>
      Math.abs(b - hz) < Math.abs(a - hz) ? b : a,
    );
    this.screen = Math.abs(near / hz - 1) < 0.03 ? near : Math.round(hz);
    const steps = Math.round(this.screen / rateFor(this.screen, want));
    if (now - this.drawn < (steps - 0.5) * tick) return false;
    this.drawn = now;
    return true;
  }
}
