import * as THREE from "three/webgpu";
import {
  abs,
  cos,
  float,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { Q, settings } from "../quality";
import { coatLook } from "./endCaps";

/** s the shimmer lasts: half way its stars are closest about whoever beams in, which is when they are there. */
export const LONG = 2;
/** The bands the stars wind up in, round whoever comes. */
const ARMS = 3;

/** How far the stars of one shimmer reach, of a person's: round and along. */
const ONE = new THREE.Vector2(1, 1);
const spread = uniform(ONE.clone()).onObjectUpdate(
  ({ object }) => (object?.userData.spread as THREE.Vector2) ?? ONE,
);

/** How many stars: few where the computer is slow. */
const many = () =>
  ({ low: 500, medium: 1500, high: 3500, ultra: 6000 })[settings.preset] ??
  (Q().scatter < 0.5 ? 500 : 3500);

/** s since it began, for whichever shimmer is being drawn. */
const since = uniform(0).onObjectUpdate(({ object }) => {
  if (!object) return 0;
  const t = (performance.now() - (object.userData.t0 as number)) / 1000;
  // Over: gone once this picture is drawn. (By the clock it is drawn by, not a timer's: they can differ.)
  if (t >= LONG && !object.userData.over) {
    object.userData.over = true;
    queueMicrotask(() => object.removeFromParent());
  }
  return t;
});

/**
 * The stars, all placed and lit by the graphics card from their number and the time: they come in about whoever beams
 * in, wind up and round them in a few bands, twinkle, then drift apart and go out. far: seen from outside, through
 * whatever is in front, and from a long way off, so bigger.
 */
function stars(far: boolean) {
  const h = (n: number) => hash(instanceIndex.add(n * 7919));
  const k = since.div(LONG);
  // They go, not all at once: outward and a little up or down, getting smaller.
  const leaves = h(3).mul(0.15).add(0.55);
  const gone = smoothstep(leaves, leaves.add(0.3), k).toVar();
  const high = h(5).mul(1.5).sub(0.9).toVar();
  const arm = h(1)
    .mul(ARMS)
    .floor()
    .mul((Math.PI * 2) / ARMS);
  const a = arm
    .add(high.mul(3.2))
    .add(h(8).sub(0.5).mul(0.8))
    .add(k.mul(5.5).mul(h(2).mul(0.6).add(0.7)));
  const near = smoothstep(0, 0.4, k).oneMinus().mul(0.7).add(1);
  const r = h(4)
    .mul(0.16)
    .add(0.2)
    .mul(near)
    .add(gone.mul(h(3).mul(0.5).add(0.25)));
  const m = new THREE.SpriteNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: !far,
  });
  m.positionNode = vec3(
    cos(a).mul(r).mul(spread.x),
    high
      .add(k.mul(0.5))
      .add(gone.mul(0.4).mul(h(6).sub(0.4)))
      .mul(spread.y),
    sin(a).mul(r).mul(spread.x),
  );
  // Most are small; a few are big enough to show their rays.
  const twinkle = sin(since.mul(h(6).mul(9).add(7)).add(h(6).mul(40)))
    .mul(0.4)
    .add(0.6);
  m.scaleNode = vec2(
    h(7)
      .pow(8)
      .mul(0.075)
      .add(0.011)
      .mul(far ? 1.7 : 1)
      .mul(twinkle)
      .mul(smoothstep(0, 0.12, k))
      .mul(gone.oneMinus()),
  );
  const tint = h(9);
  m.colorNode = mix(
    mix(vec3(1, 1, 1), vec3(0.55, 0.8, 1), smoothstep(0.2, 0.6, tint)),
    vec3(0.8, 0.6, 1),
    smoothstep(0.75, 0.9, tint),
  );
  // One star: a soft round glow with a bright middle and four faint rays, no edge to it.
  const p = uv().sub(0.5).mul(2);
  const d = length(p);
  const round = smoothstep(1, 0, d).pow(3);
  const rays = max(
    smoothstep(0.07, 0, abs(p.x)),
    smoothstep(0.07, 0, abs(p.y)),
  ).mul(smoothstep(1, 0.1, d));
  m.opacityNode = round.add(rays.mul(0.5)).mul(float(far ? 0.9 : 0.7));
  return m;
}
/** Made the first time somebody beams, and kept: a shimmer is its own time and place, nothing else. */
const made: {
  near?: THREE.SpriteNodeMaterial;
  far?: THREE.SpriteNodeMaterial;
} = {};

/** A shimmer's stars, beginning now. */
function shimmer(far: boolean) {
  const m = far ? (made.far ??= stars(true)) : (made.near ??= stars(false));
  const p = new THREE.Sprite(m);
  p.count = many();
  p.userData.t0 = performance.now();
  p.frustumCulled = false;
  p.renderOrder = 10;
  return p;
}
/**
 * Somebody beaming in: a great many little stars that glow and twinkle, come in about them, wind up and round them,
 * then drift apart and go out. About a person's size, at `at` in `parent`, and never a filled shape.
 * Cheap: one draw, all of it worked out by the graphics card (so it runs in a headset too), and gone by itself.
 * as: which way it stands, if not upright (somebody on their back in a couch), and how big it is, of 1. Without it,
 * it is seen through what is in front of it, and its stars are bigger: from outside, whoever beams in is inside a
 * hull and a long way off.
 */
export function beamIn(
  parent: THREE.Object3D,
  at: THREE.Vector3,
  as?: { q: THREE.Quaternion; size: number },
) {
  const p = shimmer(!as);
  p.position.copy(at);
  if (as) p.quaternion.copy(as.q);
  p.scale.setScalar(as?.size ?? 1);
  parent.add(p);
  return p;
}

/** s whoever or whatever beams in takes to come solid, from when the stars are closest about them. */
export const SOLID = 0.8;

/** A figure or a ship that is coming solid: its shapes, what they are made of, and what they are drawn with meanwhile. */
type Thin = {
  mesh: THREE.Mesh;
  was: THREE.Material | THREE.Material[];
  shadow: boolean;
}[];
interface Thinned {
  parts: Thin;
  mats: THREE.Material[];
}
/**
 * All of a figure or a ship at once, drawn as a grain that fills in: copies of what it is made of, for as long as it
 * takes, so that nobody else's change and nothing is paid when nobody comes. Nothing shows of it until `solid` says
 * how much.
 */
export function thin(figure: THREE.Object3D): Thinned {
  const parts: Thin = [];
  const copies = new Map<THREE.Material, THREE.Material>();
  const copy = (m: THREE.Material) => {
    let c = copies.get(m);
    if (!c) {
      c = m.clone();
      c.userData = { ...m.userData, full: m.opacity };
      // (what is see-through already just gets clearer; the rest fills in grain by grain, still solid to draw)
      if (!m.transparent) c.alphaHash = true;
      c.opacity = 0;
      copies.set(m, c);
    }
    return c;
  };
  figure.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const was = mesh.material;
    parts.push({ mesh, was, shadow: mesh.castShadow });
    mesh.material = Array.isArray(was) ? was.map(copy) : copy(was);
    mesh.castShadow = false;
  });
  return { parts, mats: [...copies.values()] };
}
/** As they were made, again. */
export function thick(t: Thinned) {
  for (const { mesh, was, shadow } of t.parts) {
    // (unless it was given another meanwhile: a suit's tint, render/suitTint.ts)
    const now = mesh.material;
    if (t.mats.includes(Array.isArray(now) ? now[0] : now)) mesh.material = was;
    mesh.castShadow = shadow;
  }
  for (const m of t.mats) m.dispose();
}

/** How solid it is by now, 0..1. */
export function thinned(t: Thinned, solid: number) {
  const k = solid * solid * (3 - 2 * solid);
  for (const m of t.mats) m.opacity = (m.userData.full as number) * k;
}

/** What has just been put somewhere, as it is drawn now; person: a figure, else a whole ship. */
export interface Arrived {
  view: THREE.Object3D;
  person: boolean;
}
interface Arrival {
  of: () => Arrived | null;
  /** When it was asked for, ms. */
  asked: number;
  stars: THREE.Sprite | null;
  /** The stars' middle and size, in the axes of what arrives. */
  at: THREE.Vector3;
  view: THREE.Object3D | null;
  thin: Thinned | null;
}
const arrivals = new Map<string, Arrival>();

/** The box round the solid shapes of a ship, in its own axes. */
function around(view: THREE.Object3D) {
  view.updateWorldMatrix(true, true);
  const back = view.matrixWorld.clone().invert();
  const all = new THREE.Box3();
  const one = new THREE.Box3();
  view.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m.material as THREE.Material).transparent) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    one.copy(m.geometry.boundingBox!);
    all.union(one.applyMatrix4(back.clone().multiply(m.matrixWorld)));
  });
  return all;
}
/** The stars about it, as big as it is. */
function starsFor(a: Arrival, { view, person }: Arrived) {
  let root = view;
  while (root.parent) root = root.parent;
  const box = person ? null : around(view);
  a.at.set(0, 0, 0);
  if (!box || box.isEmpty()) return beamIn(root, a.at);
  const size = box.getSize(new THREE.Vector3());
  // (a person's stars reach 0.28 m round and 0.75 up and down, a little above their middle)
  const wide = Math.max(1, (Math.max(size.x, size.z) * 0.65) / 0.28);
  const tall = Math.max(1, (size.y * 0.57) / 0.75);
  // (each star grows far less than the ship: huge ones would cost much to draw)
  const big = Math.min(4, Math.sqrt(Math.max(wide, tall)));
  box.getCenter(a.at).y -= 0.1 * tall;
  const p = beamIn(root, a.at);
  p.scale.setScalar(big);
  p.userData.spread = new THREE.Vector2(wide / big, tall / big);
  return p;
}
/**
 * This has just been put where it is: stars about it, and it comes solid among them. `of`: what it is drawn with, asked
 * each frame, as that may be built anew; null: not to be seen yet, and it begins when it is. See app/place.ts beamHere.
 */
export function arrive(key: string, of: () => Arrived | null) {
  done(key);
  arrivals.set(key, {
    of,
    asked: performance.now(),
    stars: null,
    at: new THREE.Vector3(),
    view: null,
    thin: null,
  });
}
function done(key: string) {
  const a = arrivals.get(key);
  if (!a) return;
  if (a.thin) thick(a.thin);
  a.stars?.removeFromParent();
  arrivals.delete(key);
}
/** Is it coming solid? (Its pieces aren't to be put together meanwhile.) */
export const arriving = (view: THREE.Object3D) =>
  [...arrivals.values()].some((a) => a.view === view);
/** Once a frame, after everything has been posed. */
export function stepArrivals() {
  const now = performance.now();
  for (const [key, a] of arrivals) {
    const is = a.of();
    if (!a.stars) {
      // (never seen: not now, out of nowhere)
      if (!is) {
        if (now - a.asked > 10_000) arrivals.delete(key);
        continue;
      }
      a.stars = starsFor(a, is);
    }
    const t = (now - (a.stars.userData.t0 as number)) / 1000;
    const solid = Math.min(1, Math.max(0, (t - LONG / 2) / SOLID));
    if (solid >= 1 && a.thin) {
      thick(a.thin);
      a.view = a.thin = null;
    }
    if (t >= LONG) {
      done(key);
      continue;
    }
    if (!is) continue;
    // (they go where it goes)
    is.view.updateWorldMatrix(true, false);
    a.stars.position.copy(a.at).applyMatrix4(is.view.matrixWorld);
    is.view.getWorldQuaternion(a.stars.quaternion);
    if (solid >= 1) continue;
    if (a.view !== is.view) {
      if (a.thin) thick(a.thin);
      a.view = is.view;
      a.thin = thin(is.view);
    }
    thinned(a.thin!, solid);
  }
}

/**
 * What a beam-in draws that nothing else does: its stars, and these ships' and figures' shapes as they are while they
 * come solid. None of it shows: it is for their shaders to be built ahead (app/warming.ts). free: once it isn't kept.
 */
export function beamWarmers(of: THREE.Object3D[]) {
  const group = new THREE.Group();
  const had = new Set<string>();
  const stand = (from: THREE.Mesh) => {
    const all = [from.material].flat();
    // (what is see-through is drawn meanwhile as ever)
    if (all.every((m) => m.transparent)) return;
    const key = [
      from.type,
      from.receiveShadow,
      Object.keys(from.geometry.attributes),
      ...all.map((m) => m.id),
    ].join();
    if (had.has(key)) return;
    had.add(key);
    const m = from.clone(false);
    m.matrixAutoUpdate = false;
    m.matrix.copy(from.matrixWorld);
    group.add(m);
  };
  for (const root of of) {
    root.updateWorldMatrix(true, true);
    root.traverse((o) => (o as THREE.Mesh).isMesh && stand(o as THREE.Mesh));
  }
  // (a ship that lies still has its plain paints drawn as one, merge.ts)
  const paints = new THREE.BufferGeometry();
  const three = (size: number) =>
    new THREE.BufferAttribute(new Float32Array(3 * size), size);
  for (const [name, size] of [
    ["position", 3],
    ["normal", 3],
    ["uv", 2],
    ["paint", 3],
  ] as const)
    paints.setAttribute(name, three(size));
  paints.setAttribute(
    "finish",
    new THREE.BufferAttribute(new Uint8Array(12), 4, true),
  );
  const one = new THREE.Mesh(paints, coatLook());
  one.receiveShadow = true;
  stand(one);
  const { mats } = thin(group);
  for (const far of [false, true]) {
    const p = shimmer(far);
    p.userData.t0 += 1e9; // (not begun: nothing of it is seen, and it doesn't go)
    group.add(p);
  }
  for (const o of group.children) o.name = "beam";
  return {
    group,
    free: () => {
      for (const m of mats) m.dispose();
      paints.dispose();
    },
  };
}
