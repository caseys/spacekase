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

// ---- The roof of a cockpit ----------------------------------------------------------------------------------
/** How far it swings (radians), and how near somebody outside has to be, m: they stand on the ground beside it. */
const ROOF_SWING = 1.75;
const ROOF_NEAR = 3.5;
/** Blown off, m/s out of the hull and m/s² back along it, how fast it turns over (radians/s), and s till it is out of sight. */
const BLOW = 12;
const DRAG = 14;
const OVER = 5;
const GONE = 3;
interface Roof {
  /** m from the axis to its foot on either side, and out to it (−Z). */
  hinge: readonly [number, number];
  open: number;
  /** The side it is hinged on now: away from whoever it opens for. */
  side: 1 | -1;
  /** s since it was blown off. */
  blown?: number;
}
/** It opens to either side, or flies off. In the part's own axes, along Y with −Z up. Named, so that nothing puts it together with the hull. */
export function cockpitRoof(
  hinge: Roof["hinge"],
  ...meshes: THREE.Mesh[]
): THREE.Group {
  const g = new THREE.Group();
  g.name = "roof";
  for (const m of meshes) m.name = "roofPiece";
  const roof: Roof = { hinge, open: 0, side: 1 };
  g.userData.roof = roof;
  return g.add(...meshes);
}
const roofs = new WeakMap<THREE.Object3D, THREE.Object3D[]>();
function roofsOn(ship: THREE.Object3D) {
  let list = roofs.get(ship);
  if (!list) {
    list = [];
    ship.traverse((o) => void (o.userData.roof && list!.push(o)));
    roofs.set(ship, list);
  }
  return list;
}
function poseRoof(o: THREE.Object3D) {
  const { hinge, open, side, blown } = o.userData.roof as Roof;
  const [wide, out] = hinge;
  o.visible = blown === undefined || blown < GONE;
  // What it turns about: its hinge, or its own middle.
  const about =
    blown === undefined
      ? new THREE.Vector3(side * wide, 0, -out)
      : new THREE.Vector3(0, 0.9, -out);
  o.rotation.set(
    (blown ?? 0) * OVER,
    -side * open * open * (3 - 2 * open) * ROOF_SWING,
    0,
  );
  o.position.copy(about).sub(about.clone().applyEuler(o.rotation));
  if (blown !== undefined) {
    o.position.z -= BLOW * blown;
    o.position.y -= (DRAG * blown * blown) / 2;
  }
}
/** The middle of the edge a cockpit's roof lies on (the part's axes); null: it has none. */
export function roofEdge(
  part: THREE.Object3D,
): [number, number, number] | null {
  const o = roofsOn(part)[0];
  return o ? [0, 0.8, -(o.userData.roof as Roof).hinge[1]] : null;
}
/** Which side of it (along the part's X) somebody is about to come down, or up: it opens to the other. */
export function faceRoof(part: THREE.Object3D, x: number) {
  for (const o of roofsOn(part)) {
    const roof = o.userData.roof as Roof;
    if (roof.open < 0.2) roof.side = x > 0 ? -1 : 1;
  }
}
/** Off it goes, for whoever bails out from under it. */
export function blowRoof(part: THREE.Object3D) {
  for (const o of roofsOn(part)) (o.userData.roof as Roof).blown ??= 0;
}
/** All in place again: the ship is as it was before. */
export function mendRoofs(ship: THREE.Object3D) {
  for (const o of roofsOn(ship)) {
    const roof = o.userData.roof as Roof;
    delete roof.blown;
    roof.open = 0;
    poseRoof(o);
  }
}
/** One frame, for one ship as drawn. people: where those are who are outside, not in its seats (in the scene). */
export function swingRoofs(
  ship: THREE.Object3D,
  people: readonly THREE.Vector3[],
  dt: number,
) {
  for (const o of roofsOn(ship)) {
    const roof = o.userData.roof as Roof;
    if (roof.blown !== undefined) {
      if (roof.blown < GONE) {
        roof.blown += dt;
        poseRoof(o);
      }
      continue;
    }
    const mid = new THREE.Vector3(0, 0.9, -roof.hinge[1]);
    const by = people
      .map((p) => o.parent!.worldToLocal(p.clone()).sub(mid))
      .find((p) => p.length() < ROOF_NEAR);
    const want = by ? 1 : 0;
    if (want === roof.open) continue;
    // (whoever sits in it still is on neither side: faceRoof)
    if (by && !roof.open && Math.abs(by.x) > 0.3) roof.side = by.x > 0 ? -1 : 1;
    roof.open = THREE.MathUtils.clamp(
      roof.open + ((want ? 1 : -1) * dt) / SECONDS,
      0,
      1,
    );
    poseRoof(o);
  }
}
