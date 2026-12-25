import { assetUrl } from "../assetUrl";
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { turnOf, wheelsOf } from "../sim/wheels";
import { orient, type CPart } from "../vessel/craft";
import { modulePose, moduleStates } from "../modules";
import { FOOT_MOST } from "../modules/level";
import { modelsLater, pluginModel, pluginModels } from "../plugins/files";
import {
  artOf,
  GUEST,
  PARTS,
  partDef,
  usual,
  type PartDef,
  type Rotor,
} from "../vessel/catalog";
import { baseId } from "../vessel/versions";
import { Wardrobe, lay } from "./dress";
import { drive, glowParts } from "./glow";
import { shiny, skyReflection } from "./shine";

// Part models: glTF 2.0 binaries in public/models, metres, Y-up, origin at the bottom node.
// Optional: meshes named *_LOD1 / *_LOD2 become distance levels; empties named
// node_top / node_bottom are checked against the part's JSON. Textures may be KTX2
// (Basis) and geometry meshopt-compressed: see scripts/optimize-assets.sh.
// Animation clips are played by the part's modules (by clip name): rigid pieces only, no skinning.
// A model with clips is drawn at full detail at every distance.

const LOD_DIST = [0, 40, 160]; // m
const cache = new Map<string, THREE.Object3D>();
const clipsOf = new Map<string, THREE.AnimationClip[]>();
const wardrobes = new Map<string, Wardrobe>();

let loader: GLTFLoader;
let begun: (r: THREE.WebGPURenderer) => void;
/** There is a loader, and a renderer. (Mods run before that.) */
const begin = new Promise<THREE.WebGPURenderer>((ok) => (begun = ok));
async function loadModel(p: PartDef): Promise<THREE.Object3D> {
  const gltf = await loadFile(artOf(p), p.model!);
  gltf.scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as
      THREE.Material | THREE.Material[] | undefined;
    if (m) [m].flat().forEach(shiny);
  });
  cache.set(
    p.id,
    gltf.animations.length ? fullDetail(gltf.scene) : withLods(gltf.scene),
  );
  clipsOf.set(p.id, gltf.animations);
  if (
    Object.values(p.versions ?? {}).some((c) =>
      Object.values(c.options).some((o) => o.set?.looks),
    )
  )
    wardrobes.set(p.id, new Wardrobe(gltf.parser));
  const states = moduleStates(p);
  for (const clip of Object.keys(states ? modulePose(p, states) : {})) {
    if (
      clip !== "lights" &&
      !p.glow?.some((x) => x.drive === "open") &&
      !gltf.animations.some((a) => a.name === clip)
    ) {
      console.warn(
        `${p.id}: its model has no animation "${clip}" (it has: ${gltf.animations.map((a) => a.name).join(", ") || "none"})`,
      );
    }
  }
  checkNodes(p, gltf.scene);
  return gltf.scene;
}
/** The pieces of a part's model that its clips move, by name: the clip of each. */
export const clipOfPiece = (id: string): Map<string, string> =>
  new Map(
    (clipsOf.get(id) ?? []).flatMap((a) =>
      a.tracks.map((t): [string, string] => [
        THREE.PropertyBinding.parseTrackName(t.name).nodeName,
        a.name,
      ]),
    ),
  );
/** A model by itself: of a plugin, or the game's own. */
export async function loadFile(plugin: string | undefined, file: string) {
  const url = plugin
    ? await pluginModel(plugin, file)
    : assetUrl(`/models/${file}`);
  if (!url) throw new Error(`there is no models/${file} in plugin "${plugin}"`);
  return readModel(url).finally(() => {
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  });
}
/** Its file is fetched at once; only what is in it waits for the graphics chip. */
async function readModel(url: string) {
  const bytes = (await new THREE.FileLoader()
    .setResponseType("arraybuffer")
    .loadAsync(url)) as ArrayBuffer;
  await begin;
  return loader.parseAsync(bytes, THREE.LoaderUtils.extractUrlBase(url));
}
/** The models of a mod the player added that no part of it has: things for its code to put in the world. */
export function looseModels(plugin: string): string[] {
  if (!modelsLater(plugin)) return []; // (all there from the start)
  const used = new Set(
    PARTS.filter((p) => artOf(p) === plugin).map((p) => p.model),
  );
  return pluginModels()
    .filter(([id, file]) => id === plugin && !used.has(file))
    .map(([, file]) => file);
}
/** Its pictures handed to the graphics chip now, a few ms each, and not in the frame that first shows it. */
export async function uploadPictures(model: THREE.Object3D) {
  const renderer = await begin;
  const all = new Set<THREE.Texture>();
  model.traverse((o) => {
    const { material } = o as THREE.Mesh;
    for (const m of material ? [material].flat() : [])
      for (const t of Object.values(m))
        if (t instanceof THREE.Texture) all.add(t);
  });
  for (const t of all) {
    renderer.initTexture(t);
    await new Promise((r) => setTimeout(r));
  }
}
const failed = (p: PartDef, e: unknown) =>
  console.warn(
    `Model for ${p.id} failed to load; using the procedural mesh.`,
    e,
  );

/** The renderer is there (after its init): which textures it can take is known now, so models can be read. */
export function openModels(renderer: THREE.WebGPURenderer) {
  const ktx2 = new KTX2Loader().setTranscoderPath("/basis/");
  ktx2.detectSupport(renderer); // renderer is already initialised
  loader = new GLTFLoader()
    .setKTX2Loader(ktx2)
    .setMeshoptDecoder(MeshoptDecoder);
  begun(renderer);
}
/** Called before there is a renderer, so that the files come meanwhile. Done some time after openModels. */
export async function preloadModels(parts: PartDef[]) {
  await Promise.all(
    parts
      .filter((p) => p.model && !isLater(p))
      .map((p) => loadModel(p).catch((e) => failed(p, e))),
  );
  // The rest of the plugins' models, for their scenery and code (ctx.model).
  const used = new Map(
    parts
      .filter((p) => artOf(p) && p.model)
      .map((p) => [`${artOf(p)}/${p.model}`, p.id]),
  );
  await Promise.all(
    pluginModels().map(async ([plugin, file]) => {
      if (modelsLater(plugin)) return;
      const key = `${plugin}/${file}`;
      const part = used.get(key);
      if (part) {
        const m = cache.get(part);
        if (m) cache.set(key, m);
        clipsOf.set(key, clipsOf.get(part) ?? []);
        return;
      }
      try {
        const gltf = await readModel((await pluginModel(plugin, file))!);
        cache.set(key, fullDetail(gltf.scene));
        clipsOf.set(key, gltf.animations);
      } catch (e) {
        console.warn(`Model ${file} of plugin "${plugin}" failed to load.`, e);
      }
    }),
  );
}

// ---- Models of the mods the player added, and of parts only others have: fetched when first shown, and let go again when there are too many ------------
/** size: about how much memory it takes, bytes. used: when it was last built from. */
interface Later {
  size: number;
  used: number;
}
const MOST = matchMedia("(pointer: coarse)").matches ? 200e6 : 800e6;
const AT_ONCE = 4;
const later = new Map<string, Later>();
const coming = new Map<string, Promise<void>>();
const bad = new Set<string>();
const line: (() => void)[] = [];
let loading = 0;
let came = new Set<string>();
let telling = false;
let clock = 0;
/** Or of a mod that is off here: wanted only if another player's ship has the part. */
const isLater = (p: PartDef) =>
  GUEST.has(usual(p)) || (!!artOf(p) && modelsLater(artOf(p)!));
const listeners: ((parts: Set<string>) => void)[] = [];
const users: (() => Iterable<string>)[] = [];
/** Told when models have come for parts that were built without: what shows them has to be built again. Parts by `usual` name. */
export const onModels = (f: (parts: Set<string>) => void) => {
  listeners.push(f);
};
/** Says which parts (any version) are being shown: their models stay. */
export const usingModels = (f: () => Iterable<string>) => {
  users.push(f);
};
function tell(id: string) {
  came.add(id);
  if (telling) return;
  telling = true;
  setTimeout(() => {
    const now = came;
    came = new Set();
    telling = false;
    for (const f of listeners) f(now);
  }, 60); // several at a time
}
/** Has another version's surfaces come for it? Then it weighs more. */
async function dressFor(d: PartDef) {
  const id = usual(d);
  const w = wardrobes.get(id);
  if (!w || w.has(d)) return;
  await w.fetch(d).catch((e) => failed(d, e));
  const l = later.get(id);
  const m = cache.get(id);
  if (l && m) l.size = weigh(m, w.materials());
}
function weigh(scene: THREE.Object3D, more: THREE.Material[] = []): number {
  let n = 0;
  const seen = new Set<unknown>();
  const pictures = (x: THREE.Material) => {
    for (const t of Object.values(x)) {
      if (t instanceof THREE.Texture && !seen.has(t.source)) {
        seen.add(t.source);
        const i = t.image as { width?: number; height?: number } | null;
        n += (i?.width ?? 0) * (i?.height ?? 0) * 5.4;
      }
    }
  }; // with its smaller copies
  more.forEach(pictures);
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const a of [
      ...Object.values(m.geometry.attributes),
      m.geometry.index,
    ]) {
      if (a && !seen.has(a)) {
        seen.add(a);
        n += a.array.byteLength;
      }
    }
    [m.material].flat().forEach(pictures);
  });
  return n;
}
/** Over the limit: the ones not shown for longest go. Each is fetched again if it is needed. */
function trim() {
  let sum = 0;
  for (const l of later.values()) sum += l.size;
  if (sum <= MOST) return;
  const shown = new Set<string>();
  for (const f of users) for (const id of f()) shown.add(baseId(id));
  for (const id of wanted.keys()) shown.add(id);
  for (const [id, l] of [...later].sort((a, b) => a[1].used - b[1].used)) {
    if (sum <= MOST) return;
    if (shown.has(id)) continue;
    const m = cache.get(id)!;
    cache.delete(id);
    clipsOf.delete(id);
    later.delete(id);
    sum -= l.size;
    const sky = skyReflection(); // every metal has the same one
    const drop = (y: THREE.Material) => {
      for (const t of Object.values(y))
        if (t instanceof THREE.Texture && t !== sky) t.dispose();
      y.dispose();
    };
    wardrobes.get(id)?.materials().forEach(drop);
    wardrobes.delete(id);
    m.traverse((o) => {
      const x = o as THREE.Mesh;
      if (!x.isMesh) return;
      x.geometry.dispose();
      [x.material].flat().forEach(drop);
    });
  }
}
function fetchLater(p: PartDef): Promise<void> {
  let w = coming.get(p.id);
  if (!w) {
    coming.set(
      p.id,
      (w = (async () => {
        if (loading >= AT_ONCE) await new Promise<void>((go) => line.push(go));
        else loading++;
        try {
          const size = weigh(await loadModel(p));
          later.set(p.id, { size, used: ++clock });
          trim();
        } catch (e) {
          bad.add(p.id);
          failed(p, e);
        } finally {
          coming.delete(p.id);
          const next = line.shift();
          if (next) next();
          else loading--;
        }
      })()),
    );
  }
  return w;
}
/** Asked for, and about to be built from: not to be let go before that. */
const wanted = new Map<string, number>();
const want = (id: string, n: number) => {
  const k = (wanted.get(id) ?? 0) + n;
  if (k > 0) wanted.set(id, k);
  else wanted.delete(id);
};
const isMissing = (d: PartDef) =>
  !!d.model && isLater(d) && !cache.has(usual(d)) && !bad.has(usual(d));
/** Have the models of these parts (any version) here before building from them. Never fails: one that can't be read is drawn as a plain shape. */
export async function haveModels(parts: Iterable<string>): Promise<void> {
  const each = [...new Set(parts)].map((id) => partDef(id));
  const all = [
    ...new Set(each.filter((d) => d.model && isLater(d)).map(usual)),
  ].map(partDef);
  for (const d of all) want(d.id, 1);
  await Promise.all(all.filter(isMissing).map(fetchLater));
  await Promise.all(each.filter((d) => d.looks).map(dressFor));
  setTimeout(() => {
    for (const d of all) want(d.id, -1);
  }, 10_000);
}
/** A fresh copy of one of a plugin's models by its file name, or null if there is none. Materials are shared between copies. */
export const modelOf = (plugin: string, file: string): THREE.Object3D | null =>
  cache.get(`${plugin}/${file}`)?.clone(true) ?? null;

/** The animations of a model `modelOf` gives. */
export const clipsOfModel = (plugin: string, file: string) =>
  clipsOf.get(`${plugin}/${file}`) ?? [];

/** A fresh copy of a part's model, or null to use the procedural mesh. */
export function modelFor(d: PartDef): THREE.Group | null {
  const id = usual(d);
  const m = cache.get(id);
  const l = later.get(id);
  if (l) l.used = ++clock;
  if (!m) {
    if (isMissing(d)) void fetchLater(partDef(id)).then(() => tell(id));
    return null;
  } // a plain shape until it is here
  const g = new THREE.Group();
  const body = m.clone(true);
  g.add(body);
  const w = d.looks && wardrobes.get(id);
  if (w) {
    w.put(body, d);
    if (!w.has(d)) void dressFor(d).then(() => tell(id)); // as it usually is until then
  }
  if (d.lie) lay(body, d.lie);
  let clips = clipsOf.get(id);
  if (d.hides) {
    // what only its other versions have
    const out: THREE.Object3D[] = [];
    const gone = new Set<string>();
    body.traverse((o) => {
      if (d.hides!.includes(o.userData.name ?? o.name)) out.push(o);
    });
    for (const o of out) {
      o.traverse((x) => gone.add(x.name));
      o.removeFromParent();
    }
    clips = clips?.map(
      (c) =>
        new THREE.AnimationClip(
          c.name,
          c.duration,
          c.tracks.filter(
            (t) =>
              !gone.has(THREE.PropertyBinding.parseTrackName(t.name).nodeName),
          ),
        ),
    );
  }
  if (d.scale) body.scale.multiplyScalar(d.scale);
  if (d.modelAt) body.position.add(new THREE.Vector3(...d.modelAt));
  if (clips?.length) {
    const mixer = new THREE.AnimationMixer(g);
    setPoser(
      g,
      Object.fromEntries(
        clips.map((c) => {
          const a = mixer.clipAction(c);
          return [
            c.name,
            (at: number) => {
              a.play();
              a.time = at * c.duration;
              mixer.update(0);
            },
          ];
        }),
      ),
    );
  }
  // What glows: the lights switch and how far it is open move it, through the same poses as the clips.
  const lit = d.glow ? glowParts(g, body, d.glow) : null;
  if (lit) {
    const moves = posers.get(g)?.moves ?? {};
    const clip = d.modules?.deploy?.clip ?? "deploy";
    const was = moves[clip];
    setPoser(g, {
      ...moves,
      ...(lit.drives.has("switch")
        ? { lights: (at) => drive(lit, "switch", at) }
        : {}),
      ...(lit.drives.has("open")
        ? {
            [clip]: (at) => {
              was?.(at);
              drive(lit, "open", at);
            },
          }
        : {}),
    });
  }
  // A wheel's or a leg's own pieces, by the names the KSP converter gives them.
  const piece = (n: string) => g.getObjectByName(n) ?? new THREE.Object3D();
  if (d.tire)
    setWheel(g, {
      turn: piece("wheelTurn"),
      rise: piece("wheelRise"),
      spin: piece("wheelSpin"),
    });
  const foot = d.kind === "leg" ? g.getObjectByName("legRise") : undefined;
  if (foot) {
    const y = foot.position.y;
    const p = posers.get(g);
    setPoser(g, {
      ...p?.moves,
      press: (m) => {
        foot.position.y = y + m;
      },
    });
  }
  if (d.feet) setPoser(g, { ...posers.get(g)?.moves, ...footMoves(g, d) });
  if (d.rotors) setRotors(g, body, d.rotors);
  if (d.point) setAimer(g, d);
  return g;
}

type Moves = Record<string, (at: number) => void>;
const posers = new WeakMap<
  THREE.Object3D,
  { moves: Moves; at: Map<string, number> }
>();
/** How a part's shape moves: by clip name, a function that holds it at 0..1. A procedural part's stand in for a model's clips. */
export const setPoser = (g: THREE.Object3D, moves: Moves) => {
  posers.set(g, { moves, at: new Map() });
};
/**
 * How a part's levelling feet are moved (modules/level.ts): each one's piece "footRise0", ... goes down by as far as it is
 * out, and a "footPost0" (1 m long, of a foot that goes straight down) is drawn out to reach from where it was.
 */
export function footMoves(g: THREE.Object3D, d: PartDef): Moves {
  const moves: Moves = {};
  d.feet?.forEach(({ down = [0, -1, 0] }, i) => {
    const foot = g.getObjectByName(`footRise${i}`);
    if (!foot) return;
    const post = g.getObjectByName(`footPost${i}`);
    const from = foot.position.clone();
    const way = new THREE.Vector3(...down);
    moves[`foot${i}`] = (at) => {
      const m = (at * FOOT_MOST) / (d.scale ?? 1);
      foot.position.copy(from).addScaledVector(way, m);
      if (!post) return;
      post.visible = m > 0.01;
      post.scale.y = Math.max(0.01, m);
      post.position.y = -m / 2;
    };
  });
  return moves;
}
/** Hold a part at these points of its clips, 0..1. */
export function poseModel(g: THREE.Object3D, pose: Record<string, number>) {
  const p = posers.get(g);
  if (!p) return;
  for (const [name, v] of Object.entries(pose)) {
    const move = p.moves[name];
    const at = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
    if (!move || p.at.get(name) === at) continue;
    p.at.set(name, at);
    move(at);
  }
}

// A wheel's pieces: turn (steering, about +Y), rise (its suspension, along +Y) inside it, and spin (rolling, about +X) inside that: one or, on a bogie, several.
interface Rolling {
  turn: THREE.Object3D;
  rise: THREE.Object3D;
  spin: THREE.Object3D | THREE.Object3D[];
  y: number;
  angle: number;
}
const rolling = new WeakMap<THREE.Object3D, Rolling>();
export const setWheel = (
  g: THREE.Object3D,
  w: Pick<Rolling, "turn" | "rise" | "spin">,
) => {
  rolling.set(g, { ...w, y: w.rise.position.y, angle: 0 });
};
/** turn: rad about the part's +Y; rise: m pressed in; by: rad rolled on since the last time; flat: it has no air left. */
export function rollModel(
  g: THREE.Object3D,
  turn: number,
  rise = 0,
  by = 0,
  flat = false,
) {
  const w = rolling.get(g);
  if (!w) return;
  w.turn.rotation.y = turn;
  w.rise.position.y = w.y + rise;
  w.angle = (w.angle + by) % (2 * Math.PI);
  for (const s of [w.spin].flat()) {
    s.rotation.x = w.angle;
    s.scale.setScalar(flat ? 0.86 : 1);
  }
}
/** A wheel by itself, standing the way it rolls on a ship. */
export function restWheel(
  g: THREE.Object3D,
  p: Pick<CPart, "def" | "rot" | "pitch" | "roll">,
  rise = 0,
  flat = false,
) {
  if (!rolling.has(g)) return;
  const q = {
    seg: 0,
    pool: 0,
    pos: [0, 0, 0] as [number, number, number],
    ...p,
  };
  const w = wheelsOf([q]);
  if (w) rollModel(g, turnOf(q, w.list[0], 0).turn, rise, 0, flat);
}

/** A wheel that has folded under its ship: a strut lies out to the side, an arm is pushed up with its wheel leaning. */
export function foldWheel(g: THREE.Object3D, p: CPart) {
  const up = partDef(p.def).tire?.up ?? [0, 1, 0];
  const side = orient(p, [0, 0, 1])[0] * p.pos[0];
  if (Math.abs(up[0]) > 0.5) g.rotateY(side > 0 ? -1.2 : 1.2);
  else g.rotateZ(0.7);
}

interface Turning {
  o: THREE.Object3D;
  axis: THREE.Vector3;
  rpm: number;
  shown: THREE.Object3D[]; // the blur
  hidden: THREE.Object3D[];
  fast: number;
}
const rotors = new WeakMap<THREE.Object3D, Turning[]>();
/** Share of full thrust from which a propeller is a blur. */
const BLUR = 0.3;
function setRotors(
  g: THREE.Object3D,
  body: THREE.Object3D,
  list: readonly Rotor[],
) {
  const named = (names: readonly string[] = []) => {
    const out: THREE.Object3D[] = [];
    body.traverse((o) => {
      if (names.includes(o.userData.name ?? o.name)) out.push(o);
    });
    return out;
  };
  const all = list.flatMap(({ piece, axis, rpm, fast }) => {
    const shown = named(fast?.show);
    const hidden = named(fast?.hide);
    // A blur that hangs on the blades would go with them.
    for (const s of shown) {
      let up = s.parent;
      let top: THREE.Object3D | undefined;
      for (; up; up = up.parent) if (hidden.includes(up)) top = up;
      top?.parent!.attach(s);
      s.visible = false;
    }
    return named([piece]).map((o) => ({
      o,
      axis: new THREE.Vector3(...axis),
      rpm,
      shown,
      hidden,
      fast: fast?.rpm ?? rpm,
    }));
  });
  rotors.set(g, all);
}
/** Turn the propellers and fans of these parts. pull: how hard a part's engine pulls, 0 to 1. */
export function spinRotors(
  parts: readonly { o: THREE.Object3D; part: number }[],
  pull: (part: number) => number,
  dt: number,
) {
  for (const { o: g, part } of parts) {
    const level = Math.max(0, pull(part));
    const turn = (rpm: number) =>
      ((rpm * Math.PI) / 30) * Math.sqrt(level) * dt;
    for (const t of rotors.get(g) ?? []) {
      const blur = t.shown.length > 0 && level > BLUR;
      for (const o of t.shown) o.visible = blur;
      for (const o of t.hidden) o.visible = !blur;
      t.o.rotateOnAxis(t.axis, turn(t.rpm));
      if (blur) for (const o of t.shown) o.rotateOnAxis(t.axis, turn(t.fast));
    }
  }
}

// Pieces that turn to face something (a part's "point"). Each gets a group of its own round it, turned about the piece's
// origin, so its animation goes on inside.
interface Turner {
  hold: THREE.Group;
  piece: THREE.Object3D;
  axis: THREE.Vector3;
  at: number;
}
const aimers = new WeakMap<
  THREE.Object3D,
  { turns: Turner[]; fresh: boolean }
>();
function setAimer(g: THREE.Group, d: PartDef) {
  const moves = posers.get(g)?.moves ?? {};
  const turns: Turner[] = [];
  // Axes are given as the part stands open.
  for (const m of Object.values(moves)) m(1);
  g.updateMatrixWorld(true);
  for (const { piece: name, axis } of d.point!) {
    const piece = g.getObjectByName(
      THREE.PropertyBinding.sanitizeNodeName(name),
    );
    if (!piece?.parent) {
      console.warn(`${d.id}: its model has no piece "${name}" to turn`);
      turns.length = 0;
      break;
    }
    const before = turns[turns.length - 1]?.piece;
    let up: THREE.Object3D | null = piece.parent;
    while (before && up && up !== before) up = up.parent;
    if (!up) {
      console.warn(
        `${d.id}: "${name}" is not inside "${before.name}", so it is drawn turned less than its power assumes`,
      );
    }
    const local = new THREE.Vector3(...axis).applyQuaternion(
      piece.parent.getWorldQuaternion(new THREE.Quaternion()).invert(),
    );
    turns.push({ hold: new THREE.Group(), piece, axis: local, at: 0 });
  }
  for (const m of Object.values(moves)) m(0);
  for (const { hold, piece } of turns) {
    piece.parent!.add(hold);
    hold.add(piece);
  }
  if (turns.length) aimers.set(g, { turns, fresh: true });
}
/** Turn a part's pieces toward these angles (rad). most: how far they may go this time; the first time, all the way. widest: never further round than this. */
export function turnModel(
  g: THREE.Object3D,
  angles: readonly number[],
  most: number,
  widest = Math.PI,
) {
  const a = aimers.get(g);
  if (!a) return;
  a.turns.forEach((t, i) => {
    const full = 2 * Math.PI;
    const off = angles[i] - t.at;
    const d = off - full * Math.round(off / full);
    t.at += a.fresh ? d : Math.max(-most, Math.min(most, d));
    t.at = Math.max(
      -widest,
      Math.min(widest, t.at - full * Math.round(t.at / full)),
    );
    t.hold.quaternion.setFromAxisAngle(t.axis, t.at);
    t.hold.position
      .copy(t.piece.position)
      .sub(
        new THREE.Vector3()
          .copy(t.piece.position)
          .applyQuaternion(t.hold.quaternion),
      );
  });
  a.fresh = false;
}

/** In the sun, with a shadow: but a flame or a lamp ("glow", in our own models) throws none. */
function litMesh(m: THREE.Mesh) {
  m.receiveShadow = true;
  m.castShadow = (m.material as THREE.Material).name !== "glow";
}
/** Shadows on, and only the most detailed meshes. */
function fullDetail(scene: THREE.Object3D) {
  const less: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (/_LOD[12]$/.test(o.name)) less.push(o);
    else if ((o as THREE.Mesh).isMesh) litMesh(o as THREE.Mesh);
  });
  for (const o of less) o.removeFromParent();
  return scene;
}

function withLods(scene: THREE.Object3D): THREE.Object3D {
  const levels: THREE.Object3D[][] = [[], [], []];
  scene.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    litMesh(o as THREE.Mesh);
    const m = /_LOD(\d)$/.exec(o.name);
    levels[m ? Math.min(2, Number(m[1])) : 0].push(o);
  });
  if (!levels[1].length && !levels[2].length) return scene;
  const lod = new THREE.LOD();
  levels.forEach((objs, i) => {
    if (!objs.length) return;
    const g = new THREE.Group();
    for (const o of objs) {
      o.updateMatrixWorld();
      const c = o.clone();
      c.applyMatrix4(o.parent!.matrixWorld);
      g.add(c);
    }
    lod.addLevel(g, LOD_DIST[i]);
  });
  return lod;
}

function checkNodes(p: PartDef, scene: THREE.Object3D) {
  scene.updateMatrixWorld(true);
  const want: Record<string, number | null> = {
    node_top: p.top ? p.h : null,
    node_bottom: p.bottom ? 0 : null,
  };
  for (const [name, y] of Object.entries(want)) {
    const o = scene.getObjectByName(name);
    if (y === null || !o) continue;
    const at = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    if (Math.abs(at.y - y) > 0.01 || Math.hypot(at.x, at.z) > 0.01) {
      console.warn(
        `${p.id}: ${name} in the model is at y=${at.y.toFixed(3)}, the part JSON says ${y}`,
      );
    }
  }
}
