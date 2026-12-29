import { seenAt, stretchAt, type Seen } from "./course";
import type { AgencyNews, ShipNews } from "./track";
import type { Course } from "./track";
import type { Shown } from "../render/fleet";
import { BODIES, bodyPos } from "../sim/bodies";
import type { Hull } from "../sim/hull";
import type { Pose } from "../sim/idle";
import type { FlightSave } from "../sim/protocol";
import { flyable } from "../vessel/dock";
import { elements } from "../sim/kepler";
import type { Patch } from "../sim/predict";
import { add, len, sub, type Vec3 } from "../sim/vec";
import { moduleStates } from "../modules";
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import type { WorldSite } from "./store";

/** Ships and sites of others, by whose and which: never the same as an id of one's own, which has no '/'. */
export const keyOf = (x: { a: string; id: string }) => `${x.a}/${x.id}`;
/** Somebody else's ship. craft: undefined until it is asked for; null: it can't be shown as it is. */
export interface Other extends Shown {
  key: string;
  news: ShipNews;
  craft: Compiled | null;
  asked: boolean;
  /** s: how far its owner's clock is known to have got, from where the ship was just now. */ live: number;
  /** m from the ship being flown when last looked at (Infinity: not to be seen now). */ dist: number;
  looks: Map<number, Shown["v"]["state"]>;
  /** Something left behind (app/story.ts): nobody's, and not from the server. known: it is on the map. hulls: its shape, where it has a model of its own. */ relic?: {
    known: boolean;
    hulls?: Hull[];
  };
}
/** m: a ship this near gets its model (it is drawn from 100 km on, render/fleet.ts). */
const REACH = 150_000;
/** m: as far as ships have a name in the sky (render/fleet.ts). */
export const SCENE = 100_000;
/**
 * Everyone else in the solar system, as far as their own browsers have told: seen at your own time, and only to be
 * looked at. Nothing of theirs is worked out here, and nothing of it is ever saved with your world.
 */
export class Others {
  readonly agencies = new Map<string, AgencyNews>();
  /** By the name Fleet knows them under. */
  readonly idle = new Map<string, Other>();
  readonly sites = new Map<string, WorldSite>();
  /** All there is to know of who is there has come. */
  whole = true;
  /** The ground has to change: their sites did. Set by whoever needs to know. */
  sitesChanged = () => {};
  /** What nobody owns, there whatever the server says. */
  protected relics: readonly Other[] = [];
  leave(list: readonly Other[]) {
    for (const o of this.relics) this.idle.delete(o.key);
    this.relics = list;
    for (const o of list) this.idle.set(o.key, o);
  }
  agencyOf(o: Other) {
    return this.agencies.get(o.news.a);
  }
  /** Strangers' ships are only there in the same scene: as far as they can be seen from the ship being flown. */
  visible(o: Other) {
    return o.dist < SCENE || !!o.relic?.known;
  }
  seen(o: Other, t: number): Seen {
    const c = o.news.course;
    const s = seenAt(c, t, Math.max(this.agencyOf(o)?.clock ?? 0, o.live));
    // An orbit can be such that nothing sensible comes of it.
    return s.is === "here" && !(s.r.every(isFinite) && s.v.every(isFinite))
      ? { is: "undecided", since: t, last: c.stretches[stretchAt(c, t)] }
      : s;
  }
  /** For Fleet. null: there is nothing to see at that time. */
  pose(o: Other, t: number): Pose | null {
    const s = this.seen(o, t);
    if (s.is !== "here") return null;
    let look = o.looks.get(s.stage);
    if (!look) {
      look = lookOf(o.craft, o.news.course, s.stage);
      look.lit = !o.relic; // (no message says: on, but for what was left behind)
      o.looks.set(s.stage, look);
    }
    o.v.state = look;
    if (!s.underPower || "throttle" in s) return s; // (a linked neighbour's is the real one)
    // The two known points about now: how it was moved between them says if its engines push it.
    const all = o.news.course.stretches;
    const i = stretchAt(o.news.course, t);
    const now = all[i];
    const next = all[i + 1];
    const [from, to] =
      now?.on === "power" && next?.on === "power"
        ? [now, next]
        : [all[i - 1], now];
    return from && to && "r" in from && "r" in to && from.body === to.body
      ? Object.assign(s, { from, to })
      : s;
  }
  /** It is near enough to be seen: whoever knows what it looks like can get that now. */
  protected near(_: Other) {}
  private order: Other[] = [];
  private turn = 0;
  /** Once a frame, a few hundred of them: get what can be seen from `from` (root frame), or soon will be. */
  look(t: number, from: Vec3) {
    if (this.turn >= this.order.length) {
      this.order = [...this.idle.values()];
      this.turn = 0;
    }
    for (let n = 0; n < 300 && this.turn < this.order.length; n++) {
      this.place(this.order[this.turn++], t, from);
    }
  }
  private place(o: Other, t: number, from: Vec3) {
    const s = this.seen(o, t);
    o.dist =
      s.is === "here"
        ? len(sub(add(bodyPos(BODIES[s.body], t), s.r), from))
        : Infinity;
    if (o.dist < REACH) this.near(o);
  }
  /** Those within `reach` m whose looks may still come (not those that can't be shown). All are looked at at once, where look() takes turns. */
  strangers(t: number, from: Vec3, reach: number): Other[] {
    for (const o of this.idle.values()) this.place(o, t, from);
    return [...this.idle.values()].filter(
      (o) =>
        o.dist <= reach && !o.relic && !o.craft && (!o.asked || !!o.loading),
    );
  }
  /** The orbits it is on and will be, to be drawn and aimed at (null: it is on none, or it isn't known). */
  path(o: Other, t: number): Patch[] | null {
    const all = o.news.course.stretches;
    const i = stretchAt(o.news.course, t);
    const s = all[i];
    if (s?.on !== "coast" || this.seen(o, t).is !== "here") return null;
    const out: Patch[] = [];
    for (let k = i, s = all[k]; s?.on === "coast"; s = all[++k]) {
      const el = elements(s.r, s.v, BODIES[s.body].mu);
      const next = all[k + 1];
      if (
        ![el.e, el.periapsis, el.apoapsis].every(
          (x) => x === Infinity || isFinite(x),
        ) ||
        el.e > 1e3
      )
        break;
      out.push({
        body: s.body,
        r0: s.r,
        v0: s.v,
        t0: s.t0,
        t1:
          next?.t0 ??
          o.news.course.until ??
          s.t0 + (el.e < 1 ? el.period : 86_400),
        end: next ? "soi" : "none",
        el,
      });
    }
    return out.length ? out : null;
  }
}

/** Somebody else's debris, as told or as its drawing shows: nobody waits for it, is refused for it or hears of it. */
export const debrisOf = (o: Other) =>
  !o.relic &&
  (!!o.news.debris ||
    (!!o.craft &&
      !flyable({ c: o.craft, s: { lost: o.news.course.lost } as FlightSave })));

/** What Fleet needs to know of how it is now. */
function lookOf(
  c: Compiled | null,
  at: Course,
  stage: number,
): Shown["v"]["state"] {
  const open = new Set(at.open);
  const mods: NonNullable<Shown["v"]["state"]["mods"]> = {};
  c?.parts.forEach((p, i) => {
    const m = moduleStates(partDef(p.def));
    if (!m) return;
    if (m.deploy) {
      m.deploy.open = open.has(i);
      m.deploy.at = +open.has(i);
    }
    mods[i] = m;
  });
  return { stageIdx: c ? Math.min(stage, c.nStages) : 0, lost: at.lost, mods };
}
