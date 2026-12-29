import { shiny } from "./shine";
import { Q } from "../quality";
import * as THREE from "three/webgpu";
import type { Glow } from "../vessel/glow";

/**
 * Parts that glow or change color (a part file's "glow", src/vessel/glow.ts). A part gets copies of only the materials that
 * change, so the model's own stay shared; the copies go when the part is freed. A color change sets uniforms only: no shader is built.
 */
interface Surface {
  glow: Glow;
  mats: THREE.MeshStandardMaterial[];
  /** "add" only: the shells, which are not drawn at all while black. */
  shells: THREE.Mesh[];
  colors: THREE.Color[];
  /** Where it stands, 0..1; null: it hasn't been driven yet. */ now:
    number | null;
}
export interface Glower {
  surfaces: Surface[];
  drives: Set<Glow["drive"]>;
}
const glowers = new WeakMap<THREE.Object3D, Glower>();
const tmp = new THREE.Color();

/** Where one surface stands at x (0..1): its color between its keys, painted on its materials. */
function paint(s: Surface, x: number) {
  const k = s.glow.keys;
  let i = 1;
  while (i < k.length - 1 && k[i][0] < x) i++;
  const a = k[i - 1];
  const b = k[i];
  const w = b[0] - a[0];
  const t = x <= a[0] ? 0 : x >= b[0] ? 1 : (x - a[0]) / w;
  tmp.copy(s.colors[i - 1]).lerp(s.colors[i], t);
  if (s.glow.as === "add") {
    // An additive glow is drawn at twice its colour.
    tmp.multiplyScalar(2);
    for (const m of s.mats) m.color.copy(tmp);
    const on = Q().shells && tmp.r + tmp.g + tmp.b > 0.003;
    for (const o of s.shells) o.visible = on;
    return;
  }
  for (const m of s.mats)
    (s.glow.as === "glow" ? m.emissive : m.color).copy(tmp);
}

/** A soft glow shell or card: unlit, only adds its picture's light, and hides what is behind it no more than a flame does. */
function shell(from: THREE.MeshStandardMaterial) {
  const m = new THREE.MeshBasicMaterial({
    map: from.map,
    color: 0x000000,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  m.name = from.name;
  return m as unknown as THREE.MeshStandardMaterial;
}

/** Give a freshly cloned part model its own copies of the materials its glow names. null: it has none of them. */
export function glowParts(
  g: THREE.Object3D,
  body: THREE.Object3D,
  glow: Glow[],
): Glower | null {
  const copies = new Map<THREE.Material, THREE.Material>();
  const made: THREE.Material[] = [];
  const surfaces: Surface[] = [];
  for (const glow1 of glow) {
    const mats: THREE.MeshStandardMaterial[] = [];
    const shells: THREE.Mesh[] = [];
    body.traverse((o) => {
      const m = o as THREE.Mesh;
      if (
        !m.isMesh ||
        Array.isArray(m.material) ||
        m.material.name !== glow1.material
      )
        return;
      let c = copies.get(m.material);
      if (!c) {
        c =
          glow1.as === "add"
            ? shell(m.material as THREE.MeshStandardMaterial)
            : shiny(m.material.clone());
        c.userData.glows = true; // (its color changes at any time: endCaps.ts coatOf)
        copies.set(m.material, c);
        made.push(c);
      }
      m.material = c;
      if (glow1.as === "add") {
        shells.push(m);
        m.castShadow = false; // a shell throws no shadow on its own hull
      }
      if (!mats.includes(c as THREE.MeshStandardMaterial))
        mats.push(c as THREE.MeshStandardMaterial);
      m.addEventListener("dispose" as never, () => {
        for (const x of made) x.dispose();
      }); // freeObjects (free.ts) says so
    });
    if (!mats.length) continue;
    const s: Surface = {
      glow: glow1,
      mats,
      shells,
      colors: glow1.keys.map((k) => new THREE.Color(k[1])),
      now: null,
    };
    paint(s, 0);
    surfaces.push(s);
  }
  if (!surfaces.length) return null;
  const out: Glower = {
    surfaces,
    drives: new Set(surfaces.map((s) => s.glow.drive)),
  };
  glowers.set(g, out);
  return out;
}

/** The part's glow, if it has one. */
export const glowerOf = (g: THREE.Object3D) => glowers.get(g);

/** Move what a drive moves to x (0..1). dt: s since the last time, for surfaces that follow slowly (the first time, they jump). */
export function drive(gl: Glower, which: Glow["drive"], x: number, dt = 0) {
  if (!gl.drives.has(which)) return;
  const v = Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0;
  for (const s of gl.surfaces) {
    if (s.glow.drive !== which) continue;
    const by = s.glow.seconds && dt > 0 ? dt / s.glow.seconds : 1;
    const now =
      s.now === null || by >= 1
        ? v
        : s.now + Math.max(-by, Math.min(by, v - s.now));
    if (now === s.now) continue;
    paint(s, (s.now = now));
  }
}
