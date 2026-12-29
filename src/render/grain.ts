import * as THREE from "three/webgpu";
import {
  dot,
  materialRoughness,
  modelViewMatrix,
  normalGeometry,
  normalLocal,
  normalView,
  normalize,
  positionGeometry,
  positionLocal,
  select,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { LIGHT, headsetLevel } from "../quality";

// Grain seen close: relief on what is otherwise painted flat.
// Loaded by the suits, so it imports nothing of the terrain (which brings ui/ with it).

type Node = any;

/** Perturb a view-space normal by the slope of a height field (planet-fixed axes, which are the tile's own; m per m). */
export function bump(n: Node, slope: Node): Node {
  const g = modelViewMatrix.mul(vec4(slope, 0)).xyz;
  return normalize(n.sub(g.sub(n.mul(dot(g, n)))));
}

/** Kept by hand ("on" or "off") over what the device has. */
const KEY = "spacerace.closeUp.v1";

/**
 * Close-up detail: on at a computer, and on a headset by itself from Medium up; off on phones and the headset's two lowest.
 * Read when a material is made: a change shows at the next load, so no shader is built in play.
 */
export function closeUp(): boolean {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "on" || v === "off") return v === "on";
  } catch {
    /* private mode */
  }
  if (!LIGHT) return true;
  return (
    navigator.userAgent.includes("OculusBrowser") && headsetLevel() !== "low"
  );
}
const flagOf = () => uniform(closeUp() ? 1 : 0);
let flag: ReturnType<typeof flagOf> | null = null;
/** The same for a shader that branches on it. */
export const CLOSE_UP = () => (flag ??= flagOf());

/** Pixels a side of the tile, and across one thread of its weave. */
const TILE = 128;
const THREAD = 8;
let tile: THREE.DataTexture | null = null;
/** One wrapping tile, made once. R, G: a weave's slope across and up. B: its shade. A: brushed streaks, running across. */
function grainTile(): THREE.DataTexture {
  if (tile) return tile;
  const noise = (a: number, b: number) => {
    const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return v - Math.floor(v) - 0.5;
  };
  const wrap = (i: number) => (i + TILE) % TILE;
  const hump = (i: number) =>
    Math.sin((Math.PI * ((i % THREAD) + 0.5)) / THREAD);
  /** A plain weave: the two ways of thread take turns on top. */
  const height = (x: number, y: number) =>
    (Math.floor(x / THREAD) + Math.floor(y / THREAD)) % 2
      ? hump(x) * (0.6 + 0.4 * hump(y))
      : hump(y) * (0.6 + 0.4 * hump(x));
  const steepest = Math.sin(Math.PI / THREAD);
  const data = new Uint8Array(TILE * TILE * 4);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const i = (y * TILE + x) * 4;
      const dx = height(wrap(x + 1), y) - height(wrap(x - 1), y);
      const dy = height(x, wrap(y + 1)) - height(x, wrap(y - 1));
      data[i] = byte(127.5 + (dx / 2 / steepest) * 127.5);
      data[i + 1] = byte(127.5 + (dy / 2 / steepest) * 127.5);
      // (each thread a little its own, about a middle grey)
      data[i + 2] = byte(
        127.5 +
          (height(x, y) - 0.6) * 100 +
          (noise(Math.floor(x / THREAD), 1) +
            noise(Math.floor(y / THREAD), 2)) *
            60,
      );
      // Streaks: each row its own, drifting slowly along it.
      const at = x / 32;
      const k = Math.floor(at);
      const f = at - k;
      data[i + 3] = byte(
        127.5 +
          noise(y, 3) * 150 +
          (noise(y, 4 + k) * (1 - f) + noise(y, 4 + ((k + 1) % 4)) * f) * 100,
      );
    }
  tile = new THREE.DataTexture(data, TILE, TILE);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.magFilter = THREE.LinearFilter;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.generateMipmaps = true;
  tile.anisotropy = 2;
  tile.needsUpdate = true;
  return tile;
}

/** Of each kind: metres across and up that one tile covers, how steep its threads, how much its roughness varies. */
const KINDS = {
  fabric: { across: 0.06, up: 0.06, depth: 0.35, rough: 0.1 },
  pad: { across: 0.08, up: 0.08, depth: 0.25, rough: 0.1 },
  suit: { across: 0.04, up: 0.04, depth: 0.3, rough: 0.1 },
  /** (brushed: no relief) */
  locker: { across: 0.3, up: 0.08, depth: 0, rough: 0.25 },
};

/**
 * Gives a material its grain, laid over each face along whichever of the mesh's own axes it looks down most.
 * The colour stays; far off the mips come to the plain material again.
 * On a suit they are the pose it was made in, so the weave stays on a limb that moves.
 */
export function grained(
  m: THREE.MeshStandardNodeMaterial,
  kind: keyof typeof KINDS,
): THREE.MeshStandardNodeMaterial {
  const { across, up, depth, rough } = KINDS[kind];
  const worn = kind === "suit";
  const n = (worn ? normalGeometry : normalLocal).abs();
  const p = worn ? positionGeometry : positionLocal;
  const onX = n.x.greaterThan(n.y).and(n.x.greaterThan(n.z));
  const onY = n.y.greaterThan(n.z);
  const uv = select(onX, p.zy, select(onY, p.xz, p.xy));
  const read = texture(grainTile(), uv.div(vec2(across, up)));
  if (depth) {
    const s = read.rg.mul(2).sub(1).mul(depth);
    const slope = select(
      onX,
      vec3(0, s.y, s.x),
      select(onY, vec3(s.x, 0, s.y), vec3(s.x, s.y, 0)),
    );
    m.normalNode = bump(normalView, slope);
  }
  m.roughnessNode = materialRoughness.add(
    (depth ? read.b : read.a).sub(0.5).mul(rough),
  );
  return m;
}

/** A suit's cloth: woven where close-up detail is on. */
export function suitCloth(
  of: THREE.MeshStandardMaterialParameters,
): THREE.Material {
  if (!closeUp()) return new THREE.MeshStandardMaterial(of);
  const m = grained(new THREE.MeshStandardNodeMaterial(of), "suit");
  m.userData.tinted = true; // (with the suit: suitTint.ts)
  return m;
}

/**
 * A normal map from a drawing of heights in greys, made once: one read a pixel, and the same at every distance.
 * depth: how steep, as the slope that a step from black to white in one pixel comes to.
 */
export function reliefTex(
  size: number,
  depth: number,
  draw: (g: CanvasRenderingContext2D) => void,
  repeatX = 1,
): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  draw(g);
  const img = g.getImageData(0, 0, size, size);
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = img.data[i * 4] / 255;
  // Softened, so that a step is a short bevel rather than a line a pixel wide. The drawing tiles.
  const at = (from: Float32Array, x: number, y: number) =>
    from[((y + size) % size) * size + ((x + size) % size)];
  const soft = new Float32Array(h.length);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++)
          sum += at(h, x + i, y + j) * (2 - Math.abs(i)) * (2 - Math.abs(j));
      soft[y * size + x] = sum / 16;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      // (+y of the map is up the canvas)
      const nx = ((at(soft, x - 1, y) - at(soft, x + 1, y)) * depth) / 2;
      const ny = ((at(soft, x, y + 1) - at(soft, x, y - 1)) * depth) / 2;
      const l = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      img.data[i] = Math.round((nx / l) * 127.5 + 127.5);
      img.data[i + 1] = Math.round((ny / l) * 127.5 + 127.5);
      img.data[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.x = repeatX;
  t.anisotropy = 2;
  return t;
}
