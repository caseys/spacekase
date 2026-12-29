import { hullsOf, shapesMade, type Look } from "../render/hulls";
import { type Dome } from "../sim/dome";
import { BODIES } from "../sim/bodies";
import type { How, Moved, NearShip, Pose } from "../sim/crowd";
import type { Hull } from "../sim/hull";
import { poseAt, stillSave } from "../sim/idle";
import { elements } from "../sim/kepler";
import type { Snapshot, ToSim } from "../sim/protocol";
import { len, sub } from "../sim/vec";
import { isAdrift, isPerson, type Compiled } from "../vessel/craft";
import { poseHulls, poseShip } from "../vessel/pose";
import { isDebris } from "./debrisCaps";
import type { Idle, LiveWorld } from "./live";

/**
 * Ships are solid: the page's side. It tells the sim which ships could be met and what
 * they look like, and puts into the world what the sim has made of those it moved.
 */

/** Another player's ship, as far as this browser knows it now. */
export interface Theirs {
  key: string;
  name: string;
  craft: Compiled;
  look: Look & { lost: number[] };
  linked: boolean;
  mass?: number;
  pose: Pose;
  shield: boolean;
  open?: boolean;
  /** Nothing between the two does damage, whatever the shields (NearShip.safe). */ safe?: boolean;
  /** NearShip.asks. */ asks?: boolean;
  /** Its shape, where its design doesn't tell. */ hulls?: Hull[];
}
export interface Hooks {
  send(m: ToSim): void;
  live(): LiveWorld;
  /** Other players' ships within a few km. */
  theirs(snap: Snapshot): Theirs[];
  /** Docked with the ship flown, through another agency's: they don't move against each other. */
  docked(id: string): boolean;
  /** The shield of the ship being flown is up. */
  up(): boolean;
  /** Something may be within reach of what isn't known yet though it may still come (another player's ship whose design is being fetched). Asked before theirs, until a flight has it all. */
  missing(snap: Snapshot): boolean;
  /** Other agencies' domes near enough to run into. */
  domes(snap: Snapshot): Dome[];
  say(message: string): void;
  /** Parts have come off one of one's own that was run into: they fly on. */
  torn(i: Idle, parts: number[]): void;
  /** One of one's own is gone, run into: show it, before it is dropped. */
  wrecked(i: Idle, why: string): void;
  /** One has broken in two at this part. */
  split(i: Idle, part: number): void;
}

/** m: how near another ship's orbit must come, or the ship itself, to be told to the sim. */
const SHELL = 10_000;
const REACH = 6_000;
/** ms between looks. */
const EVERY = 250;

/** Pieces of a ship, and what of its look they were made by. The same object as long as that is the same. */
interface Shapes {
  key: number[];
  hulls: Hull[];
}
const hulled = new WeakMap<Compiled, Shapes>();
const asked: number[] = [];
/** What of a look its pieces go by, in numbers, into `asked`: asked every frame, so nothing is made for it. */
function keyOf(s: Look, wheels: Snapshot["wheels"]) {
  asked.length = 0;
  asked.push(shapesMade, s.stageIdx);
  if (s.flats) asked.push(...s.flats);
  for (const i in wheels) if (wheels[+i].flat) asked.push(+i);
  asked.push(-1);
  if (s.broken) for (const i of s.broken) asked.push(i);
  asked.push(-1);
  for (const i in s.mods) {
    const d = s.mods[+i].deploy;
    if (d) asked.push(+i, Math.round(10 * (d.at ?? +!!d.open)) || 0);
  }
}
/** wheels: of the ship flown, which says there which are flat. */
function shapes(c: Compiled, s: Look, wheels?: Snapshot["wheels"]): Shapes {
  keyOf(s, wheels);
  let h = hulled.get(c);
  if (h?.key.length === asked.length && h.key.every((x, i) => x === asked[i]))
    return h;
  const flats = Object.entries(wheels ?? {}).flatMap(([i, w]) =>
    w.flat ? [+i] : [],
  );
  const look = wheels ? { ...s, flats } : s;
  h = { key: [...asked], hulls: hullsOf(c, look) };
  hulled.set(c, h);
  return h;
}
/** A ship nobody flies: its joints are as they were left. */
const stood = new WeakMap<
  Hull[],
  { bent: object | undefined; hulls: Hull[] }
>();
export function posed(c: Compiled, s: Look): Hull[] {
  const { hulls } = shapes(c, s);
  poseShip(c, s.mods);
  if (!c.rest) return hulls;
  let h = stood.get(hulls);
  if (h?.bent !== c.rest.bent)
    stood.set(hulls, (h = { bent: c.rest.bent, hulls: poseHulls(c, hulls) }));
  return h.hulls;
}
const num = new WeakMap<object, number>();
let next = 0;
const id = (o: object) => num.get(o) ?? (num.set(o, ++next), next);

export class Solid {
  private at = 0;
  private told = "";
  /** The shapes of the ship flown, as the sim has them. */
  private flown: Shapes | null = null;
  /** The other players' ships in the sim's list. */
  private others = new Set<string>();
  /** This flight's sim has been told all that is near, once: a loaded flight starts with that. */
  met = false;
  /** What is missing is not waited for. */
  private without = false;
  constructor(private readonly hooks: Hooks) {}

  /** A new flight: the sim knows nothing yet, and nothing is being moved by it any more. */
  reset() {
    this.told = "";
    this.met = this.without = false;
    this.flown = null;
    this.at = 0;
    this.others.clear();
    for (const i of this.hooks.live().idle.values()) delete i.awake;
  }
  /** The sim is told that this is all there is, whatever is missing. */
  goOn(craft: Compiled, snap: Snapshot) {
    this.without = true;
    this.at = 0;
    this.update(craft, snap);
  }
  /** Each frame of a flight, and until it is met each state of it (app/solid.ts, meetNear). craft, snap: the ship flown. */
  update(craft: Compiled, snap: Snapshot) {
    const all = this.met || this.without || !this.hooks.missing(snap);
    const own = shapes(craft, snap, snap.wheels);
    if (own !== this.flown) {
      this.flown = own;
      this.hooks.send({ type: "hulls", hulls: own.hulls });
    }
    // (a person on their own is in nobody's way: see mine)
    const theirs = this.hooks
      .theirs(snap)
      .filter((x) => !isPerson(x.craft.parts[0]?.def));
    if (theirs.length)
      this.hooks.send({
        type: "poses",
        list: theirs.map((x) => ({ id: x.key, pose: x.pose })),
      });
    const now = performance.now();
    if (
      now - this.at < EVERY &&
      theirs.length === this.others.size &&
      theirs.every((x) => this.others.has(x.key))
    ) {
      return;
    }
    this.at = now;
    const list = [...this.mine(snap), ...theirs.map((x) => this.their(x))];
    this.others = new Set(theirs.map((x) => x.key));
    const up = this.hooks.up();
    const domes = this.hooks.domes(snap);
    const told =
      `${all}|${up}|${domes.map((d) => `${d.id} ${d.r}`).join()}|` +
      list
        .map(
          (s) =>
            `${s.id} ${s.how} ${s.pose ? "" : id(s.state)} ${s.track ? id(s.track) : ""} ${id(s.hulls)} ${Math.round((s.mass ?? 0) / 100)} ${s.shield} ${s.open} ${s.safe} ${s.asks}`,
        )
        .join("|");
    if (told === this.told) return;
    this.told = told;
    this.met = all;
    this.hooks.send({ type: "near", list, up, domes, all });
  }
  /** One's own ships that could be met: near now, or on an orbit that passes where this one goes. One docked to somebody else's can't be pushed about. */
  private mine(snap: Snapshot): NearShip[] {
    const B = BODIES[snap.body];
    const l = len(snap.r);
    const el = snap.mode === "landed" ? null : elements(snap.r, snap.v, B.mu);
    const span = el
      ? [
          Math.min(l, el.periapsis),
          el.e < 1 ? Math.max(l, el.apoapsis) : Infinity,
        ]
      : [l, l];
    const out: NearShip[] = [];
    for (const i of this.hooks.live().idle.values()) {
      const s = i.v.state;
      const c = i.craft;
      // People are not ships to run into: whoever waits by a beacon, or is on their own (persons.ts).
      const first = c?.parts[0]?.def;
      if (
        !c ||
        isAdrift(first) ||
        isPerson(first) ||
        i.failed ||
        this.hooks.docked(i.v.id) ||
        (s.body !== snap.body && !i.track)
      )
        continue;
      let meet = !!i.awake;
      if (!meet) {
        const p = poseAt(s, i.track, snap.t);
        if (p.body !== snap.body) continue;
        meet = len(sub(p.r, snap.r)) < REACH;
        if (!meet && s.mode !== "landed" && snap.mode !== "landed") {
          const o = elements(p.r, p.v, B.mu);
          const lo = Math.min(len(p.r), o.periapsis);
          const hi = o.e < 1 ? Math.max(len(p.r), o.apoapsis) : Infinity;
          meet = lo < span[1] + SHELL && hi > span[0] - SHELL;
        }
      }
      if (meet) {
        out.push({
          id: i.v.id,
          name: i.v.name,
          how: s.dock ? "other" : "mine",
          ...(s.dock ? { open: true } : {}),
          craft: c,
          hulls: posed(c, s),
          state: s,
          track: i.track,
          itself: !!i.v.auto,
          ...(isDebris(i.v)
            ? { debris: true as const, born: i.v.rolledOut }
            : {}),
        });
      }
    }
    return out;
  }
  private their(x: Theirs): NearShip {
    // What their game doesn't say (fuel, mostly) is taken as half.
    const state = {
      ...stillSave(x.pose, x.craft),
      q: x.pose.q,
      mode: "flight" as const,
      stageIdx: x.look.stageIdx,
      lost: x.look.lost,
      mods: x.look.mods,
      prop: x.craft.pools.map((g) => g.cap / 2),
    };
    const how: How = x.linked ? "linked" : "other";
    return {
      id: x.key,
      name: x.name,
      how,
      craft: x.craft,
      hulls: x.hulls ?? posed(x.craft, x.look),
      state,
      track: null,
      pose: x.pose,
      mass: x.mass,
      shield: x.shield,
      open: x.open,
      safe: x.safe,
      asks: x.asks,
    };
  }

  /** What the sim has made of the ships it moved. */
  apply(moved: Moved[], t: number) {
    const live = this.hooks.live();
    for (const m of moved) {
      const i = live.idle.get(m.id);
      if (
        !i ||
        (m.of !== undefined && i.craft && m.of !== i.craft.parts.length)
      )
        continue;
      if (m.gone) {
        this.hooks.wrecked(i, m.gone);
        live.drop(m.id, { t, why: m.gone });
        live.keep();
        this.at = 0;
        continue;
      }
      if (m.awake) i.awake = true;
      else delete i.awake;
      if (i.v.auto)
        this.hooks.say(
          `${i.v.name} was knocked off its flight: it won't go on by itself`,
        );
      const off = m.state!.lost.filter((k) => !i.v.state.lost.includes(k));
      if (off.length) this.hooks.torn(i, off);
      live.moved(i, m.state!);
      if (m.split !== undefined) {
        this.hooks.split(i, m.split);
        this.at = 0;
        live.keep();
      }
      if (!m.awake) {
        this.at = 0;
        live.keep();
        void live.look(() => t);
      }
    }
  }
}
