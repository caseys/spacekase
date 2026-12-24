import * as THREE from "three/webgpu";
import {
  Fn,
  exp2,
  float,
  floor,
  fract,
  instancedDynamicBufferAttribute,
  length,
  mix,
  mod,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Vec3 } from "../sim/vec";
import { Q } from "../quality";
import { bakedNoise } from "./noiseTex";
import { fxMaterial, toFx } from "./fx";
import full from "./fire/fireball.webp";
import small from "./fire/fireball.low.webp";

type Node = any;

/**
 * Fireballs: a real fire simulated once and recorded as 64 pictures (8 × 8), played on a few cards that face the camera.
 * Recorded with Fire Pro (github.com/dgreenheck/threejs-fire-pro, MIT). In the pictures red is the light it gives off,
 * log2(1 + light) / 7, and green how much it hides; the colour is made here from the light.
 */
const SIDE = 8;
const FRAMES = SIDE * SIDE;
/** The recording: seconds long, more of its pictures early on, and the view widening and rising with the fire (its own metres). */
const REC = { T: 1.6, ease: 1.35, v0: 2.2, view: 6.3, tau: 0.36, rise: 0.38 };

/** fire: the recording. flash: a white glow. shell: gas thrown out into nothing, a thin round bubble. */
export type BallKind = "fire" | "flash" | "shell";
const KIND: Record<BallKind, number> = { fire: 0, flash: 1, shell: 2 };

interface Ball {
  kind: BallKind;
  at: Vec3;
  v: Vec3;
  /** Width of the card at its widest, m. */
  size: number;
  /** Seconds until it goes off (negative: how long it has burned), and how long it lasts. */
  wait: number;
  dur: number;
  heat: number;
  /** It goes off in a vacuum. */ bare?: boolean;
  spin: number;
  flip: number;
}

const N = 40;

/** Colours of the bare gas in a vacuum, from the hottest to the thinnest: carbon and igniter glow green in it. */
export const GAS = [
  new THREE.Color(0.8, 1, 0.12),
  new THREE.Color(0.12, 1, 0.06),
  new THREE.Color(0, 0.42, 0.24),
];
/** The same for u 0..1. */
export function gasColor(u: number, out: number[]) {
  const i = u < 0.4 ? 0 : 1;
  const k = i ? Math.min(1, (u - 0.4) / 0.6) : u / 0.4;
  GAS[i].toArray(out);
  GAS[i + 1].toArray().forEach((x, j) => (out[j] += (x - out[j]) * k));
}

export class Fireballs {
  readonly mesh: THREE.Sprite;
  private balls: Ball[] = [];
  private pos = new Float32Array(N * 3);
  private a = new Float32Array(N * 4); // size, picture, turn, heat
  private b = new Float32Array(N * 4); // kind, flipped, how much is left of it, in a vacuum
  private attrs: THREE.InstancedBufferAttribute[];
  private light = uniform(1);

  constructor() {
    this.attrs = [
      new THREE.InstancedBufferAttribute(this.pos, 3),
      new THREE.InstancedBufferAttribute(this.a, 4),
      new THREE.InstancedBufferAttribute(this.b, 4),
    ];
    for (const x of this.attrs) x.setUsage(THREE.DynamicDrawUsage);
    const [pA, aA, bA] = this.attrs;
    const level = Q().blast;
    const tex = new THREE.TextureLoader().load(level ? full : small);
    tex.generateMipmaps = false;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace;

    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    mat.blendSrc = THREE.OneFactor; // light is added as it is, on top of what the smoke hides
    const a: Node = instancedDynamicBufferAttribute(aA);
    const b: Node = instancedDynamicBufferAttribute(bA);
    mat.positionNode = instancedDynamicBufferAttribute(pA);
    mat.scaleNode = a.x;
    mat.rotationNode = a.z;
    const look = Fn((): Node => {
      const p: Node = uv();
      const x: Node = mix(p.x, float(1).sub(p.x), b.y);
      const cell = (f: Node): Node =>
        texture(
          tex,
          vec2(
            mod(f, SIDE).add(x).div(SIDE),
            float(1).sub(floor(f.div(SIDE)).add(float(1).sub(p.y)).div(SIDE)),
          ),
        );
      const f0: Node = floor(a.y.add(0.001));
      // Between two pictures, where it plays slower than it was recorded.
      const s: Node = level
        ? mix(cell(f0), cell(f0.add(1).min(FRAMES - 1)), fract(a.y))
        : cell(f0);
      const k: Node = s.r;
      const hue: Node = mix(
        mix(
          vec3(0.9, 0.13, 0.015),
          vec3(1, 0.36, 0.05),
          smoothstep(0.08, 0.42, k),
        ),
        mix(vec3(1, 0.62, 0.2), vec3(1, 0.93, 0.78), smoothstep(0.68, 0.92, k)),
        smoothstep(0.4, 0.7, k),
      );
      const glow: Node = exp2(k.mul(7)).sub(1).mul(0.11).min(4.5);
      const hides: Node = s.g.mul(b.z);
      const smoke = vec3(0.13, 0.125, 0.12).mul(this.light.mul(0.8).add(0.2));
      const fire: Node = vec4(
        hue.mul(glow).mul(a.w).mul(b.z).add(smoke.mul(hides)),
        hides,
      );
      const r: Node = length(p.sub(0.5)).mul(2);
      const in_: Node = float(1).sub(r).max(0);
      const [hot, mid, thin]: Node[] = GAS.map((c) => uniform(c));
      const flash: Node = vec4(
        mix(vec3(1, 0.86, 0.62), mix(mid, hot, in_), b.w).mul(
          in_.pow(3).mul(a.w),
        ),
        0,
      );
      // Each in its own way: out further on one side than on another, with streaks outwards and lumps in it.
      const c: Node = p.sub(0.5);
      const way: Node = c.div(r.add(0.03));
      const edge: Node = bakedNoise(way.mul(3.5).add(a.z.mul(1.7)))
        .mul(0.3)
        .add(bakedNoise(way.mul(13).add(a.z)).mul(0.22))
        .add(bakedNoise(way.mul(29).add(a.z)).mul(0.16))
        .add(0.42)
        .min(1);
      const out: Node = r.div(edge);
      const wisps: Node = bakedNoise(way.mul(23).add(a.z.mul(3)))
        .mul(0.35)
        .add(bakedNoise(c.mul(6).add(a.z)).mul(0.75))
        .add(0.25);
      // Thinning out all the way to its edge: gas has no outline.
      const rim: Node = out
        .pow(2)
        .mul(0.7)
        .add(0.3)
        .mul(smoothstep(1, 0.2, out))
        .mul(1.5)
        .mul(wisps)
        .mul(a.w);
      const shell: Node = vec4(
        mix(thin, mix(mid, hot, b.z), b.z.sqrt()).mul(rim),
        0,
      );
      return b.x
        .lessThan(0.5)
        .select(fire, b.x.lessThan(1.5).select(flash, shell));
    })();
    mat.colorNode = look.xyz;
    mat.opacityNode = look.w;
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5.5;
    toFx(this.mesh);
  }

  add(b: {
    kind: BallKind;
    at: Vec3;
    v?: Vec3;
    size: number;
    wait?: number;
    dur: number;
    heat?: number;
    bare?: boolean;
  }) {
    if (this.balls.length >= N) return;
    this.balls.push({
      v: [0, 0, 0],
      wait: 0,
      heat: 1,
      ...b,
      spin: (Math.random() - 0.5) * (b.kind === "fire" ? 0.9 : 6.28),
      flip: Math.random() < 0.5 ? 1 : 0,
    });
  }

  /** In a vacuum: a flash, and gas that goes on spreading with nothing to hold it, a slower part of it behind the first. S: m. */
  bare(at: Vec3, v: Vec3, S: number, wait = 0) {
    const go = (kind: BallKind, k: number, dur: number, heat: number) =>
      this.add({
        kind,
        at: [...at],
        v: [...v],
        size: S * k,
        wait,
        dur,
        heat,
        bare: true,
      });
    go("flash", 1.9, 0.3, 2.6);
    go("shell", 5.5, 0.9, 2.6);
    go("shell", 3.6, 1.3, 2);
    go("shell", 2.4, 1.9, 1.6);
  }

  /** ground: height the cards' middles keep above, as a share of their width (null in the air). */
  step(dt: number, up: Vec3, light: number, ground: boolean) {
    if (!this.balls.length) return;
    this.light.value = light;
    this.a.fill(0);
    this.b.fill(0);
    this.balls = this.balls.filter((b) => (b.wait -= dt) > -b.dur);
    this.balls.forEach((b, i) => {
      if (b.wait > 0) return;
      const u = -b.wait / b.dur;
      for (let j = 0; j < 3; j++) {
        if (!b.bare) b.v[j] *= 1 - Math.min(1, 2.5 * dt);
        b.at[j] += b.v[j] * dt;
      }
      let w = b.size;
      let frame = 0;
      let left = 1;
      let heat = b.heat;
      let rise = 0;
      if (b.kind === "fire") {
        const t = u * REC.T;
        w *=
          (REC.v0 + (REC.view - REC.v0) * (1 - Math.exp(-t / REC.tau))) /
          REC.view;
        rise = (b.size * REC.rise * t * t) / REC.view;
        frame = u ** (1 / REC.ease) * (FRAMES - 1);
        left = Math.min(1, (1 - u) / 0.35);
      } else if (b.kind === "flash") {
        heat *= (1 - u) ** 2;
      } else {
        w *= 1 - (1 - u) ** 2.2;
        heat *= (1 - u) ** 2;
        left = 1 - u;
      }
      const h = b.at[0] * up[0] + b.at[1] * up[1] + b.at[2] * up[2];
      if (ground && b.kind === "fire") rise = Math.max(rise, w * 0.3 - h);
      for (let j = 0; j < 3; j++) this.pos[i * 3 + j] = b.at[j] + up[j] * rise;
      this.a.set([w, frame, b.spin, heat], i * 4);
      this.b.set([KIND[b.kind], b.flip, left, b.bare ? 1 : 0], i * 4);
    });
    for (const x of this.attrs) x.needsUpdate = true;
  }

  clear() {
    this.balls = [];
    this.a.fill(0);
    for (const x of this.attrs) x.needsUpdate = true;
  }
}
