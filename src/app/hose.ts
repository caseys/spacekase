import { HoseLine } from "../render/hoseLine";
import { onSimEvent } from "../sim/events";
import { add, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import {
  applyHold,
  called,
  holdOf,
  move,
  room,
  spare,
  type Hold,
} from "../vessel/cargo";
import type { Compiled } from "../vessel/craft";
import { HOSE_LENGTH, HOSE_SPEED, pumped, shared } from "../vessel/hose";
import { sizeOf } from "../vessel/weld";
import { craft, evaId, live, mapMode, snap, vr } from "./ctx";
import { holdOfSnap } from "./hold";
import { saveFlight, send, showMsg } from "./simLink";

/**
 * A hose between two ships of one's own within reach of somebody outside (the hose in their inventory, run from there): what it
 * carries goes as between docked ships (src/vessel/cargo.ts), both ways, until it comes off. No rope: it stretches as far as
 * they go, and comes off only when they part fast or are at different worlds. It goes on while another ship is flown, or none of the two: it is worked out from the game's time, in
 * steps of at most two seconds, so the same hours give the same amounts.
 */
export interface Link {
  a: string;
  b: string;
  what: string;
  /** From a into b, or the other way. */
  out: boolean;
  /** The game's time of the last step; and the ship flown is being asked (the hose waits for what the sim says went). */
  t: number;
  waiting: boolean;
  /** The order the sim is answering, and when it was given (performance.now()). */
  token?: number;
  since: number;
  /** What it says now. */
  note: string;
}
/** A ship at either end: how to read what it has and where it is. */
interface End {
  id: string;
  name: string;
  c: Compiled;
  flown: boolean;
  hold(): Hold;
  /** t: at this game time, not the sim's last. */
  at(t?: number): { body: number; r: Vec3; v: Vec3 };
}
let link: Link | null = null;
let changed: (() => void) | null = null;

function end(id: string): End | null {
  const v = live.active;
  if (!snap) return null;
  if (v?.id === id)
    return {
      id,
      name: v.name,
      c: craft,
      flown: true,
      hold: () => holdOfSnap(snap!),
      at: () => ({ body: snap!.body, r: snap!.r, v: snap!.v }),
    };
  const i = live.idle.get(id);
  if (!i?.craft || i.v.state.dock) return null;
  return {
    id,
    name: i.v.name,
    c: i.craft,
    flown: false,
    hold: () => holdOf(i.v.state),
    at: (t = snap!.t) => live.pose(i, t),
  };
}
/** From a ship's middle to its hull where that is nearest: a hose drawn from there reaches the hull whichever way the ship lies. */
const slim = (c: Compiled) => {
  const { r, h } = sizeOf(c);
  return Math.min(h / 2, Math.sqrt(Math.max(0, r * r - (h * h) / 4) / 2));
};
const ends = () => {
  const x = link && end(link.a);
  const y = link && end(link.b);
  return x && y ? ([x, y] as const) : null;
};

const vesselOf = (id: string) => live.all.find((v) => v.id === id);
/** Written with the ship it starts at. */
function keep(l: Link | null, was?: Link) {
  const v = vesselOf((l ?? was)!.a);
  if (v) live.tied(v, l ? { with: l.b, what: l.what, out: l.out } : undefined);
}
/** A hose a saved ship has, run again: both ships must be there, and the one it starts at says what goes. */
function resume() {
  for (const v of live.all) {
    const t = v.hose;
    if (!t || typeof t.what !== "string" || !vesselOf(t.with)) continue;
    link = {
      a: v.id,
      b: t.with,
      what: t.what,
      out: !!t.out,
      t: snap?.t ?? 0,
      waiting: false,
      since: 0,
      note: "",
    };
    changed?.();
    return;
  }
}

export const hose = {
  get link() {
    return link;
  },
  /** Is the ship that is flown at one of its ends, and in view (not the map)? */
  get here() {
    const id = live.active?.id;
    return !mapMode && !!link && (link.a === id || link.b === id);
  },
  /** The bar wants to hear of changes. */
  onChange(f: () => void) {
    changed = f;
  },
  names(): [string, string] | null {
    const e = ends();
    return e && [e[0].name, e[1].name];
  },
  /** What can go through it, with names. */
  kinds(): [string, string][] {
    const e = ends();
    if (!e) return [];
    return held(e[0], e[1]).flatMap((k) => {
      const n = called(k);
      return n ? [[k, n]] : [];
    });
  },
  set(what: string, out?: boolean) {
    if (!link) return;
    link.what = what;
    if (out !== undefined) link.out = out;
    link.note = "";
    keep(link);
    changed?.();
  },
  /** Runs it between the two ships nearest to the one outside, if both are within reach of them: why not, or null. */
  connect(): string | null {
    if (link) return "A hose is out already";
    const o = snap?.crew.out.find((x) => x.id === evaId);
    if (!snap || !o) return "Go outside to run the hose";
    const near = [live.active?.id, ...live.idle.keys()]
      .flatMap((id) => {
        const e = id ? end(id) : null;
        const p = e?.at();
        if (!e || p?.body !== o.body) return [];
        const gap = len(sub(p.r, o.r)) - sizeOf(e.c).r;
        return gap <= HOSE_LENGTH ? [{ e, gap }] : [];
      })
      .sort((x, y) => x.gap - y.gap)
      .slice(0, 2);
    if (near.length < 2)
      return `Two ships of yours have to be within ${HOSE_LENGTH} m of you`;
    const [x, y] = near;
    if (!apart(x.e, y.e)) return "Those two are moving apart";
    const all = held(x.e, y.e);
    // What can go now, from the nearer one if it has some; else whatever both have a place for.
    const goes = (from: End, to: End) =>
      all.find(
        (k) =>
          spare(from.c, from.hold(), k) > 0 && room(to.c, to.hold(), k) > 0,
      );
    const given = goes(x.e, y.e);
    const got = given ? undefined : goes(y.e, x.e);
    const what = given ?? got ?? all[0];
    if (!what) return "Nothing goes between those two";
    link = {
      a: x.e.id,
      b: y.e.id,
      what,
      out: !got,
      t: snap.t,
      waiting: false,
      since: 0,
      note: "",
    };
    keep(link);
    showMsg(`Hose between ${x.e.name} and ${y.e.name}`);
    changed?.();
    return null;
  },
  release(say = "The hose is let go") {
    if (!link) return;
    const was = link;
    link = null;
    keep(null, was);
    showMsg(say);
    changed?.();
  },
};

/** What both of these have tanks, cells or stores for. */
const held = (x: End, y: End) =>
  shared(x.c, y.c).filter((k) =>
    [x, y].every((e) => {
      const h = e.hold();
      return spare(e.c, h, k) + room(e.c, h, k) > 0;
    }),
  );
/** Are these two still together: at one world, and not racing apart? The hose stretches as far as they go (as KAS's pipes do). */
function apart(x: End, y: End): boolean {
  const [p, q] = [x.at(), y.at()];
  return p.body === q.body && len(sub(p.v, q.v)) <= HOSE_SPEED;
}

/** What went into (more than 0) or out of an idle ship's save. */
function change(x: End, what: string, amount: number): number {
  const i = live.idle.get(x.id);
  if (!i?.craft) return 0;
  const was = i.v.state;
  const s = structuredClone(was);
  const h = holdOf(s);
  const n = move(i.craft, h, what, amount);
  if (!(n > 0)) return 0;
  applyHold(s, h);
  live.settled(x.id, was, s);
  live.keep();
  // Nobody can go back to before it went through.
  live.world.revert = null;
  delete live.active?.safe;
  return n;
}

let shownFor = "";
/** Four times a second: what goes through now, for the time that has gone by. */
function step() {
  if (!snap) return; // (the ships aren't read yet either)
  const now = `${live.active?.id}/${mapMode}`;
  if (now !== shownFor) {
    shownFor = now;
    changed?.();
  }
  if (!link) return resume();
  const l = link;
  const e = ends();
  if (!e || !apart(e[0], e[1])) return hose.release("The hose came off");
  if (l.waiting) {
    // No answer in three seconds: it is let be, and an answer that comes late is put back.
    if (performance.now() - l.since > 3000) {
      l.waiting = false;
      l.token = undefined;
    }
    return;
  }
  // All the game time since the last step goes through: only what the tanks hold and have room for limits it.
  const dt = snap.t - l.t;
  if (!(dt > 0)) return;
  l.t = snap.t;
  const [from, to] = l.out ? [e[0], e[1]] : [e[1], e[0]];
  const x = pumped(
    l.what,
    dt,
    spare(from.c, from.hold(), l.what),
    room(to.c, to.hold(), l.what),
  );
  const note = x > 0 ? "" : "Nothing more to give, or no room";
  if (note !== l.note) {
    l.note = note;
    changed?.();
    if (note) vr?.tell(note); // (the page's bar shows it)
  }
  if (!(x > 0)) return;
  if (!from.flown && !to.flown) {
    // Neither is flown: both saves change here, at once.
    change(to, l.what, change(from, l.what, -x));
    return saveSoon();
  }
  // One is flown: the sim moves what is in it, and says how much went.
  l.waiting = true;
  l.since = performance.now();
  l.token = ++tokens;
  send({
    type: "hose",
    what: l.what,
    amount: from.flown ? -x : x,
    token: l.token,
  });
}
let tokens = 0;
let saving = 0;
/** Both ships are saved together soon: what went from one to the other is in both, or in neither. */
function saveSoon() {
  saving ||= window.setTimeout(() => {
    saving = 0;
    void saveFlight();
  }, 1000);
}
/** What the sim says went: the other ship gets it, or gives it up, as one step with the flown one. */
onSimEvent((e) => {
  if (e.type !== "poured" || !e.amount) return;
  const l = link;
  const o = ends()?.find((x) => !x.flown);
  // Not what was asked for now (the hose has gone, or the answer came late): it is put back.
  if (!l || !o || e.token !== l.token || l.token === undefined) {
    if (e.token !== undefined && e.token >= 0)
      send({ type: "hose", what: e.what, amount: -e.amount, token: -1 });
    return;
  }
  l.waiting = false;
  l.token = undefined;
  // The flown ship took in (more than 0) what the other gave up, or gave what the other takes in.
  const n = change(o, e.what, -e.amount);
  const left = Math.abs(e.amount) - n; // what the other could not take or give: back to the flown one
  if (left > 1e-9)
    send({
      type: "hose",
      what: e.what,
      amount: e.amount > 0 ? -left : left,
      token: -1,
    });
  saveSoon();
});

export const hoseLine = new HoseLine();
/** Once a frame: the hose drawn between the ships, if it is out. rel: a place in a planet's frame as the view has it; t, r: the time that is shown, and where the flown ship is then. */
export function drawHose(
  rel: (body: number, p: Vec3) => Vec3,
  t: number,
  r: Vec3,
) {
  const e = ends();
  if (!e) return hoseLine.draw(null, r);
  const [p, q] = e.map((x) => (x.flown ? r : x.at(t).r));
  const { body } = e[0].at();
  const d = norm(sub(q, p));
  // On the hulls (or just in them), facing each other.
  hoseLine.draw(
    [
      rel(body, add(p, scale(d, slim(e[0].c)))),
      rel(body, sub(q, scale(d, slim(e[1].c)))),
    ],
    norm(p),
  );
}

// (Always on: a hose that was saved with the world is run again once the world is there.)
window.setInterval(step, 250);
