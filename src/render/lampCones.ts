import * as THREE from "three/webgpu";
import {
  abs,
  dot,
  normalView,
  positionView,
  pow,
  smoothstep,
  uniform,
  uv,
} from "three/tsl";

/** A faint beam of light in haze, one per pool lamp: additive, depth-tested, with soft ends and edges. Drawn only while its lamp holds a real light. */
const MAX_LEN = 60; // m
const STRENGTH = 0.035;
const geo = new THREE.ConeGeometry(1, 1, 24, 1, true)
  .translate(0, -0.5, 0)
  .rotateX(Math.PI); // apex at the origin, widening along +Y
const along = uv().y.oneMinus(); // 0 at the lamp, 1 at the far end
const edge = pow(abs(dot(normalView, positionView.normalize())), 1.5);
const fall = smoothstep(0, 0.1, along).mul(along.oneMinus().pow(2)).mul(edge);
const up = new THREE.Vector3(0, 1, 0);
const dir = new THREE.Vector3();

export class LampCone {
  readonly mesh: THREE.Mesh;
  private readonly k = uniform(0);
  constructor(parent: THREE.Object3D, color: THREE.Color) {
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true, // (it only adds: back and front in any order)
      blending: THREE.AdditiveBlending,
    });
    m.colorNode = uniform(color);
    m.opacityNode = fall.mul(this.k);
    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    parent.add(this.mesh);
  }
  dispose() {
    this.mesh.removeFromParent();
    (this.mesh.material as THREE.Material).dispose();
  }
  /** Follow a pool light: where it stands, which way, its cone and colour; its fade is its intensity. */
  follow(l: THREE.SpotLight, on: boolean) {
    const k = on
      ? STRENGTH * Math.min(1, (l.intensity * (l.decay < 2 ? 40 : 1)) / 450)
      : 0;
    this.mesh.visible = k > 0;
    if (!k) return;
    this.k.value = k;
    const t = Math.tan(l.angle);
    const len = THREE.MathUtils.clamp(8 / t, 6, MAX_LEN);
    dir.copy(l.target.position).sub(l.position).normalize();
    this.mesh.position.copy(l.position);
    this.mesh.quaternion.setFromUnitVectors(up, dir);
    this.mesh.scale.set(t * len, len, t * len);
  }
}
