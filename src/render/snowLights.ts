/**
 * snowLights.ts: coloured lights strung over the snow, seen from a distance (a mod's `snow_lights`, holidays').
 *
 * Points of light some ten pixels apart whatever the height, at two sizes that blend into each other as one comes nearer
 * (as the night lights of nightLights.ts). Each is a soft disc several pixels wide, so none is finer than the screen
 * shows: they don't sparkle as the world turns.
 */
import * as THREE from "three/webgpu";
import {
  atan,
  exp2,
  float,
  floor,
  fract,
  log2,
  mix,
  mx_cell_noise_float,
  select,
  smoothstep,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { SPARKLE } from "./groundNoise";

type Node = any;

const MOST = 8;
/** How many of its places have a light with a mod's `much` at 1: more, and they run together. */
const FULL = 0.45;
/** How many of the places for a light have one, 0 to 1. 0: none, and the snow is as the game's own. */
export const SNOW_LIGHTS = uniform(0);
const count = uniform(1);
const colors = Array.from({ length: MOST }, () =>
  uniform(new THREE.Color(1, 1, 1)),
);

/** The far ground's look this frame: a mod's lights and sparkle, and the world's own sparkle. */
export function groundLook(
  lights: { colors: number[]; much: number } | undefined,
  sparkle: { on: boolean } | undefined,
  world: { sparkle?: boolean },
) {
  setSnowLights(lights);
  SPARKLE.value = sparkle?.on || world.sparkle ? 1 : 0;
}

/** Takes a mod's value, or none. */
function setSnowLights(v?: { colors: number[]; much: number } | null) {
  const much = v ? Math.max(0, Math.min(1, v.much)) : 0;
  SNOW_LIGHTS.value = v?.colors.length ? much : 0;
  if (!v?.colors.length) return;
  const n = Math.min(MOST, v.colors.length);
  count.value = n;
  for (let i = 0; i < n; i++) colors[i].value.setHex(v.colors[i]);
}

/** Where p is on the ground, as m across one of a cube's six faces, and which: x, y, face. Even to a third all over. */
function onFace(p: Node): Node {
  const a = p.abs().toVar();
  const x = a.x.greaterThanEqual(a.y).and(a.x.greaterThanEqual(a.z));
  const y = a.y.greaterThanEqual(a.z);
  // (the way out of the face last)
  const pick = select as (is: Node, a: Node, b: Node) => Node;
  const q = pick(x, p.yzx, pick(y, p.zxy, p)).toVar();
  const face = pick(x, float(0), pick(y, float(2), float(4)));
  const across = (v: Node): Node => atan(v.div(q.z.abs())).mul(p.length());
  return vec3(across(q.x), across(q.y), face.add(step(0, q.z)));
}
/**
 * The lights at p (planet-fixed m): vec4(colour, how much of the pixel is light). fw: m that a pixel covers.
 * They are laid out over the ground, not through space: the round ground cuts a grid in space in rows and rings.
 */
export function snowLights(p: Node, fw: Node): Node {
  // With sparkle on (groundNoise.ts) they are finer, a pixel or two, and twinkle as the world turns.
  const size = log2(fw.mul(mix(float(11), float(4), SPARKLE))).toVar();
  const at = onFace(p).toVar();
  const points = (n: Node) => {
    const q = at.xy.div(exp2(n)).toVar();
    const first = floor(q.sub(0.5)).toVar();
    // Each is anywhere in its cell, so it may reach into the next: the four cells round here are asked, the brightest shows.
    const best = vec2(0).toVar(); // how much, and its number
    for (const [i, j] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const cell = first.add(vec2(i, j)).toVar();
      const its = mx_cell_noise_float(
        vec3(cell, at.z.mul(31).add(n.mul(7))),
      ).toVar();
      const r = q
        .sub(cell)
        .sub(fract(its.mul(vec2(71.3, 137.9))))
        .length();
      const a = step(
        float(1).sub(SNOW_LIGHTS.mul(FULL)),
        fract(its.mul(293.1)),
      ).mul(smoothstep(0.34, 0.14, r));
      best.assign(select(a.greaterThan(best.x), vec2(a, its), best));
    }
    const pick = floor(fract(best.y.mul(517.7)).mul(count));
    let c: Node = vec3(colors[0] as any);
    for (let k = 1; k < MOST; k++)
      c = mix(c, vec3(colors[k] as any), step(k, pick));
    return vec4(c.mul(best.x), best.x);
  };
  const n = floor(size).toVar();
  const o = mix(points(n), points(n.add(1)), fract(size)).toVar();
  // The colour of what is lit, and how much is.
  return vec4(o.xyz.div(o.w.max(1e-4)), o.w);
}
