import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PartDef } from "../vessel/catalog";
import type { Bag, Mats } from "./partshapes";
import { TO_PART, looks, span } from "./shuttleHull";
import { liveryOf, paintSheet } from "./finPaint";

// The cargo spaceplane's wings and tail fin: drawn from their planform, with their control surfaces apart, as they move.
// Its own axes: x out along the span from the root, y up (the thickness), z ahead along the chord; turned to the part's.

type P2 = [number, number];
type Geo = THREE.BufferGeometry;
interface Plan {
  /** The leading and trailing edges: [out along the span, ahead] m, the root's trailing edge at 0. */
  le: P2[];
  te: P2[];
  /** Half as thick as this at the root and at the tip, m. */
  th: P2;
  /** Its elevons or rudders: from, to along the span, and how deep, m. */
  surf: [number, number, number][];
  /** A tail fin: its rudder splits in two to brake. */
  fin?: boolean;
}
const PLANS: Record<string, Plan> = {
  // a 75° strake into a 50° main wing
  doubledelta: {
    le: [
      [0, 16.8],
      [2.3, 9.4],
      [9, 1.7],
    ],
    te: [
      [0, 0],
      [9, 0.25],
    ],
    th: [0.4, 0.085],
    surf: [
      [1.5, 5.1, 1.55],
      [5.25, 8.7, 1.2],
    ],
  },
  deltawing: {
    le: [
      [0, 11.6],
      [8.4, 1.7],
    ],
    te: [
      [0, 0],
      [8.4, 0.3],
    ],
    th: [0.36, 0.075],
    surf: [
      [1.2, 4.6, 1.45],
      [4.75, 8.1, 1.1],
    ],
  },
  splitfin: {
    le: [
      [0, 8],
      [7.2, 1.1],
    ],
    te: [
      [0, 0],
      [7.2, -1.35],
    ],
    th: [0.3, 0.09],
    surf: [
      [0.5, 3.75, 2],
      [3.85, 6.9, 1.55],
    ],
    fin: true,
  },
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const pw = (l: P2[], s: number) => {
  for (let i = 0; i < l.length - 1; i++)
    if (s <= l[i + 1][0] + 1e-9)
      return lerp(
        l[i][1],
        l[i + 1][1],
        (s - l[i][0]) / (l[i + 1][0] - l[i][0]),
      );
  return l[l.length - 1][1];
};
/** A symmetric airfoil's half thickness, as a share of its most (NACA four digit). */
const yt = (c: number) =>
  10 *
  (0.2969 * Math.sqrt(c) -
    0.126 * c -
    0.3516 * c * c +
    0.2843 * c ** 3 -
    0.1036 * c ** 4);
/** The deep grey along the leading edge, m. */
const EDGE = 0.42;

class Wing {
  readonly span: number;
  constructor(readonly W: Plan) {
    this.span = W.le[W.le.length - 1][0];
  }
  chord = (s: number) => pw(this.W.le, s) - pw(this.W.te, s);
  /** Where a control surface's hinge is along the chord, as a share of it. */
  hingeAt = (s: number, deep: number) => 1 - deep / this.chord(s);
  /** A point of its skin: up (1), under (−1), or the middle (0). The same shape both sides: turnOver() reflects by paint alone. */
  at(s: number, c: number, side: number): number[] {
    const z = lerp(pw(this.W.le, s), pw(this.W.te, s), c);
    const th = lerp(this.W.th[0], this.W.th[1], s / this.span) * yt(c);
    return [s, side * th, z];
  }
  /** Its skin from sa to sb along the span, between the shares cA and cB of the chord. up: it faces up (else down). */
  grid(
    sa: number,
    sb: number,
    cA: (s: number) => number,
    cB: (s: number) => number,
    side: number,
    up: boolean,
  ): Geo {
    const ss = span(sa, sb, Math.max(1, Math.ceil((sb - sa) * 2)));
    const N = 14;
    const pos: number[] = [];
    const ix: number[] = [];
    for (const s of ss) {
      for (let i = 0; i <= N; i++) {
        const k = (1 - Math.cos((Math.PI * i) / N)) / 2;
        pos.push(...this.at(s, lerp(cA(s), cB(s), k), side));
      }
    }
    const w = N + 1;
    for (let j = 0; j < ss.length - 1; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * w + i;
        ix.push(
          ...(up
            ? [a, a + w, a + 1, a + 1, a + w, a + w + 1]
            : [a, a + 1, a + w, a + 1, a + w + 1, a + w]),
        );
      }
    }
    return finish(pos, ix);
  }
  /**
   * grid(), in pieces each in its material: `mat`, or the colors of what it wears. A turned-over wing changes its white and
   * black (turnOver), so both its sides are painted alike.
   */
  skin(
    d: PartDef,
    m: Mats,
    mat: THREE.Material,
    ...[sa, sb, cA, cB, side, up]: Parameters<Wing["grid"]>
  ): [THREE.Material, Geo][] {
    const livery = liveryOf(d);
    if (!livery) return [[mat, this.grid(sa, sb, cA, cB, side, up)]];
    const by = { base: mat, main: m.accent, second: m.second, body: mat };
    return paintSheet(
      livery,
      (s, c) => this.at(s, c, side),
      (p) => [p[0] / 1.2, p[2] / 1.2],
      up,
      [sa, sb],
      this.span,
      cA,
      cB,
    ).map(([role, g]) => [by[role], g.clone().applyMatrix4(TO_PART)]);
  }
  /** A face across it at s from the share cA of the chord to cB, between two of its skins: facing out along the span, or in. */
  across(
    s: number,
    cA: number,
    cB: number,
    out: boolean,
    sides: P2 = [1, -1],
  ): Geo {
    const pos: number[] = [];
    const ix: number[] = [];
    const N = 10;
    for (let i = 0; i <= N; i++) {
      const c = lerp(cA, cB, (1 - Math.cos((Math.PI * i) / N)) / 2);
      pos.push(...this.at(s, c, sides[0]), ...this.at(s, c, sides[1]));
      if (i) {
        const a = 2 * i - 2;
        ix.push(
          ...(out
            ? [a, a + 1, a + 2, a + 2, a + 1, a + 3]
            : [a, a + 2, a + 1, a + 2, a + 3, a + 1]),
        );
      }
    }
    return finish(pos, ix);
  }
  /** A face along the span from sa to sb at the share c(s) of the chord: facing ahead, or back. */
  along(
    sa: number,
    sb: number,
    c: (s: number) => number,
    ahead: boolean,
    sides: P2 = [1, -1],
  ): Geo {
    const pos: number[] = [];
    const ix: number[] = [];
    const ss = span(sa, sb, 8);
    ss.forEach((s, i) => {
      pos.push(...this.at(s, c(s), sides[0]), ...this.at(s, c(s), sides[1]));
      if (i) {
        const a = 2 * i - 2;
        ix.push(
          ...(ahead
            ? [a, a + 1, a + 2, a + 2, a + 1, a + 3]
            : [a, a + 2, a + 1, a + 2, a + 3, a + 1]),
        );
      }
    });
    return finish(pos, ix);
  }
}
const finish = (pos: number[], ix: number[]) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute(
      pos.flatMap((v, i) =>
        i % 3 === 0 ? [v / 1.2] : i % 3 === 2 ? [v / 1.2] : [],
      ),
      2,
    ),
  );
  g.setIndex(ix);
  g.computeVertexNormals();
  return g.applyMatrix4(TO_PART);
};
const of = (d: PartDef) => new Wing(PLANS[d.shape!]);
/** Its own axes to the part's, the root sunk srfR into the hull. */
const placed = (g: Geo, d: PartDef) => g.translate(-d.srfR, 0, 0);

/** What doesn't move: the wing round its control surfaces, grey along its leading edge. */
export function shuttleWing(d: PartDef, m: Mats, bag: Bag) {
  const w = of(d);
  const L = looks();
  const { surf, le, te } = w.W;
  const cuts = [
    ...new Set([
      0,
      ...le.map((p) => p[0]),
      ...te.map((p) => p[0]),
      ...surf.flatMap((f) => [f[0], f[1]]),
      w.span,
    ]),
  ];
  cuts.sort((a, b) => a - b);
  const edge = (s: number) => Math.min(0.5, EDGE / w.chord(s));
  const put = (mat: THREE.Material, g: Geo) => bag.add(mat, placed(g, d));
  for (let i = 0; i < cuts.length - 1; i++) {
    const [sa, sb] = [cuts[i], cuts[i + 1]];
    if (sb - sa < 1e-6) continue;
    const moves = surf.find(([s0, s1]) => sa >= s0 - 1e-9 && sb <= s1 + 1e-9);
    const end = moves ? (s: number) => w.hingeAt(s, moves[2]) : () => 1;
    put(
      L.grey,
      w.grid(sa, sb, () => 0, edge, 1, true),
    );
    put(
      L.grey,
      w.grid(sa, sb, () => 0, edge, -1, false),
    );
    for (const [mat, g] of [
      ...w.skin(d, m, L.white, sa, sb, edge, end, 1, true),
      ...w.skin(d, m, L.black, sa, sb, edge, end, -1, false),
    ])
      put(mat, g);
    if (moves) put(m.dark, w.along(sa, sb, end, false));
  }
  put(m.dark, w.across(w.span, 0, 1, true));
  for (const [s0, s1, deep] of surf) {
    put(m.dark, w.across(s0, w.hingeAt(s0, deep), 1, true));
    put(m.dark, w.across(s1, w.hingeAt(s1, deep), 1, false));
  }
}

/** The control surfaces, each on its hinge (finPivot), and a fin's rudder in two halves that open apart to brake (brakePivot). */
export function wingMoves(g: THREE.Group, d: PartDef, m: Mats) {
  const w = of(d);
  const L = looks();
  for (const [s0, s1, deep] of w.W.surf) {
    const a = s0 + 0.02;
    const b = s1 - 0.02;
    const c0 = (s: number) => w.hingeAt(s, deep) + 0.004;
    const one = () => 1;
    // The hinge line, in the part's axes.
    const A = new THREE.Vector3(
      ...w.at(s0, w.hingeAt(s0, deep), 0),
    ).applyMatrix4(TO_PART);
    const B = new THREE.Vector3(
      ...w.at(s1, w.hingeAt(s1, deep), 0),
    ).applyMatrix4(TO_PART);
    A.x -= d.srfR;
    B.x -= d.srfR;
    const lean = Math.atan2(B.y - A.y, B.x - A.x);
    const axis = new THREE.Group();
    axis.position.copy(A);
    axis.rotation.z = lean;
    const turn = new THREE.Group();
    turn.name = "finPivot";
    axis.add(turn);
    g.add(axis);
    const piece = (to: THREE.Object3D, geo: Geo, mat: THREE.Material) => {
      const o = new THREE.Mesh(
        placed(geo, d).translate(-A.x, -A.y, -A.z).rotateZ(-lean),
        mat,
      );
      o.castShadow = o.receiveShadow = true;
      to.add(o);
    };
    if (!w.W.fin) {
      for (const [mat, geo] of [
        ...w.skin(d, m, L.white, a, b, c0, one, 1, true),
        ...w.skin(d, m, L.black, a, b, c0, one, -1, false),
      ])
        piece(turn, geo, mat);
      piece(
        turn,
        mergeGeometries([
          w.across(a, c0(a), 1, false),
          w.across(b, c0(b), 1, true),
          w.along(a, b, c0, true),
        ]),
        m.dark,
      );
      continue;
    }
    // Each half: its skin, and a flat face where it meets the other. B opens the one way, the other the other.
    for (const side of [1, -1]) {
      const half = new THREE.Group();
      half.name = side > 0 ? "brakePivotB" : "brakePivot";
      turn.add(half);
      for (const [mat, geo] of w.skin(
        d,
        m,
        L.white,
        a,
        b,
        c0,
        one,
        side,
        side > 0,
      ))
        piece(half, geo, mat);
      piece(half, w.grid(a, b, c0, one, 0, side < 0), m.dark);
      const both: P2 = side > 0 ? [1, 0] : [0, -1];
      piece(
        half,
        mergeGeometries([
          w.across(a, c0(a), 1, false, both),
          w.across(b, c0(b), 1, true, both),
          w.along(a, b, c0, true, both),
        ]),
        m.dark,
      );
    }
  }
}

/**
 * The other one of a mirror pair is turned half round, not reflected, so its top would look down: a wing that stands so (belly
 * is +Z) is drawn reflected, white and black tiles changing sides. It is as thick both ways, so the paint is all there is to it.
 */
export function turnOver(
  g: THREE.Object3D,
  d: PartDef,
  way: { rot: number; pitch?: number; roll?: number },
) {
  if (!d.shape || !PLANS[d.shape] || PLANS[d.shape].fin) return;
  const top = new THREE.Vector3(0, 0, -1).applyEuler(
    new THREE.Euler(way.pitch ?? 0, way.rot, way.roll ?? 0, "YXZ"),
  );
  if (top.z < 0.5) return;
  const { white, black } = looks();
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.material === white) mesh.material = black;
    else if (mesh.material === black) mesh.material = white;
  });
}
