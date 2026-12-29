import * as THREE from "three/webgpu";
import type { Quat, Vec3 } from "../sim/vec";

/** Pieces of the line, and rings and sides of the tube that is drawn round it. */
const N = 20;
const RINGS = 80;
const ROUND = 5;
/** m, half its thickness. */
const THICK = 0.014;
const H = 1 / 60;
const ITER = 6;
/** How much more of it is out than the way it goes, how much of its motion it keeps in a second, and how softly it takes its shape. */
const SLACK = 1.1;
const KEEPS = 0.25;
const SOFT = 1.5;
/** How far it bows out, as a share of its way, and m at most. */
const BOW = 0.22;
const MOST = 4;
/** rad round the ship: beyond this it goes round the side it went before. */
const ACROSS = 2.8;

/** The ship a line goes round: a round body along its y. */
export interface Hull {
  /** Its foot in the scene, and how it is turned. */ mid: Vec3;
  q: Quat;
  /** Half its width, and from where to where it is, m. */ wide: number;
  from: number;
  to: number;
}
/** Out of the ship, if it is in it. */
function clear(x: THREE.Vector3, { wide, from, to }: Hull) {
  const r = Math.hypot(x.x, x.z);
  if (x.y < from || x.y > to || r >= wide || r < 1e-3) return;
  x.x *= wide / r;
  x.z *= wide / r;
}
/**
 * The way from a, on the ship's side, to b: round it, `wide` from its axis, as far as it is in the way, then straight on. at: the point
 * a share s of the way along. side: the way round it went last (1 or -1, 0 at first), kept while b is nearly straight across.
 */
function route(a: Vec3, b: Vec3, wide: number, side: number) {
  const ra = Math.hypot(a[0], a[2]);
  const rb = Math.hypot(b[0], b[2]);
  const from = Math.atan2(a[2], a[0]);
  let turn = Math.atan2(b[2], b[0]) - from;
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  // (straight across, the shorter way changes with the least movement: the line would be thrown from side to side)
  if (Math.abs(turn) > ACROSS && side * turn < 0) turn += side * 2 * Math.PI;
  // (from where b is in sight of the side, it goes straight)
  const seen = rb > wide ? Math.acos(wide / rb) : 0;
  const round = Math.max(0, Math.abs(turn) - seen);
  const arc = Math.max(ra, wide) * round;
  const left = from + Math.sign(turn) * round;
  const r0 = round ? wide : ra;
  const [x0, z0] = [r0 * Math.cos(left), r0 * Math.sin(left)];
  const flat = arc + Math.hypot(b[0] - x0, b[2] - z0);
  return {
    side: Math.sign(turn),
    long: Math.hypot(flat, b[1] - a[1]),
    at(s: number, to: THREE.Vector3) {
      const y = a[1] + (b[1] - a[1]) * s;
      const on = s * flat;
      if (on < arc) {
        const by = from + Math.sign(turn) * round * (on / arc);
        const r = ra + (wide - ra) * (on / arc);
        return to.set(r * Math.cos(by), y, r * Math.sin(by));
      }
      const k = flat > arc ? (on - arc) / (flat - arc) : 1;
      return to.set(x0 + (b[0] - x0) * k, y, z0 + (b[2] - z0) * k);
    },
  };
}

let look: THREE.MeshBasicNodeMaterial | null = null;

/**
 * One line from a hatch to somebody outside. Like a parachute's (chuteCloth.ts) it is points with a set way between them, moved by
 * Verlet steps; a soft pull to a wide bow stands in for its stiffness, so that it never knots. Only seen: nothing is held by it
 * (sim/eva.ts stops them at its end).
 */
class Tether {
  readonly mesh: THREE.Mesh;
  private readonly p = Array.from({ length: N + 1 }, () => new THREE.Vector3());
  private readonly was = this.p.map((x) => x.clone());
  /** Where it would lie of itself. */
  private readonly shape = this.p.map((x) => x.clone());
  private readonly pos = new Float32Array((RINGS + 1) * ROUND * 3);
  private readonly curve = new THREE.CatmullRomCurve3(this.p);
  private begun = false;
  private left = 0;
  private side = 0;
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    const faces: number[] = [];
    for (let k = 0; k < RINGS; k++)
      for (let j = 0; j < ROUND; j++) {
        const [a, b] = [k * ROUND + j, k * ROUND + ((j + 1) % ROUND)];
        faces.push(a, b, a + ROUND, b, b + ROUND, a + ROUND);
      }
    g.setIndex(faces);
    look ??= new THREE.MeshBasicNodeMaterial({
      color: "#808080",
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, look);
    this.mesh.frustumCulled = false;
  }
  /** a: the hatch, b: them, both in the ship's axes from its foot; hull: how the ship is drawn (its foot, its turn), and how wide and long it is there. */
  update(dt: number, a: Vec3, b: Vec3, hull: Hull) {
    const wide = Math.min(hull.wide, Math.hypot(b[0], b[2]));
    const way = route(a, b, wide, this.side);
    this.side = way.side;
    const far = way.long;
    // It bows out from the ship, and a little along it.
    const high = Math.min(MOST, BOW * far);
    const to = this.shape;
    for (let k = 0; k <= N; k++) {
      // (closer together by the hatch, where it goes round the ship)
      const s = (k / N) ** 1.6;
      const x = way.at(s, to[k]);
      const r = Math.hypot(x.x, x.z);
      const out = high * Math.sin(Math.PI * s);
      if (r > 0.05) x.set(x.x + (x.x / r) * out, x.y, x.z + (x.z / r) * out);
      x.y += 0.35 * high * Math.sin(2 * Math.PI * s);
      if (k && k < N) clear(x, hull);
    }
    const { p, was } = this;
    if (!this.begun || p[N].distanceTo(to[N]) > 5) {
      this.begun = true;
      p.forEach((x, k) => was[k].copy(x.copy(to[k])));
    }
    const keeps = Math.pow(KEEPS, H);
    const soft = 1 - Math.exp(-SOFT * H);
    this.left = Math.min(this.left + dt, 6 * H);
    for (; this.left >= H; this.left -= H) {
      for (let k = 1; k < N; k++) {
        const v = p[k].clone().sub(was[k]).multiplyScalar(keeps);
        was[k].copy(p[k]);
        p[k].add(v).lerp(to[k], soft);
      }
      for (let n = 0; n < ITER; n++) {
        p[0].copy(to[0]);
        p[N].copy(to[N]);
        for (let k = 0; k < N; k++) {
          const piece = to[k + 1].distanceTo(to[k]) * SLACK;
          const d = p[k + 1].clone().sub(p[k]);
          const l = d.length();
          if (l <= piece || l < 1e-6) continue; // (a line only pulls)
          d.multiplyScalar((l - piece) / l / 2);
          if (k) p[k].add(d);
          if (k + 1 < N) p[k + 1].sub(d);
        }
        for (let k = 1; k < N; k++) clear(p[k], hull);
      }
    }
    p[0].copy(to[0]);
    p[N].copy(to[N]);
    this.mesh.position.set(...hull.mid);
    this.mesh.quaternion.set(...hull.q);
    this.tube();
  }
  private tube() {
    const at = new THREE.Vector3();
    const way = new THREE.Vector3();
    const u = new THREE.Vector3(0.31, 0.9, 0.3);
    const w = new THREE.Vector3();
    const next = this.curve.getPoint(0);
    for (let k = 0; k <= RINGS; k++) {
      at.copy(next);
      if (k < RINGS) {
        this.curve.getPoint((k + 1) / RINGS, next);
        if (next.distanceToSquared(at) > 1e-10)
          way.copy(next).sub(at).normalize();
      }
      // (each ring turned as the one before, so that it doesn't twist)
      u.addScaledVector(way, -u.dot(way)).normalize();
      w.copy(way).cross(u);
      for (let j = 0; j < ROUND; j++) {
        const x = (j / ROUND) * 2 * Math.PI;
        const [c, s] = [Math.cos(x) * THICK, Math.sin(x) * THICK];
        this.pos.set(
          [
            at.x + u.x * c + w.x * s,
            at.y + u.y * c + w.y * s,
            at.z + u.z * c + w.z * s,
          ],
          (k * ROUND + j) * 3,
        );
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}

/** The lines of those outside. */
export class Tethers {
  private readonly all = new Map<string, Tether>();
  constructor(private readonly group: THREE.Object3D) {}
  /** lines: for each who is on one, from where to where in the axes of the ship it is made fast to, from its foot; and that ship. */
  update(dt: number, lines: Map<string, [Vec3, Vec3, Hull]>) {
    for (const [id, t] of this.all)
      if (!lines.has(id)) {
        this.group.remove(t.mesh);
        t.mesh.geometry.dispose();
        this.all.delete(id);
      }
    for (const [id, [a, b, hull]] of lines) {
      let t = this.all.get(id);
      if (!t) {
        this.all.set(id, (t = new Tether()));
        this.group.add(t.mesh);
      }
      t.update(dt, a, b, hull);
    }
  }
}
