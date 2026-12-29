import * as THREE from "three/webgpu";
import { painted } from "./merge";
import { endFace } from "./endCaps";
import { glossy } from "./shine";
import {
  disc,
  flange,
  hoop,
  lathe,
  onWall,
  pipe,
  rod,
  wall,
} from "./partshapes";
import type { Bag, Mats } from "./partshapes";
import type { PartDef } from "../vessel/catalog";

// Other looks for kerolox and hydrolox tanks, which the builder offers among the paints (STYLES in paints.ts).

type P = [number, number];
type V3 = [number, number, number];
const TAU = Math.PI * 2;
const segs = (r: number) => (r > 2.5 ? 72 : r > 1.2 ? 56 : 40);

/** A point at angle a (turning as onWall does), radius r and height y. */
const at = (a: number, r: number, y: number): V3 => [
  Math.cos(a) * r,
  y,
  -Math.sin(a) * r,
];
/** A lathed profile with each face on its own, so the edges stay sharp. */
const faces = (pts: P[], seg: number) =>
  pts.slice(1).map((p, i) => lathe([pts[i], p], seg));
/** A collar from radius ri out to ro, closing the step between two radii. shut: its inner face shows too. */
const collar = (
  ri: number,
  ro: number,
  y0: number,
  y1: number,
  seg = segs(ro),
  shut = false,
) =>
  faces(
    [[ri, y0], [ro, y0], [ro, y1], [ri, y1], ...(shut ? [[ri, y0] as P] : [])],
    seg,
  );

/** A corrugated sleeve: n flutes, crests at radius r and troughs `deep` inside it. */
function corrugated(
  r: number,
  y0: number,
  y1: number,
  n: number,
  deep: number,
) {
  const g = new THREE.CylinderGeometry(r, r, y1 - y0, n * 4, 1, true);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const j = i % (n * 4 + 1);
    const k = j % 4 < 2 ? 1 : (r - deep) / r;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) + (y0 + y1) / 2, p.getZ(i) * k);
  }
  // Flat faces, kept indexed so it merges with the lathes.
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  flat.setIndex([...Array(flat.attributes.position.count).keys()]);
  return flat;
}

/** The end faces and joint rings the present tanks have. */
function ends(d: PartDef, m: Mats, bag: Bag) {
  const dome = (r: number, y: number, rise: number) => {
    const pts: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = ((i / 6) * Math.PI) / 2;
      pts.push([Math.max(0.001, r * Math.cos(t)), y + rise * Math.sin(t)]);
    }
    return lathe(rise < 0 ? pts.reverse() : pts, segs(r));
  };
  const R = d.rTop;
  flange(bag, m, d.rBot, 0, 1);
  flange(bag, m, R, d.h, -1);
  bag.add(
    m.cap,
    endFace(dome(R - 0.01, d.h - 0.04, Math.min(0.03, R * 0.03)), "tank"),
    endFace(dome(d.rBot - 0.01, 0.04, -0.03), "tank"),
  );
}

/** Frost on the oxygen tank: white, mottled and matt. */
let FROST: THREE.MeshStandardMaterial | null = null;
function frost() {
  if (FROST) return FROST;
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  const rand = (i: number, j: number) => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  // Value noise that tiles, in two sizes.
  const noise = (x: number, y: number, cells: number) => {
    const fx = (x / S) * cells;
    const fy = (y / S) * cells;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = fx - i;
    const v = fy - j;
    const c = (a: number, b: number) => rand(a % cells, b % cells);
    return (
      (c(i, j) * (1 - u) + c(i + 1, j) * u) * (1 - v) +
      (c(i, j + 1) * (1 - u) + c(i + 1, j + 1) * u) * v
    );
  };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const n = noise(x, y, 6) * 0.65 + noise(x, y, 17) * 0.35;
      data.set(
        [222 + n * 33, 232 + n * 23, 244 + n * 11, 255],
        (y * S + x) * 4,
      );
    }
  const map = new THREE.DataTexture(data, S, S);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  FROST = new THREE.MeshStandardMaterial({ map });
  glossy(FROST, 0.42, 0.1); // ice: the sun still glints on it
  return FROST;
}

/** Two tanks: a bare kerosene tank below, frosted oxygen tank above, open joint between. */
export function twoTanks(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const SEG = segs(R);
  const tall = h >= 1.5 * R;
  const skirt = Math.min(0.32 * R, h * 0.1);
  const gap = Math.min(0.48 * R, h * 0.11);
  const deep = 0.1 * R;
  const bev = Math.min(0.09 * R, h * 0.03);
  const neck = Math.min(0.13 * R, h * 0.035); // groove under the top skirt
  const k1 = skirt + (h - 2 * skirt - gap) * 0.36; // top of the kerosene tank
  const o0 = k1 + gap;
  const o1 = h - skirt - neck;

  // Ribbed end skirts, each closed where it meets the tank.
  const n = Math.max(16, Math.round((R * TAU) / (R > 1.2 ? 0.4 : 0.28)));
  for (const [a, b] of [
    [0, skirt],
    [h - skirt, h],
  ])
    bag.add(m.metal, corrugated(R, a, b, n, Math.min(0.03, 0.03 * R)));
  bag.add(
    m.metal,
    ...collar(R - 0.04, R + 0.012, skirt - 0.02, skirt + 0.02),
    ...collar(R - deep * 0.65, R + 0.012, h - skirt - 0.02, h - skirt + 0.02),
  );

  // Kerosene tank: brushed metal, with weld rings.
  bag.add(
    m.steel,
    ...faces(
      [
        [R, skirt],
        [R, k1 - bev],
        [R - deep * 0.5, k1],
        [R - deep, k1],
      ],
      SEG,
    ),
  );
  const welds = Math.round((k1 - skirt) / (1.5 * R));
  for (let i = 1; i < welds; i++) {
    const y = skirt + ((k1 - skirt) * i) / welds;
    bag.add(m.metal, hoop(R, y - 0.015, y + 0.015, 0.006));
  }

  // The joint between the tanks: recessed dark band, posts and crossed struts.
  const Ri = R - deep;
  bag.add(m.dark, wall(Ri, Ri, k1 - 0.005, o0 + 0.005));
  const bays = R > 1.2 ? 12 : 8;
  const sr = Math.min(0.045, 0.008 + 0.022 * R);
  const out = R - sr - 0.004;
  for (let i = 0; i < bays; i++) {
    const a = (i / bays) * TAU;
    const b = ((i + 1) / bays) * TAU;
    bag.add(m.metal, rod(at(a, out, k1), at(a, out, o0), sr, 5));
    if (tall)
      bag.add(
        m.metal,
        rod(at(a, out, k1), at(b, out, o0), sr * 0.8, 4),
        rod(at(b, out, k1), at(a, out, o0), sr * 0.8, 4),
      );
  }

  // Oxygen tank: frosted, its shoulders bevelled into the joint and the neck.
  const lox = faces(
    [
      [R - deep, o0],
      [R - bev * 0.3, o0 + bev * 0.6],
      [R, o0 + bev * 1.4],
      [R, o1 - bev * 1.4],
      [R - bev * 0.3, o1 - bev * 0.6],
      [R - deep * 0.6, o1],
    ],
    SEG,
  );
  const round = Math.max(2, Math.round((R * TAU) / 1.6));
  for (const g of lox) {
    const p = g.attributes.position;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++)
      uv.setXY(i, uv.getX(i) * round, p.getY(i) / 1.6);
  }
  bag.add(frost(), ...lox);
  bag.add(
    m.dark,
    wall(R - deep * 0.6, R - deep * 0.6, o1 - 0.005, h - skirt + 0.005),
  );
  const courses = Math.round((o1 - o0) / (2 * R));
  for (let i = 1; i < courses; i++) {
    const y = o0 + ((o1 - o0) * i) / courses;
    bag.add(m.cap, hoop(R, y - 0.016, y + 0.016, 0.007));
  }

  // The one orange band, near the top.
  const bw = Math.min(0.3 * R, (o1 - o0) * 0.22);
  const top = o1 - bev * 1.4 - Math.min(0.2 * R, (o1 - o0) * 0.1);
  bag.add(m.accent, hoop(R, top - bw, top, 0.012));

  // Feed line: out of the oxygen tank, down past the kerosene tank into the foot.
  if (tall) {
    const fa = -1.0;
    const pr = Math.min(0.035, 0.022 + 0.012 * R);
    const po = R + 0.068 - pr;
    const y0 = skirt * 0.7 + 0.08;
    const y1 = Math.min(
      o0 + Math.max(0.5 * R, (o1 - o0) * 0.22),
      top - bw - 0.1,
    );
    bag.add(m.cap, painted(rod(at(fa, po, y0), at(fa, po, y1), pr, 8)));
    for (const [y, dir] of [
      [y0, -1],
      [y1, 1],
    ])
      bag.add(
        m.cap,
        painted(
          pipe(
            [
              at(fa, po, y),
              at(fa, po - 0.012, y + dir * 0.05),
              at(fa, R - 0.05, y + dir * 0.075),
            ],
            pr,
            6,
            8,
          ),
        ),
      );
    const clips = Math.max(2, Math.round((k1 - y0) / 1.1));
    const clip = (y: number) =>
      bag.add(m.dark, onWall(R, fa, y, pr * 3, 0.05, 0.071 - pr));
    for (let i = 0; i < clips; i++) clip(y0 + ((k1 - y0) * (i + 0.5)) / clips);
    clip(y1 - 0.12);
  }
  ends(d, m, bag);
}

/** Classic rocket: a white barrel, a roll pattern in the agency's second color, corrugated skirts, one band in its main one. */
export function classicRocket(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const SEG = segs(R);
  const tall = h >= 1.5 * R;
  const skirt = Math.min(0.42 * R, h * 0.11);
  const y0 = skirt;
  const y1 = h - skirt;
  bag.add(m.white, wall(R, R, y0, y1));

  // Corrugated skirts with stringers standing over the flutes.
  const stringers = R > 1.2 ? 20 : 12;
  const flutes = stringers * 3;
  for (const [a, b] of [
    [0, y0],
    [y1, h],
  ]) {
    bag.add(m.metal, corrugated(R, a, b, flutes, Math.min(0.03, 0.03 * R)));
    for (let i = 0; i < stringers; i++)
      bag.add(
        m.cap,
        onWall(
          R,
          (i / stringers) * TAU,
          (a + b) / 2,
          0.02 + 0.03 * R,
          b - a,
          0.035,
        ),
      );
    const edge = a ? a : b;
    bag.add(
      m.metal,
      ...collar(R - 0.045, R + 0.04, edge - 0.025, edge + 0.025).map(painted),
    );
  }

  // Roll pattern: quarter blocks, chequered in two rows where there is room.
  const room = y1 - y0;
  const rows = room > 2.6 * R ? 2 : 1;
  const block = tall
    ? Math.min(1.15 * R, (room * (rows > 1 ? 0.56 : 0.45)) / rows)
    : room * 0.4;
  const low = y0 + 0.025;
  for (let row = 0; row < rows; row++)
    for (let q = 0; q < 2; q++)
      bag.add(
        m.second,
        painted(
          new THREE.CylinderGeometry(
            R + 0.005,
            R + 0.005,
            block,
            SEG / 4,
            1,
            true,
            (q * 2 + row) * (Math.PI / 2),
            Math.PI / 2,
          ).translate(0, low + block * (row + 0.5), 0),
        ),
      );
  const patternTop = low + rows * block;

  // Thin weld rings above the pattern.
  const courses = Math.max(1, Math.round((y1 - patternTop) / (1.4 * R)));
  for (let i = 0; i < courses; i++) {
    const y = patternTop + ((y1 - patternTop) * i) / courses;
    bag.add(m.cap, hoop(R, y - 0.014, y + 0.014, 0.009));
  }

  // The one orange band, near the top.
  const bw = Math.min(0.32 * R, room * 0.14);
  const top = y1 - Math.min(0.24 * R, room * 0.09);
  bag.add(m.accent, hoop(R, top - bw, top, 0.012));

  // Slim cable tunnel up one side, its ends faired.
  if (tall) {
    const a = 0.42;
    const t = Math.min(0.046, 0.02 + 0.015 * R);
    const w = 0.04 + 0.07 * R;
    const fair = Math.min(0.16 * R, 0.25);
    const c0 = y0 + 0.025 + fair;
    const c1 = y1 - 0.025 - fair;
    bag.add(m.cap, onWall(R, a, (c0 + c1) / 2, w, c1 - c0, t));
    for (const [y, dir] of [
      [c0, -1],
      [c1, 1],
    ]) {
      // A wedge: a box whose far end is pressed flat onto the wall.
      const g = new THREE.BoxGeometry(t, fair, w);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++)
        if (p.getY(i) * dir > 0 && p.getX(i) > 0) p.setX(i, -t / 2 + 0.008);
      g.computeVertexNormals();
      bag.add(
        m.cap,
        painted(
          g.translate(R + t / 2 - 0.004, y + (dir * fair) / 2, 0).rotateY(a),
        ),
      );
    }
    const clips = Math.max(2, Math.round((c1 - c0) / 1.3));
    for (let i = 0; i < clips; i++) {
      const y = c0 + ((c1 - c0) * (i + 0.5)) / clips;
      bag.add(m.dark, onWall(R, a, y, w * 1.35, 0.045, t + 0.004));
    }
  }
  ends(d, m, bag);
}

/** Shuttle tank: orange foam, after the Shuttle's external tank: ribbed intertank, outside feed pipe, metal skirts. */
export function shuttleTank(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const n = R > 1.2 ? 48 : 40;
  const skirt = Math.min(0.12 * h, 0.12 + 0.3 * R);
  const it = Math.min(0.16 * h, Math.max(0.1 * h, 0.9 * R));
  const mid = 0.66 * h;
  const i0 = mid - it / 2;
  const i1 = mid + it / 2;
  const Ri = 0.92 * R;
  const bev = 0.14 * R;
  /** A rounded shoulder from radius r0 at y0 to r1 at y1: full radius at the barrel's end of it. */
  const shoulder = (r0: number, y0: number, r1: number, y1: number) => {
    const pts: P[] = [];
    const full = r0 > r1;
    for (let i = 0; i <= 3; i++) {
      const t = ((i / 3) * Math.PI) / 2;
      const s = full ? Math.sin(t) : 1 - Math.cos(t);
      const c = full ? 1 - Math.cos(t) : Math.sin(t);
      pts.push([r0 + (r1 - r0) * c, y0 + (y1 - y0) * s]);
    }
    const g = lathe(pts, n);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const p = g.attributes.position as THREE.BufferAttribute;
    const reps = Math.max(1, Math.round(R / 0.9));
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, uv.getX(i) * reps, p.getY(i) / 2);
    return g;
  };
  const foam = (y0: number, y1: number, low: number, high: number) => {
    bag.add(
      m.foam,
      shoulder(low, y0, R, y0 + bev),
      wall(R, R, y0 + bev, y1 - bev),
      shoulder(R, y1 - bev, high, y1),
    );
    // Foamed-over weld lands.
    const courses = Math.max(1, Math.round((y1 - y0) / (3 * R + 0.8)));
    for (let i = 1; i < courses; i++) {
      const y = y0 + ((y1 - y0) * i) / courses;
      const w = 0.015 + 0.02 * R;
      bag.add(
        m.foam,
        lathe(
          [
            [R - 0.002, y - w],
            [R + 0.004 + 0.006 * R, y],
            [R - 0.002, y + w],
          ],
          n,
        ),
      );
    }
  };
  foam(skirt, i0, 0.95 * R, Ri);
  foam(i1, h - skirt, Ri, 0.95 * R);

  // Intertank: recessed, deeply ribbed, a metal ring at each lip.
  bag.add(m.foam, wall(Ri, Ri, i0, i1));
  const ribs = Math.max(20, Math.round((R * TAU) / (0.1 + 0.07 * R)));
  for (let i = 0; i < ribs; i++)
    bag.add(
      m.foam,
      onWall(
        Ri,
        (i / ribs) * TAU,
        mid,
        ((Ri * TAU) / ribs) * 0.4,
        it,
        0.062 * R,
      ),
    );
  bag.add(
    m.foam,
    ...collar(Ri, 0.985 * R, mid - 0.025 * R, mid + 0.025 * R, n).map(painted),
  );

  // Bare metal skirts, ribbed, with a lip where the foam starts.
  const Rs = 0.95 * R;
  const count = Math.max(16, Math.round((R * TAU) / (0.14 + 0.08 * R)));
  const lip = 0.02 + 0.025 * R;
  for (const [a, b] of [
    [0.07, skirt],
    [h - skirt, h - 0.07],
  ]) {
    bag.add(m.metal, wall(Rs, Rs, a - 0.07, b + 0.07));
    for (let i = 0; i < count; i++)
      bag.add(
        m.metal,
        onWall(
          Rs,
          (i / count) * TAU,
          (a + b) / 2,
          0.02 + 0.03 * R,
          b - a,
          0.05 * R,
        ),
      );
  }
  bag.add(m.metal, ...collar(Rs, R, skirt - lip, skirt, n).map(painted));
  bag.add(
    m.metal,
    ...collar(Rs, R, h - skirt, h - skirt + lip, n).map(painted),
  );

  // One white band under the intertank, an accent pinstripe under it.
  const bw = Math.min(0.34 * R, 0.09 * h);
  const by = i0 - bev - bw * 0.9;
  bag.add(m.white, hoop(R, by - bw / 2, by + bw / 2, 0.016));
  bag.add(m.accent, hoop(R, by - bw * 0.85, by - bw * 0.68, 0.014));

  // Oxygen feed pipe: out of the intertank, down the side, back in at the foot.
  const fa = -1.15;
  const pr = 0.025 + 0.07 * R;
  const out = R + pr + 0.02 + 0.01 * R;
  const top = i0 - bev - 0.1 * R;
  const foot = skirt + 1.2 * pr;
  bag.add(
    m.metal,
    rod(at(fa, out, foot), at(fa, out, top), pr, 10),
    pipe(
      [
        at(fa, out, top),
        at(fa, out - 0.15 * pr, i0 - bev * 0.3),
        at(fa, R - 0.3 * pr, i0 + 0.5 * pr),
        at(fa, Ri - pr, i0 + 0.9 * pr),
      ],
      pr,
      10,
      10,
    ),
    pipe(
      [
        at(fa, out, foot),
        at(fa, out - 0.2 * pr, foot - 0.6 * pr),
        at(fa, R - 0.5 * pr, skirt * 0.55),
        at(fa, Rs - 1.5 * pr, skirt * 0.5),
      ],
      pr,
      10,
      10,
    ),
  );
  const clips = Math.max(3, Math.round((top - foot) / (0.6 + 0.8 * R)));
  const ch = 0.03 + 0.04 * R;
  for (let i = 0; i <= clips; i++) {
    const y = foot + ((top - foot) * i) / clips;
    bag.add(m.dark, onWall(R, fa, y, pr * 0.9, ch, out - R));
    bag.add(
      m.dark,
      rod(at(fa, out, y - ch / 2), at(fa, out, y + ch / 2), pr * 1.14, 10),
    );
  }

  // Slim cable tray on the far side, over the intertank too.
  const ta = fa + Math.PI;
  const tw = 0.05 + 0.07 * R;
  const t = 0.02 + 0.03 * R;
  for (const [a, b] of [
    [skirt, i0 - bev * 0.5],
    [i1 + bev * 0.5, h - skirt],
  ])
    bag.add(m.cap, onWall(R, ta, (a + b) / 2, tw, b - a, t));
  bag.add(m.cap, onWall(Ri, ta, mid, tw, it + bev, 0.075 * R));
  for (let y = skirt + 0.3; y < h - skirt - 0.1; y += 0.5 + 0.5 * R)
    if (y < i0 - bev || y > i1 + bev)
      bag.add(m.dark, onWall(R, ta, y, tw * 1.35, ch * 0.7, t + 0.012));

  ends(d, m, bag);
}

/** The warm silver blanket of open struts. */
let WARM: THREE.MeshStandardMaterial | null = null;
function warm() {
  if (WARM) return WARM;
  WARM = new THREE.MeshStandardMaterial({ color: 0xeadfc4 });
  glossy(WARM, 0.3, 0.4);
  return WARM;
}

/** Open struts: an upper stage for space: the big hydrogen barrel over the small oxygen tank, slung in open struts. */
export function openStruts(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const SEG = 48;
  const Rb = 0.93 * R;
  const ringH = 0.05 + 0.05 * R;
  const ringW = 0.08 * R;
  const y0 = Math.min(0.37 * h, Math.max(0.31 * h, 1.3 * R)); // foot of the barrel
  const open = Math.min(0.36 * R, 0.1 * h);
  const y1 = h - open;
  const rise = open - ringH - 0.015 * R;
  const low = Math.min(0.42 * R, 0.24 * y0); // the lower dome's depth

  // Barrel and both domes in one profile, from the bottom tip to the top one.
  const skin: P[] = [];
  const N = 9;
  const dome = (i: number, deep: number): P => {
    const t = (i / N) * (Math.PI / 2);
    return [Math.max(0.001, Rb * Math.sin(t)), deep * Math.cos(t)];
  };
  for (let i = 0; i <= N; i++) {
    const [r, dy] = dome(i, low);
    skin.push([r, y0 - dy]);
  }
  for (let i = N; i >= 0; i--) {
    const [r, dy] = dome(i, rise);
    skin.push([r, y1 + dy]);
  }
  bag.add(warm(), lathe(skin, SEG));

  // Blanket seams: hoops between the courses, gores up the barrel and over the domes.
  const courses = Math.max(2, Math.round((y1 - y0) / (0.95 * R)));
  for (let i = 1; i < courses; i++) {
    const y = y0 + ((y1 - y0) * i) / courses;
    bag.add(
      m.cap,
      painted(
        lathe(
          [
            [Rb - 0.002, y - 0.024],
            [Rb + 0.012, y],
            [Rb - 0.002, y + 0.024],
          ],
          SEG,
        ),
      ),
    );
  }
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * TAU;
    bag.add(m.cap, onWall(Rb, a, (y0 + y1) / 2, 0.022, y1 - y0, 0.01));
    for (const profile of [skin.slice(2, N + 1), skin.slice(N + 1, -2)])
      for (let k = 1; k < profile.length; k++) {
        const [r0, ya] = profile[k - 1];
        const [r1, yb] = profile[k];
        bag.add(m.cap, painted(rod(at(a, r0, ya), at(a, r1, yb), 0.009, 4)));
      }
  }
  for (const y of [y0, y1])
    bag.add(m.metal, hoop(Rb, y - 0.03 * R, y + 0.03 * R, 0.016));

  // End rings of full radius, each with a dark deck inside it.
  for (const [a, b] of [
    [0, ringH],
    [h - ringH, h],
  ]) {
    bag.add(m.metal, ...collar(R - ringW, R, a, b, SEG, true));
    const mid = (a + b) / 2;
    bag.add(
      m.dark,
      endFace(disc(R - ringW, mid), "plate"),
      endFace(disc(R - ringW, mid, true), "plate"),
    );
  }

  // Zigzag struts from each ring to the barrel's collar; long ones below, stubs above.
  const bays = 6;
  const sr = 0.016 + 0.014 * R;
  const foot = R - ringW / 2;
  for (const [end, head, k] of [
    [ringH * 0.6, y0, bays],
    [h - ringH * 0.6, y1, 8],
  ])
    for (let i = 0; i < k; i++) {
      const f = (j: number) => at((j / k) * TAU, foot, end);
      const a = ((i + 0.5) / k) * TAU;
      const to = at(a, Rb + sr * 0.5, head);
      bag.add(m.metal, rod(f(i), to, sr), rod(f(i + 1), to, sr));
      bag.add(m.dark, onWall(Rb, a, head, 0.09 * R, 0.08 * R, 0.035));
    }

  // The oxygen tank: a sphere where there is height for one, else a squat rounded tank.
  const under = y0 - low;
  const gap = 0.05 * (under - ringH);
  const rx = 0.73 * R;
  const ry = Math.min(rx, (under - ringH - 2 * gap) / 2);
  const cy = (ringH + under) / 2;
  const flat = Math.min(1, 0.45 + (0.55 * ry) / rx); // squarer shoulders the squatter it is
  const pow = (v: number) => Math.sign(v) * Math.abs(v) ** flat;
  const lox: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = (i / 14) * Math.PI;
    lox.push([
      Math.max(0.001, rx * pow(Math.sin(t))),
      cy - ry * pow(Math.cos(t)),
    ]);
  }
  bag.add(m.steel, lathe(lox, SEG));
  bag.add(
    m.metal,
    ...collar(
      rx - 0.01,
      rx + 0.012 * R,
      cy - 0.035 * R,
      cy + 0.035 * R,
      SEG,
      true,
    ),
  );
  // Filler boss on top and sump below, with the drain to the deck.
  const pr = 0.022 + 0.012 * R;
  bag.add(
    m.dark,
    rod([0, ringH / 2, 0], [0, cy - ry + 0.01, 0], 0.13 * R, 16),
    rod([0, cy + ry - 0.01, 0], [0, under + 0.02, 0], 0.09 * R, 12),
  );
  // Slung: a pair of tension rods from the equator up to the collar at each strut head.
  for (let i = 0; i < bays; i++) {
    const a = ((i + 0.5) / bays) * TAU;
    bag.add(
      m.dark,
      rod(at(a, rx, cy), at(a, Rb - 0.02 * R, y0 - 0.02 * R), sr * 0.55),
      onWall(rx, a, cy, 0.09 * R, 0.11 * R, 0.035 * R),
    );
  }

  // The one orange band, near the top.
  const bw = Math.min(0.28 * R, 0.09 * h);
  const stripe = y1 - bw / 2 - 0.2 * R;
  bag.add(m.accent, hoop(Rb, stripe - bw / 2, stripe + bw / 2, 0.014));

  // Hydrogen feed line: down the barrel, past the oxygen tank, into the bottom ring.
  const fa = -1.25;
  const out = Rb + pr + 0.014;
  bag.add(
    m.metal,
    rod(at(fa, out, y0), at(fa, out, y1), pr, 10),
    pipe(
      [
        at(fa, out, y1),
        at(fa, out - 0.03 * R, y1 + rise * 0.35),
        at(fa, Rb * 0.78, y1 + rise * 0.55),
      ],
      pr,
      12,
      10,
    ),
    rod(at(fa, out, ringH), at(fa, out, y0), pr, 10),
  );
  const clips = Math.max(3, Math.round((y1 - y0) / 1.3));
  for (let i = 0; i < clips; i++) {
    const y = y0 + ((y1 - y0) * (i + 0.5)) / clips;
    bag.add(m.dark, onWall(Rb, fa, y, pr * 3, 0.06, pr * 2 + 0.03));
  }

  // Fill panel low on the barrel.
  const pa = fa - 0.6;
  const py = y0 + 0.42 * R;
  bag.add(m.metal, onWall(Rb, pa, py, 0.3 * R, 0.34 * R, 0.014));
  bag.add(m.dark, onWall(Rb, pa, py, 0.24 * R, 0.28 * R, 0.022));
}
