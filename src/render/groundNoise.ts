// The ground's noise, read from small tiling 3D textures (64³, baked once) instead of being
// computed per pixel, as the ground often fills the screen.
// Same in spirit as MaterialX's noise: gradient noise, about −0.7..0.7, features 1 unit across.
// Every texel holds (value, slope xyz). Bump lighting uses the stored slope: taking it from the difference
// between pixels would show the texture's linear blending as facets, and the GPU's 256 blend steps as hatching.
// Each layer fades out as it shrinks below a pixel (fw: units per pixel).

import * as THREE from "three/webgpu";
import { Q } from "../quality";
import {
  Fn,
  If,
  cameraProjectionMatrix,
  dot,
  float,
  fract,
  mx_noise_float,
  normalViewGeometry,
  positionView,
  positionViewDirection,
  renderGroup,
  screenSize,
  sign,
  mix,
  smoothstep,
  texture3D,
  uniform,
  vec3,
  vec4,
} from "three/tsl";

type Node = any;

const N = 64;
const CELLS = 8; // texels and noise cells along an edge
const VALUE = 1.3;
const SLOPE = 3; // what 1 stands for in the 8-bit texels (half floats cost a third more per frame)
const KINDS = ["pair", "single", "spots", "plates"] as const;
const DEEP = N + 2; // each kind's layers, with the last one again before the first and the first after the last, to blend across
let baked: THREE.Data3DTexture | null = null;

/** All in one texture, one kind behind the other: a shader may read 16 textures in all, and the sea needs nearly all of them. pair: two octaves (the second at half strength); single: one octave; spots: distance to the nearest scattered point; plates: how much farther the next one is (0 along the edges between cells). */
function bake(): THREE.Data3DTexture {
  if (baked) return baked;
  let s = 4711;
  const rnd = () =>
    (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  /** Tiling gradient noise with `c` cells along the edge. */
  const perlin = (c: number) => {
    const g = new Float32Array(c * c * c * 3);
    for (let i = 0; i < g.length; i += 3) {
      const z = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - z * z) * Math.SQRT2; // (as long as Perlin's edge vectors)
      g[i] = Math.cos(a) * r;
      g[i + 1] = Math.sin(a) * r;
      g[i + 2] = z * Math.SQRT2;
    }
    return (x: number, y: number, z: number) => {
      const X = Math.floor(x);
      const Y = Math.floor(y);
      const Z = Math.floor(z);
      const fx = x - X;
      const fy = y - Y;
      const fz = z - Z;
      const u = fade(fx);
      const v = fade(fy);
      const w = fade(fz);
      let o = 0;
      for (let k = 0; k < 8; k++) {
        const a = k & 1;
        const b = (k >> 1) & 1;
        const d = k >> 2;
        const i =
          (((Z + d) % c) * c * c + ((Y + b) % c) * c + ((X + a) % c)) * 3;
        o +=
          (a ? u : 1 - u) *
          (b ? v : 1 - v) *
          (d ? w : 1 - w) *
          (g[i] * (fx - a) + g[i + 1] * (fy - b) + g[i + 2] * (fz - d));
      }
      return o;
    };
  };
  const p1 = perlin(CELLS);
  const p2 = perlin(CELLS * 2);
  const p3 = perlin(CELLS);
  const pts = Float32Array.from({ length: CELLS ** 3 * 3 }, rnd);
  /** Distance to the nearest scattered point, or (edge) how much farther the second nearest is. */
  const worley = (x: number, y: number, z: number, edge = false) => {
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const Z = Math.floor(z);
    let best = 9;
    let next = 9;
    for (let d = -1; d <= 1; d++) {
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          const m = CELLS - 1;
          const i =
            (((Z + d) & m) * CELLS * CELLS +
              ((Y + b) & m) * CELLS +
              ((X + a) & m)) *
            3;
          const ex = X + a + pts[i] - x;
          const ey = Y + b + pts[i + 1] - y;
          const ez = Z + d + pts[i + 2] - z;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 < best) {
            next = best;
            best = d2;
          } else if (d2 < next) next = d2;
        }
      }
    }
    return edge ? Math.sqrt(next) - Math.sqrt(best) : Math.sqrt(best);
  };
  const k = CELLS / N;
  const M = N - 1;
  const pack = (v: number, r: number) =>
    Math.round((Math.max(-1, Math.min(1, v / r)) * 0.5 + 0.5) * 255);
  const data = new Uint8Array(N * N * DEEP * KINDS.length * 4);
  let i = 0;
  const make = (f: (x: number, y: number, z: number) => number) => {
    const v = new Float32Array(N * N * N);
    const at = (x: number, y: number, z: number) =>
      v[((z & M) * N + (y & M)) * N + (x & M)];
    for (let z = 0, i = 0; z < N; z++) {
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++, i++) v[i] = f(x * k, y * k, z * k);
    }
    const d = 1 / (2 * k);
    for (let l = 0; l < DEEP; l++) {
      const z = l - 1;
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++, i += 4) {
          data[i] = pack(at(x, y, z), VALUE);
          data[i + 1] = pack((at(x + 1, y, z) - at(x - 1, y, z)) * d, SLOPE);
          data[i + 2] = pack((at(x, y + 1, z) - at(x, y - 1, z)) * d, SLOPE);
          data[i + 3] = pack((at(x, y, z + 1) - at(x, y, z - 1)) * d, SLOPE);
        }
      }
    }
  };
  make((x, y, z) => p1(x, y, z) + 0.5 * p2(x * 2, y * 2, z * 2));
  make(p3);
  make((x, y, z) => worley(x, y, z));
  make((x, y, z) => worley(x, y, z, true));
  const t = new THREE.Data3DTexture(data, N, N, DEEP * KINDS.length);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return (baked = t);
}

const read = (kind: (typeof KINDS)[number], p: Node): Node => {
  const q: Node = p.div(CELLS);
  const z = fract(q.z)
    .mul(N)
    .add(KINDS.indexOf(kind) * DEEP + 1)
    .div(DEEP * KINDS.length);
  return texture3D(bake(), vec3(q.xy, z))
    .level(float(0))
    .mul(2)
    .sub(1)
    .mul(vec4(VALUE, SLOPE, SLOPE, SLOPE));
};
/** layer × weight, not read at all where the weight is zero. */
const worth = (weight: Node, layer: () => Node): Node =>
  Fn(() => {
    const o = vec4(0).toVar();
    const w = weight.toVar();
    If(w.greaterThan(0), () => {
      o.assign(layer().mul(w));
    });
    return o;
  })();
/** Turns and scales by 3, so a second read never lines up with the first one's tiling; whole numbers, so it wraps where the first does. (Symmetric, so it also carries slopes back.) */
const turn = (p: Node): Node =>
  vec3(
    p.x.add(p.y.mul(2)).add(p.z.mul(2)),
    p.x.mul(2).add(p.y).sub(p.z.mul(2)),
    p.x.mul(2).sub(p.y.mul(2)).add(p.z),
  );
/**
 * Metres after which every layer repeats exactly, for noise scales s with WRAP / (8 s) whole; tilted, a multiple of 21,
 * so s = 24 / n (terrain.ts reads 24, 12, 6, 4.8, 4, 24/7, 1.6 and 24/27 m).
 * Planet coordinates are only good to ~6 cm as 32-bit floats; taken modulo this they are precise to under a millimetre.
 */
export const WRAP = 4032;
/**
 * p turned to stand askew to the planet's axes. The ground at the launch sites lies along them, so it cuts straight
 * through the tile and shows it repeating every 8 features; askew, it doesn't come round for 33. Whole numbers over 21,
 * so it still wraps at WRAP, for features 24 / n m across.
 */
export const tilted = (p: Node): Node =>
  vec3(
    p.x.mul(5).sub(p.y.mul(4)).add(p.z.mul(20)),
    p.x.mul(20).add(p.y.mul(5)).sub(p.z.mul(4)),
    p.x.mul(-4).add(p.y.mul(20)).add(p.z.mul(5)),
  ).div(21);
/** A layer read at tilted(p), with its slope turned back to the planet's axes (by the transpose, tilted being a rotation). */
export const aslant = (p: Node, layer: (q: Node) => Node): Node => {
  const n = layer(tilted(p)).toVar();
  return vec4(
    n.x,
    vec3(
      dot(n.yzw, vec3(5, 20, -4)),
      dot(n.yzw, vec3(-4, 5, 20)),
      dot(n.yzw, vec3(20, -4, 5)),
    ).div(21),
  );
};
/**
 * Sparkle (0 or 1): ground detail is kept until it is finer than a pixel, so far ground glitters as the world turns. A
 * world's own look, or a mod's (`ground_sparkle`). Off, the default, each layer is gone before it is lost in a pixel.
 */
export const SPARKLE = uniform(0);
/** Layers go when they are so many times as wide as usual on the screen: fewer are read (Q().surface). */
const PLAIN = uniform(1).onRenderUpdate((_, self) => {
  self.value = Q().surface;
});
/** 1 while features `size` units across are wider than a few pixels, 0 before they're lost in one (or in it, sparkling). */
const seen = (fw: Node, size: number): Node =>
  smoothstep(
    mix(float(0.4 * size), float(0.7 * size), SPARKLE),
    mix(float(0.12 * size), float(0.2 * size), SPARKLE),
    fw.mul(PLAIN),
  );

let part = 1;
/** So much of the buffer is drawn into in a headset, each way (vrSharp.ts, Part). */
export const drawPart = (share: number) => void (part = share);
/** The same for shaders, as the screen's size and place are the whole buffer's. 1 in every picture but the one the headset gets. */
export const PART = uniform(1)
  .setGroup(renderGroup)
  .onRenderUpdate(({ renderer }) => {
    const r = renderer as unknown as THREE.WebGPURenderer;
    const into = r.getRenderTarget() as {
      isPostProcessingRenderTarget?: boolean;
    } | null;
    return r.xr.isPresenting && into?.isPostProcessingRenderTarget ? part : 1;
  });
/** How many dots high what is drawn is. */
export const dotsHigh = (): Node => screenSize.y.mul(PART);

/**
 * Metres per pixel, the mean of along and across the slope. No derivatives, so it works inside branches;
 * and the plain geometry normal: normalView would drag the whole bump mapping in with it.
 */
export const pixelSize = (): Node =>
  positionView.z
    .negate()
    .mul(2)
    .div((cameraProjectionMatrix as Node).element(1).y.mul(dotsHigh()))
    .div(dot(normalViewGeometry, positionViewDirection).abs().max(0.04).sqrt());

// Layers at p (metres) with features s metres across: vec4(value, slope per metre).
/** Three octaves (two reads). */
export function fbm3(p: Node, s: number, fw: Node): Node {
  const q = p.div(s);
  const w = fw.div(s);
  const fine = worth(seen(w, 0.33).mul(0.25), () => {
    const b = read("single", turn(q).add(vec3(0.37, 2.61, 5.17))).toVar();
    return vec4(b.x, turn(b.yzw));
  });
  return worth(seen(w, 0.75), () => read("pair", q))
    .add(fine)
    .mul(vec4(1, 1 / s, 1 / s, 1 / s));
}
// A turn that lines up with nothing: 1 rad about (1, 2, 3).
const ASKEW = new THREE.Matrix4().makeRotationAxis(
  new THREE.Vector3(1, 2, 3).normalize(),
  1,
).elements;
const row = (p: Node, a: number, b: number, c: number): Node =>
  dot(p, vec3(ASKEW[a], ASKEW[b], ASKEW[c]));
const askew = (p: Node): Node =>
  vec3(row(p, 0, 4, 8), row(p, 1, 5, 9), row(p, 2, 6, 10));
/** A layer read at askew(p), with its slope turned back. */
const back = (n: Node): Node =>
  vec4(n.x, row(n.yzw, 0, 1, 2), row(n.yzw, 4, 5, 6), row(n.yzw, 8, 9, 10));
/**
 * fbm3 for big features (tens of metres and up), p in whole planet coordinates (good to ~6 cm, plenty here; not modulo WRAP,
 * which would cut across them). rough: with fbm3's third octave (a second read); otherwise two. Turned, so ground seen from kilometres up doesn't show the tile coming round.
 */
export const wide = (p: Node, s: number, fw: Node, rough = false): Node => {
  const q = askew(p);
  const n = (
    rough
      ? fbm3(q, s, fw)
      : worth(seen(fw.div(s), 0.75), () => read("pair", q.div(s))).mul(
          vec4(1, 1 / s, 1 / s, 1 / s),
        )
  ).toVar();
  return back(n);
};
// The line two kinds of ground meet along (terrain.ts, meeting): its wander is read off the baked noise, by the shader
// and, for whoever wants to stand on it, by the same sums in numbers. Both go by EDGE.
/** Metres: the bays' and the tongues' features, and how far the bays draw the tongues along. by, soft: in aux. */
const EDGE = {
  bays: 38_000,
  tongues: 6_500,
  pull: 9_000,
  by: [0.5, 0.42],
  soft: [0.12, 0.17, 0.05],
} as const;
/** How far the line stands from aux = 0.5 at PM (planet-fixed, m), in aux, and half the width of its edge. */
export function edgeNodes(PM: Node, fw: Node): { wander: Node; soft: Node } {
  const bays = wide(PM, EDGE.bays, fw).x.toVar();
  const tongues = wide(PM.add(bays.mul(EDGE.pull)), EDGE.tongues, fw, true).x;
  return {
    wander: bays.mul(EDGE.by[0]).add(tongues.mul(EDGE.by[1])),
    soft: bays.mul(EDGE.soft[0]).add(EDGE.soft[1]).max(EDGE.soft[2]),
  };
}
/** The value of a layer as `read` has it from the texture, blended as the GPU does. */
function readAt(kind: (typeof KINDS)[number], p: readonly number[]) {
  const data = bake().image.data as Uint8Array;
  const [u, v, w] = p.map((c) => (c / CELLS - Math.floor(c / CELLS)) * N);
  const at = [u - 0.5, v - 0.5, w + KINDS.indexOf(kind) * DEEP + 0.5];
  const low = at.map(Math.floor);
  let o = 0;
  for (let k = 0; k < 8; k++) {
    const step = [k & 1, (k >> 1) & 1, k >> 2];
    const [x, y, z] = low.map((c, i) => c + step[i]);
    const weight = at.reduce(
      (m, c, i) => m * (step[i] ? c - low[i] : 1 - c + low[i]),
      1,
    );
    o += weight * data[((z * N + ((y + N) % N)) * N + ((x + N) % N)) * 4];
  }
  return ((o / 255) * 2 - 1) * VALUE;
}
/** edgeNodes in numbers, close to the ground, where all of it shows. */
export function edgeAt(x: number, y: number, z: number) {
  const askewAt = (p: number[], s: number) =>
    [0, 1, 2].map(
      (i) => (ASKEW[i] * p[0] + ASKEW[i + 4] * p[1] + ASKEW[i + 8] * p[2]) / s,
    );
  const bays = readAt("pair", askewAt([x, y, z], EDGE.bays));
  const pull = bays * EDGE.pull;
  const q = askewAt([x + pull, y + pull, z + pull], EDGE.tongues);
  const turned = [
    q[0] + 2 * q[1] + 2 * q[2] + 0.37,
    2 * q[0] + q[1] - 2 * q[2] + 2.61,
    2 * q[0] - 2 * q[1] + q[2] + 5.17,
  ];
  const tongues = readAt("pair", q) + 0.25 * readAt("single", turned);
  return {
    wander: bays * EDGE.by[0] + tongues * EDGE.by[1],
    soft: Math.max(EDGE.soft[2], bays * EDGE.soft[0] + EDGE.soft[1]),
  };
}
/**
 * One octave for what is built on the ground (tarmac, strips, tracks): like mx_noise_float at q, in features, with its slope per feature (yzw).
 * Read askew, so a flat surface doesn't show the tile coming round; a cut askew has 1.12 times as wide features and 1/0.93
 * the contrast of one at a whole q.z, which is taken back. fw: features per pixel; weight: not read where it is 0.
 */
export const pavedSlope = (
  q: Node,
  fw: Node,
  weight: Node = float(1),
): Node => {
  const n = worth((smoothstep(0.8, 0.4, fw) as Node).mul(weight), () =>
    read("single", askew(q.mul(1.12))),
  ).toVar();
  return back(n).mul(vec4(0.93, vec3(0.93 * 1.12)));
};
/** pavedSlope's value only. */
export const paved = (q: Node, fw: Node, weight?: Node): Node =>
  pavedSlope(q, fw, weight).x;
/** One octave. */
export const noise1 = (p: Node, s: number, fw: Node): Node =>
  worth(seen(fw.div(s), 1), () =>
    read("single", p.div(s)).mul(vec4(1, 1 / s, 1 / s, 1 / s)),
  );
/** 1 − smoothstep(0, r, |v|) of a layer n, with its slope. */
function near0(n: Node, r: number, s: number): Node {
  const t = n.x.abs().div(r).clamp(0, 1).toVar();
  return vec4(
    float(1).sub(t.mul(t).mul(float(3).sub(t.mul(2)))),
    n.yzw.mul(
      t
        .mul(t.oneMinus())
        .mul(-6 / r / s)
        .mul(sign(n.x)),
    ),
  );
}
/** Thin lines where the noise crosses zero, 0..1. */
export const cracks = (p: Node, s: number, fw: Node): Node =>
  worth(seen(fw.div(s), 0.6), () =>
    near0(read("single", p.div(s)).toVar(), 0.05, s),
  );
/** Round bowls, one per s metres: 1 at the middle, 0 from r (× s) out. */
export const bowls = (p: Node, s: number, r: number, fw: Node): Node =>
  worth(seen(fw.div(s), 1), () => near0(read("spots", p.div(s)).toVar(), r, s));
/** Patches seen from high up, value only, p in units: the widest octave is computed, as it would show the tiling (on the lower levels it is read, askew). */
export const broad = (p: Node, fw: Node): Node =>
  worth(seen(fw, 1.5).max(SPARKLE), () =>
    Fn(() => {
      const o = vec4(0).toVar();
      If(PLAIN.greaterThanEqual(2), () => {
        o.x.assign(read("single", askew(p)).x);
      }).Else(() => {
        o.x.assign(mx_noise_float(p));
      });
      return o;
    })(),
  ).x.add(worth(seen(fw, 0.35).mul(0.5), () => read("pair", p.mul(2))).x);
// The same for ground seen from kilometres up (see wide).
/** Lines round cells s metres across, like the cracks of a drying or cooling crust; r: their half width, in s. */
export const widePlates = (p: Node, s: number, r: number, fw: Node): Node =>
  back(
    worth(seen(fw.div(s), 0.5), () =>
      near0(read("plates", askew(p).div(s)).toVar(), r, s),
    ).toVar(),
  );
/** Angular floes about s metres across, value only: 0 on them, 1 in the gaps between, half as wide as r (a node, in s); `mean` where they are lost in a pixel. */
export const wideGaps = (
  p: Node,
  s: number,
  r: Node,
  mean: number,
  fw: Node,
): Node =>
  Fn(() => {
    const o = float(mean).toVar();
    const w = seen(fw.div(s), 0.5).toVar();
    If(w.greaterThan(0), () => {
      const d = read("plates", askew(p).div(s)).x;
      o.assign(mix(o, smoothstep(r, r.add(0.05), d).oneMinus(), w));
    });
    return o;
  })();
/**
 * Pancake ice, in two steps: the distance field of the floes (x: in cells of s, to the middle of the nearest; yzw: its
 * gradient), and pancakeShape of that. The rim profile is the one in glsl-studies' "Pancake ice with raised rims" (MIT,
 * Gökay Aydoğan); the floes themselves come from the baked spots, so there is no loop. Nothing is read where cells are lost in a pixel.
 */
export const widePancakes = (p: Node, s: number, fw: Node): Node =>
  back(
    worth(seen(fw.div(s), 0.5), () => read("spots", askew(p).div(s))).toVar(),
  );
/** d: widePancakes' x; r: the floes' radius, in cells. floe: 1 on a floe, 0 on the slush between; rim: 0..1; tilt: times the gradient, how the rim leans. */
export const pancakeShape = (d: Node, r: number) => {
  const w = 0.07; // the rim's width, in cells
  const u = float(r).sub(d).div(w); // 0 at the edge, 1 a rim's width in
  const rim = u
    .sub(0.76)
    .mul(1.59)
    .pow2()
    .negate()
    .exp()
    .mul(smoothstep(-0.6, 0.1, u));
  return {
    floe: smoothstep(0, 0.4, u),
    rim,
    tilt: u
      .sub(0.76)
      .mul(rim)
      .mul(2 * 1.59 * 1.59),
  };
};
/**
 * Craters with rims, one to a cell s metres across, radius r (in s; a node, so it can vary from place to place; 0: none),
 * a fifth as deep. depth: 0..1 inside, slope: for the lighting; rays: streaks thrown out to half a cell.
 */
export const wideCraters = (
  p: Node,
  s: number,
  r: Node,
  fw: Node,
): { depth: Node; slope: Node; rays: Node } => {
  const q = askew(p).div(s);
  const n: Node = Fn(() => {
    const o = vec4(9, 0, 0, 0).toVar();
    If(fw.lessThan(s * 0.3).and(r.greaterThan(0.01)), () => {
      o.assign(read("spots", q));
    });
    return o;
  })().toVar();
  const x = n.x.div(r.max(0.01)).toVar();
  const show = seen(fw.div(s), 0.4).mul(smoothstep(0.01, 0.06, r));
  const steep = x
    .lessThan(1)
    .select(x.mul(0.5), x.lessThan(1.7).select(x.sub(1.7).mul(0.22), 0));
  const rays = (): Node =>
    Fn(() => {
      const o = float(0).toVar();
      If(n.x.lessThan(0.5), () => {
        o.assign(
          smoothstep(
            0.02,
            0.4,
            read("single", n.yzw.normalize().mul(1.9).add(3.3)).x,
          )
            .mul(0.8)
            .add(smoothstep(2.4, 1, x).mul(0.5))
            .mul(smoothstep(0.5, 0.08, n.x)),
        );
      });
      return o;
    })();
  return {
    depth: x.mul(x).oneMinus().max(0).mul(show),
    slope: back(vec4(0, n.yzw)).yzw.mul(steep.mul(show)),
    get rays() {
      return rays().mul(show);
    },
  };
};
