import * as THREE from "three/webgpu";
import { Ahead } from "../render/ahead";
import { haveModels } from "../render/models";
import { buildPart } from "../render/partmesh";
import { pictureContext, vividNow, vividSmall } from "../render/vivid";
import { BODY, CrewModel } from "../render/crewModel";
import { FILM, filmed, restingFace } from "../render/crewFilm";
import type { Mood } from "../render/crewModel";
import type { CrewMember } from "../crew/roster";
import type { PartDef } from "../vessel/catalog";

/**
 * Part thumbnails: each part's own game mesh, rendered once on a second small renderer (transparent
 * background, studio lights, a fixed 3/4 camera) and cached as an object URL. Lazy and serial.
 */
const SIZE = 160;
const cache = new Map<string, string>();
const waiting = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();
let ctx: Awaited<ReturnType<typeof setUp>> | null = null;

/** A small renderer of its own with a transparent background, and a lit, empty scene. */
export async function studio(w: number, h: number) {
  const cv = document.createElement("canvas");
  const r = new THREE.WebGPURenderer({
    canvas: cv,
    antialias: true,
    alpha: true,
    reversedDepthBuffer: true,
  });
  r.setPixelRatio(1);
  r.setSize(w, h, false);
  await r.init();
  vividSmall(r);
  const ahead = new Ahead(r); // (before anything is made with it)
  r.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  // As bright as the curve needs to show white paint white (it goes to white slowly).
  const key = new THREE.DirectionalLight(0xfff1e0, 3.3);
  key.position.set(4, 6, 5);
  const rim = new THREE.DirectionalLight(0x8fb4ff, 1.4);
  rim.position.set(-5, 2, -4);
  scene.add(key, rim, new THREE.HemisphereLight(0xcfdcff, 0x3a3630, 0.8));
  try {
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x2a313c);
    const panel = (
      c: number,
      w: number,
      h: number,
      p: [number, number, number],
    ) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
      );
      m.position.set(...p);
      m.lookAt(0, 0, 0);
      env.add(m);
    };
    panel(0xffffff, 6, 3, [0, 8, 0]);
    panel(0xd8e4ff, 4, 6, [8, 2, 3]);
    panel(0xffe8d0, 4, 6, [-7, 2, -5]);
    panel(0x3a4250, 30, 30, [0, -8, 0]);
    const light = new THREE.PMREMGenerator(r);
    scene.environment = await ahead.light(() => light.fromScene(env, 0.04));
    scene.environmentIntensity = 1.1;
  } catch {
    /* lights alone */
  }
  return {
    r,
    ahead,
    scene,
    cam: new THREE.PerspectiveCamera(30, w / h, 0.01, 500),
  };
}

const render = async (d: PartDef) => shoot(await posed(d));
/**
 * Which way (x, z) there is most to see: whoever sits under a canopy, else the hatch, else its points on the side,
 * else (stacked parts only, so no flat one is turned edge on) the side its mesh has more of.
 */
function frontOf(d: PartDef, g: THREE.Group): [number, number] | null {
  const sides = Object.values(d.nodes ?? {}).reduce(
    (a, n) => [a[0] + n.dir[0], 0, a[2] + n.dir[2]],
    [0, 0, 0],
  );
  for (const v of [d.crew?.sit?.up, d.crew?.hatch, d.airlock?.hatch, sides])
    if (v && Math.hypot(v[0], v[2]) > 0.1) return [v[0], v[2]];
  if (!d.top && !d.bottom) return null;
  g.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(g);
  const mid = box.getCenter(new THREE.Vector3());
  const half = box.getSize(new THREE.Vector3());
  const p = new THREE.Vector3();
  let x = 0,
    z = 0,
    count = 0;
  g.traverseVisible((o) => {
    const at = (o as THREE.Mesh).geometry?.attributes.position;
    for (let i = 0; i < (at?.count ?? 0); i++) {
      p.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld);
      x += p.x - mid.x;
      z += p.z - mid.z;
      count++;
    }
  });
  const enough = 0.08 * (Math.max(half.x, half.z) / 2) * count;
  return count && Math.hypot(x, z) > enough ? [x, z] : null;
}
/** The part as it stands for its picture. */
async function posed(d: PartDef) {
  await haveModels([d.id]);
  // (The camera is on the belly's side: a wing is drawn as the other one of its pair, its white top to us.)
  const g = buildPart(d, undefined, { rot: Math.PI });
  const f = frontOf(d, g);
  // To the camera, and a little to one side of it.
  if (f) g.rotation.y = 0.2 - Math.atan2(f[0], f[1]);
  // A heat shield is tipped to show its ablator face.
  if (d.kind === "shield") g.rotation.x = -1.9;
  return g;
}
async function setUp() {
  const out = document.createElement("canvas");
  out.width = out.height = SIZE;
  pictureContext(out).imageSmoothingQuality = "high";
  return { ...(await studio(SIZE * 2, SIZE * 2)), out, first: true }; // drawn at twice the size: finer once it is shrunk
}
/** Close on the face, from a little to one side: the helmet fills the picture, and whatever is on it is all in view. s: how tall they are. */
function frameFace(cam: THREE.PerspectiveCamera, m: CrewModel) {
  const s = m.who.size;
  const k = BODY.head * s;
  const more = Math.max(0, (m.hatTop - BODY.eye) / BODY.head - 0.27); // above what is seen anyway
  const mid = BODY.eye * s + (more / 2) * k;
  cam.fov = 25 + more * 46;
  cam.position.set(0.27 * k, mid + 0.06 * k, 1.17 * k);
  cam.lookAt(-0.008 * k, mid + 0.025 * k, 0);
  cam.updateProjectionMatrix();
}
/** Photograph a model: all of it from the usual 3/4 view, or a portrait (head and shoulders, from the front). */
async function shoot(g: THREE.Group, portrait?: CrewModel): Promise<string> {
  const { r, out } = await expose(g, portrait);
  const c2 = out.getContext("2d")!;
  c2.clearRect(0, 0, SIZE, SIZE);
  c2.drawImage(r.domElement, 0, 0, SIZE, SIZE);
  const blob = await new Promise<Blob | null>((res) =>
    out.toBlob(res, "image/png"),
  );
  if (!blob) throw new Error("thumb");
  return URL.createObjectURL(blob);
}
/** The picture is on the small renderer's canvas until the next one. */
async function expose(g: THREE.Group, portrait?: CrewModel) {
  ctx ??= await setUp();
  const { r, scene, cam, out } = ctx;
  g.traverse((o) => {
    o.castShadow = o.receiveShadow = false;
  });
  scene.add(g);
  const box = new THREE.Box3().setFromObject(g);
  const c = box.getCenter(new THREE.Vector3());
  const rad = box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const dist = (rad / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2))) * 1.02;
  cam.position
    .copy(c)
    .add(new THREE.Vector3(0.62, 0.38, 0.78).normalize().multiplyScalar(dist));
  cam.lookAt(c);
  if (portrait) frameFace(cam, portrait);
  else {
    cam.fov = 30;
    cam.near = 0.01;
  }
  cam.updateProjectionMatrix();
  // (The first has shaders built that the rest go by.)
  if (ctx.first) {
    ctx.first = false;
    await ctx.ahead.build(() => r.render(scene, cam));
  }
  r.render(scene, cam);
  scene.remove(g);
  return { r, out };
}

/**
 * Once the queue has been idle a few seconds, drop the renderer: its GPU device goes, and every part's
 * buffers and pipelines with it. The next thumbnail (a new livery) sets it up again.
 */
let idle = 0;
function releaseWhenIdle() {
  clearTimeout(idle);
  idle = window.setTimeout(
    () => {
      queue = queue
        .then(async () => {
          const c = ctx;
          ctx = null;
          if (!c) return;
          c.scene.environment?.dispose();
          await c.r.dispose();
        })
        .catch((e) => console.warn("Thumbnail renderer not released", e));
    },
    document.body.classList.contains("editing") ? 60_000 : 4_000,
  ); // the builder's list asks for more as it is scrolled
}

/** Forget every image (the livery changed); the next partThumb renders afresh. */
export function clearThumbs() {
  for (const u of cache.values())
    setTimeout(() => URL.revokeObjectURL(u), 2000);
  cache.clear();
  waiting.clear();
}

/** The part's thumbnail URL (cached); renders on first ask. */
export const partThumb = (d: PartDef) => ask(d.id, () => render(d));
/** The same picture at twice the size, to be drawn from: for the headset's palette, seen from close by. Not kept here. */
export const partPicture = (d: PartDef) => picture(() => posed(d));
export function picture(
  make: () => THREE.Group | Promise<THREE.Group>,
): Promise<ImageBitmap> {
  const p = queue.then(async () => {
    const { r } = await expose(await make());
    return createImageBitmap(r.domElement);
  });
  queue = p.catch(() => undefined);
  releaseWhenIdle();
  return p;
}
/** A crew member's portrait, the same way. */
export function crewPicture(c: CrewMember): Promise<ImageBitmap> {
  const p = queue.then(async () => {
    const m = new CrewModel(c, true);
    m.sculpted!.set(restingFace(c));
    m.filmPose(0, [0, 0, 0]);
    try {
      return await createImageBitmap((await expose(m.group, m)).r.domElement);
    } finally {
      m.dispose();
    }
  });
  queue = p.catch(() => undefined);
  releaseWhenIdle();
  return p;
}
const look = (c: CrewMember) =>
  `${c.id}:${c.role}:${c.outfit ?? ""}:${(c.gear ?? []).join()}`;
/** A crew member's portrait, the same way. */
export const crewThumb = (c: CrewMember) =>
  ask(`crew:${look(c)}`, async () => {
    const m = new CrewModel(c, true);
    m.sculpted!.set(restingFace(c));
    m.filmPose(0, [0, 0, 0]);
    try {
      return await shoot(m.group, m);
    } finally {
      m.dispose();
    }
  });
/**
 * A crew member in some mood, as frames side by side (crewFilm.ts says what they do, ui/face.ts plays it). Made once, a
 * frame at a time between the game's own, and the last dozen kept.
 */
const films = new Map<string, Promise<HTMLCanvasElement>>();
export function crewFilm(
  c: CrewMember,
  mood: Mood,
): Promise<HTMLCanvasElement> {
  const id = kept(`${look(c)}:${mood}`);
  const hit = films.get(id);
  if (hit) {
    films.delete(id);
    films.set(id, hit);
    return hit;
  }
  const made = queue.then(async () => {
    ctx ??= await setUp();
    const { r, scene, cam } = ctx;
    const m = new CrewModel(c, true);
    const out = document.createElement("canvas");
    const s = FILM.size;
    out.width = s * FILM.across;
    out.height = s * Math.ceil(FILM.frames / FILM.across);
    const g = pictureContext(out);
    g.imageSmoothingQuality = "high";
    m.group.traverse((o) => {
      o.castShadow = o.receiveShadow = false;
    });
    scene.add(m.group);
    try {
      for (let i = 0; i < FILM.frames; i++) {
        const { face, head } = filmed(c, mood, i / FILM.frames);
        m.sculpted!.set(face);
        m.filmPose(i / FILM.frames, head);
        frameFace(cam, m);
        r.render(scene, cam);
        g.drawImage(
          r.domElement,
          (i % FILM.across) * s,
          Math.floor(i / FILM.across) * s,
          s,
          s,
        );
        await new Promise((ok) => setTimeout(ok, 8));
      }
    } finally {
      m.dispose();
    }
    return out;
  });
  queue = made.catch(() => films.delete(id));
  releaseWhenIdle();
  films.set(id, made);
  while (films.size > 12) films.delete(films.keys().next().value!);
  return made;
}
/** Anything else there is a model of. */
export const modelThumb = (id: string, make: () => THREE.Group) =>
  ask(id, () => shoot(make()));
/** A picture kept is strong or not, as it was drawn: one of each. */
const kept = (id: string) => (vividNow() ? `${id}:p3` : id);
function ask(of: string, make: () => Promise<string>): Promise<string> {
  const id = kept(of);
  const hit = cache.get(id);
  if (hit) return Promise.resolve(hit);
  let p = waiting.get(id);
  if (!p) {
    p = queue
      .then(() => make())
      .then((u) => {
        cache.set(id, u);
        return u;
      });
    queue = p.catch(() => undefined);
    releaseWhenIdle();
    waiting.set(id, p);
  }
  return p;
}
