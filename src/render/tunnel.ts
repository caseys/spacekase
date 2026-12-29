import * as THREE from "three/webgpu";
import {
  atan,
  cos,
  float,
  mix,
  mx_noise_float,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  vec3,
} from "three/tsl";

const RADIUS = 3.5;
const HALF = 30;

/**
 * The inside of the beaming tunnel: one tube along z, seen from within, its glowing veins twisting and rushing toward +z,
 * with a light at both ends. One draw, two noise reads a pixel. time: s. bright: 0 black, 1 as it is.
 */
export function buildTunnel() {
  const time = uniform(0);
  const bright = uniform(1);
  const p = positionLocal;
  const d = p.z;
  const twist = atan(p.y, p.x).add(d.mul(0.14)).add(time.mul(0.3));
  const at = vec3(
    cos(twist).mul(1.7),
    sin(twist).mul(1.7),
    d.mul(0.28).sub(time.mul(2.4)),
  );
  const n = mx_noise_float(at).add(mx_noise_float(at.mul(2.4)).mul(0.45));
  const vein = float(1).sub(n.abs()).clamp(0, 1);
  const hue = sin(d.mul(0.17).sub(time.mul(1.3)))
    .mul(0.5)
    .add(0.5);
  const lit = mix(vec3(0.05, 0.55, 1), vec3(0.75, 0.12, 0.9), hue);
  const ring = sin(d.mul(1.1).sub(time.mul(9)))
    .max(0)
    .pow(8);
  const wall = vec3(0.008, 0.004, 0.03)
    .add(lit.mul(n.mul(0.5).add(0.5).clamp(0, 1).mul(0.12)))
    .add(lit.mul(vein.pow(8).mul(1.7)))
    .add(lit.mul(ring.mul(0.18)));
  const far = smoothstep(0.2, 0.95, d.abs().div(HALF));
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  m.colorNode = mix(wall, vec3(1.1, 1.4, 1.8), far).mul(bright);
  const geometry = new THREE.CylinderGeometry(RADIUS, RADIUS, HALF * 2, 48);
  geometry.rotateX(Math.PI / 2);
  return { mesh: new THREE.Mesh(geometry, m), time, bright };
}
