/**
 * scene.ts: the scene's entry (the plan's 4.2): things a mod puts in the world, as data.
 *
 * What it is for: a mod that can't touch the page's three.js (a walled one) still dresses the world. It says what
 * should stand there (`scene`), in a list, each thing with a name of its own; the game builds, moves and removes them
 * to match. Nothing is sent a frame: a thing that turns or goes somewhere says so once ("turns at this rate", "goes
 * to this place at this pace") and the game runs it (src/plugins/worldObjects.ts).
 * What it owns: the check of the list, and what is built for each mod. A mod's things go when the value is taken back
 * or the mod is off (door.drop).
 *
 * A thing is a model from the mod's `models/` or a simple shape, in flight view, on the ship, on a part of it, on the
 * launch pad's deck or on the ground at a site. A model's own animations are played by name (`plays`), and its meshes
 * and materials take a tint, a picture or a glow (`looks`, on copies of the materials). Setting the list again with a thing as it was changes nothing: one that was moving goes on. A thing's place
 * is put back only when its `on`, `at`, `heading`, `pitch` or `roll` differ from what was said last.
 * The models are fetched as the mod starts, whatever it shows first, so that none holds up a frame of the flight.
 */
import * as THREE from "three/webgpu";
import { isNum } from "../plugins/registry";
import {
  worldObjects,
  type Place,
  type WorldObject,
} from "../plugins/worldObjects";
import { comesLater } from "../render/ahead";
import {
  clipsOfModel,
  loadFile,
  looseModels,
  modelOf,
  uploadPictures,
} from "../render/models";
import { northRaw } from "../sim/north";
import { cross, dot, len, norm, type Vec3 } from "../sim/vec";
import { sites } from "../terrain/sites";
import { awake } from "../waiting";
import { add } from "./door";
import { canvasOf, onPictures } from "./picture";
import { typedList, type Fits, type ValuesOf } from "./shape";
import type { Entry } from "./table";
import { onWall, wallRuns } from "./walled";

/** One thing in the scene. Distances in m, turns in radians, +Y up, as the model stands in its file. */
export interface Thing {
  /** Its own among this mod's things. */
  id: string;
  /** A simple shape, a metre across: box, sphere, cylinder or cone (base down). Or `model`, never both. */
  shape?: "box" | "sphere" | "cylinder" | "cone";
  /** The file name of a model of the mod's own: "hat.glb". */
  model?: string;
  /** For a shape: 0xRRGGBB. */
  color?: number;
  /** Times its size, or per axis (east-west, up, north-south). */
  scale?: number | [number, number, number];
  /**
   * What it stands on: the ship being flown, the deck of the launch pad it is at, a part of the ship flown (by index;
   * it moves with the part and goes with it, and `at` is in the part's own axes), or the ground at the middle of a
   * launch site or base (by id, as in ctx.world.sites; drawn within 20 km). Default the ship.
   */
  on?: "ship" | "pad" | { part: number } | { site: string };
  /** From the middle of `on`, m. */
  at?: { east?: number; north?: number; up?: number };
  /** Which way its +Z faces, clockwise from north; then nose up, and over to its right. */
  heading?: number;
  pitch?: number;
  roll?: number;
  /** Not seen, while true. */
  hidden?: boolean;
  /** It turns at this many radians a second. */
  turns?: { heading?: number; pitch?: number; roll?: number };
  /** It goes to this place (as `at`) at this pace, m/s, and stops there. */
  goes?: { east?: number; north?: number; up?: number; pace: number };
  /** Of a model: animations in its file, run by the game. Up to 4. Another clip blends in over a quarter second. */
  plays?: Clip | Clip[];
  /** Of a model: its meshes or materials, by name, looking otherwise. Up to 16. */
  looks?: Record<string, Look>;
}
export interface Clip {
  /** The animation's name in the .glb. */
  clip: string;
  /** -4 to 4, default 1. */
  speed?: number;
  /** Default true. */
  loop?: boolean;
  /** 0 to 1: held still there instead of playing. */
  at?: number;
}
export interface Look {
  /** 0xRRGGBB, over its own picture if it has one. */
  color?: number;
  /** The name of one of the mod's `pictures`. */
  picture?: string;
  /** How bright it shines by itself, 0 to 5. */
  glow?: number;
  hidden?: boolean;
}

const MOST = 64;
const SHAPES = ["box", "sphere", "cylinder", "cone"];
const FAR = 1e6;
/** m: a thing at a site is not drawn further off. */
const NEAR = 20_000;

const bad = (why: string): never => {
  throw new Error(why);
};
const must = (ok: boolean, why: string) => void (ok || bad(why));
const num = (v: unknown, what: string, far = FAR) =>
  must(
    v === undefined || (isNum(v) && Math.abs(v as number) <= far),
    `${what} must be a number`,
  );
const rec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function checkOn(on: unknown, what: string) {
  if (on === undefined || on === "ship" || on === "pad") return;
  const o = rec(on) ? on : {};
  if (o.part !== undefined && o.site === undefined)
    return must(
      Number.isInteger(o.part) && (o.part as number) >= 0,
      `${what}: a part is its index, 0 or more`,
    );
  must(
    o.part === undefined && typeof o.site === "string",
    `${what}: it stands on "ship", "pad", { part } or { site }`,
  );
  must(
    sites().some((s) => s.id === o.site),
    `${what}: there is no site "${String(o.site)}"`,
  );
}
function checkPlays(plays: unknown, what: string) {
  const list = [plays].flat() as Clip[];
  must(list.length <= 4, `${what}: plays is up to 4 clips`);
  for (const p of list) {
    must(
      rec(p) && typeof p.clip === "string",
      `${what}: plays names a clip each`,
    );
    must(
      p.speed === undefined || (isNum(p.speed) && Math.abs(p.speed) <= 4),
      `${what}: speed is -4 to 4`,
    );
    must(
      p.loop === undefined || typeof p.loop === "boolean",
      `${what}: loop is true or false`,
    );
    must(
      p.at === undefined || (isNum(p.at) && p.at >= 0 && p.at <= 1),
      `${what}: at is 0 to 1`,
    );
  }
  must(
    new Set(list.map((p) => p.clip)).size === list.length,
    `${what}: a clip is named twice`,
  );
}
function checkLooks(looks: unknown, what: string) {
  must(
    rec(looks) && Object.keys(looks).length <= 16,
    `${what}: looks is up to 16 names`,
  );
  for (const [name, l] of Object.entries(looks as Record<string, Look>)) {
    const of = `${what}: ${name}`;
    must(rec(l), `${of} is an object`);
    must(
      l.color === undefined ||
        (Number.isInteger(l.color) && l.color >= 0 && l.color <= 0xffffff),
      `${of}: color is 0xRRGGBB`,
    );
    must(
      l.picture === undefined ||
        (typeof l.picture === "string" && /^[\w-]{1,40}$/.test(l.picture)),
      `${of}: picture is a picture's name`,
    );
    must(
      l.glow === undefined || (isNum(l.glow) && l.glow >= 0 && l.glow <= 5),
      `${of}: glow is 0 to 5`,
    );
    must(
      l.hidden === undefined || typeof l.hidden === "boolean",
      `${of}: hidden is true or false`,
    );
  }
}

/** Refused unless every thing is well made. */
function check(things: unknown) {
  must(
    Array.isArray(things) && things.length <= MOST,
    `things must be a list of up to ${MOST}`,
  );
  const seen = new Set<string>();
  for (const t of things as Thing[]) {
    must(
      rec(t) && typeof t.id === "string" && /^[\w-]{1,40}$/.test(t.id),
      "A thing needs an id",
    );
    must(!seen.has(t.id), `"${t.id}" is used twice`);
    seen.add(t.id);
    const what = `"${t.id}"`;
    must(
      (t.shape === undefined) !== (t.model === undefined),
      `${what} is a shape or a model, one of them`,
    );
    must(
      t.shape === undefined || SHAPES.includes(t.shape),
      `${what}: a shape is ${SHAPES.join(", ")}`,
    );
    must(
      t.model === undefined ||
        (typeof t.model === "string" && /^[\w.-]{1,60}\.glb$/.test(t.model)),
      `${what}: a model is a .glb file name`,
    );
    must(
      t.color === undefined ||
        (Number.isInteger(t.color) && t.color >= 0 && t.color <= 0xffffff),
      `${what}: color is 0xRRGGBB`,
    );
    must(
      t.scale === undefined ||
        (isNum(t.scale)
          ? (t.scale as number) > 0
          : Array.isArray(t.scale) &&
            t.scale.length === 3 &&
            t.scale.every((x) => isNum(x) && x > 0)),
      `${what}: scale is a number above 0, or three`,
    );
    checkOn(t.on, what);
    must(
      t.model !== undefined || (t.plays === undefined && t.looks === undefined),
      `${what}: a shape has no plays or looks`,
    );
    if (t.plays !== undefined) checkPlays(t.plays, what);
    if (t.looks !== undefined) checkLooks(t.looks, what);
    must(
      t.hidden === undefined || typeof t.hidden === "boolean",
      `${what}: hidden is true or false`,
    );
    for (const k of ["heading", "pitch", "roll"] as const)
      num(t[k], `${what}: ${k}`);
    for (const k of ["at", "turns", "goes"] as const)
      must(t[k] === undefined || rec(t[k]), `${what}: ${k} is an object`);
    for (const k of ["east", "north", "up"] as const) {
      num(t.at?.[k], `${what}: at.${k}`);
      num(t.goes?.[k], `${what}: goes.${k}`);
    }
    for (const k of ["heading", "pitch", "roll"] as const)
      num(t.turns?.[k], `${what}: turns.${k}`, 100);
    must(
      !t.goes ||
        (isNum(t.goes.pace) && t.goes.pace >= 0 && t.goes.pace <= 10_000),
      `${what}: goes needs a pace, m/s`,
    );
  }
}

/** What stands in the world for one thing. look, where and motion: what was last said of each, to see what changed. */
interface Made {
  look: string;
  where: string;
  motion: string;
  shape: boolean;
  looks: string;
  plays: string;
  w: WorldObject | null;
  dress?: Dress;
  player?: Player;
}
/** What a thing's looks changed: each mesh as it came, its own copies of materials, its textures by picture name. */
interface Dress {
  meshes: Map<THREE.Mesh, Worn>;
  pictures: Map<string, THREE.CanvasTexture>;
}
interface Worn {
  material: THREE.Material | THREE.Material[];
  visible: boolean;
  own?: THREE.Material[];
}
interface Player {
  mixer: THREE.AnimationMixer;
  /** The clips playing or held now. */
  on: Map<string, THREE.AnimationAction>;
  /** s left of a blend. */
  fading: number;
}
const made = new Map<string, Map<string, Made>>();
/** What each mod last said, for when a model arrives. */
const said = new Map<string, Thing[]>();
/** Models of the mods the player added, once fetched; and those asked for, here or not. */
const got = new Map<string, THREE.Object3D>();
const clips = new Map<string, THREE.AnimationClip[]>();
const asked = new Map<string, Promise<void>>();
/** How many mods have some on their way that the loading screen waits for. */
let coming = 0;
export const modelsComing = () => coming > 0;
/** ms in which none of a mod's came: it has hung. */
const PATIENCE = 60_000;
/** Mods one of whose models can't be had. */
const without = new Map<string, string>();
/** Why the game can't be opened, if a mod that runs lacks one. */
export const modelsFailed = () =>
  [...without].find(([mod]) => wallRuns(mod))?.[1] ?? null;
function ask(mod: string, file: string): Promise<void> {
  const key = `${mod}/${file}`;
  let its = asked.get(key);
  if (!its) {
    its = loadFile(mod, file)
      .then(async (g) => {
        await uploadPictures(g.scene);
        if (asked.get(key) !== its) return; // (the mod went meanwhile)
        got.set(key, g.scene);
        clips.set(key, g.animations);
        const list = said.get(mod);
        if (list) apply(mod, list);
      })
      .catch((e) =>
        console.warn(`Model ${file} of mod "${mod}" failed to load.`, e),
      );
    asked.set(key, its);
  }
  return its;
}
/** A mod's code starts: the models it may show are fetched, one after another. */
onWall((mod) => {
  const files = looseModels(mod);
  if (!files.length) return;
  coming++;
  without.delete(mod);
  void (async () => {
    for (const file of files) {
      if (!wallRuns(mod)) return;
      let late = () => {};
      const hung = new Promise<void>((r) => (late = r));
      const clock = awake(PATIENCE, () => late());
      await Promise.race([ask(mod, file), hung]);
      clock.off();
      if (got.has(`${mod}/${file}`) || !wallRuns(mod)) continue;
      without.set(mod, `the mod "${mod}" lacks its model ${file}`);
      return;
    }
  })().finally(() => coming--);
});

const GEOMETRY: Record<
  NonNullable<Thing["shape"]>,
  () => THREE.BufferGeometry
> = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  sphere: () => new THREE.SphereGeometry(0.5, 24, 16),
  cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 24),
  cone: () => new THREE.ConeGeometry(0.5, 1, 24),
};

/** The thing's body, or null for a model that has not come yet (when it does, the list is put again). */
function body(mod: string, t: Thing): THREE.Object3D | null {
  if (t.shape)
    return new THREE.Mesh(
      GEOMETRY[t.shape](),
      new THREE.MeshStandardMaterial({ color: t.color ?? 0xcccccc }),
    );
  const have =
    modelOf(mod, t.model!) ?? got.get(`${mod}/${t.model}`)?.clone(true) ?? null;
  if (!have) void ask(mod, t.model!);
  return have;
}

const clipsFor = (mod: string, file: string) =>
  clips.get(`${mod}/${file}`) ?? clipsOfModel(mod, file);

const names = (o: THREE.Object3D) => [o.name, o.userData.name as string];
/** The names a mesh answers to: its own, those of what holds it inside the model, and its material's. */
function namesOf(mesh: THREE.Mesh, root: THREE.Object3D, worn?: Worn) {
  const all = new Set<string>();
  for (let o: THREE.Object3D | null = mesh; o && o !== root; o = o.parent)
    for (const n of names(o)) if (n) all.add(n);
  for (const m of [(worn ?? mesh).material].flat()) if (m.name) all.add(m.name);
  return all;
}
const meshesOf = (o: THREE.Object3D) => {
  const all: THREE.Mesh[] = [];
  o.traverse(
    (x) => void ((x as THREE.Mesh).isMesh && all.push(x as THREE.Mesh)),
  );
  return all;
};

/** Why a clip or a name the thing asks for isn't in its model, or null. */
function missing(mod: string, t: Thing, model: THREE.Object3D): string | null {
  const has = (all: Iterable<string>) =>
    [...all].slice(0, 40).join(", ") || "none";
  const list = t.plays ? [t.plays].flat() : [];
  const there = clipsFor(mod, t.model!).map((c) => c.name);
  const clip = list.find((p) => !there.includes(p.clip));
  if (clip)
    return `"${t.id}": ${t.model} has no animation "${clip.clip}" (it has: ${has(there)})`;
  if (!t.looks) return null;
  const parts = new Set(meshesOf(model).flatMap((m) => [...namesOf(m, model)]));
  const name = Object.keys(t.looks).find((n) => !parts.has(n));
  return name === undefined
    ? null
    : `"${t.id}": ${t.model} has no mesh or material "${name}" (it has: ${has(parts)})`;
}

type Painted = THREE.MeshStandardMaterial;
/** One material of a thing's own set to a look, from the one it came with. */
function paint(own: Painted, was: Painted, l: Look, map?: THREE.Texture) {
  const before = [!!own.map, !!own.emissiveMap];
  if (own.color) {
    own.color.copy(was.color);
    if (l.color !== undefined) own.color.setHex(l.color);
  }
  own.map = map ?? was.map;
  if (own.emissive) {
    own.emissive.copy(was.emissive);
    own.emissiveMap = was.emissiveMap;
    own.emissiveIntensity = l.glow ?? was.emissiveIntensity;
    if (l.glow !== undefined && !was.emissive.getHex()) {
      own.emissive.copy(own.color);
      own.emissiveMap = map ?? was.emissiveMap; // (a screen shines with its picture)
    }
  } else if (l.glow) own.color.multiplyScalar(1 + l.glow);
  // (only a picture where there was none is another shader)
  if (before[0] !== !!own.map || before[1] !== !!own.emissiveMap)
    own.needsUpdate = true;
}

/** The thing's meshes made to look as said; what isn't said is as it came. */
function dress(mod: string, m: Made, looks: Record<string, Look>) {
  const root = m.w!.object;
  const d = (m.dress ??= { meshes: new Map(), pictures: new Map() });
  const old: THREE.Texture[] = [];
  for (const [name, l] of Object.entries(looks)) {
    const canvas = l.picture && canvasOf(mod, l.picture);
    const t = d.pictures.get(name);
    if (!canvas || t?.image === canvas) continue;
    if (t) old.push(t);
    const next = new THREE.CanvasTexture(canvas);
    next.flipY = false; // as a glTF's own
    next.colorSpace = THREE.SRGBColorSpace;
    next.wrapS = next.wrapT = THREE.RepeatWrapping;
    d.pictures.set(name, next);
  }
  for (const mesh of meshesOf(root)) {
    const worn: Worn = d.meshes.get(mesh) ?? {
      material: mesh.material,
      visible: mesh.visible,
    };
    const mine = namesOf(mesh, root, worn);
    const l: Look = {};
    let map: THREE.Texture | undefined;
    for (const [name, look] of Object.entries(looks)) {
      if (!mine.has(name)) continue;
      Object.assign(l, look);
      if (look.picture) map = d.pictures.get(name) ?? map;
    }
    const tinted = l.color !== undefined || l.glow !== undefined || !!map;
    if (!tinted && !l.hidden && !d.meshes.has(mesh)) continue;
    d.meshes.set(mesh, worn);
    mesh.visible = worn.visible && !l.hidden;
    if (!tinted && !worn.own) continue;
    const was = [worn.material].flat();
    worn.own ??= was.map((x) => comesLater(x.clone()));
    worn.own.forEach((own, i) =>
      paint(own as Painted, was[i] as Painted, l, map),
    );
    mesh.material = Array.isArray(worn.material) ? worn.own : worn.own[0];
  }
  for (const t of old) t.dispose();
}
// A picture that arrives, or is drawn anew, is taken up.
onPictures((mod) => {
  const list = said.get(mod);
  for (const t of list ?? []) {
    const m = made.get(mod)?.get(t.id);
    if (m?.w && Object.values(t.looks ?? {}).some((l) => l.picture))
      dress(mod, m, t.looks!);
  }
});

/** The thing's animations made to match: one that was named before goes on, a new one starts from its beginning. */
function play(m: Made, list: Clip[], all: THREE.AnimationClip[]) {
  const w = m.w!;
  if (!list.length && !m.player) return;
  const p = (m.player ??= {
    mixer: new THREE.AnimationMixer(w.object),
    on: new Map(),
    fading: 0,
  });
  const blend = p.on.size > 0;
  for (const c of list) {
    const clip = all.find((x) => x.name === c.clip);
    if (!clip) continue;
    let a = p.on.get(c.clip);
    const fresh = !a;
    if (!a) {
      a = p.mixer.clipAction(clip).reset().play();
      if (blend) {
        a.fadeIn(0.25);
        p.fading = 0.3;
      }
      p.on.set(c.clip, a);
    }
    const once = c.loop === false;
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    a.clampWhenFinished = true;
    a.timeScale = c.speed ?? 1;
    a.paused = c.at !== undefined;
    if (c.at !== undefined) a.time = c.at * clip.duration;
    else if (fresh && once && a.timeScale < 0) a.time = clip.duration;
  }
  for (const [name, a] of p.on) {
    if (list.some((c) => c.clip === name)) continue;
    a.fadeOut(0.25);
    p.fading = 0.3;
    p.on.delete(name);
  }
  p.mixer.update(0);
  w.animate = (s) => {
    p.mixer.update(s);
    p.fading = Math.max(0, p.fading - s);
    if (!p.fading && ![...p.on.values()].some((a) => a.isRunning()))
      w.animate = undefined;
  };
}

/** A thing goes, and what was made for it is let go. */
function unmake(m: Made) {
  const o = m.w?.object;
  m.w?.remove();
  m.player?.mixer.stopAllAction();
  for (const { own } of m.dress?.meshes.values() ?? [])
    for (const x of own ?? []) x.dispose();
  for (const t of m.dress?.pictures.values() ?? []) t.dispose();
  if (o && m.shape) {
    const mesh = o as THREE.Mesh;
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }
}

/** Turned from a site's own axes (east, north of its pad) to the compass's, by the angle `a`; -a turns back. */
const turned = (east: number, north: number, a: number) => [
  east * Math.cos(a) + north * Math.sin(a),
  north * Math.cos(a) - east * Math.sin(a),
];

/** Where it is said to stand. `a` and `ground`: a site's axes are turned so far from the compass, and lie so high. */
function placeOf(t: Thing) {
  const on = t.on ?? "ship";
  const at = { east: t.at?.east ?? 0, north: t.at?.north ?? 0 };
  const rest = { pitch: t.pitch ?? 0, roll: t.roll ?? 0 };
  let a = 0;
  let ground = 0;
  let where: Pick<Place, "from" | "part" | "spot" | "reach">;
  if (typeof on === "string") where = { from: on };
  else if ("part" in on) where = { from: "ship", part: on.part };
  else {
    const s = sites().find((x) => x.id === on.site);
    where = { from: "spot", reach: NEAR }; // (a site that is gone: not drawn)
    if (s) {
      const raw = northRaw([0, 1, 0], s.up);
      const n: Vec3 = len(raw) > 1e-9 ? norm(raw) : [1, 0, 0];
      a = Math.atan2(dot(s.north, cross(n, s.up)), dot(s.north, n));
      ground = s.ground;
      where.spot = { body: s.body, place: s.up };
    }
  }
  const [east, north] = turned(at.east, at.north, a);
  const place: Place = {
    ...where,
    ...rest,
    east,
    north,
    up: (t.at?.up ?? 0) + ground,
    heading: (t.heading ?? 0) + a,
  };
  return { place, a, ground };
}

/** The world made to match the list. */
function apply(mod: string, things: Thing[]) {
  const mine = made.get(mod) ?? new Map<string, Made>();
  made.set(mod, mine);
  const ids = new Set(things.map((t) => t.id));
  for (const [id, m] of mine)
    if (!ids.has(id)) {
      unmake(m);
      mine.delete(id);
    }
  for (const t of things) {
    const look = JSON.stringify([t.shape, t.model, t.color, t.scale]);
    let m = mine.get(t.id);
    if (m && m.look !== look) {
      unmake(m);
      mine.delete(t.id);
      m = undefined;
    }
    if (!m) {
      const shape = t.shape !== undefined;
      m = { look, shape, where: "", motion: "", looks: "", plays: "", w: null };
      mine.set(t.id, m);
    }
    if (!m.w) {
      const o = body(mod, t);
      if (!o) continue;
      const s = t.scale ?? 1;
      if (typeof s === "number") o.scale.setScalar(s);
      else o.scale.set(s[0], s[1], s[2]);
      m.w = worldObjects.add(mod, o, {
        from: "ship",
        east: 0,
        north: 0,
        up: 0,
      });
    }
    const where = JSON.stringify([t.on, t.at, t.heading, t.pitch, t.roll]);
    if (where !== m.where) {
      m.where = where;
      m.w.place = placeOf(t).place;
    }
    const motion = JSON.stringify([t.turns, t.goes, t.on]);
    if (motion !== m.motion) {
      m.motion = motion;
      const g = t.goes;
      const { a, ground } = placeOf(t);
      const now = m.w.place;
      const [e, n] = turned(now.east, now.north, -a);
      const [east, north] = turned(g?.east ?? e, g?.north ?? n, a);
      m.w.motion = {
        turn: t.turns,
        go: g && {
          east,
          north,
          up: g.up === undefined ? now.up : g.up + ground,
          pace: g.pace,
        },
      };
    }
    if (t.model) {
      const looks = JSON.stringify(t.looks ?? {});
      const plays = JSON.stringify(t.plays ?? []);
      if (looks !== m.looks || plays !== m.plays) {
        const why = missing(mod, t, m.w.object);
        if (why) console.warn(`Mod "${mod}", ${why}.`);
      }
      if (looks !== m.looks) {
        m.looks = looks;
        dress(mod, m, t.looks ?? {});
      }
      if (plays !== m.plays) {
        m.plays = plays;
        play(m, t.plays ? [t.plays].flat() : [], clipsFor(mod, t.model));
      }
    }
    m.w.hidden = !!t.hidden;
  }
}

/** A fetched model's own memory on the graphics chip. */
function release(model: THREE.Object3D) {
  for (const { geometry, material } of meshesOf(model)) {
    geometry.dispose();
    for (const m of [material].flat()) {
      for (const t of Object.values(m))
        if (t instanceof THREE.Texture) t.dispose();
      m.dispose();
    }
  }
}

/** A mod is gone, or took its scene back. */
function clear(mod: string) {
  for (const m of made.get(mod)?.values() ?? []) unmake(m);
  worldObjects.drop(mod);
  made.delete(mod);
  said.delete(mod);
  if (wallRuns(mod)) return; // (it may show them again)
  for (const [key, model] of [...got])
    if (key.startsWith(`${mod}/`)) {
      release(model);
      got.delete(key);
      clips.delete(key);
    }
  for (const key of [...asked.keys()])
    if (key.startsWith(`${mod}/`)) asked.delete(key);
}

/** The entry's own shape is the one place its fields are written: the types of `things` come from it (`Values`). */
const sceneValue = {
  name: "scene",
  kind: "value",
  group: "show",
  rate: "change",
  in: {
    things: typedList<Thing>(
      "A list of things: { id, shape | model, color?, scale?, on?, at?, heading?, hidden?, turns?, goes?, plays?, looks? }. on: ship, pad, { part } or { site }. plays: { clip, speed?, loop?, at? } or up to 4. looks: { mesh or material name: { color?, picture?, glow?, hidden? } }",
    ),
  },
  about:
    "Things in the world in flight view, on the ship, one of its parts, the pad's deck or the ground at a site: a model of the mod's own or a simple shape, each with an id. The game builds and removes them to match the list, runs what moves (turns at a rate, goes to a place at a pace), plays a model's own animations and tints, pictures or hides its named parts.",
} as const satisfies Entry;
declare module "./types" {
  interface Values extends ValuesOf<typeof sceneValue> {}
}
add(sceneValue, (is: Fits<typeof sceneValue.in> | null, c) => {
  if (is === null) return clear(c.id);
  check(is.things);
  for (const t of is.things) {
    if (!t.model || (!t.plays && !t.looks)) continue;
    const model = modelOf(c.id, t.model) ?? got.get(`${c.id}/${t.model}`);
    const why = model && missing(c.id, t, model);
    if (why) bad(why);
  }
  said.set(c.id, is.things);
  apply(c.id, is.things);
});
