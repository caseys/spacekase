/** The two-seat cabin (pod.duo): the eight-sided lander and the two rover cabs. Part axes: +Y up, +Z forward. */
import { painted as asPaint, unshared } from "./merge";
import * as THREE from "three/webgpu";
import { mirrorsCrew } from "./crewMirror";
import type { PartDef } from "../vessel/catalog";
import { endFace } from "./endCaps";
import { patternOf } from "./paints";
import { Bag, disc, hoop, rod, wall, type Mats } from "./partshapes";
import { panesOf, type Seat } from "./seatRoom";

type V2 = [number, number];
type Geo = THREE.BufferGeometry;
type Put = (mat: THREE.Material, ...g: Geo[]) => void;

let own: ReturnType<typeof makeOwn> | null = null;
function makeOwn() {
  return {
    /** Real glass: what is behind it shows. */
    glass: new THREE.MeshStandardMaterial({
      color: 0x9cc4dc,
      transparent: true,
      opacity: 0.22,
      roughness: 0.04,
      metalness: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    /** A lander's small windows: dark from outside. */
    pane: mirrorsCrew(
      new THREE.MeshStandardMaterial({
        color: 0x0d1822,
        roughness: 0.08,
        metalness: 0.6,
      }),
    ),
    lamp: new THREE.MeshBasicMaterial({ color: 0xfff4e0 }),
    screen: new THREE.MeshBasicMaterial({ color: 0x58c8a0 }),
  };
}

const box = (
  w: number,
  h: number,
  l: number,
  x: number,
  y: number,
  z: number,
) => new THREE.BoxGeometry(w, h, l).translate(x, y, z);
/** A flat outline with holes, t thick, centred on its thickness along +Z. */
function slab(outline: V2[], holes: V2[][], t: number) {
  const s = new THREE.Shape(outline.map((p) => new THREE.Vector2(...p)));
  s.holes = holes.map(
    (h) => new THREE.Path(h.map((p) => new THREE.Vector2(...p))),
  );
  return new THREE.ExtrudeGeometry(s, {
    depth: t,
    bevelEnabled: false,
  }).translate(0, 0, -t / 2);
}
/** The same for an outline given as (z, y): a wall along the side at x. */
const side = (x: number, outline: V2[], holes: V2[][], t: number) =>
  slab(outline, holes, t)
    .rotateY(-Math.PI / 2)
    .translate(x, 0, 0);
const corners = (z0: number, z1: number, y0: number, y1: number): V2[] => [
  [z0, y0],
  [z1, y0],
  [z1, y1],
  [z0, y1],
];
/** A round hatch on a face that looks along +Z, its face at z. */
function port(put: Put, m: Mats, y: number, z: number, r: number) {
  const flat = (g: Geo, at: number) =>
    g.rotateX(Math.PI / 2).translate(0, y, at);
  put(
    m.metal,
    flat(new THREE.CylinderGeometry(r, r, 0.07, 36), z - 0.02),
    new THREE.TorusGeometry(r * 0.9, r * 0.09, 8, 36).translate(
      0,
      y,
      z + 0.012,
    ),
  );
  put(
    m.dark,
    flat(new THREE.CylinderGeometry(r * 0.78, r * 0.78, 0.03, 36), z + 0.012),
  );
  put(m.metal, box(r * 0.8, 0.035, 0.035, 0, y, z + 0.045));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    put(
      m.dark,
      box(
        0.035,
        0.035,
        0.02,
        Math.cos(a) * r * 0.9,
        y + Math.sin(a) * r * 0.9,
        z + 0.035,
      ),
    );
  }
}
/** The round hatch on the roof, its top at y. */
function topHatch(put: Put, m: Mats, r: number, y0: number, y: number) {
  put(m.metal, wall(r, r, y0, y), hoop(r, y - 0.03, y, 0.015));
  put(m.dark, endFace(disc(r, y - 0.003), "hatch"));
}

// ---- The lander -----------------------------------------------------------------------------

/** Eight sides, flat ones to the front, back and both flanks: from radius r0 at y0 to r1 at y1. */
function eight(r0: number, r1: number, y0: number, y1: number) {
  const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, 8, 1, true, Math.PI / 8)
    .translate(0, (y0 + y1) / 2, 0)
    .toNonIndexed();
  g.computeVertexNormals();
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, uv.getX(i) * 8, (uv.getY(i) * (y1 - y0)) / 2 + y0 / 2);
  return g;
}
const R = 1.82;
const FLAT = Math.cos(Math.PI / 8);

function lander(d: PartDef, m: Mats, put: Put, painted: boolean) {
  const o = own!;
  // A window ahead of each seat, over the joint's hatch, where its eye looks out (seatRoom.ts).
  const { frame, glass } = panesOf(d);
  put(m.metal, ...frame);
  put(o.pane, ...glass);
  const a = R * FLAT;
  /** Something made at a face that looks along +Z, turned to face k of the eight (0: the front, 4: the back). */
  const face = (k: number, mat: THREE.Material, ...g: Geo[]) =>
    put(mat, ...g.map((x) => x.rotateY((k * Math.PI) / 4)));
  put(
    m.metal,
    wall(1.85, 1.85, 0, 0.14),
    hoop(1.85, 0, 0.03, 0.012),
    hoop(1.85, 0.11, 0.14, 0.012),
  );
  put(m.dark, endFace(disc(1.85, 0.001, true), "deck"), disc(1.85, 0.139));
  put(m.white, eight(R, R, 0.14, 1.35), eight(R, 1.2, 1.35, 1.78));
  if (!painted) put(m.accent, asPaint(eight(R + 0.008, R + 0.008, 0.38, 0.48)));
  // Its paint: a V under each flank window, bars cut at 45 degrees under the stores, the shoulders behind in the color.
  else {
    for (const k of [2, -2]) {
      const v = (lo: number, hi: number, rise: number): V2[] => [
        [-0.64, lo],
        [0, lo + rise],
        [0.64, lo],
        [0.64, hi],
        [0, hi + rise],
        [-0.64, hi],
      ];
      face(
        k,
        m.accent,
        asPaint(slab(v(0.24, 0.37, 0.23), [], 0.008).translate(0, 0, a)),
      );
      face(
        k,
        m.second,
        asPaint(slab(v(0.15, 0.18, 0.23), [], 0.008).translate(0, 0, a)),
      );
    }
    for (const k of [3, -3])
      [-0.42, -0.14, 0.14].forEach((x, i) => {
        const bar: V2[] = [
          [x, 0.2],
          [x + 0.16, 0.2],
          [x + 0.44, 0.48],
          [x + 0.28, 0.48],
        ];
        const mat = i === 2 ? m.second : m.accent;
        face(k, mat, asPaint(slab(bar, [], 0.008).translate(0, 0, a)));
      });
    for (const k of [2, 3, 4, -3, -2])
      face(
        k,
        m.accent,
        asPaint(
          new THREE.CylinderGeometry(
            1.206,
            R + 0.006,
            0.43,
            1,
            1,
            true,
            -Math.PI / 8,
            Math.PI / 4,
          ).translate(0, 1.565, 0),
        ),
      );
  }
  put(m.metal, eight(R + 0.014, R + 0.004, 1.32, 1.38));
  put(
    m.white,
    new THREE.CircleGeometry(1.2, 8, Math.PI / 8)
      .rotateX(-Math.PI / 2)
      .translate(0, 1.78, 0),
  );
  topHatch(put, m, 0.72, 1.76, 1.9);
  // The front: the joint's round hatch.
  port(put, m, 0.75, a + 0.015, 0.46);
  // The back: the door, with a round window, and the rungs under it.
  const door: V2[] = [
    [-0.46, 0.34],
    [0.46, 0.34],
    [0.52, 0.4],
    [0.52, 1.24],
    [0.46, 1.3],
    [-0.46, 1.3],
    [-0.52, 1.24],
    [-0.52, 0.4],
  ];
  face(4, m.metal, slab(door, [], 0.05).translate(0, 0, a));
  face(
    4,
    m.steel,
    slab(
      door.map(([x, y]) => [x * 0.86, 0.82 + (y - 0.82) * 0.9] as V2),
      [],
      0.03,
    ).translate(0, 0, a + 0.035),
  );
  face(
    4,
    o.pane,
    new THREE.CircleGeometry(0.16, 28).translate(0, 1.0, a + 0.052),
  );
  face(
    4,
    m.metal,
    new THREE.TorusGeometry(0.17, 0.028, 8, 32).translate(0, 1.0, a + 0.052),
  );
  face(4, m.accent, box(0.2, 0.035, 0.035, 0.22, 0.62, a + 0.07));
  face(4, m.dark, box(0.06, 0.1, 0.02, -0.4, 1.08, a + 0.052));
  face(4, m.dark, box(0.06, 0.1, 0.02, -0.4, 0.55, a + 0.052));
  for (const x of [-0.17, 0.17])
    put(m.metal, rod([x, 0.02, -1.875], [x, 0.34, -1.875], 0.018));
  for (const y of [0.08, 0.26])
    put(m.metal, rod([-0.17, y, -1.875], [0.17, y, -1.875], 0.014));
  // Windows that look down at the ground: hoods that lean out at the top, on the two faces beside the front.
  const lean = Math.atan2(0.26, 0.72);
  for (const k of [1, -1]) {
    const w = 0.92;
    const hood = (x: number, t: number) =>
      slab(
        [
          [0, 0.54],
          [0.06, 0.54],
          [0.32, 1.26],
          [0, 1.34],
        ],
        [],
        t,
      )
        .rotateY(-Math.PI / 2)
        .translate(x, 0, a - 0.01);
    face(k, m.white, hood(0, w));
    face(k, m.metal, hood(w / 2, 0.05), hood(-w / 2, 0.05));
    const onIt = (g: Geo, out: number) =>
      g
        .translate(0, 0, out)
        .rotateX(lean)
        .translate(0, 0.9, a + 0.18);
    face(k, m.dark, onIt(box(0.78, 0.64, 0.02, 0, 0, 0), 0.004));
    face(k, o.pane, onIt(box(0.7, 0.56, 0.02, 0, 0, 0), 0.012));
    face(k, m.metal, onIt(box(0.035, 0.56, 0.02, 0, 0, 0), 0.02));
  }
  // A square window in each flank.
  for (const k of [2, -2]) {
    face(k, m.metal, box(0.82, 0.62, 0.05, 0, 0.92, a));
    face(k, m.dark, box(0.74, 0.54, 0.05, 0, 0.92, a + 0.008));
    face(k, o.pane, box(0.66, 0.46, 0.05, 0, 0.92, a + 0.016));
  }
  // Stores and handrails on the faces beside the door.
  for (const k of [3, -3]) {
    face(k, m.steel, box(0.8, 0.52, 0.09, 0, 0.84, a + 0.035));
    face(k, m.dark, box(0.72, 0.02, 0.012, 0, 0.84, a + 0.082));
    face(k, m.metal, box(0.09, 0.05, 0.02, 0, 0.98, a + 0.085));
    for (const x of [-0.52, 0.52]) {
      face(k, m.accent, rod([x, 0.6, a + 0.07], [x, 1.2, a + 0.07], 0.018));
      for (const y of [0.62, 1.18])
        face(k, m.metal, box(0.03, 0.03, 0.08, x, y, a + 0.035));
    }
  }
}

// ---- The rover cab --------------------------------------------------------------------------

const T = 0.07;
/** What the two cabs differ by. hx, hz: half width and depth; door: its middle, along the right side; back: how far the window beside the seats reaches, right and left. */
interface Cab {
  hx: number;
  hz: number;
  door: number;
  back: [number, number];
  /** A second window, behind the door: from, to. */
  rear?: [number, number];
  /** Seats: how far either side of the middle, and how wide. */
  seat: [number, number];
  /** Headlights: out from the middle, and the width of their housing. */
  head: [number, number];
}
const WIDE: Cab = {
  hx: 1.6,
  hz: 1.35,
  door: -0.76,
  back: [-0.32, -1.08],
  seat: [0.62, 0.66],
  head: [1.12, 0.46],
};
const LONG: Cab = {
  hx: 0.95,
  hz: 2,
  door: 0,
  back: [0.48, 0.35],
  rear: [-1.65, -0.98],
  seat: [0.42, 0.6],
  head: [0.66, 0.36],
};
/** A cab's side, as (z, y). */
const profile = (hz: number): V2[] => [
  [0.1 - hz, 0],
  [hz - 0.12, 0],
  [hz, 0.13],
  [hz, 0.98],
  [hz - 0.13, 1.05],
  [hz - 0.62, 1.8],
  [hz - 0.73, 1.86],
  [0.1 - hz, 1.86],
  [-hz, 1.76],
  [-hz, 0.1],
];
/** The side window beside the seats; back: how far it reaches. */
const sideWindow = (hz: number, back: number): V2[] => [
  [back, 1.0],
  [hz - 0.28, 1.0],
  [hz - 0.7, 1.68],
  [back, 1.68],
];

/** painted: it wears a pattern, a bold panel on each side ahead of the door in place of the thin stripes. */
function rover(c: Cab, m: Mats, put: Put, painted: boolean) {
  const { hx: HX, hz: HZ, door: dz } = c;
  const PROFILE = profile(HZ);
  const o = own!;
  const inX = HX - T;
  // Its right side (+X) has the door, with a window of its own.
  const doorWindow = corners(dz - 0.22, dz + 0.22, 1.05, 1.62);
  const right = sideWindow(HZ, c.back[0]);
  const left = sideWindow(HZ, c.back[1]);
  const behind = c.rear ? [corners(...c.rear, 1.08, 1.62)] : [];
  put(m.white, side(HX - T / 2, PROFILE, [right, doorWindow, ...behind], T));
  put(m.white, side(-HX + T / 2, PROFILE, [left, ...behind], T));
  for (const s of [-1, 1])
    for (const w of behind) {
      put(o.glass, side(s * (HX - T / 2), w, [], 0.012));
      w.forEach(([z0, y0], i) => {
        const [z1, y1] = w[(i + 1) % w.length];
        put(m.metal, rod([s * HX, y0, z0], [s * HX, y1, z1], 0.022));
      });
    }
  put(o.glass, side(HX - T / 2, right, [], 0.012));
  put(o.glass, side(-HX + T / 2, left, [], 0.012));
  put(o.glass, side(HX - T / 2, doorWindow, [], 0.012));
  const door = corners(dz - 0.37, dz + 0.37, 0.15, 1.75);
  const inner = corners(dz - 0.32, dz + 0.32, 0.2, 1.7);
  put(m.metal, side(HX + 0.006, door, [inner], 0.02));
  put(m.steel, side(HX + 0.004, inner, [doorWindow], 0.012));
  put(m.dark, box(0.04, 0.04, 0.16, HX + 0.03, 0.72, dz + 0.2));
  // A step in the sill, under the door, and a grab rail each side of it: the way up.
  put(m.dark, box(0.08, 0.035, 0.42, HX + 0.03, 0.095, dz));
  for (const z of [dz - 0.43, dz + 0.42]) {
    put(m.accent, rod([HX + 0.06, 0.3, z], [HX + 0.06, 1.5, z], 0.018));
    for (const y of [0.32, 1.48])
      put(m.metal, box(0.07, 0.03, 0.03, HX + 0.025, y, z));
  }
  // Rubbing strips round the windows.
  for (const [s, w] of [
    [1, right],
    [-1, left],
  ] as const) {
    for (let i = 0; i < w.length; i++) {
      const [z0, y0] = w[i];
      const [z1, y1] = w[(i + 1) % w.length];
      put(m.metal, rod([s * HX, y0, z0], [s * HX, y1, z1], 0.022));
    }
    // The stripe: below the windows, round the door.
    const run = (z0: number, z1: number) =>
      put(m.accent, box(0.016, 0.12, z1 - z0, s * HX, 0.82, (z0 + z1) / 2));
    if (painted) {
      // Bars that lean at 45 degrees: a wide one in the color, a dark one, a thin one.
      const from = dz + 0.5;
      const bar = (mat: THREE.Material, z: number, w: number, top: number) => {
        const lean: V2[] = [
          [z, 0.2],
          [z + w, 0.2],
          [z + w + top - 0.2, top],
          [z + top - 0.2, top],
        ];
        put(mat, side(s * (HX + 0.006), lean, [], 0.012));
      };
      bar(m.accent, from, 0.42, 0.95);
      bar(m.second, from + 0.56, 0.1, 0.95);
      bar(m.accent, from + 0.78, 0.07, 0.66);
    } else if (s > 0) {
      run(dz + 0.37, HZ);
      run(-HZ, dz - 0.37);
      put(m.accent, box(0.016, 0.12, 0.64, HX + 0.012, 0.82, dz));
    } else run(-HZ, HZ);
    put(m.dark, box(0.06, 0.09, 2 * HZ - 0.34, s * (HX - 0.01), 0.08, 0));
  }
  // Floor, nose and its underside, hood, back, roof.
  const across = inX * 2;
  /** A plate right across, from one point of the side's outline to another. */
  const plate = (a: V2, b: V2, mat: THREE.Material, t = T) => {
    const dz = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dz, dy);
    put(
      mat,
      new THREE.BoxGeometry(across, t, len)
        .translate(0, t / 2, 0)
        .rotateX(-Math.atan2(dy, dz))
        .translate(0, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2),
    );
  };
  // (walked round the outline, so that each plate's thickness goes inward)
  plate([0.1 - HZ, 0], [HZ - 0.12, 0], m.steel);
  plate([HZ - 0.12, 0], [HZ, 0.13], m.steel);
  put(m.white, box(across, 0.86, T, 0, 0.55, HZ - T / 2));
  plate([HZ, 0.98], [HZ - 0.13, 1.05], m.white);
  plate([HZ - 0.62, 1.8], [HZ - 0.73, 1.86], m.white);
  plate([HZ - 0.73, 1.86], [0.1 - HZ, 1.86], m.white);
  plate([0.1 - HZ, 1.86], [-HZ, 1.76], m.white);
  put(m.white, box(across, 1.66, T, 0, 0.93, -HZ + T / 2));
  plate([-HZ, 0.1], [0.1 - HZ, 0], m.steel);
  // The windscreen: glass, a post in its middle, bars above and below, and two wipers.
  const low: V2 = [HZ - 0.14, 1.06];
  const high: V2 = [HZ - 0.61, 1.79];
  const at = (x: number, t: number, out = 0): [number, number, number] => [
    x,
    low[1] + (high[1] - low[1]) * t + out * 0.54,
    low[0] + (high[0] - low[0]) * t + out * 0.84,
  ];
  const glass = new THREE.PlaneGeometry(
    across,
    Math.hypot(high[0] - low[0], high[1] - low[1]),
  )
    .rotateX(-Math.atan2(low[0] - high[0], high[1] - low[1]))
    .translate(0, (low[1] + high[1]) / 2, (low[0] + high[0]) / 2);
  put(o.glass, glass);
  for (const x of [-inX, 0, inX])
    put(m.white, rod(at(x, -0.04), at(x, 1.04), x ? 0.045 : 0.03));
  put(m.white, rod(at(-HX, 0), at(HX, 0), 0.04));
  put(m.white, rod(at(-HX, 1), at(HX, 1), 0.045));
  for (const s of [-1, 1])
    put(
      m.dark,
      rod(
        at(s * (HX / 6.4), 0.03, 0.03),
        at(s * HX * 0.59375, 0.3, 0.03),
        0.012,
      ),
    );
  // The joints: a round hatch in the nose and one in the back.
  port(put, m, 0.56, HZ, 0.4);
  const back: Geo[][] = [];
  const mats: THREE.Material[] = [];
  port(
    (mat, ...g) => {
      mats.push(mat);
      back.push(g);
    },
    m,
    0.6,
    HZ,
    0.46,
  );
  back.forEach((g, i) => put(mats[i], ...g.map((x) => x.rotateY(Math.PI))));
  const [lx, lw] = c.head;
  for (const s of [-1, 1]) {
    // The stripe either side of them, headlights on the nose and tail lamps behind.
    put(m.accent, box(HX - 0.46, 0.12, 0.016, s * (HX - 0.57), 0.82, HZ));
    put(m.accent, box(HX - 0.52, 0.12, 0.016, s * (HX - 0.54), 0.82, -HZ));
    put(m.dark, box(lw, 0.24, 0.05, s * lx, 0.45, HZ));
    for (const x of [-0.1, 0.1])
      put(
        o.lamp,
        new THREE.CircleGeometry((lw * 0.08) / 0.46, 24).translate(
          s * lx + (x * lw) / 0.46,
          0.45,
          HZ + 0.027,
        ),
      );
    put(m.dark, box(0.2, 0.1, 0.03, s * (HX - 0.35), 0.42, -HZ));
    put(m.accent, box(0.14, 0.05, 0.01, s * (HX - 0.35), 0.42, -HZ - 0.02));
    // Roof rails.
    put(
      m.dark,
      box(0.05, 0.05, 2 * HZ - 0.6, s * (0.8125 * HX - 0.15), 1.88, -0.32),
    );
  }
  topHatch(put, m, 0.56, 1.85, 1.9);
  put(m.dark, box(0.9, 0.08, 0.1, 0, 1.89, HZ - 0.73)); // the lamp bar's housing
  // Inside: two seats with headrests, and a dashboard with a wheel to steer by.
  put(m.dark, box(across, 0.03, 2 * HZ - 0.15, 0, 0.085, 0));
  const [sx, sw] = c.seat;
  const k = sw / 0.66;
  for (const x of [-sx, sx]) {
    put(m.metal, box(0.36, 0.34, 0.36, x, 0.27, HZ - 1.47));
    put(m.dark, box(sw, 0.13, 0.6, x, 0.49, HZ - 1.41));
    const lie = (g: Geo) => g.rotateX(-0.12).translate(x, 0.52, HZ - 1.73);
    put(m.dark, lie(box(sw, 0.86, 0.13, 0, 0.43, 0)));
    put(m.accent, lie(box(0.14, 0.68, 0.02, 0, 0.4, 0.072)));
    put(m.metal, lie(box(0.16, 0.12, 0.04, 0, 0.91, 0)));
    put(m.dark, lie(box(0.36, 0.24, 0.14, 0, 1.06, 0.02)));
    for (const s of [-1, 1])
      put(m.dark, box(0.07, 0.11, 0.5, x + s * 0.34 * k, 0.6, HZ - 1.45));
  }
  // Handles to hold on by, over each seat under the roof and inside the door.
  for (const s of [-1, 1]) {
    const x = s * (inX - 0.06);
    put(m.accent, rod([x, 1.66, HZ - 1.95], [x, 1.66, HZ - 1.35], 0.016));
    for (const z of [HZ - 1.95, HZ - 1.35])
      put(m.metal, box(0.07, 0.03, 0.03, x + s * 0.03, 1.66, z));
  }
  put(
    m.accent,
    rod([inX - 0.05, 0.75, dz - 0.22], [inX - 0.05, 1.3, dz - 0.22], 0.016),
  );
  put(m.dark, box(0.04, 0.05, 0.16, inX - 0.03, 0.95, dz + 0.2));
  put(m.dark, box(across, 0.3, 0.3, 0, 0.83, HZ - 0.23));
  put(m.metal, box(across, 0.03, 0.34, 0, 0.995, HZ - 0.24));
  put(m.metal, box(0.34 * k, 0.5, 0.7, 0, 0.34, HZ - 0.8));
  for (const x of [0.3, 0.78, -0.5])
    put(o.screen, box(0.34 * k, 0.14, 0.01, (x * sx) / 0.62, 0.89, HZ - 0.385));
  put(m.metal, rod([sx, 0.85, HZ - 0.37], [sx, 0.92, HZ - 0.63], 0.025));
  put(
    m.dark,
    new THREE.TorusGeometry(0.17, 0.025, 8, 32)
      .rotateX(-0.45)
      .translate(sx, 0.94, HZ - 0.65),
  );
  if (!c.rear) return;
  // The long cab's body: a chest across the back, and hatches of stores flat on its sides.
  put(m.metal, box(across, 0.55, 0.55, 0, 0.37, 0.4 - HZ));
  put(m.dark, box(across, 0.03, 0.57, 0, 0.66, 0.4 - HZ));
  for (const s of [-1, 1]) {
    const flat = (z: number, w: number) => {
      put(m.steel, box(0.012, 0.52, w, s * (HX + 0.004), 0.44, z));
      put(m.dark, box(0.012, 0.035, 0.16, s * (HX + 0.011), 0.6, z));
    };
    flat(-1.62, 0.6);
    flat(-0.98, 0.6);
    if (s < 0) {
      flat(-0.25, 0.7);
      flat(0.6, 0.7);
    } else flat(0.95, 0.9);
  }
}

/** A rover cab's two seats, as seatRoom.ts has them: the driver's first, at the wheel. None for the lander. */
export function cabSeats(d: PartDef): Seat[] | undefined {
  const c =
    d.shape === "duorover" ? WIDE : d.shape === "duolong" ? LONG : undefined;
  if (!c) return;
  const [sx] = c.seat;
  return [sx, -sx].map((x) => ({
    at: [x, 0.7, c.hz - 1.7],
    up: [0, 1, 0],
    face: [0, 0, 1],
  }));
}

/** The meshes of each, made once per version. */
const made = new WeakMap<PartDef, [THREE.BufferGeometry, THREE.Material][]>();

export function addDuo(g: THREE.Group, d: PartDef, m: Mats): boolean {
  const c =
    d.shape === "duorover" ? WIDE : d.shape === "duolong" ? LONG : undefined;
  if (d.shape !== "duolander" && !c) return false;
  own ??= makeOwn();
  let baked = made.get(d);
  if (!baked) {
    const bag = new Bag();
    // (all without an index, so that they can be merged)
    const put: Put = (mat, ...geos) =>
      bag.add(mat, ...geos.map((x) => (x.index ? unshared(x) : x)));
    if (c) rover(c, m, put, !!patternOf(d));
    else lander(d, m, put, !!patternOf(d));
    made.set(d, (baked = bag.bake().map((b) => [b.geo, b.mat])));
  }
  for (const [geo, mat] of baked) {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = mat !== own.glass;
    g.add(o);
  }
  if (d.light) {
    // The lamp bar's glass: the flight hangs its light on it (render/rocket.ts).
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.045), own.lamp);
    lens.name = "lightLens";
    lens.position.set(0, 1.89, (c?.hz ?? 0) - 0.678);
    g.add(lens);
  }
  return true;
}
