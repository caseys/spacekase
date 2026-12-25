import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { roundBox } from "./merge";
import type { PartDef } from "../vessel/catalog";
import { setPoser } from "./models";

type Mats = Record<
  "dark" | "metal" | "gold" | "accent" | "white",
  THREE.Material
>;
type At = [number, number, number];
const box = (x: number, y: number, z: number, at: At) =>
  new THREE.BoxGeometry(x, y, z).translate(...at);
const tube = (r0: number, r1: number, h: number, at: At, n = 32) =>
  new THREE.CylinderGeometry(r1, r0, h, n).translate(...at);
const ball = (r: number, at: At) =>
  new THREE.SphereGeometry(r, 28, 18).translate(...at);
const mesh = (mat: THREE.Material, ...g: THREE.BufferGeometry[]) => {
  const o = new THREE.Mesh(g.length > 1 ? mergeGeometries(g) : g[0], mat);
  o.castShadow = o.receiveShadow = true;
  return o;
};

/** The weather box: white louvers that keep the sun off the thermometer, on a bracket, with three cups for the wind on top. */
function weatherBox(g: THREE.Group, d: PartDef, m: Mats) {
  const hull = -d.srfR;
  const cx = hull + 0.15;
  const r = 0.085;
  const louvers = Array.from({ length: 7 }, (_, i) =>
    tube(r, r * 0.62, 0.02, [cx, 0.085 + i * 0.026, 0]),
  );
  const top = 0.085 + 7 * 0.026;
  const cups = [0, 1, 2].map((i) => (i * 2 * Math.PI) / 3);
  g.add(
    mesh(
      m.dark,
      box(0.014, 0.24, 0.1, [hull + 0.007, 0.16, 0]),
      box(0.15, 0.016, 0.03, [hull + 0.075, 0.06, 0]),
      tube(r * 0.6, r * 0.6, 0.18, [cx, 0.16, 0]),
      tube(0.006, 0.006, 0.07, [cx, top + 0.045, 0], 12),
      ...cups.map((a) =>
        new THREE.CylinderGeometry(0.003, 0.003, 0.055, 8)
          .rotateZ(Math.PI / 2)
          .translate(0.0275, 0, 0)
          .rotateY(a)
          .translate(cx, top + 0.075, 0),
      ),
    ),
    mesh(m.white, ...louvers, tube(r * 0.9, 0.01, 0.03, [cx, top + 0.01, 0])),
    mesh(m.metal, tube(r * 0.75, r * 0.75, 0.035, [cx, 0.052, 0])),
    mesh(m.accent, tube(r * 0.78, r * 0.78, 0.008, [cx, 0.052, 0])),
  );
  // half a ball each, open the way it goes round
  g.add(
    mesh(
      m.gold,
      ...cups.map((a) =>
        new THREE.SphereGeometry(0.017, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)
          .rotateX(Math.PI / 2)
          .translate(0.062, 0, 0)
          .rotateY(a)
          .translate(cx, top + 0.075, 0),
      ),
    ),
  );
}

/** A small camera looking out from the hull: a foot, a box, and a lens in its ring with a hood. */
function hullCamera(g: THREE.Group, d: PartDef, m: Mats) {
  const hull = -d.srfR;
  const y = d.h / 2;
  const front = 0.04;
  const along = (r: number, long: number, x: number) =>
    new THREE.CylinderGeometry(r, r, long, 24)
      .rotateZ(Math.PI / 2)
      .translate(x, y, 0);
  g.add(
    mesh(
      m.dark,
      box(0.012, d.h * 0.8, 0.1, [hull + 0.006, y, 0]),
      box(front - hull, 0.08, 0.08, [(hull + front) / 2, y, 0]),
      box(0.035, 0.008, 0.09, [front + 0.012, y + 0.044, 0]),
    ),
    mesh(m.metal, along(0.033, 0.016, front + 0.008)),
    mesh(m.accent, along(0.035, 0.004, front + 0.004)),
    mesh(m.gold, along(0.02, 0.004, front + 0.017)),
  );
}

/** The listener: a heavy drum under a gold dome, on a rod that ends in a wide foot for the ground. */
function listener(g: THREE.Group, d: PartDef, m: Mats) {
  const hull = -d.srfR;
  const cx = hull + 0.12;
  const h = d.h;
  g.add(
    mesh(
      m.dark,
      box(0.016, 0.2, 0.14, [hull + 0.008, h * 0.68, 0]),
      box(0.07, 0.03, 0.06, [hull + 0.035, h * 0.6, 0]),
      box(0.07, 0.03, 0.06, [hull + 0.035, h * 0.78, 0]),
      tube(0.1, 0.1, 0.018, [cx, h * 0.53, 0]),
      tube(0.085, 0.06, 0.025, [cx, 0.0125, 0]),
    ),
    mesh(
      m.metal,
      tube(0.09, 0.09, h * 0.28, [cx, h * 0.69, 0]),
      tube(0.014, 0.014, h * 0.52, [cx, h * 0.27, 0], 16),
      tube(0.022, 0.022, h * 0.14, [cx, h * 0.46, 0], 16),
    ),
    mesh(
      m.accent,
      ...[0.63, 0.67, 0.71].map((f) =>
        new THREE.TorusGeometry(0.093, 0.007, 10, 40)
          .rotateX(Math.PI / 2)
          .translate(cx, h * f, 0),
      ),
    ),
    mesh(
      m.gold,
      new THREE.SphereGeometry(0.088, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2)
        .scale(1, 0.75, 1)
        .translate(cx, h * 0.83, 0),
    ),
  );
}

/** The survey boom: three arms folded against the hull that swing out one after the other, with a gold ball at the end, far from the ship's own iron. */
function surveyBoom(g: THREE.Group, d: PartDef, m: Mats) {
  const hull = -d.srfR;
  const L = d.h * 0.86;
  const W = 0.022;
  const y = 0.07;
  g.add(
    mesh(
      m.dark,
      box(0.014, d.h, 0.15, [hull + 0.007, d.h / 2, 0]),
      box(0.05, 0.025, 0.13, [hull + 0.025, d.h * 0.93, 0]),
    ),
    mesh(m.metal, box(0.09, 0.12, 0.14, [hull + 0.045, 0.07, 0])),
    mesh(m.accent, box(0.004, 0.03, 0.142, [hull + 0.091, 0.09, 0])),
  );
  // Side by side while folded, so that they pass each other.
  const arm = (z: number, last: boolean) => {
    const a = new THREE.Group();
    const pin = new THREE.CylinderGeometry(0.02, 0.02, 0.05, 16).rotateX(
      Math.PI / 2,
    );
    a.add(
      mesh(
        m.white,
        ...[-1, 1].map((s) => box(L, 0.006, 0.006, [L / 2, 0, (s * W) / 2])),
        box(L, 0.006, 0.006, [L / 2, W * 0.8, 0]),
      ),
      mesh(
        m.dark,
        pin,
        ...Array.from({ length: 6 }, (_, i) =>
          box(0.008, W, W * 1.2, [((i + 0.5) * L) / 6, W * 0.35, 0]),
        ),
      ),
    );
    if (last)
      a.add(
        mesh(m.gold, ball(0.042, [L, 0, 0])),
        mesh(m.dark, tube(0.02, 0.02, 0.03, [L - 0.045, 0, 0], 16)),
      );
    a.position.z = z;
    return a;
  };
  const one = arm(-0.045, false);
  const two = arm(0.045, false);
  const three = arm(0.045, true);
  one.position.set(hull + 0.075, y, -0.045);
  two.position.x = three.position.x = L;
  one.add(two);
  two.add(three);
  g.add(one);
  const part = (at: number, from: number) => {
    const u = Math.max(0, Math.min(1, (at - from) / (1 - 0.6)));
    return u * u * (3 - 2 * u);
  };
  const pose = (at: number) => {
    one.rotation.z = (1 - part(at, 0)) * (Math.PI / 2);
    two.rotation.z = (1 - part(at, 0.3)) * Math.PI;
    three.rotation.z = (1 - part(at, 0.6)) * Math.PI;
  };
  pose(0);
  setPoser(g, { deploy: pose });
}

/** Our own instruments, by what they measure. False: none of them. All stand on the hull at x = -srfR. */
export function addInstrumentShape(g: THREE.Group, d: PartDef, m: Mats) {
  if (d.modules?.camera) {
    hullCamera(g, d, m);
    return true;
  }
  const reads = String(d.modules?.instrument?.reads ?? "");
  if (reads.includes("pressure")) weatherBox(g, d, m);
  else if (reads.includes("quakes")) listener(g, d, m);
  else if (reads.includes("field")) surveyBoom(g, d, m);
  else return false;
  return true;
}

/** The sample box: a cold box with a lid, two latches and a handle. */
export function addSampleBox(g: THREE.Group, d: PartDef, m: Mats) {
  const hull = -d.srfR;
  const w = 0.3;
  const deep = 0.26;
  const x = hull + 0.015 + deep / 2;
  const h = d.h * 0.7;
  const round = (sx: number, sy: number, sz: number, at: At) =>
    roundBox(sx, sy, sz, 4, 0.022).translate(...at);
  g.add(
    mesh(m.white, round(deep, h, w, [x, h / 2, 0])),
    mesh(
      m.accent,
      round(deep + 0.014, 0.08, w + 0.014, [x, h + 0.03, 0]),
      round(0.046, 0.05, w * 0.6, [x + deep / 2 - 0.02, h * 0.45, 0]),
    ),
    mesh(
      m.dark,
      box(0.015, d.h * 0.7, w * 0.7, [hull + 0.0075, d.h * 0.36, 0]),
      ...[-1, 1].flatMap((s) => [
        box(0.014, 0.055, 0.035, [x + deep / 2 + 0.01, h, s * w * 0.3]),
        tube(0.007, 0.007, 0.05, [x, h + 0.09, s * 0.07], 12),
      ]),
      new THREE.CapsuleGeometry(0.009, 0.14, 6, 16)
        .rotateX(Math.PI / 2)
        .translate(x, h + 0.115, 0),
    ),
  );
}
