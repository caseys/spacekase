import * as THREE from "three/webgpu";
import { exp, length, smoothstep, uniform, uv } from "three/tsl";
import { glowFade } from "./lampPool";

/** The soft halo round a lit lamp's bulb: a faint additive billboard in the lamp's colour, lighting the air where no real light shines. */
const HALO_PX = 44; // screen px across: a little bigger than the bulb's glare
const STRENGTH = 0.35;
const r = length(uv().sub(0.5)).mul(2);
const falloff = exp(r.mul(r).mul(-5)).mul(smoothstep(1, 0.7, r));

export class LampHalo {
  readonly sprite: THREE.Sprite;
  private readonly k = uniform(0);
  readonly tint: THREE.Color;
  constructor(parent: THREE.Object3D, at: THREE.Vector3, color: string) {
    const m = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.tint = new THREE.Color(color);
    m.colorNode = uniform(this.tint);
    m.opacityNode = falloff.mul(this.k);
    this.sprite = new THREE.Sprite(m);
    this.sprite.position.copy(at);
    this.sprite.renderOrder = 4;
    this.sprite.visible = false;
    parent.add(this.sprite);
  }
  /** on: the lamp is lit. dist from the camera; pxWorld: world size of a pixel at distance 1; night 0..1. */
  set(on: boolean, dist: number, pxWorld: number, night: number) {
    const k = on ? glowFade(dist) * STRENGTH * (0.3 + 0.7 * night) : 0;
    this.sprite.visible = k > 0;
    if (!k) return;
    this.k.value = k;
    this.sprite.scale.setScalar(HALO_PX * pxWorld * dist);
  }
}
