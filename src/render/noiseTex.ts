import * as THREE from "three/webgpu";
import { texture } from "three/tsl";

type Node = any;

/** Lattice cells across the baked texture (it tiles every PERIOD cells). */
export const NOISE_PERIOD = 8;
const SIZE = 64;
let tex: THREE.DataTexture | null = null;

/** Tileable 2D gradient (Perlin) noise baked once, r channel = noise·0.5+0.5. Replaces per-pixel mx_noise_float in sprites. */
function bake(): THREE.DataTexture {
  if (tex) return tex;
  const P = NOISE_PERIOD;
  const g = new Float32Array(P * P * 2);
  let s = 12345;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < P * P; i++) {
    const a = rnd() * Math.PI * 2;
    g[i * 2] = Math.cos(a);
    g[i * 2 + 1] = Math.sin(a);
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const dotG = (ix: number, iy: number, dx: number, dy: number) => {
    const k = (((iy % P) + P) % P) * P + (((ix % P) + P) % P);
    return g[k * 2] * dx + g[k * 2 + 1] * dy;
  };
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const fx = (x / SIZE) * P;
      const fy = (y / SIZE) * P;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const dx = fx - ix;
      const dy = fy - iy;
      const u = fade(dx);
      const v = fade(dy);
      const a = dotG(ix, iy, dx, dy);
      const b = dotG(ix + 1, iy, dx - 1, dy);
      const c = dotG(ix, iy + 1, dx, dy - 1);
      const d = dotG(ix + 1, iy + 1, dx - 1, dy - 1);
      const n = a + (b - a) * u + (c + (d - c) * u - (a + (b - a) * u)) * v;
      const o = (y * SIZE + x) * 4;
      data[o] =
        data[o + 1] =
        data[o + 2] =
          Math.max(0, Math.min(255, Math.round((n * 1.4 * 0.5 + 0.5) * 255)));
      data[o + 3] = 255;
    }
  }
  tex = new THREE.DataTexture(
    data,
    SIZE,
    SIZE,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Noise in about −1..1 at `uvCells` (in lattice cells; tiles every NOISE_PERIOD). */
export function bakedNoise(uvCells: Node): Node {
  return texture(bake(), uvCells.div(NOISE_PERIOD)).r.mul(2).sub(1);
}
