import * as THREE from "three/webgpu";
import { mirrorsCrew } from "./crewMirror";

/** What metal and glass mirror, as the world itself isn't drawn again for that: blue sky, a bright horizon and the ground, +Y up (equirectangular). */
let sky: THREE.CanvasTexture | undefined;
export function skyReflection(): THREE.CanvasTexture {
  if (sky) return sky;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const g = c.getContext("2d")!;
  const blue = g.createLinearGradient(0, 0, 0, 128);
  for (const [at, c] of [
    [0, "#1d3f73"],
    [0.38, "#5f93cf"],
    [0.49, "#e8f3ff"],
    [0.52, "#6d7f8a"],
    [0.7, "#34423c"],
    [1, "#14181c"],
  ] as const) {
    blue.addColorStop(at, c);
  }
  g.fillStyle = blue;
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = "rgba(255,255,255,0.75)"; // a few bright patches, so turning the ship moves a glint
  for (const [x, y, w] of [
    [30, 30, 26],
    [118, 44, 14],
    [190, 22, 34],
  ]) {
    g.fillRect(x, y, w, 7);
  }
  // Bright cloud and dark land by turns round the horizon: an upright hull mirrors only that, and with it all alike it looks matt.
  for (const [x, w, tone] of [
    [20, 26, "255,255,255"],
    [58, 30, "22,30,40"],
    [100, 18, "255,255,255"],
    [136, 34, "22,30,40"],
    [172, 14, "255,255,255"],
    [214, 36, "22,30,40"],
  ] as const) {
    const side = g.createLinearGradient(x - w, 0, x + w, 0);
    side.addColorStop(0, `rgba(${tone},0)`);
    side.addColorStop(0.5, `rgba(${tone},0.8)`);
    side.addColorStop(1, `rgba(${tone},0)`);
    g.fillStyle = side;
    g.fillRect(x - w, 40, w * 2, 56);
  }
  sky = new THREE.CanvasTexture(c);
  sky.colorSpace = THREE.SRGBColorSpace;
  sky.mapping = THREE.EquirectangularReflectionMapping;
  return sky;
}

/** What mirrors that sky, and how much of it next to window glass. */
const metals = new Map<THREE.MeshStandardMaterial, number>();
/** Metal of a model: it has no color of its own, so with nothing to mirror it would be black. Anything else is left alone. */
export function shiny<M extends THREE.Material>(m: M): M {
  const x = m as unknown as THREE.MeshStandardMaterial;
  if (!x.isMeshStandardMaterial || !(x.metalness > 0.5)) return m;
  x.envMap ??= skyReflection();
  mirrorsCrew(x);
  metals.set(x, 1);
  x.addEventListener("dispose", () => metals.delete(x));
  return m;
}
/** How much of the sky a coat of gloss mirrors. */
const GLOSS = 0.9;
/** Painted: a coat of gloss over its color, so the sky and the horizon slide along it as the ship turns. */
export function glossy(
  m: THREE.MeshStandardMaterial,
  roughness: number,
  metalness: number,
  /** Whoever stands by it shows in it (render/crewMirror.ts); not in what they wear themselves. */
  crew = true,
) {
  m.envMap = skyReflection();
  mirrorsCrew(m, crew);
  m.roughness = roughness;
  m.metalness = metalness; // (some metal in the paint: plain paint mirrors next to nothing head-on)
  metals.set(m, GLOSS);
  m.addEventListener("dispose", () => metals.delete(m));
}
/** A copy of a material goes on as it does: turned and dimmed with the rest. */
export function shineAs<M extends THREE.Material>(
  copy: M,
  base: THREE.Material,
) {
  const share = metals.get(base as THREE.MeshStandardMaterial);
  const m = copy as unknown as THREE.MeshStandardMaterial;
  const node = (base as unknown as { envNode?: { crew: boolean } }).envNode;
  if (node) mirrorsCrew(m, node.crew);
  if (share === undefined) return copy;
  metals.set(m, share);
  m.addEventListener("dispose", () => metals.delete(m));
  return copy;
}
/** What it mirrors: the sky as gloss does (1), those beside it (2), both (3), nothing (0); null: something else. */
export function mirrored(m: THREE.MeshStandardMaterial) {
  if (m.envMap && (m.envMap !== sky || metals.get(m) !== GLOSS)) return null;
  const node = (m as unknown as { envNode?: { crew: boolean } }).envNode;
  return +!!m.envMap + 2 * +!!node?.crew;
}
/** Turned and dimmed as this one is. */
export function shineLike(g: THREE.MeshStandardMaterial) {
  for (const [m, share] of metals) {
    m.envMapIntensity = g.envMapIntensity * share;
    m.envMapRotation.copy(g.envMapRotation);
  }
}
