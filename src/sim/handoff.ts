/**
 * How the state of the flight gets from the sim's worker to the page: in memory that both see. The worker writes it there and
 * sends nothing; the page looks when it draws. Not every page is offered such memory (the Linux app's is not), and one that
 * goes by every step would miss those it was too busy to look at: for both the very same block of numbers is copied into a
 * message instead, and read by the same code. Only Giver.give and Taker.heard know which.
 *
 * In that block are all the numbers of a Snapshot, in the order they stand in it: the time, where the ship is, how fast, how
 * it points and turns, what is in each tank, how each engine burns, everybody outside. The rest of it (names, words, what is
 * on or off, how long each list is, and all that happens once: events, bumps, pieces that go) can't lie there, and seldom
 * changes. When any of it does, the whole Snapshot goes as a message, with a number of its own; and each block says which
 * whole one it belongs in. So one state is never half from here and half from there.
 *
 * The page must never see half of one step and half of the next. The worker makes a count odd before it writes and even again
 * after. The page copies everything out, and takes the copy only if the count was even before and is the same after. Every
 * read and write of that memory is an atomic one: only those are sure to be seen by the other side in the order they were
 * made. The page never writes there, and draws only from its copy.
 */
import type { Snapshot } from "./protocol";

/** A whole state. at: when it was so, ms on a clock both sides share. */
export interface Whole {
  type: "whole";
  n: number;
  at: number;
  s: Snapshot;
}
/** The numbers of a state, by message. n: which whole one they belong in. */
export interface Block {
  type: "block";
  n: number;
  f: Float64Array;
}
type Tree = Record<string, unknown>;
/** Does it say something that is said once? That can't wait in the memory for the page to look: the next step is written over it. */
const news = (s: Snapshot) =>
  s.events.length +
    s.others.length +
    s.bumps.length +
    s.harms.length +
    s.clashes.length +
    (s.gone?.length ?? 0) +
    (s.pieces?.length ?? 0) >
  0;

/** What JSON makes of a value that isn't an object: undefined is left out, or null in a list. */
const inJson = (x: unknown) =>
  typeof x === "number"
    ? Number.isFinite(x)
      ? x + 0 // (-0 is 0 there)
      : null
    : typeof x === "function" || typeof x === "symbol"
      ? undefined
      : x;
/**
 * Every number in s into f, from i on, in the order they stand in `was` (as `filled` reads them). The place after the last;
 * -1: s differs from `was` in more than its numbers, so that these alone wouldn't make of `was` what s is. json: `was` was made by way of JSON, and s is taken as that would have it.
 */
function flat(
  s: Tree,
  was: Tree,
  f: Float64Array,
  i: number,
  json = false,
): number {
  const list = Array.isArray(was);
  if (list !== Array.isArray(s) || (list && s.length !== was.length)) return -1;
  let keys = 0;
  for (const k in was) {
    let x = json ? inJson(s[k]) : s[k];
    if (json && list) x ??= null;
    const y = was[k];
    keys++;
    if (typeof y === "number") {
      if (typeof x !== "number" || i >= f.length) return -1;
      f[i++] = x;
    } else if (typeof y === "object" && y !== null) {
      if (typeof x !== "object" || x === null) return -1;
      i = flat(x as Tree, y as Tree, f, i, json || y === was.mods);
      if (i < 0) return -1;
    } else if (x !== y || !(k in s || (json && list))) return -1;
  }
  if (json && list) return i; // (JSON leaves no holes: all of it was looked at)
  for (const k in s) if (!json || inJson(s[k]) !== undefined) keys--;
  return keys ? -1 : i;
}
let at = 0;
/** `was` with the numbers of f in it (from `at` on). Only what they change is made anew: the rest is the same objects as before. */
function filled<T>(was: T, f: Float64Array): T {
  let out: Tree | null = null;
  for (const k in was) {
    const x: unknown = was[k];
    if (typeof x !== "number" && (typeof x !== "object" || x === null))
      continue;
    const y = typeof x === "number" ? f[at++] : filled(x, f);
    if (Object.is(x, y)) continue;
    out ??= (Array.isArray(was) ? was.slice() : { ...was }) as Tree;
    out[k] = y;
  }
  return (out ?? was) as T;
}

/** In front of the numbers, each an Int32: the count, which whole one they belong in, how many they are; and one to spare, as a number takes two. */
const HEAD = 4;
/** The most numbers a state may have to go this way. (A ship has about four a part.) */
const MOST = 8000;
/** The memory, for a page and its worker. (Made so and not by its name: a Mac app's web view has it, and not the name.) */
export const sharedMemory = () =>
  new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true })
    .buffer as unknown as SharedArrayBuffer;
/** One side's own copy: the numbers, and the same bytes as what goes to and fro. The first number is when. */
function own() {
  const f = new Float64Array(MOST);
  return { f, words: new Int32Array(f.buffer) };
}

/** The worker's end. */
export class Giver {
  private whole: Snapshot | null = null;
  private n = 0;
  private count = 0;
  private readonly mine = own();
  private readonly both: Int32Array | null;
  constructor(
    /** null: the page is offered none. */ memory: SharedArrayBuffer | null,
    private readonly say: (m: Whole | Block) => void,
  ) {
    this.both = memory && new Int32Array(memory);
  }
  /** looks: the page looks by itself, as it draws, and wants only the newest. */
  give(s: Snapshot, looks: boolean) {
    const { f, words } = this.mine;
    f[0] = performance.timeOrigin + performance.now();
    const once = news(s);
    const end =
      this.whole && !once
        ? flat(s as unknown as Tree, this.whole as unknown as Tree, f, 1)
        : -1;
    if (end < 0) {
      // (what a mod's module keeps may hold what can't be sent: that is left out)
      const plain = s.mods
        ? { ...s, mods: JSON.parse(JSON.stringify(s.mods)) as typeof s.mods }
        : s;
      // (kept as it is now: what s is made of goes on changing. After news it is never the same)
      this.whole = once ? null : structuredClone(plain);
      this.say({ type: "whole", n: ++this.n, at: f[0], s: plain });
      return;
    }
    const { both } = this;
    if (!both || !looks)
      return this.say({ type: "block", n: this.n, f: f.slice(0, end) });
    Atomics.store(both, 0, ++this.count); // odd: being written
    Atomics.store(both, 1, this.n);
    Atomics.store(both, 2, end);
    for (let i = 0; i < 2 * end; i++) Atomics.store(both, HEAD + i, words[i]);
    Atomics.store(both, 0, ++this.count);
  }
}

/** A state, and when it was so, by performance.now(). */
export interface State {
  s: Snapshot;
  at: number;
}
/** How often a copy is tried: the worker writes for some microseconds, sixty times a second. */
const TRIES = 100;
/** The page's end. */
export class Taker {
  private last: Snapshot | null = null;
  /** The whole one that is from. */
  private n = 0;
  private count = 0;
  private newest = 0;
  private readonly mine = own();
  private readonly both: Int32Array | null;
  constructor(memory: SharedArrayBuffer | null) {
    this.both = memory && new Int32Array(memory);
  }
  /** The state that came by message. */
  heard(m: Whole | Block): State | null {
    if (m.type === "block") return m.n === this.n ? this.read(m.f) : null;
    this.n = m.n;
    return this.state(m.s, m.at);
  }
  /** What is in the memory, if it is new. null too if no copy could be had: then the page has what it had. */
  look(): State | null {
    return this.copied() ? this.read(this.mine.f) : null;
  }
  private read(f: Float64Array): State | null {
    if (!this.last || f[0] < this.newest) return null;
    at = 1;
    return this.state(filled(this.last, f), f[0]);
  }
  /** Copies all of it out. False: there is nothing new for this whole one, or the worker was writing all the while. */
  private copied(): boolean {
    const { both } = this;
    if (!both) return false;
    const { words } = this.mine;
    for (let tries = 0; tries < TRIES; tries++) {
      const count = Atomics.load(both, 0);
      if (count === this.count) return false;
      if (count & 1) continue;
      const n = Atomics.load(both, 1);
      const end = Atomics.load(both, 2);
      for (let i = 0; i < 2 * end; i++) words[i] = Atomics.load(both, HEAD + i);
      if (Atomics.load(both, 0) !== count) continue;
      if (n !== this.n) return false; // (of a whole one that is still on its way here, or that another has followed)
      this.count = count;
      return true;
    }
    return false;
  }
  private state(s: Snapshot, when: number): State {
    this.last = s;
    this.newest = when;
    // (each side's clock was set by itself: never ahead of now, nor far behind)
    const now = performance.now();
    const it = when - performance.timeOrigin;
    return {
      // Whoever is handed it may put others among the crew: not into the one that the next is made from.
      s: { ...s, crew: { ...s.crew, out: [...s.crew.out] } },
      at: it > now || it < now - 100 ? now : it,
    };
  }
}
