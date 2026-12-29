import * as THREE from "three/webgpu";
import {
  mergeGeometries,
  toCreasedNormals,
} from "three/addons/utils/BufferGeometryUtils.js";
import type { PartDef } from "../vessel/catalog";

/** How round it is, m: between a slim fuselage and a wide stage. */
const BEND = 0.9;

/** A bent plate: w wide, from y0 to y1, its outer face at x in the middle, t thick. */
function plate(w: number, y0: number, y1: number, x: number, t: number) {
  const a = Math.asin(w / 2 / BEND);
  const s = new THREE.Shape();
  s.absarc(x - BEND, 0, BEND, -a, a, false);
  s.absarc(x - BEND, 0, BEND - t, a, -a, true);
  s.closePath();
  return toCreasedNormals(
    new THREE.ExtrudeGeometry(s, {
      depth: y1 - y0,
      bevelEnabled: false,
      curveSegments: 10,
    })
      .rotateX(-Math.PI / 2)
      .translate(0, y0, 0),
    0.6,
  );
}

/** An airbrake: a panel in a frame on the hull, hinged at its upper edge, with two curved rods that push it out. */
export function buildAirbrake(
  g: THREE.Group,
  d: PartDef,
  m: Record<"white" | "accent" | "dark" | "steel", THREE.Material>,
) {
  const hull = -d.srfR;
  const h = d.h;
  const w = h * 0.54;
  const put = (
    to: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    to.add(o);
  };
  // The frame reaches into the hull, so that its edges meet a narrow one too.
  put(g, plate(w, 0, h, hull + 0.03, 0.12), m.dark);

  const top = h - 0.07;
  const hinge = new THREE.Group();
  hinge.position.set(hull + 0.045, top, 0);
  hinge.rotation.y = Math.PI / 2; // what turns does so about its own X: here across the hull, so that the panel's lower end swings out
  const turn = new THREE.Group();
  turn.name = "finPivot";
  hinge.add(turn);
  g.add(hinge);
  const swings = (geo: THREE.BufferGeometry, mat: THREE.Material) =>
    put(turn, geo.rotateY(-Math.PI / 2), mat);

  const long = top - 0.05;
  const wide = w - 0.08;
  swings(plate(wide, -long * 0.86, 0, 0.025, 0.022), m.white);
  swings(plate(wide, -long, -long * 0.86, 0.025, 0.022), m.accent);
  swings(plate(wide - 0.03, -long + 0.03, -0.03, 0.004, 0.012), m.accent); // its inside, seen when it is out
  const ribs = [-0.3, -0.5, -0.7, -0.88].map((k) =>
    plate(wide - 0.08, long * k - 0.012, long * k + 0.012, -0.006, 0.014),
  );
  swings(mergeGeometries(ribs), m.dark);
  const barrels = [-1, 0, 1].map((k) =>
    new THREE.CylinderGeometry(0.022, 0.022, wide * 0.2, 14)
      .rotateX(Math.PI / 2)
      .translate(0, 0, k * wide * 0.36),
  );
  swings(mergeGeometries(barrels), m.steel);
  // Each rod is an arc about the hinge, so that it slides through one hole in the frame as the panel swings.
  const arc = (((d.airbrake!.turn ?? 70) + 4) * Math.PI) / 180;
  const rods = [-1, 1].map((k) =>
    new THREE.TorusGeometry(h * 0.34, 0.015, 10, 24, arc)
      .rotateZ(Math.PI * 1.5 - arc)
      .translate(0, 0, k * wide * 0.2),
  );
  swings(mergeGeometries(rods), m.steel);
}
