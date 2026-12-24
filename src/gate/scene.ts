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
 * A thing is a model from the mod's `models/` or a simple shape, in flight view, on the ship or on the launch pad's
 * deck. Setting the list again with a thing as it was changes nothing: one that was moving goes on. A thing's place
 * is put back only when its `on`, `at`, `heading`, `pitch` or `roll` differ from what was said last.
 * The models are fetched as the mod starts, whatever it shows first, so that none holds up a frame of the flight.
 */
import * as THREE from "three/webgpu";
import { isNum } from "../plugins/registry";
import { worldObjects, type WorldObject } from "../plugins/worldObjects";
import {
  loadFile,
  looseModels,
  modelOf,
  uploadPictures,
} from "../render/models";
import { add } from "./door";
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
  /** What it stands on: the ship being flown, or the deck of the launch pad it is at. Default the ship. */
  on?: "ship" | "pad";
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
}

const MOST = 64;
const SHAPES = ["box", "sphere", "cylinder", "cone"];
const FAR = 1e6;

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
    must(
      t.on === undefined || t.on === "ship" || t.on === "pad",
      `${what}: it stands on "ship" or "pad"`,
    );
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
  w: WorldObject | null;
}
const made = new Map<string, Map<string, Made>>();
/** What each mod last said, for when a model arrives. */
const said = new Map<string, Thing[]>();
/** Models of the mods the player added, once fetched; and those asked for, here or not. */
const got = new Map<string, THREE.Object3D>();
const asked = new Map<string, Promise<void>>();
/** How many are on their way that the loading screen waits for, each for so many ms at most. */
let coming = 0;
const PATIENCE = 20_000;
export const modelsComing = () => coming > 0;
function ask(mod: string, file: string): Promise<void> {
  const key = `${mod}/${file}`;
  let its = asked.get(key);
  if (!its) {
    its = loadFile(mod, file)
      .then(async (g) => {
        await uploadPictures(g.scene);
        if (asked.get(key) !== its) return; // (the mod went meanwhile)
        got.set(key, g.scene);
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
  const all = (async () => {
    for (const file of files) if (wallRuns(mod)) await ask(mod, file);
  })();
  void Promise.race([all, new Promise((r) => setTimeout(r, PATIENCE))]).then(
    () => coming--,
  );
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

/** The world made to match the list. */
function apply(mod: string, things: Thing[]) {
  const mine = made.get(mod) ?? new Map<string, Made>();
  made.set(mod, mine);
  const ids = new Set(things.map((t) => t.id));
  for (const [id, m] of mine)
    if (!ids.has(id)) {
      m.w?.remove();
      mine.delete(id);
    }
  for (const t of things) {
    const look = JSON.stringify([t.shape, t.model, t.color, t.scale]);
    let m = mine.get(t.id);
    if (m && m.look !== look) {
      m.w?.remove();
      mine.delete(t.id);
      m = undefined;
    }
    if (!m) mine.set(t.id, (m = { look, where: "", motion: "", w: null }));
    if (!m.w) {
      const o = body(mod, t);
      if (!o) continue;
      const s = t.scale ?? 1;
      if (typeof s === "number") o.scale.setScalar(s);
      else o.scale.set(s[0], s[1], s[2]);
      m.w = worldObjects.add(mod, o, {
        from: t.on ?? "ship",
        east: 0,
        north: 0,
        up: 0,
      });
    }
    const where = JSON.stringify([t.on, t.at, t.heading, t.pitch, t.roll]);
    if (where !== m.where) {
      m.where = where;
      m.w.place = {
        from: t.on ?? "ship",
        east: t.at?.east ?? 0,
        north: t.at?.north ?? 0,
        up: t.at?.up ?? 0,
        heading: t.heading ?? 0,
        pitch: t.pitch ?? 0,
        roll: t.roll ?? 0,
      };
    }
    const motion = JSON.stringify([t.turns, t.goes]);
    if (motion !== m.motion) {
      m.motion = motion;
      const g = t.goes;
      m.w.motion = {
        turn: t.turns,
        go: g && {
          east: g.east ?? m.w.place.east,
          north: g.north ?? m.w.place.north,
          up: g.up ?? m.w.place.up,
          pace: g.pace,
        },
      };
    }
    m.w.hidden = !!t.hidden;
  }
}

/** A mod is gone, or took its scene back. */
function clear(mod: string) {
  worldObjects.drop(mod);
  made.delete(mod);
  said.delete(mod);
  if (wallRuns(mod)) return; // (it may show them again)
  for (const key of [...got.keys()])
    if (key.startsWith(`${mod}/`)) got.delete(key);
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
      "A list of things: { id, shape | model, color?, scale?, on?, at?, heading?, hidden?, turns?, goes? }",
    ),
  },
  about:
    "Things in the world in flight view, on the ship or on the pad's deck: a model of the mod's own or a simple shape, each with an id. The game builds and removes them to match the list, and runs what moves (turns at a rate, goes to a place at a pace).",
} as const satisfies Entry;
declare module "./types" {
  interface Values extends ValuesOf<typeof sceneValue> {}
}
add(sceneValue, (is: Fits<typeof sceneValue.in> | null, c) => {
  if (is === null) return clear(c.id);
  check(is.things);
  said.set(c.id, is.things);
  apply(c.id, is.things);
});
