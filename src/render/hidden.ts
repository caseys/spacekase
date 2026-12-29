import * as THREE from "three/webgpu";
import { HILL } from "../terrain/hill";
import { RING } from "../terrain/ring";
import { Plants, type Crowd } from "./plantJoin";
import { CHUNK_N } from "../terrain/cube";
import type { OwnKind } from "../terrain/base";
import type { PadKind } from "../terrain/ground";
import { FX_LAYER, keepOut, onlyThrough, roundWindow, type Shell } from "./fx";

/**
 * What stands behind something large is left out of the picture. From each eye, for every bearing round it, there is kept
 * how high the large things reach that are nearer than so far: what lies wholly under that is hidden, since those things
 * stand on the ground. It is worked out as the picture is drawn, from the very eyes it is drawn for, so nothing comes late;
 * in a headset a thing is left out only if neither eye would see it. Shadows and other cameras' pictures leave nothing out.
 */

/** Something solid on the ground, seen from above: its corners in order (convex; x, z), and how high it is, m. */
export interface Block {
  at: [x: number, z: number][];
  top: number;
}
type Filled = [x0: number, x1: number, top: number, z0: number, z1: number];
/**
 * What of a building no ray gets through (tried with rays on their models), a little inside its walls: always, and with its
 * doors shut. What isn't here hides nothing.
 */
const FILLED: Partial<Record<OwnKind, { is?: Filled[]; shut?: Filled[] }>> = {
  comms: {
    is: [
      [-5.6, 11.6, 7.7, -8.6, 2.6],
      [9.6, 15.4, 10.2, -1.9, 3.9],
    ],
  },
  shed: { shut: [[-8.8, 3.8, 15, -8.8, 2.8]] },
  hall: {
    is: [
      [-14.9, 6.9, 29.7, -15.8, 7.2],
      [7, 17.8, 7.9, -14.6, 2.7],
    ],
  },
  assembly: {
    is: [
      [-23.8, 9.8, 49.7, -21.9, 12.4],
      [9.8, 23.7, 18.7, -19.6, 7.7],
    ],
  },
  hangar: { shut: [[-17, 17, 8.5, -17.2, 11.2]] },
  longhangar: { shut: [[-29.6, 29.6, 14.2, -21.7, 13.6]] },
  garage: {
    is: [[8.2, 14.6, 5.3, -9.6, 2.6]],
    shut: [[-14.6, 14.6, 5.3, -9.6, 2.4]],
  },
  lab: {
    is: [
      [1.4, 18.6, 5.9, -8.3, -1.7],
      [4, 16, 5.9, -11, 1],
      [6.7, 13.3, 5.9, -13.6, 3.6],
    ],
    shut: [[-19.1, -4.9, 5.7, -12.6, 2.4]],
  },
  mission: { is: [[-14.6, 14.6, 4, -13.1, 3.4]] },
  lounge: {
    is: [
      [-0.6, 8.6, 3.5, -11.5, 1.5],
      [-2.6, 10.6, 3.5, -9.6, -0.4],
    ],
  },
  depot: {
    is: [
      [-13.4, -8.6, 9, -14.4, -9.6],
      [-3.4, 1.4, 9, -14.4, -9.6],
    ],
  },
};
const boxed = ([x0, x1, top, z0, z1]: Filled): Block => ({
  top,
  at: [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ],
});
/** What hides in a building of that kind, in its own axes. shut: its doors are, and don't move. */
export const blocksIn = (kind: string, shut: boolean): Block[] => {
  const f = FILLED[kind as OwnKind];
  return [...(f?.is ?? []), ...((shut && f?.shut) || [])].map(boxed);
};

/** The top corners of one, in order, in the axes of all that stands at a site. */
export type Corners = THREE.Vector3[];
export const cornersOf = ({ at, top }: Block, place?: THREE.Matrix4): Corners =>
  at.map(([x, z]) => {
    const p = new THREE.Vector3(x, top, z);
    return place ? p.applyMatrix4(place) : p;
  });

/** A round place about z, cut by straight lines: what is left where a·x + b·z <= c for each. */
function cut(r: number, z: number, lines: [number, number, number][]) {
  let at: [number, number][] = Array.from({ length: 16 }, (_, i) => {
    const a = (i * Math.PI) / 8;
    return [r * Math.cos(a), z + r * Math.sin(a)];
  });
  for (const [a, b, c] of lines) {
    const off = ([x, z]: [number, number]) => a * x + b * z - c;
    at = at.flatMap((p, i) => {
      const q = at[(i + 1) % at.length];
      const [u, v] = [off(p), off(q)];
      const mid: [number, number][] =
        u * v < 0
          ? [
              [
                p[0] + ((q[0] - p[0]) * u) / (u - v),
                p[1] + ((q[1] - p[1]) * u) / (u - v),
              ],
            ]
          : [];
      return u <= 0 ? [p, ...mid] : mid;
    });
  }
  return at;
}
/** What hides of a heavy pad's own hill or platform, in the pad's axes on the ground. */
export function blocksOfPad({ heavy }: PadKind): Block[] {
  if (heavy === "ring") {
    const { x, z0, z1 } = RING.deck;
    return [boxed([-x + 0.4, x - 0.4, RING.y - 0.4, z0 + 0.4, z1 - 0.4])];
  }
  if (heavy !== "hill") return [];
  const { chute, bay, steps, z } = HILL;
  // On either side of the chute, behind it, and before and behind the bay.
  const side = chute.half + 0.6;
  const back = chute.back - 0.6;
  const south = bay.x + 0.8;
  const [b0, b1] = [bay.z - bay.half - 0.8, bay.z + bay.half + 0.8];
  const pieces: [number, number, number][][] = [
    [[-1, 0, -side]],
    [
      [1, 0, side],
      [-1, 0, -south],
      [0, 1, back],
    ],
    [
      [1, 0, -side],
      [0, -1, -b1],
    ],
    [
      [1, 0, side],
      [0, 1, b0],
    ],
  ];
  return steps.flatMap(({ r, y }) =>
    pieces
      .map((lines) => ({ top: y - 0.3, at: cut(r - 0.8, z, lines) }))
      .filter((b) => b.at.length > 2),
  );
}

/** A thing seen as a post on the ground: its middle at the foot of its top, how wide round that and how high over it, in its own axes. */
export interface Post {
  up: THREE.Vector3;
  mid: THREE.Vector3;
  /** Round its middle, across. */ r: number;
  /** Over its middle. */ top: number;
  /** And under it. */ low: number;
}

/** That of a shape with y up that doesn't change. */
export function postOf(g: THREE.BufferGeometry): Post {
  if (!g.boundingBox) g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  return {
    up: new THREE.Vector3(0, 1, 0),
    mid: g.boundingBox!.getCenter(new THREE.Vector3()),
    r: Math.hypot(max.x - min.x, max.z - min.z) / 2,
    top: (max.y - min.y) / 2,
    low: (max.y - min.y) / 2,
  };
}

const BEARINGS = 512;
const STEP = (2 * Math.PI) / BEARINGS;
/** Distances: each so many times the one before, from 1 m. */
const RATIO = Math.log(1.32);
const RINGS = 34;
/** Further off than this, m, large things hide too little to look, and hills. */
const REACH = 1500;
const FAR = 8000;
/** Hills that reach less steeply up than this are let be. */
const LOW = 0.01;
/** What hills hide is worked out anew when the head has moved this far, m; for what is nearer than CLOSE, every time. */
const NEAR_BY = 0.25;
const CLOSE = 40;
/** What is drawn may stand out from its shape by this much, m (wind, waves). */
const SPARE = 0.4;
const COS = Float64Array.from({ length: BEARINGS }, (_, i) =>
  Math.cos(i * STEP),
);
const SIN = Float64Array.from({ length: BEARINGS }, (_, i) =>
  Math.sin(i * STEP),
);
const _v = new THREE.Vector3();
const _u = new THREE.Vector3();
const _w = new THREE.Vector4();
const _m = new THREE.Matrix4();

/** From one eye: by bearing and distance, how steeply up the large things nearer than that reach. */
class Skyline {
  private readonly up = new Float32Array(BEARINGS * RINGS);
  private readonly used = new Uint8Array(BEARINGS);
  readonly eye = new THREE.Vector3();
  any = false;
  /** like: with what that one has. */
  start(eye: THREE.Vector3, like?: Skyline) {
    this.eye.copy(eye);
    this.any = !!like?.any;
    if (!like?.any) {
      this.used.fill(0);
      return;
    }
    this.used.set(like.used);
    this.up.set(like.up);
  }
  /** The sides that count of the one being added: across, over how far off. And its far sides, of a large one. */
  private readonly sides = new Float64Array(64);
  private readonly ends = new Float64Array(64);
  /** c: its corners across (two for each, n in order), about the eye; h: how high over it. slack: it is to be right from anywhere so near the eye, m. */
  add(c: Float64Array, n: number, h: number, slack = 0) {
    const { sides, ends, up, used } = this;
    let area = 0;
    let mx = 0;
    let my = 0;
    let far = 0;
    let near = Infinity;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [x, y] = [c[i * 2], c[i * 2 + 1]];
      area += c[j * 2] * y - x * c[j * 2 + 1];
      mx += x;
      my += y;
      far = Math.max(far, x * x + y * y);
      near = Math.min(near, x * x + y * y);
    }
    // (as far off all along as its furthest corner, if it isn't large)
    let ring = Math.max(0, Math.ceil(Math.log(far) / 2 / RATIO + slack / 9));
    const large = !slack && far > 2 * near;
    if (ring >= RINGS) return;
    let over = 0;
    // Under a top higher than the eye goes all that the near sides do; over a lower one one sees as far as its far sides.
    const turn = Math.sign(area);
    let many = 0;
    let outside = false;
    let lo = 0;
    let hi = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [x, y, px, py] = [c[i * 2], c[i * 2 + 1], c[j * 2], c[j * 2 + 1]];
      const off = (px * y - x * py) * turn;
      if (off < 0) outside = true;
      if (h > 0 ? off < 0 : off > 0) {
        sides[many++] = ((y - py) * turn * h) / off;
        sides[many++] = ((px - x) * turn * h) / off;
      }
      if (large && off > 0) {
        ends[over++] = ((y - py) * turn) / off;
        ends[over++] = ((px - x) * turn) / off;
      }
      const a = Math.atan2(y * mx - x * my, x * mx + y * my);
      if (a < lo) lo = a;
      if (a > hi) hi = a;
    }
    if (!outside || !many) return; // (one is in it, or over it)
    const mid = Math.atan2(my, mx);
    const last = Math.floor((mid + hi) / STEP);
    // Between two bearings it is as steep as at the lower. (With slack it may have shifted by one: those beside them count too.)
    const back = slack ? 3 : 1;
    let had = 0;
    let had2 = 0;
    let had3 = 0;
    let hadEnd = 0;
    const first = Math.ceil((mid + lo) / STEP);
    const less = 1e-4 + slack / Math.sqrt(near);
    for (let k = first; k <= last; k++) {
      const b = k & (BEARINGS - 1);
      let steep = Infinity;
      for (let i = 0; i < many; i += 2)
        steep = Math.min(steep, sides[i] * COS[b] + sides[i + 1] * SIN[b]);
      // (one over how far off it ends)
      let end = 0;
      for (let i = 0; i < over; i += 2)
        end = Math.max(end, ends[i] * COS[b] + ends[i + 1] * SIN[b]);
      if (k >= first + back) {
        if (large)
          ring = Math.max(
            0,
            Math.ceil(-Math.log(Math.min(end, hadEnd)) / RATIO),
          );
        const at = (k - (slack ? 2 : 1)) & (BEARINGS - 1);
        let low = Math.min(steep, had);
        if (slack) low = Math.min(low, had2, had3);
        if (!used[at]) {
          used[at] = 1;
          up.fill(-Infinity, at * RINGS, (at + 1) * RINGS);
        }
        const i = at * RINGS + ring;
        up[i] = Math.max(up[i], low * (1 - less) - less);
        this.any = true;
      }
      had3 = had2;
      had2 = had;
      had = steep;
      hadEnd = end;
    }
  }
  /** All there is: what hides at a distance hides further off too. */
  finish() {
    const { up } = this;
    for (let b = 0; b < BEARINGS; b++) {
      if (!this.used[b]) continue;
      for (let i = b * RINGS + 1; i < (b + 1) * RINGS; i++)
        if (up[i - 1] > up[i]) up[i] = up[i - 1];
    }
  }
  /** Is a post hidden? x, y: across, about the eye; r: how wide; h: how high its top is over the eye. */
  hides(x: number, y: number, r: number, h: number) {
    const d = Math.sqrt(x * x + y * y);
    const near = d - r;
    if (near <= 1) return false;
    const ring = Math.min(RINGS - 1, Math.floor(Math.log(near) / RATIO));
    const steep = h / (h > 0 ? near : d + r);
    const mid = Math.atan2(y, x);
    const at = Math.floor(mid / STEP) & (BEARINGS - 1);
    if (!this.used[at] || this.up[at * RINGS + ring] <= steep) return false; // (mostly that is all)
    const wide = Math.asin(r / d);
    const last = Math.floor((mid + wide) / STEP);
    for (let k = Math.floor((mid - wide) / STEP); k <= last; k++) {
      const b = k & (BEARINGS - 1);
      if (!this.used[b] || this.up[b * RINGS + ring] <= steep) return false;
    }
    return true;
  }
}

/** Of a piece of ground: along each side so many squares, each a block as high as its lowest place. */
const SQUARES = 4;
/** Their corners about its middle, four for each (x, y, z), going round. */
function squaresOf(mesh: THREE.Mesh) {
  const had = mesh.userData.squares as Float32Array | undefined;
  if (had) return had;
  const { up } = mesh.userData.post as Post;
  const p = mesh.geometry.attributes.position.array;
  const side = CHUNK_N + 1;
  const n = CHUNK_N / SQUARES;
  const high = (i: number) =>
    p[i * 3] * up.x + p[i * 3 + 1] * up.y + p[i * 3 + 2] * up.z;
  const out = new Float32Array(SQUARES * SQUARES * 12);
  let k = 0;
  for (let i = 0; i < CHUNK_N; i += n)
    for (let j = 0; j < CHUNK_N; j += n) {
      let low = Infinity;
      for (let a = i; a <= i + n; a++)
        for (let b = j; b <= j + n; b++)
          low = Math.min(low, high(a * side + b));
      for (const [a, b] of [
        [i, j],
        [i + n, j],
        [i + n, j + n],
        [i, j + n],
      ]) {
        const at = a * side + b;
        const down = low - high(at);
        out[k++] = p[at * 3] + up.x * down;
        out[k++] = p[at * 3 + 1] + up.y * down;
        out[k++] = p[at * 3 + 2] + up.z * down;
      }
    }
  mesh.userData.squares = out;
  return out;
}

/** A closed cabin, in its own axes: the outlines of its windows, its wall, and where the eyes are of those who sit in it. */
export interface Room extends Shell {
  eyes: THREE.Vector3[];
}
/** Which balls are seen from where the player is; null: all may be. For `userData.sift`, which says whether that leaves anything to draw. */
export type Sees = ((mid: THREE.Vector3, r: number) => boolean) | null;
/** How far a head moves from where it rests, m. */
const LEANS = [-0.3, 0, 0.3];
/** Might anybody in there see some of these balls (in the cabin's axes) through a window, however they move their head? */
export function mightSee(
  { windows, wide, eyes }: Room,
  balls: { mid: THREE.Vector3; r: number }[],
) {
  const panes = windows.map(roundWindow);
  const heads = eyes
    .flatMap((e) =>
      LEANS.flatMap((x) =>
        LEANS.flatMap((y) =>
          LEANS.map((z) => new THREE.Vector3(x, y, z).add(e)),
        ),
      ),
    )
    .filter((h) => Math.hypot(h.x, h.z) < wide(h.y) - WALL);
  return [...eyes, ...heads].some((h) =>
    panes.some((w) => {
      const to = w.mid.clone().sub(h);
      const far = to.length();
      if (far <= w.r) return true;
      const half = Math.asin(w.r / far);
      return balls.some(({ mid, r }) => {
        const off = mid.clone().sub(h);
        const d = off.length();
        return d <= r || off.angleTo(to) < half + Math.asin(r / d);
      });
    }),
  );
}
/** How much wider a window is taken to be than it is, m. */
const FRAME = 0.03;
/** With the eye nearer to the wall than this one may look past the edge of the hatch, m. */
const WALL = 0.14;
/** Whatever is nearer than this may be in there too, m. */
const ROOMY = 3;
/** What is seen out of it from one eye: between four planes through that eye, for each window. */
class Outlook {
  private readonly planes: THREE.Plane[][] = [];
  private readonly view = new THREE.Frustum();
  /** inv: from the world to the cabin. False: the eye is not in it. */
  look(
    room: Room,
    place: THREE.Matrix4,
    inv: THREE.Matrix4,
    camera: THREE.Camera,
  ) {
    const at = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const eye = at.clone().applyMatrix4(inv);
    if (Math.hypot(eye.x, eye.z) > room.wide(eye.y) - WALL) return false;
    this.view.setFromProjectionMatrix(
      new THREE.Matrix4()
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(place),
      camera.coordinateSystem,
      camera.reversedDepth,
    );
    this.planes.length = 0;
    const [ahead, side, up] = [0, 1, 2].map(() => new THREE.Vector3());
    for (const window of room.windows) {
      // Of each, what is in view.
      let loop = window;
      for (let k = 0; k < 4 && loop.length; k++) {
        const p = this.view.planes[k];
        const far = loop.map((x) => p.distanceToPoint(x) + FRAME);
        if (far.every((d) => d >= 0)) continue;
        const was = loop;
        loop = [];
        was.forEach((a, i) => {
          const n = (i + 1) % was.length;
          if (far[i] >= 0) loop.push(a);
          if (far[i] * far[n] < 0)
            loop.push(a.clone().lerp(was[n], far[i] / (far[i] - far[n])));
        });
      }
      if (loop.length < 3) continue;
      ahead.set(0, 0, 0);
      for (const p of loop) ahead.add(p);
      ahead.divideScalar(loop.length).sub(eye).normalize();
      side.set(-ahead.z, 0, ahead.x).normalize();
      up.crossVectors(side, ahead);
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const p of loop) {
        _u.copy(p).sub(eye);
        const far = _u.dot(ahead);
        if (far < 0.08) return false; // (up against the pane: all is seen)
        const [x, y] = [_u.dot(side), _u.dot(up)];
        x0 = Math.min(x0, (x - FRAME) / far);
        x1 = Math.max(x1, (x + FRAME) / far);
        y0 = Math.min(y0, (y - FRAME) / far);
        y1 = Math.max(y1, (y + FRAME) / far);
      }
      // (their insides are where it is seen)
      const plane = (a: THREE.Vector3, sign: number, edge: number) =>
        new THREE.Plane().setFromNormalAndCoplanarPoint(
          a
            .clone()
            .multiplyScalar(sign)
            .addScaledVector(ahead, -sign * edge)
            .transformDirection(place),
          at,
        );
      this.planes.push([
        plane(side, 1, x0),
        plane(side, -1, x1),
        plane(up, 1, y0),
        plane(up, -1, y1),
      ]);
    }
    return true;
  }
  /** A ball, or a post round the axis up. */
  /** No window is in view. */
  get blind() {
    return !this.planes.length;
  }
  sees(mid: THREE.Vector3, r: number, post?: Post, up?: THREE.Vector3) {
    return this.planes.some((four) =>
      four.every((p) => {
        const far = p.distanceToPoint(mid);
        if (!post || !up) return far > -r;
        const k = p.normal.dot(up);
        const over = Math.max(k * post.top, -k * post.low);
        return far + over + r * Math.sqrt(Math.max(0, 1 - k * k)) > 0;
      }),
    );
  }
}

type Clip = Parameters<THREE.StandardDrawingPipeline["pushRenderItem"]>[7];
const plain = THREE.Object3D.prototype;
const HERE = new THREE.Matrix4();
/** Its place in the world, and that of all that is shown under it. from: where its parent is; null: in the middle of the world, not turned. */
function place(o: THREE.Object3D, from: THREE.Matrix4 | null) {
  // (some have a way of their own; and another scene that stands in this one is looked at whole by whoever put it here)
  if (
    o.updateMatrixWorld !== plain.updateMatrixWorld ||
    o.userData.placed ||
    (o as THREE.Scene).isScene
  )
    return o.updateMatrixWorld(true);
  const { matrix, matrixWorld, children } = o;
  if (o.matrixAutoUpdate) o.updateMatrix();
  const own = o.matrixWorldAutoUpdate;
  if (own && from) matrixWorld.multiplyMatrices(from, matrix);
  else if (own) matrixWorld.copy(matrix);
  o.matrixWorldNeedsUpdate = false;
  if (!children.length) return;
  const at = own && !from && matrix.equals(HERE) ? null : matrixWorld;
  for (const c of children) if (goes(c)) place(c, at);
}
/** Shown; or a bone, which moves a body that hangs elsewhere; or placed for others though hidden. */
const goes = (o: THREE.Object3D) =>
  o.visible || (o as THREE.Bone).isBone || !!o.userData.placed;
/**
 * All of a scene is put in its place once for a picture, not again for each of its passes and shadows. draw: that picture.
 * (Whatever shows, hides or moves something for it does so before.)
 */
export function placedOnce(scene: THREE.Scene, draw: () => void) {
  scene.updateMatrixWorld();
  const was = scene.matrixWorldAutoUpdate;
  scene.matrixWorldAutoUpdate = false;
  try {
    draw();
  } finally {
    scene.matrixWorldAutoUpdate = was;
  }
}

/** The renderer's own way through the scene, that also passes over what is hidden from the player's eyes. */
export class Hidden extends THREE.StandardDrawingPipeline {
  /** scene, camera: whose picture it is for. Any other camera sees all. */
  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
  ) {
    super();
    // What isn't shown isn't put in its place either, until it is: the world moves about the camera, so all of it is put anew
    // for each picture. What hangs in the scene itself always is, since others go by where it is. Whoever needs the place of
    // something deeper that may be hidden asks for it (updateWorldMatrix), or gives what it hangs from `userData.placed`.
    scene.updateMatrixWorld = () => {
      if (scene.matrixAutoUpdate) scene.updateMatrix();
      scene.matrixWorld.copy(scene.matrix);
      scene.matrixWorldNeedsUpdate = false;
      const at = scene.matrix.equals(HERE) ? null : scene.matrixWorld;
      for (const o of scene.children)
        if (goes(o)) place(o, at);
        else o.updateWorldMatrix(false, false, true);
    };
  }
  /** For trying it out: how it looks and what it costs without. */
  off = false;
  /** How many were passed over in the last picture. */
  count = 0;
  private blocks: Corners[] = [];
  private readonly place = new THREE.Matrix4();
  private hills: THREE.Mesh[] = [];
  private readonly centre = new THREE.Vector3();
  private readonly lines = [new Skyline(), new Skyline()];
  private eyes = 0;
  /** Where the first is. */
  private readonly at = new THREE.Vector3();
  /** One is at the site. */
  private near = false;
  private now = false;
  /** Across, up and across, where the eyes are. */
  private readonly X = new THREE.Vector3();
  private readonly Y = new THREE.Vector3();
  private readonly Z = new THREE.Vector3();

  /** What stands on the ground and hides, in axes with y up, and where those are in the world. */
  behind(blocks: Corners[], place: THREE.Matrix4) {
    this.blocks = blocks;
    this.place.copy(place);
  }
  /** The pieces of ground that are drawn (a list that is another one when they are: QuadTerrain.meshes), and the middle of their world. */
  land(hills: THREE.Mesh[], centre: THREE.Vector3) {
    this.hills = hills;
    this.centre.copy(centre);
  }

  private room: Room | null = null;
  private readonly cabin = new THREE.Matrix4();
  private readonly out = [new Outlook(), new Outlook()];
  private walled = false;
  private readonly here = new THREE.Vector3();
  /** The cabin's walls, also while its hatch is open and there is more to see it through. */
  private shell: Room | null = null;
  /** One is in there, and it stands there. ajar: its hatch is open. null, once the picture is drawn too: other cameras see all the gas. */
  inside(room: Room | null, place?: THREE.Matrix4, ajar = false) {
    this.shell = room;
    this.room = ajar ? null : room;
    if (place) this.cabin.copy(place);
    if (room) return;
    keepOut(null);
    onlyThrough(null);
  }
  /** It is the player's own picture that is being drawn. */
  private mine = false;
  /** No window is in view of either eye. */
  private blind = false;
  private readonly seesBall = (mid: THREE.Vector3, r: number) => {
    for (let i = 0; i < this.eyes; i++)
      if (this.out[i].sees(mid, r)) return true;
    return false;
  };

  override begin(
    camera: THREE.Camera,
    renderContext: Parameters<THREE.StandardDrawingPipeline["begin"]>[1],
  ) {
    super.begin(camera, renderContext);
    this.flip = camera.reversedDepth;
    this.lens = camera.projectionMatrix.elements[15] === 0;
    const both = (camera as THREE.ArrayCamera).isArrayCamera
      ? (camera as THREE.ArrayCamera).cameras
      : null;
    this.now = this.walled = this.mine = this.blind = false;
    this.crowds.clear();
    this.joining = !this.apart && (camera === this.camera || !!both);
    this.clip = (renderContext as { clippingContext: Clip }).clippingContext;
    if (this.off || (camera !== this.camera && !both)) return;
    this.count = 0;
    const eyes = both ?? [camera];
    if (eyes.length > this.lines.length) return;
    this.mine = true;
    const { X, Y, Z } = this;
    // The axes are those of the site one is at; elsewhere, up is away from the middle of the world.
    const eye = this.at.setFromMatrixPosition(eyes[0].matrixWorld);
    this.near =
      this.blocks.length > 0 &&
      Z.setFromMatrixPosition(this.place).distanceTo(eye) < REACH;
    if (this.near) this.place.extractBasis(X, Y, Z);
    else {
      Y.copy(eye).sub(this.centre).normalize();
      // (an axis that turns with the ground)
      if (this.hills.length)
        X.setFromMatrixColumn(this.hills[0].matrixWorld, 0);
      else X.set(1, 0, 0);
      if (Math.abs(Y.dot(X)) > 0.7) X.set(X.y, X.z, X.x);
      X.addScaledVector(Y, -X.dot(Y)).normalize();
      Z.crossVectors(X, Y);
    }
    this.eyes = eyes.length;
    this.lie();
    eyes.forEach((c, i) => {
      const line = this.lines[i];
      line.start(_v.setFromMatrixPosition(c.matrixWorld), this.far);
      this.slopes(line, this.close, 0);
      this.stand(line);
      line.finish();
      this.now ||= line.any;
    });
    if (!this.room) return;
    const { room, cabin } = this;
    const inv = _m.copy(cabin).invert();
    this.walled = eyes.every((c, i) => this.out[i].look(room, cabin, inv, c));
    this.blind = this.walled && eyes.every((_, i) => this.out[i].blind);
    this.here.copy(this.at);
    this.now ||= this.walled;
  }
  private readonly corners = new Float64Array(64);
  private stand(line: Skyline) {
    if (!this.near) return;
    const { corners } = this;
    const eye = _v.copy(line.eye).applyMatrix4(_m.copy(this.place).invert());
    for (const at of this.blocks) {
      let h = Infinity;
      for (let i = 0; i < at.length; i++) {
        corners[i * 2] = at[i].x - eye.x;
        corners[i * 2 + 1] = at[i].z - eye.z;
        h = Math.min(h, at[i].y - eye.y);
      }
      line.add(corners, at.length, h);
    }
  }
  /** Ground higher than the eyes. (What lies lower hides next to nothing.) */
  private readonly high: THREE.Mesh[] = [];
  private readonly close: THREE.Mesh[] = [];
  private over() {
    const { X, Y, Z, high, close } = this;
    const { x, y, z } = this.at;
    high.length = close.length = 0;
    for (const mesh of this.hills) {
      const post = mesh.userData.post as Post;
      if (post.r > 1500) continue;
      // (a piece's middle is that of its post)
      const e = mesh.matrixWorld.elements;
      const [dx, dy, dz] = [e[12] - x, e[13] - y, e[14] - z];
      const up = dx * Y.x + dy * Y.y + dz * Y.z + post.top;
      if (up < 0) continue;
      const far = Math.hypot(
        dx * X.x + dy * X.y + dz * X.z,
        dx * Z.x + dy * Z.y + dz * Z.z,
      );
      if (far >= FAR || up <= LOW * (far - post.r)) continue;
      high.push(mesh);
      if (far - post.r < CLOSE) close.push(mesh);
    }
  }
  /** What they hide, from anywhere near where it was last worked out; and where that was, going by the first of them. */
  private readonly far = new Skyline();
  private readonly from = new THREE.Vector3();
  private seen: THREE.Mesh[] = [];
  private wasNear = false;
  private lie() {
    const { hills, seen, far: line } = this;
    if (hills.length)
      _v.copy(this.at).applyMatrix4(_m.copy(hills[0].matrixWorld).invert());
    if (
      this.wasNear === this.near &&
      hills === seen &&
      _v.distanceTo(this.from) < NEAR_BY
    )
      return;
    this.seen = hills;
    this.wasNear = this.near;
    this.from.copy(_v);
    line.start(this.at);
    this.over();
    this.slopes(line, this.high, NEAR_BY + 0.1);
  }
  /** slack: only what isn't close; without, only what is. */
  private slopes(line: Skyline, hills: THREE.Mesh[], slack: number) {
    const { X, Y, Z, corners } = this;
    for (const mesh of hills) {
      const m = mesh.matrixWorld;
      _v.setFromMatrixPosition(m).sub(line.eye);
      const over = _v.dot(Y);
      const [mx, mz] = [_v.dot(X), _v.dot(Z)];
      const far = Math.hypot(mx, mz);
      const e = m.elements;
      const along = (A: THREE.Vector3, c: number) =>
        e[c] * A.x + e[c + 1] * A.y + e[c + 2] * A.z;
      const [xx, xy, xz] = [along(X, 0), along(X, 4), along(X, 8)];
      const [yx, yy, yz] = [along(Y, 0), along(Y, 4), along(Y, 8)];
      const [zx, zy, zz] = [along(Z, 0), along(Z, 4), along(Z, 8)];
      const p = squaresOf(mesh);
      for (let i = 0; i < p.length; i += 12) {
        let h = Infinity;
        for (let c = 0; c < 4; c++) {
          const [x, y, z] = [p[i + c * 3], p[i + c * 3 + 1], p[i + c * 3 + 2]];
          corners[c * 2] = mx + xx * x + xy * y + xz * z;
          corners[c * 2 + 1] = mz + zx * x + zy * y + zz * z;
          h = Math.min(h, over + yx * x + yy * y + yz * z);
        }
        if (h <= LOW * far) continue;
        let near = Infinity;
        for (let c = 0; c < 8; c += 2)
          near = Math.min(near, Math.hypot(corners[c], corners[c + 1]));
        if (near > CLOSE === slack > 0) line.add(corners, 4, h, slack);
      }
    }
  }

  override project(
    object: THREE.Object3D,
    ...rest: Parameters<THREE.StandardDrawingPipeline["project"]> extends [
      unknown,
      ...infer R,
    ]
      ? R
      : never
  ) {
    if (!(object as THREE.Scene).isScene) return super.project(object, ...rest);
    // (the room one waits in, with the same eyes, is no part of the world; nor is the cabin, a scene that stands in it: what
    // comes after that one is again)
    const { now } = this;
    this.now &&= object === this.scene;
    if (this.mine && object === this.scene) {
      keepOut(this.shell, this.cabin);
      onlyThrough(this.walled ? this.room : null, this.cabin);
    }
    super.project(object, ...rest);
    this.now = now;
  }
  /** For trying it out: each tile's plants by themselves. */
  apart = false;
  /** It is the player's picture: the plants of a kind go into one draw. */
  private joining = false;
  private readonly crowds = new Set<Crowd>();
  private clip!: Clip;
  override isCulled(object: THREE.Object3D, camera: THREE.Camera): boolean {
    const culled = this.outOfSight(object, camera);
    if (culled || !this.joining || !(object instanceof Plants)) return culled;
    if (!object.crowd) return false;
    _w.copy(object.boundingSphere!.center as unknown as THREE.Vector4).setW(1);
    _w.applyMatrix4(object.matrixWorld).applyMatrix4(this._projScreenMatrix);
    object.crowd.want(object, this.ahead(_w));
    this.crowds.add(object.crowd);
    return true;
  }
  override finishRenderList(
    list: Parameters<THREE.StandardDrawingPipeline["finishRenderList"]>[0],
  ) {
    for (const c of this.crowds) {
      const { mesh, z } = c.gather();
      const { geometry, material } = mesh;
      if (!Array.isArray(material) && material.visible)
        super.pushRenderItem(
          list,
          mesh,
          geometry,
          material,
          0,
          this.flip ? -z : z,
          null,
          this.clip,
        );
    }
    this.crowds.clear();
    super.finishRenderList(list);
  }
  /** The camera's depth is reversed: the list turns round what it is given. */
  private flip = false;
  /** It sees in perspective, not straight on. */
  private lens = false;
  /**
   * How far off a point is, from where it falls in the picture (v), in the order things are drawn in. In perspective that
   * is w, the distance ahead: the list was given z, which reversed depth makes the same for everything in the headset
   * (its far plane is at infinity), so it fell back to the order things were made in. Straight on, z is as good.
   */
  private ahead(v: THREE.Vector4) {
    return this.lens ? v.w : this.flip ? -v.z : v.z;
  }
  /** Solids are drawn nearest first, what one sees through farthest first, by how far off they are (ahead). */
  override pushRenderItem(
    ...[list, object, geometry, material, order, z, group, clip]: Parameters<
      THREE.StandardDrawingPipeline["pushRenderItem"]
    >
  ) {
    if (this.lens && this.renderer!.sortObjects) {
      if ((object as THREE.Sprite).isSprite)
        _w.setFromMatrixPosition(object.matrixWorld);
      else
        _w.copy(geometry.boundingSphere!.center as unknown as THREE.Vector4)
          .setW(1)
          .applyMatrix4(object.matrixWorld);
      _w.applyMatrix4(this._projScreenMatrix);
      z = this.flip ? -_w.w : _w.w;
    }
    super.pushRenderItem(
      list,
      object,
      geometry,
      material,
      order,
      z,
      group,
      clip,
    );
  }
  private outOfSight(object: THREE.Object3D, camera: THREE.Camera) {
    if (super.isCulled(object, camera)) return true;
    const walled = this.now && this.walled;
    const sift = object.userData.sift as ((sees: Sees) => boolean) | undefined;
    if (
      (walled && this.blind && object.layers.isEnabled(FX_LAYER)) ||
      (sift && !sift(walled ? this.seesBall : null))
    ) {
      this.count++;
      return true;
    }
    if (!this.now || !object.frustumCulled || !this.behindIt(object))
      return false;
    this.count++;
    return true;
  }
  /** Is it outside the cabin, and not to be seen through any of its windows? */
  private walledOff(o: THREE.Mesh, g: THREE.BufferGeometry) {
    const ball = (o as THREE.SkinnedMesh).boundingSphere ?? g.boundingSphere;
    if (!ball || ball.radius < 0) return false;
    _v.copy(ball.center).applyMatrix4(o.matrixWorld);
    const r = ball.radius * o.matrixWorld.getMaxScaleOnAxis() + 0.1;
    const post = o.userData.post as Post | undefined;
    if (!post) return this.shutOut(_v, r);
    // (the ball is round far more than there is)
    _u.copy(post.up).transformDirection(o.matrixWorld);
    _v.copy(post.mid).applyMatrix4(o.matrixWorld);
    for (let i = 0; i < this.eyes; i++)
      if (this.out[i].sees(_v, post.r + SPARE, post, _u)) return false;
    return true;
  }
  /** A ball in the world: not near enough to be in the cabin too, and seen through none of its windows. */
  private shutOut(mid: THREE.Vector3, r: number) {
    if (mid.distanceTo(this.here) - r < ROOMY) return false;
    for (let i = 0; i < this.eyes; i++)
      if (this.out[i].sees(mid, r)) return false;
    return true;
  }
  /**
   * The same for a sprite that is one card where it stands, as large as it is set: a lamp's glare, a halo. Not those
   * whose shader places or sizes them, the puffs and sparks of an effect, many to a sprite: nothing here says where
   * they are, and a jet's gas would go from a window with its ship (in a headset fx.ts sifts them one by one).
   */
  private spriteOff(o: THREE.Sprite) {
    const m = o.material as THREE.SpriteNodeMaterial;
    if (
      o.count > 1 ||
      !m.depthTest ||
      m.sizeAttenuation === false ||
      m.positionNode ||
      m.scaleNode ||
      m.vertexNode
    )
      return false;
    // (as three.js has it for what is in view: half its diagonal, and more by how far off its middle it is held)
    const r =
      (Math.SQRT1_2 + Math.hypot(o.center.x - 0.5, o.center.y - 0.5)) *
        o.matrixWorld.getMaxScaleOnAxis() +
      0.1;
    return this.shutOut(_v.setFromMatrixPosition(o.matrixWorld), r);
  }
  private behindIt(o: THREE.Object3D) {
    const { geometry: g, material } = o as THREE.Mesh;
    if ((o as THREE.Sprite).isSprite)
      return this.walled && this.spriteOff(o as THREE.Sprite);
    if (!g) return false;
    // (drawn over everything, the cabin too: a board held up, a shade over the eyes)
    if (Array.isArray(material) ? false : !material.depthTest) return false;
    if (this.walled && this.walledOff(o as THREE.Mesh, g)) return true;
    const { X, Y, Z } = this;
    const m = o.matrixWorld;
    let r: number;
    let top: number;
    const post = o.userData.post as Post | undefined;
    if (post) {
      _v.copy(post.up).transformDirection(m);
      const lean = Math.sqrt(Math.max(0, 1 - _v.dot(Y) ** 2));
      top = post.top + post.r * lean;
      r = post.r + thick(post) * lean;
      _v.copy(post.mid).applyMatrix4(m);
    } else {
      // (the ball that says whether it is in view: who changes a shape keeps that right)
      const own = o as THREE.InstancedMesh;
      const ball = own.boundingSphere ?? g.boundingSphere;
      if (!ball || ball.radius < 0) return false;
      _v.copy(ball.center).applyMatrix4(m);
      top = r = ball.radius * m.getMaxScaleOnAxis();
    }
    const { x, y, z } = _v;
    for (let i = 0; i < this.eyes; i++) {
      const line = this.lines[i];
      _v.set(x, y, z).sub(line.eye);
      if (!line.hides(_v.dot(X), _v.dot(Z), r + SPARE, _v.dot(Y) + top + SPARE))
        return false;
    }
    return true;
  }
}

const thick = (p: Post) => Math.max(Math.abs(p.top), Math.abs(p.low));
/** The post round several, each at its own place in the same axes. */
export function postRound(
  all: { post: Post; at: readonly number[] }[],
): Post | undefined {
  if (!all.length) return undefined;
  const mids = all.map(({ post, at }) =>
    new THREE.Vector3(at[0], at[1], at[2]).add(post.mid),
  );
  const mid = mids
    .reduce((s, p) => s.add(p), new THREE.Vector3())
    .divideScalar(all.length);
  const up = all
    .reduce((s, { post }) => s.add(post.up), new THREE.Vector3())
    .normalize();
  let r = 0;
  let top = -Infinity;
  let low = -Infinity;
  all.forEach(({ post }, i) => {
    const d = mids[i].sub(mid);
    const high = d.dot(up);
    const lean = Math.sqrt(Math.max(0, 1 - up.dot(post.up) ** 2));
    r = Math.max(r, d.length() + post.r + thick(post) * lean);
    top = Math.max(top, high + post.top + post.r * lean);
    low = Math.max(low, -high + post.low + post.r * lean);
  });
  return { up, mid, r, top, low };
}
/** That of a piece of ground, its points about its middle, which lies that way from the middle of its world. */
export function postOfGround(
  points: ArrayLike<number>,
  middle: readonly number[],
): Post {
  const up = new THREE.Vector3(middle[0], middle[1], middle[2]).normalize();
  let top = -Infinity;
  let low = -Infinity;
  let r = 0;
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i], points[i + 1], points[i + 2]];
    const h = x * up.x + y * up.y + z * up.z;
    if (h > top) top = h;
    if (-h > low) low = -h;
    r = Math.max(r, x * x + y * y + z * z - h * h);
  }
  return { up, mid: new THREE.Vector3(), r: Math.sqrt(r), top, low };
}
