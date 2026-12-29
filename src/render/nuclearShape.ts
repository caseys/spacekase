import * as THREE from "three/webgpu";
import { painted as asPaint } from "./merge";
import { endFace } from "./endCaps";
import {
  bellProfile,
  disc,
  flange,
  hoop,
  lathe,
  onWall,
  paintRound,
  pipe,
  ring,
  rod,
  skinOf,
  wall,
  type Bag,
  type Mats,
} from "./partshapes";
import type { Nozzle, PartDef } from "../vessel/catalog";

// Nuclear hardware: the two reactor engines and the light hydrogen tank that feeds them.

type P = [number, number];
type V3 = [number, number, number];
const TAU = Math.PI * 2;

/** A point at angle a, radius r and height y. */
const at = (a: number, r: number, y: number): V3 => [
  Math.cos(a) * r,
  y,
  Math.sin(a) * r,
];
/** A standing cylinder or cone on the axis, from y0 (radius r0) to y1 (radius r1). */
const can = (r0: number, r1: number, y0: number, y1: number, seg: number) =>
  new THREE.CylinderGeometry(r1, r0, y1 - y0, seg).translate(
    0,
    (y0 + y1) / 2,
    0,
  );
const ball = (r: number, p: V3, seg: number, rows = seg >> 1) =>
  new THREE.SphereGeometry(r, seg, rows).translate(...p);
/** The long black bell of a reactor's nozzle. */
const bell = (n: Nozzle, steps: number, seg: number) => {
  const rAt = bellProfile(n);
  return lathe(
    Array.from({ length: steps + 1 }, (_, i): P => {
      const y = (n.len * i) / steps;
      return [rAt(y), y];
    }),
    seg,
  );
};
/** The mounting ring on top, like the other engines'. */
function mount(bag: Bag, m: Mats, R: number, h: number, under: number) {
  bag.add(
    m.dark,
    wall(R, R, under, h),
    endFace(disc(R - 0.005, h - 0.002), "deck"),
    endFace(disc(R - 0.005, under, true), "deck"),
  );
  flange(bag, m, R, h, -1);
  bag.add(m.accent, hoop(R, under, under + 0.06, 0.012));
}

/** The bare reactor: open truss with the pump and lines, shadow shield, pressure vessel, long bell. */
export function reactor(d: PartDef, m: Mats, bag: Bag) {
  const n = d.engine!.nozzles[0];
  const R = d.rTop;
  const under = d.h - 0.12;
  const hose = (pts: V3[], r: number, along = 14) => pipe(pts, r, along, 6);
  const band = (r: number, tube: number, y: number) =>
    ring(r, tube, y, 32, tube > 0.03 ? 5 : 4);
  /** A short round fitting standing at p, its middle. */
  const pot = (r0: number, r1: number, h: number, p: V3, seg = 14) =>
    can(r0, r1, -h / 2, h / 2, seg).translate(...p);

  // Nozzle: the bell with its coolant manifold and stiffening rings.
  const rAt = bellProfile(n);
  bag.add(m.bell, bell(n, 20, 40));
  bag.add(m.metal, band(n.r, 0.018, 0.018));
  for (const f of [0.2, 0.4])
    bag.add(m.metal, band(rAt(n.len * f) + 0.006, 0.014, n.len * f));
  const manY = n.len * 0.64;
  const manR = rAt(manY) + 0.04;
  bag.add(m.copper, band(manR, 0.065, manY));
  bag.add(m.metal, band(rAt(n.len * 0.8) + 0.008, 0.018, n.len * 0.8));
  // Throat collar, joining the bell to the vessel.
  bag.add(
    m.metal,
    pot(0.25, 0.25, 0.12, [0, n.len + 0.01, 0], 28),
    band(0.25, 0.025, n.len - 0.04),
  );

  // Pressure vessel: domed ends, bolted joints.
  const vr = 0.5;
  const v0 = n.len + 0.24;
  const v1 = v0 + 0.95;
  bag.add(
    m.steel,
    wall(vr, vr, v0, v1),
    lathe(
      [
        [0.2, n.len + 0.03],
        [0.34, n.len + 0.07],
        [0.44, n.len + 0.14],
        [vr, v0],
      ],
      40,
    ),
    lathe(
      [
        [vr, v1],
        [0.45, v1 + 0.08],
        [0.34, v1 + 0.13],
        [0.001, v1 + 0.17],
      ],
      40,
    ),
  );
  flange(bag, m, vr, v0, 1);
  flange(bag, m, vr, v1, -1);
  bag.add(m.metal, hoop(vr, v0 + 0.44, v0 + 0.5, 0.012));

  // Control-drum motors in a ring on the top dome.
  for (let i = 0; i < 10; i++) {
    const a = ((i + 0.5) / 10) * TAU;
    bag.add(m.dark, pot(0.065, 0.065, 0.2, at(a, 0.37, v1 + 0.18), 10));
    bag.add(m.metal, pot(0.072, 0.072, 0.045, at(a, 0.37, v1 + 0.11), 10));
    bag.add(m.copper, pot(0.045, 0.03, 0.05, at(a, 0.37, v1 + 0.305), 10));
  }

  // Shadow shield, standing on short posts over the motors.
  const s0 = v1 + 0.4;
  const s1 = s0 + 0.3;
  const edge: P[] = [
    [0.001, s0],
    [0.55, s0],
    [0.58, s0 + 0.03],
    [0.58, s1 - 0.03],
    [0.55, s1],
    [0.001, s1],
  ];
  // Each face on its own, so their edges stay sharp.
  for (let i = 1; i < edge.length; i++)
    bag.add(m.dark, lathe([edge[i - 1], edge[i]], 40));
  bag.add(m.cap, hoop(0.58, s0 + 0.13, s0 + 0.17, 0.006));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    bag.add(
      m.metal,
      rod(at(a, 0.45, v1 + 0.06), at(a, 0.48, s0 + 0.01), 0.025),
    );
  }

  mount(bag, m, R, d.h, under);

  // Open cone truss from the shield up to the mount.
  const low = 0.5;
  const high = 0.82;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const b = ((i + 0.5) / 8) * TAU;
    const c = ((i + 1) / 8) * TAU;
    bag.add(
      m.metal,
      rod(at(a, low, s1 - 0.01), at(b, high, under), 0.028),
      rod(at(b, high, under), at(c, low, s1 - 0.01), 0.028),
      ball(0.048, at(a, low, s1 + 0.005), 6, 4),
      ball(0.048, at(b, high, under - 0.01), 6, 4),
    );
  }
  bag.add(
    m.metal,
    band(low, 0.025, s1 + 0.01),
    band(high, 0.025, under - 0.02),
  );

  // Hydrogen feed duct, fat and insulated, down the middle.
  bag.add(m.cap, can(0.17, 0.17, s1, under, 24));
  for (const f of [0.08, 0.5, 0.92])
    bag.add(m.metal, ring(0.172, 0.022, s1 + (under - s1) * f, 24));
  // Turbopump beside it: pump volute, housing and turbine, with a duct into the main feed.
  const pa = 1.1;
  const py = s1 + 0.34;
  bag.add(m.metal, pot(0.11, 0.11, 0.34, at(pa, 0.34, py)));
  bag.add(m.steel, ball(0.14, at(pa, 0.34, py - 0.18), 12, 8));
  bag.add(m.dark, pot(0.13, 0.09, 0.14, at(pa, 0.34, py + 0.23)));
  bag.add(
    m.metal,
    hose(
      [at(pa, 0.34, py + 0.28), at(pa, 0.3, under - 0.1), at(pa, 0.12, under)],
      0.055,
    ),
    hose(
      [at(pa, 0.34, py - 0.2), at(pa, 0.24, s1 + 0.06), at(pa, 0.1, s1 + 0.16)],
      0.06,
    ),
  );
  // Thin lines round the duct, from the mount down into the shield.
  for (let i = 0; i < 6; i++) {
    const a = 2.3 + i * 0.75;
    bag.add(
      i % 2 ? m.copper : m.steel,
      hose(
        [
          at(a, 0.45, under),
          at(a + 0.25, 0.36, s1 + (under - s1) * 0.6),
          at(a + 0.1, 0.27, s1 + 0.2),
          at(a, 0.3, s1 - 0.02),
        ],
        0.022,
      ),
    );
  }
  // Coolant supply from the pump, past the shield and down the vessel to the manifold.
  for (const [a, mat, r] of [
    [pa - 0.15, m.metal, 0.055],
    [pa + Math.PI, m.copper, 0.038],
  ] as const) {
    bag.add(
      mat,
      hose(
        [
          at(a, 0.34, s1 + 0.2),
          at(a, 0.57, s1 + 0.08),
          at(a, 0.63, s0),
          at(a, 0.58, v1 - 0.1),
          at(a, 0.57, v0 + 0.05),
          at(a, 0.45, n.len - 0.1),
          at(a, manR, manY),
        ],
        r,
        18,
      ),
    );
    for (const y of [v0 + 0.25, v1 - 0.2])
      bag.add(m.metal, rod(at(a, vr, y), at(a, 0.575, y), 0.022));
  }
}

/** A flat cooling fin standing out along +X, `thick` through, from y0 to y1 at its root and at its outer edge. */
function fin(inner: number, outer: number, root: P, tip: P, thick: number) {
  const g = new THREE.BoxGeometry(outer - inner, 1, thick).translate(
    (inner + outer) / 2,
    0,
    0,
  );
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const [y0, y1] = p.getX(i) > (inner + outer) / 2 ? tip : root;
    p.setY(i, p.getY(i) > 0 ? y1 : y0);
  }
  g.computeVertexNormals();
  return g;
}

/** The finned reactor: hydrogen spheres and pump in the open, a wide shield, eight fins, long bell. */
export function reactorfin(d: PartDef, m: Mats, bag: Bag) {
  const n = d.engine!.nozzles[0];
  const R = d.rTop;
  const under = d.h - 0.13;
  const hose = (pts: V3[], r: number) => pipe(pts, r, 20, 8);
  const band = (r: number, tube: number, y: number, seg = 40) =>
    ring(r, tube, y, seg, 5);

  mount(bag, m, R, d.h, under);

  // Shield: dark underside, orange rim, white cone, dark deck.
  const s0 = 3.02;
  const rim = 0.885;
  const top = 3.64;
  const rTop = 0.76;
  bag.add(
    m.dark,
    lathe(
      [
        [0.001, s0],
        [0.45, s0],
        [rim, s0 + 0.12],
      ],
      48,
    ),
    endFace(disc(rTop, top), "deck"),
  );
  bag.add(
    m.accent,
    lathe(
      [
        [rim, s0 + 0.12],
        [0.9, s0 + 0.135],
        [0.9, s0 + 0.24],
        [rim, s0 + 0.255],
      ],
      48,
    ),
  );
  bag.add(
    m.white,
    lathe(
      [
        [rim, s0 + 0.255],
        [rTop, top - 0.025],
        [rTop - 0.025, top],
      ],
      48,
    ),
  );
  bag.add(m.metal, ring(rim - 0.002, 0.012, s0 + 0.255, 56));

  // Open section: two hydrogen spheres, a turbopump, struts.
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * TAU;
    for (const s of [-1, 1]) {
      const b = a + (s * Math.PI) / 8;
      bag.add(m.metal, rod(at(a, 0.72, top), at(b, 0.85, under), 0.022, 8));
    }
  }
  const sy = 4.055;
  const sr = 0.355;
  for (const x of [-0.42, 0.42]) {
    bag.add(m.gold, ball(sr, [x, sy, 0], 28));
    bag.add(m.metal, band(sr + 0.004, 0.014, sy).translate(x, 0, 0));
    bag.add(
      m.dark,
      can(0.13, 0.13, top, sy - sr + 0.04, 16).translate(x, 0, 0),
    );
    bag.add(m.metal, rod([x, sy + sr - 0.02, 0], [x, under, 0], 0.06, 10));
  }
  for (const z of [-0.43, 0.43]) {
    bag.add(m.metal, can(0.13, 0.13, 3.82, 4.14, 16).translate(0, 0, z));
    bag.add(m.dark, ball(0.145, [0, 3.82, z], 16));
    bag.add(m.dark, can(0.09, 0.06, 4.14, under, 16).translate(0, 0, z));
    bag.add(
      m.copper,
      hose(
        [
          [z > 0 ? -0.3 : 0.3, sy - 0.28, z * 0.35],
          [z > 0 ? -0.18 : 0.18, 3.74, z * 0.85],
          [0, 3.82, z],
        ],
        0.04,
      ),
    );
  }
  bag.add(m.dark, can(0.09, 0.09, top, under, 16));

  // Reactor, narrow neck to the throat, and its eight fins.
  const rr = 0.4;
  const y0 = 2.06;
  bag.add(m.dark, wall(rr, rr, y0, s0));
  bag.add(
    m.metal,
    lathe(
      [
        [n.r * 0.3, n.len],
        [rr * 0.72, n.len + 0.1],
        [rr + 0.012, y0],
        [rr + 0.012, y0 + 0.07],
        [rr - 0.01, y0 + 0.07],
      ],
      48,
    ),
    band(rr + 0.004, 0.024, s0 - 0.04),
  );
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * TAU;
    bag.add(
      m.metal,
      fin(rr - 0.01, 0.8, [2.05, 3.02], [2.34, 2.8], 0.045).rotateY(a),
    );
    bag.add(
      m.dark,
      fin(0.79, 0.825, [2.32, 2.82], [2.34, 2.8], 0.07).rotateY(a),
    );
  }

  // Nozzle bell with lip, bands and copper manifold.
  const rAt = bellProfile(n);
  bag.add(m.bell, bell(n, 24, 48));
  bag.add(m.metal, band(n.r - 0.012, 0.018, 0.02, 48));
  for (const f of [0.18, 0.4])
    bag.add(m.bell, band(rAt(n.len * f), 0.016, n.len * f));
  const my = n.len * 0.68;
  const mr = rAt(my) + 0.035;
  bag.add(m.copper, band(mr, 0.055, my));
  for (const a of [0.7, 0.7 + Math.PI])
    bag.add(
      m.copper,
      hose(
        [at(a, mr, my), at(a, 0.36, 1.66), at(a, 0.34, 2), at(a, 0.3, 2.2)],
        0.038,
      ),
    );
}

/** The tank's silver insulation blanket, shared by every one. */
let BLANKET: THREE.Material | null = null;
const blanket = () =>
  (BLANKET ??= new THREE.MeshStandardMaterial({
    color: 0xe1e5ea,
    roughness: 0.42,
    metalness: 0.28,
  }));

/** A light hydrogen tank: an insulated, domed barrel hung between two thin end rings on open struts. */
export function lighttank(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const SEG = 48;
  const open = 0.55 * R; // lattice height at each end
  const Rb = 0.93 * R;
  const ringH = 0.05 + 0.05 * R;
  const ringW = 0.08 * R;
  const rise = open - ringH - 0.04 * R; // the domes stop just short of the decks
  const y0 = open;
  const y1 = h - open;
  /** Radius r at angle a, turning the way rotateY does, as onWall stands things. */
  const round = (r: number, a: number, y: number) => at(-a, r, y);

  // Barrel and both domes in one profile, from the bottom tip to the top one.
  const skin: P[] = [];
  const N = 9;
  const dome = (i: number): P => {
    const t = (i / N) * (Math.PI / 2);
    return [Math.max(0.001, Rb * Math.sin(t)), rise * Math.cos(t)];
  };
  for (let i = 0; i <= N; i++) {
    const [r, dy] = dome(i);
    skin.push([r, y0 - dy]);
  }
  for (let i = N; i >= 0; i--) {
    const [r, dy] = dome(i);
    skin.push([r, y1 + dy]);
  }
  bag.add(skinOf(d, m, blanket()), lathe(skin, SEG));
  const painted = paintRound(d, m, bag, Rb, SEG, y0 + 0.03 * R, y1 - 0.03 * R);

  // Blanket seams: hoops between the courses, gores up the barrel and over the domes.
  const courses = Math.max(2, Math.round((y1 - y0) / (0.95 * R)));
  for (let i = 1; i < courses; i++) {
    const y = y0 + ((y1 - y0) * i) / courses;
    bag.add(
      m.cap,
      asPaint(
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
  const gores = 8;
  for (let i = 0; i < gores; i++) {
    const a = ((i + 0.5) / gores) * TAU;
    bag.add(m.cap, onWall(Rb, a, (y0 + y1) / 2, 0.022, y1 - y0, 0.01));
    for (const profile of [skin.slice(2, N + 1), skin.slice(N + 1, -2)])
      for (let k = 1; k < profile.length; k++) {
        const [r0, ya] = profile[k - 1];
        const [r1, yb] = profile[k];
        bag.add(
          m.cap,
          asPaint(rod(round(r0, a, ya), round(r1, a, yb), 0.009, 4)),
        );
      }
  }
  // Collars where the domes meet the barrel: the struts land on them.
  for (const y of [y0, y1])
    bag.add(m.metal, hoop(Rb, y - 0.03 * R, y + 0.03 * R, 0.016));

  // End rings of full radius, each with a dark deck inside it.
  for (const [a, b] of [
    [0, ringH],
    [h - ringH, h],
  ]) {
    const ri = R - ringW;
    const corners: P[] = [
      [ri, a],
      [R, a],
      [R, b],
      [ri, b],
      [ri, a],
    ];
    // Each face on its own, so their edges stay sharp.
    for (let i = 1; i < corners.length; i++)
      bag.add(m.metal, lathe([corners[i - 1], corners[i]], SEG));
    const mid = (a + b) / 2;
    bag.add(
      m.dark,
      endFace(disc(ri, mid), "plate"),
      endFace(disc(ri, mid, true), "plate"),
    );
  }

  // Lattice: slim struts in a zigzag from ring to collar.
  const bays = 8;
  const sr = 0.016 + 0.01 * R;
  for (const [end, collar] of [
    [ringH * 0.6, y0],
    [h - ringH * 0.6, y1],
  ])
    for (let i = 0; i < bays; i++) {
      const foot = (j: number) => round(R - ringW / 2, (j / bays) * TAU, end);
      const a = ((i + 0.5) / bays) * TAU;
      const head = round(Rb + sr * 0.5, a, collar);
      bag.add(m.metal, rod(foot(i), head, sr), rod(foot(i + 1), head, sr));
      bag.add(m.dark, onWall(Rb, a, collar, 0.09 * R, 0.09 * R, 0.035));
    }

  // The one orange band, near the top, unless a pattern is there.
  const stripe = y1 - 0.34 * R;
  if (!painted)
    bag.add(m.accent, hoop(Rb, stripe - 0.13 * R, stripe + 0.13 * R, 0.014));

  // Feed line down one side, turning into each dome at its ends.
  const fa = -1.25;
  const pr = 0.022 + 0.012 * R;
  const out = Rb + pr + 0.014;
  bag.add(m.metal, rod(round(out, fa, y0), round(out, fa, y1), pr, 10));
  for (const [y, dir] of [
    [y0, -1],
    [y1, 1],
  ])
    bag.add(
      m.metal,
      pipe(
        [
          round(out, fa, y),
          round(out - 0.03 * R, fa, y + dir * rise * 0.35),
          round(Rb * 0.78, fa, y + dir * rise * 0.55),
        ],
        pr,
        12,
        10,
      ),
    );
  const clips = Math.max(3, Math.round((y1 - y0) / 1.3));
  for (let i = 0; i < clips; i++) {
    const y = y0 + ((y1 - y0) * (i + 0.5)) / clips;
    bag.add(m.dark, onWall(Rb, fa, y, pr * 3, 0.06, pr * 2 + 0.03));
  }

  // Fill panel low down.
  const pa = fa - 0.6;
  const py = y0 + 0.42 * R;
  bag.add(m.metal, onWall(Rb, pa, py, 0.3 * R, 0.34 * R, 0.014));
  bag.add(m.dark, onWall(Rb, pa, py, 0.24 * R, 0.28 * R, 0.022));
}
