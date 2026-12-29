/**
 * The view of somebody unwell: their color swells over all of it and fades, slowly, stronger the worse they are; and under hard g
 * their sight goes. A
 * shell round the eyes, as colored glass, the way alarmShade.ts lays its light: nothing moves and nothing is drawn twice.
 */
import * as THREE from "three/webgpu";
import {
  cameraPosition,
  distance,
  mix,
  modelPosition,
  screenUV,
  smoothstep,
  step,
  time,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { PART } from "./groundNoise";

export function sickShade() {
  const color = new THREE.Color();
  const depth = uniform(0);
  const grey = uniform(0);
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
  // Hard g: it closes in from the edges, until little but the middle is left.
  const off = screenUV.sub(0.5).div(PART).length().mul(1.5);
  const gone = smoothstep(0, 0.6, off.sub(grey.oneMinus()))
    .mul(0.92)
    .mul(grey.mul(4).min(1));
  m.colorNode = vec4(
    mix(vec3(1), uniform(color), depth.mul(swell).mul(mine)).mul(
      gone.mul(mine).oneMinus(),
    ),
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
    /** stage: 0 (well) to 3. sight: how far it has gone under hard g, 0..1. */
    set(hex: number, stage: number, sight: number) {
      color.setHex(hex);
      depth.value = 0.12 * stage;
      grey.value = sight;
    },
  };
}
