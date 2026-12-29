import * as THREE from "three/webgpu";
import {
  clamp,
  exp,
  float,
  fract,
  mix,
  sin,
  smoothstep,
  texture,
  vec2,
} from "three/tsl";
import { pluginImage } from "../plugins/files";
import type { Body, Ring } from "../sim/bodies";
import { quatOf } from "./turn";

type Node = any;

/** How dark the thickest part of a ring makes what it throws its shadow on (what is left is the sky's light). */
export const DARKEST = 0.85;

/** A strip of its look, inside to outside, from a mod's world files (<mod>/<file>). */
async function strip(ref: string): Promise<THREE.Texture> {
  const [mod, file] = ref.split("/");
  const url = await pluginImage(mod, `worlds/${file}`);
  if (!url) throw new Error(`there is no ${file} in "${mod}"`);
  const blob = await (await fetch(url)).blob();
  URL.revokeObjectURL(url);
  const pic = await createImageBitmap(blob);
  const t = new THREE.Texture(pic);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.flipY = false;
  t.needsUpdate = true;
  t.onUpdate = () => pic.close();
  return t;
}

/** How thick a ring is at t (0 inside, 1 outside) when it has no picture: broad bands, fine ones, one gap, soft edges. */
export function ringBands(t: Node, seed: Node, ripple?: Node): Node {
  const k = seed.mod(7).add(7);
  const broad = sin(t.mul(k.mul(6.28318)).add(seed))
    .mul(0.5)
    .add(0.5);
  const fine = sin(t.mul(61).add(seed.mul(1.7)))
    .mul(0.5)
    .add(0.5);
  const dens = float(0.45).add(broad.mul(0.3)).add(fine.mul(0.25));
  const at = seed.mul(0.137).mod(0.4).add(0.3);
  const gap = float(1).sub(
    smoothstep(
      0.025,
      0.004,
      t
        .sub(at)
        .sub(ripple ?? 0)
        .abs(),
    ).mul(0.9),
  );
  const edge = smoothstep(0, 0.05, t).mul(smoothstep(1, 0.93, t));
  return clamp(dens.mul(gap).mul(edge), 0, 1);
}

/** Where along a ring (0..1 round it) its shepherd moon rides, and how far in (0..1 across it): in its gap. */
export const shepherdAt = (seed: number) => ({
  turn: (seed * 0.3819) % 1,
  t: ((seed * 0.137) % 0.4) + 0.3,
});

// Ideas and the strata pattern from "A moon shepherding a ring" in glsl-studies (MIT, Gökay Aydoğan), redone as cheap
// per-pixel lines.
const lines = (y: Node, seed: Node): Node => {
  const i = y.floor();
  const h = (k: Node) =>
    fract(sin(k.mul(127.1).add(seed.mul(311.7))).mul(43758.5));
  const f = y.sub(i);
  return mix(h(i), h(i.add(1)), f.mul(f).mul(float(3).sub(f.mul(2))));
};
/**
 * The fine structure of a ring with no picture: hundreds of thin strata, as in Saturn's, and the wake of its shepherd moon
 * rippling the gap's edges just downstream of it. fine: 0..1, how much of the strata are wider than a pixel (they are
 * left out from afar, where they would shimmer). turn: how far round the ring this pixel is, 0..1.
 */
export function ringFine(
  t: Node,
  turn: Node,
  seed: Node,
  fine: Node,
  sh: { turn: number; t: number },
) {
  const s = seed.mul(1.37);
  const strata = lines(t.mul(210), s)
    .mul(0.55)
    .add(lines(t.mul(870), s.add(4)).mul(0.3).mul(fine))
    .add(lines(t.mul(2900), s.add(9)).mul(0.15).mul(fine));
  const down = fract(turn.sub(sh.turn));
  const wake = smoothstep(0, 0.02, down).mul(exp(down.mul(-9)));
  const ripple = sin(down.mul(6.28318 * 22))
    .mul(wake)
    .mul(0.012);
  return { strata: strata.mul(0.9).add(0.45), ripple };
}

/** Which bands a ring has: its own number, else its place in the list. */
export const bandSeed = (r: Ring, i: number) => r.bands || i + 1;

const pictures = new Map<Ring, Node>();
/** The strip of a ring's picture as a texture node, the same for everything that looks at it (the ring itself, the shadows it casts); blank until it has loaded. */
export function pictureOf(r: Ring, name: string): Node {
  let node = pictures.get(r);
  if (!node) {
    const blank = new THREE.DataTexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
    );
    blank.needsUpdate = true;
    node = texture(blank);
    pictures.set(r, node);
    strip(r.picture!).then(
      (tex) => {
        node.value = tex;
      },
      (e) => console.warn(`A ring of ${name} could not be shown`, e),
    );
  }
  return node;
}

/** How thick ring i of a world is at t (0 at its inner edge, 1 at its outer), 0..1 times its opacity, and the colors of its picture (none without one). */
export function ringLook(
  b: Body,
  r: Ring,
  i: number,
  t: Node,
  /** The ring itself, close enough to show strata and its moon's wake: how round it this pixel is (0..1) and how much fine is seen (0..1). */
  near?: { turn: Node; fine: Node },
) {
  const seen = r.picture ? pictureOf(r, b.name).sample(vec2(t, 0.5)) : null;
  if (seen || !near)
    return {
      thick: (seen ? seen.a : ringBands(t, float(bandSeed(r, i)))).mul(
        r.opacity,
      ),
      rgb: seen ? seen.rgb : null,
    };
  const seed = float(bandSeed(r, i));
  const f = ringFine(t, near.turn, seed, near.fine, shepherdAt(bandSeed(r, i)));
  return {
    thick: ringBands(t, seed, f.ripple)
      .mul(f.strata)
      .mul(r.opacity)
      .mul(1.15)
      .min(1),
    rgb: null,
  };
}

/** The ring's plane: its world's equator (which leans with its axis), leaned by the ring's own tilt. The ring's normal is +Y of this. */
export function ringPlane(b: Body, r: Ring): THREE.Quaternion {
  return quatOf(b, 0)
    .clone()
    .multiply(
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        r.tilt,
      ),
    );
}
