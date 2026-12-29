import {
  beam,
  coupler,
  cube,
  girder,
  hub,
  openbay,
  panel,
} from "./frameShapes";
import { painted, paintOf } from "./merge";
import { shineAs } from "./shine";
import { claw, clawMoves } from "./clawShape";
import { lighttank, reactor, reactorfin } from "./nuclearShape";
import { classicRocket, openStruts, shuttleTank, twoTanks } from "./tankStyles";
import { dockHub, dockInline, dockShield, noseCover } from "./dockHub";
import { bolted, endFace, hatchFaces } from "./endCaps";
import { cockpitRoof, hatchDoor } from "./hatchSwing";
import { roof, tinted } from "./flightDeck";
import { HULL_SHAPES, hullMoves, hullPaint, type HullLay } from "./shuttleHull";
import { shuttleWing, wingMoves } from "./shuttleWings";
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Nozzle, PartDef } from "../vessel/catalog";
import { plateDepths } from "../vessel/enginePlate";
import { panesOf } from "./seatRoom";
import { patternOf, type PaintRole, type Zone } from "./paints";

// Structural part shapes: tanks, adapters, decouplers, noses, solids, engines and fairing bases.
// Everything of one material is merged into one mesh and kept per part, so a part costs a few draw
// calls however much detail it has, and copies share the same buffers.

export interface Mats {
  white: THREE.Material;
  steel: THREE.Material;
  foam: THREE.Material;
  accent: THREE.Material;
  /** The agency's second color. */ second: THREE.Material;
  /** Heat tiles, and gold foil. */ tile: THREE.Material;
  foil: THREE.Material;
  cap: THREE.Material;
  dark: THREE.Material;
  metal: THREE.Material;
  bell: THREE.Material;
  gold: THREE.Material;
  copper: THREE.Material;
  stripes: THREE.Material;
  nose: THREE.Material;
  shield: THREE.Material;
  /** For a plane: smooth joints, and a line along its sides in place of bands. */ sleek?: boolean;
}

type Geo = THREE.BufferGeometry;
type V3 = [number, number, number];
export class Bag {
  private readonly by = new Map<THREE.Material, Geo[]>();
  add(mat: THREE.Material, ...g: Geo[]) {
    let l = this.by.get(mat);
    if (!l) this.by.set(mat, (l = []));
    l.push(...g);
  }
  bake(): Baked {
    return [...this.by].map(([mat, geos]) => {
      const geo = mergeGeometries(geos);
      paintOf(geos, geo);
      return { mat, geo };
    });
  }
}
type Baked = { mat: THREE.Material; geo: Geo }[];

const TAU = Math.PI * 2;
const segs = (r: number) => (r > 2.5 ? 72 : r > 1.2 ? 56 : 40);
const UP = new THREE.Vector3(0, 1, 0);

export const lathe = (pts: [number, number][], seg: number) =>
  new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(r, y)),
    seg,
  );

/** Open skin wall from y0 to y1. The texture keeps its size: 2 m tiles up, about 0.47 m panels round. */
export function wall(r0: number, r1: number, y0: number, y1: number) {
  const g = new THREE.CylinderGeometry(
    r1,
    r0,
    y1 - y0,
    segs(Math.max(r0, r1)),
    1,
    true,
  ).translate(0, (y0 + y1) / 2, 0);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const round = Math.max(1, Math.round(Math.max(r0, r1) / 0.9));
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, uv.getX(i) * round, uv.getY(i) * ((y1 - y0) / 2) + y0 / 2);
  return g;
}
/** An open ring of wall, `out` proud of radius r. Like a box on the wall it is marked as paint is, so that all that is fitted to a wall keeps its order far off. */
export const hoop = (r: number, y0: number, y1: number, out = 0.006) =>
  painted(
    lathe(
      [
        [r - 0.01, y0],
        [r + out, y0],
        [r + out, y1],
        [r - 0.01, y1],
      ],
      segs(r),
    ),
  );
export const disc = (r: number, y: number, down = false) =>
  new THREE.CircleGeometry(r, segs(r))
    .rotateX(down ? Math.PI / 2 : -Math.PI / 2)
    .translate(0, y, 0);
/** A shallow end dome inside the flange, so a bare tank end doesn't look like a lid. */
function dome(r: number, y: number, rise: number) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    pts.push([
      Math.max(0.001, r * Math.cos((t * Math.PI) / 2)),
      y + rise * Math.sin((t * Math.PI) / 2),
    ]);
  }
  // Lathe faces follow the profile's direction: run a downward dome from its tip so it faces out.
  return lathe(rise < 0 ? pts.reverse() : pts, segs(r));
}

/** A box standing on the wall at angle a: w round, h up, t out. */
export const onWall = (
  r: number,
  a: number,
  y: number,
  w: number,
  h: number,
  t: number,
) =>
  painted(
    new THREE.BoxGeometry(t, h, w)
      .translate(r + t / 2 - 0.004, y, 0)
      .rotateY(a),
  );
/** A bolted joint ring at a stack end; y is the end, dir +1 the bottom one (it runs upward). */
export function flange(bag: Bag, m: Mats, r: number, y: number, dir: 1 | -1) {
  if (m.sleek) {
    bag.add(
      m.dark,
      hoop(r, Math.min(y, y + dir * 0.006), Math.max(y, y + dir * 0.006), 5e-4),
    );
    return;
  }
  bag.add(
    m.metal,
    bolted(
      hoop(r, Math.min(y, y + dir * 0.07), Math.max(y, y + dir * 0.07), 0.014),
      r,
      y + dir * 0.035,
    ),
  );
}

/** A plane's line in the player's colour, along both its sides: above its wings and windows, below the cockpit's hole. */
function sideLine(
  bag: Bag,
  m: Mats,
  r0: number,
  r1: number,
  y0: number,
  y1: number,
) {
  for (const a of [0.62, Math.PI - 0.62])
    bag.add(
      m.accent,
      painted(
        new THREE.CylinderGeometry(
          r1 + 0.004,
          r0 + 0.004,
          y1 - y0,
          4,
          1,
          true,
          a + Math.PI / 2 - 0.06,
          0.12,
        ).translate(0, (y0 + y1) / 2, 0),
      ),
    );
}
/** A thin rod or pipe between two points. */
export function rod(a: V3, b: V3, r: number, sides = 6) {
  const from = new THREE.Vector3(...a);
  const d = new THREE.Vector3(...b).sub(from);
  const len = d.length();
  return new THREE.CylinderGeometry(r, r, len, sides, 1, true)
    .translate(0, len / 2, 0)
    .applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()),
    )
    .translate(from.x, from.y, from.z);
}
export const pipe = (pts: V3[], r: number, along = 16, sides = 7) =>
  new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))),
    along,
    r,
    sides,
  );
export const ring = (
  R: number,
  r: number,
  y: number,
  seg = segs(R),
  sides = 4,
) =>
  new THREE.TorusGeometry(R, r, sides, seg)
    .rotateX(Math.PI / 2)
    .translate(0, y, 0);

// ---- Station hardware ----------------------------------------------------------------------
/** Boxes of cells on a frame, on a short arm from the side they hang on. */
function rack(d: PartDef, m: Mats, bag: Bag) {
  const x0 = -d.srfR;
  const h = d.h;
  bag.add(
    m.metal,
    new THREE.BoxGeometry(0.05, h, 0.7).translate(x0 + 0.03, h / 2, 0),
  );
  for (let i = 0; i < 3; i++) {
    for (const z of [-0.17, 0.17]) {
      const y = (h * (i + 0.5)) / 3;
      bag.add(
        (i + (z > 0 ? 1 : 0)) % 2 ? m.white : m.steel,
        new THREE.BoxGeometry(0.34, h / 3 - 0.04, 0.31).translate(
          x0 + 0.22,
          y,
          z,
        ),
      );
      bag.add(
        m.dark,
        new THREE.BoxGeometry(0.012, 0.05, 0.2).translate(
          x0 + 0.395,
          y + 0.06,
          z,
        ),
      );
      bag.add(
        m.accent,
        new THREE.BoxGeometry(0.012, 0.025, 0.09).translate(
          x0 + 0.395,
          y - 0.07,
          z,
        ),
      );
    }
  }
}
/** A cold tank for a station: lagged, held in struts, a sun shade standing off one side. */
function depot(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const r = R * 0.9;
  const y0 = 0.3;
  const y1 = h - 0.3;
  for (const [y, dir] of [
    [0, 1],
    [h, -1],
  ] as const) {
    bag.add(
      m.white,
      hoop(
        R - 0.04,
        Math.min(y, y + dir * 0.14),
        Math.max(y, y + dir * 0.14),
        0.04,
      ),
    );
    flange(bag, m, R, y, dir);
  }
  const skin = skinOf(d, m, m.foam);
  bag.add(skin, wall(r, r, y0, y1), dome(r, y1, 0.16), dome(r, y0, -0.16));
  paintRound(d, m, bag, r, segs(r), y0, y1);
  for (let i = 1; i < 4; i++) {
    bag.add(
      m.metal,
      hoop(
        r,
        y0 + ((y1 - y0) * i) / 4 - 0.02,
        y0 + ((y1 - y0) * i) / 4 + 0.02,
        0.012,
      ),
    );
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8;
    const b = a + TAU / 16;
    const p = (t: number, y: number): V3 => [
      Math.cos(t) * (R - 0.06),
      y,
      -Math.sin(t) * (R - 0.06),
    ];
    bag.add(
      m.metal,
      rod(p(a, 0.08), p(b, y0 + 0.2), 0.025),
      rod(p(b, y0 + 0.2), p(a + TAU / 8, 0.08), 0.025),
      rod(p(a, h - 0.08), p(b, y1 - 0.2), 0.025),
      rod(p(b, y1 - 0.2), p(a + TAU / 8, h - 0.08), 0.025),
    );
  }
  // The shade: white leaves on a third of the way round, +Z.
  for (let i = -2; i <= 2; i++)
    bag.add(
      m.white,
      onWall(R + 0.08, -TAU / 4 + i * 0.3, h / 2, R * 0.29, h - 0.5, 0.025),
    );
  bag.add(m.metal, rod([-r - 0.05, y0, 0], [-r - 0.05, y1, 0], 0.03)); // the feed line
}
function airlock(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const front = TAU / 4; // the hatch side, -Z
  hull(d, m, bag);
  port(bag, m, R + 0.016, front, EXITS.airlock.y, EXITS.airlock.r, m.dark);
  // Handrails round the hatch, and the gas bottles that fill the lock again.
  for (const x of [-0.6, 0.6]) {
    bag.add(
      m.accent,
      rod(
        [x, 0.45, -Math.sqrt(R * R - 0.36) - 0.07],
        [x, h - 0.45, -Math.sqrt(R * R - 0.36) - 0.07],
        0.018,
      ),
    );
  }
  for (const [i, a] of [
    0.15,
    -0.45,
    Math.PI - 0.15,
    Math.PI + 0.45,
  ].entries()) {
    const x = Math.cos(a) * (R + 0.14);
    const z = -Math.sin(a) * (R + 0.14);
    bag.add(
      i % 2 ? m.white : m.steel,
      new THREE.CapsuleGeometry(0.15, h * 0.34, 6, 16).translate(x, h * 0.5, z),
    );
    for (const y of [h * 0.36, h * 0.64]) {
      bag.add(
        m.dark,
        new THREE.TorusGeometry(0.155, 0.018, 6, 20)
          .rotateX(TAU / 4)
          .translate(x, y, z),
      );
    }
  }
  for (const z of [-0.16, 0.16])
    bag.add(m.metal, rod([z, 0.1, -R - 0.06], [z, 0.66, -R - 0.06], 0.014));
  for (let y = 0.2; y < 0.66; y += 0.22)
    bag.add(m.metal, rod([-0.16, y, -R - 0.06], [0.16, y, -R - 0.06], 0.012));
}
/** A six-sided bay window standing out from the side it is fixed to (+X). */
function cupola(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const x0 = -d.srfR;
  const x1 = d.srfR - 0.04;
  const r1 = R * 0.56;
  const y = d.h / 2;
  const at = (g: Geo) => g.rotateZ(-Math.PI / 2).translate(x0, y, 0);
  const span = x1 - x0 - 0.12;
  bag.add(
    m.white,
    at(new THREE.CylinderGeometry(R, R, 0.12, 36).translate(0, 0.06, 0)),
  );
  bag.add(
    m.dark,
    at(
      new THREE.CylinderGeometry(r1, R - 0.05, span, 6, 1).translate(
        0,
        0.12 + span / 2,
        0,
      ),
    ),
  );
  bag.add(
    m.metal,
    at(
      new THREE.TorusGeometry(R - 0.04, 0.035, 8, 36)
        .rotateX(TAU / 4)
        .translate(0, 0.13, 0),
    ),
  );
  const p = (i: number, r: number, x: number): V3 => [
    x,
    y - r * Math.sin((i * TAU) / 6),
    r * Math.cos((i * TAU) / 6),
  ];
  for (let i = 0; i < 6; i++) {
    bag.add(
      m.white,
      rod(p(i, R - 0.05, x0 + 0.12), p(i, r1, x1), 0.035),
      rod(p(i, r1, x1), p(i + 1, r1, x1), 0.035),
    );
  }
  bag.add(
    m.white,
    new THREE.TorusGeometry(r1 * 0.62, 0.035, 8, 32)
      .rotateY(Math.PI / 2)
      .translate(x1 + 0.01, y, 0),
  );
  // The shutter over the middle window, hinged open.
  bag.add(
    m.cap,
    new THREE.CylinderGeometry(r1 * 0.55, r1 * 0.55, 0.02, 24).translate(
      x1 + r1 * 0.55,
      y + r1 * 0.68,
      0,
    ),
  );
}
/** A square lattice girder with a joint ring at each end. */
function truss(d: PartDef, m: Mats, bag: Bag) {
  const s = d.rTop * 0.72;
  const h = d.h;
  const n = Math.max(2, Math.round(h / 1.1));
  const y0 = 0.08;
  const y1 = h - 0.08;
  const c = [
    [s, s],
    [-s, s],
    [-s, -s],
    [s, -s],
  ] as const;
  for (const [x, z] of c) bag.add(m.metal, rod([x, y0, z], [x, y1, z], 0.04));
  for (let k = 0; k <= n; k++) {
    const y = y0 + ((y1 - y0) * k) / n;
    for (let i = 0; i < 4; i++) {
      const [ax, az] = c[i];
      const [bx, bz] = c[(i + 1) % 4];
      bag.add(m.metal, rod([ax, y, az], [bx, y, bz], 0.025));
      if (k < n) {
        const t = y0 + ((y1 - y0) * (k + 1)) / n;
        const up = (k + i) % 2 === 0;
        bag.add(
          m.steel,
          rod([ax, up ? y : t, az], [bx, up ? t : y, bz], 0.018),
        );
      }
    }
  }
  for (const [y, dir] of [
    [0, 1],
    [h, -1],
  ] as const) {
    bag.add(
      m.white,
      hoop(
        d.rTop * 0.9,
        Math.min(y, y + dir * 0.08),
        Math.max(y, y + dir * 0.08),
        0.01,
      ),
    );
    for (const [x, z] of c)
      bag.add(
        m.metal,
        rod([x, y + dir * 0.06, z], [x * 0.85, y + dir * 0.06, z * 0.85], 0.04),
      );
  }
  // Cable trays along one face.
  bag.add(
    m.gold,
    new THREE.BoxGeometry(0.12, h - 0.3, 0.05).translate(s * 0.45, h / 2, s),
  );
  bag.add(
    m.dark,
    new THREE.BoxGeometry(0.08, h - 0.3, 0.05).translate(-s * 0.4, h / 2, s),
  );
}
/** A flat white panel of pipes on a short arm, edge on to the hull it is fixed to. */
function radiator(d: PartDef, m: Mats, bag: Bag) {
  const x0 = -d.srfR;
  const w = d.h > 3 ? 1.5 : 0.95;
  const h = d.h;
  const from = x0 + 0.22;
  const mid = from + w / 2;
  bag.add(
    m.metal,
    rod([x0, h / 2, 0], [from, h / 2, 0], 0.05),
    rod([from, 0.05, 0], [from, h - 0.05, 0], 0.035),
  );
  const n = Math.round(h / 0.65);
  for (let i = 0; i < n; i++) {
    const t = (h - 0.02) / n;
    const y = 0.01 + t * (i + 0.5);
    bag.add(
      m.white,
      new THREE.BoxGeometry(w, t - 0.035, 0.03).translate(mid, y, 0),
    );
    for (let k = 1; k < 5; k++) {
      bag.add(
        m.steel,
        new THREE.BoxGeometry(0.018, t - 0.08, 0.042).translate(
          from + (w * k) / 5,
          y,
          0,
        ),
      );
    }
  }
  bag.add(
    m.dark,
    rod([from, 0.02, 0], [from + w, 0.02, 0], 0.022),
    rod([from, h - 0.02, 0], [from + w, h - 0.02, 0], 0.022),
  );
}
/** A dish on a short mast, tilted up and out from the hull it is fixed to, with its feed horn on three struts. */
function dish(d: PartDef, m: Mats, bag: Bag) {
  const x0 = -d.srfR;
  const R = 0.5;
  const deep = 0.11;
  const f = (R * R) / (4 * deep); // focal length of the paraboloid
  const tilt = (38 * Math.PI) / 180;
  const A = new THREE.Vector3(Math.sin(tilt), Math.cos(tilt), 0);
  const P1 = new THREE.Vector3(Math.cos(tilt), -Math.sin(tilt), 0);
  const P2 = new THREE.Vector3(0, 0, 1);
  const foot = x0 + 0.5;
  const C = new THREE.Vector3(foot, 0.5, 0);
  const at = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z];
  // The bowl: its face (from the rim in), then its back a little under it, and a rim between.
  const bowl = (t: number) =>
    Array.from({ length: 9 }, (_, i): [number, number] => {
      const r = (R * (8 - i)) / 8;
      return [Math.max(0.001, r), (r * r) / (4 * f) - t];
    });
  const face = bowl(0);
  const back = bowl(0.012).reverse();
  const place = (g: THREE.BufferGeometry) =>
    g.rotateZ(-tilt).translate(C.x, C.y, C.z);
  bag.add(m.white, place(lathe(face, segs(R))));
  bag.add(m.metal, place(lathe(back, segs(R))));
  bag.add(
    m.metal,
    place(
      new THREE.TorusGeometry(R, 0.012, 6, segs(R))
        .rotateX(Math.PI / 2)
        .translate(0, deep - 0.006, 0),
    ),
  );
  // Base plate, arm, mast and the yoke the dish turns in.
  bag.add(
    m.metal,
    new THREE.CylinderGeometry(0.13, 0.13, 0.04, 20)
      .rotateZ(Math.PI / 2)
      .translate(x0 + 0.02, 0.08, 0),
    rod([x0, 0.08, 0], [foot, 0.08, 0], 0.035),
    rod([x0 + 0.1, 0.08, 0], [foot, 0.3, 0], 0.02),
    rod([foot, 0.08, 0], [foot, 0.36, 0], 0.04),
  );
  bag.add(
    m.steel,
    new THREE.SphereGeometry(0.06, 14, 10).translate(foot, 0.4, 0),
    rod([foot, 0.4, -0.14], [foot, 0.4, 0.14], 0.022),
    rod([foot, 0.4, -0.14], at(C.clone().addScaledVector(P2, -0.07)), 0.02),
    rod([foot, 0.4, 0.14], at(C.clone().addScaledVector(P2, 0.07)), 0.02),
  );
  // The feed horn at the focus, on three struts from the rim.
  const tip = C.clone().addScaledVector(A, f);
  bag.add(
    m.dark,
    new THREE.CylinderGeometry(0.035, 0.05, 0.1, 14)
      .rotateZ(-tilt)
      .translate(tip.x, tip.y, tip.z),
  );
  for (let k = 0; k < 3; k++) {
    const a = (k * TAU) / 3 + Math.PI / 2;
    const rim = C.clone()
      .addScaledVector(A, deep)
      .addScaledVector(P1, R * Math.cos(a))
      .addScaledVector(P2, R * Math.sin(a));
    bag.add(m.steel, rod(at(rim), at(tip), 0.01));
  }
}
// ---- Tanks -------------------------------------------------------------------------------
/** A zone unrolled: from angle a to b round the wall, its lower and upper edge at each angle between, and the angles where an edge bends. */
function unrolled(z: Zone, R: number) {
  const all = z.round === undefined && z.wide === undefined;
  const W = all ? TAU : z.wide !== undefined ? z.wide / R : z.round! * TAU;
  const t0 = all ? 0 : ((z.at ?? 0) * TAU) / 4 - W / 2;
  const t1 = t0 + W;
  const H = z.y1 - z.y0;
  if (z.twist) {
    // Its sides slant, its foot and top stay level.
    const T = z.twist * TAU;
    const [from, to] = T > 0 ? [t0, t1] : [t1, t0];
    return {
      a: Math.min(t0, t0 + T),
      b: Math.max(t1, t1 + T),
      bends: [t0, t1, t0 + T, t1 + T],
      lo: (t: number) => Math.max(z.y0, z.y0 + ((t - to) / T) * H),
      hi: (t: number) => Math.min(z.y1, z.y0 + ((t - from) / T) * H),
    };
  }
  // Its edges moved up or down along it: a slanted cut, a V, a pointed end.
  const slant = (z.slant ?? 0) + (all ? 0 : (z.cut ?? 0) * W * R);
  const off = (t: number) => Math.abs((2 * (t - t0)) / W - 1);
  const lo = (t: number) =>
    z.y0 + (slant * (t - (t0 + t1) / 2)) / W + (z.chevron ?? 0) * (1 - off(t));
  return {
    a: t0,
    b: t1,
    bends: z.chevron || z.point ? [(t0 + t1) / 2] : [],
    lo,
    hi: (t: number) => Math.max(lo(t), lo(t) + H - (z.point ?? 0) * off(t)),
  };
}
export interface Laid {
  edges: ReturnType<typeof unrolled>;
  zone: Zone;
  mat: THREE.Material;
}
/** A round wall as patches are laid on it: its radius at each height, its facets, and the heights where its profile bends. */
export interface Round {
  r: (y: number) => number;
  n: number;
  bends?: number[];
}
/** A patch with a cockpit's hole left out of it: half an angle each way of the top, from y0 to y1. */
function offHole(l: Laid, half: number, y0: number, y1: number): Laid[] {
  const e = l.edges;
  const [from, to] = [TAU / 2 - half, TAU / 2 + half];
  const part = (a: number, b: number, lo = e.lo, hi = e.hi): Laid[] =>
    b - a > 1e-6 ? [{ ...l, edges: { ...e, a, b, lo, hi } }] : [];
  const [a, b] = [Math.max(e.a, from), Math.min(e.b, to)];
  return [
    ...part(e.a, Math.min(e.b, from)),
    ...part(Math.max(e.a, to), e.b),
    ...part(a, b, e.lo, (t) => Math.max(e.lo(t), Math.min(e.hi(t), y0))),
    ...part(a, b, (t) => Math.min(e.hi(t), Math.max(e.lo(t), y1))),
  ];
}
/**
 * Zones as patches just proud of a round wall, R wide. A patch has the wall's own facets: it is cut where they meet, and
 * where the profile bends, and each piece lies flat over its facet, so that however its edges slant the wall never shows
 * through. speckled: the Barber pole's, turned ring by ring across the facets, and the wall does show.
 */
function zonePatches(
  laid: Laid[],
  bag: Bag,
  R: number,
  wall: Round = { r: () => R, n: segs(R) },
  speckled = false,
) {
  const out = 0.006;
  const n = wall.n;
  const step = TAU / n;
  const cuts = [-Infinity, ...(wall.bends ?? []), Infinity];
  const tiles = Math.max(1, Math.round(R / 0.9));
  for (const { edges: e, zone: z, mat } of laid) {
    if (speckled && z.twist) {
      const g = new THREE.CylinderGeometry(
        R + out,
        R + out,
        z.y1 - z.y0,
        2 *
          Math.max(
            1,
            Math.round((n * (e.b - e.a - Math.abs(z.twist) * TAU)) / TAU / 2),
          ),
        32,
        true,
        e.a - Math.min(0, z.twist * TAU),
        e.b - e.a - Math.abs(z.twist) * TAU,
      ).translate(0, (z.y0 + z.y1) / 2, 0);
      const y = g.attributes.position as THREE.BufferAttribute;
      for (const name of ["position", "normal"]) {
        const at = g.attributes[name] as THREE.BufferAttribute;
        for (let i = 0; i < at.count; i++) {
          const t = z.twist * TAU * ((y.getY(i) - z.y0) / (z.y1 - z.y0));
          const [c, s] = [Math.cos(t), Math.sin(t)];
          const [x, w] = [at.getX(i), at.getZ(i)];
          at.setXYZ(i, x * c + w * s, at.getY(i), w * c - x * s);
        }
      }
      bag.add(mat, painted(g));
      continue;
    }
    // Columns: its ends, where its edges bend, and every joint between two facets of the wall under it.
    const cols = [e.a, e.b, ...e.bends.filter((t) => t > e.a && t < e.b)];
    for (let k = Math.floor(e.a / step) + 1; k * step < e.b; k++)
      cols.push(k * step);
    cols.sort((a, b) => a - b);
    const all = cols.filter((t, i) => !i || t - cols[i - 1] >= 1e-7);
    // A strip for each straight run of the profile that the zone reaches.
    for (let band = 1; band < cuts.length; band++) {
      const within = (y: number) =>
        Math.min(cuts[band], Math.max(cuts[band - 1], y));
      if (all.every((t) => within(e.hi(t)) - within(e.lo(t)) < 1e-6)) continue;
      const pos: number[] = [];
      const nor: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (const t of all) {
        const mid = (Math.floor(t / step + 1e-9) + 0.5) * step;
        const flat = Math.cos(step / 2) / Math.cos(t - mid);
        const [sin, cos] = [Math.sin(t), Math.cos(t)];
        for (const y of [within(e.lo(t)), within(e.hi(t))]) {
          const r = (wall.r(y) + out) * flat;
          const lean = (wall.r(y - 0.01) - wall.r(y + 0.01)) / 0.02;
          const l = Math.hypot(1, lean);
          pos.push(r * sin, y, r * cos);
          nor.push(sin / l, lean / l, cos / l); // (round, as the wall's own)
          uv.push((t / TAU) * tiles, y / 2);
        }
        const k = pos.length / 3 - 2;
        if (k) idx.push(k - 2, k, k + 1, k - 2, k + 1, k - 1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      bag.add(mat, painted(g));
    }
  }
}
/** What stands on the wall at angle t, from y0 to y1, piece by piece in the material of the zone under it (the last laid is on top). */
function overZones(
  laid: Laid[],
  t: number,
  y0: number,
  y1: number,
  bare: THREE.Material,
) {
  let pieces: [number, number, THREE.Material][] = [[y0, y1, bare]];
  for (const { edges: e, mat } of laid)
    for (let k = -3; k <= 3; k++) {
      const at = t + k * TAU;
      if (at < e.a || at > e.b) continue;
      const [lo, hi] = [e.lo(at), e.hi(at)];
      pieces = pieces.flatMap(([a, b, m]): typeof pieces => [
        [a, Math.min(b, lo), m],
        [Math.max(a, lo), Math.min(b, hi), mat],
        [Math.max(a, hi), b, m],
      ]);
      pieces = pieces.filter(([a, b]) => b - a > 1e-3);
    }
  return pieces;
}
const wraps = new WeakMap<THREE.Material, THREE.Material>();
/** The foil of a lander's tank: less of a mirror than the gold on instruments, so that it is gold in any light. */
function wrap(foil: THREE.Material) {
  let w = wraps.get(foil);
  if (!w) {
    const soft = shineAs(foil.clone(), foil) as THREE.MeshStandardMaterial;
    soft.metalness = 0.55;
    soft.roughness = 0.45;
    wraps.set(foil, (w = soft));
  }
  return w;
}
/** What a part's skin is under its pattern: the color, gold foil, or as it was. */
export function skinOf(d: PartDef, m: Mats, bare: THREE.Material) {
  const pat = patternOf(d);
  return pat?.skin ? m.accent : pat?.under === "foil" ? wrap(m.foil) : bare;
}
/** A piece of a plane's livery: all the way up its part, so that it runs on from one to the next. */
const along = (h: number, at: number, round: number): Zone => ({
  role: "second",
  y0: 0,
  y1: h,
  at,
  round,
});
/**
 * A part's pattern laid out on a wall from y0 to y1, smooth from there up, by its materials. A plane's hull also has its
 * livery (a spine, a line along each side, a dark or tiled belly), its marks on a side and not on top. A spaceplane's
 * other tanks have the tiles alone.
 */
function laidOn(
  d: PartDef,
  m: Mats,
  R: number,
  y0: number,
  y1: number,
  smooth: number,
  spine = true,
  livery = true,
): Laid[] {
  const pat = patternOf(d);
  if (!pat) return [];
  const by: Record<PaintRole, THREE.Material> = {
    main: m.accent,
    second: m.second,
    body: d.look === "steel" ? m.steel : d.look === "foam" ? m.foam : m.white,
  };
  const laid = (zone: Zone, mat = by[zone.role]): Laid => ({
    zone,
    edges: unrolled(zone, R),
    mat,
  });
  const f = pat.flash;
  // (a plane's hull in a mode of its own has that mode's lines alone, and on whatever it is made of)
  const sleek = m.sleek || !!f;
  const zones = f ? [] : (pat.zones[d.kind]?.({ R, y0, y1, smooth }) ?? []);
  const own = zones.map((z) =>
    laid(
      m.sleek && z.at !== undefined && z.round !== 0.5
        ? { ...z, at: z.at - 1 }
        : z,
    ),
  );
  const tiled = pat.under === "tiles";
  if (!livery) return own;
  const belly = laid(
    along(d.h, 0, tiled || f === "roll" ? 0.42 : 0.28),
    tiled ? m.tile : m.second,
  );
  if (!sleek) return tiled ? [...own, belly] : own;
  const line = (
    at: number,
    round: number,
    mat: THREE.Material,
    point?: number,
  ) => laid({ ...along(d.h, at, round), point }, mat);
  const sides = (of: (s: number) => Laid[]) => [1, -1].flatMap(of);
  if (f === "chevron")
    return [...sides((s) => [line(2 + s * 0.64, 0.035, m.accent)]), belly];
  if (f === "spear") {
    // (the stripe ends in a point at the cockpit)
    const point = /^(cockpit|canopy|flightdeck|shuttlenose|wedgenose)$/.test(
      d.shape ?? "",
    )
      ? d.h * 0.7
      : undefined;
    return [
      ...sides((s) => [
        line(2 + s * 0.56, 0.13, m.accent, point),
        line(2 + s * 0.2, 0.014, m.second),
        line(2 + s * 0.94, 0.02, m.second),
      ]),
      belly,
    ];
  }
  if (f === "roll") return [belly];
  if (f === "solid")
    return [
      line(2, 0.6, m.accent),
      ...sides((s) => [
        line(2 + s * 0.6, 0.016, by.body),
        line(2 + s * 1.2, 0.025, m.second),
      ]),
      belly,
    ];
  return [
    ...own,
    ...(spine ? [line(2, 0.07, m.accent)] : []),
    ...sides((s) => [
      line(2 + s * 0.64, 0.045, m.accent),
      line(2 + s * 0.84, 0.012, m.second),
    ]),
    belly,
  ];
}
/** A spaceplane hull's pattern, on its section unrolled as a wall R wide: it has its own line and belly, but for the light plane's tail. */
const hullLay =
  (d: PartDef, m: Mats): HullLay =>
  (R, y0, y1, livery) =>
    laidOn(d, { ...m, sleek: true }, R, y0, y1, y0, true, livery);
/** For shapes built elsewhere: their pattern on a round wall of theirs from y0 to y1. False if they wear none. */
export function paintRound(
  d: PartDef,
  m: Mats,
  bag: Bag,
  R: number,
  n: number,
  y0: number,
  y1: number,
) {
  if (!patternOf(d)) return false;
  zonePatches(laidOn(d, m, R, y0, y1, y0), bag, R, { r: () => R, n });
  return true;
}
function tank(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const big = R > 1.2;
  const body =
    d.look === "steel" ? m.steel : d.look === "foam" ? m.foam : m.white;
  // Its pattern, if it wears one: its skin, and zones of the agency's colors on it.
  const pat = patternOf(d);
  const skin = skinOf(d, m, body);
  bag.add(skin, wall(d.rBot, R, 0, h));
  flange(bag, m, d.rBot, 0, 1);
  flange(bag, m, R, h, -1);
  bag.add(
    m.cap,
    endFace(dome(R - 0.01, h - 0.04, Math.min(0.03, R * 0.03)), "tank"),
  );
  bag.add(m.cap, endFace(dome(d.rBot - 0.01, 0.04, -0.03), "tank"));
  if (m.sleek) {
    if (!pat) return sideLine(bag, m, d.rBot, R, 0, h);
    return zonePatches(laidOn(d, m, R, 0.02, h - 0.02, 0.02), bag, R);
  }
  // Weld seams between the barrel sections.
  const barrels = Math.max(1, Math.round(h / 2.6));
  for (let i = 1; i < barrels; i++) {
    bag.add(
      m.cap,
      hoop(R, (h * i) / barrels - 0.018, (h * i) / barrels + 0.018, 0.007),
    );
  }
  const skirt = Math.min(1.1, h * 0.14);
  const laid = laidOn(d, m, R, 0.07, h - 0.07, h >= 4 ? skirt + 0.08 : 0.07);
  // Stiffened skirt at the foot (and, on long foam tanks, an intertank ribbed the same way). A rib over a zone is in the zone's color.
  const n = Math.round((R * TAU) / (big ? 0.34 : 0.26));
  const ribs = (y0: number, y1: number) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      for (const [r0, r1, mat] of overZones(laid, a + TAU / 4, y0, y1, skin))
        bag.add(mat, onWall(R, a, (r0 + r1) / 2, 0.045, r1 - r0, 0.03));
    }
    bag.add(m.metal, hoop(R, y1, y1 + 0.04, 0.034));
  };
  if (h >= 4) ribs(0.07, skirt);
  if (d.look === "foam" && h >= 10) ribs(h * 0.62, h * 0.62 + 1.4);
  if (pat) zonePatches(laid, bag, R, undefined, pat.speckled);
  else {
    // Livery: a broad band near the top with a pinstripe under it; big tanks get a second band low down.
    bag.add(m.accent, hoop(R, h * 0.88, h * 0.945, 0.008));
    bag.add(m.accent, hoop(R, h * 0.845, h * 0.86, 0.008));
    if (h >= 10) bag.add(m.accent, hoop(R, skirt + 0.2, skirt + 0.34, 0.008));
  }
  // Cable raceway up one side, with its clips.
  const a = 0.42;
  const y0 = h >= 4 ? skirt + 0.04 : 0.09;
  const y1 = h * 0.83;
  bag.add(
    m.cap,
    onWall(R, a, (y0 + y1) / 2, big ? 0.16 : 0.09, y1 - y0, big ? 0.07 : 0.045),
  );
  for (let y = y0 + 0.3; y < y1; y += 1.3) {
    bag.add(
      m.dark,
      onWall(R, a, y, big ? 0.22 : 0.13, 0.05, big ? 0.085 : 0.058),
    );
  }
  // Fill and drain panel.
  if (h >= 4)
    bag.add(m.dark, onWall(R, a + 0.5 / R, skirt + 0.55, 0.24, 0.3, 0.012));
}

// ---- Adapters, decouplers, fairing bases ---------------------------------------------------
/**
 * An engine plate: a white deck with an orange band, thrust beams under it from the centre and each mount out to the
 * rim (a ring beam round a ring of mounts), a cone down to each mount, and an open skirt of struts to the ring below.
 */
function plate(d: PartDef, deck: number, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const depth = plateDepths(2 * R);
  // The deck and the beams under it, sized to reach down to the mounts (a scaled plate keeps its own share).
  const k = (h - deck) / (depth.deck + depth.beams);
  const yd = h - depth.deck * k;
  const bd = yd - deck;
  const bw = (0.035 + 0.036 * R) * k;
  const yb = yd - bd / 2;
  bag.add(m.white, wall(R, R, yd, h));
  bag.add(m.cap, endFace(disc(R - 0.005, h - 0.002), "deck"));
  bag.add(m.dark, endFace(disc(R - 0.005, yd, true), "deck"));
  flange(bag, m, R, h, -1);
  bag.add(m.metal, ring(R * 0.82, Math.max(0.012, R * 0.01), h + 0.004));
  bag.add(m.metal, ring(R - 0.02, Math.max(0.014, R * 0.011), yd));
  if (!patternOf(d))
    bag.add(m.accent, hoop(R, yd + (h - yd) * 0.3, yd + (h - yd) * 0.62, 0.01));
  const mounts = Object.values(d.nodes!);
  const r = mounts[0].size;
  const beam = (a: [number, number], b: [number, number]) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.02) return;
    bag.add(
      m.metal,
      new THREE.BoxGeometry(bw, bd, L)
        .rotateY(Math.atan2(b[0] - a[0], b[1] - a[1]))
        .translate((a[0] + b[0]) / 2, yb, (a[1] + b[1]) / 2),
    );
  };
  const rim = (x: number, z: number): [number, number] => {
    const L = Math.hypot(x, z);
    return [(x / L) * (R - 0.04), (z / L) * (R - 0.04)];
  };
  const round = mounts
    .map((n): [number, number] => [n.at[0], n.at[2]])
    .filter((p) => Math.hypot(...p) > 0.01);
  const rho = round.length ? Math.hypot(...round[0]) : 0;
  if (!round.length)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const c: [number, number] = [
        Math.cos(a) * r * 0.75,
        Math.sin(a) * r * 0.75,
      ];
      beam(c, rim(...c));
    }
  for (const p of round) {
    if (mounts.length > round.length) beam([0, 0], p);
    else if (round.length === 2) beam(p, [-p[0], -p[1]]);
    beam(p, rim(...p));
  }
  if (round.length >= 3) {
    bag.add(m.metal, ring(rho, bw * 0.6, yb, 96, 6));
    // Between the mounts of the ring, a strut out to the rim, so the skirt carries the load.
    for (const [x, z] of round) {
      const a = Math.atan2(z, x) + Math.PI / round.length;
      beam(
        [Math.cos(a) * rho, Math.sin(a) * rho],
        rim(Math.cos(a), Math.sin(a)),
      );
    }
  }
  for (const n of mounts) {
    const [x, , z] = n.at;
    bag.add(
      m.steel,
      new THREE.CylinderGeometry(
        r * 0.45,
        r * 0.72,
        bd * 0.98,
        32,
        1,
        true,
      ).translate(x, yb, z),
    );
    bag.add(
      m.metal,
      ring(r * 0.6, Math.max(0.01, r * 0.05), deck).translate(x, 0, z),
    );
    bag.add(m.dark, disc(r * 0.58, deck - 0.002, true).translate(x, 0, z));
    if (r > 0.2)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        bag.add(
          m.metal,
          new THREE.CylinderGeometry(r * 0.04, r * 0.04, 0.02, 8).translate(
            x + Math.cos(a) * r * 0.6,
            deck - 0.012,
            z + Math.sin(a) * r * 0.6,
          ),
        );
      }
  }
  bag.add(m.metal, hoop(R - 0.01, 0, 0.07 + 0.04 * R, 0.01));
  flange(bag, m, R, 0, 1);
  const struts = R > 2 ? 16 : R > 0.8 ? 12 : 8;
  const at = (i: number, yy: number): V3 => [
    Math.cos((i / struts) * TAU) * (R - 0.04),
    yy,
    Math.sin((i / struts) * TAU) * (R - 0.04),
  ];
  for (let i = 0; i < struts; i++) {
    bag.add(
      m.metal,
      rod(
        at(i, 0.08),
        at(i + (i % 2 ? -1 : 1), yd - 0.02),
        Math.max(0.018, R * 0.013),
      ),
    );
  }
}

function adapter(d: PartDef, m: Mats, bag: Bag) {
  const { rTop, rBot, h } = d;
  // Mounts up inside it, looking down: an engine plate.
  const mount = Object.values(d.nodes ?? {}).find(
    (n) => n.dir[1] < 0 && n.at[1] > 0,
  );
  if (mount) return plate(d, mount.at[1], m, bag);
  const pat = patternOf(d);
  const skin = skinOf(d, m, m.white);
  bag.add(skin, wall(rBot, rTop, 0, h));
  bag.add(
    m.cap,
    endFace(disc(rTop, h), "plate"),
    endFace(disc(rBot, 0, true), "plate"),
  );
  flange(bag, m, rBot, 0, 1);
  flange(bag, m, rTop, h, -1);
  const rAt = (y: number) => rBot + (rTop - rBot) * (y / h);
  const mean = (rTop + rBot) / 2;
  const cone: Round = { r: rAt, n: segs(Math.max(rTop, rBot)) };
  if (m.sleek) {
    if (!pat) return sideLine(bag, m, rBot, rTop, 0, h);
    return zonePatches(
      laidOn(d, m, mean, 0.02, h - 0.02, 0.02),
      bag,
      mean,
      cone,
    );
  }
  const laid = laidOn(d, m, mean, 0.07, h - 0.07, 0.07);
  zonePatches(laid, bag, mean, cone);
  const n = Math.round((rBot * TAU) / 0.42);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const c = Math.cos(a);
    const s = -Math.sin(a);
    const p = (y: number): V3 => [
      c * (rAt(y) + 0.008),
      y,
      s * (rAt(y) + 0.008),
    ];
    for (const [y0, y1, mat] of overZones(
      laid,
      a + TAU / 4,
      0.07,
      h - 0.07,
      pat?.skin ? skin : m.cap,
    ))
      bag.add(mat, painted(rod(p(y0), p(y1), 0.022, 4)));
  }
  if (pat) return;
  bag.add(
    m.accent,
    painted(
      new THREE.CylinderGeometry(
        rAt(h * 0.3) + 0.033,
        rAt(h * 0.16) + 0.033,
        h * 0.14,
        segs(rBot),
        1,
        true,
      ).translate(0, h * 0.23, 0),
    ),
  );
}

function decoupler(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  bag.add(
    m.dark,
    wall(R, R, 0, h),
    endFace(disc(R - 0.005, h - 0.002), "deck"),
    endFace(disc(R - 0.005, 0.002, true), "deck"),
  );
  flange(bag, m, R, 0, 1);
  flange(bag, m, R, h, -1);
  // The separation plane: a hazard-striped band, but none beside a painted part.
  if (!patternOf(d))
    bag.add(
      m.stripes,
      painted(
        new THREE.CylinderGeometry(
          R + 0.008,
          R + 0.008,
          h * 0.22,
          segs(R),
          1,
          true,
        ).translate(0, h / 2, 0),
      ),
    );
  const n = R > 2.5 ? 12 : R > 1.2 ? 8 : 6;
  for (let i = 0; i < n; i++)
    bag.add(
      m.metal,
      onWall(R, ((i + 0.5) / n) * TAU, h / 2, 0.11, h * 0.62, 0.035),
    );
}

function fairingBase(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  bag.add(m.white, wall(R, R, 0, h * 0.82));
  bag.add(m.dark, hoop(R, h * 0.82, h, 0.008));
  bag.add(
    m.cap,
    endFace(disc(R - 0.005, h - 0.002), "deck"),
    endFace(disc(R - 0.005, 0.002, true), "deck"),
  );
  flange(bag, m, R, 0, 1);
  if (!patternOf(d)) bag.add(m.accent, hoop(R, h * 0.45, h * 0.66, 0.012));
}

/** A heat shield's dish: how far out its rim is in radii, how high it rises there in part heights, and its profile out to it. */
export const DISH = {
  r: 1.012,
  rise: 0.4,
  profile: (): [number, number][] =>
    Array.from({ length: 11 }, (_, i) => [
      Math.max(0.001, i / 10),
      (i / 10) ** 3,
    ]),
};

/** An ablative dish with tile seams, under a bolted carrier ring. */
function shield(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const edge = h * DISH.rise;
  const seg = segs(R);
  const at = (t: number): [number, number] => [
    Math.max(0.001, R * DISH.r * t),
    edge * t ** 3,
  ];
  bag.add(
    m.shield,
    lathe(
      [...DISH.profile().map(([t]) => at(t)), [R * DISH.r, edge + h * 0.12]],
      seg,
    ),
  );
  for (const t of [0.35, 0.62, 0.85])
    bag.add(m.dark, ring(at(t)[0], 0.008, at(t)[1], seg));
  const spokes = Math.round(R * 8);
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * TAU;
    const p = (t: number): V3 => [
      Math.cos(a) * at(t)[0],
      at(t)[1] - 0.002,
      Math.sin(a) * at(t)[0],
    ];
    bag.add(
      m.dark,
      rod(p(0.35), p(0.62), 0.007, 3),
      rod(p(0.62), p(0.85), 0.007, 3),
      rod(p(0.85), p(1), 0.007, 3),
    );
  }
  const y = edge + h * 0.12;
  bag.add(m.metal, bolted(hoop(R, y, y + h * 0.16, 0.02), R, y + h * 0.08));
  const trim = patternOf(d) ? m.second : m.accent; // (quiet under a capsule's band)
  bag.add(trim, hoop(R, y + h * 0.16, h - 0.05, 0.012));
  bag.add(m.dark, hoop(R, h - 0.05, h, 0.004));
  bag.add(m.cap, endFace(disc(R - 0.005, h - 0.002), "deck"));
}

// ---- Nose cones ----------------------------------------------------------------------------
function nose(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rBot;
  const h = d.h;
  const seg = segs(R);
  const at = (t: number): [number, number] => [
    Math.max(0.001, R * Math.pow(1 - Math.pow(t, 1.6), 0.6)),
    t * h,
  ];
  const profile = (t0: number, t1: number) =>
    Array.from({ length: 13 }, (_, i) => at(t0 + ((t1 - t0) * i) / 12));
  const span = (t0: number, t1: number) => lathe(profile(t0, t1), seg);
  const pat = patternOf(d);
  const whole = !!pat?.skin; // (in the color, if its pattern says so)
  const plain = !!pat && !whole; // (zones of its own, in place of the tip and the band)
  bag.add(whole ? m.accent : m.nose, span(0, 0.66));
  bag.add(plain ? m.nose : m.accent, span(0.66, 0.97));
  bag.add(m.metal, span(0.97, 1));
  if (pat) {
    const pts = [...profile(0, 0.66), ...profile(0.66, 0.97).slice(1)];
    const r = (y: number) => {
      const i = pts.findIndex(([, top]) => top >= y);
      if (i < 1) return pts[i ? pts.length - 1 : 0][0];
      const [[r0, y0], [r1, y1]] = [pts[i - 1], pts[i]];
      return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
    };
    zonePatches(laidOn(d, m, R, 0.16 * h, 0.9 * h, 0.16 * h), bag, R, {
      r,
      n: seg,
      bends: pts.map((p) => p[1]),
    });
  }
  bag.add(m.cap, endFace(disc(R - 0.005, 0.002, true), "deck"));
  flange(bag, m, R, 0, 1);
  const join = (t: number, mat: THREE.Material) =>
    bag.add(mat, painted(ring(at(t)[0], 0.012, t * h, seg)));
  join(0.34, m.cap);
  join(0.66, m.metal);
  const band = [0.09, 0.13].map((t): [number, number] => [
    at(t)[0] + 0.006,
    t * h,
  ]);
  if (!plain) bag.add(whole ? m.second : m.accent, painted(lathe(band, seg)));
}

// ---- Rocket engines ------------------------------------------------------------------------
/** A nozzle bell with its lip, stiffening bands and coolant manifold. Exit at y = 0, throat at y = len. */
export function bellProfile(n: Nozzle) {
  const rt = n.r * 0.3;
  return (y: number) =>
    rt + (n.r - rt) * Math.pow(Math.max(0, 1 - y / n.len), 0.6);
}
function nozzle(n: Nozzle, m: Mats, bag: Bag) {
  const rAt = bellProfile(n);
  const seg = n.r > 1.2 ? 48 : n.r > 0.6 ? 36 : 28;
  const move = (g: Geo) => g.translate(n.x, 0, n.z);
  bag.add(
    m.bell,
    move(
      lathe(
        Array.from({ length: 17 }, (_, i): [number, number] => [
          rAt((n.len * i) / 16),
          (n.len * i) / 16,
        ]),
        seg,
      ),
    ),
  );
  bag.add(m.metal, move(ring(n.r, n.r * 0.022, 0.012, seg)));
  for (const f of [0.16, 0.34])
    bag.add(m.bell, move(ring(rAt(n.len * f), n.r * 0.018, n.len * f, seg)));
  bag.add(
    m.copper,
    move(ring(rAt(n.len * 0.56) + n.r * 0.035, n.r * 0.055, n.len * 0.56, seg)),
  );
}
/** Chamber, injector head and turbopump over one nozzle, up to height top. Pumps point outward along `dir`. */
function powerhead(n: Nozzle, top: number, dir: number, m: Mats, bag: Bag) {
  const rt = n.r * 0.3;
  const y0 = n.len;
  const room = top - y0;
  const ch = Math.min(room * 0.55, n.r * 0.85);
  const move = (g: Geo) => g.translate(n.x, 0, n.z);
  bag.add(
    m.copper,
    move(
      lathe(
        [
          [rt, y0],
          [rt * 1.5, y0 + ch * 0.3],
          [rt * 1.5, y0 + ch * 0.75],
          [rt * 0.9, y0 + ch],
        ],
        20,
      ),
    ),
  );
  bag.add(
    m.metal,
    move(ring(rt * 1.52, rt * 0.12, y0 + ch * 0.75, 24)),
    move(ring(rt * 1.1, rt * 0.14, y0 + 0.02, 24)),
  );
  bag.add(
    m.metal,
    move(
      lathe(
        [
          [rt * 0.95, y0 + ch],
          [rt * 0.7, y0 + ch + Math.min(0.14, room * 0.1)],
          [0.001, y0 + ch + Math.min(0.18, room * 0.13)],
        ],
        20,
      ),
    ),
  );
  // Feed duct from the mount down into the injector head.
  bag.add(m.dark, move(rod([0, y0 + ch, 0], [0, top, 0], rt * 0.42, 10)));
  // Turbopump beside the chamber, a duct down to the bell's manifold and a line back up to the head.
  const c = Math.cos(dir);
  const s = -Math.sin(dir);
  const off = rt * 2.5;
  const pr = rt * 0.55;
  const P = (r: number, y: number, side = 0): V3 => [
    n.x + c * r - s * side,
    y,
    n.z + s * r + c * side,
  ];
  const py = y0 + ch * 0.7;
  bag.add(
    m.metal,
    new THREE.CylinderGeometry(pr, pr, ch * 0.7, 12).translate(...P(off, py)),
  );
  bag.add(
    m.dark,
    new THREE.SphereGeometry(pr * 1.12, 12, 8).translate(
      ...P(off, py - ch * 0.4),
    ),
  );
  bag.add(
    m.dark,
    new THREE.CylinderGeometry(pr * 0.6, pr * 0.8, ch * 0.3, 10).translate(
      ...P(off, py + ch * 0.5),
    ),
  );
  const manifold = bellProfile(n)(n.len * 0.56) + n.r * 0.06;
  bag.add(
    m.metal,
    pipe(
      [
        P(off, py - ch * 0.4),
        P(Math.max(off, manifold) + pr * 0.7, y0 - n.len * 0.1),
        P(manifold, n.len * 0.56),
      ],
      pr * 0.42,
    ),
  );
  bag.add(
    m.copper,
    pipe(
      [
        P(off, py + ch * 0.55),
        P(off * 0.7, Math.min(top - 0.05, y0 + ch + room * 0.2), pr),
        P(rt * 0.3, y0 + ch + room * 0.08),
      ],
      pr * 0.34,
    ),
  );
  bag.add(
    m.copper,
    pipe(
      [
        P(off, py - ch * 0.2, pr),
        P(rt * 1.2, py - ch * 0.35, rt * 1.3),
        P(-rt * 1.4, py - ch * 0.3, rt * 0.7),
      ],
      pr * 0.2,
    ),
  );
}
function engine(d: PartDef, m: Mats, bag: Bag) {
  const ns = d.engine!.nozzles;
  const R = d.rTop;
  const single = ns.length === 1;
  const maxLen = Math.max(...ns.map((n) => n.len));
  // Thrust structure: a mounting ring at the top, deeper (with a skirt wall) over a cluster.
  const deep = single
    ? 0.12
    : Math.max(0.16, Math.min((d.h - maxLen) * 0.4, R * 0.35));
  const under = d.h - deep;
  bag.add(
    m.dark,
    wall(R, R, under, d.h),
    endFace(disc(R - 0.005, d.h - 0.002), "deck"),
    endFace(disc(R - 0.005, under, true), "deck"),
  );
  flange(bag, m, R, d.h, -1);
  bag.add(m.accent, hoop(R, under, under + Math.min(0.14, deep * 0.5), 0.012));
  if (!single) {
    const k = Math.round((R * TAU) / 0.5);
    for (let i = 0; i < k; i++)
      bag.add(
        m.metal,
        onWall(R, (i / k) * TAU, under + deep * 0.62, 0.04, deep * 0.5, 0.02),
      );
  }
  ns.forEach((n, i) => {
    nozzle(n, m, bag);
    const out =
      Math.hypot(n.x, n.z) > 0.01 ? Math.atan2(-n.z, n.x) : i * 0.7 + 0.5;
    powerhead(n, under, out, m, bag);
    // Gimbal struts from the thrust structure down to the chamber.
    const low = n.len + Math.min((under - n.len) * 0.3, n.r * 0.4);
    const legs = single ? 8 : 4;
    const reach = single ? R * 0.86 : n.r * 0.6;
    for (let k = 0; k < legs; k++) {
      const a = ((k + 0.5) / legs) * TAU;
      const b = a + (k % 2 ? -1 : 1) * (Math.PI / legs);
      bag.add(
        m.metal,
        rod(
          [n.x + Math.cos(a) * reach, under, n.z + Math.sin(a) * reach],
          [n.x + Math.cos(b) * n.r * 0.42, low, n.z + Math.sin(b) * n.r * 0.42],
          Math.max(0.018, n.r * 0.035),
        ),
      );
    }
  });
}

// ---- Solid motors --------------------------------------------------------------------------
function solid(d: PartDef, m: Mats, bag: Bag) {
  const nz = d.engine!.nozzles[0];
  const R = d.rTop;
  const y0 = nz.len * 0.8;
  const pat = patternOf(d);
  const skin = skinOf(d, m, m.white);
  bag.add(skin, wall(R, R, y0, d.h));
  bag.add(
    m.cap,
    endFace(disc(R - 0.005, d.h - 0.002), "deck"),
    endFace(disc(R - 0.005, y0, true), "deck"),
  );
  flange(bag, m, R, d.h, -1);
  // Cast segments, joined by clevis rings.
  const n = Math.max(2, Math.round((d.h - y0) / 3.6));
  for (let i = 1; i < n; i++) {
    const y = y0 + ((d.h - y0) * i) / n;
    bag.add(m.metal, bolted(hoop(R, y - 0.05, y + 0.05, 0.018), R, y));
  }
  // (A short motor's bands are drawn closer together, so that they stay on its case.)
  const s = Math.min(1, (d.h - y0) / 4);
  if (pat) {
    const foot = y0 + 0.28 * Math.max(0.3, s); // (over the aft skirt)
    zonePatches(laidOn(d, m, R, foot, d.h - 0.07, foot), bag, R);
  } else
    bag.add(
      m.accent,
      hoop(R, d.h - 0.9 * s, d.h - 0.45 * s, 0.008),
      hoop(R, d.h - 1.12 * s, d.h - 1.02 * s, 0.008),
      hoop(R, y0 + 0.5 * s, y0 + 0.7 * s, 0.008),
    );
  // Aft skirt, raceway, and the throat under it.
  const aft = Math.max(0.3, s);
  bag.add(
    m.dark,
    bolted(hoop(R, y0, y0 + 0.28 * aft, 0.035), R, y0 + 0.14 * aft),
  );
  if (d.h - y0 > 2.5)
    bag.add(
      m.cap,
      onWall(R, 0.42, (y0 + d.h) / 2 - 0.3, 0.1, d.h - y0 - 2, 0.05),
    );
  bag.add(
    m.dark,
    lathe(
      [
        [nz.r * 0.35, nz.len],
        [R * 0.6, y0 - 0.15],
        [R * 0.98, y0],
      ],
      segs(R),
    ),
  );
  for (const b of d.engine!.nozzles) nozzle(b, m, bag);
}

// ---- Station modules -----------------------------------------------------------------------
/** A pressure hull: skin, end joints, hatches and a livery band near each end. */
function hull(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  bag.add(skinOf(d, m, m.white), wall(R, R, 0, h));
  bag.add(
    m.cap,
    endFace(disc(R - 0.005, h - 0.002), "plate"),
    endFace(disc(R - 0.005, 0.002, true), "plate"),
  );
  flange(bag, m, R, 0, 1);
  flange(bag, m, R, h, -1);
  if (paintRound(d, m, bag, R, segs(R), 0.07, h - 0.07)) return;
  if (m.sleek) return sideLine(bag, m, R, R, 0, h);
  bag.add(
    m.accent,
    hoop(R, 0.14, 0.24, 0.008),
    hoop(R, h - 0.24, h - 0.14, 0.008),
  );
}
/** A round boss on the wall at angle a: a hatch (r large) or a window. It stands barely proud. */
function port(
  bag: Bag,
  m: Mats,
  R: number,
  a: number,
  y: number,
  r: number,
  face: THREE.Material,
) {
  const at = (g: Geo, x: number) =>
    g
      .rotateZ(-Math.PI / 2)
      .translate(x, y, 0)
      .rotateY(a);
  const deep = R - Math.sqrt(R * R - r * r) + 0.03;
  bag.add(
    m.metal,
    painted(
      at(
        new THREE.CylinderGeometry(r, r, deep, 28, 1, true),
        R + 0.012 - deep / 2,
      ),
    ),
  );
  bag.add(
    face,
    painted(
      at(new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.02, 28), R + 0.002),
    ),
  );
  bag.add(
    m.metal,
    painted(
      new THREE.RingGeometry(r * 0.8, r, 28)
        .rotateY(Math.PI / 2)
        .translate(R + 0.012, y, 0)
        .rotateY(a),
    ),
  );
}
function node(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const y = d.h / 2;
  hull(d, m, bag);
  const faces = d.flanks ?? [];
  for (const f of faces) {
    const a = Math.atan2(-f.at[2], f.at[0]);
    port(bag, m, R, a, y, 0.46, m.dark);
    bag.add(
      m.accent,
      painted(
        new THREE.TorusGeometry(0.3, 0.018, 4, 28)
          .rotateY(Math.PI / 2)
          .translate(R + 0.016, y, 0)
          .rotateY(a),
      ),
    );
    bag.add(
      m.metal,
      onWall(R, a + Math.PI / faces.length, y, 0.09, d.h - 0.5, 0.03),
    );
  }
}
function habitat(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const front = TAU / 4; // the hatch side, -Z
  hull(d, m, bag);
  // Debris shield panels, and two rows of windows away from the hatch.
  const n = 4 * Math.round((3 * R) / 0.9); // all round but for the hatch
  const laid = laidOn(d, m, R, 0.07, h - 0.07, 0.07);
  for (let i = 0; i < n; i++) {
    if (Math.abs(i - n / 4) * (TAU / n) * R > 0.44) {
      const a = (i / n) * TAU;
      for (const [y0, y1, mat] of overZones(
        laid,
        a + TAU / 4,
        0.45,
        h - 0.45,
        m.cap,
      ))
        bag.add(mat, onWall(R, a, (y0 + y1) / 2, 0.34, y1 - y0, 0.018));
    }
  }
  for (const a of [0, -TAU / 4, TAU / 2]) {
    for (const y of [h * 0.38, h * 0.66])
      port(bag, m, R + 0.016, a, y, 0.17, m.dark);
  }
  port(bag, m, R + 0.016, front, EXITS.habitat.y, EXITS.habitat.r, m.dark);
  bag.add(m.accent, onWall(R + 0.03, front, 2.05, 0.6, 0.07, 0.02));
  // The ladder under the hatch.
  for (const z of [-0.16, 0.16])
    bag.add(m.metal, rod([z, 0.3, -R - 0.06], [z, 1.05, -R - 0.06], 0.014));
  for (let y = 0.4; y < 1.05; y += 0.25)
    bag.add(m.metal, rod([-0.16, y, -R - 0.06], [0.16, y, -R - 0.06], 0.012));
}
function lab(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  hull(d, m, bag);
  bag.add(m.gold, hoop(R, h * 0.4, h * 0.56, 0.012));
  // Experiment trays, a sample window, a small dish and two sensor booms.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.2;
    bag.add(i % 2 ? m.metal : m.dark, onWall(R, a, h * 0.72, 0.42, 0.5, 0.07));
    bag.add(m.accent, onWall(R + 0.066, a, h * 0.72 + 0.19, 0.36, 0.05, 0.012));
  }
  port(bag, m, R, 0, h * 0.25, 0.34, m.dark);
  bag.add(
    m.cap,
    new THREE.SphereGeometry(0.3, 24, 8, 0, TAU, 0, 0.8)
      .rotateZ(Math.PI / 2)
      .translate(R + 0.42, h * 0.25, 0)
      .rotateY(TAU / 2),
  );
  bag.add(m.metal, rod([-R, h * 0.25, 0], [-R - 0.2, h * 0.25, 0], 0.025));
  for (const s of [1, -1]) {
    bag.add(
      m.metal,
      rod([0, h * 0.3, s * R], [0, h * 0.3, s * (R + 0.45)], 0.016),
    );
    bag.add(
      m.gold,
      new THREE.BoxGeometry(0.14, 0.14, 0.14).translate(
        0,
        h * 0.3,
        s * (R + 0.5),
      ),
    );
  }
}
/** One big flywheel, seen through the open waist between two plates: a steel disc with spokes and a heavy copper rim. */
function flywheel(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const t = h * 0.13;
  for (const [y0, y1, dir] of [
    [0, t, 1],
    [h - t, h, -1],
  ] as const) {
    bag.add(m.white, wall(R, R, y0, y1));
    bag.add(
      m.cap,
      endFace(disc(R - 0.005, y1 - 0.002), "plate"),
      endFace(disc(R - 0.005, y0 + 0.002, true), "plate"),
    );
    flange(bag, m, R, dir === 1 ? 0 : h, dir);
  }
  const y = h / 2;
  const gap = h - 2 * t;
  const cyl = (r: number, tall: number) =>
    new THREE.CylinderGeometry(r, r, tall, segs(R)).translate(0, y, 0);
  bag.add(m.dark, cyl(R * 0.2, gap));
  // The rim, with weights round it that show it turns.
  const tall = gap * 0.56;
  bag.add(m.metal, cyl(R * 0.82, gap * 0.2));
  bag.add(m.copper, cyl(R * 0.86, tall));
  for (let i = 0; i < 12; i++)
    bag.add(
      i % 3 ? m.dark : m.accent,
      onWall(R * 0.86, (i / 12) * TAU, y, R * 0.16, tall * 0.7, 0.012),
    );
  // The posts that hold the plates apart, and a band to know it by.
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * TAU;
    const x = Math.cos(a) * R * 0.95;
    const z = -Math.sin(a) * R * 0.95;
    bag.add(m.metal, rod([x, t, z], [x, h - t, z], 0.02 + R * 0.01));
  }
  bag.add(
    m.accent,
    hoop(R, t * 0.55, t * 0.85, 0.008),
    hoop(R, h - t * 0.85, h - t * 0.55, 0.008),
  );
}
/** Four rotors in gimbal rings in an open bay between two plates. */
function gyro(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const t = h * 0.14;
  for (const [y0, y1, dir] of [
    [0, t, 1],
    [h - t, h, -1],
  ] as const) {
    bag.add(m.white, wall(R, R, y0, y1));
    bag.add(
      m.cap,
      endFace(disc(R - 0.005, y1 - 0.002), "plate"),
      endFace(disc(R - 0.005, y0 + 0.002, true), "plate"),
    );
    flange(bag, m, R, dir === 1 ? 0 : h, dir);
  }
  bag.add(
    m.accent,
    hoop(R, t - 0.04, t, 0.01),
    hoop(R, h - t, h - t + 0.04, 0.01),
  );
  bag.add(
    m.dark,
    new THREE.CylinderGeometry(
      R * 0.25,
      R * 0.25,
      h - 2 * t,
      24,
      1,
      true,
    ).translate(0, h / 2, 0),
  );
  const r = Math.min(0.26, (h - 2 * t) * 0.46);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + TAU / 8;
    const x = Math.cos(a) * R * 0.6;
    const z = -Math.sin(a) * R * 0.6;
    bag.add(
      m.metal,
      new THREE.SphereGeometry(r * 0.72, 20, 12)
        .scale(1, 0.75, 1)
        .translate(x, h / 2, z),
    );
    bag.add(
      m.copper,
      new THREE.TorusGeometry(r * 0.88, r * 0.09, 6, 28)
        .rotateY(a)
        .translate(x, h / 2, z),
    );
    bag.add(m.dark, rod([x, t, z], [x, h - t, z], 0.025));
    const b = a + TAU / 8;
    bag.add(
      m.metal,
      rod(
        [Math.cos(b) * R * 0.95, t, -Math.sin(b) * R * 0.95],
        [Math.cos(b) * R * 0.95, h - t, -Math.sin(b) * R * 0.95],
        0.03,
      ),
    );
  }
}

/** An open seat with a footrest, a stick and a small panel, on a swivel post. Made with its foot at the origin, up +Y, facing +Z; then turned to how the part sits. */
function seat(d: PartDef, m: Mats, bag: Bag) {
  const sit = d.crew?.sit ?? {
    at: [0, 0.3, 0] as V3,
    up: [0, 1, 0] as V3,
    face: [0, 0, 1] as V3,
  };
  const up = new THREE.Vector3(...sit.up);
  const face = new THREE.Vector3(...sit.face);
  const foot = new THREE.Vector3(...sit.at).addScaledVector(up, -0.3);
  const M = new THREE.Matrix4()
    .makeBasis(new THREE.Vector3().crossVectors(up, face), up, face)
    .setPosition(foot);
  const put = (mat: THREE.Material, ...g: Geo[]) =>
    bag.add(mat, ...g.map((x) => x.applyMatrix4(M)));
  const box = (
    w: number,
    h: number,
    l: number,
    x: number,
    y: number,
    z: number,
    tilt = 0,
  ) => new THREE.BoxGeometry(w, h, l).rotateX(tilt).translate(x, y, z);
  put(
    m.metal,
    new THREE.CylinderGeometry(0.2, 0.25, 0.04, 28).translate(0, 0.02, 0),
    new THREE.CylinderGeometry(0.06, 0.08, 0.2, 16).translate(0, 0.14, 0),
  );
  put(m.dark, box(0.34, 0.05, 0.32, 0, 0.265, 0));
  put(
    m.white,
    box(0.3, 0.035, 0.28, 0, 0.3, 0),
    box(0.3, 0.4, 0.035, 0, 0.54, -0.235, -0.1),
  );
  put(m.dark, box(0.34, 0.46, 0.03, 0, 0.53, -0.262, -0.1));
  put(m.accent, box(0.342, 0.04, 0.034, 0, 0.72, -0.28, -0.1));
  for (const s of [-1, 1]) {
    put(
      m.metal,
      rod([s * 0.19, 0.27, -0.16], [s * 0.19, 0.43, -0.14], 0.013),
      rod([s * 0.19, 0.43, -0.16], [s * 0.19, 0.43, 0.16], 0.016),
    );
    put(m.metal, rod([s * 0.11, 0.25, 0.14], [s * 0.11, 0.16, 0.3], 0.013));
    put(m.dark, rod([s * 0.19, 0.43, 0.13], [s * 0.19, 0.53, 0.14], 0.014)); // the stick, and the throttle
  }
  put(m.metal, box(0.3, 0.02, 0.2, 0, 0.155, 0.26));
  // The panel stands beside the knees, clear of the way in.
  put(m.metal, rod([0.22, 0.04, 0.1], [0.24, 0.5, 0.34], 0.015));
  put(m.dark, box(0.2, 0.13, 0.03, 0.2, 0.55, 0.36, 0.5));
  put(m.accent, box(0.16, 0.09, 0.004, 0.2, 0.558, 0.342, 0.5));
}

// ---- Rover parts ----------------------------------------------------------------------------
/** A slab standing along z at x, its ends leaning at 45 degrees. */
function blade(
  x: number,
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  t = 0.012,
) {
  return new THREE.BoxGeometry(t, y1 - y0, z1 - z0)
    .applyMatrix4(
      new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1),
    )
    .translate(x, (y0 + y1) / 2, (z0 + z1) / 2);
}
/** A rover's pattern along both its flat sides, out at x: a long bar in the color, a short one, a dark line. */
function flanks(
  m: Mats,
  bag: Bag,
  x: number,
  y0: number,
  y1: number,
  hz: number,
) {
  const mid = (y0 + y1) / 2;
  const t = (y1 - y0) / 2;
  for (const s of [-1, 1]) {
    bag.add(
      m.accent,
      blade(s * x, -0.75 * hz, 0.1 * hz, y0, y1),
      blade(s * x, 0.2 * hz, 0.32 * hz, y0, y1),
    );
    bag.add(
      m.second,
      blade(s * x, 0.45 * hz, 0.75 * hz, mid - t * 0.2, mid + t * 0.2),
    );
  }
}
/** A tube chassis: two rails a side, cross tubes, a deck of slats, and a pad at each place things stand. */
function frame(d: PartDef, m: Mats, bag: Bag) {
  const [hx, hz] = d.box!;
  const h = d.h;
  const r = Math.min(0.05, h * 0.18);
  const x = hx - r;
  const z = hz - r;
  const top = h - r;
  for (const y of [r, top]) {
    for (const s of [-1, 1]) {
      bag.add(
        m.metal,
        rod([s * x, y, -z], [s * x, y, z], r, 16),
        rod([-x, y, s * z], [x, y, s * z], r, 16),
      );
      for (const t of [-1, 1])
        bag.add(
          m.metal,
          new THREE.SphereGeometry(r, 16, 10).translate(s * x, y, t * z),
        );
    }
  }
  const n = Math.max(2, Math.round((2 * z) / 0.7));
  for (let i = 0; i <= n; i++) {
    const at = -z + (2 * z * i) / n;
    for (const s of [-1, 1])
      bag.add(m.metal, rod([s * x, r, at], [s * x, top, at], r * 0.8, 12));
    bag.add(m.metal, rod([-x, top, at], [x, top, at], r * 0.8, 12));
  }
  const slats = Math.max(3, Math.round((2 * x) / 0.22));
  for (let i = 0; i < slats; i++) {
    bag.add(
      m.white,
      new THREE.BoxGeometry(((2 * x) / slats) * 0.8, 0.012, 2 * z).translate(
        -x + (2 * x * (i + 0.5)) / slats,
        h - 0.02,
        0,
      ),
    );
  }
  for (const p of Object.values(d.nodes ?? {})) {
    bag.add(
      m.dark,
      new THREE.CylinderGeometry(0.16, 0.16, 0.014, 28).translate(
        p.at[0],
        h - 0.007,
        p.at[2],
      ),
    );
  }
  bag.add(
    m.accent,
    new THREE.BoxGeometry(2 * x * 0.6, 0.05, 0.012).translate(
      0,
      h / 2,
      hz - 0.006,
    ),
  ); // the front
  if (patternOf(d)) flanks(m, bag, hx - 0.006, r, top, hz);
}
function bed(d: PartDef, m: Mats, bag: Bag) {
  const [hx, hz] = d.box!;
  const h = d.h;
  const t = 0.03;
  const skin = skinOf(d, m, m.white);
  bag.add(
    m.white,
    new THREE.BoxGeometry(2 * hx, t, 2 * hz).translate(0, t / 2, 0),
  );
  if (patternOf(d)) flanks(m, bag, hx + 0.004, h * 0.12, h * 0.55, hz);
  for (const s of [-1, 1]) {
    bag.add(
      skin,
      new THREE.BoxGeometry(t, h * 0.7, 2 * hz).translate(
        s * (hx - t / 2),
        h * 0.35,
        0,
      ),
    );
    bag.add(
      skin,
      new THREE.BoxGeometry(2 * hx - 2 * t, h * 0.7, t).translate(
        0,
        h * 0.35,
        s * (hz - t / 2),
      ),
    );
    bag.add(
      m.metal,
      rod([s * (hx - t), h - t, -hz + t], [s * (hx - t), h - t, hz - t], t, 12),
      rod([-hx + t, h - t, s * (hz - t)], [hx - t, h - t, s * (hz - t)], t, 12),
    );
    for (const u of [-1, 1]) {
      bag.add(
        m.metal,
        rod(
          [s * (hx - t), 0, u * (hz - t)],
          [s * (hx - t), h - t, u * (hz - t)],
          t,
          12,
        ),
        new THREE.SphereGeometry(t, 12, 8).translate(
          s * (hx - t),
          h - t,
          u * (hz - t),
        ),
      );
    }
  }
}
/** Boxes strapped down between two plates: round for a stack, square for the side of a stage. */
function crate(d: PartDef, m: Mats, bag: Bag) {
  const h = d.h;
  const R = d.rTop;
  const t = d.box ? 0.04 : 0.1;
  const hx = d.box?.[0] ?? R * 0.66;
  const hz = d.box?.[1] ?? hx;
  const y0 = t;
  const y1 = h - t;
  const mid = h / 2;
  const tall = y1 - y0;
  if (d.box) {
    for (const y of [t / 2, h - t / 2])
      bag.add(
        m.metal,
        new THREE.BoxGeometry(2 * hx, t, 2 * hz).translate(0, y, 0),
      );
  } else {
    for (const [a, b, dir] of [
      [0, t, 1],
      [h - t, h, -1],
    ] as const) {
      bag.add(m.metal, wall(R, R, a, b));
      bag.add(
        m.cap,
        endFace(disc(R - 0.005, b - 0.002), "plate"),
        endFace(disc(R - 0.005, a + 0.002, true), "plate"),
      );
      flange(bag, m, R, dir === 1 ? 0 : h, dir);
    }
  }
  const x = hx - 0.03;
  const z = hz - 0.03;
  for (const [i, s] of [-1, 1].entries()) {
    for (const [j, u] of [-1, 1].entries()) {
      for (const k of [0, 1]) // eight boxes, a finger apart
      {
        bag.add(
          (i + j + k) % 2 ? m.white : m.steel,
          new THREE.BoxGeometry(x - 0.02, tall / 2 - 0.02, z - 0.02).translate(
            (s * x) / 2,
            y0 + tall * (0.25 + 0.5 * k),
            (u * z) / 2,
          ),
        );
      }
    }
  }
  for (const u of [-1, 1]) {
    bag.add(
      m.accent,
      new THREE.BoxGeometry(0.07, tall, 2 * z + 0.02).translate(
        (u * x) / 2,
        mid,
        0,
      ),
      new THREE.BoxGeometry(2 * x + 0.02, tall, 0.07).translate(
        0,
        mid,
        (u * z) / 2,
      ),
    );
    for (const s of [-1, 1]) {
      bag.add(
        m.metal,
        rod(
          [s * hx * 0.99, y0, u * hz * 0.99],
          [s * hx * 0.99, y1, u * hz * 0.99],
          0.022,
        ),
      );
    }
  }
}
/**
 * A storage section for a stack: end plates, and a drum of four doors with posts between them, latches, two straps and a label,
 * so that it reads as a locker. Round where it is round.
 */
function stowage(d: PartDef, m: Mats, bag: Bag) {
  const h = d.h;
  const R = d.rTop;
  const t = Math.min(0.12, h * 0.1);
  for (const [a, b, dir] of [
    [0, t, 1],
    [h - t, h, -1],
  ] as const) {
    bag.add(m.metal, wall(R, R, a, b));
    bag.add(
      m.cap,
      endFace(disc(R - 0.005, b - 0.002), "plate"),
      endFace(disc(R - 0.005, a + 0.002, true), "plate"),
    );
    flange(bag, m, R, dir === 1 ? 0 : h, dir);
  }
  const y0 = t;
  const y1 = h - t;
  bag.add(m.white, wall(R - 0.01, R - 0.01, y0, y1));
  const gap = 0.07; // rad between doors
  const arc = TAU / 4 - gap;
  for (let i = 0; i < 4; i++) {
    const from = (i * TAU) / 4 + gap / 2;
    // A door: a curved panel standing a little proud, its edges as a frame.
    bag.add(
      m.steel,
      new THREE.CylinderGeometry(
        R + 0.012,
        R + 0.012,
        y1 - y0 - 0.1,
        segs(R),
        1,
        true,
        from,
        arc,
      ).translate(0, (y0 + y1) / 2, 0),
    );
    const post = from - gap / 2;
    bag.add(
      m.metal,
      painted(
        rod(
          [Math.sin(post) * (R + 0.012), y0, Math.cos(post) * (R + 0.012)],
          [Math.sin(post) * (R + 0.012), y1, Math.cos(post) * (R + 0.012)],
          0.02,
          8,
        ),
      ),
    );
    // A latch near the edge of each door, halfway up.
    const at = from + arc * 0.88;
    bag.add(
      m.accent,
      painted(
        new THREE.BoxGeometry(0.05, 0.12, 0.03)
          .translate(0, 0, R + 0.03)
          .rotateY(at)
          .translate(0, (y0 + y1) / 2, 0),
      ),
    );
  }
  for (const f of [0.28, 0.72]) {
    bag.add(
      m.accent,
      hoop(
        R + 0.012,
        y0 + (y1 - y0) * f - 0.04,
        y0 + (y1 - y0) * f + 0.04,
        0.012,
      ),
    );
  }
  // The label, on the door that faces the hatch side.
  const y = y0 + (y1 - y0) * 0.78;
  const w = Math.min(0.5, R * 0.6);
  bag.add(
    m.white,
    painted(new THREE.BoxGeometry(w, 0.16, 0.012).translate(0, y, -(R + 0.02))),
  );
  bag.add(
    m.dark,
    painted(
      new THREE.BoxGeometry(w * 0.7, 0.025, 0.014).translate(
        0,
        y + 0.035,
        -(R + 0.022),
      ),
    ),
    painted(
      new THREE.BoxGeometry(w * 0.5, 0.025, 0.014).translate(
        0,
        y - 0.03,
        -(R + 0.022),
      ),
    ),
  );
}
/** A closed box for the side of a stage or on a rover's deck: doors with latches on its outer face (+X), straps round it, a label. */
function lockerbox(d: PartDef, m: Mats, bag: Bag) {
  const [hx, hz] = d.box!;
  const h = d.h;
  const t = 0.012;
  bag.add(
    m.white,
    new THREE.BoxGeometry(2 * hx, h, 2 * hz).translate(0, h / 2, 0),
  );
  // Two doors, a seam between them; each proud of the face.
  for (const s of [-1, 1]) {
    bag.add(
      m.steel,
      new THREE.BoxGeometry(t, h - 0.06, hz - 0.035).translate(
        hx + t / 2,
        h / 2,
        (s * hz) / 2,
      ),
    );
    bag.add(
      m.accent,
      new THREE.BoxGeometry(0.03, 0.09, 0.025).translate(
        hx + t + 0.012,
        h / 2,
        s * 0.045,
      ),
    );
  }
  // Straps round it, high and low.
  for (const f of [0.18, 0.82]) {
    const y = h * f;
    bag.add(
      m.accent,
      new THREE.BoxGeometry(2 * hx + 0.02, 0.04, 2 * hz + 0.02).translate(
        0,
        y,
        0,
      ),
    );
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bag.add(
        m.metal,
        rod([sx * hx, 0.01, sz * hz], [sx * hx, h - 0.01, sz * hz], 0.014, 8),
      );
    }
  }
  // The label.
  const w = Math.min(hz * 0.9, 0.2);
  bag.add(
    m.white,
    new THREE.BoxGeometry(0.01, 0.07, w).translate(hx + t + 0.006, h * 0.72, 0),
  );
  bag.add(
    m.dark,
    new THREE.BoxGeometry(0.012, 0.014, w * 0.7).translate(
      hx + t + 0.008,
      h * 0.72,
      0,
    ),
  );
}
function pack(d: PartDef, m: Mats, bag: Bag) {
  const [hx, hz] = d.box!;
  const h = d.h;
  bag.add(
    m.metal,
    new THREE.BoxGeometry(2 * hx, h - 0.03, 2 * hz).translate(
      0,
      (h - 0.03) / 2,
      0,
    ),
  );
  bag.add(
    m.dark,
    new THREE.BoxGeometry(2 * hx - 0.06, 0.03, 2 * hz - 0.06).translate(
      0,
      h - 0.015,
      0,
    ),
  );
  for (let i = -2; i <= 2; i++) {
    bag.add(
      m.dark,
      new THREE.BoxGeometry(0.03, h * 0.7, 2 * hz + 0.012).translate(
        i * hx * 0.36,
        h * 0.45,
        0,
      ),
    );
  }
  bag.add(
    m.accent,
    new THREE.BoxGeometry(2 * hx + 0.006, 0.03, 2 * hz + 0.006).translate(
      0,
      h - 0.06,
      0,
    ),
  );
}
/** A hoop of tube with rounded corners, braced to the back. */
function rollbar(d: PartDef, m: Mats, bag: Bag) {
  const hx = d.box![0] - 0.03;
  const h = d.h - 0.03;
  const c = 0.18;
  const V = (x: number, y: number) => new THREE.Vector3(x, y, 0);
  const path = new THREE.CurvePath<THREE.Vector3>();
  path.add(new THREE.LineCurve3(V(-hx, 0), V(-hx, h - c)));
  path.add(
    new THREE.QuadraticBezierCurve3(V(-hx, h - c), V(-hx, h), V(-hx + c, h)),
  );
  path.add(new THREE.LineCurve3(V(-hx + c, h), V(hx - c, h)));
  path.add(
    new THREE.QuadraticBezierCurve3(V(hx - c, h), V(hx, h), V(hx, h - c)),
  );
  path.add(new THREE.LineCurve3(V(hx, h - c), V(hx, 0)));
  bag.add(m.metal, new THREE.TubeGeometry(path, 96, 0.03, 12));
  for (const s of [-1, 1]) {
    bag.add(
      m.metal,
      rod([s * hx, h * 0.72, 0], [s * hx, 0.02, -0.3], 0.02, 12),
    );
    for (const z of [0, -0.3]) {
      bag.add(
        m.dark,
        new THREE.CylinderGeometry(0.06, 0.06, 0.02, 20).translate(
          s * hx,
          0.01,
          z,
        ),
      );
    }
  }
}

// ---- Cockpits ------------------------------------------------------------------------------
let GLASS: THREE.Material | null = null;
/** A piece of fuselage with a hole on its upper side as it flies (-Z), and whoever flies it sitting in there, feet toward the nose. */
function fuselage(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const seg = segs(R);
  const y0 = 0.3;
  const y1 = 1.45;
  // The hole is as wide in any fuselage; a wider one only carries the seat further out.
  const half = R > 0.6 ? Math.asin((0.6 * Math.sin(0.75)) / R) : 0.75;
  const out = 0.6 - R;
  const band = (r: number, a: number, b: number, from = 0, len = TAU) =>
    new THREE.CylinderGeometry(r, r, b - a, seg, 1, true, from, len).translate(
      0,
      (a + b) / 2,
      0,
    );
  bag.add(
    m.white,
    band(R, 0, y0),
    band(R, y1, h),
    band(R, y0, y1, Math.PI + half, TAU - 2 * half),
  );
  bag.add(
    m.dark,
    band(R - 0.03, y0, y1, Math.PI + half, TAU - 2 * half).scale(-1, 1, 1),
    endFace(disc(R - 0.01, y0), "plate"),
    endFace(disc(R - 0.01, y1, true), "plate"),
  );
  flange(bag, m, R, 0, 1);
  flange(bag, m, R, h, -1);
  // The rim of the hole, and the seat: a cushion under them and a back behind.
  const rim = R - 0.01;
  const edge = (s: number): V3 => [
    s * rim * Math.sin(half),
    0,
    -rim * Math.cos(half),
  ];
  for (const s of [-1, 1]) {
    const [x, , z] = edge(s);
    bag.add(m.metal, rod([x, y0, z], [x, y1, z], 0.028, 12));
  }
  for (const y of [y0, y1]) {
    bag.add(
      m.metal,
      new THREE.TorusGeometry(rim, 0.028, 8, 24, 2 * half)
        .rotateZ(-Math.PI / 2 - half)
        .rotateX(Math.PI / 2)
        .translate(0, y, 0),
    );
  }
  bag.add(
    m.dark,
    new THREE.BoxGeometry(0.4, 0.34, 0.07).translate(0, 0.66, 0.2 + out),
    new THREE.BoxGeometry(0.4, 0.07, 0.56).translate(0, 0.45, -0.08 + out),
  );
  if (patternOf(d)) {
    const laid = laidOn(d, m, R, 0, 0, 0, false);
    zonePatches(
      laid.flatMap((l) => offHole(l, half, y0, y1)),
      bag,
      R,
    );
  } else sideLine(bag, m, R, R, 0, h);
  bag.add(
    m.dark,
    new THREE.BoxGeometry(0.46, 0.05, 0.22).translate(0, y1 - 0.06, -0.3 + out),
  ); // the panel
}
const glass = () =>
  new THREE.MeshStandardMaterial({
    color: 0x9fc8ff,
    transparent: true,
    opacity: 0.22,
    roughness: 0.05,
    metalness: 0.2,
    depthWrite: false,
  });
/**
 * The way up into an open seat, on both sides, so that neither is the wrong one: a step folded down under the wing, and
 * a hand grip under the rim of the hole. In the player's colour, to be seen from where one walks up.
 */
function wayUp(r: number, m: Mats, bag: Bag) {
  for (const side of [-1, 1]) {
    const at = (a: number, out: number, y: number): V3 => [
      side * (r + out) * Math.cos(a),
      y,
      (r + out) * Math.sin(a),
    ];
    const [x, , z] = at(0.85, 0.13, 0);
    bag.add(
      m.accent,
      new THREE.BoxGeometry(0.2, 0.3, 0.03).translate(x, 1.05, z),
    );
    for (const y of [0.95, 1.15])
      bag.add(m.metal, rod(at(0.85, -0.02, y), [x, y, z], 0.016));
    bag.add(
      m.accent,
      pipe(
        [
          at(-0.42, -0.02, 0.72),
          at(-0.42, 0.09, 0.8),
          at(-0.42, 0.09, 1.1),
          at(-0.42, -0.02, 1.18),
        ],
        0.022,
      ),
    );
  }
}
function cockpit(d: PartDef, m: Mats, bag: Bag) {
  fuselage(d, m, bag);
  wayUp(d.rTop, m, bag);
  // A little windscreen: bent glass in a frame, leaning back.
  GLASS ??= glass();
  const lean = (g: Geo) =>
    g
      .scale(0.3, 1, 0.27)
      .applyMatrix4(
        new THREE.Matrix4().set(
          1,
          0,
          0,
          0,
          0,
          1,
          0.55,
          0,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1,
        ),
      )
      .translate(0, 1.52, -d.rTop + 0.04);
  bag.add(
    m.metal,
    lean(
      new THREE.TorusGeometry(1, 0.02, 8, 48, Math.PI).rotateX(-Math.PI / 2),
    ),
  );
  bag.add(
    GLASS,
    lean(new THREE.CircleGeometry(1, 32, 0, Math.PI).rotateX(-Math.PI / 2)),
  );
}
/** A jet's canopy. */
function bubble(d: PartDef, m: Mats, bag: Bag) {
  GLASS ??= glass();
  bag.add(
    GLASS,
    new THREE.SphereGeometry(1, 40, 20, 0, TAU, 0, Math.PI / 2)
      .rotateX(-Math.PI / 2)
      .scale(0.45, 0.78, 0.62)
      .translate(0, 0.9, -d.rTop * 0.66),
  );
  bag.add(
    m.metal,
    new THREE.TorusGeometry(1, 0.035, 8, 32, Math.PI)
      .rotateX(-Math.PI / 2)
      .scale(0.45, 1, 0.62)
      .translate(0, 1.05, -d.rTop * 0.66),
  );
}

let TINTED: THREE.Material | null = null;
/** A closed cockpit's raised roof, with windows. */
function deckRoof(d: PartDef, m: Mats, bag: Bag) {
  const { skin, lining, panes, frames } = roof();
  for (const g of [...skin, ...lining, ...panes, ...frames])
    g.translate(0, 0, 0.6 - d.rTop);
  bag.add(m.white, ...skin);
  bag.add(m.dark, ...lining, ...frames);
  bag.add((TINTED ??= tinted()), ...panes);
}
/** What is over the seat in a piece of fuselage, which opens, so it is its own meshes: what it is made of, and where its foot is on either side. */
const ROOFS = {
  canopy: { make: bubble, hinge: (R: number) => [0.45, R * 0.66] as const },
  flightdeck: {
    make: deckRoof,
    hinge: (R: number) => [0.43, R - 0.2] as const,
  },
};
/** A piece of fuselage with a window for each seat, where its eye looks out (seatRoom.ts), and a door. */
function cabin(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  hull(d, m, bag);
  const { frame, glass } = panesOf(d);
  bag.add(m.metal, ...frame);
  bag.add(m.dark, ...glass);
  if (R > 0.7) port(bag, m, R, TAU / 4, d.h * 0.52, 0.42, m.white);
}
/** A piece of fuselage with a wide door on one side, its hinges, and straps of steel round it. */
function hold(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const h = d.h;
  const a0 = -0.15;
  const wide = 1.15;
  const y0 = h * 0.2;
  const y1 = h * 0.8;
  const out = R + 0.012;
  const seg = segs(R);
  hull(d, m, bag);
  const skin = (r: number, a: number, b: number, from: number, len: number) =>
    new THREE.CylinderGeometry(
      r,
      r,
      b - a,
      seg,
      1,
      true,
      from + Math.PI / 2,
      len,
    ).translate(0, (a + b) / 2, 0);
  bag.add(m.cap, skin(out, y0, y1, a0 - wide / 2, wide));
  for (const y of [y0, y1]) {
    bag.add(
      m.metal,
      skin(
        out + 0.006,
        y - 0.025,
        y + 0.025,
        a0 - wide / 2 - 0.04,
        wide + 0.08,
      ),
    );
  }
  for (const e of [-1, 1])
    bag.add(
      m.metal,
      onWall(R, a0 + (e * wide) / 2, h / 2, 0.05, y1 - y0, 0.022),
    );
  for (const y of [h * 0.32, h * 0.68])
    bag.add(m.dark, onWall(R, a0 + wide / 2 + 0.03, y, 0.12, 0.09, 0.035));
  bag.add(
    m.accent,
    onWall(R + 0.01, a0 - wide / 2 + 0.16, h / 2, 0.05, 0.24, 0.03),
  ); // the handle
}

// ---- Engines that breathe, plain ---------------------------------------------------------
/** The cowling of a propeller on the nose, widening to the hull behind it; its blades are apart, as they turn (bladesOf). */
function propeller(d: PartDef, m: Mats, bag: Bag) {
  const back = d.rBot;
  const R = d.front ?? back;
  const h = d.h * 0.78;
  /** How wide it is at y: eased, so that it leaves the hull and comes to its own width without an edge. */
  const at = (y: number) => {
    const k = Math.min(1, y / (h * 0.55));
    return back + (R - back) * k * k * (3 - 2 * k);
  };
  const rings =
    back > R ? [0, 1, 2, 3, 4, 5, 6].map((i) => (i / 6) * h * 0.55) : [0];
  const pat = patternOf(d);
  bag.add(
    skinOf(d, m, m.white),
    ...rings.map((y, i) => {
      const to = rings[i + 1] ?? h * 0.7;
      return wall(at(y), at(to), y, to);
    }),
    wall(R, R * 0.62, h * 0.7, h),
  );
  bag.add(
    m.dark,
    endFace(disc(R * 0.62, h), "plate"),
    endFace(disc(back - 0.005, 0.002, true), "plate"),
  );
  bag.add(pat ? m.second : m.accent, hoop(R, h * 0.58, h * 0.66, 0.008));
  flange(bag, m, back, 0, 1);
  if (d.engine?.air?.fuel !== false) {
    for (const s of [-1, 1]) {
      bag.add(
        m.dark,
        rod(
          [s * R * 0.9, h * 0.5, R * 0.3],
          [s * (at(h * 0.2) + 0.06), h * 0.2, R * 0.45],
          0.035,
          10,
        ),
      );
    } // exhaust pipes
  }
}
export function bladesOf(d: PartDef, m: Mats): THREE.Group {
  const g = new THREE.Group();
  const R = d.front ?? d.rBot;
  const L = R * 2.2;
  const y = d.h * 0.86;
  g.name = "blades";
  g.position.y = y;
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    g.add(o);
  };
  put(
    new THREE.SphereGeometry(1, 28, 14, 0, TAU, 0, Math.PI / 2).scale(
      R * 0.36,
      d.h - y,
      R * 0.36,
    ),
    m.accent,
  );
  put(
    new THREE.CylinderGeometry(R * 0.36, R * 0.36, d.h * 0.07, 28).translate(
      0,
      -d.h * 0.035,
      0,
    ),
    m.metal,
  );
  for (let i = 0; i < 3; i++) {
    put(
      new THREE.SphereGeometry(1, 20, 12)
        .scale(L / 2, 0.018, 0.085)
        .rotateX(0.5)
        .translate(L / 2, 0, 0)
        .rotateY((i / 3) * TAU),
      m.dark,
    );
  }
  return g;
}
/** A jet: a round nacelle with its pipe at the back. */
function jet(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  const n = d.engine!.nozzles[0];
  const y = d.h * 0.3;
  bag.add(
    m.white,
    wall(R, R, y, d.h),
    endFace(disc(R - 0.005, d.h - 0.002), "plate"),
  );
  bag.add(
    m.metal,
    wall(n.r * 1.12, R, 0.04, y),
    wall(n.r, n.r * 1.12, 0, 0.04),
  );
  bag.add(
    m.dark,
    wall(n.r * 0.96, n.r * 0.8, 0, y).scale(-1, 1, 1),
    endFace(disc(n.r * 0.8, y * 0.95, true), "plate"),
    new THREE.ConeGeometry(n.r * 0.35, y * 0.8, 20)
      .rotateX(Math.PI)
      .translate(0, y * 0.55, 0),
  );
  if (!paintRound(d, m, bag, R, segs(R), y + 0.02, d.h - 0.02))
    sideLine(bag, m, R, R, y, d.h);
  flange(bag, m, R, d.h, -1);
}
/** An intake on the side of a hull (+X out), its mouth toward the nose. */
function scoop(d: PartDef, m: Mats, bag: Bag) {
  const w = 0.24;
  const deep = 0.3;
  const h = d.h;
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(deep, h * 0.45);
  s.lineTo(deep, h);
  s.lineTo(0, h * 0.9);
  s.closePath();
  bag.add(
    skinOf(d, m, m.white),
    new THREE.ExtrudeGeometry(s, {
      depth: w * 2,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelOffset: -0.02,
      bevelSegments: 4,
    }).translate(0, 0, -w),
  );
  bag.add(
    m.dark,
    new THREE.BoxGeometry(deep * 0.8, 0.02, w * 1.75)
      .rotateZ(Math.atan2(h * 0.1, deep))
      .translate(deep * 0.52, h * 0.955, 0),
  );
}

/** An intake on the nose: a lipped mouth, open forward, with a cone in it. */
function inlet(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rBot;
  const r = d.rTop;
  const h = d.h;
  const seg = segs(R);
  const pat = patternOf(d);
  bag.add(
    skinOf(d, m, m.white),
    lathe(
      [
        [R, 0],
        [R * 0.99, h * 0.35],
        [R * 0.9, h * 0.7],
        [r + 0.03, h - 0.03],
      ],
      seg,
    ),
  );
  bag.add(
    pat ? m.second : m.accent,
    lathe(
      [
        [r + 0.03, h - 0.03],
        [r, h],
        [r - 0.04, h - 0.03],
      ],
      seg,
    ),
  );
  bag.add(
    m.dark,
    lathe(
      [
        [r - 0.04, h - 0.03],
        [r - 0.07, h * 0.45],
        [0.001, h * 0.44],
      ],
      seg,
    ),
    endFace(disc(R - 0.005, 0.002, true), "plate"),
  );
  bag.add(
    m.metal,
    new THREE.ConeGeometry(r * 0.42, h * 0.62, 32).translate(0, h * 0.75, 0),
  );
  if (!pat) {
    sideLine(bag, m, R, R * 0.99, 0, h * 0.35);
    sideLine(bag, m, R * 0.99, R * 0.9, h * 0.35, h * 0.7);
    sideLine(bag, m, R * 0.9, r + 0.03, h * 0.7, h - 0.03);
  }
  flange(bag, m, R, 0, 1);
}

const STATION = {
  flightdeck: fuselage,
  inlet,
  node,
  habitat,
  lab,
  airlock,
  cupola,
  truss,
  radiator,
  dish,
  rack,
  depot,
  gyro,
  flywheel,
  seat,
  frame,
  bed,
  crate,
  stowage,
  lockerbox,
  pack,
  rollbar,
  cockpit,
  canopy: fuselage,
  cabin,
  hold,
  propeller,
  jet,
  scoop,
  cube,
  girder,
  beam,
  panel,
  hub,
  dockhub: dockHub,
  dockinline: dockInline,
  dockshield: dockShield,
  claw,
  twotanks: twoTanks,
  classicrocket: classicRocket,
  shuttletank: shuttleTank,
  openstruts: openStruts,
  reactor,
  reactorfin,
  lighttank,
  coupler,
  openbay,
  ...HULL_SHAPES,
  doubledelta: shuttleWing,
  deltawing: shuttleWing,
  splitfin: shuttleWing,
};
const SHAPES: Partial<
  Record<PartDef["kind"], (d: PartDef, m: Mats, bag: Bag) => void>
> = {
  tank,
  adapter,
  decoupler,
  fairing: fairingBase,
  nose,
  engine,
  solid,
  shield,
};
/** The ways out of the modules that have one, on the hatch side (-Z): how high, and how wide. */
const EXITS = {
  airlock: { y: 1.15, r: 0.48 },
  habitat: { y: 1.45, r: 0.46 },
};
/** The door in one of those, which swings, so it is its own meshes. */
function exitDoor(y: number, r: number, R: number, m: Mats) {
  const door = hatchDoor(
    r * 0.8,
    new THREE.Mesh(
      painted(
        new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.03, 28).rotateX(TAU / 4),
      ),
      m.white,
    ),
    new THREE.Mesh(
      painted(
        new THREE.TorusGeometry(r * 0.56, 0.016, 6, 28).translate(0, 0, 0.035),
      ),
      m.metal,
    ),
  );
  door.position.set(0, y, -R - 0.035);
  door.rotation.y = TAU / 2;
  return door;
}
const cache = new WeakMap<PartDef, Baked>();
const roofCache = new WeakMap<PartDef, Baked>();
const meshes = (baked: Baked) =>
  baked.map(({ geo, mat }) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    return o;
  });
/** This part's merged meshes, or false if its kind has no shape here. */
export function addShape(g: THREE.Group, d: PartDef, m: Mats): boolean {
  const shape = d.shape
    ? STATION[d.shape as keyof typeof STATION]
    : SHAPES[d.kind];
  if (!shape) return false;
  let baked = cache.get(d);
  if (!baked) {
    const bag = new Bag();
    shape(d, m, bag);
    if (d.shape && d.shape in HULL_SHAPES)
      hullPaint(d, hullLay(d, m), (mat, g) => bag.add(mat, g));
    if (d.kind !== "dock" && d.shape !== "dockshield" && d.hatches)
      bag.add(m.cap, ...hatchFaces(d));
    cache.set(d, (baked = bag.bake()));
  }
  g.add(...meshes(baked));
  const roof = ROOFS[d.shape as keyof typeof ROOFS];
  if (roof) {
    let made = roofCache.get(d);
    if (!made) {
      const bag = new Bag();
      roof.make(d, m, bag);
      roofCache.set(d, (made = bag.bake()));
    }
    g.add(cockpitRoof(roof.hinge(d.rTop), ...meshes(made)));
  }
  if (d.shape === "dockshield") noseCover(g, d, m);
  if (d.shape === "claw") clawMoves(g, d, m);
  hullMoves(g, d, m, hullLay(d, m));
  if (d.fin && d.shape) wingMoves(g, d, m);
  const exit = EXITS[d.shape as keyof typeof EXITS];
  if (exit) g.add(exitDoor(exit.y, exit.r, d.rTop, m));
  return true;
}
