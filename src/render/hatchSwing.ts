/**
 * The hatches in the hulls: each swings outward on a hinge at one side, and stands open while somebody is at it.
 * Outward, as on crew capsules: there is no room inside for a door to come into.
 */
import * as THREE from "three/webgpu";

/** How far it swings (radians), how long that takes, and how near somebody has to be to have it open, m. */
const SWING = 1.9;
/** The first part of the way is the handle turning. */
const LATCH = 0.25;
/** How far a hand pulls, down and out, for the whole way, m. */
const PULL = 0.55;
const SECONDS = 1.2;
const NEAR = 2;

/**
 * A door that swings. In its own axes: flat in XY about the origin, +Z out of the hull. half: from its middle to
 * the hinge. The meshes are named so that nothing puts them together with the hull.
 */
export function hatchDoor(half: number, ...meshes: THREE.Mesh[]): THREE.Group {
  const pivot = new THREE.Group();
  pivot.name = "hatch";
  pivot.position.x = half;
  for (const m of meshes) {
    m.name ||= "hatchDoor";
    m.position.x -= half;
    pivot.add(m);
  }
  return new THREE.Group().add(pivot);
}

const found = new WeakMap<THREE.Object3D, THREE.Object3D[]>();
const at = new THREE.Vector3();
/** The hatches of one ship as drawn: each the pivot its door swings on. */
export function hatchesOn(ship: THREE.Object3D) {
  let list = found.get(ship);
  if (!list) {
    list = [];
    ship.traverse((o) => void (o.name === "hatch" && list!.push(o)));
    found.set(ship, list);
  }
  return list;
}
export const openness = (h: THREE.Object3D) =>
  (h.userData.open as number | undefined) ?? 0;
export function poseHatch(h: THREE.Object3D, open: number) {
  h.userData.open = open;
  const swing = Math.max(0, (open - LATCH) / (1 - LATCH));
  h.rotation.y = swing * swing * (3 - 2 * swing) * SWING;
  const latch = h.getObjectByName("hatchLatch");
  if (latch) latch.rotation.z = -Math.min(1, open / LATCH) * (Math.PI / 2);
  // What there is to see through it (a capsule's inside: podPeek.ts), drawn only while it can be seen.
  const peek = h.parent!.parent?.getObjectByName("hatchPeek");
  if (peek) peek.visible = swing > 0;
}
/** How far open the widest of a ship's hatches stands, 0..1. */
/** Closes it, or opens it, as by a hand: it stays so while somebody is by it. */
export function workHatch(h: THREE.Object3D) {
  h.userData.hand = openness(h) > 0.5 ? 0 : 1;
  h.userData.minded = performance.now();
}
/** The hatch somebody at p stands by on these ships, if any. */
export function hatchBy(ships: THREE.Object3D[], p: THREE.Vector3) {
  const w = new THREE.Vector3();
  return ships
    .flatMap((s) => hatchesOn(s))
    .find((h) => h.parent!.getWorldPosition(w).distanceTo(p) < NEAR);
}
export const hatchOpen = (ship: THREE.Object3D) =>
  Math.max(0, ...hatchesOn(ship).map(openness));
/**
 * One frame, for one ship as drawn. people: where those outside are, in the scene. A door that a hand has had hold
 * of (userData.hand) goes where that left it instead, for as long as somebody is there to mind it (userData.minded).
 */
export function swingHatches(
  ship: THREE.Object3D,
  people: readonly THREE.Vector3[],
  dt: number,
) {
  for (const h of hatchesOn(ship)) {
    h.parent!.getWorldPosition(at);
    const near = people.some((p) => p.distanceTo(at) < NEAR) ? 1 : 0;
    // (left as a hand left it for as long as somebody stays by it)
    if (near && h.userData.hand !== undefined)
      h.userData.minded = performance.now();
    if (performance.now() - (h.userData.minded as number) > 3000)
      delete h.userData.hand;
    const want = (h.userData.hand as number | undefined) ?? near;
    const open = openness(h);
    if (want === open) continue;
    const step = Math.min(dt / SECONDS, Math.abs(want - open));
    poseHatch(h, open + Math.sign(want - open) * step);
  }
}

/** Where its handle is, in the scene. */
export const handleAt = (h: THREE.Object3D) =>
  (h.getObjectByName("hatchLatch") ?? h).getWorldPosition(new THREE.Vector3());
/** Taken hold of at p: pulled down and out it unlatches and swings, and let go it goes the rest of the way. */
export function holdHatch(h: THREE.Object3D, p: THREE.Vector3) {
  const from = openness(h);
  // Out of the hull and down it, as the door stands (the scene's own up is no planet's).
  const turn = h.parent!.getWorldQuaternion(new THREE.Quaternion());
  const way = new THREE.Vector3(0, -1, 1).applyQuaternion(turn);
  const start = p.clone();
  h.userData.hand = from;
  h.userData.minded = performance.now();
  return {
    move: (q: THREE.Vector3) => {
      const by = q.clone().sub(start);
      const pulled = by.dot(way) / PULL;
      poseHatch(h, (h.userData.hand = Math.max(0, Math.min(1, from + pulled))));
    },
    drop: () => {
      const open = openness(h);
      // A squeeze that pulled nothing works it too: the other way from where it was.
      if (Math.abs(open - from) < 0.05) h.userData.hand = from < 0.5 ? 1 : 0;
      else h.userData.hand = open > 0.4 ? 1 : 0;
    },
  };
}
