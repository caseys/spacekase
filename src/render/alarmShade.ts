/**
 * The same red and yellow as the airlock's alarm, for a capsule's cabin, which is lit by real lights: laid over all
 * that is near the eyes, as colored glass would be, sweeping round.
 */
import * as THREE from "three/webgpu";
import { atan, max, mix, positionLocal, time, vec3, vec4 } from "three/tsl";
import { comesLater } from "./ahead";

/** depth: how much of the color it lays on, 1 all (the lower, the easier the instruments read through it). */
export function alarmShade(depth = 1) {
  const m = comesLater(
    new THREE.MeshBasicNodeMaterial({
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.MultiplyBlending,
      premultipliedAlpha: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const p = positionLocal;
  const beam = max(atan(p.x, p.z).sub(time.mul(5.5)).cos(), 0).pow(3);
  const color = mix(vec3(1, 0.22, 0.18), vec3(1, 0.85, 0.3), beam);
  m.colorNode = vec4(mix(vec3(1), color, depth), 1);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.4, 24, 12), m);
  mesh.renderOrder = 850;
  mesh.frustumCulled = false;
  return mesh;
}
