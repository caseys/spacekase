import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  attribute,
  cameraViewMatrix,
  color,
  dFdx,
  dFdy,
  dot,
  float,
  hash,
  length,
  max,
  mix,
  normalGeometry,
  normalFlat,
  normalViewGeometry,
  normalize,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  select,
  sin,
  smoothstep,
  texture,
  time,
  varying,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from "three/tsl";
import { plantNumber } from "./plantJoin";
import type { FinishOptions } from "./scatterMesh";
import { UP, fallen } from "./windPush";
import { noise3 } from "../terrain/height";
import type { ScatterPool } from "./gpuScatter";
import { leafColors } from "./scenery";
import { FALL_COLORS, FLOWERS, FRESH } from "./snowfall";
import { castsHere, leafless } from "./treeShadow";

// Flora: trees and tree-sized alien structures for ground scatter. Every shape is modelled one
// metre tall (its instance scale is its height in metres), upright in +Y, root at the origin,
// flat-shaded with vertex colours like the shrubs and rocks. Each kind has a full and a cheap LOD.
// Tellus: broadleaf trees and pines. Alien kinds (giant mushroom, crystal spire, plume tree) are
// ready for other worlds; until those exist they can be previewed on Tellus with ?flora=…

type V3 = [number, number, number];
type Colour = (v: V3) => THREE.Color;
const C = (hex: number) => new THREE.Color(hex);
const ramp = (
  a: THREE.Color,
  b: THREE.Color,
  t: number,
  out = new THREE.Color(),
) => out.copy(a).lerp(b, Math.min(1, Math.max(0, t)));

/** Collects flat-shaded triangles with a colour per vertex. */
class Soup {
  pos: number[] = [];
  col: number[] = [];
  /** 1 per vertex of foliage, 0 for wood: what wears the leaf pattern. Set `crown` before adding shapes. */
  leaf: number[] = [];
  crown = 0;
  vert(v: V3, c: THREE.Color) {
    this.leaf.push(this.crown);
    this.pos.push(v[0], v[1], v[2]);
    this.col.push(c.r, c.g, c.b);
  }
  tri(a: V3, b: V3, c: V3, colour: Colour) {
    for (const v of [a, b, c]) this.vert(v, colour(v));
  }
  /** Another geometry, moved by `xf` and coloured by `colour`. */
  geo(g: THREE.BufferGeometry, xf: (v: V3) => V3, colour: Colour) {
    const ng = g.index ? g.toNonIndexed() : g;
    const p = ng.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const v = xf([p.getX(i), p.getY(i), p.getZ(i)]);
      this.vert(v, colour(v));
    }
  }
  /**
   * A tube through `centres` with a radius and a twist (rad) at each. Rings are horizontal, so
   * it is meant for near-vertical shapes (trunks, stalks, cones; radius 0 at the end is a point).
   * `cap`: close the top with a fan (facing up).
   */
  tube(
    centres: V3[],
    radii: number[],
    sides: number,
    colour: Colour,
    twist: number[] = [],
    cap = false,
  ) {
    const ring = (i: number) =>
      Array.from({ length: sides + 1 }, (_, k) => {
        const a = (k / sides) * Math.PI * 2 + (twist[i] ?? 0);
        const c = centres[i];
        return [
          c[0] + Math.cos(a) * radii[i],
          c[1],
          c[2] + Math.sin(a) * radii[i],
        ] as V3;
      });
    let lo = ring(0);
    for (let i = 1; i < centres.length; i++) {
      const hi = ring(i);
      for (let k = 0; k < sides; k++) {
        if (radii[i] > 1e-6) this.tri(lo[k], hi[k], hi[k + 1], colour);
        if (radii[i - 1] > 1e-6) this.tri(lo[k], hi[k + 1], lo[k + 1], colour);
      }
      lo = hi;
    }
    if (cap)
      for (let k = 0; k < sides; k++)
        this.tri(centres[centres.length - 1], lo[k + 1], lo[k], colour);
  }
  /** round: faces that share a corner share its normal, so they shade as one curved surface (the material must not be flat-shaded); a number: only those within that many degrees of each other, which keeps the sharp edges. */
  build(round: boolean | number = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("crown", new THREE.Float32BufferAttribute(this.leaf, 1));
    g.computeVertexNormals();
    if (round) {
      const n = g.attributes.normal as THREE.BufferAttribute;
      const flat = n.clone();
      const meet = new Map<string, number[]>();
      const min = round === true ? -2 : Math.cos((round * Math.PI) / 180);
      const key = (i: number) =>
        [0, 1, 2].map((k) => Math.round(this.pos[i * 3 + k] * 1e4)).join();
      for (let i = 0; i < n.count; i++) {
        const l = meet.get(key(i));
        if (l) l.push(i);
        else meet.set(key(i), [i]);
      }
      for (const here of meet.values()) {
        for (const i of here) {
          const x = flat.getX(i);
          const y = flat.getY(i);
          const z = flat.getZ(i);
          const s = [0, 0, 0];
          for (const k of here) {
            if (flat.getX(k) * x + flat.getY(k) * y + flat.getZ(k) * z > min) {
              s[0] += flat.getX(k);
              s[1] += flat.getY(k);
              s[2] += flat.getZ(k);
            }
          }
          const l = Math.hypot(...s);
          if (l > 1e-6) n.setXYZ(i, s[0] / l, s[1] / l, s[2] / l);
        }
      }
    }
    return g;
  }
}

/** How much of the view a shape a meter high takes up over the ground, m², seen level: the mean from four sides. */
function outline(g: THREE.BufferGeometry) {
  const p = g.attributes.position;
  const N = 64; // dots a side, over 2.8 m
  const k = N / 2.8;
  let all = 0;
  for (let side = 0; side < 4; side++) {
    const c = Math.cos((side * Math.PI) / 4) * k;
    const s = Math.sin((side * Math.PI) / 4) * k;
    const x = (i: number) => p.getX(i) * c + p.getZ(i) * s + N / 2;
    const y = (i: number) => p.getY(i) * k;
    const seen = new Uint8Array(N * N);
    for (let i = 0; i < p.count; i += 3) {
      const [ax, bx, cx] = [x(i), x(i + 1), x(i + 2)];
      const [ay, by, cy] = [y(i), y(i + 1), y(i + 2)];
      const twice = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(twice) < 1e-9) continue;
      const right = Math.min(N - 1, Math.max(ax, bx, cx));
      const top = Math.min(N - 1, Math.max(ay, by, cy));
      for (let v = Math.max(0, Math.floor(Math.min(ay, by, cy))); v <= top; v++)
        for (
          let u = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
          u <= right;
          u++
        ) {
          const du = u + 0.5;
          const dv = v + 0.5;
          const a = ((bx - du) * (cy - dv) - (cx - du) * (by - dv)) / twice;
          const b = ((cx - du) * (ay - dv) - (ax - du) * (cy - dv)) / twice;
          if (a >= 0 && b >= 0 && a + b <= 1) seen[v * N + u] = 1;
        }
    }
    for (const dot of seen) all += dot;
  }
  return all / 4 / k / k;
}
/**
 * A plainer shape (its corners not shared) made as high as the full one, and as wide as it takes to fill as much of the view:
 * else a wood grows thin where one gives way to the other. A trunk under leaves keeps its width.
 */
export function alike(full: THREE.BufferGeometry, plain: THREE.BufferGeometry) {
  const p = plain.attributes.position as THREE.BufferAttribute;
  const n = plain.attributes.normal as THREE.BufferAttribute;
  const crown = plain.attributes.crown as THREE.BufferAttribute | undefined;
  const leafy = !!crown && (crown.array as Float32Array).some((x) => x > 0.5);
  const v = new THREE.Vector3();
  const size = (wide: number, high: number) => {
    for (let i = 0; i < p.count; i++) {
      const w = leafy && crown.getX(i) < 0.5 ? 1 : wide;
      p.setXYZ(i, p.getX(i) * w, p.getY(i) * high, p.getZ(i) * w);
      v.set(n.getX(i) / w, n.getY(i) / high, n.getZ(i) / w).normalize();
      n.setXYZ(i, v.x, v.y, v.z);
    }
  };
  full.computeBoundingBox();
  plain.computeBoundingBox();
  size(1, full.boundingBox!.max.y / plain.boundingBox!.max.y);
  const want = outline(full);
  for (let i = 0; i < 4; i++) size(want / outline(plain), 1);
  plain.boundingBox = plain.boundingSphere = null;
  return plain;
}

/** A ragged leafy lobe (icosphere pushed about by noise). */
function lobe(
  s: Soup,
  c: V3,
  r: number,
  detail: number,
  seed: number,
  colour: Colour,
) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  s.geo(
    g,
    ([x, y, z]) => {
      const k =
        r * (1 + 0.26 * noise3(x * 2.2 + seed, y * 2.2, z * 2.2 - seed));
      return [c[0] + x * k, c[1] + y * k * 0.82, c[2] + z * k];
    },
    colour,
  );
}

const BARK = [C(0x3b2a1d), C(0x6a4f38)];
const bark: Colour = (v) => ramp(BARK[0], BARK[1], v[1] / 0.6);

/** Broadleaf tree: a slightly leaning trunk under a crown of a few plain lobes (~100 triangles; ~50 far off). */
function broadleaf(detail: number) {
  const s = new Soup();
  const lean: V3 = [0.03, 0, 0.02];
  s.tube(
    [
      [0, -0.03, 0],
      [lean[0], 0.55, lean[2]],
    ],
    [0.045, 0.024],
    detail ? 5 : 3,
    bark,
  );
  const dark = C(0x24421a);
  const light = C(0x6d9742);
  const crown: Colour = (v) =>
    ramp(
      dark,
      light,
      ((v[1] - 0.35) / 0.6) * 0.8 +
        Math.min(1, Math.hypot(v[0], v[2]) / 0.45) * 0.3,
    );
  const n = detail ? 4 : 2;
  s.crown = 1;
  lobe(s, [lean[0], 0.72, lean[2]], 0.31, 0, 1, crown);
  for (let i = 1; i < n; i++) {
    const a = i * 2.2;
    const r = detail ? 0.2 : 0.12;
    lobe(
      s,
      [lean[0] + Math.cos(a) * r, 0.5 + 0.06 * i, lean[2] + Math.sin(a) * r],
      detail ? 0.24 : 0.3,
      0,
      i * 3 + 1,
      crown,
    );
  }
  return s.build(true);
}

/** Conifer: a thin trunk under stacked cones (~30 triangles; ~20 far off). */
function pine(detail: number) {
  const s = new Soup();
  s.tube(
    [
      [0, -0.03, 0],
      [0, 0.3, 0],
    ],
    [0.035, 0.02],
    3,
    bark,
  );
  const dark = C(0x183322);
  const light = C(0x3a6442);
  const tiers = 3;
  const sides = detail ? 8 : 5;
  s.crown = 1;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y0 = 0.15 + f * 0.43;
    const h = 0.42;
    const r = 0.25 - f * 0.11;
    s.tube(
      [
        [0, y0, 0],
        [0, y0 + h, 0],
      ],
      [r, 0],
      sides,
      (v) => ramp(dark, light, ((v[1] - y0) / h) * 0.6 + f * 0.3),
      [t * 0.5, t * 0.5],
    );
  }
  return s.build(true);
}

/** Far off, a few pixels tall: a trunk and a plain lump. */
function farBroadleaf() {
  const s = new Soup();
  const dark = C(0x24421a);
  const light = C(0x6d9742);
  s.tube(
    [
      [0, 0, 0],
      [0.02, 0.5, 0],
    ],
    [0.04, 0.03],
    3,
    bark,
  );
  s.crown = 1;
  s.tube(
    [
      [0.01, 0.37, 0],
      [0.02, 0.54, 0],
      [0.03, 0.76, 0],
      [0.03, 0.98, 0],
    ],
    [0, 0.4, 0.33, 0],
    4,
    (v) => ramp(dark, light, (v[1] - 0.35) / 0.6),
    [0, 0, 0.6, 0.6],
  );
  return s.build(true);
}
function farPine() {
  const s = new Soup();
  const dark = C(0x183322);
  const light = C(0x3a6442);
  s.crown = 1;
  s.tube(
    [
      [0, 0.1, 0],
      [0, 0.98, 0],
    ],
    [0.23, 0],
    5,
    (v) => ramp(dark, light, v[1] * 0.7),
  );
  return s.build(true);
}

/** Giant mushroom: a bulging stalk under a spotted dome with pale gills. */
function mushroom(detail: number) {
  const s = new Soup();
  const stalk = C(0xe9dcc4);
  const foot = C(0xb8a690);
  s.tube(
    [
      [0, -0.02, 0],
      [0.01, 0.12, 0.005],
      [0.02, 0.3, 0.01],
      [0.02, 0.46, 0.01],
    ],
    [0.075, 0.055, 0.05, 0.045],
    detail ? 8 : 5,
    (v) => ramp(foot, stalk, v[1] / 0.4),
  );
  const capA = C(0x8a2fa8);
  const capB = C(0xd34aa6);
  const spot = C(0xf5e6c8);
  const gill = C(0xcdb59a);
  const spotted: Colour = (v) =>
    detail && noise3(v[0] * 4.5, v[1] * 4.5, v[2] * 4.5) > 0.3 && v[1] > 0.5
      ? spot
      : ramp(capA, capB, (v[1] - 0.5) / 0.25);
  const phis = detail ? [105, 90, 68, 44, 20, 0] : [100, 62, 20, 0];
  const sides = detail ? 12 : 7;
  const yc = 0.5;
  const H = 0.24;
  const Rc = 0.4;
  const centres = phis.map(
    (p) => [0.02, yc + H * Math.cos((p * Math.PI) / 180), 0.01] as V3,
  );
  const radii = phis.map((p) => Rc * Math.sin((p * Math.PI) / 180));
  s.tube(centres, radii, sides, spotted, [], false);
  // Gills: the underside, a fan from the stalk out to the rim, facing down.
  const rim = (k: number): V3 => {
    const a = (k / sides) * Math.PI * 2;
    return [
      0.02 + Math.cos(a) * radii[0],
      centres[0][1],
      0.01 + Math.sin(a) * radii[0],
    ];
  };
  for (let k = 0; k < sides; k++)
    s.tri([0.02, centres[0][1] - 0.01, 0.01], rim(k), rim(k + 1), () => gill);
  return s.build(60);
}

/** Crystal spire: a twisting faceted spike with blades leaning out of it. */
function spire(detail: number) {
  const s = new Soup();
  const teal = C(0x2fd6c4);
  const violet = C(0x8a5cff);
  const white = C(0xe8fbff);
  const colour: Colour = (v) =>
    ramp(teal, violet, v[1] * 0.9, new THREE.Color()).lerp(
      white,
      Math.max(0, v[1] - 0.82) * 4,
    );
  const n = detail ? 9 : 4;
  const centres: V3[] = [];
  const radii: number[] = [];
  const twist: number[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    centres.push([0.02 * Math.sin(f * 5), f, 0.02 * Math.cos(f * 4)]);
    radii.push(i === n ? 0 : 0.12 * (1 - f) ** 0.8 + 0.012);
    twist.push(f * 3.2);
  }
  s.tube(centres, radii, detail ? 5 : 4, colour, twist);
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + 0.4;
    const y = 0.28 + 0.07 * (b % 3);
    const tilt = 0.6;
    s.geo(
      new THREE.OctahedronGeometry(1, 0),
      ([x, yy, z]) => {
        const px = x * 0.045;
        const py = yy * 0.24;
        const pz = z * 0.045; // a stretched diamond, then tipped outward
        const rx = px * Math.cos(tilt) + py * Math.sin(tilt);
        const ry = -px * Math.sin(tilt) + py * Math.cos(tilt) + 0.2;
        return [
          Math.cos(a) * (rx + 0.08) - Math.sin(a) * pz,
          y + ry,
          Math.sin(a) * (rx + 0.08) + Math.cos(a) * pz,
        ];
      },
      colour,
    );
  }
  return s.build();
}

/** Plume tree: a thin curved trunk and a crown of long drooping fronds. */
function plume(detail: number) {
  const s = new Soup();
  const trunk = C(0x4a3358);
  const a = C(0x7a3fb0);
  const b = C(0xe65cc0);
  s.tube(
    [
      [0, -0.03, 0],
      [0.04, 0.25, 0.01],
      [0.07, 0.55, 0.03],
      [0.06, 0.7, 0.04],
    ],
    [0.04, 0.03, 0.022, 0.018],
    detail ? 6 : 4,
    (v) => ramp(trunk, a, v[1]),
  );
  const top: V3 = [0.06, 0.7, 0.04];
  const fronds = 9;
  const segs = detail ? 7 : 3;
  for (let f = 0; f < fronds; f++) {
    const ang = (f / fronds) * Math.PI * 2 + 0.3;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const L = 0.55 + 0.1 * (f % 3);
    const along = (t: number): V3 => [
      top[0] + dx * L * Math.sin(t * 1.25),
      top[1] + 0.16 * t - 0.5 * t * t,
      top[2] + dz * L * Math.sin(t * 1.25),
    ];
    const colour: Colour = (v) =>
      ramp(
        a,
        b,
        (v[1] < top[1] ? 0.4 : 0) +
          (Math.hypot(v[0] - top[0], v[2] - top[2]) / L) * 0.7,
      );
    let prev: [V3, V3] | null = null;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = along(t);
      const w = 0.075 * Math.sqrt(Math.max(0, 1 - t)) + 0.004;
      const cur: [V3, V3] = [
        [p[0] - dz * w, p[1], p[2] + dx * w],
        [p[0] + dz * w, p[1], p[2] - dx * w],
      ];
      if (prev) {
        s.tri(prev[0], cur[0], cur[1], colour);
        s.tri(prev[0], cur[1], prev[1], colour);
      }
      prev = cur;
    }
  }
  return s.build(60);
}

/** A faceted prism leaning by (lx, lz) over its height `h`, with a pointed tip: the crystal/ice-spike building block. */
function prism(
  s: Soup,
  b: V3,
  h: number,
  r: number,
  lx: number,
  lz: number,
  sides: number,
  colour: Colour,
  tip = 0.22,
  twist = 0,
) {
  const at = (f: number): V3 => [b[0] + lx * f, b[1] + h * f, b[2] + lz * f];
  s.tube([at(0), at(1 - tip), at(1)], [r, r * 0.92, 0], sides, colour, [
    twist,
    twist,
    twist,
  ]);
}

/** Ice spikes: a fan of long thin needles leaning out of one base, frosted white at the tips and deep blue below. */
function icespike() {
  const s = new Soup();
  const deep = C(0x5f9fd0);
  const pale = C(0xeaf8ff);
  const n = 7;
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996;
    const lean = i === 0 ? 0.02 : 0.1 + 0.05 * (i % 3);
    const h = i === 0 ? 1 : 0.45 + 0.1 * ((i * 5) % 4);
    prism(
      s,
      [Math.cos(a) * 0.03, -0.02, Math.sin(a) * 0.03],
      h,
      i === 0 ? 0.055 : 0.04,
      Math.cos(a) * lean,
      Math.sin(a) * lean,
      4,
      (v) => ramp(deep, pale, (v[1] / h) * 0.9 + 0.15),
      0.55,
      i,
    );
  }
  return s.build();
}

/** Ice tower: fused hexagonal columns of different heights, flat-topped with slanted caps, banded like layered ice. */
function icetower() {
  const s = new Soup();
  const a = C(0xb9e3f5);
  const b = C(0xf2fbff);
  const band = C(0x7fb7dc);
  const cols: [number, number, number, number][] = [
    [0, 0, 1, 0.16],
    [0.17, 0.06, 0.72, 0.12],
    [-0.12, 0.15, 0.58, 0.11],
    [-0.05, -0.16, 0.8, 0.1],
    [0.12, -0.13, 0.42, 0.09],
  ];
  for (const [i, [x, z, h, r]] of cols.entries()) {
    const colour: Colour = (v) =>
      Math.sin(v[1] * 34 + i) > 0.55 ? band : ramp(a, b, v[1] / h);
    s.tube(
      [
        [x, -0.03, z],
        [x, h * 0.93, z],
        [x + 0.02, h, z + r * 0.4],
      ],
      [r, r * 0.95, r * 0.8],
      6,
      colour,
      [0, 0, 0],
      true,
    );
  }
  return s.build();
}

/** Crystal cluster: hexagonal prisms in tinted greens/violets, leaning out of one base. Glows. */
function crystal() {
  const s = new Soup();
  const lo = C(0x6a2fd0);
  const hi = C(0xff7ad9);
  const mid = C(0x38e0d0);
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + 0.5;
    const lean = i === 0 ? 0.03 : 0.14 + 0.04 * (i % 3);
    const h = i === 0 ? 1 : 0.4 + 0.12 * ((i * 7) % 4);
    prism(
      s,
      [Math.cos(a) * 0.06 * i, -0.02, Math.sin(a) * 0.06 * i],
      h,
      i === 0 ? 0.11 : 0.075,
      Math.cos(a) * lean,
      Math.sin(a) * lean,
      6,
      (v) => ramp(i % 2 ? lo : mid, hi, (v[1] / h) * 0.9),
      0.3,
      i * 0.6,
    );
  }
  return s.build();
}

/** Crystal tree: a smooth pale trunk whose branches end in glowing crystals, with a tall one at the crown. */
function crystaltree(detail: number) {
  const s = new Soup();
  const trunk = C(0xd8d0f0);
  const a = C(0xffb454);
  const b = C(0xff5fa8);
  s.tube(
    [
      [0, -0.03, 0],
      [0.02, 0.3, 0.01],
      [0.03, 0.58, 0.02],
    ],
    [0.06, 0.04, 0.03],
    detail ? 6 : 4,
    (v) => ramp(C(0x8a7aa8), trunk, v[1] / 0.6),
  );
  const n = 5;
  for (let i = 0; i < n; i++) {
    const ang = i * 2.39996;
    const y = 0.34 + 0.09 * i;
    prism(
      s,
      [0.025, y, 0.015],
      0.34,
      0.045,
      Math.cos(ang) * 0.3,
      Math.sin(ang) * 0.3,
      5,
      (v) => ramp(a, b, (v[1] - y) / 0.34),
      0.35,
      i,
    );
  }
  prism(
    s,
    [0.03, 0.55, 0.02],
    0.48,
    0.06,
    0.02,
    0.01,
    6,
    (v) => ramp(a, C(0xffffff), ((v[1] - 0.55) / 0.48) * 0.8),
    0.35,
  );
  return s.build();
}

/** Geyser: a low frosty vent mound under a tall, flaring column of vapour (white, a little emissive, drifting in the wind). */
function geyser(detail: number) {
  const s = new Soup();
  const rim = C(0xc9dfe9);
  const dirt = C(0x6f8696);
  const steam = C(0xf6fbff);
  const edge = C(0xcfe6f2);
  s.tube(
    [
      [0, -0.03, 0],
      [0, 0.02, 0],
      [0, 0.05, 0],
    ],
    [0.17, 0.1, 0.05],
    detail ? 8 : 5,
    (v) => ramp(dirt, rim, v[1] / 0.05),
  );
  const n = detail ? 9 : 5;
  const centres: V3[] = [];
  const radii: number[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    centres.push([
      0.03 * Math.sin(f * 6),
      0.05 + 0.95 * f,
      0.02 * Math.cos(f * 5),
    ]);
    radii.push(
      i === n
        ? 0
        : 0.025 +
            0.12 * f ** 1.4 * (1 - 0.35 * f) * (1 + 0.25 * Math.sin(f * 17)),
    );
  }
  s.tube(
    centres,
    radii,
    detail ? 8 : 5,
    (v) => ramp(edge, steam, v[1] * 1.2),
    [],
    false,
  );
  return s.build(60);
}

/** Ochre's desert columns: a ribbed trunk with one or two arms curling up. */
function cactus(detail: number) {
  const s = new Soup();
  const a = C(0x7f8a3c);
  const b = C(0xb3a14a);
  const col: Colour = (v) =>
    ramp(a, b, v[1] * 0.7 + 0.15 * Math.sin(Math.atan2(v[2], v[0]) * 5));
  s.tube(
    [
      [0, -0.03, 0],
      [0, 0.5, 0],
      [0, 0.96, 0],
      [0, 1, 0],
    ],
    [0.075, 0.07, 0.05, 0],
    detail ? 10 : 5,
    col,
    [],
    false,
  );
  for (let i = 0; i < 2; i++) {
    const d = i ? -1 : 1;
    const y = 0.4 + 0.12 * i;
    s.tube(
      [
        [0.05 * d, y, 0],
        [0.25 * d, y + 0.02, 0],
        [0.34 * d, y + 0.12, 0],
        [0.34 * d, y + 0.4 - 0.1 * i, 0],
        [0.34 * d, y + 0.46 - 0.1 * i, 0],
      ],
      [0.04, 0.04, 0.04, 0.036, 0],
      6,
      col,
    );
  }
  return s.build(60);
}

/** What flora needs from the scatter system (render/scatterMesh.ts): a pool per kind and the shared material finish. */
export interface FloraHooks {
  pool: (
    kind: string,
    lods: THREE.BufferGeometry[],
    shadow: boolean,
    switches?: number[],
  ) => ScatterPool;

  finish: (
    pool: ScatterPool,
    mat: THREE.MeshStandardNodeMaterial,
    base: any,
    spread: number,
    sway?: number,
    opt?: FinishOptions,
  ) => void;
}

interface Species {
  make: (detail: number) => THREE.BufferGeometry;
  far?: () => THREE.BufferGeometry;
  spread: number;
  wind?: number;
  glow?: number;
  /** Its shapes shade as curves; the rest (ice, crystal) show their facets. */ round?: boolean;
  double?: boolean;
}
const SPECIES: Record<string, Species> = {
  tree: {
    make: broadleaf,
    far: farBroadleaf,
    spread: 0.25,
    wind: 0.02,
    round: true,
  },
  pine: {
    make: pine,
    far: farPine,
    spread: 0.2,
    wind: 0.012,
    round: true,
  },
  mushroom: { make: mushroom, spread: 0.18, glow: 0.22, round: true },
  spire: { make: spire, spread: 0.12, glow: 0.45 },
  plume: {
    make: plume,
    spread: 0.2,
    wind: 0.03,
    glow: 0.15,
    double: true,
    round: true,
  },
  icespike: { make: icespike, spread: 0.08, glow: 0.18 },
  icetower: { make: icetower, spread: 0.06, glow: 0.12 },
  crystal: { make: crystal, spread: 0.2, glow: 0.55 },
  crystaltree: { make: crystaltree, spread: 0.15, glow: 0.4 },
  geyser: {
    make: geyser,
    spread: 0.04,
    wind: 0.05,
    glow: 0.7,
    double: true,
    round: true,
  },
  cactus: { make: cactus, spread: 0.12, wind: 0.004, round: true },
};

/** From the full shape to the plainest. */
function shapes({ make, far }: Species) {
  const full = make(1);
  const plainer = [make(0), ...(far ? [far()] : [])];
  return [full, ...plainer.map((g) => alike(full, g))];
}

/** A seamless mat of leaves: r = how far inside a leaf (0.5 = its edge), g = its shade, ba = which way it is tipped. */
let matTex: THREE.DataTexture | null = null;
function leafMat(): THREE.DataTexture {
  if (matTex) return matTex;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  const rnd = (i: number, k: number) => {
    const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const M = 11;
  const leaves = Array.from({ length: M * M }, (_, i) => ({
    x: ((i % M) + 0.5 + (rnd(i, 1) - 0.5) * 0.9) / M,
    y: (Math.floor(i / M) + 0.5 + (rnd(i, 2) - 0.5) * 0.9) / M,
    dir: rnd(i, 3) * Math.PI * 2,
    L: 0.062 + 0.025 * rnd(i, 4),
    shade: 0.45 + 0.55 * rnd(i, 5),
    top: rnd(i, 6),
    tx: rnd(i, 7),
    ty: rnd(i, 8),
  })).sort((a, b) => a.top - b.top);
  const wrap = (d: number) => d - Math.round(d);
  const px = new Float32Array(N * N * 4);
  for (let i = 0; i < N * N; i++) px.set([0.15, 0.35, 0.5, 0.5], i * 4);
  for (const l of leaves) {
    // later ones lie on top
    const c = Math.cos(l.dir);
    const s = Math.sin(l.dir);
    const R = Math.ceil(l.L * 1.1 * N);
    const cx = Math.round(l.x * N);
    const cy = Math.round(l.y * N);
    for (let j = cy - R; j <= cy + R; j++) {
      for (let i = cx - R; i <= cx + R; i++) {
        const dx = wrap((i + 0.5) / N - l.x);
        const dy = wrap((j + 0.5) / N - l.y);
        const u = (dx * c + dy * s) / l.L;
        const v = (-dx * s + dy * c) / l.L;
        if (Math.abs(u) >= 1) continue;
        const d = 1 - Math.abs(v) / Math.max(1e-3, 0.5 * (1 - u * u));
        const o = (((j + N) % N) * N + ((i + N) % N)) * 4;
        if (d > 0)
          px.set(
            [
              Math.min(1, 0.5 + d),
              l.shade * (Math.abs(v) < 0.05 ? 0.8 : 1),
              l.tx,
              l.ty,
            ],
            o,
          );
        else if (d > -0.6) px[o] = Math.max(px[o], 0.5 + d * 0.5);
      }
    }
  }
  for (let i = 0; i < px.length; i++)
    data[i] = Math.round(Math.max(0, Math.min(1, px[i])) * 255);
  matTex = new THREE.DataTexture(
    data,
    N,
    N,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  matTex.wrapS = matTex.wrapT = THREE.RepeatWrapping;
  matTex.magFilter = THREE.LinearFilter;
  matTex.minFilter = THREE.LinearMipmapLinearFilter;
  matTex.generateMipmaps = true;
  matTex.anisotropy = 4;
  matTex.needsUpdate = true;
  return matTex;
}

/** Which side of the leaf mat a spot shows, by its normal: where in the mat a place of the crown is. */
function sideOf(G: any) {
  const a = G.abs();
  const onX = a.x.greaterThan(a.y).and(a.x.greaterThan(a.z));
  const onY = a.y.greaterThan(a.z);
  return (v: any): any =>
    select(onX, v.zy, select(onY, v.xz, v.xy)).mul(LEAF_TILES);
}
/** The colors of a broad-leaved tree by the season. own: a chance of its own, by a number. */
export function throughYear(
  tone: any,
  leaves: any,
  shade: any,
  own: (k: number) => any,
  bared: any,
): any {
  const which = own(131);
  tone = select(
    leaves,
    tone.mul(mix(vec3(1), vec3(1.4, 1.3, 0.7), FRESH)),
    tone,
  );
  tone = select(
    leaves.and(own(29).lessThan(FLOWERS.mul(0.15))),
    select(which.lessThan(0.5), color(0xf2b8cc), color(0xf6f0ea)).mul(shade),
    tone,
  );
  const autumn: any = select(
    which.lessThan(0.3),
    color(0xb3261c),
    select(
      which.lessThan(0.55),
      color(0xd8541c),
      select(which.lessThan(0.85), color(0xe0a020), color(0x8c1f22)),
    ),
  );
  tone = select(
    leaves.and(own(53).lessThan(FALL_COLORS.mul(0.8))),
    autumn.mul(shade),
    tone,
  );
  tone = select(leaves.and(bared), color(0x6a5a4c).mul(shade), tone);
  return tone;
}
/**
 * A plant as it is drawn into a picture (farWoods.ts): its color, and with it the way each spot faces, what it is
 * (0 wood; leaf from 0.4 to 0.65, by a chance of each tree's own; a bare crown 0.8 on; of what has no leaves only that
 * chance), and how light. bare: 1 without its leaves; shift: that chance, 0..1, which also takes another part of the leaf mat.
 */
export function plantPicture(kind: string, bare: any, shift: any) {
  const { make, round, spread, glow = 0 } = SPECIES[kind];
  const shape = make(0);
  const n: any = round ? normalize(normalViewGeometry) : normalFlat;
  const of = (out: any, shows?: any) => {
    const m = new THREE.NodeMaterial();
    m.side = THREE.DoubleSide;
    // (With a fragmentNode, a maskNode is not looked at.)
    m.fragmentNode = Fn(() => {
      if (shows) Discard(shows.not());
      return out;
    })();
    return m;
  };
  const facing = (v: any, what: any, light: any) =>
    vec4(v.x.mul(0.5).add(0.5), v.y.mul(0.5).add(0.5), what, light);
  const tone = vec4(vertexColor().rgb, 1);
  if (!shape.hasAttribute("crown")) {
    // (Either side of a thin leaf is seen lit from the front.)
    const v = n.mul(n.z.lessThan(0).select(-1, 1));
    return {
      shape,
      spread,
      glow,
      color: of(tone),
      faces: of(facing(v, shift, 1)),
    };
  }
  const P: any = varying(positionGeometry);
  const G: any = varying(normalGeometry);
  const leaf: any = varying(attribute("crown", "float") as any);
  const t: any = (
    texture(leafMat(), sideOf(G)(P).add(vec2(shift, shift.mul(3)))) as any
  ).level(1);
  const edge = smoothstep(0.62, 0.15, n.z.clamp(0, 1)).mul(0.68);
  const shows: any = leaf
    .lessThan(0.5)
    .or(t.r.greaterThan(mix(edge, float(0.8), bare)));
  const v: any = normalize(
    n.add(vec3(t.b.sub(0.5), t.a.sub(0.5), 0).mul(1.5).mul(leaf)),
  );
  const what = (mix as any)(
    shift.mul(0.25).add(0.4),
    shift.mul(0.2).add(0.8),
    bare,
  ).mul(leaf);
  return {
    shape,
    spread,
    glow,
    color: of(tone, shows),
    faces: of(facing(v, what, t.g), shows),
  };
}

/**
 * Foliage on plain shapes: the leaf mat laid over the crown from whichever side each spot faces, every leaf
 * catching the light its own way, and the crown's outline cut ragged along the leaves. One look at any distance.
 */
function finishCrown(
  p: ScatterPool,
  finish: FloraHooks["finish"],
  sp: Species,
  kind: string,
) {
  type N = any;
  const P: N = varying(positionGeometry);
  const G: N = varying(normalGeometry);
  // (In one: only so many can go from corners to dots.)
  const sent: N = varying(
    vec4(
      attribute("crown", "float"),
      hash(p.seed.add(5)),
      fallen(p.transform(vec3(0)), hash(p.seed.add(41))),
      p.height,
    ),
  );
  const [leaf, seed, lying, height]: N[] = [sent.x, sent.y, sent.z, sent.w];
  const side = sideOf(G);
  const sway = sin(
    time.mul(1.9).add(P.x.add(P.y).mul(25)).add(seed.mul(30)),
  ).mul(0.012);
  const t: N = (
    texture(
      leafMat(),
      side(P).add(vec2(seed.mul(7.3).add(sway), seed.mul(3.1))),
    ) as N
  ).grad(side(dFdx(P)), side(dFdy(P)));
  // From afar the mat is read coarser, evened out to its middle (0.71): with the same edge no twig would be left of a bare
  // crown. This one leaves about as much of it at any distance, and far off all of it.
  const coarse: N = max(length(side(dFdx(P))), length(side(dFdy(P))))
    .mul(256)
    .max(1)
    .log2();
  const twig = float(0.86).sub(smoothstep(2, 6, coarse).mul(0.16));
  const n: N = normalize(normalViewGeometry);
  const rim = dot(n, positionViewDirection).clamp(0, 1);
  const mat = new THREE.MeshLambertNodeMaterial();
  // A broad-leaved tree that has dropped its leaves keeps only the midribs of the mat, which read as twigs. Which ones,
  // and when, goes by each one's height, the same on every tile that has it.
  const own = (k: number): N => height.mul(k).fract();
  const bared: N =
    kind === "tree" ? leafless(p.height) : float(0).greaterThan(1);
  mat.maskNode = leaf.lessThan(0.5).or(
    t.r.greaterThan(
      // (a tree that lies there is seen from sides that its normals don't know of)
      bared.select(
        twig,
        smoothstep(0.62, 0.15, rim).mul(0.68).mul(float(1).sub(lying)),
      ),
    ),
  );
  const up: N = cameraViewMatrix.mul(vec4(UP, 0)).xyz;
  mat.normalNode = normalize(
    n.add(
      vec3(t.b.sub(0.5), t.a.sub(0.5), 0).mul(1.5).add(up.mul(0.35)).mul(leaf),
    ),
  );
  // Other colors for some of them (plugins' scenery). Which goes by a tree's height, the same on every tile that has it.
  let tone: N = vertexColor();
  let from = 0;
  const pick: N = height.mul(97).fract();
  const shade: N = vertexColor().g.mul(3.2).add(0.35);
  // Through the year the broad-leaved trees come out pale, some in blossom, and turn in fall, one by one.
  if (kind === "tree") {
    tone = throughYear(tone, leaf.greaterThan(0.5), shade, own, bared);
  }
  for (const { share, colors } of leafColors(kind)) {
    for (const c of colors) {
      const to = from + share / colors.length;
      tone = select(
        leaf
          .greaterThan(0.5)
          .and(pick.greaterThanEqual(from))
          .and(pick.lessThan(to)),
        color(c).mul(shade),
        tone,
      );
      from = to;
    }
  }
  const col: N = tone.mul(
    mix(
      float(1),
      t.g
        .mul(0.95)
        .add(0.5)
        .mul(smoothstep(0.1, 0.6, t.r).mul(0.5).add(0.52)),
      leaf,
    ),
  );
  finish(
    p,
    mat as unknown as THREE.MeshStandardNodeMaterial,
    col,
    sp.spread,
    (sp.wind ?? 0) * 7,
    { leafy: true },
  );
}
const LEAF_TILES = 3.8; // leaf mats per tree height
/** One GPU pool per species (full and cheap LOD). Their shadows are those of treeShadow.ts; only kinds without one use the shadow map. */
export function floraPools(
  { pool, finish }: FloraHooks,
  kinds?: ReadonlySet<string>,
): Record<string, ScatterPool> {
  const out: Record<string, ScatterPool> = {};
  for (const [kind, sp] of Object.entries(SPECIES)) {
    if (kinds && !kinds.has(kind)) continue;
    if (sp.far) {
      // trees: simpler and simpler shapes, all wearing the same leaves
      const p = pool(kind, shapes(sp), false, [150, 250]);
      finishCrown(p, finish, sp, kind);
      out[kind] = p;
      continue;
    }
    const p = pool(kind, shapes({ ...sp, far: undefined }), !castsHere(kind));
    const mat = new THREE.MeshStandardNodeMaterial({
      vertexColors: true,
      roughness: 0.85,
      flatShading: !sp.round,
      side: sp.double ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (sp.glow) mat.emissiveNode = vertexColor().mul(sp.glow);
    finish(p, mat, null, sp.spread, sp.wind ? sp.wind * 7 : 0);
    out[kind] = p;
  }
  return out;
}

// ---- The older per-tile instancing path (render/scatterMesh.ts scatterKits), kept working too ----

interface Kit {
  lods: THREE.BufferGeometry[];
  material: THREE.Material;
  shadow: boolean;
}

/** One kit per species for the per-tile InstancedMesh path; `finish` is scatterMesh's material finish. */

export function floraKits(
  finish: (
    mat: THREE.MeshStandardNodeMaterial,
    kind: string,
    base: any,
    spread: number,
  ) => THREE.Material,
  kinds?: ReadonlySet<string>,
): Record<string, Kit> {
  const out: Record<string, Kit> = {};
  for (const [kind, sp] of Object.entries(SPECIES)) {
    if (kinds && !kinds.has(kind)) continue;
    const mat = new THREE.MeshStandardNodeMaterial({
      vertexColors: true,
      roughness: 0.85,
      flatShading: !sp.round,
      side: sp.double ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (sp.glow) mat.emissiveNode = vertexColor().mul(sp.glow);
    if (sp.wind) {
      const ph = hash(plantNumber).mul(6.28);
      const amp = sp.wind;
      const sway = sin(time.mul(0.9).add(ph))
        .mul(amp)
        .add(sin(time.mul(2.3).add(ph.mul(2))).mul(amp * 0.3));
      const h = positionGeometry.y;
      mat.positionNode = positionLocal.add(
        vec3(sway, float(0), sway.mul(0.6)).mul(h.mul(h)),
      );
    }
    out[kind] = {
      lods: shapes({ ...sp, far: undefined }),
      material: finish(mat, kind, null, sp.spread),
      shadow: true,
    };
  }
  return out;
}
