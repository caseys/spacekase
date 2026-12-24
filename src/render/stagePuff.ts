import * as THREE from "three/webgpu";
import {
  Fn,
  dot,
  exp,
  float,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  smoothstep,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import type { SimEvent } from "../sim/protocol";
import { partDef } from "../vessel/catalog";
import { fxMaterial, toFx } from "./fx";
import { NOISE_PERIOD, bakedNoise } from "./noiseTex";

type Node = any;

const N = 60;
/** The last puff has gone, s after the stage was let go. */
const LAST = 3.4;

/**
 * Smoke of the separation charges as the crew sees it: it shoots up round the cabin from below, past the
 * windows, slows, and falls behind as the ship goes on. It goes along with the cabin (the exhaust trail stands
 * still in the air, and would be gone in a blink). All worked out on the GPU from its age, in one draw.
 */
export class StagePuff {
  readonly mesh: THREE.Sprite;
  private age = Infinity;
  private readonly uAge = uniform(0);
  private readonly uR = uniform(1); // the cabin's radius, m
  private readonly uLight = uniform(1);

  constructor() {
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    const h = (k: number): Node => hash(instanceIndex.add(k * 7919));
    // Most at once, the rest straggling after.
    const t: Node = max(this.uAge.sub(h(1).mul(h(2)).mul(0.9)), 0);
    const life: Node = h(3).mul(1.1).add(1.2);
    const u: Node = t.div(life).min(1);
    mat.positionNode = Fn(() => {
      const a = h(4).mul(Math.PI * 2);
      const out = this.uR.add(h(5).mul(0.5).add(0.2)).add(t.mul(0.7));
      const up = h(6).mul(13).add(9); // m/s, braked at once
      const y = up
        .mul(float(1).sub(exp(t.mul(-2))))
        .div(2)
        .sub(t.mul(t).mul(1.6))
        .sub(0.8);
      return vec3(a.cos().mul(out), y, a.sin().mul(out));
    })();
    mat.scaleNode = h(7).mul(0.5).add(0.5).mul(u.sqrt().mul(2.4).add(0.5));
    const vA = varying(
      smoothstep(0, 0.08, t).mul(float(1).sub(u).pow(1.4)).mul(0.62),
      "vStagePuffA",
    ) as Node;
    const vHot = varying(exp(t.mul(-9)), "vStagePuffHot") as Node;
    const vSeed = varying(h(8), "vStagePuffSeed") as Node;
    const p = uv().sub(0.5).mul(2);
    const off = vec2(
      vSeed.mul(NOISE_PERIOD),
      vSeed.mul(7.3).fract().mul(NOISE_PERIOD),
    );
    const lump = bakedNoise(uv().mul(2.2).add(off))
      .mul(0.7)
      .add(bakedNoise(uv().mul(5.7).add(off.yx)).mul(0.3));
    const shade = dot(p, vec2(0.2, 0.5)).add(lump.mul(0.5)).add(0.55);
    mat.colorNode = mix(vec3(0.5, 0.5, 0.53), vec3(0.95, 0.94, 0.92), shade)
      .mul(this.uLight)
      .add(vec3(1, 0.5, 0.2).mul(vHot));
    mat.opacityNode = smoothstep(
      float(1),
      float(0.2),
      length(p).add(lump.mul(0.45)),
    )
      .mul(smoothstep(float(1), float(0.7), length(p)))
      .mul(vA);
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  felt(e: SimEvent) {
    if (e.type === "stage" && e.detaches) this.age = 0;
  }

  /** dt: sim seconds. cabin: where one sits, its matrices current (null: seen from elsewhere). def: its part. light: the sun's, 1 by day. */
  update(
    dt: number,
    cabin: THREE.Object3D | null,
    def: string | null,
    light: number,
  ) {
    this.age += dt;
    this.mesh.visible = !!cabin && !!def && this.age < LAST;
    if (!cabin || !def || !this.mesh.visible) return;
    this.uAge.value = this.age;
    this.uR.value = partDef(def).rBot;
    this.uLight.value = 0.08 + 0.92 * Math.min(1, light);
    cabin.matrixWorld.decompose(
      this.mesh.position,
      this.mesh.quaternion,
      this.mesh.scale,
    );
  }
}
