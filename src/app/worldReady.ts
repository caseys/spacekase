/**
 * Everything that can be seen round a world, and from inside the ship, is built before the player is there. What of it is asked
 * for ahead, as a flight goes on; and where something is still missing at a change point (another sphere of influence, whatever
 * brought them there, or the way into the cabin) the flight stands still behind "Loading shaders" until it is there.
 */
import type * as THREE from "three/webgpu";
import {
  auroras,
  cityLayer,
  gasGiants,
  patches,
  planned,
  renderer,
  rings,
  rocket,
  scene,
  sky,
  snap,
  stayInside,
  suns,
  target,
  terrains,
  vr,
  vrSky,
} from "./ctx";
import type { Frame } from "./framePose";
import { showLoading } from "./inOut";
import { groundAimed } from "./othersView";
import { hold } from "./simLink";
import { inside } from "./viewState";
import {
  type Ahead,
  type Early,
  type EarlyThing,
  NOTHING,
} from "../render/ahead";
import { QuadTerrain } from "../render/terrain";
import { vrStep } from "../render/vrLog";
import { VR_LOOKS } from "../render/vrPrefs";
import { BODIES, bodyPos, spin, TELLUS, WORLDS } from "../sim/bodies";
import { inUse } from "../quality";
import { len, sub, type Vec3 } from "../sim/vec";
import { sayShaders } from "../title/front";
import { hasGround } from "../world/sites";

/** Radius over distance: what looks smaller is not drawn. */
export const SPECK = 0.0005;
export function terrainOf(i: number): QuadTerrain {
  let t = terrains.get(i);
  if (!t) {
    terrains.set(i, (t = new QuadTerrain(BODIES[i], renderer)));
    scene.add(t.group);
  }
  return t;
}

// ---- Ahead, as the flight goes on ----
/**
 * Low and Standard, on the page as in a headset, have nothing built while they play (2026-12-28): all of a world waits for
 * the screen as they come to it. From Medium up it is built on the way there.
 */
const playsOnly = () => (vr?.on ? VR_LOOKS[vr.taken] : inUse().mode) === "low";
/** What has the shaders of worlds not come to yet built, and what it is told of besides them. */
let early: Early | null = null;
let others: EarlyThing[] = [];
export function startEarly(e: Early, more: THREE.Object3D[]) {
  early = e;
  others = more.map((o) => ({ key: o, make: () => [o] }));
}
/**
 * The worlds they are on the way to: the next one on the path, now or as planned, and the one aimed at; with no such path, what
 * that one goes round, for it is passed first. They stay so till others have been for SURE.
 */
let nextWorlds: number[] = [];
let maybe: number[] = [];
let maybeFrom = 0;
/** ms. */
const SURE = 2000;
/** close: one whose ground would be drawn by now, were it built. */
export function lookAhead(
  s: NonNullable<typeof snap>,
  now: number,
  close: number | null,
) {
  const other = (b: number | null | undefined): b is number =>
    b != null && b !== s.body && b !== TELLUS.id;
  const world = (b: number | null | undefined): b is number =>
    other(b) && !BODIES[b].star;
  const on = [...patches, ...planned].find((p) => world(p.body));
  const aimed = groundAimed()?.body ?? target;
  const round = aimed === null ? null : BODIES[aimed].parent;
  const first = on?.body ?? (world(round) ? round : null);
  const to = [...new Set([close, first, aimed])].filter(other);
  if (to.join() !== maybe.join()) [maybe, maybeFrom] = [to, now];
  // (In time warp the way there is short.)
  const left = on ? Math.max(0, on.t0 - s.t) / s.effWarp : Infinity;
  if (maybe.length && now - maybeFrom > Math.min(SURE, left * 100))
    nextWorlds = maybe;
  // (Paused, there is all the time there is.)
  if (early) early.left = left >= 0 ? left : Infinity;
}
/** The ground of the world they are at, if it was not ready as they came to it, and of those ahead, a little at a time. */
/** at: that one; near: the one drawn with its ground. */
export function groundAhead(
  at: number,
  near: number,
  t: number,
  rel: Frame["rel"],
) {
  if (!early) return;
  const { left } = early;
  if (at === near && at !== TELLUS.id && !groundWaits(at))
    terrainOf(at).arrive();
  // (Low over a world that isn't built, in one shared with others, no screen comes up: there it still is, or they'd fly blind.)
  const due = playsOnly() ? (host.shared() ? [at] : []) : [at, ...nextWorlds];
  for (const id of new Set(due)) {
    if (id === near || id === TELLUS.id) continue;
    if (gasGiants.has(id) || !hasGround(id)) continue;
    early.left = id === at ? 0 : left;
    const look = early.turn();
    if (look === null) continue;
    const there = terrains.has(id);
    const b = BODIES[id];
    const more = terrainOf(id).ahead(look, rel(bodyPos(b, t)), spin(b, t));
    if (more || !there) {
      early.took();
      break;
    }
  }
  early.left = left;
}
/** Of what can be seen from afar, the worlds on the way first, then the nearest: those that are not yet a speck, but may soon be. */
const SOON = SPECK / 20;
/** draw: the picture. */
export function drawEarly(camWorld: Vec3, t: number, draw: () => void) {
  if (!early || playsOnly()) return draw();
  early.picture((had) => {
    const first = others.find((x) => !had(x.key));
    if (first) return first;
    let best: (typeof WORLDS)[number] | null = null;
    let most = SOON;
    for (const b of WORLDS) {
      if (had(b)) continue;
      const far = len(sub(bodyPos(b, t), camWorld));
      const s = nextWorlds.includes(b.id) ? Infinity : b.radius / far;
      if (s > most) [most, best] = [s, b];
    }
    const b = best;
    return b && { key: b, make: () => seenFromAfar(b) };
  }, draw);
}
type World = (typeof WORLDS)[number];
function seenFromAfar(b: World) {
  if (b.atmosphere) sky.early(b);
  return partsOf(b);
}
function partsOf(b: World): THREE.Object3D[] {
  if (b.hole) return suns.early();
  const gas = gasGiants.get(b.id);
  return [
    ...(gas ? [gas.mesh] : []),
    ...rings.of(b),
    ...auroras.of(b),
    ...(b.atmosphere ? (vrSky?.early() ?? []) : []),
  ];
}

// ---- What is there ----
interface Host {
  shaders: Ahead;
  /** What the shaders go by: the page or a headset, and the level. */
  look(): string;
  /** A flight is there to be seen, and nothing else is being waited for. */
  playing(): boolean;
  /** Others are in this world too: its time goes on. */
  shared(): boolean;
  /** The next frames only have shaders built, till they are there (warmPending); and no longer. */
  build(on: boolean): void;
  /** For the log. */
  note(what: string): void;
}
let host: Host;
export const wireReady = (h: Host) => (host = h);

/** The worlds of which everything is built, each with the look it is built for. */
const built = new Map<number, string>();
/** The kinds of cabin that are, since this flight began, each with its look. */
const cabins = new Set<string>();
const cabinNow = () => `${rocket.cabinDef()} ${host.look()}`;
const solid = (id: number) => !gasGiants.has(id) && hasGround(id);
export function isBuilt(id: number): boolean {
  const look = host.look();
  if (built.get(id) === look) return true;
  if (host.shaders.coming) return false;
  if (nothingMissing(id)) {
    built.set(id, look);
    return true;
  }
  if (early?.look !== look) return false;
  // (All that was asked for ahead has come.)
  if (id === TELLUS.id || !early.had(BODIES[id])) return false;
  if (solid(id) && !terrains.get(id)?.whole(look)) return false;
  built.set(id, look);
  return true;
}
/** One that readyWorld() has built, until they are there, or for GRACE. */
let readied: { id: number; at: number } | null = null;
/** ms. */
const GRACE = 60_000;
/** Its ground is kept, however far off it is. */
export const staysFor = (id: number) =>
  nextWorlds.includes(id) || job?.id === id || readied?.id === id;
/** Its ground is let go of, far off, and its shaders with it. */
export const forgetWorld = (id: number) => void built.delete(id);
export const cabinMissing = () => inside() && !cabins.has(cabinNow());
/** They are in the cabin, or are put there as soon as the flight begins. */
export const seesCabin = () => inside() || (stayInside && !!rocket.cabin());

/** Waited for just now. asked: by readyWorld(), for a world they are not at yet. */
let job: {
  id: number;
  asked: boolean;
  /** That were drawn since. */
  pictures: number;
  promise: Promise<void>;
  ok: () => void;
  no: (why: Error) => void;
} | null = null;
/** They have it: the screen goes with the next frame, so that whoever waited can move the ship first. */
let ends = false;
/** Something in the middle of a flight is waited for, and not a new flight. */
export const waitsReady = () => !!job;
/** The world that is to be there before the next picture. */
const wanted = () => job?.id ?? snap?.body ?? TELLUS.id;

/** The screen was only just asked for: what takes long begins once a picture had it. */
export const screenComes = () => !!job && job.pictures < 2;
/** They have come to a world whose ground isn't made yet: that waits for the screen, too. */
export const groundWaits = (id: number) =>
  !terrains.has(id) && id === snap?.body && comesFor(id);
/** A screen comes up for that world, where they are now. */
function comesFor(id: number) {
  if (job || !snap || !host.playing() || isBuilt(id)) return false;
  return !host.shared() || !tooLow();
}
const tooLow = () => {
  const B = BODIES[snap!.body];
  return len(snap!.r) - B.radius < Math.max(LOW, B.atmosphere?.top ?? 0);
};

function begin(id: number, asked: boolean) {
  let ok = () => {};
  let no: (why: Error) => void = () => {};
  const promise = new Promise<void>((y, n) => ([ok, no] = [y, n]));
  promise.catch(() => {}); // (nobody may be waiting for it)
  job = { id, asked, pictures: 0, promise, ok, no };
  ends = false;
  if (!host.shared()) hold(true, "shaders");
  showLoading(true);
  sayShaders(0);
  if (vr?.on) vr.holds ??= SAYS;
  host.build(true);
  return promise;
}
const SAYS = "Loading shaders";
function screenOff() {
  ends = false;
  hold(false, "shaders");
  showLoading(false);
  sayShaders(null);
  if (vr?.holds === SAYS) vr.holds = null;
}
/**
 * All that can be seen at that world is built, for the view they are in: at once if it is. Until then the flight stands still
 * behind "Loading shaders"; the ship is not moved. To be awaited before it is put there. It fails with what to tell the player.
 */
export async function readyWorld(id: number): Promise<void> {
  while (job && job.id !== id) await job.promise.catch(() => {});
  if (job) return job.promise;
  if (isBuilt(id)) return;
  if (!host.playing()) throw new Error("There is no flight to go there with");
  return begin(id, true);
}

/** m over a world, below which nobody is to fly blind: where the time can't stand still, no screen comes up there. */
const LOW = 10_000;
let told = "";
/** For the headset's log: the shaders there are, once all is there after another world, view or ship. */
let counted = "";
function countKept() {
  if (!vr?.on || !snap || job || !host.playing() || host.shaders.coming) return;
  const at = `${BODIES[snap.body].name}, ${inside() ? "inside" : "outside"}`;
  if (counted === `${snap.gen} ${at}`) return;
  counted = `${snap.gen} ${at}`;
  const { all, idle, dropped } = host.shaders.kept();
  const { memory } = performance as { memory?: { usedJSHeapSize: number } };
  vrStep(
    "shaders kept",
    `${all} at ${at}: ${all - idle} wanted, ${idle} not, ${dropped} dropped so far${memory ? `; the page's memory ${Math.round(memory.usedJSHeapSize / 1e6)} MB` : ""}`,
    true,
  );
}
/** Each frame of a flight, before anything is drawn. */
export function watchReady() {
  countKept();
  if (job) {
    job.pictures++;
    if (!ends) sayShaders(host.shaders.share);
    return;
  }
  if (ends) screenOff();
  if (!snap || !host.playing()) return;
  if (
    readied &&
    (readied.id === snap.body || performance.now() - readied.at > GRACE)
  )
    readied = null;
  const world = !isBuilt(snap.body);
  if (!world && !cabinMissing()) return void (told = "");
  const B = BODIES[snap.body];
  if (host.shared() && tooLow()) {
    const what = `${B.name}, ${world ? "not all of it built" : "the cabin not built"}: no screen so low in a shared world`;
    if (told !== what) host.note((told = what));
    return; // (it is built as they fly, and what isn't there is left out)
  }
  void begin(snap.body, false);
}
/** One of each thing a city is made of, for good, as with the ground (terrain.ts, stays): from afar there is none. */
let city: THREE.Object3D | null = null;
function cityOnes() {
  if (!city) {
    scene.add((city = cityLayer.warm()));
    city.traverse((o) => (o.visible = o === city || !("geometry" in o)));
  }
  const all: THREE.Object3D[] = [];
  city.traverse((o) => "geometry" in o && all.push(o));
  return all;
}
/** The world they are at; and where nothing is built ahead, the others that can be seen while they are there. */
function seenFrom(b: World, t: number): World[] {
  if (!playsOnly()) return [b];
  const here = bodyPos(b, t);
  const seen = (o: World) =>
    o.parent === b.id || o.radius / len(sub(bodyPos(o, t), here)) > SPECK / 2;
  return [b, ...WORLDS.filter((o) => o !== b && seen(o))];
}
/** What there is of all that, but for the ground. */
function besides(b: World, t: number) {
  const all = seenFrom(b, t).flatMap(partsOf);
  if (b.id === TELLUS.id) all.push(...cityOnes());
  if (playsOnly()) all.push(...others.flatMap((x) => x.make()));
  return new Set(all); // (the clouds one is among are every world's)
}
/** Which of it was built behind a screen, as what. */
const made = new WeakMap<THREE.Object3D, string>();
const madeAs = (o: THREE.Object3D) =>
  `${host.look()} ${[(o as THREE.Mesh).material]
    .flat()
    .map((m) => m?.uuid)
    .join()}`;
let asked: Iterable<THREE.Object3D> = [];
/** The same, to be drawn as nothing. */
function askBesides(b: World, t: number) {
  for (const o of seenFrom(b, t)) if (o.atmosphere) sky.early(o);
  return shown((asked = besides(b, t)));
}
/** A world with no ground of which there is nothing to build: no screen comes up for it. */
function nothingMissing(id: number) {
  if (solid(id) || !snap) return false;
  const b = BODIES[id];
  if (seenFrom(b, snap.t).some((o) => o.atmosphere && !sky.knows(o)))
    return false;
  return [...besides(b, snap.t)].every((o) => made.get(o) === madeAs(o));
}
/** What of the world waited for isn't built yet, a piece at a time. draw: the picture. */
export function worldAsks(t: number, rel: Frame["rel"], draw: () => void) {
  const id = wanted();
  if (isBuilt(id)) return [];
  const b = BODIES[id];
  const asks = [
    () => {
      const undo = askBesides(b, t);
      draw();
      undo();
    },
  ];
  if (solid(id))
    asks.push(
      ...terrainOf(id)
        .asks(host.look(), rel(bodyPos(b, t)), spin(b, t))
        .map((show) => () => {
          const undo = show();
          draw();
          undo();
        }),
    );
  return asks;
}
/** The same all at once: in a headset the whole scene is asked for together. */
export function withWorld(t: number, rel: Frame["rel"], ask: () => void) {
  const undo: (() => void)[] = [];
  const id = wanted();
  const b = BODIES[id];
  if (!isBuilt(id)) {
    undo.push(askBesides(b, t));
    if (solid(id))
      for (const show of terrainOf(id).asks(
        host.look(),
        rel(bodyPos(b, t)),
        spin(b, t),
      ))
        undo.push(show());
  }
  ask();
  for (const f of undo.reverse()) f();
}
/** Drawn as nothing, wherever they are. */
function shown(all: Iterable<THREE.Object3D>) {
  const was = [...all].map((o) => ({
    o,
    visible: o.visible,
    frustumCulled: o.frustumCulled,
    size: o.scale.clone(),
  }));
  for (const { o, visible } of was) {
    if (!visible) o.scale.multiplyScalar(NOTHING);
    o.visible = true;
    o.frustumCulled = false;
  }
  return () => {
    for (const { o, visible, frustumCulled, size } of was) {
      Object.assign(o, { visible, frustumCulled });
      o.scale.copy(size);
    }
  };
}
/** Everything asked for is there, and has been drawn once. */
export function readyDone() {
  const look = host.look();
  if (snap || job) built.set(wanted(), look);
  for (const o of asked) made.set(o, madeAs(o));
  asked = [];
  if (seesCabin()) cabins.add(cabinNow());
  if (!job) return;
  const { ok } = job;
  if (job.asked) readied = { id: job.id, at: performance.now() };
  job = null;
  ends = true;
  ok();
}
/** Another flight begins, with a loading screen of its own or none: nothing of the one before is waited for. */
export function dropWait() {
  cabins.clear();
  asked = [];
  if (!job && !ends) return;
  const was = job;
  job = null;
  ends = false;
  hold(false, "shaders");
  sayShaders(null);
  if (vr?.holds === SAYS) vr.holds = null;
  was?.no(new Error("Another flight has begun"));
}
/** It can't be built. True: whoever asked for that world is told, and the flight goes on where it is. */
export function readyFailed(why: string) {
  if (!job?.asked) return false;
  const { id, no } = job;
  forgetWorld(id);
  asked = [];
  job = null;
  host.shaders.failed = null;
  host.build(false);
  screenOff();
  no(new Error(`The shaders there can't be loaded: ${why}`));
  return true;
}
