/**
 * frames.ts: how the pictures come, measured once for all that go by it: the graphics check and the count of steady play
 * (deviceTest.ts, graphicsFit.ts), the sharpness that eases (render/vrSharp.ts), the watch's voice and the headset's log.
 * One rule says when the game is at rest; each of them takes only how long it has been. Fed by deviceTest.ts at the start of
 * every picture. Nothing in here needs a page, so that it can be tried with made-up play.
 */

/** ms between two pictures past which something else was going on: no slow picture. */
const BROKEN = 500;
/** ms: a picture waited for longer than this is a long wait. */
const LONG = 50;
/** Of the pictures, this many on time is keeping up (decided, not measured). */
export const KEEPS = 0.9;
/** A picture is late when it comes more than half a picture after its time. rate: pictures a second there should be. */
export const isLate = (gap: number, rate: number) => gap > 1500 / rate;
/** So many of the latest pictures are remembered: more than 5 s of the fastest screen. */
const RING = 2048;

/** What came since it was last cleared. after: s the game has to have been at rest for a picture to count. */
export class Tally {
  n = 0;
  /** ms they took. */
  ms = 0;
  late = 0;
  /** Late with the processor's work done in time: the graphics chip's. */
  chip = 0;
  long = 0;
  worst = 0;
  /** ms of the processor's work on them. */
  work = 0;
  /** The picture there is now counts. */
  took = false;
  constructor(readonly after: number) {}
  clear() {
    this.n = this.ms = this.late = this.chip = 0;
    this.long = this.worst = this.work = 0;
    this.took = false;
  }
}

/** Whether the frame rate is on show (the settings' Development), kept in this browser. */
const SHOW = "spacerace.frameRate";
let showing = (() => {
  try {
    return localStorage.getItem(SHOW) === "1";
  } catch {
    return false; // (private mode, or no page)
  }
})();
export const frameRate = {
  on: () => showing,
  set: (on: boolean) => {
    showing = on;
    try {
      localStorage.setItem(SHOW, on ? "1" : "0");
    } catch {
      /* private mode */
    }
  },
};

export class Frames {
  /** ms since the picture before this one. 0: there is none to go by. */
  gap = 0;
  /** Pictures a second there should be. */
  rate = 60;
  late = false;
  /** Why it was last not at rest. */
  why = "being built or loaded";
  private at = 0;
  /** ms: since when it has been at rest; and since when pictures are remembered. null: not at all. */
  private since: number | null = null;
  private from: number | null = null;
  private not: string | null = null;
  private shaders = 0;
  private readonly tallies: Tally[] = [];
  private readonly when = new Float64Array(RING);
  private readonly missed = new Uint8Array(RING);
  private n = 0;

  /** A picture begins. not: why the game isn't at rest. counts: false while what is drawn is no play. */
  frame(
    at: number,
    not: string | null,
    rate: number,
    shaders: number,
    counts = true,
  ) {
    const first = this.from === null;
    this.gap = first ? 0 : at - this.at;
    const why =
      this.not ??
      not ??
      (shaders > this.shaders
        ? "being built or loaded"
        : this.gap > BROKEN
          ? "no picture for a while"
          : null);
    this.at = at;
    this.rate = rate;
    this.not = not;
    this.shaders = shaders;
    this.late = isLate(this.gap, rate);
    if (why) this.why = why;
    if (why || this.since === null) this.since = at;
    if (first) return void (this.from = at);
    const i = this.n++ % RING;
    this.when[i] = at;
    this.missed[i] = +this.late;
    for (const t of this.tallies) {
      t.took = !t.after || (counts && this.settled(t.after));
      if (!t.took) continue;
      t.n++;
      t.ms += this.gap;
      t.late += +this.late;
      t.long += +(this.gap > LONG);
      t.worst = Math.max(t.worst, this.gap);
    }
  }
  /** The processor is done with this picture, after so many ms. */
  worked(ms: number) {
    const chip = this.late && ms < 800 / this.rate;
    for (const t of this.tallies) {
      if (!t.took) continue;
      t.work += ms;
      t.chip += +chip;
    }
  }
  /** Put aside, or drawn elsewhere from now on: what comes next has nothing to do with what was. */
  cut() {
    this.since = this.from = this.not = null;
    this.gap = this.n = 0;
    this.late = false;
  }
  /** At rest for s: all loaded and no shader built, in sight, no menu, scene or map, and no long hold-up. */
  settled(s: number) {
    return this.since !== null && this.at - this.since >= s * 1000;
  }
  /** Pictures a second over the last second, whole. 0: none to go by yet. */
  perSecond() {
    if (this.from === null) return 0;
    const span = Math.min(1000, this.at - this.from);
    let n = 0;
    for (let k = this.n - 1; k >= Math.max(0, this.n - RING); k--) {
      if (this.when[k % RING] <= this.at - span) break;
      n++;
    }
    return span > 0 ? Math.round((n * 1000) / span) : 0;
  }
  /** What is drawn just now (null: there is nothing to count, as in the builder). */
  counts: (() => { tris: number; ships: number; tiles: number } | null) | null =
    null;
  private fps = 0;
  private said = "";
  private saidAt = 0;
  /**
   * The frame rate as it is shown, with what is drawn under it, taken anew twice a second: one line or two. "": it isn't
   * on show.
   */
  shown() {
    if (!showing) return "";
    if (this.at - this.saidAt >= 500) {
      this.saidAt = this.at;
      this.fps = this.perSecond() || this.fps;
      const c = this.fps ? this.counts?.() : null;
      this.said = c
        ? `${this.fps} · ${c.ships} ships\n${Math.round(c.tris / 1000)}k tris · ${c.tiles} tiles`
        : this.fps
          ? String(this.fps)
          : "";
    }
    return this.said;
  }
  /** Keeping up over the last s, at rest or not. */
  onTime(s: number) {
    const after = this.at - s * 1000;
    if (this.from === null || this.from > after) return false;
    let n = 0;
    let late = 0;
    for (let k = this.n - 1; k >= Math.max(0, this.n - RING); k--) {
      if (this.when[k % RING] <= after) break;
      n++;
      late += this.missed[k % RING];
    }
    return n > 0 && n - late >= KEEPS * n;
  }
  tally(after = 0) {
    const t = new Tally(after);
    this.tallies.push(t);
    return t;
  }
}

/** The game's own. */
export const frames = new Frames();
