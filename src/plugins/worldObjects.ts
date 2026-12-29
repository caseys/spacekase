import * as THREE from "three/webgpu";
import { rocket } from "../app/ctx";
import type { Vec3 } from "../sim/vec";
import { comesLater } from "../render/ahead";

/** A place on a planet or moon. mark: its name in the map; without one it isn't there. */
export interface Spot {
  body: number;
  place: Vec3;
  mark?: string;
}
/** Things plugins put in the world. They stand relative to the ship, its launch pad or a place on a planet or moon, and are drawn in flight, never in the map. */
export interface Place {
  from: "ship" | "pad" | "spot"; // metres from the ship's middle, from the middle of the pad's deck, or from `spot` at sea level (API 5)
  /** For "spot": which body, and where on it (planet-fixed, unit length; [0, 1, 0] is the north pole, where "north" is along +X). */
  spot?: Spot;
  east: number;
  north: number;
  up: number;
  heading?: number; // which way its +Z faces: radians clockwise from north (default 0)
  pitch?: number;
  roll?: number; // then nose up, and over to its right, radians
  /** With "ship": on this part of the ship flown, in the part's own axes (up its +Y, north its +Z), and gone with it. */
  part?: number;
  /** Not drawn further than this from the ship, m. */
  reach?: number;
}
/** What the game moves for a thing, each frame, with no code of the mod's (the plan's 2.2): it turns, or it goes to a place. */
export interface Motion {
  /** Radians a second about the thing's own heading, pitch and roll. */
  turn?: { heading?: number; pitch?: number; roll?: number };
  /** To a place, m east, north and up from `from`, at this pace, m/s. It stops there and the motion is over. */
  go?: { east: number; north: number; up: number; pace: number };
}
export interface WorldObject {
  readonly object: THREE.Object3D;
  /** Change it whenever you like. */
  place: Place;
  /** Not to be seen, while true. */
  hidden?: boolean;
  /** Run by the game while it is in flight view. */
  motion?: Motion;
  /** Its model's animations, run for so many s while it is in flight view. */
  animate?: (s: number) => void;
  remove(): void;
}
/** Where `from` is this frame: render-space position and axes. null: not to be seen. */
export interface Frame {
  at: Vec3;
  up: Vec3;
  north: Vec3;
  east: Vec3;
}

/** Blown away: where it has got to from its place, m east, north and up, how fast, and how it lies (radians). */
interface Loose {
  p: Vec3;
  v: Vec3;
  turn: THREE.Quaternion;
  spin: THREE.Vector3;
  still: boolean;
}
/** Half the pad's deck: what goes over its edge falls to the ground beside it. */
const DECK = 22;

class Worldly {
  private loose = new Map<WorldObject, Loose>();
  /** m from the deck down to the ground, and m/s² down. */
  high = 7;
  g = 9.8;
  readonly group = new THREE.Group();
  private all = new Set<{ plugin: string; w: WorldObject }>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor() {
    // What stands on a part is placed as the picture is drawn: by then the ship and its joints have been posed.
    this.group.updateMatrixWorld = (force) => {
      for (const { w } of this.all)
        if (w.place.part !== undefined) this.ride(w, w.place.part);
      THREE.Group.prototype.updateMatrixWorld.call(this.group, force);
    };
  }
  private ride({ object: o, place: p, hidden }: WorldObject, i: number) {
    const mesh = rocket?.partMesh(i);
    let seen = !hidden && !!mesh && rocket.fitted(i);
    for (let x = mesh ?? null; x && seen; x = x.parent) seen = x.visible;
    o.visible = seen;
    if (!seen) return;
    mesh!.updateWorldMatrix(true, false);
    mesh!.matrixWorld.decompose(o.position, this.q, this.s);
    // (its own +X is west, as the thing's)
    o.position.add(this.v.set(-p.east, p.up, p.north).applyQuaternion(this.q));
    o.quaternion
      .copy(this.q)
      .multiply(
        this.q.setFromEuler(
          this.e.set(-(p.pitch ?? 0), -(p.heading ?? 0), p.roll ?? 0, "YXZ"),
        ),
      );
  }

  add(plugin: string, object: THREE.Object3D, place: Place): WorldObject {
    const w: WorldObject = {
      object,
      place,
      remove: () => {
        object.removeFromParent();
        this.all.delete(entry);
        this.loose.delete(w);
      },
    };
    const entry = { plugin, w };
    object.visible = false; // until it has been placed
    // (Most are added while the game is played: they show when their shaders are there, and nothing waits.)
    object.traverse((o) => {
      const { material } = o as THREE.Mesh;
      if (material) [material].flat().forEach(comesLater);
    });
    this.group.add(object);
    this.all.add(entry);
    return w;
  }
  /** The spots with a name in the map. */
  marks(): Spot[] {
    return [...this.all].flatMap(({ w: { place: p } }) =>
      p.from === "spot" && p.spot?.mark ? [p.spot] : [],
    );
  }
  /** A plugin was switched off: its things go. */
  drop(plugin: string) {
    for (const x of [...this.all]) if (x.plugin === plugin) x.w.remove();
  }

  /** Something went up, at so many m from the middle of the pad's deck: what stands there and isn't too far off flies. */
  blast([east, north, up]: Vec3, fuel: number) {
    const big = Math.cbrt(Math.max(0, fuel));
    const R = 10 + 3.2 * big;
    for (const { w } of this.all) {
      if (w.place.from !== "pad") continue;
      const was = this.loose.get(w);
      const d = [
        w.place.east + (was?.p[0] ?? 0) - east,
        w.place.north + (was?.p[1] ?? 0) - north,
      ];
      const far = Math.max(1, Math.hypot(d[0], d[1], up));
      const v = Math.min(20, 6 + 0.7 * big) * (1 - Math.min(1, far / R));
      if (v < 1) continue;
      const any = () => (Math.random() - 0.5) * v;
      const flat = Math.max(1, Math.hypot(d[0], d[1]));
      this.loose.set(w, {
        p: was?.p ?? [0, 0, 0],
        v: [
          (d[0] / flat) * v + any() * 0.4,
          (d[1] / flat) * v + any() * 0.4,
          v * (0.5 + Math.random() * 0.5),
        ],
        turn: was?.turn ?? new THREE.Quaternion(),
        spin: new THREE.Vector3(any(), any() * 0.5, any()),
        still: false,
      });
    }
  }
  /** Everything is put back where it stood. */
  tidy() {
    this.loose.clear();
  }
  private fly(w: WorldObject, l: Loose, dt: number) {
    if (l.still) return;
    l.v[2] -= this.g * dt;
    for (const i of [0, 1, 2] as const) l.p[i] += l.v[i] * dt;
    const s = l.spin.length();
    if (s > 1e-3)
      l.turn.premultiply(
        this.q.setFromAxisAngle(this.e3.copy(l.spin).divideScalar(s), s * dt),
      );
    const e = w.place.east + l.p[0];
    const n = w.place.north + l.p[1];
    const over = Math.abs(e) < DECK && Math.abs(n) < DECK;
    // (over the edge: beside the deck, not in it)
    const floor = (over && l.p[2] > -1 ? 0 : -this.high) - w.place.up;
    if (l.p[2] > floor) return;
    l.p[2] = floor;
    const hard = -l.v[2];
    l.v = [l.v[0] * 0.55, l.v[1] * 0.55, hard > 1.5 ? hard * 0.3 : 0];
    l.spin.multiplyScalar(0.55);
    if (hard < 1.5 && Math.hypot(l.v[0], l.v[1]) < 0.4) {
      // It comes to lie on its side, or stands if that is how it fell.
      const up = this.e3.set(0, 1, 0).applyQuaternion(l.turn);
      if (up.y < 0.8) {
        const flat = new THREE.Vector3(up.x, 0, up.z);
        if (flat.lengthSq() < 1e-4) flat.set(1, 0, 0);
        l.turn.premultiply(
          this.q.setFromUnitVectors(up.clone(), flat.normalize()),
        );
      } else
        l.turn.premultiply(
          this.q.setFromUnitVectors(up.clone(), new THREE.Vector3(0, 1, 0)),
        );
      l.still = true;
    }
  }
  private e3 = new THREE.Vector3();

  private clock = performance.now();
  /** The declared motions, for the time since the last frame (never more than a tenth of a second). */
  private move() {
    const at = performance.now();
    const s = Math.min(0.1, (at - this.clock) / 1000);
    this.clock = at;
    for (const { w } of this.all) {
      const { motion: m, place: p } = w;
      w.animate?.(s);
      if (!m) continue;
      if (m.turn) {
        p.heading = (p.heading ?? 0) + (m.turn.heading ?? 0) * s;
        p.pitch = (p.pitch ?? 0) + (m.turn.pitch ?? 0) * s;
        p.roll = (p.roll ?? 0) + (m.turn.roll ?? 0) * s;
      }
      if (m.go) {
        const d = [m.go.east - p.east, m.go.north - p.north, m.go.up - p.up];
        const far = Math.hypot(d[0], d[1], d[2]);
        const step = m.go.pace * s;
        if (far <= step) {
          [p.east, p.north, p.up] = [m.go.east, m.go.north, m.go.up];
          delete m.go;
        } else {
          p.east += (d[0] / far) * step;
          p.north += (d[1] / far) * step;
          p.up += (d[2] / far) * step;
        }
      }
    }
  }

  /** Once a frame in flight. dt: s of the world's time. */
  update(
    frames: Record<"ship" | "pad", Frame | null>,
    spot: (at: Spot) => Frame | null,
    dt = 0,
  ) {
    this.move();
    for (const { w } of this.all) {
      const { object: o, place: p } = w;
      if (p.part !== undefined) continue;
      const l = this.loose.get(w);
      if (l && dt > 0) this.fly(w, l, Math.min(dt, 0.1));
      const f =
        p.from !== "spot" ? frames[p.from] : p.spot ? spot(p.spot) : null;
      o.visible =
        !w.hidden && !!f && [p.east, p.north, p.up].every(Number.isFinite);
      if (p.reach && f && frames.ship) {
        const [a, b] = [f.at, frames.ship.at];
        if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > p.reach)
          o.visible = false;
      }
      if (!o.visible || !f) continue;
      const k = (i: 0 | 1 | 2) =>
        f.at[i] +
        f.east[i] * (p.east + (l?.p[0] ?? 0)) +
        f.north[i] * (p.north + (l?.p[1] ?? 0)) +
        f.up[i] * (p.up + (l?.p[2] ?? 0));
      o.position.set(k(0), k(1), k(2));
      // Its own axes: +X west, +Y up, +Z north when heading is 0.
      o.quaternion
        .setFromRotationMatrix(
          this.m.makeBasis(
            new THREE.Vector3(...f.east).negate(),
            new THREE.Vector3(...f.up),
            new THREE.Vector3(...f.north),
          ),
        )
        .multiply(l?.turn ?? this.q.identity())
        .multiply(
          this.q.setFromEuler(
            this.e.set(-(p.pitch ?? 0), -(p.heading ?? 0), p.roll ?? 0, "YXZ"),
          ),
        );
    }
  }
}
export const worldObjects = new Worldly();
