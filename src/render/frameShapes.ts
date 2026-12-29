import * as THREE from "three/webgpu";
import type { PartDef, PartNode } from "../vessel/catalog";
import { endFace } from "./endCaps";
import {
  disc,
  flange,
  hoop,
  rod,
  wall,
  type Bag,
  type Mats,
} from "./partshapes";

// The plain pieces ships are put together with: cubes, girders, beams, panels, hubs, couplers and open bays.

type V3 = [number, number, number];
const box = (
  w: number,
  h: number,
  l: number,
  x: number,
  y: number,
  z: number,
) => new THREE.BoxGeometry(w, h, l).translate(x, y, z);
const CORNERS = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
] as const;

/** A cube of bars with a plate in each face. */
export function cube(d: PartDef, m: Mats, bag: Bag) {
  const [s] = d.box!;
  const h = d.h;
  const t = s * 0.26;
  const e = s - t / 2;
  for (const [a, b] of CORNERS) {
    bag.add(m.metal, box(t, h, t, a * e, h / 2, b * e));
    for (const y of [t / 2, h - t / 2]) {
      if (a === b) bag.add(m.metal, box(2 * s, t, t, 0, y, a * e));
      else bag.add(m.metal, box(t, t, 2 * s, a * e, y, 0));
    }
  }
  bag.add(
    m.white,
    box(s * 1.6, h * 0.9, s * 1.6, 0, h / 2, 0),
    box(s * 1.8, h * 0.8, s * 1.5, 0, h / 2, 0),
    box(s * 1.5, h * 0.8, s * 1.8, 0, h / 2, 0),
  );
}

/** A square girder: four chords, a frame at each bay, and a cross of thin bars between. */
export function girder(d: PartDef, m: Mats, bag: Bag) {
  const [s] = d.box!;
  const h = d.h;
  const r = s * 0.1;
  const e = s - r;
  const bays = Math.max(1, Math.round(h / (2 * s)));
  for (const [a, b] of CORNERS)
    bag.add(m.metal, rod([a * e, 0, b * e], [a * e, h, b * e], r, 14));
  for (let k = 0; k <= bays; k++) {
    const y = r + ((h - 2 * r) * k) / bays;
    CORNERS.forEach(([a, b], i) => {
      const [c, f] = CORNERS[(i + 1) % 4];
      bag.add(m.metal, rod([a * e, y, b * e], [c * e, y, f * e], r * 0.8, 12));
      if (k === bays) return;
      const up = r + ((h - 2 * r) * (k + 1)) / bays;
      bag.add(
        m.steel,
        rod([a * e, y, b * e], [c * e, up, f * e], r * 0.5, 10),
        rod([a * e, up, b * e], [c * e, y, f * e], r * 0.5, 10),
      );
    });
  }
  for (const y of [0.015, h - 0.015])
    bag.add(m.white, box(s * 1.5, 0.03, s * 1.5, 0, y, 0));
}

/** An I-beam with stiffeners. */
export function beam(d: PartDef, m: Mats, bag: Bag) {
  const [hx, hz] = d.box!;
  const h = d.h;
  const t = hx * 0.2;
  bag.add(
    m.metal,
    box(2 * hx, h, t, 0, h / 2, hz - t / 2),
    box(2 * hx, h, t, 0, h / 2, t / 2 - hz),
    box(t, h, 2 * hz - 2 * t, 0, h / 2, 0),
  );
  const n = Math.max(2, Math.round(h / 0.45));
  for (let i = 0; i <= n; i++) {
    const y = t / 2 + ((h - t) * i) / n;
    const end = i === 0 || i === n;
    bag.add(
      end ? m.accent : m.steel,
      box(hx * (end ? 1.96 : 1.7), end ? t : t * 0.6, 2 * hz - 2 * t, 0, y, 0),
    );
  }
}

/** A flat plate with a raised rim, and ribs on its underside. */
export function panel(d: PartDef, m: Mats, bag: Bag) {
  const [hx, hz] = d.box!;
  const h = d.h;
  const rim = Math.min(0.08, hx * 0.12);
  bag.add(m.white, box(2 * hx - rim, h * 0.7, 2 * hz - rim, 0, h / 2, 0));
  for (const s of [-1, 1]) {
    bag.add(
      m.metal,
      box(rim, h, 2 * hz, s * (hx - rim / 2), h / 2, 0),
      box(2 * hx - 2 * rim, h, rim, 0, h / 2, s * (hz - rim / 2)),
    );
  }
  const n = Math.max(2, Math.round((2 * hx) / 0.4));
  for (let i = 1; i < n; i++)
    bag.add(
      m.cap,
      box(
        rim * 0.35,
        h * 0.92,
        2 * hz - 2 * rim,
        -hx + (2 * hx * i) / n,
        h / 2,
        0,
      ),
    );
  for (const [a, b] of CORNERS)
    bag.add(
      m.accent,
      box(
        rim * 1.02,
        h * 1.02,
        rim * 1.02,
        a * (hx - rim / 2),
        h / 2,
        b * (hz - rim / 2),
      ),
    );
}

/** What stands along +y, turned to look out of a point. */
export function outOf(g: THREE.BufferGeometry, n: PartNode) {
  return g
    .applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(...n.dir),
      ),
    )
    .translate(...n.at);
}
export const ends = (d: PartDef): PartNode[] => [
  { at: [0, d.h, 0], dir: [0, 1, 0], size: d.rTop },
  { at: [0, 0, 0], dir: [0, -1, 0], size: d.rTop },
  ...Object.values(d.nodes ?? {}),
];
/** A round body with a mount on each of its six sides. */
export function hub(d: PartDef, m: Mats, bag: Bag) {
  const far = d.h / 2;
  const R = d.rTop;
  bag.add(
    m.white,
    new THREE.SphereGeometry(far * 0.93, 32, 20).translate(0, far, 0),
  );
  for (const n of ends(d)) {
    const deep = far - Math.sqrt(Math.max(0.01, (far * 0.93) ** 2 - R * R));
    bag.add(m.metal, outOf(wall(R * 0.94, R * 0.94, -deep - 0.02, 0), n));
    bag.add(m.dark, outOf(hoop(R * 0.985, -0.07 * R, 0), n));
    bag.add(m.accent, outOf(hoop(R * 0.95, -0.16 * R, -0.1 * R), n));
    bag.add(m.cap, outOf(endFace(disc(R * 0.98, -0.004), "plate"), n));
  }
}

/** One mount above, two to four below, each at the end of a cone that leans out to it. */
export function coupler(d: PartDef, m: Mats, bag: Bag) {
  const { rTop: R, h } = d;
  const outs = Object.values(d.nodes ?? {});
  const top = h - Math.min(0.16, h * 0.22);
  flange(bag, m, R, h, -1);
  bag.add(m.white, wall(R, R, top, h));
  bag.add(
    m.cap,
    endFace(disc(R, h), "plate"),
    endFace(disc(R * 0.99, top, true), "plate"),
  );
  const hip = Math.min(0.12, h * 0.16);
  for (const { at, size: r } of outs) {
    // It starts under the upper ring, as wide as fits there.
    const off = Math.hypot(at[0], at[2]);
    const up = Math.min(r * 0.92, R * 0.62);
    const from = off > 0 ? Math.min(1, (R * 0.99 - up) / off) : 0;
    const lean = (g: THREE.BufferGeometry) => {
      const p = g.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const t = Math.max(0, Math.min(1, (p.getY(i) - hip) / (top - hip)));
        const k = 1 + (from - 1) * t;
        p.setXYZ(i, p.getX(i) + at[0] * k, p.getY(i), p.getZ(i) + at[2] * k);
      }
      g.computeVertexNormals();
      return g;
    };
    bag.add(m.white, lean(wall(r * 0.97, up, hip, top)));
    bag.add(
      m.metal,
      wall(r * 0.97, r * 0.97, 0, hip).translate(at[0], 0, at[2]),
    );
    bag.add(m.dark, hoop(r * 0.985, 0, hip * 0.5).translate(at[0], 0, at[2]));
    bag.add(
      m.accent,
      hoop(r * 0.97, hip, hip * 1.5).translate(at[0], 0, at[2]),
    );
    bag.add(
      m.cap,
      endFace(disc(r * 0.98, 0.004, true), "plate").translate(at[0], 0, at[2]),
    );
  }
}

/** Two decks held apart by posts, open all round. */
export function openbay(d: PartDef, m: Mats, bag: Bag) {
  const { rTop: R, h } = d;
  const t = Math.min(0.1, h * 0.12);
  for (const y of [0, h - t]) {
    bag.add(m.white, wall(R * 0.985, R * 0.985, y, y + t));
    bag.add(
      m.cap,
      endFace(disc(R * 0.985, y + t), "plate"),
      endFace(disc(R * 0.985, y, true), "plate"),
    );
    bag.add(m.accent, hoop(R * 0.985, y + t * 0.35, y + t * 0.65));
  }
  const n = R > 1.5 ? 8 : 4;
  const r = Math.min(0.06, R * 0.06);
  const at = (i: number, y: number): V3 => {
    const a = ((i + 0.5) * 2 * Math.PI) / n;
    return [Math.cos(a) * R * 0.9, y, Math.sin(a) * R * 0.9];
  };
  for (let i = 0; i < n; i++) {
    bag.add(m.metal, rod(at(i, t), at(i, h - t), r, 16));
    for (const y of [t, h - t - 0.03])
      bag.add(
        m.dark,
        new THREE.CylinderGeometry(r * 1.8, r * 1.8, 0.03, 20).translate(
          at(i, 0)[0],
          y + 0.015,
          at(i, 0)[2],
        ),
      );
  }
}
