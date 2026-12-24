/**
 * The view of somebody unwell: their color swells over all of it and fades, slowly, stronger the worse they are. A
 * shell round the eyes, as colored glass, the way alarmShade.ts lays its light: nothing moves and nothing is drawn twice.
 */
import * as THREE from "three/webgpu";
import {
  cameraPosition,
  distance,
  mix,
  modelPosition,
  step,
  time,
  uniform,
  vec3,
  vec4,
} from "three/tsl";

export function sickShade() {
  const color = new THREE.Color();
  const depth = uniform(0);
  const m = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.MultiplyBlending,
    premultipliedAlpha: true,
    depthTest: false,
    depthWrite: false,
  });
  const swell = time.mul(1.4).sin().mul(0.3).add(0.7);
  // Only for the eyes it is round: a camera on the hull that looks back sees no ball of color.
  const mine = step(distance(cameraPosition, modelPosition), 0.35);
  m.colorNode = vec4(
    mix(vec3(1), uniform(color), depth.mul(swell).mul(mine)),
    1,
  );
  const geometry = new THREE.SphereGeometry(0.4, 24, 12);
  const shell = () => {
    const mesh = new THREE.Mesh(geometry, m);
    mesh.renderOrder = 860;
    mesh.frustumCulled = false;
    return mesh;
  };
  return {
    shell,
    /** stage 1..3. */
    set(hex: number, stage: number) {
      color.setHex(hex);
      depth.value = 0.12 * stage;
    },
  };
}
