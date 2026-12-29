import * as THREE from "three/webgpu";
import { beckons } from "../ui/voiceHints";

const STEERS = ["yawLeft", "yawRight", "pitchUp", "pitchDown"];
const LIT = 0x8a5a14;
/** Where the middle of what a closed right hand holds is, from its wrist (hand axes: +Z out past the thumb). */
const HELD = new THREE.Vector3(0.031, -0.061, 0.004);
export const heldAt = (hand: THREE.Object3D) => hand.localToWorld(HELD.clone());

/** The control stick: the middle of its grip is where the hand holds it, up is +Y, its far side −Z. */
export function controlStick(): THREE.Group {
  const mat = (color: number, roughness: number) =>
    new THREE.MeshStandardMaterial({ color, roughness });
  const rubber = mat(0x26272b, 0.8);
  const metal = mat(0x8f969e, 0.45);
  const red = mat(0xc4482e, 0.5);
  const g = new THREE.Group();
  const put = (
    geo: THREE.BufferGeometry,
    m: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    g.add(o);
    return o;
  };
  const grip = put(new THREE.CapsuleGeometry(0.0165, 0.1, 4, 14), rubber);
  // Mission Control is talking about it: it blinks.
  grip.onBeforeRender = () =>
    void rubber.emissive.set(STEERS.some(beckons) ? LIT : 0);
  // The head over the fist, leaning away, with its button and a trigger under it.
  const head = put(
    new THREE.CapsuleGeometry(0.021, 0.026, 4, 14),
    rubber,
    0,
    0.079,
    -0.006,
  );
  head.rotation.x = -0.5;
  put(
    new THREE.CylinderGeometry(0.0085, 0.0095, 0.008, 14),
    red,
    0,
    0.108,
    0.004,
  );
  put(new THREE.CylinderGeometry(0.024, 0.027, 0.01, 18), metal, 0, -0.062);
  put(new THREE.CylinderGeometry(0.009, 0.009, 0.12, 10), metal, 0, -0.12);
  put(new THREE.ConeGeometry(0.042, 0.06, 18), rubber, 0, -0.17);
  put(new THREE.CylinderGeometry(0.052, 0.058, 0.02, 20), metal, 0, -0.208);
  return g;
}
