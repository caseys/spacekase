import * as THREE from "three/webgpu";
import { positionLocal } from "three/tsl";
import { PAD_HALF, PAD_RAISE, TRENCH_HALF } from "../terrain/sites";
import { mergeAll } from "./merge";
import { rainedOn } from "./puddles";
import { VR } from "./vrLog";

/**
 * Launch pad, in the planet-fixed frame around the site (+X up; the deck top is x = 0, the ground
 * around it PAD_RAISE lower). A raised concrete deck split by a flame trench running along Y, a
 * wedge flame deflector under the vehicle, a ramp up
 * from the ground on −Y, hazard-striped edges and corner bollards.
 */
export function createLaunchPad(): THREE.Group {
  const g = new THREE.Group();
  const concrete = new THREE.MeshStandardNodeMaterial({
    color: 0x9a978f,
    roughness: 0.92,
  });
  const concreteDark = new THREE.MeshStandardNodeMaterial({
    color: 0x7c7972,
    roughness: 0.95,
  });
  for (const m of [concrete, concreteDark])
    rainedOn(m, undefined, positionLocal.yz);
  const scorched = new THREE.MeshStandardMaterial({
    color: 0x3d3a36,
    roughness: 0.98,
    side: THREE.DoubleSide,
  });
  const stripe = new THREE.MeshStandardMaterial({
    color: 0xe0b021,
    roughness: 0.7,
  });
  const H = PAD_RAISE;
  const W = PAD_HALF;
  const T = TRENCH_HALF;
  /** Box spanning x0..x1 (up), y0..y1, z0..z1. */
  const box = (
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    m: THREE.Material,
  ) => {
    const b = new THREE.Mesh(
      new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0),
      m,
    );
    b.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    g.add(b);
    return b;
  };

  // Stepped base, then the two deck halves either side of the trench.
  box(-H - 0.6, -H + 1.6, -W - 4, W + 4, -W - 4, -T, concreteDark);
  box(-H - 0.6, -H + 1.6, -W - 4, W + 4, T, W + 4, concreteDark);
  box(-H + 1.6, 0, -W, W, -W, -T, concrete);
  box(-H + 1.6, 0, -W, W, T, W, concrete);
  // Trench floor (scorched), running out past the deck on both ends where the exhaust escapes.
  box(-H - 0.6, -H + 0.05, -W - 30, W + 30, -T, T, scorched);
  // Flame deflector: a wedge under the vehicle turning the plume both ways down the trench.
  {
    const shape = new THREE.Shape();
    shape.moveTo(-9, 0);
    shape.lineTo(0, H - 2.4);
    shape.lineTo(9, 0);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 2 * T,
      bevelEnabled: false,
    });
    // Shape (sx, sy, z) → pad (x = sy up, y = sx along the trench, z across it).
    geo.applyMatrix4(
      new THREE.Matrix4().set(0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
    );
    geo.translate(-H + 0.05, 0, -T);
    geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo, scorched));
  }
  // (The launch table over the trench is sized to the ship: padGear.ts.)
  // (So are the ramps and stairs up to the deck: buildings.ts.)
  // Hazard stripes along the outer deck edges and the trench lips.
  for (const z of [-W, W - 0.6, -T - 0.6, T])
    box(0, 0.03, -W, W, z, z + 0.6, stripe);
  // Bollards at the deck corners.
  for (const y of [-W + 1.5, W - 1.5]) {
    for (const z of [-W + 1.5, W - 1.5]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.22, 1.2, 10),
        stripe,
      );
      post.rotation.z = -Math.PI / 2; // along +X
      post.position.set(0.6, y, z);
      g.add(post);
    }
  }
  g.traverse((o) => {
    o.receiveShadow = true;
    o.castShadow = o instanceof THREE.Mesh;
  });
  if (VR) mergeAll(g); // (nothing in it moves: one draw for each material)
  return g;
}
