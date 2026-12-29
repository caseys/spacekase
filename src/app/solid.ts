/**
 * app/solid.ts: what ships being solid means on the page. (The collision bookkeeping itself is
 * src/world/solid.ts; this is main.ts's section of the same name, moved out.)
 *
 * What it is for: the sim is told of other players' ships near by (`theirShips`), and what a
 * collision does to a ship of one's own is carried out here: parts shed, a ship split in two or
 * wrecked, the sparks and the jolt of two hulls meeting (`meet`). The shield
 * is switched here too: `shieldUp`, `shieldRows`.
 *
 * What it owns: who has been welcomed, and the constant of reach.
 *
 * Who calls it: main.ts calls `wireSolid` where the section stood, handing in five functions
 * that are still in main.ts. The frame loop calls `meet`; the part menu shows
 * `shieldRows`; src/world/solid.ts is given `theirShips`, `shedParts` and the rest by main.ts.
 */
import { massOfShip } from "../sim/shipMass";
import { onceDown } from "./aloft";
import { type Dome } from "../sim/dome";
import {
  live,
  padGear,
  padAt,
  padSite,
  snap,
  splashes,
  partMenu,
  craft,
  others,
  fleet,
  debris,
  markWatch,
  wreck,
  renderFocus,
  sparks,
  setJolt,
  jolt,
  solid,
  appMode,
  browsing,
  othersFleet,
  renderT,
  simGen,
  cockpit,
  vr,
} from "./ctx";
import * as THREE from "three/webgpu";
import { propagate } from "../sim/kepler";
import { blowSpeed } from "../sim/blast";
import { airAt, carries, pushes } from "../sim/boom";
import { FUMES } from "../sim/limits";
import { radioStatic } from "../audio/suit";
import { fmtDist } from "../ui/hud";
import { castaways, hasRaft } from "../world/castaways";
import { inflateNext } from "../render/raft";
import { online, type Crash } from "./online";
import { story } from "./story";
import {
  BODIES,
  surfaceVelocity,
  pressureRatio,
  bodyPos,
  thinTo,
  GONE,
} from "../sim/bodies";
import { loaded, send, showMsg } from "./simLink";
import { isDebris } from "../world/debrisCaps";
import { debrisOf } from "../world/others";
import { ask, asked, dialogOpen } from "../ui/worlds";
import { type MenuRow } from "../ui/partMenu";
import { type Idle } from "../world/live";
import { len, sub, add, scale, qRotate, Vec3, norm } from "../sim/vec";
import {
  HOME as ISLAND,
  padBy,
  placed,
  toPad,
  type Site,
} from "../terrain/sites";
import { worldObjects } from "../plugins/worldObjects";
import { shockPush } from "../render/windPush";
import { blastStrength, tremor } from "../render/tremor";
import { SEEN, onOrbit } from "../render/wreck";
import { pings } from "../audio/pings";
import { hurtBuildings, hurtOf, hurtPad } from "./padRepair";
import { APART } from "../world/sites";
import { baseOf, type Side } from "../vessel/dock";
import { followed, snapApart } from "../vessel/weld";
import { audio } from "../audio/engine";
import { blastFrom } from "../audio/triggers";
import { Compiled } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import { type Snapshot } from "../sim/protocol";
import { type Theirs } from "../world/solid";
import { stretchAt } from "../world/course";
import { RocketView } from "../render/rocket";
import { surfaceHeight } from "../terrain/height";
import { type Clash } from "../sim/crowd";
import { type Vessel } from "../world/store";
import { atBody, atWorld } from "../sim/axis";
import { blowOf, chargeOf, crater } from "./craters";
/** What this needs of main.ts, handed in by wireSolid. */
export interface SolidHooks {
  alone: (f: () => Promise<void>) => Promise<void>;
  pauseWorld: () => Promise<void>;
  refit: (v: Vessel, say: string) => void;
  flownSide: (v: Vessel) => Side;
  setWarp: (i: number) => void;
  /** Everything saved, and to the title. */
  toTitle: () => void;
}
let toTitle: SolidHooks["toTitle"];
let alone: SolidHooks["alone"];
let pauseWorld: SolidHooks["pauseWorld"];
let refit: SolidHooks["refit"];
let flownSide: SolidHooks["flownSide"];
let setWarp: SolidHooks["setWarp"];

/** The shield of the ship being flown: as it says, else as the agency has it. */
export const shieldUp = () =>
  story?.shield() !== "none" &&
  (live.active?.shield ?? live.world.agency.shield ?? true);
/** Online only: with nobody else there, there is nothing to hold off. */
export function shieldRows(): MenuRow[] {
  const v = live.active;
  if (!online?.playing() || !v || story?.shield() === "none") return [];
  if (story?.shield() === "new") {
    return [
      {
        kind: "button",
        label: "Something new: switch it on",
        act: () => {
          partMenu.hide();
          story?.firstShield();
        },
      },
    ];
  }
  const all = live.world.agency.shield ?? true;
  return [
    {
      kind: "toggle",
      label: "Shield",
      on: shieldUp(),
      act: () => {
        const up = !shieldUp();
        if (up === all) delete v.shield;
        else v.shield = up;
        live.keep();
      },
    },
    {
      kind: "toggle",
      label: "Shield on everything of mine",
      on: all,
      act: () => {
        live.world.agency.shield = !all;
        live.keep();
      },
    },
  ];
}
/** m from a ship's middle to its farthest end, near enough. */
export const span = (c: Compiled, st: { stageIdx: number }) =>
  (c.top[st.stageIdx] - baseOf(c, st)) / 2 +
  Math.max(0, ...c.parts.map((p) => partDef(p.def).rTop));
/** Partners let in through the shield: reached it slowly, and not yet well away again. */
const welcomed = new Set<string>();
/** m between two bubbles at which the beacon opens a hole, and closes it, and m/s above which it doesn't. */
const WELCOME = 20;
const LEFT = 60;
const SLOWLY = 3;
function welcome(
  key: string,
  name: string,
  shield: boolean,
  gap: number,
  speed: number,
): boolean {
  if (!(shield || shieldUp()) || gap > LEFT) welcomed.delete(key);
  else if (!welcomed.has(key) && gap < WELCOME && speed < SLOWLY) {
    welcomed.add(key);
    audio.play("ui_ok", { bus: "ui" });
    showMsg(`Beacon: welcome. Opening the shield for ${name}: come in slowly`);
  }
  return welcomed.has(key);
}
/** m: the dome over a launch site takes in what is built there, never so far as to meet the next one (sites are APART). */
const domeOf = (site: Site) =>
  Math.max(150, Math.min(APART / 2 - 10, placed(site).reach));
const middleOf = (site: Site): Vec3 => {
  const p = placed(site);
  return scale(p.up, BODIES[p.body].radius + p.ground);
};
/** Other agencies' domes near enough to run into. A partner who comes slowly is let through, as with a ship. */
export function theirDomes(s: Snapshot): Dome[] {
  const B = BODIES[s.body];
  const out: Dome[] = [];
  for (const site of others.sites.values()) {
    const agency = others.agencies.get(site.agency);
    if (site.body !== s.body || !agency?.shield) continue;
    const r = domeOf(site),
      at = middleOf(site);
    const now = atWorld(B, s.t, at);
    const gap = len(sub(s.r, now)) - r - span(craft, s) - 2;
    if (gap > SOLID_REACH) continue;
    if (
      online?.together(site.agency) &&
      welcome(
        `dome ${site.id}`,
        `${agency.name}'s base`,
        true,
        gap,
        len(sub(s.v, surfaceVelocity(B, s.r))),
      )
    )
      continue;
    out.push({ id: site.id, body: s.body, at, r });
  }
  return out;
}
/** The domes to draw: other agencies', and one's own, over the bases on this body. */
export function domeBubbles(
  s: Snapshot,
  t: number,
  bodyAt: Vec3,
): { at: Vec3; r: number; dome: true }[] {
  if (!online?.playing()) return [];
  const B = BODIES[s.body];
  const mine =
    story?.shield() !== "none" &&
    story?.shield() !== "new" &&
    (live.world.agency.shield ?? true)
      ? live.world.sites.filter((x) => x.id !== ISLAND.id)
      : [];
  const theirs = [...others.sites.values()].filter(
    (x) => others.agencies.get(x.agency)?.shield,
  );
  return [...mine, ...theirs]
    .filter((x) => x.body === s.body)
    .map((x) => ({
      at: add(bodyAt, atWorld(B, t, middleOf(x))),
      r: domeOf(x),
      dome: true as const,
    }))
    .filter((x) => len(sub(x.at, add(bodyAt, s.r))) - x.r < SOLID_REACH);
}
/** m: another player's ship this near is told to the sim. */
export const SOLID_REACH = 3000;
/** What may be that near and isn't known yet, though it may still come: by name. (The ship ridden in, or docked with, isn't told to the sim.) */
export function unknownNear(s: Snapshot): string[] {
  const from = add(bodyPos(BODIES[s.body], s.t), s.r);
  const ships = others
    .strangers(s.t, from, SOLID_REACH)
    .filter(
      (o) => !debrisOf(o) && !online?.dock.holds(o.key) && others.pose(o, s.t),
    );
  return [
    ...(online?.playing() && !online.others.whole
      ? ["the list of ships near by"]
      : []),
    ...ships.map((o) => `${o.news.name}, a ship near by`),
  ];
}
/** s that a loaded flight waits before the player is asked, and how often after that; and the most that counts at once (the page may have slept). */
const PATIENT = 5;
const AGAIN = 20;
const AWAKE = 1;
/** next: the s at which they are asked. box: the question that is open. */
const wait = {
  gen: -1,
  at: 0,
  s: 0,
  next: PATIENT,
  box: null as typeof asked,
};
/** A state of the flight has come, drawn or not: one that was loaded goes on once the sim has been told what is near; one that stands, all it may stand on. */
export function meetNear(s: Snapshot) {
  const w = wait;
  const first = w.gen !== s.gen;
  const done = loaded.gen !== s.gen || solid.met || appMode !== "flight";
  if (done || first) {
    const { box } = w;
    w.box = null;
    if (box && box === asked) box.pick(0); // (nothing to choose any more)
  }
  if (done) return;
  const now = performance.now();
  if (first) Object.assign(w, { gen: s.gen, at: now, s: 0, next: PATIENT });
  if (!first && !loaded.stands) return; // (it was told what is known; the rest as frames are drawn)
  w.s += Math.min(AWAKE, (now - w.at) / 1000);
  w.at = now;
  try {
    solid.update(craft, s);
  } catch (e) {
    console.error("What is near can't be told: the flight goes on without", e);
    solid.met = true;
    return send({
      type: "near",
      list: [],
      up: shieldUp(),
      domes: [],
      all: true,
    });
  }
  if (!solid.met && !dialogOpen() && w.s >= w.next) void askNear(s);
}
/** It takes long. Closed, it goes on waiting, and asks again later. */
async function askNear(s: Snapshot) {
  const w = wait;
  const what = unknownNear(s).join(" and ") || "what is near the ship";
  console.warn(`Waiting for ${what}: the flight starts once it is here`);
  const choice = ask(
    `Waiting for ${what}`,
    "Your ship may stand on it, and could fall if you go on without it.",
    ["Keep waiting", "Go on without it", "Title"],
  );
  w.box = asked;
  const n = await choice;
  if (w.gen !== s.gen) return; // (that flight is over)
  w.box = null;
  w.next = w.s + AGAIN;
  if (n === 2) return toTitle();
  if (n !== 1 || loaded.gen !== snap?.gen || solid.met) return;
  console.warn(`Went on without ${unknownNear(snap).join(" and ")}`);
  solid.goOn(craft, snap);
}
/** Another's player has dropped out of it. Not while a docking with it is under way, which has its own say. */
export const droppedOut = (o: {
  key: string;
  news: { a: string; id: string };
}) =>
  !!online?.together(o.news.a) &&
  online.dock.coming !== o.key &&
  !online.dock.expects(o.key) &&
  !online.dock.holds(o.key) &&
  online.away(o.news.a, o.news.id);
export function theirShips(s: Snapshot): Theirs[] {
  const out: Theirs[] = story?.solid(s) ?? [];
  for (const o of others.idle.values()) {
    if (o.dist > SOLID_REACH || !o.craft || online?.dock.holds(o.key)) continue;
    const close = online?.together(o.news.a)
      ? online.closeOf(o.news.a, o.news.id)
      : null;
    const p = close?.at(s.t) ?? null;
    const seen = p ? null : others.seen(o, s.t);
    const at = p ?? (seen?.is === "here" ? seen : null);
    if (at?.body !== s.body || !others.pose(o, s.t)) continue;
    const stage = Math.max(
      0,
      Math.min(o.craft.top.length - 1, Math.floor(at.stage) || 0),
    ); // their word for it
    const course = o.news.course;
    const landed = p
      ? !!close!.last?.landed
      : course.stretches[stretchAt(course, s.t)]?.on === "ground";
    const w = p && close!.last ? close!.last.w : ([0, 0, 0] as Vec3);
    const name = o.relic
      ? o.news.name
      : `${others.agencyOf(o)?.name ?? "another agency"}'s ship`;
    // A yes to docking opens it from as far off as they like; and whoever undocks is still inside.
    const invited =
      online?.dock.coming === o.key || !!online?.dock.expects(o.key);
    if (invited) welcomed.add(o.key);
    // (no hole in the bubble of one whose player has dropped out)
    const open =
      !!p &&
      !droppedOut(o) &&
      ((!debrisOf(o) &&
        welcome(
          o.key,
          name,
          o.news.shield,
          len(sub(at.r, s.r)) -
            span(craft, s) -
            span(o.craft, { stageIdx: stage }) -
            2,
          len(sub(at.v, s.v)),
        )) ||
        invited);
    out.push({
      key: o.key,
      open,
      name,
      craft: o.craft,
      look: { stageIdx: stage, mods: o.v.state.mods, lost: o.v.state.lost },
      linked: !!p,
      shield: o.news.shield,
      safe: !!p && !!online?.unharmed(o.news.a),
      asks: !!p && !!online?.harmAsked(),
      mass: p ? online?.massOf(o.news.a) || undefined : undefined,
      pose: {
        t: s.t,
        body: at.body,
        r: at.r,
        v: at.v,
        q: at.q,
        w,
        landed,
        thrusting: !!p && p.throttle > 0,
        throttle: p ? p.throttle : 0,
      },
      ...(o.relic?.hulls ? { hulls: o.relic.hulls } : {}),
    });
  }
  return out;
}
/** Parts of a ship nobody flies, loose from it: they fly on as any debris does. From its drawing, if it is near enough to have one. */
export function shedParts(i: Idle, list: number[]) {
  const meshes = fleet.take(i.v.id);
  const c = i.craft;
  if (!meshes || !c || !snap) return;
  const pose = live.pose(i, snap.t);
  const k = i.v.state.stageIdx;
  const base = baseOf(c, i.v.state);
  const view = {
    tearOff: (n: number) => {
      const m = meshes[n];
      if (!m?.visible) return null;
      m.visible = false;
      const o = m.clone(true);
      o.visible = true;
      return o;
    },
  } as unknown as RocketView;
  for (const n of list) {
    debris.tear(
      {
        r: pose.r,
        v: pose.v,
        q: pose.q,
        nose: qRotate(pose.q, [0, 1, 0]),
        base,
        k,
        c,
        view,
        len: c.top[k] - base,
        radius: Math.sqrt(c.area[k] / Math.PI),
        mass: massOfShip(c, i.v.state, new Set(i.v.state.lost)).m,
      },
      n,
    );
  }
}
/** One nobody is flying has broken in two: two ships from now on. */
export function splitIdle(i: Idle, part: number) {
  const craft = live.craftOf(i.v);
  const two =
    craft &&
    i.craft &&
    snapApart({ name: i.v.name, craft, c: i.craft, s: i.v.state }, part);
  if (!two) return;
  live.refit(i.v, two.rest);
  markWatch.near.add(live.loose(two.piece).id);
  if (!isDebris(i.v)) showMsg(`${i.v.name} is broken in two`);
}
/** The same for the ship being flown, which goes on as the half with the crew. */
export function splitFlown(part: number) {
  return alone(async () => {
    await pauseWorld();
    const v = live.active;
    const two = v && snap && snapApart(flownSide(v), part);
    if (!v || !two) return setWarp(0);
    const { safe } = v;
    const told = snap?.message ?? "";
    const { kept, other } = followed(two);
    live.refit(v, kept);
    const piece = live.loose(other).id;
    if (safe) v.safe = { ...safe, pieces: [...(safe.pieces ?? []), piece] }; // put back, it is whole again
    markWatch.near.add(piece);
    // (what else broke has been said with it)
    refit(v, told.includes("broken in two") ? told : "Broken in two");
    void live.save();
  });
}
/**
 * A ship is destroyed with people in or round it: they are thrown clear, and their beacon is a ship from now on. By
 * one of one's own bases they are simply home.
 */
export function strand(
  name: string,
  people: Parameters<typeof castaways>[0],
  at: Parameters<typeof castaways>[2],
  raft = false,
) {
  const { side, out } = castaways(people, name, at, raft);
  if (!side && !out.length) return;
  const who =
    people.length === 1 ? people[0].name : `${people.length} of the crew`;
  const body = BODIES[at.body];
  const pf = side ? side.s.pf : out[0].mode === "free" ? undefined : out[0].pf;
  const home =
    pf &&
    live.world.sites.find(
      (x) =>
        x.body === body.id &&
        len(sub(norm(x.dir), norm(pf))) * body.radius < HOME,
    );
  if (!home) {
    if (side) {
      markWatch.near.add(live.loose(side, false).id); // (people: never debris)
      blowUp();
    }
    for (const o of out) markWatch.near.add(live.onOwn(o, at.t).id);
  }
  const news = home
    ? `${who} got clear and walked home to ${home.name}`
    : `${who} got clear of ${name}: find ${side ? side.name : "them"} in the list of ships`;
  // After what is said of the ship itself, and once they are down.
  onceDown(4000, () => showMsg(news));
}
/** The raft comes clear of the wreck and fills, with a wheeze and a squeak, felt through the suits in space. */
function blowUp() {
  inflateNext();
  const say = (id: string, delay: number, rate: number, gain: number) =>
    audio.play(id, { bus: "effects", route: "hull", delay, rate, gain });
  say("pod_inflate", 2.2, 1.7, 0.7);
  say("rcs_puff", 3.6, 0.5, 0.6);
  say("hull_creak", 4.4, 2.3, 0.7);
  say("rcs_puff", 5.7, 0.7, 0.5);
  say("hull_creak", 6.4, 2.8, 0.6);
  say("pod_bounce", 7.3, 1.3, 0.8);
}
/** m from a base within which they walk home. */
const HOME = 2000;
/** One of one's own was run into and is gone: it comes apart where it was, with the noise of it. */
export function wreckShip(i: Idle, why: string) {
  if (!isDebris(i.v)) showMsg(`${i.v.name} is destroyed: ${why}`);
  const t = snap!.t;
  const pose = live.pose(i, t);
  strand(
    i.v.name,
    [...(i.v.state.crew?.aboard ?? []), ...(i.v.state.crew?.out ?? [])],
    { t, ...pose },
    !!i.craft && hasRaft(i.craft, i.v.state.stageIdx),
  );
  const B = BODIES[pose.body];
  const parts = fleet.take(i.v.id);
  const fixed = atBody(B, t, pose.r);
  const v = sub(pose.v, surfaceVelocity(B, pose.r));
  const what =
    i.craft &&
    blowOf(
      i.craft,
      i.v.state,
      massOfShip(i.craft, i.v.state, new Set(i.v.state.lost)).m,
      v,
      pose.q,
    );
  const kg = i.craft
    ? chargeOf(i.craft, i.v.state, i.v.state.rcsProp)
    : i.v.state.rcsProp;
  if (
    pose.body === snap!.body &&
    pressureRatio(B, len(pose.r) - B.radius) < 0.01
  )
    pings(len(sub(pose.r, snap!.r)));
  const h = len(pose.r) - B.radius - surfaceHeight(B.id, norm(fixed), B.radius);
  online?.crashed({
    id: i.v.id,
    t,
    body: B.id,
    r: pose.r,
    v: pose.v,
    fuel: kg,
    ground: !!parts && h < 30,
    ...(isDebris(i.v) && { debris: true as const }),
  });
  // High up it is on its orbit still, and so are its pieces; low down they are left to the ground and the fire.
  const low = h < 5000;
  const falls = !!parts && low;
  // (goUp places it by the time of the picture, in which an orbit goes on a hundred metres. With no parts to go by, the
  // fire is where it is told: from the middle of the ship, not its foot.)
  const long = i.craft
    ? i.craft.top[i.v.state.stageIdx] - baseOf(i.craft, i.v.state)
    : 0;
  const late = scale(pose.v, renderT - t);
  const middle = add(late, qRotate(pose.q, [0, long / 2, 0]));
  const drawn = atBody(B, renderT, add(pose.r, middle));
  if (falls && what) crater(B.id, fixed, atBody(B, t, v), h, what, i);
  goUp(
    {
      body: B.id,
      at: low ? fixed : drawn,
      v: atBody(B, t, v),
      kg,
      m: what?.mass,
      blow: blowSpeed(why),
      h,
      whose: "own",
    },
    { parts: () => (falls ? parts.filter(Boolean) : []) },
  );
  if (parts && !falls)
    shedParts(
      i,
      parts.flatMap((m, n) => (m ? [n] : [])),
    );
}

/** m from another player's crash within which anything of it is noticed, and its radio noise heard. */
const NOTICED = 2_000_000;
const CRACKLES = 500_000;
/** s their clock may be off one's own for a crash in orbit to be placed. */
const CLOCKS = 6 * 3600;
/** Copies of the parts of another player's ship, where they are drawn (none: it isn't). The ship itself goes when the server says so. */
const looksOf = (key: string) =>
  (othersFleet.take(key) ?? []).filter(Boolean).map((o) => {
    const c = o.clone(true);
    o.updateWorldMatrix(true, false);
    o.matrixWorld.decompose(c.position, c.quaternion, c.scale);
    return c;
  });
/** Something that goes up, whatever it was. */
interface GoesUp {
  body: number;
  /** Planet-fixed, m, and m/s over the ground. */
  at: Vec3;
  v?: Vec3;
  /** What of it goes off, kg of Kerolox (charge in sim/boom.ts), and what it weighed: on the ground its blow counts too. */
  kg: number;
  m?: number;
  /** m/s of the blow that did it, if it wasn't the ground it fell on. */
  blow?: number;
  /** m over what is under it, if whoever tells knows better than the bare ground: over a pad. */
  h?: number;
  /** Buildings and pads break only by one's own ships. "show": the story's, and what falls off a ship until it is the sim's. */
  whose: "own" | "theirs" | "show";
}
/** What whoever tells of it sees to itself (false), and what flies apart, in the scene. */
interface Shown {
  fire?: boolean;
  smokes?: boolean;
  sounds?: boolean;
  splash?: boolean;
  parts?: () => THREE.Object3D[];
}
/** ms (performance.now) when a ship last went up near enough to have the fire, of which there is one at a time. */
export let shipBurnt = -Infinity;
/**
 * The one way in for all that goes up: what follows is worked out here, by what it was and the air it is in, and not by who
 * tells of it. Its fire and smoke, the front over grass, trees and water, what breaks by it, the shake, the sound, and the
 * knock for whoever sits in a cabin near by. (What it does to ships and people is the sim's: Crowd.explode.)
 */
export function goUp(
  { body, at, v = [0, 0, 0], kg, m = 0, blow = 0, h, whose }: GoesUp,
  {
    fire = true,
    smokes = true,
    sounds = true,
    splash = true,
    parts = () => [],
  }: Shown = {},
) {
  const B = BODIES[body];
  const t = renderT;
  h ??= len(at) - B.radius - surfaceHeight(body, norm(at), B.radius);
  const ground = h < 30;
  const speed = ground ? len(v) : 0;
  const force = pushes(kg, m, Math.max(speed, blow));
  const air = airAt(B, at);
  const thick = air > 0.01;
  const middle = sub(bodyPos(B, t), renderFocus);
  const there = add(middle, atWorld(B, t, at));
  // (Farther off its fire would be a speck, and would take the place of one that burns near by.)
  if (fire && len(there) < SEEN) {
    if (whose !== "show") shipBurnt = performance.now();
    wreck.explode(
      t,
      parts(),
      at,
      v,
      ground,
      kg,
      air,
      body,
      B.radius,
      middle,
      speed,
      smokes,
    );
  } else if (fire && smokes && ground && thick) wreck.smoke(t, body, at, kg);
  if (h < 60) {
    if (splash && ground) splashes.blast(B, at, kg);
    front(body, at, kg, force, air, ground);
    if (whose === "own") breaks(body, at, force);
  }
  tremor.blast(vec(there), force, thick, kg);
  if (sounds) blastFrom(vec(there), kg, carries(force, "heard", air), thick);
  // Inside: a knock, its light in the windows, the radio crackling.
  const s = snap;
  if (s?.body !== body || s.mode === "destroyed") return;
  const mine = add(s.r, scale(s.v, t - s.t));
  const k = blastStrength(len(sub(at, atBody(B, t, mine))), force, thick);
  if (k < 0.03) return;
  vr?.blast(k);
  if (!cockpit.on) return;
  cockpit.blast(k);
  if (whose !== "theirs") radioStatic(k); // (theirs crackles from farther off: theirCrash)
}
/**
 * A ship of another player's has gone up, as their game tells: seen, heard and felt as far as it reaches, with its own
 * parts if it was near enough to be drawn. Nothing of one's own breaks by it: it is only their word.
 */
export function theirCrash(c: Crash, key: string, name: string) {
  const s = snap;
  if (!s || appMode !== "flight" || browsing || s.body !== c.body) return;
  const B = BODIES[c.body];
  const t = renderT;
  // On its orbit it has flown on since, and is where it would be by now; else it is where it was over the ground.
  const fixed = atBody(B, c.t, c.r);
  const flown = onOrbit(B, fixed) && propagate(c.r, c.v, t - c.t, B.mu);
  if (flown && Math.abs(t - c.t) > CLOCKS) return;
  const now = flown && onOrbit(B, atBody(B, t, flown.r)) ? { ...flown, t } : c;
  const at = atBody(B, now.t, now.r);
  const v = atBody(B, now.t, sub(now.v, surfaceVelocity(B, now.r)));
  const there = add(sub(bodyPos(B, t), renderFocus), atWorld(B, t, at));
  const far = len(there);
  if (far > NOTICED) return;
  const up = len(c.r) - B.radius;
  const air = !!B.atmosphere && pressureRatio(B, up) > 0.01;
  if (!c.debris) showMsg(`${name} is destroyed, ${fmtDist(far)} away`);
  wreck.flash(t, B, at, v, c.fuel);
  goUp(
    {
      body: c.body,
      at,
      v,
      kg: c.fuel,
      h: c.ground ? 0 : undefined,
      whose: "theirs",
    },
    { parts: () => looksOf(key) },
  );
  if (far < CRACKLES) radioStatic(Math.min(1, 0.25 + 5_000 / far));
  if (air) rattle(sub(s.r, atWorld(B, s.t, at)), c.fuel);
}
/** The front of a blast through air reaches the ship flown: a push, and rough air behind it. from: the ship, from where it went off. */
function rattle(from: Vec3, fuel: number) {
  const far = Math.max(50, len(from));
  const gen = simGen;
  const push = Math.min(3, (25 * Math.cbrt(fuel)) / far);
  if (push < 0.05) return;
  const jolt = (k: number, after: number) =>
    setTimeout(
      () => {
        const s = snap;
        if (!s || gen !== simGen || s.mode !== "flight" || s.ground) return;
        const B = BODIES[s.body];
        if (s.effWarp !== 1 || pressureRatio(B, len(s.r) - B.radius) < 0.01)
          return;
        const dv = push * k * Math.min(1, Math.sqrt(3000 / s.mass));
        const turn = () => (Math.random() - 0.5) * 0.06 * dv;
        send({
          type: "hit",
          dv: scale(norm(from), dv),
          dw: [turn(), turn(), turn()],
          speed: 0,
          lost: [],
          dent: false,
          destroy: false,
        });
      },
      (far / 340 + after) * 1000,
    );
  jolt(1, 0);
  for (const [k, after] of [
    [-0.5, 0.25],
    [0.35, 0.6],
    [-0.25, 1],
    [0.15, 1.5],
  ])
    jolt(k, after);
}
/** The front of a blast low down bends the grass and knocks trees over. at: planet-fixed; near: it was on the ground, or all but. */
function front(
  body: number,
  at: Vec3,
  kg: number,
  force: number,
  air: number,
  near: boolean,
) {
  const R = BODIES[body].radius;
  const d = norm(at);
  const burns = near && kg > FUMES;
  shockPush(
    scale(d, R + surfaceHeight(body, d, R)),
    carries(force, "grass", air),
    burns ? 35 + 2.4 * Math.cbrt(kg) : 0,
    near ? carries(force, "trees", air) : 0,
  );
}

/** What breaks by a blast low down: what stands on the pad is blown away, and pad, tower and buildings may be hurt. at: planet-fixed. fuel: what it pushes with, kg of Kerolox. */
function breaks(body: number, at: Vec3, fuel: number) {
  const R = BODIES[body].radius;
  const d = norm(at);
  const s = padSite;
  if (s.body !== body) return;
  const [y, n, w] = toPad(s, d);
  if (y < 0.5) return;
  hurtBuildings(s, n * R, -w * R, len(at) - R - s.ground, fuel);
  if (Math.hypot(n, w) * R > 400) return;
  const up = len(at) - R - s.deck;
  worldObjects.high =
    s.pad.level >= 2 && s.pad.heavy !== "ring" ? s.pad.raise : 0;
  worldObjects.g = BODIES[body].mu / (R * R);
  worldObjects.blast([-w * R, n * R, Math.max(0, up)], fuel);
  const it = padBy(s, at);
  const [, x, z] = toPad(it, d);
  const high = len(at) - R - it.deck;
  if (
    hurtPad(it, fuel, Math.hypot(x * R, z * R, high), snap!.t) &&
    it === padAt
  )
    wreck.fling(padGear.damage(hurtOf(it)?.tower ?? 0));
}

/** Wreckage on a damaged pad stays there until the pad is repaired. at: planet-fixed. */
export function onHurtPad(body: number, at: Vec3) {
  const s = padBy(padSite, at);
  if (s.body !== body || !hurtOf(s)) return false;
  const [y, n, w] = toPad(s, norm(at));
  const R = BODIES[body].radius;
  const far = s.pad.half + 2;
  return y > 0 && Math.abs(n) * R < far && Math.abs(w) * R < far;
}

/** A thud through the hull, or a screech along it. Space carries nothing: only one's own hull, or air. from: from the ship flown; soft: it is earth that was struck, which gives no sparks. */
let screeched = 0;
export function meet(c: Clash, from: Vec3, soft = false) {
  if (c.kind === "blast") return; // (the ship that went up tells it itself: goUp)
  const s = snap!;
  const air =
    !!BODIES[s.body].atmosphere &&
    len(s.r) - BODIES[s.body].radius < thinTo(BODIES[s.body], GONE);
  // The sparks are kept about the middle of the ship, the sim counts from its bottom.
  const mid = sub(
    from,
    qRotate(s.q, [0, (craft.top[s.stageIdx] - baseOf(craft, s)) / 2, 0]),
  );
  if (!soft) sparks.add(c, mid);
  // What touched the ship flown is heard with the rest of it; the others from where they are.
  if (c.mine) return clashSound(c, air);
  const t = s.t;
  const there = add(sub(bodyPos(BODIES[s.body], t), renderFocus), s.r);
  audio.from(audio.toward(vec(add(there, from))), () => clashSound(c, air));
}
const vec = ([x, y, z]: Vec3) => ({ x, y, z });
function clashSound(c: Clash, air: boolean) {
  if (c.kind === "vent") {
    if (c.speed === 2) return; // (boil-off is silent)
    if (performance.now() - screeched > 900) {
      screeched = performance.now();
      audio.play("fire_whoosh", {
        bus: "effects",
        route: "hull",
        gain: 0.3,
        rate: 1.8,
        event: true,
      });
    }
    return;
  }
  if (!c.mine && !air) return;
  const route = c.mine ? "hull" : "ext";
  if (c.kind === "thud") {
    audio.play(c.speed > 4 ? "land_hard" : "hull_clank", {
      bus: c.mine ? "ship" : "effects",
      route,
      gain: Math.min(1.2, 0.25 + c.speed / 6),
      rate: c.speed > 4 ? 0.8 : 1.1 - Math.min(0.3, c.speed / 10),
      event: true,
    });
    if (c.speed > 3) {
      audio.play("debris_clatter", {
        bus: c.mine ? "ship" : "effects",
        route,
        gain: Math.min(1, c.speed / 10),
        delay: 0.08,
        event: true,
      });
    }
    setJolt(Math.max(jolt, c.mine ? Math.min(0.8, c.speed / 12) : 0));
  } else if (performance.now() - screeched > 350) {
    screeched = performance.now();
    audio.play("hull_creak", {
      bus: c.mine ? "ship" : "effects",
      route,
      gain: Math.min(1, 0.3 + c.speed / 8),
      rate: 1.6 + Math.random() * 0.5,
      event: true,
    });
  }
}
/** Called once by main.ts, where this code used to stand. */
export function wireSolid(hooks: SolidHooks) {
  ({ alone, pauseWorld, refit, flownSide, setWarp, toTitle } = hooks);
}
