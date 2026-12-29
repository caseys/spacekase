import * as THREE from "three/webgpu";
import { WAY, arcs, type CrewRoute } from "../sim/tower";
import { Kit, METAL, type Lamp } from "./buildings";
import {
  DRK,
  PAINT,
  STL,
  WHT,
  YEL,
  blk,
  fine,
  lerp,
  piece,
  type Pose,
} from "./launchPads";

/**
 * How the crew get to the hatch when the tower's front belongs to the catching arms: a glass lift inside the tower that is
 * walked straight through (in on one side, out on the other), a short gallery along the tower's side, and a glass bridge
 * from its corner to a round cabin at the hatch, which folds back along the tower. Laid out by crewRoute (sim/tower.ts).
 */
const ACCENT = 0xe8641e;
const FLOOR = 0x59636c;
const LIT = { rough: 0.3, lit: 1.5 };
const LIFT = WAY.lift;
const W = WAY.w;
const HIGH = WAY.high;

const glass = new THREE.MeshStandardMaterial({
  color: 0xb8dcec,
  transparent: true,
  opacity: 0.2,
  roughness: 0.08,
  metalness: 0.1,
  side: THREE.DoubleSide,
  depthWrite: false,
});
type Span = [number, number];
/** Glass panes, as one mesh: left out where the tower is drawn plainly, for from afar. */
class Panes {
  private readonly k = new Kit();
  pane(x: Span, y: Span, z: Span) {
    blk(this.k, x, y, z, WHT);
    return this;
  }
  /** Round (0, z): from a to b, rad. */
  round(r: number, y: Span, z: number, [a, b]: Span) {
    this.k.add(
      new THREE.CylinderGeometry(
        r,
        r,
        y[1] - y[0],
        Math.ceil((b - a) * 8),
        1,
        true,
        a,
        b - a,
      ).translate(0, (y[0] + y[1]) / 2, z),
      WHT,
    );
  }
  onto(g: THREE.Group) {
    if (!fine()) return;
    const m = new THREE.Mesh(this.k.done([]), glass);
    m.renderOrder = 1;
    g.add(m);
  }
}

export interface CrewWay {
  /** The bridge: at the hatch (0) .. folded back along the tower (1). */
  bridge: Pose;
  /** The lift: how high its floor is, m. */
  lift: Pose;
  /** What moves: the bridge and the car. */
  moving: THREE.Group[];
}
export function crewWay(tower: THREE.Group, way: CrewRoute): CrewWay {
  const { y, zc, yaw, flip } = way;
  const { x: lx, half: h } = LIFT;
  const g = new THREE.Group();
  tower.add(g);
  const lamps: Lamp[] = [];
  shaft(g, lamps, zc, y);
  gallery(g, lamps, way);

  const car = piece(g, [lx, 0, zc], lamps, (k, own) => {
    blk(k, [-h, h], [-0.12, 0], [-h, h], FLOOR, { rough: 0.7 });
    blk(k, [-h, h], [HIGH, HIGH + 0.3], [-h, h], WHT, PAINT);
    blk(k, [-0.7, 0.7], [HIGH - 0.04, HIGH], [-0.7, 0.7], WHT, LIT);
    for (const s of [-1, 1]) {
      blk(k, [-h, h], [0, 0.4], [s * h - 0.05, s * h + 0.05], ACCENT, PAINT);
      k.bar(
        [-h, 0.9, s * (h - 0.1)],
        [h, 0.9, s * (h - 0.1)],
        0.06,
        STL,
        METAL,
      );
      for (const x of [-h, h])
        k.bar([x, 0, s * h], [x, HIGH + 0.1, s * h], 0.1, WHT, PAINT);
    }
    own.push([0, 1.8, 0, 5]);
  });
  const p = new Panes();
  for (const s of [-1, 1])
    p.pane([-h, h], [0.4, HIGH], [s * h - 0.02, s * h + 0.02]);
  p.onto(car);

  const arm = bridge(g, lamps, way);
  if (flip < 0) mirror(g);
  const plank = arm.userData.plank as THREE.Object3D | undefined;
  const turn: Pose = (at) => {
    let t = Math.max(0, Math.min(1, at));
    if (plank) {
      // Out of the fairing first, whose door shuts then (padGear.ts `doorway`).
      const short = WAY.cabin / (-way.hull - way.cabin.x);
      plank.scale.x = lerp(1, short, Math.min(1, t / 0.04));
      t = Math.max(0, (t - 0.18) / 0.82);
    }
    arm.rotation.y = flip * lerp(yaw, -Math.PI, t);
  };
  const lift: Pose = (floor) => {
    car.position.y = floor;
  };
  turn(0);
  lift(y);
  return { bridge: turn, lift, moving: [arm, car] };
}
/** All of it the other way round in x. */
function mirror(g: THREE.Group) {
  g.traverse((o) => {
    o.position.x *= -1;
    o.rotation.y *= -1;
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.geometry as THREE.BufferGeometry;
    m.scale(-1, 1, 1);
    // (a Kit's triangles share no corners: two of each change places, so that they still face out)
    for (const { array: v, itemSize: n } of Object.values(
      m.attributes,
    ) as THREE.BufferAttribute[])
      for (let i = 0; i < v.length; i += 3 * n)
        for (let j = i; j < i + n; j++) [v[j], v[j + n]] = [v[j + n], v[j]];
  });
}
/** The lift's shaft: four slim rails in glass, a lit doorway at its foot and one at the gallery. */
function shaft(g: THREE.Group, lamps: Lamp[], zc: number, y: number) {
  const { x: lx, half } = LIFT;
  const h = half + 0.18;
  const top = y + HIGH + 1;
  const m = piece(g, [lx, 0, zc], lamps, (k) => {
    for (const x of [-h, h])
      for (const z of [-h, h]) k.bar([x, 0, z], [x, top, z], 0.16, WHT, PAINT);
    for (let q = 5; q < top; q += 5)
      for (const s of [-1, 1]) {
        k.bar([-h, q, s * h], [h, q, s * h], 0.1, WHT, PAINT);
        if (Math.abs(q - y - 1) > 1.6)
          k.bar([s * h, q, -h], [s * h, q, h], 0.1, WHT, PAINT);
      }
    blk(
      k,
      [-h - 0.2, h + 0.2],
      [top, top + 1.2],
      [-h - 0.2, h + 0.2],
      WHT,
      PAINT,
    );
    for (const [x, floor] of [
      [h, 0.05],
      [-h, y],
    ])
      doorway(k, x, floor);
    // a lit path on the floor, from the side where the ramp and the stairs come up
    blk(k, [h, 13], [0.05, 0.08], [-W, W], FLOOR, { rough: 0.7 });
    for (const s of [-1, 1])
      blk(k, [h, 13], [0.05, 0.1], [s * W - 0.05, s * W + 0.05], WHT, LIT);
  });
  const p = new Panes();
  for (const s of [-1, 1])
    p.pane([-h, h], [0, top], [s * h - 0.02, s * h + 0.02]);
  p.pane([h - 0.02, h + 0.02], [HIGH + 0.4, top], [-h, h]);
  p.pane([-h - 0.02, 0.02 - h], [0, y - 0.2], [-h, h]);
  p.onto(m);
}
/** An orange frame round a way through at x, with a light over it. */
function doorway(k: Kit, x: number, floor: number) {
  const s = Math.sign(x);
  const t: Span = [x - 0.12, x + 0.22 * s].sort((a, b) => a - b) as Span;
  for (const z of [-1, 1])
    blk(
      k,
      t,
      [floor, floor + HIGH + 0.3],
      [z * 1.2 - 0.12, z * 1.2 + 0.12],
      ACCENT,
      PAINT,
    );
  blk(k, t, [floor + HIGH, floor + HIGH + 0.3], [-1.32, 1.32], ACCENT, PAINT);
  const lamp: Span = [x + 0.23 * s, x + 0.27 * s].sort((a, b) => a - b) as Span;
  blk(
    k,
    lamp,
    [floor + HIGH + 0.08, floor + HIGH + 0.2],
    [-0.8, 0.8],
    WHT,
    LIT,
  );
}
/** The gallery along the tower's side, from the lift to where the bridge begins: a floor, a roof, glass to the outside. */
function gallery(
  g: THREE.Group,
  lamps: Lamp[],
  { y, z0, z1, xEnd }: CrewRoute,
) {
  const { x0, x1 } = WAY;
  const m = piece(g, [0, y, 0], lamps, (k, own) => {
    blk(k, [x0, x1 - 0.2], [-0.3, 0], [z0, z1], FLOOR, { rough: 0.7 });
    blk(k, [x0, -6.6], [HIGH + 0.15, HIGH + 0.35], [z0, z1], WHT, PAINT);
    blk(k, [x0 + 0.05, x0 + 0.12], [0, 0.06], [z0, z1 - 2], WHT, LIT);
    blk(
      k,
      [-7.6, -7.4],
      [HIGH + 0.1, HIGH + 0.15],
      [z0 + 0.5, z1 - 0.5],
      WHT,
      LIT,
    );
    const n = Math.max(2, Math.round((z1 - z0) / 2));
    for (let i = 0; i <= n; i++) {
      const z = lerp(z0 + 0.06, z1 - 0.06, i / n);
      k.bar([x0 + 0.08, 0, z], [x0 + 0.08, HIGH + 0.2, z], 0.12, WHT, PAINT);
      k.bar([-6.3, -0.2, z], [x0 + 0.2, -0.2, z], 0.25, WHT, PAINT);
    }
    k.bar([x0 + 0.2, 1, z0], [x0 + 0.2, 1, z1 - 2.5], 0.06, STL, METAL);
    for (const q of [0.55, 1.1])
      k.bar([-6.2, q, z0 + 2.8], [-6.2, q, z1], 0.06, YEL, PAINT);
    // its struts back to the tower's columns
    for (const z of y > 4 ? [z0 + 0.5, z1 - 2] : [])
      k.bar([-6.2, -3, z], [x0 + 0.3, -0.3, z], 0.2, WHT, PAINT);
    own.push([-7.5, 2, (z0 + z1) / 2, 8]);
  });
  const p = new Panes();
  p.pane([x0 + 0.06, x0 + 0.1], [0.05, HIGH + 0.15], [z0, z1 - 2.5]);
  for (const [x, z] of [
    [x0, z0],
    [xEnd, z1],
  ])
    if (x < -6.5) p.pane([x, -6.4], [0.05, HIGH + 0.15], [z - 0.02, z + 0.02]);
  p.onto(m);
}
/** The bridge: along its own +z from the hinge, L long; white ribs and roof, glass on both sides, open on the gallery's side at its beginning. */
function bridge(g: THREE.Group, lamps: Lamp[], way: CrewRoute) {
  const { L, yaw, y } = way;
  const R = WAY.cabin;
  const end = L - 0.7 * R;
  const hatch = -way.hull - way.cabin.x; // the hull at the hatch
  const deep = hatch > R + 0.4;
  const m = piece(g, [way.px, y, way.pz], lamps, (k, own) => {
    k.add(
      new THREE.CylinderGeometry(0.3, 0.3, 4, 18).translate(-W + 0.2, 1, -0.2),
      ACCENT,
      PAINT,
    );
    blk(k, [-W, W], [-0.14, 0], [0, end], FLOOR, { rough: 0.7 });
    blk(
      k,
      [-W - 0.1, W + 0.1],
      [HIGH + 0.1, HIGH + 0.28],
      [0, end],
      WHT,
      PAINT,
    );
    blk(k, [-0.1, 0.1], [HIGH + 0.05, HIGH + 0.1], [0.6, end - 0.6], WHT, LIT);
    for (const s of [-1, 1]) {
      const from = s > 0 ? 2.1 : 0; // (the side one comes in by)
      k.bar([s * W, -0.35, 0], [s * W, -0.35, end], 0.32, WHT, PAINT);
      blk(k, [s * W - 0.04, s * W + 0.04], [0, 0.07], [from, end], WHT, LIT);
      k.bar(
        [s * (W - 0.1), 1, from],
        [s * (W - 0.1), 1, end],
        0.06,
        STL,
        METAL,
      );
      const n = Math.max(2, Math.round((end - from) / (fine() ? 2 : 5)));
      for (let i = 0; i <= n; i++) {
        const z = lerp(from + 0.06, end - 0.06, i / n);
        k.bar([s * W, -0.3, z], [s * W, HIGH + 0.2, z], 0.12, WHT, PAINT);
        k.bar([-W, -0.4, z], [W, -0.4, z], 0.14, WHT, PAINT);
      }
    }
    // the cabin: an orange ring at its foot and its top, slim posts, and the door square to the hull
    for (const [q0, q1, r, c] of [
      [-0.3, 0, R + 0.06, FLOOR],
      [-0.34, -0.12, R + 0.1, ACCENT],
      [HIGH + 0.1, HIGH + 0.4, R + 0.1, ACCENT],
      [HIGH + 0.4, HIGH + 0.5, R - 0.2, WHT],
    ])
      k.add(
        new THREE.CylinderGeometry(r, r, q1 - q0, 28).translate(
          0,
          (q0 + q1) / 2,
          L,
        ),
        c,
        PAINT,
      );
    k.add(
      new THREE.CylinderGeometry(0.5, 0.5, 0.05, 20).translate(
        0,
        HIGH + 0.08,
        L,
      ),
      WHT,
      LIT,
    );
    for (const [a, b] of arcs(way))
      for (const q of b - a > 1.5 ? [a, (a + b) / 2, b] : [a, b]) {
        const [x, z] = [Math.sin(q - yaw) * R, L + Math.cos(q - yaw) * R];
        k.bar([x, -0.1, z], [x, HIGH + 0.2, z], 0.1, WHT, PAINT);
      }
    k.place = new THREE.Matrix4()
      .makeRotationY(-yaw)
      .setPosition(new THREE.Vector3(0, 0, L));
    const D = WAY.door;
    const out = deep ? R + 0.1 : hatch; // (what goes on into a fairing draws in by itself)
    blk(k, [0.9, out - 0.03], [-0.12, 0.01], [-D, D], FLOOR, { rough: 0.7 });
    for (const s of [-1, 1]) {
      const post: Span = [s * (D + 0.1) - 0.1, s * (D + 0.1) + 0.1];
      blk(k, [1, R - 0.02], [-0.2, HIGH + 0.1], post, ACCENT, PAINT);
      blk(k, [R - 0.02, R + 0.1], [-0.15, HIGH], post, DRK);
      blk(
        k,
        [1, out - 0.03],
        [0, 0.05],
        [s * D - 0.04, s * D + 0.04],
        WHT,
        LIT,
      );
    }
    blk(k, [1, R - 0.02], [HIGH - 0.15, HIGH + 0.1], [-D, D], ACCENT, PAINT);
    blk(k, [R - 0.02, R + 0.1], [HIGH - 0.15, HIGH], [-D, D], DRK);
    k.place = null;
    blk(k, [-W + 0.05, -W + 0.1], [0.9, 1.2], [2.4, 3.2], YEL, PAINT);
    for (let z = 3; z < end; z += 5) own.push([0, 1.9, z, 6]);
  });
  const p = new Panes();
  p.pane([-W - 0.02, 0.02 - W], [0.07, HIGH + 0.1], [0, end]);
  p.pane([W - 0.02, W + 0.02], [0.07, HIGH + 0.1], [2.1, end]);
  p.pane([-W, W], [0.07, HIGH + 0.1], [-0.02, 0.02]);
  for (const [a, b] of arcs(way))
    p.round(R, [0, HIGH + 0.1], L, [a - yaw, b - yaw]);
  p.onto(m);
  if (deep) {
    const D = WAY.door - 0.2;
    const plank = piece(m, [0, 0, L], [], (k) => {
      blk(k, [R, hatch - 0.03], [-0.1, 0.012], [-D, D], FLOOR, { rough: 0.7 });
      for (const s of [-1, 1])
        blk(
          k,
          [R, hatch - 0.03],
          [0, 0.05],
          [s * D - 0.03, s * D + 0.03],
          WHT,
          LIT,
        );
    });
    plank.rotation.y = -yaw;
    m.userData.plank = plank;
  }
  return m;
}
