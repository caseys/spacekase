import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PartDef } from "../vessel/catalog";

type Mats = Record<
  "dark" | "metal" | "gold" | "accent" | "copper",
  THREE.Material
>;

/** The radiation counter: a gold tube with a round window on top, in two clamps over the box that counts. The hull is at x = -srfR. */
export function addCounterShape(
  add: (o: THREE.Object3D) => void,
  d: PartDef,
  m: Mats,
) {
  const put = (mat: THREE.Material, ...g: THREE.BufferGeometry[]) =>
    add(new THREE.Mesh(g.length > 1 ? mergeGeometries(g) : g[0], mat));
  const box = (x: number, y: number, z: number, at: [number, number, number]) =>
    new THREE.BoxGeometry(x, y, z).translate(...at);
  const tube = (r: number, y0: number, y1: number, x = cx, z = 0) =>
    new THREE.CylinderGeometry(r, r, y1 - y0, 32).translate(
      x,
      (y0 + y1) / 2,
      z,
    );
  const hull = -d.srfR;
  const h = d.h;
  const r = d.rTop * 0.5;
  const cx = hull + 0.085;
  put(
    m.dark,
    box(0.016, h, 0.12, [hull + 0.008, h / 2, 0]),
    ...[0.46, 0.8].flatMap((f) => [
      tube(r * 1.14, h * f, h * f + 0.018),
      box(cx - hull, 0.018, 0.03, [(hull + cx) / 2, h * f + 0.009, 0]),
    ]),
  );
  put(
    m.metal,
    box(0.125, h * 0.3, 0.14, [hull + 0.07, h * 0.17, 0]),
    tube(r * 1.06, h * 0.32, h * 0.38),
    tube(r * 1.06, h * 0.88, h * 0.92),
  );
  put(m.accent, box(0.004, h * 0.07, 0.142, [hull + 0.134, h * 0.25, 0]));
  put(m.gold, tube(r, h * 0.36, h * 0.9));
  put(
    m.dark,
    new THREE.SphereGeometry(r * 0.98, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2)
      .scale(1, 0.75, 1)
      .translate(cx, h * 0.92, 0),
  );
  // the wire from the tube's top back to the box
  const wire = new THREE.CatmullRomCurve3(
    [
      [cx, h * 0.89, r],
      [cx - 0.01, h * 0.84, r + 0.018],
      [cx - 0.015, h * 0.5, r + 0.02],
      [cx - 0.01, h * 0.3, r + 0.008],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  );
  put(m.copper, new THREE.TubeGeometry(wire, 24, 0.005, 8));
}

/** The sample bottle: a small flask on a bracket, with a valve on top. The scoop: a short arm that ends in a cup. Both stand on the hull at x = -srfR. */
export function addSampleShape(
  add: (o: THREE.Object3D) => void,
  d: PartDef,
  m: Mats,
) {
  const put = (mat: THREE.Material, ...g: THREE.BufferGeometry[]) =>
    add(new THREE.Mesh(g.length > 1 ? mergeGeometries(g) : g[0], mat));
  const box = (x: number, y: number, z: number, at: [number, number, number]) =>
    new THREE.BoxGeometry(x, y, z).translate(...at);
  const tube = (r: number, y0: number, y1: number, x: number, z = 0) =>
    new THREE.CylinderGeometry(r, r, y1 - y0, 24).translate(
      x,
      (y0 + y1) / 2,
      z,
    );
  const hull = -d.srfR;
  const h = d.h;
  const r = d.rTop;
  put(m.dark, box(0.014, h * 0.5, 0.1, [hull + 0.007, h * 0.45, 0]));
  if (d.modules?.sample?.take === "ground") {
    // an arm out and down, ending in a cup that opens upward
    const arm = new THREE.CatmullRomCurve3(
      [
        [hull + 0.01, h * 0.3, 0],
        [hull + 0.09, h * 0.62, 0],
        [hull + 0.17, h * 0.55, 0],
        [hull + 0.2, h * 0.3, 0],
      ].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    );
    put(
      m.metal,
      new THREE.TubeGeometry(arm, 20, 0.014, 8),
      box(0.07, 0.03, 0.07, [hull + 0.035, h * 0.3, 0]),
    );
    put(
      m.gold,
      new THREE.SphereGeometry(
        r * 0.9,
        20,
        10,
        0,
        Math.PI * 2,
        Math.PI / 2,
        Math.PI / 2,
      ).translate(hull + 0.2, h * 0.3, 0),
    );
    put(
      m.accent,
      new THREE.TorusGeometry(r * 0.9, 0.006, 6, 20)
        .rotateX(Math.PI / 2)
        .translate(hull + 0.2, h * 0.3, 0),
    );
    return;
  }
  const cx = hull + 0.07;
  put(
    m.metal,
    tube(r * 1.08, h * 0.04, h * 0.1, cx),
    tube(r * 1.08, h * 0.58, h * 0.64, cx),
    box(0.06, 0.02, 0.05, [(hull + cx) / 2, h * 0.07, 0]),
  );
  put(m.gold, tube(r, h * 0.1, h * 0.58, cx));
  put(
    m.dark,
    tube(r * 0.5, h * 0.64, h * 0.8, cx),
    box(0.05, 0.016, 0.016, [cx, h * 0.8, 0]),
  );
  put(
    m.accent,
    new THREE.SphereGeometry(0.014, 12, 8).translate(cx + 0.027, h * 0.8, 0),
  );
}
