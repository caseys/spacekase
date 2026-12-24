import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  cameraViewMatrix,
  clamp,
  dot,
  float,
  instanceIndex,
  length,
  max,
  mix,
  normalize,
  pow,
  smoothstep,
  sqrt,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { fxMaterial, sunWorld, toFx } from "./fx";
import { bakedNoise, NOISE_PERIOD } from "./noiseTex";
import { SUN_DIR } from "./terrain";

type Node = any;

const PUFFS = 56;
/** m it rises before it is gone, and s that takes. */
const HIGH = 380;
const RISES = 48;

/** How a puff looks: its frayed shape, and how the sun lights it. a: its age, 0 to 1; sd: its own number. */
function puff(a: Node, sd: Node, sun: Node): { shape: Node; lit: Node } {
  const p = uv().sub(0.5).mul(2);
  const r = length(p);
  const off = vec2(
    sd.mul(NOISE_PERIOD),
    sd.mul(7.3).fract().mul(NOISE_PERIOD),
  ).add(a.mul(0.9));
  const q = uv().mul(2.2).add(off);
  const e = 0.18;
  const n0 = bakedNoise(q);
  const nx = bakedNoise(q.add(vec2(e, 0)));
  const ny = bakedNoise(q.add(vec2(0, e)));
  const lump = n0.mul(0.7).add(bakedNoise(uv().mul(5.7).add(off.yx)).mul(0.3));
  // The older, the more frayed.
  const shape = smoothstep(
    float(1),
    float(0.15).add(a.mul(0.2)),
    r.add(lump.mul(a.mul(0.3).add(0.35))),
  );
  const lit = Fn(() => {
    const z = sqrt(max(float(1).sub(r.mul(r)), 0.04));
    const g = vec2(nx.sub(n0), ny.sub(n0)).div(e).mul(0.14);
    const L = normalize(cameraViewMatrix.mul(vec4(SUN_DIR, 0)).xyz);
    return pow(
      clamp(
        dot(normalize(vec3(p.sub(g), z)), L)
          .mul(0.6)
          .add(0.4),
        0,
        1,
      ),
      1.6,
    )
      .mul(sun)
      .add(sun.mul(0.38).add(0.06));
  })();
  return { shape, lit };
}
const seen = (o: Node) =>
  Fn(() => {
    If(o.lessThan(0.01), () => {
      Discard();
    });
    return o;
  })();
function sprites(mat: THREE.SpriteNodeMaterial, n: number, order: number) {
  const m = new THREE.Sprite(mat);
  m.count = n;
  m.frustumCulled = false;
  m.renderOrder = order;
  toFx(m);
  return m;
}

/** A soft ball of light: white at its heart, orange out to nothing. Sized by its scale, m across. */
export class Glow {
  readonly mesh: THREE.Sprite;
  private readonly uStrong = uniform(1);
  constructor() {
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "add");
    const r: Node = length(uv().sub(0.5).mul(2));
    const out: Node = clamp(float(1).sub(r), 0, 1);
    mat.colorNode = mix(
      vec3(1.6, 0.55, 0.15),
      vec3(3, 2.6, 2),
      smoothstep(0.55, 0.9, out),
    );
    mat.opacityNode = out.pow(2.2).mul(this.uStrong);
    this.mesh = sprites(mat, 1, 4);
  }
  set(across: number, strong: number) {
    this.mesh.visible = strong > 0;
    this.mesh.scale.setScalar(across);
    this.uStrong.value = strong;
  }
}

/** What burns off something falling: fire close behind it, then smoke. Local axes: y the way it came from. */
export class Trail {
  readonly mesh: THREE.Sprite;
  private readonly uTime = uniform(0);
  private readonly uSun = uniform(1);
  constructor() {
    const n = 64;
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    const i: Node = float(instanceIndex);
    const seed: Node = i.mul(0.618).fract();
    const age: Node = i.div(n).add(this.uTime.mul(1.7)).fract();
    const wide: Node = age.mul(9).add(1);
    mat.positionNode = vec3(
      seed.mul(40).sin().mul(wide),
      age.pow(1.3).mul(620),
      seed.mul(71).sin().mul(wide),
    );
    mat.scaleNode = age.mul(34).add(9);
    const a: Node = varying(age);
    const { shape, lit } = puff(a, varying(seed), this.uSun);
    const fire = smoothstep(0.32, 0, a);
    mat.colorNode = vec3(0.34, 0.31, 0.29)
      .mul(lit)
      .add(vec3(2.4, 0.95, 0.25).mul(fire.mul(fire)));
    mat.opacityNode = seen(shape.mul(float(1).sub(a).pow(1.2)).mul(0.8));
    this.mesh = sprites(mat, n, 3);
  }
  update(up: THREE.Vector3) {
    this.uSun.value = day(up);
    this.uTime.value = (performance.now() / 1000) % 1000;
  }
}
const day = (up: THREE.Vector3) =>
  THREE.MathUtils.smoothstep(up.dot(sunWorld), -0.1, 0.2);

/**
 * A column of smoke over a fire on the ground, bent by the wind: puffs that rise, grow and thin out, moved by the shader
 * alone (one draw). Local axes: y up, from the fire.
 */
export class Column {
  readonly mesh: THREE.Sprite;
  private readonly uTime = uniform(0);
  private readonly uFade = uniform(1);
  private readonly uSun = uniform(1);
  private readonly uSince = uniform(1e6);

  constructor() {
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    const i: Node = float(instanceIndex);
    const seed: Node = i.mul(0.618).fract();
    const age: Node = this.uTime.div(RISES).add(i.div(PUFFS)).fract();
    const wide: Node = age.mul(16).add(1);
    const lift: Node = age.pow(1.5).mul(HIGH).add(1.5);
    mat.positionNode = vec3(
      age.pow(2.2).mul(150).add(seed.mul(40).sin().mul(wide)),
      lift, // (close together over the fire, or its foot has gaps)
      seed.mul(71).sin().mul(wide),
    );
    const size: Node = age.pow(1.2).mul(76).add(6).mul(seed.mul(0.5).add(0.75));
    mat.scaleNode = size;
    const a: Node = varying(age);
    const sd: Node = varying(seed);
    const from: Node = varying(lift.div(size));
    const above: Node = from.add(uv().y).sub(0.5);
    const { shape, lit } = puff(a, sd, this.uSun);
    // Sooty by the fire, paler as it thins.
    mat.colorNode = mix(
      vec3(0.13, 0.12, 0.115),
      vec3(0.5, 0.49, 0.48),
      smoothstep(0, 0.8, a),
    ).mul(lit);
    mat.opacityNode = seen(
      shape
        .mul(smoothstep(0, 0.02, a))
        // Thin where it meets the ground, which would cut it off in a straight line.
        .mul(smoothstep(0, 0.35, above))
        .mul(float(1).sub(a).pow(1.3))
        .mul(this.uFade)
        .mul(0.6)
        // It climbs from the ground after the impact, quickly.
        .mul(smoothstep(0, 3, this.uSince.mul(3).sub(a.mul(RISES)))),
    );
    this.mesh = sprites(mat, PUFFS, 2);
  }
  /** fade: 1 fresh, 0 gone. since: s it has burned. up: away from the ground there, world. */
  update(fade: number, since: number, up: THREE.Vector3) {
    this.uSince.value = Math.min(since, 1e6);
    this.mesh.visible = fade > 0;
    this.uFade.value = fade;
    this.uSun.value = day(up);
    this.uTime.value = (performance.now() / 1000) % (RISES * 1000);
  }
}
