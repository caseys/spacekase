import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { endFace, hatchFaces } from "./endCaps";
import type { PartDef } from "../vessel/catalog";

type Mats = Record<
  "white" | "dark" | "metal" | "gold" | "accent" | "copper" | "cap",
  THREE.Material
>;
const box = (x: number, y: number, z: number, at: [number, number, number]) =>
  new THREE.BoxGeometry(x, y, z).translate(...at);

/** Batteries, the nuclear generator and the fuel cell. False: not one of them. Side parts have the hull at x = -srfR. */
export function addPowerShape(
  add: (o: THREE.Object3D) => void,
  d: PartDef,
  m: Mats,
): boolean {
  const put = (mat: THREE.Material, ...g: THREE.BufferGeometry[]) =>
    add(new THREE.Mesh(g.length > 1 ? mergeGeometries(g) : g[0], mat));
  const hull = -d.srfR;
  const h = d.h;
  const { store, source } = d.power!;
  if (store && d.top) {
    // a bay: cells standing in a ring between two plates
    const R = d.rTop;
    const n = Math.round(R * 14);
    const cells: THREE.BufferGeometry[] = [];
    const plate = (y0: number, y1: number) =>
      new THREE.CylinderGeometry(R, R, y1 - y0, 56, 1, true).translate(
        0,
        (y0 + y1) / 2,
        0,
      );
    const face = (y: number, up: 1 | -1) =>
      new THREE.CircleGeometry(R, 56)
        .rotateX((-up * Math.PI) / 2)
        .translate(0, y, 0);
    put(
      m.metal,
      plate(0, h * 0.15),
      plate(h * 0.85, h),
      face(h * 0.15, 1),
      face(h * 0.85, -1),
    );
    put(
      m.dark,
      new THREE.CylinderGeometry(
        R * 0.86,
        R * 0.86,
        h * 0.7,
        48,
        1,
        true,
      ).translate(0, h / 2, 0),
    );
    for (let i = 0; i < n; i++) {
      cells.push(
        box(0.1, h * 0.66, 0.3, [R * 0.92, h / 2, 0]).rotateY(
          (i / n) * Math.PI * 2,
        ),
      );
    }
    put(m.accent, ...cells.filter((_, i) => i % 4 === 0));
    put(
      m.cap,
      ...cells.filter((_, i) => i % 4),
      endFace(face(h, 1), "plate"),
      endFace(face(0, -1), "plate"),
      ...hatchFaces(d),
    );
    return true;
  }
  if (store && d.alien) {
    // one smooth dark pebble in a cradle of ours, with a seam of cold light
    const r = d.rTop;
    const y = h / 2;
    const at = hull + 0.04 + r * 0.8;
    put(
      m.dark,
      new THREE.SphereGeometry(1, 48, 32)
        .scale(r * 0.8, h * 0.46, r)
        .translate(at, y, 0),
    );
    put(
      new THREE.MeshBasicNodeMaterial({ color: 0x8fffe0 }),
      new THREE.TorusGeometry(1, 0.018, 12, 64)
        .rotateX(Math.PI / 2)
        .scale(r * 0.802, 1, r * 1.002)
        .translate(at, y + h * 0.03, 0),
    );
    put(
      m.metal,
      box(0.04, h * 0.8, 0.3, [hull + 0.02, y, 0]),
      ...[0.2, 0.8].map((f) => box(0.14, 0.03, 0.24, [hull + 0.08, h * f, 0])),
    );
    return true;
  }
  if (store) {
    // a finned box with two terminals
    put(m.dark, box(0.04, h, 0.5, [hull + 0.02, h / 2, 0]));
    put(m.metal, box(0.14, h * 0.9, 0.44, [hull + 0.1, h / 2, 0]));
    put(m.accent, box(0.012, h * 0.16, 0.442, [hull + 0.172, h * 0.76, 0]));
    put(
      m.dark,
      ...[0.2, 0.32, 0.44, 0.56].map((f) =>
        box(0.02, 0.02, 0.4, [hull + 0.176, h * f, 0]),
      ),
    );
    put(
      m.copper,
      ...[-0.1, 0.1].map((z) =>
        new THREE.CylinderGeometry(0.025, 0.025, 0.06, 12).translate(
          hull + 0.1,
          h * 0.95 + 0.02,
          z,
        ),
      ),
    );
    return true;
  }
  if (source === "nuclear") {
    // a can with eight fins, held off the hull
    const r = d.rTop * 0.55;
    put(
      m.dark,
      new THREE.CylinderGeometry(r, r, h * 0.94, 24).translate(0, h / 2, 0),
      ...Array.from({ length: 8 }, (_, i) =>
        box(d.rTop - r + 0.02, h * 0.84, 0.014, [
          (r + d.rTop) / 2,
          h / 2,
          0,
        ]).rotateY(((i + 0.5) / 8) * Math.PI * 2),
      ),
    );
    put(
      m.metal,
      ...[0.015, 0.985].map((f) =>
        new THREE.CylinderGeometry(r * 1.15, r * 1.15, 0.05, 24).translate(
          0,
          h * f,
          0,
        ),
      ),
      ...[0.2, 0.8].map((f) => box(d.srfR, 0.04, 0.05, [hull / 2, h * f, 0])),
    );
    return true;
  }
  if (source === "fuel") {
    // a foil-wrapped cell stack with its plumbing
    put(m.dark, box(0.04, h, 0.42, [hull + 0.02, h / 2, 0]));
    put(
      m.gold,
      new THREE.CylinderGeometry(0.15, 0.15, h * 0.62, 24).translate(
        hull + 0.2,
        h * 0.42,
        0,
      ),
    );
    put(
      m.metal,
      new THREE.SphereGeometry(
        0.15,
        24,
        10,
        0,
        Math.PI * 2,
        0,
        Math.PI / 2,
      ).translate(hull + 0.2, h * 0.73, 0),
      new THREE.CylinderGeometry(0.165, 0.165, 0.04, 24).translate(
        hull + 0.2,
        h * 0.12,
        0,
      ),
      new THREE.CylinderGeometry(0.165, 0.165, 0.04, 24).translate(
        hull + 0.2,
        h * 0.73,
        0,
      ),
    );
    put(
      m.copper,
      ...[-0.17, 0.17].map((z) =>
        new THREE.CylinderGeometry(0.02, 0.02, h * 0.8, 10).translate(
          hull + 0.08,
          h / 2,
          z,
        ),
      ),
    );
    return true;
  }
  return false;
}
