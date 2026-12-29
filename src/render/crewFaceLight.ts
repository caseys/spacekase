import * as THREE from "three/webgpu";
import { mix, texture, vertexColor } from "three/tsl";
import type { CrewMember } from "../crew/roster";
import { filmed } from "./crewFilm";
import type { Mood } from "./crewModel";
import {
  EYE,
  type Expression,
  gauss,
  lidsOf,
  mouth,
  sheet,
  skinAt,
  skinOf,
  SPARKS,
  step,
  type Tints,
  tintsOf,
  toward,
} from "./crewSkin";

/**
 * The sculpted face (crewFace.ts) for where it would cost too much: one mesh of few points, with the eyes, brows and
 * mouth painted on where the sculpted ones would be seen. The shape and the places are the same, so one can take the
 * other's place. Its pictures are painted when first needed, and kept.
 */
const N = 34;
const M = 32;
/** The picture's size, and what it covers: yaw to either side, pitch from and to, rad. */
const W = 256;
const H = 208;
const SIDE = 1.1;
const LOW = -0.98;
const HIGH = 0.8;
/** Of the shut eye's ball. */
const R = EYE.r * 1.05;
const TALL = 1.14;
const { sin, cos, asin, acos, atan2, abs, min, max, hypot, sqrt, round, PI } =
  Math;

/** The left eye's ball: how far out a ray from the middle of the head leaves it (0: it misses), and where on the lids that is. */
const middle = toward(EYE.a, EYE.e, EYE.in);
const ray = new THREE.Vector3();
const hit = { r: 0, u: 0, w: 0 };
function ball(s: number, e: number) {
  toward(s, e, 1, ray);
  // In the eye's own axes, where the ball is round.
  const [c, d] = [cos(0.2), sin(0.2)];
  const x = c * ray.x - d * ray.z;
  const y = ray.y / TALL;
  const z = d * ray.x + c * ray.z;
  const mx = c * middle.x - d * middle.z;
  const my = middle.y / TALL;
  const mz = d * middle.x + c * middle.z;
  const a = x * x + y * y + z * z;
  const b = x * mx + y * my + z * mz;
  const q = b * b - a * (mx * mx + my * my + mz * mz - R * R);
  hit.r = 0;
  if (q <= 0 || b < 0) return hit;
  hit.r = (b + sqrt(q)) / a;
  const [px, py, pz] = [x * hit.r - mx, y * hit.r - my, z * hit.r - mz];
  hit.u = asin(max(-1, min(1, px / R)));
  hit.w = atan2(py, pz);
  return hit;
}

type RGB = readonly [number, number, number];
type Over = (c: RGB, k: number) => void;
const toScreen = (x: number) =>
  x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
function shadeAt(ring: [number, RGB][], x: number): RGB {
  const i = ring.findIndex(([r]) => r > x);
  if (i < 0) return ring[ring.length - 1][1];
  const [r0, c0] = ring[i - 1];
  const [r1, c1] = ring[i];
  const t = (x - r0) / (r1 - r0);
  const at = (k: number) => c0[k] + (c1[k] - c0[k]) * t;
  return [at(0), at(1), at(2)];
}
const rgb = (c: THREE.Color): RGB => [c.r, c.g, c.b];

/** ms a frame for painting a new face. */
const PAINT_MS = 1;

export class LightFace {
  readonly group = new THREE.Group();
  private readonly mesh: THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardNodeMaterial
  >;
  private readonly tints: Tints;
  private readonly map: THREE.DataTexture;
  private readonly shapes = new Map<Mood, Float32Array[]>();
  /** How much of the eyes is out of the skin, by mood and place in the picture; below 0: not worked out yet. */
  private readonly seen = new Map<Mood, Float32Array>();
  private readonly pictures = new Map<string, Uint8Array>();
  private readonly paints: Record<
    | "none"
    | "lid"
    | "under"
    | "dark"
    | "hair"
    | "deep"
    | "lip"
    | "in"
    | "light",
    RGB
  >;
  /** From the pupil out. */
  private readonly eye: [number, RGB][];
  private mood: Mood | "" = "";
  private key = "";
  /** The picture being painted, a little each time it is asked for. */
  private painting: {
    key: string;
    of: Generator<void, Uint8Array>;
  } | null = null;

  constructor(private readonly who: CrewMember) {
    const t = (this.tints = tintsOf(who));
    this.paints = {
      none: rgb(t.skin),
      lid: rgb(t.skin.clone().lerp(t.deep, 0.22)),
      under: rgb(t.skin),
      dark: rgb(t.at(0, 1, t.l * 0.16)),
      hair: rgb(t.at(0, 1.05, t.l * 0.2)),
      deep: rgb(t.deep),
      lip: rgb(t.lip),
      in: rgb(t.in),
      light: rgb(t.light),
    };
    const hsl = new THREE.Color(who.eyes).getHSL(
      { h: 0, s: 0, l: 0 },
      THREE.SRGBColorSpace,
    );
    const tone = (l: number, s = 0) =>
      rgb(
        new THREE.Color().setHSL(
          hsl.h,
          min(0.95, max(0.3, hsl.s + s)),
          l,
          THREE.SRGBColorSpace,
        ),
      );
    this.eye = [
      [0, [0.002, 0.002, 0.004]],
      [0.29, [0.002, 0.002, 0.004]],
      [0.34, tone(0.26)],
      [0.41, tone(0.46, 0.12)],
      [0.54, tone(0.54, 0.18)],
      [0.59, tone(0.2)],
      [0.62, tone(0.11)],
      [0.67, rgb(new THREE.Color("#f6f3f4"))],
      [1, rgb(new THREE.Color("#fffdfb"))],
      [1.5, rgb(new THREE.Color("#f2c9c9"))],
    ];
    this.map = new THREE.DataTexture(new Uint8Array(W * H * 4), W, H);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.minFilter = THREE.LinearMipmapLinearFilter;
    this.map.magFilter = THREE.LinearFilter;
    this.map.generateMipmaps = true;
    this.map.anisotropy = 4;
    const mat = new THREE.MeshStandardNodeMaterial();
    const on = texture(this.map);
    mat.colorNode = mix(vertexColor().rgb, on.rgb, on.a);
    mat.roughnessNode = mix(0.52, 1, on.a);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.group.add(this.mesh);
    this.show("calm", false, 0);
  }

  /** look: −1, 0 or 1, to which side. */
  show(mood: Mood, blink: boolean, look: number) {
    const key = `${mood}${blink ? "" : look}${blink}`;
    if (key === this.key) return;
    if (!this.pictures.has(key) && !this.painting) {
      const x = this.face(mood);
      x.x = look * 0.8;
      x.y = 0;
      if (blink) x.lids = 0;
      this.painting = { key, of: this.paint(x, mood) };
    }
    // (One takes 8 ms and more: until it is done the last one stays. Only the very first is waited for.)
    const since = performance.now();
    while (
      this.painting &&
      (!this.key || performance.now() - since < PAINT_MS)
    ) {
      const { done, value } = this.painting.of.next();
      if (!done) continue;
      this.pictures.set(this.painting.key, value);
      this.painting = null;
    }
    const p = this.pictures.get(key);
    if (!p) return;
    this.key = key;
    if (mood !== this.mood) {
      this.mood = mood;
      this.shape(mood);
    }
    this.map.image.data = p;
    this.map.needsUpdate = true;
  }
  private face(mood: Mood): Expression {
    return { ...filmed(this.who, mood, 0, 1).face };
  }

  private shape(mood: Mood) {
    let s = this.shapes.get(mood);
    if (!s) {
      // The mouth is painted, open or shut.
      const x = { ...this.face(mood), open: 0 };
      s = skinOf(this.tints, x, N, M, (a, e) => ball(abs(a), e).r);
      this.shapes.set(mood, s);
    }
    const g = this.mesh.geometry;
    if (!g.index) {
      g.setIndex([...sheet(N, M).index!.array]);
      const uv = new Float32Array((N + 1) * (M + 1) * 2);
      g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      for (const [k, name] of ["position", "normal", "color"].entries())
        g.setAttribute(name, new THREE.BufferAttribute(s[k].slice(), 3));
    }
    for (const [k, name] of ["position", "normal", "color"].entries()) {
      const b = g.attributes[name] as THREE.BufferAttribute;
      b.copyArray(s[k]);
      b.needsUpdate = true;
    }
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const [p] = s;
    for (let i = 0; i < uv.count; i++) {
      const [x, y, z] = p.subarray(3 * i, 3 * i + 3);
      uv.setXY(
        i,
        (atan2(x, z) / SIDE + 1) / 2,
        (atan2(y, hypot(x, z)) - LOW) / (HIGH - LOW),
      );
    }
    uv.needsUpdate = true;
    g.computeBoundingSphere();
  }

  /** Eyes, brows, mouth and freckles; clear where there is only skin. */
  private *paint(x: Expression, mood: Mood): Generator<void, Uint8Array> {
    const out = new Uint8Array(W * H * 4);
    const { paints: C } = this;
    const at = [0, 0, 0, 0];
    const over = (c: RGB, k: number) => {
      if (k < 0.004) return;
      const was = at[3] * (1 - k);
      const all = was + k;
      for (let i = 0; i < 3; i++) at[i] = (at[i] * was + c[i] * k) / all;
      at[3] = all;
    };
    const px = (HIGH - LOW) / H;
    const none = C.none.map((x) => round(255 * toScreen(x)));
    const seen = this.seen.get(mood) ?? new Float32Array(W * H).fill(-1);
    this.seen.set(mood, seen);
    const eyes = this.eyes(x, over, seen);
    for (let j = 0, n = 0; j < H; j++) {
      const e = LOW + (j + 0.5) * px;
      for (let i = 0; i < W; i++, n += 4) {
        const a = ((i + 0.5) / W) * 2 * SIDE - SIDE;
        [at[0], at[1], at[2]] = C.none;
        at[3] = 0;
        if (i && i < W - 1 && j && j < H - 1) {
          if (e > 0.3)
            for (const [X, Y, r] of this.tints.spots)
              over(
                C.light,
                0.8 * step(r * 1.25, r * 0.75, hypot(a - X, e - Y)),
              );
          if (e < -0.05 && abs(a) < 0.62) this.lips(x, a, e, over);
          // The shade under the nose.
          over(C.deep, 0.5 * gauss(a, 0.06) * gauss(e + 0.235, 0.03));
          eyes(a, e, n / 4);
          this.brow(x, a, e, over);
        }
        for (let k = 0; k < 3; k++)
          out[n + k] = at[3] ? round(255 * toScreen(at[k])) : none[k];
        out[n + 3] = round(255 * at[3]);
      }
      yield;
    }
    return out;
  }
  private lips(x: Expression, a: number, e: number, over: Over) {
    const { paints: C } = this;
    const m = mouth(x, a, e);
    if (m.d < -0.15) return;
    if (m.d < 0) over(C.lip, 0.75 * gauss(m.d + 0.032, 0.036) * m.full);
    over(C.deep, 0.85 * gauss(m.d, 0.016) * m.line);
    const inside = step(-0.009, 0.003, m.d);
    if (!inside) return;
    over(C.in, inside);
    if (x.open > 0.25) {
      const mid = mouth(x, 0, 0).down + 0.05;
      const wide = 0.22 + 0.09 * max(0, x.smile);
      over(
        [0.6, 0.1, 0.17],
        inside *
          step(1.1, 0.9, hypot(a / wide, (e - mid) / (0.1 + 0.08 * x.open))),
      );
    }
    if (x.open < 0.05) return;
    const teeth = m.up - min(0.12, 0.3 * x.open);
    over(
      [0.93, 0.9, 0.84],
      step(0, 0.02, m.d) *
        step(teeth - 0.008, teeth + 0.008, e) *
        step(m.W * 0.97, m.W * 0.9, abs(a)),
    );
  }
  private brow(x: Expression, a: number, e: number, over: Over) {
    const s = abs(a);
    const f = (s - 0.17) / 0.47;
    if (f <= 0 || f >= 1 || e < 0.1) return;
    const { role } = this.who;
    const strong = role === "engineer" || role === "commander" ? 1.45 : 1;
    const mid =
      0.395 +
      0.09 * x.brow -
      0.26 * x.knit * (0.42 - s) +
      0.06 * sin(f * PI) -
      0.02 * f;
    const half =
      ((strong * 0.0088 * 1.15) / 0.17) *
      sqrt(max(0, 1 - (2 * f - 1) ** 6)) *
      (1.1 - 0.5 * f);
    over(this.paints.hair, step(half + 0.008, half - 0.008, abs(e - mid)));
  }
  /** Paints what is seen of the eyes: lids, lashes, and the eye between them. */
  private eyes(x: Expression, over: Over, out: Float32Array) {
    const { paints: C, eye } = this;
    const { top, bottom, tilt, thick } = lidsOf(this.who, x);
    const look = [1, -1].map((side) => {
      const up = -x.y * 0.3;
      const to = x.x * 0.42 - side * 0.12;
      return [sin(to), -sin(up) * cos(to), cos(up) * cos(to)];
    });
    return (a: number, e: number, n: number) => {
      const s = abs(a);
      if (!out[n] || s < 0.02 || s > 0.95 || abs(e - EYE.e) > 0.6) return;
      const { r, u: turned, w } = ball(s, e);
      if (out[n] < 0)
        out[n] = r && step(-0.0012, 0.0012, r - skinAt(x, a, e).plain);
      const seen = out[n];
      if (!seen) return;
      const side = a > 0 ? 1 : -1;
      const u = turned * side;
      const edge =
        top - side * (tilt + x.knit * 0.16) * -sin(u) * min(1, x.lids);
      const lash = (thick * (0.35 + 0.65 * cos(u * 0.95))) / R;
      const [dx, dy, dz] = look[side > 0 ? 0 : 1];
      const [px, py, pz] = [sin(u), cos(u) * sin(w), cos(u) * cos(w)];
      const off = acos(max(-1, min(1, px * dx + py * dy + pz * dz)));
      // What is seen there is put together first, then laid on the skin.
      const c = [...shadeAt(eye, off)];
      const on = (to: RGB, k: number) => {
        for (let i = 0; i < 3; i++) c[i] += (to[i] - c[i]) * k;
      };
      for (const [X, Y, size] of SPARKS)
        on(
          [1, 1, 1],
          0.95 *
            step(
              size + 0.02,
              size - 0.02,
              hypot(u - (X - side * 0.2), asin(max(-1, min(1, py))) - Y),
            ),
        );
      on(C.under, step(bottom + 0.02, bottom - 0.02, w));
      on(C.lid, step(edge - 0.02, edge + 0.02, w));
      on(C.dark, step(lash + 0.035, lash - 0.005, abs(w - edge)));
      over([c[0], c[1], c[2]], seen);
    };
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.map.dispose();
  }
}
