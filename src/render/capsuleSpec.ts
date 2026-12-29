import * as THREE from "three/webgpu";
import {
  mergeGeometries,
  mergeVertices,
} from "three/addons/utils/BufferGeometryUtils.js";

/**
 * The crew capsules' shapes, shared by the outside model (partmesh.ts) and the inside view
 * (cockpit.ts), so windows, grooves and seat always agree. Part-local metres: origin at the bottom
 * node, +Y to the nose, −Z the hatch side. Designed outward from the pilot's eye: the pilot lies on
 * their back, looking up the stack, head toward −Z.
 */
/** The groove's paint. */
export const GROOVE_COLOR = 0x565b64;

interface Opening {
  y0: number;
  y1: number;
  w0: number;
  w1: number;
  rc: number;
  rcW?: number;
}
export interface CapsuleSpec {
  R: number;
  L: number;
  /** How much the cone narrows (of R) between the shoulder and the top, and the docking hatch's radius. */
  taper: number;
  nose: number;
  /** Resting eye position. Off the axis so the nose (docking ring, chute) doesn't hide the way ahead. */
  eye: readonly [number, number, number];
  /** Default and limit vertical field of view, degrees. */
  /** Couches, x of each, the pilot's first. */
  seats: number[];
  /**
   * The front groove: a notch cut into the hatch side of the cone. Its floor is at z = −f(y),
   * sloping in from (yRef, zRef) to zMin and running on up to yEnd; its side walls are at x = ±halfW.
   */
  notch: {
    halfW: number;
    yRef: number;
    zRef: number;
    slope: number;
    zMin: number;
    yEnd: number;
  };
  /** The front window, a hole in the groove floor: half width w0 at its foot (y0) tapering to w1, corners rounded by rc. */
  pane: Opening;
  /**
   * A port window each side, flush in the cone, a rad round from −Z. w0, w1: half widths as angles;
   * corners rounded over rc up and rcW across.
   */
  side: Opening & { a: number };
  /** Crew hatch, centred on −Z: centre height, half width and half height. */
  hatch: { y: number; hw: number; hh: number };
}

const ONE_SEAT: CapsuleSpec = {
  R: 0.9,
  L: 2.6,
  taper: 0.6,
  nose: 0.324,
  eye: [0, 1.3, -0.38],
  seats: [0],
  notch: {
    halfW: 0.245,
    yRef: 1.38,
    zRef: 0.53,
    slope: 0.893,
    zMin: 0.27,
    yEnd: 2.2,
  },
  pane: { y0: 1.39, y1: 1.66, w0: 0.215, w1: 0.175, rc: 0.06 },
  side: {
    a: 1.22,
    y0: 1.15,
    y1: 1.52,
    w0: 0.31,
    w1: 0.23,
    rc: 0.085,
    rcW: 0.15,
  },
  hatch: { y: 0.936, hw: 0.3, hh: 0.36 },
};
const THREE_SEAT: CapsuleSpec = {
  R: 1.85,
  L: 3.1,
  taper: 0.66,
  nose: 0.5,
  eye: [0, 1.45, -0.62],
  seats: [0, -0.64, 0.64],
  notch: {
    halfW: 0.43,
    yRef: 1.62,
    zRef: 0.9,
    slope: 0.893,
    zMin: 0.5,
    yEnd: 2.6,
  },
  // Each window where its seat's eye looks out, ahead and a little down: the middle one down the groove to below
  // the pilot's gaze, and one up the cone ahead of each of the others.
  pane: { y0: 1.63, y1: 2.25, w0: 0.38, w1: 0.3, rc: 0.08 },
  side: { a: 0.9, y0: 1.95, y1: 2.45, w0: 0.26, w1: 0.22, rc: 0.1, rcW: 0.09 },
  hatch: { y: 1.05, hw: 0.4, hh: 0.42 },
};

/** A capsule's shape: its table, and the geometry both views build from it. */
export type Capsule = ReturnType<typeof capsule>;
function capsule(C: CapsuleSpec) {
  const { R, L } = C;
  /** Cone radius at height y. */
  const coneR = (y: number) => R * (0.97 - C.taper * ((y / L - 0.12) / 0.74));
  /** Hull radius at height y, between the shoulder (0.1 L) and the top. */
  function hullR(y: number) {
    if (y < 0.12 * L)
      return THREE.MathUtils.lerp(
        R * 0.985,
        coneR(0.12 * L),
        Math.max(0, (y - 0.1 * L) / (0.02 * L)),
      );
    if (y <= 0.86 * L) return coneR(y);
    return THREE.MathUtils.lerp(
      coneR(0.86 * L),
      C.nose,
      Math.min(1, (y - 0.86 * L) / (0.04 * L)),
    );
  }
  /** The groove floor's distance from the axis at height y (on the −Z side). */
  const notchFloor = (y: number) =>
    Math.max(C.notch.zMin, C.notch.zRef - (y - C.notch.yRef) * C.notch.slope);

  /** Half width of a window at height y: tapered, with rounded corners. */
  function half(o: Opening, y: number) {
    const t = THREE.MathUtils.clamp((y - o.y0) / (o.y1 - o.y0), 0, 1);
    const d = THREE.MathUtils.clamp(Math.min(y - o.y0, o.y1 - y), 0, o.rc);
    const k = 1 - d / o.rc;
    return (
      THREE.MathUtils.lerp(o.w0, o.w1, t) -
      (o.rcW ?? o.rc) * (1 - Math.sqrt(1 - k * k))
    );
  }
  /** The heights a window's outline is sampled at: close together round the corners. */
  function steps(o: Opening) {
    const up = Array.from(
      { length: 7 },
      (_, i) => o.rc * (1 - Math.cos((i / 6) * (Math.PI / 2))),
    );
    return [
      ...up.map((d) => o.y0 + d),
      (o.y0 + o.y1) / 2,
      ...up.reverse().map((d) => o.y1 - d),
    ];
  }

  interface Row {
    y: number;
    r: number;
    xe: number;
    zw: number;
    f: number;
  }
  /** The hull's cross-section at height y: how far the notch reaches (xe), where its walls meet the hull (zw) and floor (f). */
  function row(y: number, cut = y <= C.notch.yEnd): Row {
    const r = hullR(y);
    const f = notchFloor(y);
    if (!cut || f >= r) return { y, r, xe: 0, zw: r, f: r };
    const xe = Math.min(C.notch.halfW, Math.sqrt(r * r - f * f));
    return { y, r, xe, zw: Math.sqrt(r * r - xe * xe), f };
  }

  /** Where the groove's floor stops sloping: there it is as deep as it gets. */
  const knee = C.notch.yRef + (C.notch.zRef - C.notch.zMin) / C.notch.slope;
  /** The height between two others, the hull whole at the first, where the groove is x wide to each side. */
  function whereWide(x: number, from: number, to: number) {
    for (let k = 0; k < 40; k++) {
      const y = (from + to) / 2;
      if (hullR(y) ** 2 - notchFloor(y) ** 2 > x * x) to = y;
      else from = y;
    }
    return to;
  }
  /** Its lower edge is an arch: the heights where it is wider by an eighth. */
  const arch = Array.from({ length: 9 }, (_, i) =>
    whereWide((C.notch.halfW * i) / 8, 0.12 * L, knee),
  );
  /** Toward the nose the hull closes in on it: from where, and on to its end. */
  const closing = [0, 1, 2].map((i) => {
    const y = whereWide(C.notch.halfW, C.notch.yEnd, knee);
    return y + ((C.notch.yEnd - y) * i) / 3;
  });
  /** The heights that go all the way round: the hull is straight between them. */
  const RINGS = [0.1 * L, 0.12 * L, 0.86 * L, 0.9 * L, L];

  function rows(): Row[] {
    const { notch, pane, side } = C;
    const ys = [
      ...RINGS,
      ...steps(pane),
      ...steps(side),
      ...arch,
      knee,
      ...closing,
      notch.yEnd,
    ];
    // (Above the arch the groove's edge hardly bends.)
    for (let y = arch[8] + 0.2; y < closing[0]; y += 0.2)
      if (ys.every((o) => Math.abs(o - y) > 0.05)) ys.push(y);
    ys.sort((a, b) => a - b);
    const out: Row[] = [];
    for (const y of ys) {
      out.push(row(y));
      if (y === notch.yEnd) out.push(row(y, false)); // the groove's end wall
    }
    return out;
  }

  /**
   * The cone and docking collar with the groove notched in and the window holes left open. One
   * surface, facing outward: the outside model draws its front faces, the cabin its front faces (the
   * groove seen through the panes) and its back faces (the walls around the pilot). Made once, for all.
   */
  let hull: THREE.BufferGeometry | undefined;
  const hullGeometry = () => (hull ??= makeHull());
  function makeHull(): THREE.BufferGeometry {
    const { pane, side, hatch } = C;
    // The way through the hatch: a hole in the −Z side, which its frame and door cover.
    const [hx, lo, hi] = [
      hatch.hw * 0.85,
      hatch.y - hatch.hh * 0.87,
      hatch.y + hatch.hh * 0.87,
    ];
    const NEAR = 0.55; // beyond this angle from −Z the arc's columns are fixed
    const fixed: number[] = [];
    for (let i = 0; i <= 64; i++)
      fixed.push(NEAR + ((2 * Math.PI - 2 * NEAR) * i) / 64);
    // The port windows' columns: spread evenly across each, and drawn in row by row to its outline.
    const ports = [side.a, 2 * Math.PI - side.a].map((mid) => {
      const near = (a: number) =>
        fixed.reduce(
          (k, v, i) => (Math.abs(v - a) < Math.abs(fixed[k] - a) ? i : k),
          0,
        );
      const k0 = near(mid - side.w0);
      const k1 = near(mid + side.w0);
      for (let i = k0; i <= k1; i++)
        fixed[i] = mid + side.w0 * ((2 * (i - k0)) / (k1 - k0) - 1);
      return { mid, k0, k1 };
    });
    const inSpan = (o: Opening, y: number) =>
      y >= o.y0 - 1e-6 && y <= o.y1 + 1e-6;
    type P = [number, number, number];
    const section = (o: Row) => {
      const phi = Math.asin(o.xe / o.r);
      const lead = [0, 1, 2].map((i) => phi + ((NEAR - phi) * i) / 3);
      const cols = [...fixed];
      if (inSpan(side, o.y)) {
        for (const { mid, k0, k1 } of ports) {
          for (let i = k0; i <= k1; i++)
            cols[i] = mid + half(side, o.y) * ((2 * (i - k0)) / (k1 - k0) - 1);
        }
      }
      const angles = [
        ...lead,
        ...cols,
        ...lead.map((a) => 2 * Math.PI - a).reverse(),
      ];
      const arc = angles.map((a): P => [
        -o.r * Math.sin(a),
        o.y,
        -o.r * Math.cos(a),
      ]);
      const c = (x: number) => Math.min(x, o.xe);
      // Wall down from the hull, across the floor (+x to −x), wall back up.
      const flat: P[] = [
        [o.xe, o.y, -o.zw],
        ...[o.xe, c(half(pane, o.y)), -c(half(pane, o.y)), -o.xe].map(
          (x): P => [x, o.y, -o.f],
        ),
        [-o.xe, o.y, -o.zw],
      ];
      return { angles, arc, flat };
    };
    const pos: number[] = [];
    const nrm: number[] = [];
    const groove = { pos: [] as number[], nrm: [] as number[] }; // the notch's floor and walls: their own group, painted darker
    let out = { pos, nrm };
    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    const n = new THREE.Vector3();
    const e = new THREE.Vector3();
    const face = (a: P, b: P, c: P, na?: P, nb?: P, nc?: P) => {
      n.subVectors(vb.set(...b), va.set(...a)).cross(
        e.subVectors(vc.set(...c), va),
      );
      if (n.lengthSq() < 1e-14) return;
      n.normalize();
      out.pos.push(...a, ...b, ...c);
      for (const v of [na, nb, nc]) out.nrm.push(...(v ?? [n.x, n.y, n.z]));
    };
    /** A face, less what of it lies in the hatch's hole. */
    const tri = (a: P, b: P, c: P, na?: P, nb?: P, nc?: P) => {
      const near = [a, b, c].every((p) => p[2] < 0);
      const clear =
        [a, b, c].every((p) => p[0] >= hx) ||
        [a, b, c].every((p) => p[0] <= -hx) ||
        [a, b, c].every((p) => p[1] >= hi) ||
        [a, b, c].every((p) => p[1] <= lo);
      if (!near || clear) return face(a, b, c, na, nb, nc);
      // Cut off what is beyond each edge in turn; what is left over at the end is the hole.
      interface Q {
        p: P;
        n?: P;
      }
      let rest: Q[] = [
        { p: a, n: na },
        { p: b, n: nb },
        { p: c, n: nc },
      ];
      for (const [i, to, at] of [
        [0, 1, hx],
        [0, -1, hx],
        [1, 1, hi],
        [1, -1, -lo],
      ]) {
        const keep: Q[] = [];
        const off: Q[] = [];
        rest.forEach((u, k) => {
          const v = rest[(k + 1) % rest.length];
          const du = u.p[i] * to - at;
          const dv = v.p[i] * to - at;
          (du > 0 ? off : keep).push(u);
          if (du > 0 === dv > 0) return;
          const t = du / (du - dv);
          const mix = (x: P, y: P) => x.map((w, j) => w + (y[j] - w) * t) as P;
          const cut = { p: mix(u.p, v.p), n: u.n && v.n && mix(u.n, v.n) };
          keep.push(cut);
          off.push(cut);
        });
        for (let k = 1; k + 1 < off.length; k++)
          face(
            off[0].p,
            off[k].p,
            off[k + 1].p,
            off[0].n,
            off[k].n,
            off[k + 1].n,
          );
        rest = keep;
      }
    };
    const all = rows();
    const cuts = all.map(section);
    // (+3: the arc starts with the columns leading in from the groove's edge.)
    // From a column beyond one port to a column short of the other, round the back: only RINGS are needed there.
    const back = [ports[0].k1 + 4, ports[1].k0 + 2];
    for (let j = 0; j + 1 < all.length; j++) {
      const lo = all[j];
      const hi = all[j + 1];
      const A = cuts[j];
      const B = cuts[j + 1];
      const dy = hi.y - lo.y;
      const slope = dy > 1e-6 ? (hi.r - lo.r) / dy : 0;
      const k = 1 / Math.hypot(1, slope);
      const rn = (p: P, r: number): P => [
        (p[0] / r) * k,
        -slope * k,
        (p[2] / r) * k,
      ];
      const inside = (y0: number, y1: number) =>
        dy > 1e-6 && lo.y >= y0 - 1e-6 && hi.y <= y1 + 1e-6;
      out = { pos, nrm };
      for (let i = 0; i + 1 < A.arc.length; i++) {
        if (i >= back[0] && i < back[1]) continue;
        if (
          inside(side.y0, side.y1) &&
          ports.some((p) => i >= p.k0 + 3 && i < p.k1 + 3)
        )
          continue;
        const [a, b, c, d] = [A.arc[i], A.arc[i + 1], B.arc[i], B.arc[i + 1]];
        if (dy > 1e-6) {
          tri(a, b, c, rn(a, lo.r), rn(b, lo.r), rn(c, hi.r));
          tri(b, d, c, rn(b, lo.r), rn(d, hi.r), rn(c, hi.r));
        } else {
          tri(a, b, c);
          tri(b, d, c);
        }
      }
      out = groove;
      for (let i = 0; i + 1 < A.flat.length; i++) {
        // flat: [wall top, floor ×4, wall top]; the middle floor cell is the window.
        if (i === 2 && inside(pane.y0, pane.y1)) continue;
        tri(A.flat[i], A.flat[i + 1], B.flat[i]);
        tri(A.flat[i + 1], B.flat[i + 1], B.flat[i]);
      }
    }
    out = { pos, nrm };
    for (let j = 0; j + 1 < RINGS.length; j++) {
      const from = all.findIndex((o) => o.y === RINGS[j]);
      const to = all.findIndex((o) => o.y === RINGS[j + 1]);
      const [A, B] = [cuts[from].arc, cuts[to].arc];
      const slope =
        (all[to].r - all[from].r) / Math.max(1e-6, all[to].y - all[from].y);
      const k = 1 / Math.hypot(1, slope);
      const add = (...t: P[]) => {
        const [na, nb, nc] = t.map((p): P => {
          const r = Math.hypot(p[0], p[2]);
          return [(p[0] / r) * k, -slope * k, (p[2] / r) * k];
        });
        tri(t[0], t[1], t[2], na, nb, nc);
      };
      for (let i = back[0] + 1; i < back[1] - 1; i++) {
        add(A[i], A[i + 1], B[i]);
        add(A[i + 1], B[i + 1], B[i]);
      }
      // At either end a column with a point in every row meets one with two.
      const half = Math.ceil((from + to) / 2);
      const [l, r] = back;
      for (let n = from; n < to; n++) {
        const far = n < half ? A : B;
        add(cuts[n].arc[l], far[l + 1], cuts[n + 1].arc[l]);
        add(far[r - 1], cuts[n].arc[r], cuts[n + 1].arc[r]);
      }
      add(A[l + 1], B[l + 1], cuts[half].arc[l]);
      add(A[r - 1], cuts[half].arc[r], B[r - 1]);
    }
    const g = new THREE.BufferGeometry();
    g.addGroup(0, pos.length / 3, 0);
    g.addGroup(pos.length / 3, groove.pos.length / 3, 1);
    for (const x of groove.pos) pos.push(x);
    for (const x of groove.nrm) nrm.push(x);
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(
        new Float32Array((pos.length / 3) * 2),
        2,
      ),
    );
    return mergeVertices(g); // (in the same order, so the groups still hold)
  }

  type V = THREE.Vector3;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** A point on the cone: angle a from −Z toward −X, height y. */
  const onHull = (a: number, y: number) =>
    v(-hullR(y) * Math.sin(a), y, -hullR(y) * Math.cos(a));
  const paneAt = (x: number, y: number) => v(x, y, -notchFloor(y));

  /** The windows' outlines, each a closed loop: the front one, then the two ports. */
  function windowLoops(): V[][] {
    const { pane: p, side: s } = C;
    const loop = (o: Opening, at: (side: number, y: number) => V) => {
      const ys = steps(o);
      // The top and bottom edges in steps too, so a port's follow the cone instead of cutting across it.
      const across = (y: number) =>
        [-2, -1, 0, 1, 2].map((k) => at((half(o, y) * k) / 3, y));
      return [
        ...ys.map((y) => at(-half(o, y), y)),
        ...across(o.y1),
        ...[...ys].reverse().map((y) => at(half(o, y), y)),
        ...across(o.y0).reverse(),
      ];
    };
    return [
      loop(p, paneAt),
      ...[s.a, 2 * Math.PI - s.a].map((mid) =>
        loop(s, (d, y) => onHull(mid + d, y)),
      ),
    ];
  }

  /** How far the outside glass sits back from the hull, m. */
  const RECESS = 0.035;
  /** A point of window w's outline (0: front, else a port) moved back to where its glass is. */
  const sunk = (p: V, w: number) => {
    // Into the hull: square to the groove floor, or toward the axis.
    const n = w === 0 ? v(0, -C.notch.slope, 1) : v(-p.x, 0, -p.z);
    return p.clone().addScaledVector(n.normalize(), RECESS);
  };

  /** The walls of the recess each pane of outside glass sits in. */
  function revealGeometry(): THREE.BufferGeometry {
    const pos: number[] = [];
    windowLoops().forEach((q, w) =>
      q.forEach((a, i) => {
        const b = q[(i + 1) % q.length];
        const c = sunk(a, w);
        const d = sunk(b, w);
        for (const o of [a, b, c, b, d, c]) pos.push(...o.toArray());
      }),
    );
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  }

  /**
   * One smooth strip along a line, mitred where it turns. out: which way is out of the surface it lies on; ring: its
   * section, as points and the way each faces, out and across.
   */
  function strip(
    line: V[],
    out: (p: V) => V,
    ring: [number, number, number, number][],
    closed = false,
  ): THREE.BufferGeometry {
    const n = line.length;
    const m = ring.length;
    const pos: number[] = [];
    const nrm: number[] = [];
    const idx: number[] = [];
    line.forEach((p, i) => {
      const before = closed || i ? line[(i + n - 1) % n] : null;
      const after = closed || i + 1 < n ? line[(i + 1) % n] : null;
      const to = (after ?? p)
        .clone()
        .sub(after ? p : before!)
        .normalize();
      const from = before ? p.clone().sub(before).normalize() : to;
      const along = from.clone().add(to).normalize();
      const up = out(p).normalize();
      up.addScaledVector(along, -up.dot(along)).normalize();
      const side = up.clone().cross(along);
      // What lies in the plane of the bend is as much longer there as the mitre is wider.
      const bend = to.clone().sub(from).normalize();
      const more = 1 / Math.max(0.5, along.dot(to)) - 1;
      for (const [u, w, nu, nw] of ring) {
        const at = up.clone().multiplyScalar(u).addScaledVector(side, w);
        at.addScaledVector(bend, at.dot(bend) * more).add(p);
        pos.push(at.x, at.y, at.z);
        const f = up.clone().multiplyScalar(nu).addScaledVector(side, nw);
        nrm.push(f.x, f.y, f.z);
      }
      if (!after) return;
      for (let k = 0; k < m; k++) {
        const [a, b] = [i * m + k, i * m + ((k + 1) % m)];
        const [c, d] = [
          ((i + 1) % n) * m + k,
          ((i + 1) % n) * m + ((k + 1) % m),
        ];
        idx.push(a, c, b, b, c, d);
      }
    });
    for (const end of closed ? [] : [0, n - 1]) {
      const face = line[end]
        .clone()
        .sub(line[end ? n - 2 : 1])
        .normalize();
      const first = pos.length / 3;
      pos.push(...pos.slice(end * m * 3, (end + 1) * m * 3));
      for (let k = 0; k < m; k++) nrm.push(face.x, face.y, face.z);
      for (let k = 1; k + 1 < m; k++)
        idx.push(first, first + k + (end ? 1 : 0), first + k + (end ? 0 : 1));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(
        new Float32Array((pos.length / 3) * 2),
        2,
      ),
    );
    g.setIndex(idx);
    return g;
  }
  /** A square section t wide, its corners taken off. */
  const square = (t: number) =>
    [0, 1, 2, 3].flatMap((q) => {
      const [c, s] = [Math.cos((q * Math.PI) / 2), Math.sin((q * Math.PI) / 2)];
      return [-0.28, 0.28].map((w): [number, number, number, number] => [
        t * (c / 2 - s * w),
        t * (s / 2 + c * w),
        c,
        s,
      ]);
    });
  const round = (r: number) =>
    Array.from({ length: 8 }, (_, i): [number, number, number, number] => {
      const [c, s] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)];
      return [r * c, r * s, c, s];
    });
  /** Out of the groove floor, for its window, or out of the hull. */
  const outward = (p: V, w: number) =>
    w === 0 ? v(0, C.notch.slope, -1) : v(p.x, 0, p.z);

  /** A rounded surround proud of the hull round each window (the outside model only). */
  const bezelGeometry = () =>
    mergeGeometries(
      windowLoops().map((q, w) =>
        strip(q, (p) => outward(p, w), round(0.019), true),
      ),
    );

  /** Glass filling each window, set back and facing out (the outside model only). */
  function glassGeometry(): THREE.BufferGeometry {
    const pos: number[] = [];
    const { pane, side } = C;
    const fill = (
      o: Opening,
      slices: number,
      at: (side: number, y: number) => V,
    ) => {
      const ys = steps(o);
      for (let j = 0; j + 1 < ys.length; j++) {
        for (let i = 0; i < slices; i++) {
          const x = (y: number, k: number) =>
            half(o, y) * ((2 * k) / slices - 1);
          const [y0, y1] = [ys[j], ys[j + 1]];
          const q = [
            at(x(y0, i), y0),
            at(x(y0, i + 1), y0),
            at(x(y1, i + 1), y1),
            at(x(y1, i), y1),
          ];
          for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...q[k].toArray());
        }
      }
    };
    fill(pane, 1, (x, y) => sunk(paneAt(-x, y), 0)); // right to left, so it faces out of the groove
    for (const mid of [side.a, 2 * Math.PI - side.a])
      fill(side, 6, (d, y) => sunk(onHull(mid + d, y), 1));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(
        new Float32Array((pos.length / 3) * 2),
        2,
      ),
    );
    g.computeVertexNormals();
    return g;
  }

  /** Two stiffening ribs running up the groove floor, above the front window. */
  function ribGeometry(): THREE.BufferGeometry {
    const { pane, notch } = C;
    const foot = pane.y1 + 0.035;
    const ys = [foot, ...(knee > foot ? [knee] : []), notch.yEnd - 0.12];
    return mergeGeometries(
      [-notch.halfW / 3, notch.halfW / 3].map((x) =>
        strip(
          ys.map((y) => v(x, y, -notchFloor(y) - 0.004)),
          (p) => outward(p, 0),
          square(0.016),
        ),
      ),
    );
  }

  /** The rim of the groove, up one side from its foot and up the other. */
  function rimGeometry(): THREE.BufferGeometry {
    const cut = rows().filter((o) => o.xe > 0.001);
    const up = (k: number) => cut.map((o) => v(k * o.xe, o.y, -o.zw));
    return strip(
      [...up(-1).reverse(), v(0, arch[0], -hullR(arch[0])), ...up(1)],
      (p) => outward(p, 1),
      square(0.012),
    );
  }

  /** The windows' frames, as the cabin sees them (outside, the surrounds cover them). */
  const frameGeometry = () =>
    mergeGeometries(
      windowLoops().map((q, w) =>
        strip(q, (p) => outward(p, w), square(0.012), true),
      ),
    );

  /** The docking collar above the cone. */
  function collarGeometry(): THREE.BufferGeometry {
    const pts: [number, number][] = [
      [C.nose + 0.02, 0.9 * L],
      [C.nose + 0.02, 0.97 * L],
      [C.nose * 0.833, L + 0.02],
      [0.001, L + 0.02],
    ];
    return new THREE.LatheGeometry(
      pts.map(([r, y]) => new THREE.Vector2(r, y)),
      32,
    );
  }

  return {
    ...C,
    coneR,
    hullR,
    notchFloor,
    hullGeometry,
    windowLoops,
    revealGeometry,
    bezelGeometry,
    glassGeometry,
    ribGeometry,
    rimGeometry,
    frameGeometry,
    collarGeometry,
  };
}

/** Capsules with an inside view, by part id. */
export const CAPSULES: Record<string, Capsule> = {
  "pod.capsule": capsule(ONE_SEAT),
  "pod.capsule3": capsule(THREE_SEAT),
};
