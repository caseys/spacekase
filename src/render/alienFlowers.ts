// The flowers of other worlds: two kinds each on seven of them, all unlike ours. They stand in patches like the meadows
// of home and are sown by the same pass (flowers.ts sow). A kind is modelled here in code, twice: open, and closed up
// for the cold (or the day: sim/season.ts resting), with the same triangles, so that a flower closes by going from one
// to the other. Each has three makes, by how far off it is; every list of them is one indirect draw.
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  atomicAdd,
  atomicLoad,
  atomicStore,
  attribute,
  cameraViewMatrix,
  cos,
  cross,
  faceDirection,
  floor,
  hash,
  instanceIndex,
  length,
  min,
  mix,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  storage,
  time,
  uint,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { VIVID, strongly } from "./vivid";
import { groundLit } from "./sharedLights";
import { treeShade } from "./treeShadow";
import { UP, bent, lean } from "./windPush";
import { Q } from "../quality";
import { CHUNK_N, OF_H } from "../terrain/cube";
import { alienBedAt } from "../terrain/scatter";
import { NearTiles, steepness, type GrassTile } from "./grass";
import { sow } from "./flowers";
import type { ScatterGPU } from "./gpuScatter";
import { RESTING, SNOW, SNOW_COLOR } from "./snowfall";
import type { Vec3 } from "../sim/vec";

type Node = any;
type V = THREE.Vector3;
type Paint = number | THREE.Color;

// ---- Modelling: points in a flower's own frame, y up, about 1 tall ----

const { PI } = Math;
const TAU = 2 * PI;
const TURN = 2.39996; // golden angle
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const dir = (a: number) => v(Math.cos(a), 0, Math.sin(a));
const lerp = THREE.MathUtils.lerp;
const paint = (c: Paint) => new THREE.Color(c);
const blend = (a: Paint, b: Paint, t: number) =>
  paint(a).lerp(paint(b), Math.min(1, Math.max(0, t)));
const chance = (k: number) => {
  const s = Math.sin(k * 127.1 + 3.7) * 43758.5453;
  return s - Math.floor(s);
};
/** A direction on a ball, the i-th of n spread evenly; down: how far down it goes (2: all of it). */
const spread = (i: number, n: number, down = 2) => {
  const y = 1 - (down * (i + 0.5)) / n;
  return dir(i * TURN)
    .multiplyScalar(Math.sqrt(1 - y * y))
    .setY(y);
};
/** Two directions across n. */
const across = (n: V): [V, V] => {
  const a = v(0.31, 0.2, 0.93).cross(n).normalize();
  return [a, n.clone().cross(a)];
};

type Corner = [at: V, color: THREE.Color, glow: number];
/** How near it is seen: 0 far, 1 between, 2 near. Every part takes one of three numbers by it. */
type Near = 0 | 1 | 2;

class Model {
  readonly at: number[] = [];
  readonly color: number[] = [];
  /** Where what follows stands. */
  readonly place = new THREE.Matrix4();
  constructor(readonly near: Near) {}

  pick(far: number, between: number, near: number) {
    return [far, between, near][this.near];
  }
  tri(...q: [Corner, Corner, Corner]) {
    for (const [p, c, g] of q) {
      const w = p.clone().applyMatrix4(this.place);
      this.at.push(w.x, w.y, w.z);
      this.color.push(c.r, c.g, c.b, g);
    }
  }
  /** f(t 0..1 along, x −1..1 across). */
  sheet(n: number, m: number, f: (t: number, x: number) => Corner) {
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const q = (a: number, b: number) =>
          f((i + a) / n, ((j + b) / m) * 2 - 1);
        this.tri(q(0, 0), q(1, 0), q(0, 1));
        this.tri(q(0, 1), q(1, 0), q(1, 1));
      }
  }
  /** Along a path; with fewer than three sides, a flat strip. */
  tube(
    n: number,
    sides: number,
    path: (t: number) => V,
    r: (t: number) => number,
    color: (t: number) => THREE.Color,
    glow: (t: number) => number = () => 0,
  ) {
    const flat = sides < 3;
    this.sheet(n, flat ? 1 : sides, (t, x) => {
      const [a, b] = across(
        path(Math.min(1, t + 0.01))
          .sub(path(Math.max(0, t - 0.01)))
          .normalize(),
      );
      const p = path(t).clone();
      if (flat) p.addScaledVector(a, x * r(t) * 1.4);
      else
        p.addScaledVector(a, Math.cos(x * PI) * r(t)).addScaledVector(
          b,
          Math.sin(x * PI) * r(t),
        );
      return [p, color(t), glow(t)];
    });
  }
  /** A pointed crystal from a to b, r wide at `mid` of the way; flat with fewer than three sides. */
  shard(
    a: V,
    b: V,
    r: number,
    sides: number,
    from: Paint,
    to: Paint,
    glow = 0,
    mid = 0.35,
  ) {
    const [e, f] = across(b.clone().sub(a).normalize());
    const m = a.clone().lerp(b, mid);
    const between = blend(from, to, 0.5);
    const A: Corner = [a, paint(from), glow * 0.4];
    const B: Corner = [b, paint(to), glow];
    const q = (j: number): Corner => [
      m
        .clone()
        .addScaledVector(e, Math.cos((j / Math.max(2, sides)) * TAU) * r)
        .addScaledVector(f, Math.sin((j / Math.max(2, sides)) * TAU) * r),
      between,
      glow * 0.7,
    ];
    if (sides < 3) {
      this.tri(A, q(1), q(0));
      this.tri(B, q(0), q(1));
      return;
    }
    for (let i = 0; i < sides; i++) {
      this.tri(A, q(i + 1), q(i));
      this.tri(B, q(i), q(i + 1));
    }
  }
  ball(r: number, color: Paint, glow = 0, at = v(0, 0, 0), tall = 1) {
    const c = paint(color);
    this.sheet(this.pick(3, 5, 8), this.pick(4, 6, 10), (t, x) => [
      spreadBall(t * PI, x * PI, r, tall).add(at),
      c,
      glow,
    ]);
  }
  /** A stalk from the ground, H tall and leaning over; what follows stands on its end, tilted. */
  stalk(H: number, over: number, from: Paint, to: Paint, r = 0.018, tilt = 0) {
    this.tube(
      this.pick(2, 4, 8),
      this.pick(1, 3, 6),
      (t) => v(over * t * t, H * t, over * 0.4 * t * t),
      (t) => r * (1.3 - 0.6 * t),
      (t) => blend(from, to, t),
    );
    this.place.makeRotationX(tilt).setPosition(v(over, H, over * 0.4));
  }
  box(at: V, h: number, turn: number, color: Paint, glow: number) {
    const e = new THREE.Euler(turn * 0.4, turn, turn * 0.3);
    const c = paint(color);
    for (const s of [1, -1])
      for (let k = 0; k < 3; k++) {
        const n = v(0, 0, 0).setComponent(k, s);
        const [a, b] = [1, 2].map((j) =>
          v(0, 0, 0).setComponent((k + j) % 3, 1),
        );
        const q = (x: number, y: number): Corner => [
          n
            .clone()
            .addScaledVector(a, x * s)
            .addScaledVector(b, y)
            .multiplyScalar(h)
            .applyEuler(e)
            .add(at),
          c,
          glow,
        ];
        this.tri(q(-1, -1), q(1, -1), q(1, 1));
        this.tri(q(-1, -1), q(1, 1), q(-1, 1));
      }
  }
}
const spreadBall = (th: number, ph: number, r: number, tall: number) =>
  v(
    Math.sin(th) * Math.cos(ph) * r,
    Math.cos(th) * r * tall,
    Math.sin(th) * Math.sin(ph) * r,
  );

/** Draws itself closed up as far as k, 0 or 1, with the same triangles for both. */
interface Kind {
  draw: (m: Model, k: number) => void;
  /** Its facets are flat, and it hardly bends. */
  hard?: boolean;
  size: number; // m
}

// Thalassa.
const tideBell: Kind = {
  size: 0.75,
  draw(m, k) {
    const H = lerp(1.15, 0.85, k);
    m.tube(
      m.pick(4, 7, 12),
      m.pick(1, 3, 6),
      (t) =>
        v(
          0.42 * Math.sin(t * 1.9) * t,
          H * Math.sin((Math.min(1, t * 1.12) * PI) / 2) -
            Math.max(0, t - 0.9) * 1.2,
          0,
        ),
      (t) => 0.02 * (1.3 - 0.6 * t),
      (t) => blend(0x123c46, 0x2f8f8d, t),
    );
    m.place.makeTranslation(0.4, H - 0.12, 0);
    const n = m.pick(5, 8, 8);
    for (let i = 0; i < n; i++)
      m.sheet(m.pick(2, 4, 8), m.pick(1, 2, 3), (t, x) => {
        const open =
          0.1 + 0.17 * Math.sin(t * 1.7) + 0.35 * Math.max(0, t - 0.72);
        const shut = 0.13 * Math.sin(Math.min(1, t * 1.02) * PI) + 0.004;
        const edge = Math.abs(x) > 0.9 ? 0 : 0.02 * Math.sin(t * PI);
        const narrow = 1 - 0.45 * Math.max(0, t - 0.7);
        return [
          dir((i / n) * TAU + ((x * PI) / n) * narrow)
            .multiplyScalar(lerp(open, shut, k) + edge)
            .setY(-t * lerp(0.46, 0.4, k)),
          blend(blend(0x0b4f74, 0x36d6c6, t), 0x3c5a6a, k * 0.75),
          (t > 0.85 ? 0.5 : 0.08) * (1 - k),
        ];
      });
    for (let i = 0; i < m.pick(0, 3, 5); i++)
      m.tube(
        m.pick(1, 2, 4),
        m.pick(1, 1, 4),
        (t) =>
          dir((i / m.pick(1, 3, 5)) * TAU)
            .multiplyScalar(0.05 + 0.03 * t)
            .setY(-0.1 - (0.47 - 0.3 * k) * t),
        () => 0.009 * (1 - k),
        (t) => blend(0x9ff5e0, 0xffa6d0, t),
        () => 0.7 * (1 - k),
      );
  },
};
const tideFan: Kind = {
  size: 0.7,
  draw(m, k) {
    m.stalk(lerp(0.55, 0.4, k), 0.05, 0x1c3550, 0x2a6f86, 0.05, 0.1);
    m.ball(0.1, blend(0x215a7a, 0x34454f, k), 0, v(0, 0, 0), 0.7);
    const n = m.pick(8, 14, 26);
    for (let i = 0; i < n; i++) {
      const out = Math.sqrt((i + 0.5) / n);
      const a = i * TURN;
      m.tube(
        m.pick(2, 4, 9),
        m.pick(1, 3, 4),
        (t) => {
          const open = dir(a)
            .multiplyScalar(out * 0.42 * Math.sin(t * 1.3) + 0.04)
            .setY(0.62 * t * (1 - 0.35 * out))
            .addScaledVector(dir(a + 1.57), 0.05 * Math.sin(t * 7 + i));
          const curl = t * 4.6;
          return open.lerp(
            dir(a)
              .multiplyScalar(0.09 + 0.077 * Math.sin(curl) + out * 0.06)
              .setY(0.05 + 0.067 * (1 - Math.cos(curl))),
            k,
          );
        },
        (t) =>
          m.pick(1.5, 1.2, 1) *
          (0.016 * (1 - 0.55 * t) + (t > 0.97 ? 0.014 * (1 - k) : 0)),
        (t) =>
          blend(
            t > 0.85
              ? blend(0x7ff0dc, 0xff7fb8, 1 - k)
              : blend(0x1f7fa0, 0x7ff0dc, t * 0.8),
            0x40586a,
            k * 0.7,
          ),
        (t) => t * t * 0.5 * (1 - k),
      );
    }
  },
};

// Nimbus.
const cloudPuff: Kind = {
  size: 0.75,
  draw(m, k) {
    m.stalk(0.85, 0.12, 0x5a4a72, 0xa58cc4, 0.018, 0.15);
    m.ball(m.pick(0.12, 0.09, 0.07), 0xe9d7ff, 0.2);
    const n = m.pick(18, 44, 90);
    for (let i = 0; i < n; i++) {
      const d = spread(i, n);
      const side = v(0.2, 0.9, 0.3).cross(d).normalize();
      // In the cold most of a petal is gone; a thread of it stays.
      const shed = chance(i) < 0.72;
      const long =
        (0.34 + 0.02 * k) * (0.9 + 0.2 * chance(i)) * (shed ? 1 - 0.45 * k : 1);
      m.sheet(m.pick(1, 2, 3), 1, (t, x) => [
        d
          .clone()
          .multiplyScalar(0.05 + long * t)
          .addScaledVector(
            side,
            x *
              lerp(
                m.pick(0.1, 0.075, 0.055) *
                  Math.sin(Math.min(1, t * 0.92 + 0.08) * PI * 0.86),
                m.pick(0.011, 0.008, 0.006),
                k,
              ),
          )
          .add(v(0, lerp(0.05, -0.16, k) * t * t, 0)),
        blend(
          blend(0xb78ce8, i % 3 ? 0xffe6fb : 0xffffff, t),
          blend(0x8d78a8, 0xe4d6f4, t),
          k,
        ),
        0.12 * t,
      ]);
    }
    // What it sheds drifts beside it.
    m.place.identity();
    for (let i = 0; i < m.pick(0, 4, 7); i++) {
      const from = v(
        0.35 + 0.12 * i + 0.2 * chance(i),
        0.95 + 0.18 * chance(i + 9) - 0.1 * i,
        0.5 * (chance(i + 4) - 0.5),
      );
      m.tube(
        m.pick(1, 2, 4),
        1,
        (t) =>
          from.clone().add(v(0.16 * t, 0.04 * Math.sin(t * 3 + i), 0.03 * t)),
        () => 0.005 * k,
        () => paint(0xd9b8ff),
        () => 0.9 * k,
      );
    }
  },
};
const skyRibbons: Kind = {
  size: 0.8,
  draw(m, k) {
    m.stalk(0.5, 0.03, 0x4a3d66, 0x8a6fb0, 0.03);
    const n = m.pick(5, 9, 9);
    for (let i = 0; i < n; i++) {
      const a = i * TURN;
      const long = 0.75 + 0.4 * chance(i);
      m.sheet(m.pick(4, 8, 16), 1, (t, x) => {
        const up = dir(a)
          .multiplyScalar(0.05 + 0.24 * Math.sin(t * 2.2))
          .setY(long * t)
          .addScaledVector(dir(a + 1.57), 0.09 * Math.sin(t * 8 + i * 1.7));
        const down = dir(a)
          .multiplyScalar(
            0.05 + 0.2 * Math.sin((Math.min(1, t * 1.6) * PI) / 2),
          )
          .setY(0.12 * Math.sin(t * PI) - 0.42 * t * t);
        return [
          up
            .lerp(down, k)
            .addScaledVector(
              dir(a + 1.57 + t * 3 * (1 - k)),
              x * m.pick(0.05, 0.038, 0.035) * Math.sin(PI * (t * 0.9 + 0.08)),
            ),
          blend(blend(0x7a4fd0, 0xffb3ea, t), 0x8d86a6, k * 0.8),
          t * 0.35 * (1 - k),
        ];
      });
    }
    m.ball(0.055, blend(0xffd9f6, 0x7d7494, k), 0.5 * (1 - k));
  },
};

// Nebula.
const slatLantern: Kind = {
  size: 0.8,
  draw(m, k) {
    m.stalk(0.75, 0.1, 0x5a3418, 0xa8702c, 0.024, 0.1);
    m.ball(
      0.13 * (1 - 0.35 * k),
      blend(0xfff0a0, 0x6b4a2a, k),
      1.6 * (1 - k),
      v(0, 0.32, 0),
    );
    const n = m.pick(6, 10, 12);
    for (let i = 0; i < n; i++)
      m.sheet(m.pick(3, 6, 12), m.pick(1, 1, 2), (t, x) => {
        const belly = Math.sin(t * PI);
        const a = (i / n) * TAU + t * lerp(0.9, 2.6, k);
        return [
          dir(a)
            .multiplyScalar(
              lerp(0.31, 0.15, k) * Math.pow(Math.max(0, belly), 0.8) +
                0.012 * (1 - x * x),
            )
            .setY(lerp(0.02, -0.05, k) + lerp(0.6, 0.72, k) * t)
            .addScaledVector(
              dir(a + 1.57 + 0.8 * (1 - k)),
              x * (12 / n) * lerp(0.035, 0.05, k) * belly,
            ),
          blend(
            blend(0xc4481a, 0xffb13c, Math.abs(t - 0.5) * 2),
            0x5b6a3a,
            k * 0.65,
          ),
          0.1 * (1 - k),
        ];
      });
  },
};
const STALK = 0.25; // the share of a coil that goes straight up
const coil: Kind = {
  size: 0.85,
  draw(m, k) {
    for (let j = 0; j < 3; j++) {
      m.place.makeRotationY(j * 2.1);
      const H = (0.95 - 0.2 * j) * lerp(1, 0.55, k);
      const R = lerp(0.24, 0.17, k);
      const path = (t: number) => {
        if (t < STALK) {
          const q = t / STALK;
          return v(0.1 * q + 0.12 * q * q, H * q, 0);
        }
        const q = (t - STALK) / (1 - STALK);
        const r = R * (1 - 0.88 * q);
        const a = q * lerp(1.15, 2.6, k) * TAU;
        return v(0.22 + R - Math.cos(a) * r, H + Math.sin(a) * r, q * 0.07);
      };
      m.tube(
        m.pick(13, 28, 48),
        m.pick(1, 3, 5),
        path,
        (t) => 0.034 * (1 - 0.7 * t),
        (t) => blend(blend(0x5c3b14, 0xe8892a, t), 0x6f7a48, k * 0.6),
        (t) => (t > STALK ? 0.25 * (1 - k) * t : 0),
      );
      const barbs = m.pick(4, 8, 22);
      for (let i = 0; i < barbs; i++) {
        const t = STALK - 0.05 + ((0.98 - STALK) * i) / barbs;
        const p = path(t);
        const d = path(t + 0.01)
          .sub(p)
          .normalize();
        const long = 0.13 * (1.35 - t) * (1 - 0.9 * k);
        m.shard(
          p,
          p
            .clone()
            .addScaledVector(v(-d.y, d.x, 0), long)
            .addScaledVector(d, 0.03),
          m.pick(0.03, 0.022, 0.016) * (1 - 0.8 * k),
          m.pick(1, 1, 4),
          0xe8892a,
          0xc8ff70,
          0.7 * (1 - k),
        );
      }
    }
  },
};

// Ochre.
const foldedStar: Kind = {
  size: 0.7,
  hard: true,
  draw(m, k) {
    m.stalk(0.42, 0.03, 0x6a4a34, 0x9a6a48, 0.03, 0.25 * (1 - k));
    for (let r = 0; r < m.pick(1, 2, 2); r++)
      for (let i = 0; i < 8; i++) {
        const a = ((i + r * 0.5) / 8) * TAU;
        const long = 0.42 - 0.13 * r;
        const up = lerp(0.12 + 0.5 * r, 1.42, k);
        const tip = dir(a)
          .multiplyScalar(Math.cos(up) * long + 0.02)
          .setY(Math.sin(up) * long * lerp(1, 1.3, k));
        const corner = (s: number) =>
          dir(a + (s * PI * 0.98) / 8)
            .multiplyScalar(lerp(0.17 - 0.03 * r, 0.075, k))
            .setY(0.02 + k * 0.06);
        const ridge = tip
          .clone()
          .multiplyScalar(0.45)
          .add(v(0, 0.045, 0))
          .addScaledVector(dir(a), k * 0.03);
        const light = paint(r ? 0xffc861 : 0xd9472b);
        const dark = paint(r ? 0xff8f3a : 0x8e2338);
        const O = v(0, 0, 0);
        m.tri([corner(-1), dark, 0], [tip, light, 0], [ridge, light, 0]);
        m.tri([ridge, dark, 0], [tip, dark, 0], [corner(1), dark, 0]);
        m.tri([O, dark, 0], [corner(-1), dark, 0], [ridge, light, 0]);
        m.tri([O, dark, 0], [ridge, light, 0], [corner(1), dark, 0]);
      }
    m.shard(
      v(0, 0, 0),
      v(0, 0.17, 0),
      0.05,
      m.pick(3, 4, 6),
      0xfff0b0,
      0xffffff,
      0.5 * (1 - k),
    );
  },
};
const plateWheel: Kind = {
  size: 0.75,
  hard: true,
  draw(m, k) {
    m.stalk(0.62, 0.05, 0x5b4636, 0x8a6a50, 0.03, 0.7 * (1 - k));
    const plate = (at: V, n: V, r: number, color: Paint, glow: number) => {
      const [e, f] = across(n);
      const light = paint(color);
      const dark = paint(color).multiplyScalar(0.55);
      const q = (
        j: number,
        out: number,
        up: number,
        c: THREE.Color,
      ): Corner => [
        at
          .clone()
          .addScaledVector(e, Math.cos((j / 6) * TAU) * r * out)
          .addScaledVector(f, Math.sin((j / 6) * TAU) * r * out)
          .addScaledVector(n, up),
        c,
        c === light ? glow : 0,
      ];
      const top = (j: number) =>
        q(j, m.near === 2 ? 0.72 : 1, m.near === 2 ? 0.028 : 0, light);
      for (let i = 1; i < 5; i++) m.tri(top(0), top(i), top(i + 1));
      if (m.near < 2) return;
      for (let i = 0; i < 6; i++) {
        m.tri(top(i), q(i, 1, 0, dark), q(i + 1, 1, 0, dark));
        m.tri(top(i), q(i + 1, 1, 0, dark), top(i + 1));
      }
    };
    plate(
      v(0, 0.17 * k, 0),
      v(0, 1, 0),
      0.085,
      blend(0xffe08a, 0x9c6b4a, k),
      0.4 * (1 - k),
    );
    for (const [R, n, color, big, small] of [
      [0.165, 6, 0x2fb3a6, 0.08, 0.09],
      [0.33, 12, 0xe2643a, 0.078, 0.062],
    ])
      for (let i = 0; i < n; i++) {
        const out = dir((i / n) * TAU);
        const down = R / 0.21;
        const over = (by: number) =>
          out
            .clone()
            .multiplyScalar(Math.sin(down) * by)
            .setY(Math.cos(down) * by);
        plate(
          out
            .clone()
            .multiplyScalar(R)
            .lerp(over(0.2).add(v(0, -0.03, 0)), k),
          v(0, 1, 0).lerp(over(1), k).normalize(),
          lerp(big, small, k),
          blend(color, 0x8a6248, 0.65 * k),
          0,
        );
      }
  },
};

// Rime: these are of ice, and open in the cold.
const frostLace: Kind = {
  size: 1,
  hard: true,
  draw(m, k) {
    m.stalk(lerp(0.7, 0.4, k), 0.04, 0x9fc4dd, 0xd8efff, 0.02, 0.75);
    const long = lerp(0.5, 0.16, k);
    const thin = m.pick(1.7, 1.2, 1) * lerp(1, 0.6, k);
    const sides = m.pick(1, 3, 4);
    const branches = [
      [0.55, 0.2],
      [0.35, 0.17],
      [0.75, 0.12],
    ].slice(0, m.pick(1, 2, 3));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const d = dir(a);
      m.shard(
        v(0, 0, 0),
        d.clone().multiplyScalar(long),
        0.022 * thin,
        sides,
        0xbfe4ff,
        0xffffff,
        0.25,
      );
      for (const [q, by] of branches)
        for (const s of [-1, 1]) {
          const p = d.clone().multiplyScalar(long * q);
          const e = p
            .clone()
            .addScaledVector(dir(a + (s * PI) / 3), by * (1 - 0.9 * k));
          m.shard(p, e, 0.014 * thin, sides, 0x9fd2ff, 0xffffff, 0.3);
          if (m.near < 2 || by < 0.15) continue;
          const twig = p.clone().lerp(e, 0.55);
          m.shard(
            twig,
            twig.clone().addScaledVector(d, 0.075 * (1 - 0.9 * k)),
            0.009 * thin,
            4,
            0xcfeaff,
            0xffffff,
            0.3,
          );
        }
    }
    m.shard(
      v(0, -0.03, 0),
      v(0, 0.1, 0),
      0.05,
      m.pick(3, 4, 6),
      0x7fb8ff,
      0xffffff,
      0.4,
    );
    // Drops, as it melts.
    for (let i = 0; i < m.pick(0, 1, 3); i++)
      m.ball(
        0.03 * k,
        0x9fd6ff,
        0.2,
        dir(i * 2.1)
          .multiplyScalar(0.12)
          .setY(-0.1 - 0.09 * i),
        1.35,
      );
  },
};
const iceUrchin: Kind = {
  size: 0.85,
  hard: true,
  draw(m, k) {
    m.place.makeTranslation(0, lerp(0.3, 0.17, k), 0);
    m.ball(lerp(0.12, 0.2, k), blend(0x5aa4e8, 0xbfe2f5, k), lerp(0.6, 0.1, k));
    const n = m.pick(18, 32, 54);
    for (let i = 0; i < n; i++) {
      const d = spread(i, n, 1.75);
      m.shard(
        d.clone().multiplyScalar(lerp(0.09, 0.17, k)),
        d.clone().multiplyScalar(lerp(0.3 + 0.24 * chance(i), 0.225, k)),
        m.pick(0.036, 0.028, 0.024),
        m.pick(1, 3, 4),
        blend(0x4f9be0, 0x9cc8e4, k),
        blend(0xf4fbff, 0xe6f6ff, k),
        0.3 * (1 - k),
      );
    }
  },
};

// Pyra: shut by day.
const glassLily: Kind = {
  size: 0.8,
  hard: true,
  draw(m, k) {
    m.stalk(0.5, 0.05, 0x1c1618, 0x3a2526, 0.035, 0.2 * (1 - k));
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < 6; i++) {
        const foot = dir(((i + r * 0.5) / 6) * TAU);
        const up = lerp(0.45 + 0.55 * r, 1.38, k);
        const long = 0.52 - 0.08 * r;
        m.shard(
          foot.clone().multiplyScalar(0.03),
          foot
            .clone()
            .multiplyScalar(Math.cos(up) * long + 0.03)
            .setY(Math.sin(up) * long),
          0.075,
          m.pick(1, 3, 3),
          blend(0xff5a14, 0x241a1e, k),
          0x1a1418,
          0.55 * (1 - k),
          0.42,
        );
      }
    m.shard(
      v(0, -0.02, 0),
      v(0, 0.2, 0),
      0.065,
      m.pick(3, 4, 5),
      0xff4a08,
      0xffd060,
      lerp(2, 0.2, k),
    );
  },
};
const emberStack: Kind = {
  size: 0.75,
  hard: true,
  draw(m, k) {
    const step = m.pick(2, 1, 1);
    for (let i = 0; i < 9; i += step) {
      const h = 0.12 * Math.pow(0.86, i);
      const a = i * lerp(1.1, 0.18, k);
      const at = dir(i * 2.4)
        .multiplyScalar(lerp(0.05 + 0.012 * i, 0.005, k))
        .setY(0.1 + i * lerp(0.135, 0.105 * Math.pow(0.95, i), k));
      m.box(at, h, a, 0x2a1f22, 0);
      // Between them, embers; at rest inside the one below.
      m.box(
        at.clone().add(v(0, (h * 0.95 + 0.012) * step * (1 - k), 0)),
        h * lerp(m.pick(0.8, 0.45, 0.45), 0.3, k),
        a,
        0xff6a1c,
        1.7 * (1 - k),
      );
      if (i < 2 || m.near < 2) continue;
      for (let j = 0; j < 3; j++) {
        const hot = i % 2 === 1;
        m.box(
          dir(i * 2.4 + j * 2.1)
            .multiplyScalar((0.17 + 0.05 * chance(i * 3 + j)) * (1 - k))
            .setY(at.y + 0.05 * (1 - k)),
          0.022 * (1 + chance(i + j)) * (1 - 0.6 * k),
          i + j,
          hot ? 0xffa030 : 0x2a1f22,
          hot ? 1.5 * (1 - k) : 0,
        );
      }
    }
  },
};

// Umbra: folded in the light.
const lattice: Kind = {
  size: 0.85,
  hard: true,
  draw(m, k) {
    m.stalk(0.45, 0, 0x1a2030, 0x334466, 0.02);
    m.place.setPosition(0, 0.45 + lerp(0.42, 0.1, k), 0);
    for (const [r, color, turn] of [
      [0.42, 0x4fe0ff, 0],
      [0.14, 0xff70d0, 1.2],
      [0.27, 0xa070ff, 0.6],
    ].slice(0, m.pick(2, 3, 3))) {
      const top = v(0, r * lerp(1, 0.12, k), 0);
      const round = [0, 1, 2, 3].map((i) =>
        dir((i * PI) / 2 + turn).multiplyScalar(r),
      );
      const c = blend(color, 0x39405a, 0.75 * k);
      const bar = (p: V, q: V) =>
        m.tube(
          1,
          m.pick(1, 3, 4),
          (t) => p.clone().lerp(q, t),
          () => m.pick(0.013, 0.01, 0.009),
          () => c,
          () => lerp(1.3, 0.05, k),
        );
      round.forEach((p, i) => {
        bar(p, round[(i + 1) % 4]);
        bar(top, p);
        bar(top.clone().negate(), p);
      });
    }
    m.shard(
      v(0, -0.05, 0),
      v(0, 0.05, 0),
      0.04,
      m.pick(3, 4, 4),
      0xffffff,
      0xffffff,
      lerp(2, 0.1, k),
      0.5,
    );
  },
};
const starThreads: Kind = {
  size: 0.8,
  draw(m, k) {
    const n = m.pick(12, 26, 46);
    for (let i = 0; i < n; i++) {
      const out = Math.sqrt((i + 0.5) / n);
      const high = 0.95 - 0.4 * out;
      const path = (t: number) =>
        dir(i * TURN)
          .multiplyScalar(out * (0.06 + 0.42 * t * t) * lerp(1, 1.5, k))
          .setY(
            lerp(
              high * (t - 0.22 * t * t * out),
              0.14 * Math.sin(t * PI * 0.9),
              k,
            ),
          );
      m.tube(
        m.pick(2, 3, 6),
        1,
        path,
        () => m.pick(0.008, 0.006, 0.005),
        (t) => blend(0x141a2c, 0x35406a, t),
        (t) => 0.12 * t * (1 - k),
      );
      const r = m.pick(0.032, 0.022, 0.017);
      const color = blend([0x57e6ff, 0xb48cff, 0x7dffb2][i % 3], 0x4a5270, k);
      m.shard(
        path(1).add(v(0, -r, 0)),
        path(1).add(v(0, r, 0)),
        r,
        m.pick(1, 3, 5),
        color,
        color,
        2.4 * (1 - k),
        0.5,
      );
    }
  },
};

/** By body id (bodies.ts). */
const KINDS: Record<number, [Kind, Kind]> = {
  4: [glassLily, emberStack],
  5: [cloudPuff, skyRibbons],
  6: [foldedStar, plateWheel],
  8: [frostLace, iceUrchin],
  14: [tideBell, tideFan],
  15: [slatLantern, coil],
  16: [lattice, starThreads],
};
export const blooms = (body: number) => body in KINDS;

/** Both of a kind's shapes in one geometry: position, normal and color (glow in its w), open and closed up (`…2`). */
function shapeOf(kind: Kind, near: Near) {
  const [open, shut] = [0, 1].map((k) => {
    const m = new Model(near);
    kind.draw(m, k);
    return m;
  });
  const g = new THREE.BufferGeometry();
  const put = (name: string, of: number[], n: number) =>
    g.setAttribute(name, new THREE.Float32BufferAttribute(of, n));
  put("position", open.at, 3);
  put("position2", shut.at, 3);
  put("color", open.color, 4);
  put("color2", shut.color, 4);
  // Soft ones share their corners before the normals are worked out, hard ones after.
  const joined = kind.hard ? g : mergeVertices(g, 1e-4);
  for (const end of ["", "2"]) {
    const one = new THREE.BufferGeometry();
    one.setAttribute("position", joined.getAttribute(`position${end}`));
    one.setIndex(joined.getIndex());
    one.computeVertexNormals();
    joined.setAttribute(`normal${end}`, one.getAttribute("normal"));
  }
  return kind.hard ? mergeVertices(joined, 1e-4) : joined;
}

/** How far off the next make begins, m, and how many of each are drawn at once. */
const REACH = [24, 7];
const CAPS = [6144, 1536, 160];
const NEARS = [0, 1, 2] as const;

export class AlienFlowers {
  private readonly ground: NearTiles;
  private readonly inst: THREE.StorageBufferAttribute;
  private readonly draw = new THREE.IndirectStorageBufferAttribute(
    new Uint32Array(2 * NEARS.length * 5),
    5,
  );
  readonly meshes: THREE.Mesh[] = [];
  private readonly uPer = uniform(3);
  private readonly uRange = uniform(60);
  private readonly kernel: Node;
  private readonly clamp: Node;

  constructor(g: ScatterGPU, body: number) {
    this.ground = new NearTiles((t: GrassTile, i, R) => {
      const d: Vec3 = [t.pdir[i * 3], t.pdir[i * 3 + 1], t.pdir[i * 3 + 2]];
      const [h, aux] = [t.hdat[i * OF_H], t.hdat[i * OF_H + 1]];
      return [0, alienBedAt(body, d, R, h, aux, steepness(t, i))];
    });
    const lists: { from: number; cap: number; at: number }[] = [];
    let all = 0;
    KINDS[body].forEach((kind) => {
      for (const near of NEARS) {
        const at = lists.length * 5;
        lists.push({ from: all, cap: CAPS[near], at });
        all += CAPS[near];
        const geo = shapeOf(kind, near);
        (this.draw.array as Uint32Array)[at] = geo.getIndex()!.count;
        geo.setIndirect(this.draw, at * 4);
        this.meshes.push(new THREE.Mesh(geo));
      }
    });
    this.inst = new THREE.StorageBufferAttribute(new Float32Array(all * 12), 4);
    const out = storage(this.inst, "vec4", all * 3) as Node;
    const count = storage(this.draw, "uint", lists.length * 5).toAtomic();
    this.meshes.forEach((mesh, l) => {
      const kind = KINDS[body][Math.floor(l / NEARS.length)];
      mesh.material = this.look(kind, lists[l].from, all);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      g.group.add(mesh);
    });

    this.kernel = sow(
      g,
      this.ground,
      CHUNK_N,
      this.uRange,
      () => this.uPer,
      (p, e, grow, pick, bed) => {
        const { bend, char } = lean(p, e);
        const size = pick
          .mul(7.3)
          .fract()
          .mul(0.6)
          .add(0.7)
          .mul(grow)
          .mul(bend.w.mul(0.8).oneMinus())
          .toVar();
        If(size.greaterThan(0.12), () => {
          const dist = length(p.sub(g.uCam)).toVar();
          // Each closes in its own time, and quickly.
          const rest = smoothstep(e.mul(0.8), e.mul(0.8).add(0.2), RESTING);
          const put = (l: number) => {
            const { from, cap, at } = lists[l];
            const slot = (
              atomicAdd(count.element(at + 1), uint(1)) as Node
            ).toVar();
            If(slot.lessThan(cap), () => {
              const o = slot.add(from).mul(3);
              out.element(o).assign(vec4(p, size));
              out
                .element(o.add(1))
                .assign(vec4(e, rest, dist, treeShade(p, true)));
              out.element(o.add(2)).assign(vec4(bend.xyz, char));
            });
          };
          const byDistance = (first: number) => {
            If(dist.greaterThan(REACH[0]), () => put(first))
              .ElseIf(dist.greaterThan(REACH[1]), () => put(first + 1))
              .Else(() => put(first + 2));
          };
          If(pick.lessThan(floor(bed).mul(0.2).add(0.1)), () =>
            byDistance(NEARS.length),
          ).Else(() => byDistance(0));
        });
      },
    );
    this.clamp = Fn(() => {
      for (const { cap, at } of lists) {
        const n: Node = atomicLoad(count.element(at + 1));
        atomicStore(count.element(at + 1), min(n, uint(cap) as Node));
      }
    })().compute(1, [1]);
  }

  private look(kind: Kind, from: number, all: number) {
    const I = storage(this.inst, "vec4", all * 3).toReadOnly();
    const mat = groundLit(
      new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }),
    );
    const vN = varying(vec3(0), "vAlienN") as Node;
    const vCol = varying(vec4(0), "vAlienCol") as Node;
    mat.positionNode = Fn(() => {
      const at = instanceIndex.add(from).mul(3);
      const q = I.element(at).toVar();
      const m = I.element(at.add(1)).toVar();
      const w = I.element(at.add(2)).toVar();
      const S = q.w.mul(kind.size);
      // Open ones are never quite still.
      const k = mix(
        m.y,
        1,
        sin(time.mul(0.7).add(m.x.mul(40)))
          .mul(0.5)
          .add(0.5)
          .mul(0.06),
      ).toVar();
      const turn = (hash(m.x.mul(1e6).toUint()) as Node).mul(6.283).toVar();
      const e1 = normalize(cross(UP, vec3(0.3, 0.5, 0.81)));
      const e2 = cross(e1, UP);
      const x = e1
        .mul(cos(turn))
        .add(e2.mul(sin(turn)))
        .toVar();
      const z = cross(x, UP).toVar();
      const placed = (p: Node): Node =>
        x.mul(p.x).add(UP.mul(p.y)).add(z.mul(p.z));
      const p = mix(
        positionGeometry,
        attribute("position2", "vec3"),
        k,
      ).toVar();
      const c = (
        mix(
          attribute("color", "vec4") as Node,
          attribute("color2", "vec4") as Node,
          k,
        ) as Node
      ).toVar();
      const n = placed(
        mix(
          attribute("normal", "vec3") as Node,
          attribute("normal2", "vec3") as Node,
          k,
        ),
      );
      // Darker at the foot, and dusted with what falls.
      const foot = smoothstep(-0.1, 0.35, p.y).mul(0.5).add(0.5);
      const burnt = w.w.mul(0.85).oneMinus();
      vCol.assign(
        vec4(
          mix(
            c.xyz,
            SNOW_COLOR,
            SNOW.mul(smoothstep(0.2, 1, n.dot(UP))).mul(0.45),
          )
            .mul(foot)
            .mul(m.w)
            .mul(burnt),
          c.w.mul(burnt),
        ),
      );
      vN.assign(n);
      return q.xyz
        .add(placed(p).mul(S))
        .add(
          bent(
            w.xyz.mul(kind.hard ? 0.25 : 0.6),
            (p as Node).y.max(0).min(1.2),
            S,
          ),
        );
    })();
    const col = vCol.xyz;
    strongly(mat, VIVID.land);
    mat.colorNode = col;
    mat.emissiveNode = col.mul(vCol.w);
    // Soft ones let some light through: both sides lean to the sky.
    const n = normalize(vN).mul(faceDirection);
    mat.normalNode = normalize(
      cameraViewMatrix.mul(
        vec4((kind.hard ? n : n.add(UP.mul(0.6))) as Node, 0),
      ).xyz,
    );
    return mat;
  }

  /** To have their shaders built before there are any (QuadTerrain.close). */
  get kernels(): Node[] {
    return [this.kernel, this.clamp];
  }

  /** As Grass.prepare. */
  prepare(near: GrassTile[], R: number): Node[] {
    const q = Q();
    const { count, meadow } =
      q.flowers > 0 && near.length
        ? this.ground.load(near, R)
        : { count: 0, meadow: false };
    for (const mesh of this.meshes) mesh.visible = meadow;
    if (!meadow) return [];
    const draw = this.draw.array as Uint32Array;
    for (let at = 0; at < draw.length; at += 5) draw[at + 1] = 0;
    this.draw.needsUpdate = true;
    this.uPer.value = q.flowers * 0.35;
    this.uRange.value = q.flowerRange;
    this.kernel.count = count * CHUNK_N * CHUNK_N;
    return [this.kernel, this.clamp];
  }

  dispose() {
    for (const { geometry, material } of this.meshes) {
      geometry.dispose();
      (material as THREE.Material).dispose();
    }
    this.kernel.dispose();
    this.clamp.dispose();
    this.ground.dispose();
    this.inst.dispose();
    this.draw.dispose();
  }
}
