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

/** s the shimmer lasts: half way its stars are closest about whoever beams in, which is when they are there. */
export const LONG = 2;
/** The bands the stars wind up in, round whoever comes. */
const ARMS = 3;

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
    cos(a).mul(r),
    high.add(k.mul(0.5)).add(gone.mul(0.4).mul(h(6).sub(0.4))),
    sin(a).mul(r),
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
  const m = as ? (made.near ??= stars(false)) : (made.far ??= stars(true));
  const p = new THREE.Sprite(m);
  p.count = many();
  p.userData.t0 = performance.now();
  p.position.copy(at);
  if (as) p.quaternion.copy(as.q);
  p.scale.setScalar(as?.size ?? 1);
  p.frustumCulled = false;
  p.renderOrder = 10;
  parent.add(p);
}
