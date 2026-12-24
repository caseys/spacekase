import * as THREE from "three/webgpu";
import {
  cameraPosition,
  float,
  fract,
  instancedBufferAttribute,
  length,
  max,
  mix,
  modelWorldMatrix,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import type { Vec3 } from "../sim/vec";
import { Q } from "../quality";
import { fxMaterial, toFx } from "./fx";

type Node = any;

/** Crystals by level (Q().blast), and s until the last have thinned out. */
const COUNT = [150, 500, 1400];
export const ICE_LAST = 11;

/**
 * What of the propellant didn't burn, frozen in the vacuum: crystals that fly straight out and flash as they turn in the
 * sun. Where each is and how it shines follows from the time alone, in the shader: nothing is worked out here per crystal.
 */
export class IceBurst {
  readonly mesh: THREE.Sprite;
  private readonly t = uniform(ICE_LAST);
  private readonly from = uniform(new THREE.Vector3());
  private readonly fall = uniform(new THREE.Vector3());
  private readonly size = uniform(1);
  private readonly sun = uniform(1);

  constructor() {
    const n = COUNT[Q().blast];
    const v = new Float32Array(n * 3);
    const seed = new Float32Array(n * 2);
    const d = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      d.randomDirection().multiplyScalar(0.25 + 1.6 * Math.random() ** 1.8);
      v.set([d.x, d.y, d.z], i * 3);
      seed.set([Math.random(), Math.random()], i * 2);
    }
    const s: Node = instancedBufferAttribute(
      new THREE.InstancedBufferAttribute(seed, 2),
    );
    const at: Node = (
      instancedBufferAttribute(new THREE.InstancedBufferAttribute(v, 3)) as Node
    )
      .mul(this.t.mul(this.size))
      .add(this.from)
      .add(this.fall.mul(this.t).mul(this.t).mul(0.5));
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "add");
    const far: Node = length(
      cameraPosition.sub(modelWorldMatrix.mul(vec4(at, 1)).xyz),
    );
    const turn: Node = sin(
      this.t.mul(s.y.mul(5).add(1.6)).add(s.x.mul(40)),
    ).abs();
    mat.positionNode = at;
    // A glint is a point of light: from far off it is still some pixels wide.
    mat.scaleNode = max(0.2, far.mul(0.011))
      .mul(turn.pow(14).mul(1.5).add(0.4))
      .mul(s.y.mul(0.9).add(0.55))
      .mul(smoothstep(0.12, 0.7, this.t))
      .mul(this.t.lessThan(ICE_LAST).select(1, 0));
    const left: Node = smoothstep(
      s.x.mul(5).add(6),
      s.x.mul(5).add(2.5),
      this.t,
    );
    const glint: Node = turn.pow(14).mul(3.4).add(0.35);
    // Mostly white; as in frost, some show a colour.
    const hue: Node = fract(s.x.mul(7.3)).mul(6.283);
    const colour: Node = vec3(sin(hue), sin(hue.add(2.1)), sin(hue.add(4.2)))
      .mul(0.5)
      .add(0.5);
    mat.colorNode = mix(vec3(0.6, 0.85, 1), colour, s.y.mul(0.8)).mul(
      glint.mul(this.sun),
    );
    // A point with four fine rays, as a lens sees a glint.
    const p: Node = uv().sub(0.5).mul(2).abs();
    const ray = (x: Node, y: Node): Node =>
      float(1)
        .sub(x)
        .max(0)
        .pow(3)
        .mul(smoothstep(0.09, 0, y));
    mat.opacityNode = float(1)
      .sub(length(p).mul(2.2))
      .max(0)
      .add(ray(p.x, p.y))
      .add(ray(p.y, p.x))
      .min(1)
      .mul(left);
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = n;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    toFx(this.mesh);
  }

  /** at: in the wreck's frame. speed: m/s of most of it. fall: m/s² it falls with (nothing in orbit: all falls alike). */
  start(at: Vec3, speed: number, fall: Vec3) {
    this.from.value.set(...at);
    this.fall.value.set(...fall);
    this.size.value = speed;
    this.t.value = 0;
  }
  step(dt: number, sun: number) {
    if (this.t.value >= ICE_LAST) return;
    this.t.value = Math.min(ICE_LAST, this.t.value + dt);
    this.sun.value = 0.06 + sun;
  }
  clear() {
    this.t.value = ICE_LAST;
  }
}
