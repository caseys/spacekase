/**
 * Behind a capsule's hatch: what shows through it from outside (the hull's own walls from within, the deck, the
 * couches and the panel, lit by its lamps wherever the sun is), and the hatch as the crew see it.
 */
import * as THREE from "three/webgpu";
import { Bag, C as color } from "./bag";
import { BODY } from "./crewModel";
import { cabinFittings } from "./cabinFittings";
import type { Capsule } from "./capsuleSpec";
import { hatchDoor, poseHatch } from "./hatchSwing";
import { afloatMaterial } from "./interiors";

/** What there is to see in there, and the walls: made once for each kind of capsule. */
const made = new Map<Capsule, [THREE.BufferGeometry, THREE.BufferGeometry]>();
function shapesOf(C: Capsule) {
  const had = made.get(C);
  if (had) return had;
  const bag = new Bag();
  const deck = 0.1 * C.L;
  bag.add(
    color.trim,
    new THREE.CircleGeometry(C.hullR(deck), 48)
      .rotateX(-Math.PI / 2)
      .translate(0, deck, 0),
  );
  // The panel over the pilot's chest, and its screens.
  const panel = new THREE.Object3D();
  panel.position.set(
    0,
    C.eye[1] + 0.36,
    C.eye[2] + (C.seats.length > 1 ? 0.38 : 0.41),
  );
  panel.rotation.x = -0.85;
  panel.updateMatrix();
  bag.add(
    color.dark,
    new THREE.BoxGeometry(0.46, 0.34, 0.033).applyMatrix4(panel.matrix),
  );
  for (const [x, c] of [
    [-0.11, 0x6fe0a8],
    [0.11, 0x6fc4ff],
  ])
    bag.add(
      c,
      new THREE.PlaneGeometry(0.17, 0.13)
        .rotateY(Math.PI)
        .translate(x, 0.05, -0.018)
        .applyMatrix4(panel.matrix),
    );
  // The same couches and fittings as from the seat, in their own colors.
  const paint = new THREE.MeshStandardMaterial();
  const couches = C.seats.map((x, i) => ({
    x,
    y: C.eye[1] - 0.17,
    z: C.eye[2] + BODY.eye,
    pedestal: i === 0 || C.seats.length > 1,
  }));
  const { rest, mount } = cabinFittings(C, couches, panel, paint, paint);
  for (const m of [...rest, ...mount]) {
    const own = m.material as THREE.MeshStandardMaterial;
    bag.add(own.color.getHex(), m.geometry);
    own.dispose();
  }
  paint.dispose();
  // The walls: the hull's own shape, seen from within, windows and hatch open in it.
  const walls = new Bag();
  walls.add(color.wall, C.hullGeometry());
  const all: [THREE.BufferGeometry, THREE.BufferGeometry] = [
    walls.shape(),
    bag.shape(),
  ];
  made.set(C, all);
  return all;
}
export function podPeek(C: Capsule): THREE.Group {
  const [walls, inside] = shapesOf(C);
  const lining = afloatMaterial();
  lining.side = THREE.BackSide;
  const solid = afloatMaterial();
  solid.side = THREE.DoubleSide;
  const peek = new THREE.Group();
  peek.name = "hatchPeek";
  peek.visible = false; // (until the door swings: hatchSwing.ts)
  peek.add(new THREE.Mesh(walls, lining), new THREE.Mesh(inside, solid));
  return peek;
}

/** The hatch in the cabin's wall: a frame, and a door with a handle that swings out with the one on the hull. */
export function innerHatch(
  C: Capsule,
  trim: THREE.Material,
  metal: THREE.Material,
  skin: THREE.Material,
): THREE.Object3D {
  const { y, hw, hh } = C.hatch;
  const rounded = (w: number, h: number, r: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w + r, -h);
    s.lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r);
    s.lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h);
    s.lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r);
    s.lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h);
    return s;
  };
  const flat = (s: THREE.Shape, depth: number) =>
    new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  const ring = rounded(hw * 0.96, hh * 0.96, 0.11);
  ring.holes.push(rounded(hw * 0.84, hh * 0.86, 0.09));
  const frame = new THREE.Mesh(flat(ring, 0.03), trim);
  const door = new THREE.Mesh(
    flat(rounded(hw * 0.88, hh * 0.9, 0.1), 0.02),
    skin,
  );
  // Its handle is on the inner face, which is its −Z.
  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.028, 0.03),
    metal,
  );
  handle.name = "hatchLatch";
  handle.position.set(-0.1, 0, -0.025);
  const swung = hatchDoor(hw * 0.88, door, handle);
  swung.position.z = 0.012;
  // Flat against the cone at the hatch's height, leaning with it, +Z out of the hull.
  const at = new THREE.Group();
  const lean = Math.atan((C.hullR(y - hh) - C.hullR(y + hh)) / (2 * hh));
  at.position.set(0, y, -C.hullR(y) + 0.045);
  at.rotation.set(0, Math.PI, 0, "YXZ");
  at.rotateX(-lean);
  at.add(frame, swung);
  const all = new THREE.Group();
  all.add(at, plug(C, trim));
  return all;
}
/**
 * Behind the shut hatch, just outside the hull and larger than its hole: the frame is flat and the hull is round, and one
 * would look out between them at the corners.
 */
function plug(C: Capsule, trim: THREE.Material) {
  const { y, hw, hh } = C.hatch;
  const N = 8;
  const pos: number[] = [];
  const at: number[] = [];
  for (let j = 0; j <= N; j++) {
    const h = y + hh * 1.3 * ((2 * j) / N - 1);
    const r = C.hullR(h) + 0.04;
    for (let i = 0; i <= N; i++) {
      const a = Math.asin((hw * 1.4) / r) * ((2 * i) / N - 1);
      pos.push(r * Math.sin(a), h, -r * Math.cos(a));
      if (i === N || j === N) continue;
      const k = j * (N + 1) + i;
      at.push(k, k + 1, k + N + 2, k, k + N + 2, k + N + 1); // (seen from within)
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(at);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, trim);
  m.name = "hatchPlug";
  return m;
}

/** The inner door, as far open as the one on the hull. */
export function swingInner(door: THREE.Object3D | undefined, open: number) {
  const pivot = door?.getObjectByName("hatch");
  if (pivot && pivot.userData.open !== open) poseHatch(pivot, open);
  const shut = door?.getObjectByName("hatchPlug");
  if (shut) shut.visible = !open;
}
