import * as THREE from "three/webgpu";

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

  function rows(): Row[] {
    const { notch, pane, side } = C;
    const ys = [
      0.1 * L,
      0.12 * L,
      ...steps(pane),
      ...steps(side),
      notch.yRef + (notch.zRef - notch.zMin) / notch.slope,
      notch.yEnd,
      0.86 * L,
      0.9 * L,
      L,
    ];
    for (let y = 0.4; y < notch.yEnd; y += 0.035)
      if (ys.every((o) => Math.abs(o - y) > 0.008)) ys.push(y);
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
   * groove seen through the panes) and its back faces (the walls around the pilot).
   */
  function hullGeometry(): THREE.BufferGeometry {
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
    for (let j = 0; j + 1 < all.length; j++) {
      const lo = all[j];
      const hi = all[j + 1];
      const A = section(lo);
      const B = section(hi);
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
        // (+3: the arc starts with the columns leading in from the groove's edge.)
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
    return g;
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

  /** A rounded surround proud of the hull round each window (the outside model only). */
  function bezelMeshes(mat: THREE.Material): THREE.Mesh[] {
    return windowLoops().map(
      (q) =>
        new THREE.Mesh(
          new THREE.TubeGeometry(
            new THREE.CatmullRomCurve3(q, true, "centripetal"),
            q.length * 4,
            0.019,
            8,
            true,
          ),
          mat,
        ),
    );
  }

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

  /** A square bar from a to b. */
  function bar(a: V, b: V, t: number, mat: THREE.Material) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(t, a.distanceTo(b) + t * 0.6, t),
      mat,
    );
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(v(0, 1, 0), b.clone().sub(a).normalize());
    return m;
  }

  /** Two stiffening ribs running up the groove floor, above the front window. */
  function ribMeshes(mat: THREE.Material): THREE.Mesh[] {
    const { pane, notch } = C;
    const knee = notch.yRef + (notch.zRef - notch.zMin) / notch.slope; // where the floor stops sloping
    const ys = [pane.y1 + 0.035, knee, notch.yEnd - 0.12];
    return [-notch.halfW / 3, notch.halfW / 3].flatMap((x) =>
      [0, 1].map((i) =>
        bar(
          v(x, ys[i], -notchFloor(ys[i]) - 0.004),
          v(x, ys[i + 1], -notchFloor(ys[i + 1]) - 0.004),
          0.016,
          mat,
        ),
      ),
    );
  }

  /** Window frames and the rim of the groove. */
  function frameMeshes(mat: THREE.Material): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    windowLoops().forEach((q) =>
      q.forEach((p, i) => out.push(bar(p, q[(i + 1) % q.length], 0.012, mat))),
    );
    const cut = rows().filter((o) => o.xe > 0.001);
    for (let i = 0; i + 1 < cut.length; i += 1) {
      for (const k of [-1, 1]) {
        out.push(
          bar(
            v(k * cut[i].xe, cut[i].y, -cut[i].zw),
            v(k * cut[i + 1].xe, cut[i + 1].y, -cut[i + 1].zw),
            0.012,
            mat,
          ),
        );
      }
    }
    return out;
  }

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
    bezelMeshes,
    glassGeometry,
    ribMeshes,
    frameMeshes,
    collarGeometry,
  };
}

/** Capsules with an inside view, by part id. */
export const CAPSULES: Record<string, Capsule> = {
  "pod.capsule": capsule(ONE_SEAT),
  "pod.capsule3": capsule(THREE_SEAT),
};
