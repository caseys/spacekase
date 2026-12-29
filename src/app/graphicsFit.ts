/**
 * graphicsFit.ts: how well the graphics suit a device, told from ordinary play. Here are the devices
 * that are known, what the check before play works out (graphicsCheck.ts), the counting of steady play, the verdict on it, and what is remembered. Showing
 * and asking is deviceTest.ts. Nothing in here needs a page, so that the verdict can be tried with made-up play.
 *
 * No number here may come from a computer of ours: they are far too fast. Only from devices as players have them.
 */

import { KEEPS, isLate, type Frames } from "./frames";

/** Where the picture is. */
export type Place = "headset" | "screen";

/** A device others have played on, and what suits it. */
interface Known {
  /** What it is. */
  name: string;
  place: Place;
  /** In the browser's name for itself. */
  is: RegExp;
  level: string;
  /** How much of the headset's own resolution, each way: at every level, until play has shown more. */
  sharp: number;
  source: { device: string; date: string; build: string; ran: string };
}
export const KNOWN: Known[] = [
  {
    name: "Quest 3",
    place: "headset",
    is: /\bQuest 3\b/, // (not the 3S)
    level: "standard",
    sharp: 0.7,
    source: {
      device: "Quest 3 (Adreno 740), OculusBrowser 158, set to 80 Hz",
      date: "2026-12-27",
      build: "the sandbox of that day (its log doesn't name the commit)",
      ran: "Medium at 0.7 sharp 49 to 53 of 80 a second, at 1.2 sharp 17 to 44. Of Standard the log has no steady play: that level is a first guess until the next run.",
    },
  },
  {
    name: "Quest 3S",
    place: "headset",
    is: /\bQuest 3S\b/,
    level: "standard",
    sharp: 0.7,
    source: {
      device: "none yet: it has the Quest 3's chip, so it starts as that does",
      date: "2026-12-27",
      build: "none",
      ran: "Nothing on record.",
    },
  },
];
export const knownHere = (place: Place) =>
  KNOWN.find((k) => k.place === place && k.is.test(navigator.userAgent));

// ---- What the check measures (graphicsCheck.ts) ----

/** Pictures a second a headset is asked for: 72 is what all of them have. */
export const BAR = 72;
/** As little sharp as it gets, each way. */
export const LOW = 0.7;
/** The most Auto goes to: over 1 only with the next session, as this one's picture was made for no more. */
const HIGH = 1.2;
/**
 * Of the time for a picture, what the heaviest view may take. The rest is for what is heavier than any of the views. A guess,
 * and what it rests on: on one Quest 3 one level at one sharpness ran at 17 to 44 a second in play by scene, 2.6 times as
 * long at the worst as at the best, and what was slowest filled the view with something to see through, as one of the views does.
 */
export const SHARE = 0.75;
/** What one picture took the chip, ms, at that sharpness. */
export interface Sample {
  k: number;
  ms: number;
}
/** What a picture takes whatever its size, and for its dots at sharpness 1; and the sharpness at which it takes no more than room, ms. */
export function solve(samples: Sample[], room: number) {
  const n = samples.length;
  const x = samples.map(({ k }) => k * k);
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = samples.reduce((a, { ms }) => a + ms, 0) / n;
  const over = x.reduce((a, v) => a + (v - mx) ** 2, 0);
  const top = Math.max(...samples.map(({ k }) => k));
  // (with one sharpness alone nothing is known of another: it is taken as it is)
  const dots = over
    ? Math.max(
        0,
        x.reduce((a, v, i) => a + (v - mx) * (samples[i].ms - my), 0) / over,
      )
    : 0;
  const fixed = Math.max(0, my - dots * mx);
  const most = over ? HIGH : top;
  const fits =
    fixed > room ? 0 : dots ? Math.sqrt((room - fixed) / dots) : most;
  // (Over what was drawn it is only worked out, and too high: the chip does a picture's corners and its dots at the same time,
  // so few dots look as if they took nothing. There all of the time is taken to be the dots'.)
  const all = top * Math.sqrt(room / Math.max(1e-3, fixed + dots * top * top));
  const safe = fits > top ? Math.min(fits, Math.max(top, all)) : fits;
  // (down to the next of its steps)
  const step = Math.floor(safe * 20 + 1e-6) / 20;
  return { fixed, dots, sharp: Math.min(most, Math.max(LOW, step)) };
}
/** What the check found for a level. */
export interface Found {
  build: string;
  at: string;
  /** The highest sharpness that holds, or the lowest there is. */
  sharp: number;
  /** One the player chose: holds is about that. */
  picked?: number;
  holds: boolean;
  /** What is too slow, if anything. */
  by: "processor" | "chip";
  /** ms the chip takes in the heaviest view; of that whatever the sharpness, and for the dots at 1; for one picture there are; the page's own work. */
  ms: number;
  fixed: number;
  dots: number;
  due: number;
  cpu: number;
  /** Pictures a second counted in the end. */
  pace: number;
  /** All of it, for the log. */
  said: string;
  ranOut?: true;
  /** ms of the chip's that are the shadows'. */
  shadow?: number;
  /** The player asked for it, as for all there are now. (Earlier versions measured by themselves, too.) */
  asked: true;
}

// ---- Counting steady play ----

/** A stretch of steady play: what was in between and didn't count is left out of it. */
export interface Stretch {
  secs: number;
  /** Pictures a second there could have been. */
  rate: number;
  /** And how many are asked for: in a headset 72, however many more it could show. */
  bar: number;
  shown: number;
  /** On time for the bar, and for half of it. */
  good: number;
  half: number;
  /** Late for the rate itself. */
  late: number;
  /** It was drawn less sharp for a moment, to keep up. */
  eased: boolean;
}
/** s in a span. */
const SPAN = 15;
/** s the game is at rest before play counts: what pops in after loading is not the level's. */
export const SETTLED = 30;

export class Steady {
  private was: string | null = null;
  private span: Stretch | null = null;
  /** What didn't count, s, by why. */
  lost: Record<string, number> = {};
  /** Other graphics: nothing of what there is goes with them. */
  reset() {
    this.was = this.span = null;
    this.lost = {};
  }
  /**
   * A picture, as frames has it. What it comes to, each time a span is full. not: why this isn't play that counts, beyond
   * the game not being at rest.
   */
  frame(
    f: Frames,
    not: string | null,
    place: Place,
    eased: boolean,
  ): Stretch | null {
    const why = this.was ?? not ?? (f.settled(SETTLED) ? null : f.why);
    this.was = not;
    const { gap, rate } = f;
    if (!gap) return null;
    if (why) {
      this.lost[why] = (this.lost[why] ?? 0) + gap / 1000;
      return null;
    }
    const bar = place === "headset" ? Math.min(BAR, rate) : rate;
    if (this.span?.rate !== rate) this.span = null;
    const s = (this.span ??= {
      secs: 0,
      rate,
      bar,
      shown: 0,
      good: 0,
      half: 0,
      late: 0,
      eased: false,
    });
    s.secs += gap / 1000;
    s.shown++;
    s.good += +!isLate(gap, bar);
    s.half += +!isLate(gap, bar / 2);
    s.late += +f.late;
    s.eased ||= eased;
    if (s.secs < SPAN) return null;
    this.span = null;
    return { ...s, secs: +s.secs.toFixed(2) };
  }
}

// ---- The verdict ----

export type Is = "smooth" | "playable" | "slow";
/** The worst first. */
const RANK: Is[] = ["slow", "playable", "smooth"];
const worse = (a: Is, b: Is) => RANK.indexOf(a) < RANK.indexOf(b);
/** So many spans are a minute, and so many are needed for a verdict: two minutes. */
const MINUTE = 4;
export const NEEDED = 8;
/** As far back as it goes: 12 minutes of steady play. */
export const KEPT = 48;
/** Late pictures there may be with room for more. A guess: a chip that is nearly full looks the same as one half idle. */
const ROOM = 0.03;

export interface Verdict {
  is: Is;
  /** In the worst minute: pictures a second, of how many, the share on time for the bar, and late for the rate. */
  pace: number;
  of: number;
  good: number;
  late: number;
  minutes: number;
  /** By what can be seen, a higher level may fit. */
  room: boolean;
}
/** Those spans taken together. */
function minute(spans: Stretch[]) {
  const sum = (f: (s: Stretch) => number) =>
    spans.reduce((n, s) => n + f(s), 0);
  const secs = sum((s) => s.secs);
  const due = sum((s) => s.secs * s.bar);
  const good = sum((s) => s.good) / due;
  const half = sum((s) => s.half) / (due / 2);
  const is: Is = good >= KEEPS ? "smooth" : half >= KEEPS ? "playable" : "slow";
  return {
    is,
    good,
    pace: sum((s) => s.shown) / secs,
    of: sum((s) => s.rate * s.secs) / secs,
    late:
      sum((s) => s.late) /
      Math.max(
        1,
        sum((s) => s.shown),
      ),
  };
}
/** The last minute of steady play. null: there is none yet. */
export const lastMinute = (spans: Stretch[]) =>
  spans.length < MINUTE ? null : minute(spans.slice(-MINUTE));
/** By the worst minute there was, wherever it began. null: too little play yet. */
export function judge(spans: Stretch[]): Verdict | null {
  if (spans.length < NEEDED) return null;
  const minutes = spans
    .slice(MINUTE - 1)
    .map((_, i) => minute(spans.slice(i, i + MINUTE)));
  const worst = minutes.reduce((a, b) =>
    a.is === b.is ? (b.pace < a.pace ? b : a) : worse(b.is, a.is) ? b : a,
  );
  return {
    ...worst,
    minutes: spans.reduce((n, s) => n + s.secs, 0) / 60,
    room:
      worst.is === "smooth" &&
      minutes.every((m) => m.late <= ROOM) &&
      !spans.some((s) => s.eased),
  };
}

// ---- What is remembered, for the device ----

/** A level as it was played. */
interface Played {
  is?: Is;
  pace: number;
  of: number;
  /** By the check. */
  found?: Found;
  /** A report of it went out, or would have. */
  sent?: true;
}
export interface Own {
  /** The graphics the spans are of. */
  of: string;
  spans: Stretch[];
  levels: Partial<Record<string, Played>>;
  /** They chose graphics by hand: nothing is advised till they press the button. */
  hand?: true;
  /** The check is under way: found so at a load, the page died in it. */
  checking?: true;
}
interface Memory {
  headset?: Own;
  screen?: Own;
}
const KEY = "spacerace.graphicsFit";
let memory: Memory | null = null;
export function remembered(): Memory {
  if (memory) return memory;
  try {
    memory = JSON.parse(localStorage.getItem(KEY) ?? "null") as Memory | null;
  } catch {
    /* private mode: for this visit */
  }
  memory ??= {};
  // (Earlier versions tried levels and asked about them after: a try that was saved is dropped.)
  for (const own of [memory.headset, memory.screen])
    delete (own as { trial?: unknown } | undefined)?.trial;
  // (Earlier versions measured without being asked, and lowered that as they played: neither counts.)
  for (const p of Object.values(memory.headset?.levels ?? {})) {
    const f: (Found & { lowered?: number }) | undefined = p?.found;
    if (f && (!f.asked || f.lowered)) delete p!.found;
  }
  return memory;
}
export const ownOf = (place: Place): Own =>
  (remembered()[place] ??= { of: "", spans: [], levels: {} });
export function keepFit() {
  try {
    localStorage.setItem(KEY, JSON.stringify(remembered()));
  } catch {
    /* private mode */
  }
}

// ---- In words ----

export const named = (level: string) => level[0].toUpperCase() + level.slice(1);
export const ofRate = (p: { pace: number; of: number }) =>
  `${Math.round(p.pace)} of ${Math.round(p.of)}`;
const percent = (k: number) => `${Math.round(k * 100)}%`;
/** What the check found, for the player. lower: there is a lower level. top: as sharp as this session can be. */
export function foundWords(
  level: string,
  f: Found,
  lower: boolean,
  top = Infinity,
) {
  const name = named(level);
  if (f.holds) {
    if (f.picked) return `${name} holds at your ${percent(f.picked)}.`;
    const later =
      f.sharp > top ? ` It is ${percent(top)} until you enter VR again.` : "";
    return `${name}, ${percent(f.sharp)} sharp.${later}`;
  }
  const much = "is too much for this headset";
  const busy = f.by === "processor";
  // (where the chip takes longer still, less sharpness does help)
  if (busy && f.cpu >= f.ms)
    return `${name}: the game's own work is too much for this headset's processor. Less sharpness doesn't help.${lower ? " A lower level may help." : ""}`;
  const room = f.due * SHARE;
  // (as sharp as they chose it, or as Auto has it)
  const bare = !busy && f.ms > room && f.ms - (f.shadow ?? 0) <= room;
  const best = !busy && f.fixed + f.dots * f.sharp ** 2 <= room * 1.001;
  if (best && f.picked && f.picked > LOW) {
    const at = `${name} at your ${percent(f.picked)} ${much}.`;
    // (what was worked out held, and the pictures counted didn't: no other sharpness is known to)
    if (f.sharp >= f.picked) return at;
    return `${at} ${percent(f.sharp)} holds: pick that, or Auto.${bare ? ` Without shadows your ${percent(f.picked)} holds.` : ""}`;
  }
  const none = `${name}${bare ? " with shadows" : ""} ${much} at any sharpness`;
  const said = !f.picked
    ? `${none}, even the lowest, ${percent(LOW)}, where Auto has put it.`
    : f.picked > LOW
      ? `${none}. You chose ${percent(f.picked)}; the lowest is ${percent(LOW)}.`
      : `${none}. You chose ${percent(f.picked)}, the lowest there is.`;
  if (bare)
    return `${said} Without shadows it holds. Turn shadows off${lower ? " or pick a lower level" : ""}.`;
  return `${said}${lower ? " Pick a lower level." : ""}`;
}
const long = (s: number) =>
  s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} minutes`;
/** What most of the time that didn't count went to. "": hardly any. */
export function notCounted(lost: Steady["lost"]) {
  const [why, s] = Object.entries(lost).sort((a, b) => b[1] - a[1])[0] ?? [];
  return why && s > 10 ? `Not counted: ${long(s)}, ${why}.` : "";
}
