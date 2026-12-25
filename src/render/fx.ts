import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";

/**
 * Transparent effects (plume, smoke, vapor, fire) render in their own pass on this layer, depth-tested
 * against the world but writing no depth, and are laid over the sky composite afterwards. Drawn in the
 * world pass they would either be painted over by clouds/haze (no depth) or hide the sky behind their
 * faint edges (depth), which made the plume look like an opaque balloon.
 */
export const FX_LAYER = 2;
/** Liquids (leakSpray.ts): drawn as soft blobs into a picture of their own, which the sky lays over as one surface. */
export const LIQUID_LAYER = 3;
/** 1 while any liquid is about: its pass isn't drawn otherwise. */
export const liquid = uniform(0);

/** The way to the sun (world axes), kept current by the sky. */
export const sunWorld = new THREE.Vector3(0, 1, 0);

/** VR draws the effects straight into the picture, whose alpha has to stay 1: three.js darkens what has less. */
let made: THREE.Material[] | null = null;
let straight = false;
const alphaOf = (m: THREE.Material) => {
  m.blendSrcAlpha = straight ? THREE.OneMinusDstAlphaFactor : THREE.ZeroFactor;
  if (straight) m.blendDstAlpha = THREE.OneFactor;
};
/** Remember every effect made from now on, so that they can be switched (the VR page only). */
export function trackFx() {
  made ??= [];
}
/** on: drawn straight into the picture (in a headset); off: into the pass the sky lays over the world. */
export function fxStraight(on: boolean) {
  if (on === straight) return;
  straight = on;
  for (const m of made ?? []) {
    alphaOf(m);
    if (!on) m.blendDstAlpha = m.blendDst;
  }
}

/**
 * Blend so the pass (cleared to rgb 0, a 1) holds premultiplied light in rgb and the transmittance of
 * everything behind in a: 'add' glows without hiding anything, 'over' covers by its alpha.
 */
export function fxMaterial<M extends THREE.Material>(
  m: M,
  mode: "add" | "over",
): M {
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.CustomBlending;
  m.blendEquation = m.blendEquationAlpha = THREE.AddEquation;
  m.blendSrc = THREE.SrcAlphaFactor;
  m.blendDst = mode === "add" ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  m.blendDstAlpha = m.blendDst;
  alphaOf(m);
  made?.push(m);
  return m;
}

/** Every effect made, for as long as something else holds it. */
const all = new Set<WeakRef<THREE.Object3D>>();
/** Those in it already: one sent through toFx again is not kept twice. */
const known = new WeakSet<THREE.Object3D>();
export function toFx(o: THREE.Object3D) {
  o.traverse((c) => {
    c.layers.set(FX_LAYER);
    if (!("material" in c) || known.has(c)) return;
    known.add(c);
    all.add(new WeakRef(c));
  });
}
/** Does this draw anything, as far as it goes itself? In doubt it does. */
function draws(o: THREE.Object3D) {
  const { material, geometry, count } = o as THREE.InstancedMesh;
  if (!Array.isArray(material) && !material.visible) return false;
  const many = geometry as THREE.InstancedBufferGeometry;
  return (many.isInstancedBufferGeometry ? many.instanceCount : count) !== 0;
}
/**
 * Is any effect to be seen in this scene, wherever the camera looks? The effects' pass isn't drawn otherwise. It knows
 * those that went through toFx only: a copy of one (clone) has to go through it too.
 */
export function anyFx(scene: THREE.Object3D): boolean {
  for (const ref of all) {
    const o = ref.deref();
    if (!o) {
      all.delete(ref);
      continue;
    }
    if (!(o.layers.mask & (1 << FX_LAYER)) || !draws(o)) continue;
    let p: THREE.Object3D | null = o;
    while (p?.visible && p !== scene) p = p.parent;
    if (p === scene && p.visible) return true;
  }
  return false;
}
