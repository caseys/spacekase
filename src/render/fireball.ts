import * as THREE from "three/webgpu";
import {
  Fn,
  cameraPosition,
  dot,
  exp2,
  float,
  floor,
  fract,
  instancedDynamicBufferAttribute,
  length,
  mix,
  mod,
  modelViewMatrix,
  modelWorldMatrixInverse,
  normalize,
  positionView,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Vec3, add, dot as vdot } from "../sim/vec";
import { Q } from "../quality";
import { bakedNoise } from "./noiseTex";
import { fxMaterial, toFx } from "./fx";
import { packedReader } from "./models";
import full from "./fire/fireball.ktx2?url";
import small from "./fire/fireball.low.ktx2?url";

type Node = any;

/**
 * Fireballs: a real fire simulated once and recorded as 64 pictures (8 × 8), played on a few cards that face the camera.
 * Recorded with Fire Pro (github.com/dgreenheck/threejs-fire-pro, MIT). In the pictures red is the light it gives off,
 * log2(1 + light) / 7, and green how much it hides; the colour is made here from the light.
 * The pictures are the .webp beside them packed for the graphics chip, their rows bottom first, as a packed picture can't
 * be turned over there. In the .ktx2 green is in alpha and red fills the three colours: pack them so again, with the
 * encoder of ksp/ktx.ts, if the recording changes: ETC1S (the small way) at quality 192, effort 2, as numbers (neither
 * perceptual nor sRGB, for the smaller copies too), with a check for alpha.
 */
const SIDE = 8;
const FRAMES = SIDE * SIDE;
/** The recording: seconds long, more of its pictures early on, and the view widening and rising with the fire (its own metres). */
const REC = { T: 1.6, ease: 1.35, v0: 2.2, view: 6.3, tau: 0.36, rise: 0.38 };

const loaded = new Map<string, Node>();
/** Of its smaller copies, those kept: down to 16 dots a picture, below which the 64 run into one another. */
const COPIES = 5;
/**
 * The pictures: one texture for all that burns. It goes to the graphics chip as the first flight is drawn behind its
 * loading view, and is kept: sent there at a blast, it would hold up that frame. Till it is read, nothing stands in.
 */
function recording(url: string): Node {
  let pics = loaded.get(url);
  if (pics) return pics;
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  blank.magFilter = blank.minFilter = THREE.LinearFilter;
  blank.needsUpdate = true;
  const node = (pics = texture(blank));
  loaded.set(url, node);
  packedReader
    .then((r) => r.loadAsync(url))
    .then(
      (t) => {
        t.mipmaps.length = Math.min(t.mipmaps.length, COPIES);
        t.colorSpace = THREE.NoColorSpace;
        node.value = t;
      },
      (e) => console.warn("The fire's pictures could not be read", e),
    );
  return pics;
}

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
  /** How much of it is bare gas, by how thin the air is: 1 in a vacuum, where nothing slows it or lets it rise. */
  bare: number;
  /** How much there is to see of a fire: less where it is spread thin. */
  strong: number;
  spin: number;
  flip: number;
}

const N = 56;

/** The ground under a fire, as a plane: its way up, and how far along that it lies from the middle of the fire's axes, m. */
export interface Floor {
  n: Vec3;
  h: number;
}
/** What of a card's width its fire fills, as a ball (radius); how low over the ground its middle may come. */
const BALL = 0.42;
const LOW = 0.25;
/** The same for a flash: just clear of the ground, on the fire and not over it. */
const LOW_FLASH = 0.08;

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
  private b = new Float32Array(N * 4); // kind, flipped, how much is left of it, how much of it is bare gas
  private attrs: THREE.InstancedBufferAttribute[];
  private light = uniform(1);
  private floorN = uniform(new THREE.Vector3(0, 1, 0));
  private floorH = uniform(0);
  private grounded = uniform(0);
  /** How much its smoke hides: less among thrown-up water, which would else be lost in it. */
  readonly smoky = uniform(1);

  constructor() {
    this.attrs = [
      new THREE.InstancedBufferAttribute(this.pos, 3),
      new THREE.InstancedBufferAttribute(this.a, 4),
      new THREE.InstancedBufferAttribute(this.b, 4),
    ];
    for (const x of this.attrs) x.setUsage(THREE.DynamicDrawUsage);
    const [pA, aA, bA] = this.attrs;
    const level = Q().blast;
    const pics = recording(level ? full : small);

    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    mat.blendSrc = THREE.OneFactor; // light is added as it is, on top of what the smoke hides
    const a: Node = instancedDynamicBufferAttribute(aA);
    const b: Node = instancedDynamicBufferAttribute(bA);
    const mid: Node = instancedDynamicBufferAttribute(pA);
    // Over the ground a card stands for a ball: it is drawn at the ball's near side, as large as before to the eye (or the
    // ground would cut it along a straight line), and shows only what of the ball is above the ground.
    const eye: Node = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
    // Flashes and bare gas are only light and far wider than the fire: they come nearer still.
    const glare: Node = b.x.greaterThan(0.5);
    const near: Node = float(1)
      .sub(
        a.x
          .mul(glare.select(BALL * 2, BALL))
          .div(length(mid.sub(eye)).max(0.01))
          .min(glare.select(0.85, 0.6))
          .mul(this.grounded),
      )
      .toVarying();
    mat.positionNode = mix(eye, mid, near);
    mat.scaleNode = a.x.mul(near);
    const midView: Node = modelViewMatrix.mul(vec4(mid, 1)).xyz.toVarying();
    const upView: Node = modelViewMatrix
      .mul(vec4(this.floorN, 0))
      .xyz.toVarying();
    const midHigh: Node = dot(mid, this.floorN).sub(this.floorH).toVarying();
    const over = Fn((): Node => {
      const on: Node = positionView.div(near);
      const off: Node = on.sub(midView);
      const R: Node = a.x.mul(BALL).max(0.01);
      const bulge: Node = R.mul(R).sub(dot(off, off)).max(0).sqrt();
      const high: Node = midHigh.add(
        dot(off.sub(normalize(on).mul(bulge)), upView),
      );
      // (Ragged, by tongues of the same fire.)
      const rag: Node = bakedNoise(off.xy.div(R).mul(1.6).add(a.z.mul(5))).sub(
        0.5,
      );
      const shown: Node = high.div(R).add(rag.mul(0.4));
      // A flash is glare, which the ground hides none of: it only fades out toward it where it is drawn, or the ground cuts
      // it off along a straight line when seen from low down.
      const foot: Node = midHigh.add(dot(positionView.sub(midView), upView));
      const glow: Node = smoothstep(
        0,
        LOW_FLASH,
        foot.div(a.x.mul(near).max(0.01)),
      );
      // (Gas thins out below.)
      const kind: Node = b.x
        .lessThan(0.5)
        .select(
          smoothstep(0, 0.3, shown),
          b.x.lessThan(1.5).select(glow, smoothstep(-0.8, 0.2, shown)),
        );
      return mix(float(1), kind, this.grounded);
    })();
    mat.rotationNode = a.z;
    const look = Fn((): Node => {
      const p: Node = uv();
      const x: Node = mix(p.x, float(1).sub(p.x), b.y);
      const cell = (f: Node): Node =>
        pics.sample(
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
      const hides: Node = s.a
        .mul(b.z)
        .mul(mix(this.smoky, float(1), smoothstep(0.15, 0.5, k)));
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
    mat.colorNode = look.xyz.mul(over);
    mat.opacityNode = look.w.mul(over);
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
    bare?: number;
    strong?: number;
  }) {
    if (this.balls.length >= N) return;
    this.balls.push({
      v: [0, 0, 0],
      wait: 0,
      heat: 1,
      bare: 0,
      strong: 1,
      ...b,
      spin: (Math.random() - 0.5) * (b.kind === "fire" ? 0.9 : 6.28),
      flip: Math.random() < 0.5 ? 1 : 0,
    });
  }

  /**
   * A flash, and gas that goes on spreading with nothing to hold it, a slower part of it behind the first. S: m.
   * gas: 1 in a vacuum, 0 in thick air, where it is the flash alone. Between them the slowest part shows first.
   * much: how much of what spreads there is, if it isn't as much as the gas.
   */
  bare(at: Vec3, v: Vec3, S: number, wait = 0, gas = 1, much = gas) {
    const go = (kind: BallKind, k: number, dur: number, heat: number) =>
      this.add({
        kind,
        at: [...at],
        v: [...v],
        size: S * k,
        wait,
        dur,
        heat,
        bare: gas,
      });
    const shell = (from: number, k: number, dur: number, heat: number) => {
      const left = (much - from) / (1 - from);
      if (left > 0) go("shell", k * (0.2 + 0.8 * gas), dur, heat * left);
    };
    go("flash", 1.9, 0.16 + 0.14 * gas, 9 - 6.4 * gas);
    shell(0.3, 5.5, 0.9, 2.6);
    shell(0.2, 3.6, 1.3, 2);
    shell(0.1, 2.4, 1.9, 1.6);
  }

  /** floor: the ground, which they stay above (null in the air). */
  step(dt: number, up: Vec3, light: number, floor: Floor | null) {
    if (!this.balls.length) return;
    this.light.value = light;
    this.grounded.value = floor ? 1 : 0;
    if (floor) {
      this.floorN.value.set(...floor.n);
      this.floorH.value = floor.h;
    }
    this.a.fill(0);
    this.b.fill(0);
    this.balls = this.balls.filter((b) => (b.wait -= dt) > -b.dur);
    this.balls.forEach((b, i) => {
      if (b.wait > 0) return;
      const u = -b.wait / b.dur;
      for (let j = 0; j < 3; j++) {
        b.v[j] *= 1 - Math.min(1, 2.5 * (1 - b.bare) * dt);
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
        rise = ((1 - b.bare) * b.size * REC.rise * t * t) / REC.view;
        frame = u ** (1 / REC.ease) * (FRAMES - 1);
        left = Math.min(1, (1 - u) / 0.35) * b.strong;
      } else if (b.kind === "flash") {
        heat *= (1 - u) ** 2;
      } else {
        w *= 1 - (1 - u) ** 2.2;
        heat *= (1 - u) ** 2;
        left = 1 - u;
      }
      if (floor && b.kind !== "shell") {
        const low = b.kind === "fire" ? LOW : LOW_FLASH;
        rise = Math.max(rise, w * low - (vdot(b.at, floor.n) - floor.h));
      }
      for (let j = 0; j < 3; j++) this.pos[i * 3 + j] = b.at[j] + up[j] * rise;
      this.a.set([w, frame, b.spin, heat], i * 4);
      this.b.set([KIND[b.kind], b.flip, left, b.bare], i * 4);
    });
    for (const x of this.attrs) x.needsUpdate = true;
  }

  shift(by: Vec3) {
    for (const b of this.balls) b.at = add(b.at, by);
  }
  clear() {
    this.balls = [];
    this.a.fill(0);
    for (const x of this.attrs) x.needsUpdate = true;
  }
}
