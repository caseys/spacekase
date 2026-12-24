/**
 * The seats of crew parts that bring none of their own, each with its eye point, and what comes from those: the windows
 * where the eyes look out (cut in the outside model as in the room), and the room they sit in, sized to the part's
 * shell. Part axes: +Y up the part, polar angles as bag.ts has them.
 */
import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { Bag, C, rod, type Geo, type V } from "./bag";

/** A seat as crew.sit has one: the middle of its cushion, and which way is up and ahead for whoever sits there. */
export interface Seat {
  at: V;
  up: V;
  face: V;
}
/** From the cushion to the eye, up and ahead, m: as an open cabin's eye stands to its hips (openCabin.ts). */
const EYE_UP = 0.6;
const EYE_AHEAD = 0.15;
export const eyeOf = (s: Seat): V =>
  [0, 1, 2].map((i) => s.at[i] + s.up[i] * EYE_UP + s.face[i] * EYE_AHEAD) as V;
/** How far below level a seat looks out, and how wide a window it wants at least, half of it, rad. */
const DOWN = (8 * Math.PI) / 180;
const HALF = (20 * Math.PI) / 180;
/** The hull's thickness, as a module's. */
const WALL = 0.07;

/** n seats side by side, their eyes along `across` round the middle one's, `apart` m from each to the next. */
function row(n: number, apart: number, eye: V, face: V, up: V, across: V) {
  return Array.from({ length: n }, (_, i): Seat => {
    const k = (i - (n - 1) / 2) * apart;
    const e = [0, 1, 2].map((j) => eye[j] + across[j] * k);
    return {
      at: e.map((x, j) => x - up[j] * EYE_UP - face[j] * EYE_AHEAD) as V,
      up,
      face,
    };
  });
}
const X: V = [1, 0, 0];
const Y: V = [0, 1, 0];
const Z: V = [0, 0, 1];
const UP = new THREE.Vector3(0, 1, 0);

/** The shell a room is made to: its radius at a height (to the corners, with few sides), how many sides, and from where to where. */
interface Hull {
  r: (y: number) => number;
  sides: number;
  y0: number;
  y1: number;
  /** Its windows are at most this wide, half of it. */
  most: number;
  /** Its windows face the eyes, not square to the hull: where the hull leans away from them. */
  facing?: true;
}
const ROUND = 48;
/** The eight-sided lander (duoShapes.ts): straight to 1.35 m, then in to its roof. */
const LANDER = { R: 1.82, top: 1.2, y: 1.35, roof: 1.78 };

function hullOf(d: PartDef): Hull {
  if (d.shape === "duolander") {
    const { R, top, y, roof } = LANDER;
    return {
      r: (h) => (h < y ? R : R + ((top - R) * (h - y)) / (roof - y)),
      sides: 8,
      y0: 0.14,
      y1: roof,
      most: 0.2, // over the joint's hatch
      facing: true, // where the wall meets the roof
    };
  }
  if (d.shape === "lifebag") {
    const r = d.rBot * 0.96;
    const up = d.h / 2;
    return {
      r: (h) => r * Math.sqrt(Math.max(0.02, 1 - ((h - up) / up) ** 2)),
      sides: ROUND,
      y0: 0,
      y1: d.h,
      most: 0.3,
    };
  }
  const R = Math.min(d.rTop, d.rBot) || 0.6;
  return { r: () => R, sides: ROUND, y0: 0, y1: d.h, most: 0.3 };
}
/** How far out a point is, as the hull's corners are measured: 1 on its flats is cos(π/sides). */
function out({ sides }: Hull, p: THREE.Vector3) {
  if (sides >= ROUND) return Math.hypot(p.x, p.z);
  let most = -Infinity;
  for (let k = 0; k < sides; k++) {
    const a = (k * Math.PI * 2) / sides;
    most = Math.max(most, p.x * Math.sin(a) + p.z * Math.cos(a));
  }
  return most / Math.cos(Math.PI / sides);
}
/** How far inside the hull a point is, m (less than 0: outside). */
const depth = (H: Hull, p: THREE.Vector3) =>
  Math.min(H.r(p.y) - out(H, p), p.y - H.y0, H.y1 - p.y);

/**
 * Where each crew part's people sit, the pilot's first: none for a part that has seats of its own (crew.sit, a room
 * that came with it), is packed away, or whose seats are in its model (duoShapes.ts has the rovers').
 */
export function rowOf(d: PartDef): Seat[] | undefined {
  const c = d.crew;
  if (!c || c.sit || d.inside?.seats?.length) return;
  if (["lifepod", "raftpack", "duolong", "duorover"].includes(d.shape ?? ""))
    return;
  const n = c.seats;
  const H = hullOf(d);
  if (d.shape === "duolander") return row(n, 0.84, [0, 1.55, 0.45], Z, Y, X);
  if (d.shape === "lifebag")
    return row(n, 0.5, [0, d.h / 2 + 0.15, -0.05], Z, Y, X);
  if (d.shape === "habitat") {
    // Folding seats across the middle of the way through, close together, at the height of the lower windows. Their
    // backs are to the sleeping place behind them; they face the hatch, with the room's lamps and rails round them.
    const W = d.rTop - WALL;
    return row(
      n,
      0.36,
      [0, d.h * 0.38, 0.3 * W * 0.56],
      [0, 0, -1],
      Y,
      [-1, 0, 0],
    );
  }
  if (d.shape === "cabin" && H.r(0) <= 0.7)
    // A fuselage's: along it, each looking out of the side over the wing, the sky (−Z) overhead.
    return row(
      n,
      Math.min(0.55, (d.h - 0.3) / n),
      [0, d.h / 2, -0.22],
      X,
      [0, 0, -1],
      [0, -1, 0],
    );
  // Upright in a row across, looking away from the hatch: a passenger cabin, or a part from a mod with none of its own.
  const eye = Math.min(d.h - 0.35, 1.05);
  return row(n, Math.min(0.48, (1.6 * H.r(eye)) / n), [0, eye, 0], Z, Y, X);
}

export interface Window {
  /** Its middle on the outside of the hull, which way is out there, and its radius. */
  at: THREE.Vector3;
  n: THREE.Vector3;
  r: number;
}
const windowsMade = new Map<string, Window[]>();
/** One window for each seat, where its eye looks out, ahead and a little down: none for a room of its own. */
export function windowsOf(d: PartDef): Window[] {
  let w = windowsMade.get(d.id);
  if (w) return w;
  const seats = d.shape === "habitat" ? [] : (rowOf(d) ?? []);
  const H = hullOf(d);
  w = seats.flatMap((s) => {
    const eye = new THREE.Vector3(...eyeOf(s));
    const way = new THREE.Vector3(...s.face)
      .multiplyScalar(Math.cos(DOWN))
      .addScaledVector(new THREE.Vector3(...s.up), -Math.sin(DOWN));
    const p = (t: number) => eye.clone().addScaledVector(way, t);
    let a = 0;
    let b = 0.02;
    while (depth(H, p(b)) > 0 && b < 6) b += 0.02;
    if (b >= 6) return [];
    for (let i = 0; i < 20; i++) {
      const m = (a + b) / 2;
      if (depth(H, p(m)) > 0) a = m;
      else b = m;
    }
    const at = p(b);
    const e = 0.01;
    const n = H.facing
      ? way.clone()
      : new THREE.Vector3(
          depth(H, at.clone().setX(at.x - e)) -
            depth(H, at.clone().setX(at.x + e)),
          depth(H, at.clone().setY(at.y - e)) -
            depth(H, at.clone().setY(at.y + e)),
          depth(H, at.clone().setZ(at.z - e)) -
            depth(H, at.clone().setZ(at.z + e)),
        ).normalize();
    const r = Math.min(H.most, b * Math.tan(HALF));
    return [{ at, n, r }];
  });
  // No wider than leaves a frame's breadth between one and the next.
  for (const a of w)
    for (const b of w)
      if (a !== b) a.r = Math.min(a.r, a.at.distanceTo(b.at) / 2 - 0.04);
  windowsMade.set(d.id, w);
  return w;
}

/** A window's frame and pane in the outside model, as partshapes.ts puts a port: a short tube through the skin, and the glass at its end. */
export function panesOf(d: PartDef): { frame: Geo[]; glass: Geo[] } {
  const frame: Geo[] = [];
  const glass: Geo[] = [];
  for (const w of windowsOf(d)) {
    const turn = new THREE.Quaternion().setFromUnitVectors(UP, w.n);
    const deep = 0.12;
    const put = (g: Geo, along: number) =>
      g
        .applyQuaternion(turn)
        .translate(...w.at.clone().addScaledVector(w.n, along).toArray());
    frame.push(
      put(
        new THREE.CylinderGeometry(w.r, w.r, deep, 32, 1, true),
        0.012 - deep / 2,
      ),
      put(
        new THREE.TorusGeometry(w.r, 0.02, 6, 32).rotateX(Math.PI / 2),
        0.012,
      ),
    );
    glass.push(
      put(new THREE.CylinderGeometry(w.r * 0.9, w.r * 0.9, 0.02, 32), 0.004),
    );
  }
  return { frame, glass };
}

// ---- The room --------------------------------------------------------------------------------------------------

/** The hull's inside wall, facing in, with a hole wherever a window is. */
function wall(H: Hull, windows: Window[]): Geo {
  const pos: number[] = [];
  // (cells of about 2.5 cm, so that a window's edge is round enough)
  const across = Math.ceil(
    (2 * Math.PI * H.r((H.y0 + H.y1) / 2)) / H.sides / 0.025,
  );
  const at = (k: number, u: number, y: number) => {
    // Along face k from one of its corners to the other: straight between them.
    const a0 = ((k - 0.5) * Math.PI * 2) / H.sides;
    const a1 = ((k + 0.5) * Math.PI * 2) / H.sides;
    const r = H.r(y) - WALL / Math.cos(Math.PI / H.sides);
    const p0 = [Math.sin(a0) * r, Math.cos(a0) * r];
    const p1 = [Math.sin(a1) * r, Math.cos(a1) * r];
    return new THREE.Vector3(
      p0[0] + (p1[0] - p0[0]) * u,
      y,
      p0[1] + (p1[1] - p0[1]) * u,
    );
  };
  const y0 = H.y0 + WALL;
  const y1 = H.y1 - WALL;
  const rows = Math.ceil((y1 - y0) / 0.025);
  const shut = (c: THREE.Vector3) =>
    windows.some((w) => {
      const d = c.clone().sub(w.at);
      return d.clone().addScaledVector(w.n, -d.dot(w.n)).length() < w.r;
    });
  for (let k = 0; k < H.sides; k++)
    for (let u = 0; u < across; u++)
      for (let v = 0; v < rows; v++) {
        const ya = y0 + ((y1 - y0) * v) / rows;
        const yb = y0 + ((y1 - y0) * (v + 1)) / rows;
        const q = [
          at(k, u / across, ya),
          at(k, (u + 1) / across, ya),
          at(k, (u + 1) / across, yb),
          at(k, u / across, yb),
        ];
        const mid = q[0].clone().add(q[2]).multiplyScalar(0.5);
        if (shut(mid)) continue;
        // (wound so that it faces the axis)
        for (const i of [0, 2, 1, 0, 3, 2]) pos.push(...q[i].toArray());
      }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
/** A flat end across the hull at y, facing up or down. */
function end(H: Hull, y: number, up: 1 | -1): Geo {
  const r = H.r(y) - WALL;
  const pos: number[] = [];
  const n = H.sides;
  for (let k = 0; k < n; k++) {
    const a0 = ((k - 0.5) * Math.PI * 2) / n;
    const a1 = ((k + 0.5) * Math.PI * 2) / n;
    const p0 = [Math.sin(a0) * r, y, Math.cos(a0) * r];
    const p1 = [Math.sin(a1) * r, y, Math.cos(a1) * r];
    pos.push(0, y, 0, ...(up > 0 ? [...p0, ...p1] : [...p1, ...p0]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
/** Something made in a seat's own axes (x across, y up, z ahead, from its cushion) put where the seat is. */
function onSeat(s: Seat) {
  const up = new THREE.Vector3(...s.up);
  const face = new THREE.Vector3(...s.face);
  const m = new THREE.Matrix4()
    .makeBasis(new THREE.Vector3().crossVectors(up, face), up, face)
    .setPosition(...s.at);
  return (g: Geo) => g.applyMatrix4(m);
}
const box = (
  w: number,
  h: number,
  l: number,
  x: number,
  y: number,
  z: number,
) => new THREE.BoxGeometry(w, h, l).translate(x, y, z);

/** A seat: cushion, back and headrest, its belts, and a post down to whatever is under it. */
function seat(lit: Bag, H: Hull, s: Seat) {
  const put = onSeat(s);
  const back = (g: Geo) => put(g.rotateX(-0.12).translate(0, 0.02, -0.2));
  lit.add(C.dark, put(box(0.46, 0.09, 0.46, 0, -0.05, 0.04)));
  lit.add(C.dark, back(box(0.46, 0.5, 0.08, 0, 0.27, 0)));
  lit.add(C.dark, back(box(0.28, 0.18, 0.09, 0, 0.6, -0.01)));
  lit.add(C.rail, back(box(0.05, 0.46, 0.02, -0.12, 0.28, 0.05)));
  lit.add(C.rail, back(box(0.05, 0.46, 0.02, 0.12, 0.28, 0.05)));
  // Down to the floor, or the wall that is under it.
  const at = new THREE.Vector3(...s.at);
  const down = new THREE.Vector3(...s.up).negate();
  let t = 0.1;
  while (depth(H, at.clone().addScaledVector(down, t)) > WALL && t < 1.6)
    t += 0.02;
  if (t > 0.14)
    lit.add(C.trim, put(box(0.08, t - 0.1, 0.08, 0, -0.1 - (t - 0.1) / 2, 0)));
  // A bar for the feet where they would hang.
  if (t > 0.7)
    lit.add(C.trim, put(rod([-0.2, -0.42, 0.42], [0.2, -0.42, 0.42], 0.02)));
}
/** A rail to hold on to, over a window, along the wall. */
function rail(lit: Bag, H: Hull, w: Window, up: THREE.Vector3) {
  const side = new THREE.Vector3().crossVectors(w.n, up).normalize();
  const mid = w.at
    .clone()
    .addScaledVector(w.n, -WALL - 0.05)
    .addScaledVector(up, w.r + 0.1);
  const a = mid.clone().addScaledVector(side, 0.2);
  const b = mid.clone().addScaledVector(side, -0.2);
  lit.add(C.rail, rod(a.toArray(), b.toArray(), 0.014));
  for (const p of [a, b])
    lit.add(
      C.trim,
      rod(p.toArray(), p.clone().addScaledVector(w.n, 0.05).toArray(), 0.01),
    );
  // The window's frame, inside: a flat flange over the cut edge of the curved wall, and the hull's thickness round the glass.
  const turn = new THREE.Quaternion().setFromUnitVectors(UP, w.n);
  const put = (g: Geo, along: number) =>
    g
      .applyQuaternion(turn)
      .translate(...w.at.clone().addScaledVector(w.n, along).toArray());
  // Where the wall is cut round it, along n from its middle: the frame goes in front of the nearest, its sides back to the farthest.
  const u = new THREE.Vector3(1, 0, 0).applyQuaternion(turn);
  let near = -Infinity;
  let far = Infinity;
  for (let i = 0; i < 24; i++) {
    const p = w.at
      .clone()
      .addScaledVector(
        u.clone().applyAxisAngle(w.n, (i / 24) * Math.PI * 2),
        w.r,
      );
    let t = 0.6; // from outside, in to the wall
    while (depth(H, p.clone().addScaledVector(w.n, t)) < WALL && t > -0.6)
      t -= 0.005;
    near = Math.max(near, -t);
    far = Math.min(far, -t);
  }
  const face = -near - 0.01;
  const deep = near - far + 0.08;
  lit.add(
    C.trim,
    put(new THREE.RingGeometry(w.r, w.r + 0.05, 40).rotateX(Math.PI / 2), face),
    put(new THREE.TorusGeometry(w.r, 0.018, 6, 40).rotateX(Math.PI / 2), face),
    put(
      new THREE.CylinderGeometry(w.r, w.r, deep, 40, 1, true),
      face + deep / 2,
    ),
  );
}
/** The crew hatch from inside: a round door in the wall at `at`, its wheel to turn and a handle each side. */
function door(lit: Bag, glow: Bag, H: Hull, at: V) {
  const p = new THREE.Vector3(...at);
  const flat = new THREE.Vector3(p.x, 0, p.z);
  const n = flat.lengthSq() > 1e-4 ? flat.normalize() : UP.clone();
  // In from the hull, to where the wall is.
  const q = p.clone().setY(Math.min(Math.max(p.y, H.y0 + 0.45), H.y1 - 0.45));
  let t = 0;
  while (depth(H, q.clone().addScaledVector(n, -t)) < WALL + 0.01 && t < 2)
    t += 0.01;
  q.addScaledVector(n, -t + 0.01);
  const turn = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    n,
  );
  const put = (g: Geo, along = 0) =>
    g
      .applyQuaternion(turn)
      .translate(...q.clone().addScaledVector(n, -along).toArray());
  const r = 0.34;
  lit.add(
    C.pad,
    put(new THREE.CylinderGeometry(r, r, 0.03, 36).rotateX(Math.PI / 2)),
  );
  lit.add(C.trim, put(new THREE.TorusGeometry(r, 0.035, 6, 36), 0.01));
  lit.add(C.trim, put(new THREE.TorusGeometry(r * 0.45, 0.014, 6, 28), 0.06));
  lit.add(C.dark, put(box(r * 0.9, 0.035, 0.03, 0, 0, 0), 0.06));
  for (const x of [-r - 0.1, r + 0.1])
    lit.add(C.rail, put(rod([x, -0.2, 0], [x, 0.2, 0], 0.014), 0.05));
  glow.add(
    C.led,
    put(
      new THREE.SphereGeometry(0.015, 8, 6).translate(r * 0.7, r + 0.06, 0),
      0.02,
    ),
  );
}

const rooms = new Map<string, THREE.Group>();
/**
 * The room round a part's seats, in the part's axes, or null where the part itself is the room (a rover's cab, whose
 * model has its seats and glass). Made once a part: the seat view only borrows its meshes.
 */
export function seatRoom(d: PartDef): THREE.Group | null {
  const seats = rowOf(d);
  if (!seats || d.shape === "habitat") return null;
  let g = rooms.get(d.id);
  if (g) return g;
  const H = hullOf(d);
  const windows = windowsOf(d);
  const lit = new Bag();
  const glow = new Bag();
  lit.add(C.wall, wall(H, windows));
  const floor = H.y0 + WALL;
  const roof = H.y1 - WALL;
  // A lifepod closes in at its ends: a deck under the feet instead.
  const deck = d.shape === "lifebag" ? d.h * 0.18 : floor;
  lit.add(C.trim, end(H, deck, 1));
  if (d.shape !== "lifebag") lit.add(C.wall, end(H, roof, -1));
  else lit.add(C.wall, end(H, d.h * 0.85, -1));
  const up = new THREE.Vector3(...seats[0].up);
  for (const s of seats) seat(lit, H, s);
  for (const w of windows) rail(lit, H, w, up);
  if (d.crew) door(lit, glow, H, d.crew.hatch);
  // A strip of light overhead, along the row.
  const a = new THREE.Vector3(...eyeOf(seats[0]));
  const b = new THREE.Vector3(...eyeOf(seats[seats.length - 1]));
  const over = (p: THREE.Vector3) => {
    let t = 0.1;
    while (depth(H, p.clone().addScaledVector(up, t)) > WALL + 0.03 && t < 2)
      t += 0.02;
    return p
      .clone()
      .addScaledVector(up, t)
      .addScaledVector(new THREE.Vector3(...seats[0].face), -0.1);
  };
  const [la, lb] = [over(a), over(b)];
  const along = lb.clone().sub(la);
  const len = Math.max(0.3, along.length() + 0.3);
  glow.add(
    C.lamp,
    new THREE.BoxGeometry(0.08, 0.015, len)
      .applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          along.lengthSq() > 1e-4
            ? along.normalize()
            : new THREE.Vector3(1, 0, 0),
        ),
      )
      .translate(...la.clone().add(lb).multiplyScalar(0.5).toArray()),
  );
  g = new THREE.Group();
  const solid = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.8,
    metalness: 0.05,
  });
  solid.side = solid.shadowSide = THREE.DoubleSide; // (seen from either side: the walls face in, the frames every way)
  const shining = new THREE.MeshBasicMaterial({ vertexColors: true });
  g.add(lit.mesh(solid), glow.mesh(shining));
  rooms.set(d.id, g);
  return g;
}
