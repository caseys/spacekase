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
import { onceDown } from "./aloft";
import { type Dome } from "../sim/dome";
import {
  live,
  padGear,
  padAt,
  padSite,
  snap,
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
  appMode,
  browsing,
  othersFleet,
  renderT,
  simGen,
} from "./ctx";
import * as THREE from "three/webgpu";
import { propagate } from "../sim/kepler";
import { radioStatic } from "../audio/suit";
import { fmtDist } from "../ui/hud";
import { castaways, hasRaft } from "../world/castaways";
import { inflateNext } from "../render/raft";
import { online, type Crash } from "./online";
import { story } from "./story";
import {
  BODIES,
  spin,
  surfaceVelocity,
  pressureRatio,
  bodyPos,
} from "../sim/bodies";
import { send, showMsg } from "./simLink";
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
import { tremor } from "../render/tremor";
import { SEEN } from "../render/wreck";
import { pings } from "../audio/pings";
import { hurtOf, hurtPad } from "./padRepair";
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
import { MAX_HEIGHT, surfaceHeight } from "../terrain/height";
import { type Clash } from "../sim/crowd";
import { type Vessel } from "../world/store";
import { atBody, atWorld } from "../sim/axis";
/** What this needs of main.ts, handed in by wireSolid. */
export interface SolidHooks {
  alone: (f: () => Promise<void>) => Promise<void>;
  pauseWorld: () => Promise<void>;
  refit: (v: Vessel, say: string) => void;
  flownSide: (v: Vessel) => Side;
  setWarp: (i: number) => void;
}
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
    const open =
      !!p &&
      (welcome(
        o.key,
        name,
        o.news.shield,
        len(sub(at.r, s.r)) -
          span(craft, s) -
          span(o.craft, { stageIdx: stage }) -
          2,
        len(sub(at.v, s.v)),
      ) ||
        invited);
    out.push({
      key: o.key,
      open,
      name,
      craft: o.craft,
      look: { stageIdx: stage, mods: o.v.state.mods, lost: o.v.state.lost },
      linked: !!p,
      shield: o.news.shield,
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
        mass: c.segments.reduce((m, g) => m + g.dry, 0),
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
  showMsg(`${i.v.name} is broken in two`);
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
  const side = castaways(people, name, at, raft);
  if (!side) return;
  const who =
    people.length === 1 ? people[0].name : `${people.length} of the crew`;
  const s = side.s;
  const home =
    s.pf &&
    live.world.sites.find(
      (x) =>
        x.body === s.body &&
        len(sub(norm(x.dir), norm(s.pf!))) * BODIES[s.body].radius < HOME,
    );
  if (!home) {
    markWatch.near.add(live.loose(side).id);
    if (raft) blowUp();
  }
  const news = home
    ? `${who} got clear and walked home to ${home.name}`
    : `${who} got clear of ${name}: find ${side.name} in the list of ships`;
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
  showMsg(`${i.v.name} is destroyed: ${why}`);
  const t = snap!.t;
  const pose = live.pose(i, t);
  strand(
    i.v.name,
    [...(i.v.state.crew?.aboard ?? []), ...(i.v.state.crew?.out ?? [])],
    { t, ...pose },
    !!i.craft && hasRaft(i.craft, i.v.state.stageIdx),
  );
  const B = BODIES[pose.body];
  const a = spin(B, t);
  const parts = fleet.take(i.v.id);
  const there = vec(add(sub(bodyPos(B, t), renderFocus), pose.r));
  const fuel = i.v.state.prop.reduce((x, y) => x + y, 0);
  const air = !!B.atmosphere && pressureRatio(B, len(pose.r) - B.radius) > 0.01;
  if (pose.body === snap!.body) {
    blastFrom(there, fuel, air);
    const from = sub(pose.r, snap!.r);
    tremor.blast(vec(from), fuel, air);
    if (!air) pings(len(from));
  }
  const at = {
    id: i.v.id,
    t,
    body: B.id,
    r: pose.r,
    v: pose.v,
    fuel,
  };
  if (!parts) return online?.crashed({ ...at, ground: false });
  const h =
    len(pose.r) -
    B.radius -
    surfaceHeight(B.id, norm(atBody(B, t, pose.r)), B.radius);
  // High up it is on its orbit still, and so are its pieces; low down they are left to the ground and the fire.
  if (h > 5000) {
    online?.crashed({ ...at, ground: false });
    return shedParts(
      i,
      parts.flatMap((m, n) => (m ? [n] : [])),
    );
  }
  wreck.explode(
    t,
    parts.filter(Boolean),
    atBody(B, t, pose.r),
    atBody(B, t, sub(pose.v, surfaceVelocity(B, pose.r))),
    h < 30,
    fuel,
    air,
    B.id,
    B.radius,
    a,
    sub(bodyPos(B, t), renderFocus),
    h < 30 ? len(sub(pose.v, surfaceVelocity(B, pose.r))) : 0,
  );
  blastAround(B.id, atBody(B, t, pose.r), h, fuel);
  online?.crashed({ ...at, ground: h < 30 });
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
/**
 * A ship of another player's has gone up, as their game tells: seen, heard and felt as far as it reaches, with its own
 * parts if it was near enough to be drawn. Nothing of one's own breaks by it: it is only their word.
 */
export function theirCrash(c: Crash, key: string, name: string) {
  const s = snap;
  if (!s || appMode !== "flight" || browsing || s.body !== c.body) return;
  const B = BODIES[c.body];
  const t = renderT;
  const low =
    len(c.r) - B.radius <
    Math.max(B.atmosphere?.top ?? 0, MAX_HEIGHT[B.id] + 1000);
  if (!low && Math.abs(t - c.t) > CLOCKS) return;
  const fixed = atBody(B, c.t, c.r);
  const at = (t: number) =>
    low ? atWorld(B, t, fixed) : propagate(c.r, c.v, t - c.t, B.mu).r;
  const scene = () =>
    new THREE.Vector3(
      ...add(sub(bodyPos(B, renderT), renderFocus), at(renderT)),
    );
  const there = scene();
  const far = there.length();
  if (far > NOTICED) return;
  const up = len(c.r) - B.radius;
  const air = !!B.atmosphere && pressureRatio(B, up) > 0.01;
  showMsg(`${name} is destroyed, ${fmtDist(far)} away`);
  wreck.flash(scene, c.fuel);
  // (Farther off its fire would be a speck, and would take the place of one that burns near by.)
  if (low && far < SEEN)
    wreck.explode(
      t,
      looksOf(key),
      fixed,
      atBody(B, c.t, sub(c.v, surfaceVelocity(B, c.r))),
      c.ground,
      c.fuel,
      air,
      B.id,
      B.radius,
      spin(B, t),
      sub(bodyPos(B, t), renderFocus),
      0,
    );
  else if (c.ground && air) wreck.smoke(t, B.id, fixed, c.fuel);
  if (c.ground) front(B.id, fixed, c.fuel, 1);
  tremor.blast(there, c.fuel, air);
  blastFrom(there, c.fuel, air);
  if (far < CRACKLES) radioStatic(Math.min(1, 0.25 + 5_000 / far));
  if (air) rattle(sub(s.r, at(s.t)), c.fuel);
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
/** The front of a blast low down bends the grass. at: planet-fixed. */
function front(body: number, at: Vec3, fuel: number, near: 0 | 1) {
  const R = BODIES[body].radius;
  const d = norm(at);
  const big = Math.cbrt(Math.max(0, fuel));
  shockPush(
    scale(d, R + surfaceHeight(body, d, R)),
    35 + 2.4 * big,
    near,
    near * 1.7 * big,
  );
}

/**
 * Something went up low down: the front bends the grass and knocks trees over, what stands on the pad is blown away, and pad
 * and tower may break. at: planet-fixed. h: m over the ground there.
 */
export function blastAround(body: number, at: Vec3, h: number, fuel: number) {
  if (h > 60) return;
  const R = BODIES[body].radius;
  const d = norm(at);
  front(body, at, fuel, h < 30 ? 1 : 0);
  const s = padSite;
  if (s.body !== body) return;
  const [y, n, w] = toPad(s, d);
  if (y < 0.5 || Math.hypot(n, w) * R > 400) return;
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

/** A thud through the hull, a screech along it, or fire. Space carries nothing: only one's own hull, or air. from: from the ship flown; soft: it is earth that was struck, which gives no sparks. */
let screeched = 0;
export function meet(c: Clash, from: Vec3, soft = false) {
  const s = snap!;
  const air =
    !!BODIES[s.body].atmosphere && len(s.r) - BODIES[s.body].radius < 40_000;
  // The sparks are kept about the middle of the ship, the sim counts from its bottom.
  const mid = sub(
    from,
    qRotate(s.q, [0, (craft.top[s.stageIdx] - baseOf(craft, s)) / 2, 0]),
  );
  const B = BODIES[s.body];
  const up = len(s.r) - B.radius;
  const thin = !air || pressureRatio(B, up) < 0.01;
  // In a vacuum the ship that comes apart shows its own fire (wreck.ts), but for others high up.
  if (c.kind !== "blast" ? !soft : !thin) sparks.add(c, mid);
  else if (!c.mine && up > 5000) sparks.bare(mid, c.fuel ?? 0);
  // (one's own is told by the ship itself. From the ship flown: the planet has moved on since the last picture.)
  if (c.kind === "blast" && !c.mine)
    tremor.blast(vec(from), c.fuel ?? 0, !thin);
  // What touched the ship flown is heard with the rest of it; the others from where they are.
  if (c.mine) return c.kind === "blast" ? undefined : clashSound(c, air);
  const t = s.t;
  const there = add(sub(bodyPos(BODIES[s.body], t), renderFocus), s.r);
  if (c.kind === "blast")
    return blastFrom(vec(add(there, from)), c.fuel ?? 0, !thin);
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
    });
    if (c.speed > 3) {
      audio.play("debris_clatter", {
        bus: c.mine ? "ship" : "effects",
        route,
        gain: Math.min(1, c.speed / 10),
        delay: 0.08,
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
    });
  }
}
/** Called once by main.ts, where this code used to stand. */
export function wireSolid(hooks: SolidHooks) {
  ({ alone, pauseWorld, refit, flownSide, setWarp } = hooks);
}
