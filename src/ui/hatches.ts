/**
 * The doors between the modules of a ship, for whoever floats about in it (src/ui/float.ts): round ones that swunge aside
 * into the wall. They are only there for who floats: the simulation lets people through as if all stood open. The
 * airlock's outer door is one of them, and what may move when is the lock's to say (airlock.ts).
 */
import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { floatSound } from "../audio/float";
import { buildDoor } from "../render/hatchDoor";
import type { Aim } from "../render/vrPanel";

/** How fast a door goes, of its whole way a second. */
const SPEED = 1.2;
/** The first part of the way is the wheel turning; then it swings, so far (radians). */
const WHEEL = 0.25;
const SWING = 1.85;
/** How near its handle a palm has to be, m. */
const NEAR = 0.16;

export interface Door {
  /** Which way through the ship it closes. */
  key: string;
  size: number;
  /** Its middle when shut, the way through it, and toward its hinge: the ship's axes. */
  at: THREE.Vector3;
  through: THREE.Vector3;
  aside: THREE.Vector3;
  /** Which way along `through` it swings. */
  into: 1 | -1;
  /** How far open, 0..1, and where it is going. */
  swung: number;
  to: number;
  /** A capsule behind it, with no room but its seats: opened, one sits down there. */
  seat?: number;
  /** Of the place it leads to. */
  color?: number;
  /** The airlock's way outside. */
  outer?: boolean;
  mesh?: THREE.Group;
}
/** The plate is a little wider than the way it shuts. */
const radius = (size: number) => size / 2 + 0.02;
/** How it is turned as it stands, where its hinge is, and a point of it (from the hinge, in its own axes). */
function pose(d: Door) {
  const swing = Math.max(0, (d.swung - WHEEL) / (1 - WHEEL)) * SWING;
  const up = new THREE.Vector3().crossVectors(d.through, d.aside);
  const turn = new THREE.Quaternion()
    .setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(d.aside, up, d.through),
    )
    .multiply(
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        d.into * swing,
      ),
    );
  const hinge = d.at.clone().addScaledVector(d.aside, radius(d.size));
  const on = (x: number, z = 0) =>
    new THREE.Vector3(x, 0, z).applyQuaternion(turn).add(hinge);
  return { turn, hinge, on };
}
/** Far enough open to get through. */
export const passable = (d: Door) => d.seat === undefined && d.swung > 0.75;

export class Hatches {
  readonly list: Door[] = [];
  /** Those that were left shut (true) or open, by key. */
  private readonly shut = new Map<string, boolean>();
  private last = 0;
  /** Where a body is, joint by joint (ship's axes): no door closes on it. */
  body: readonly THREE.Vector3[] = [];

  constructor(
    private readonly on: {
      sit(part: number): void;
      /** Why a door may not be moved now; "" if it may. */
      bars(d: Door): string;
      refused(why: string): void;
    },
  ) {}

  /** Another ship: nothing is known of its doors. */
  forget() {
    this.shut.clear();
  }
  clear() {
    for (const d of this.list) {
      d.mesh!.removeFromParent();
      (d.mesh!.children[0] as THREE.Mesh).geometry.dispose();
    }
    this.list.length = 0;
  }
  /** starts: shut, unless it was left otherwise. on: what moves with the ship there. */
  add(
    d: Omit<Door, "swung" | "to" | "mesh">,
    starts: boolean,
    on: THREE.Object3D,
  ): Door {
    const shut =
      d.seat !== undefined || !!d.outer || (this.shut.get(d.key) ?? starts);
    const swung = shut ? 0 : 1;
    const plate = buildDoor(radius(d.size), d.color);
    plate.position.x = -radius(d.size);
    const mesh = new THREE.Group().add(plate);
    on.add(mesh);
    const door = { ...d, swung, to: swung, mesh };
    this.list.push(door);
    return door;
  }
  /** Shut every door this is true of. */
  close(which: (key: string) => boolean) {
    for (const d of this.list)
      if (which(d.key) && d.seat === undefined) {
        d.swung = d.to = 0;
        this.shut.set(d.key, true);
      }
  }
  /** Somebody comes out of this one: it shuts behind them. */
  leave(d: Door) {
    d.swung = 1;
  }
  private refused(d: Door) {
    const why = this.on.bars(d);
    if (why) this.on.refused(why);
    return !!why;
  }
  private sound(d: Door) {
    const at = d.mesh!.children[0].getWorldPosition(new THREE.Vector3());
    audio.from(at, () => floatSound("hatch"));
  }
  toggle(d: Door) {
    if (this.refused(d)) return;
    if (d.seat !== undefined) {
      this.sound(d);
      this.on.sit(d.seat);
      return;
    }
    this.go(d, d.to > 0);
  }
  private go(d: Door, shut: boolean) {
    if (shut && this.busy(d)) shut = false;
    d.to = shut ? 0 : 1;
    this.shut.set(d.key, shut);
    if (Math.abs(d.to - d.swung) > 0.05) this.sound(d);
  }
  private busy(d: Door) {
    return this.body.some((p) => {
      const rel = p.clone().sub(d.at);
      const off = rel.dot(d.through);
      return (
        Math.abs(off) < 0.22 &&
        rel.addScaledVector(d.through, -off).length() < d.size / 2
      );
    });
  }
  /** One frame: those on their way swunge on. */
  update(lamp: number) {
    const now = performance.now();
    const step = Math.min(0.1, (now - this.last) / 1000) * SPEED;
    this.last = now;
    for (const d of this.list) {
      if (!this.held.has(d)) {
        const stuck = d.to === 0 && d.swung > 0 && this.busy(d);
        // (the outer door waits: the lock may be shutting it, and it stays put rather than opening again)
        if (stuck && d.seat === undefined && !d.outer) this.go(d, false);
        if (!stuck || d.to)
          d.swung += Math.max(-step, Math.min(step, d.to - d.swung));
      }
      const { turn, hinge } = pose(d);
      const m = d.mesh!;
      m.position.copy(hinge);
      m.quaternion.copy(turn);
      const plate = m.children[0];
      plate.userData.latch = Math.min(1, d.swung / WHEEL);
      plate.userData.lamp = lamp;
    }
  }
  /** The handle, on the side of the door that p is on. */
  private handle(d: Door, p: THREE.Vector3) {
    const { turn, on } = pose(d);
    const face = new THREE.Vector3(0, 0, 1).applyQuaternion(turn);
    const side =
      Math.sign(
        p
          .clone()
          .sub(on(-radius(d.size)))
          .dot(face),
      ) || 1;
    return on(0.07 - 2 * radius(d.size), side * 0.06);
  }
  private readonly held = new Set<Door>();
  /** A palm closes at p: the door whose handle is there goes where the hand goes, and the rest of the way by itself. */
  grab(p: THREE.Vector3) {
    const d = this.list.find((x) => this.handle(x, p).distanceTo(p) < NEAR);
    if (!d || this.refused(d)) return null;
    // Where the hand is about the hinge: what it turns by, the door does.
    const { hinge } = pose(d);
    const about = (q: THREE.Vector3) => {
      const rel = q.clone().sub(hinge);
      return Math.atan2(rel.dot(d.through) * d.into, -rel.dot(d.aside));
    };
    const from = d.swung;
    const start = about(p);
    this.held.add(d);
    this.sound(d);
    return {
      at: () => this.handle(d, p),
      move: (q: THREE.Vector3) => {
        const by = about(q) - start;
        const to = Math.max(0, Math.min(1, from + by / SWING));
        if (to > d.swung || !this.busy(d)) d.swung = to;
      },
      drop: () => {
        this.held.delete(d);
        const moved = d.swung - from;
        if (d.seat !== undefined) {
          if (moved > 0.3) this.toggle(d);
        } else if (Math.abs(moved) < 0.05) this.toggle(d);
        else this.go(d, moved < 0 ? d.swung < 0.6 : d.swung < 0.4);
      },
    };
  }
  /** What a ray in the ship's axes points at. near: within reach of a finger, which is for a hand on the handle. */
  aim(ray: THREE.Ray, near: number): Aim | null {
    const at = new THREE.Vector3();
    let best: Aim | null = null;
    const found = (far: number, press: () => void) => {
      if (far < 3 && far < (best?.far ?? Infinity)) best = { far, press };
    };
    const plane = new THREE.Plane();
    for (const d of this.list) {
      // The plate where it now is.
      const { turn, on } = pose(d);
      const middle = on(-radius(d.size));
      const face = new THREE.Vector3(0, 0, 1).applyQuaternion(turn);
      plane.setFromNormalAndCoplanarPoint(face, middle);
      if (
        !ray.intersectPlane(plane, at) ||
        at.distanceTo(middle) > radius(d.size)
      )
        continue;
      const far = at.distanceTo(ray.origin);
      if (far > near) found(far, () => this.toggle(d));
    }
    return best;
  }
  /** By keys and drags there is no hand to open them: they open as one comes up to them, going at vel. */
  open(eye: THREE.Vector3, vel: THREE.Vector3) {
    for (const d of this.list) {
      const rel = eye.clone().sub(d.at);
      const off = rel.dot(d.through);
      const near = rel.addScaledVector(d.through, -off).length() < 0.5;
      const closing = -vel.dot(d.through) * Math.sign(off);
      if (!near || closing < 0.2 || this.on.bars(d)) continue;
      if (
        d.seat === undefined
          ? d.to === 0 && Math.abs(off) < 1.1
          : Math.abs(off) < 0.4
      )
        return this.toggle(d);
    }
  }
}
