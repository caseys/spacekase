/**
 * Things left loose in a room: they drift, turn and knock off the walls, and can be caught and thrown. Each is one
 * small mesh, so there are only a few.
 */
import { faceAt, racked } from "../render/racks";
import * as THREE from "three/webgpu";
import { floatSound } from "../audio/float";
import { Bag, C, TAU } from "../render/bag";
import { afloatMaterial, SKIN } from "../render/interiors";
import type { PartDef } from "../vessel/catalog";

/** A little stuffed alien, somebody's mascot. */
function mascot(bag: Bag) {
  const green = 0x7fbf5a;
  bag.add(green, new THREE.SphereGeometry(0.075, 16, 12).scale(1.15, 0.95, 1));
  bag.add(
    green,
    new THREE.SphereGeometry(0.048, 12, 8)
      .scale(1, 1.2, 0.9)
      .translate(0, -0.095, 0),
  );
  for (const s of [-1, 1]) {
    bag.add(
      0xf2efe6,
      new THREE.SphereGeometry(0.026, 10, 8).translate(s * 0.035, 0.012, 0.063),
    );
    bag.add(
      C.dark,
      new THREE.SphereGeometry(0.013, 8, 6).translate(s * 0.033, 0.012, 0.087),
    );
    bag.add(
      green,
      new THREE.CylinderGeometry(0.006, 0.006, 0.07, 6)
        .rotateZ(-s * 0.5)
        .translate(s * 0.05, 0.085, 0),
    );
    bag.add(
      0xf08a24,
      new THREE.SphereGeometry(0.016, 8, 6).translate(s * 0.067, 0.117, 0),
    );
    bag.add(
      green,
      new THREE.SphereGeometry(0.022, 8, 6).translate(s * 0.055, -0.09, 0),
    );
  }
}
/** A drink of water: it holds itself in a ball. */
function drop(bag: Bag) {
  bag.add(0x3b9fd8, new THREE.SphereGeometry(0.045, 20, 14));
  bag.add(
    0xd8f2ff,
    new THREE.SphereGeometry(0.012, 8, 6).translate(-0.018, 0.022, 0.033),
  );
}
function camera(bag: Bag) {
  bag.add(C.dark, new THREE.BoxGeometry(0.13, 0.085, 0.06));
  bag.add(
    C.dark,
    new THREE.CylinderGeometry(0.036, 0.036, 0.11, 16)
      .rotateX(TAU / 4)
      .translate(0, 0, 0.08),
  );
  bag.add(
    C.trim,
    new THREE.TorusGeometry(0.037, 0.006, 6, 20).translate(0, 0, 0.11),
  );
  bag.add(0x1b3a5c, new THREE.CircleGeometry(0.03, 16).translate(0, 0, 0.137));
  bag.add(
    0xc0392b,
    new THREE.BoxGeometry(0.02, 0.012, 0.02).translate(0.04, 0.047, 0),
  );
}
/** What is loose in which room, and where it starts: across the room as shares of its radius, along it of its height. */
const THINGS: Record<string, [(b: Bag) => void, number, number, number][]> = {
  habitat: [
    [mascot, -0.35, 0.55, 0.2],
    [drop, 0.3, 0.72, -0.35],
  ],
  cupola: [[camera, 0.3, 0.3, 0.2]],
};

export interface Thing {
  mesh: THREE.Mesh;
  /** In the room's own axes. */
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  held: boolean;
}
/** How near a palm has to be to catch one, m, and how much of its size keeps it off the wall. */
const CATCH = 0.14;
const SIZE = 0.09;
let material: THREE.Material | null = null;

/** The loose things of a room `r` across and `h` long. frame: the room's axes in its part's, which `group` is in. */
export class Loose {
  readonly list: Thing[];
  /** Between racks: half the width of the square way through (0: a round room). */
  private readonly square: number;
  private last = 0;
  constructor(
    d: PartDef,
    private readonly r: number,
    private readonly h: number,
    private readonly frame: THREE.Matrix4,
    group: THREE.Group,
  ) {
    this.square = racked(d) ? faceAt(r - SKIN) : 0;
    this.list = (THINGS[d.shape ?? ""] ?? []).map(([make, x, y, z], i) => {
      const bag = new Bag();
      make(bag);
      const mesh = bag.mesh((material ??= afloatMaterial()));
      mesh.rotation.set(0.3 * i, 1.1 + 2 * i, 0.2);
      group.add(mesh);
      return {
        mesh,
        pos: new THREE.Vector3(x * r, y * h, z * r),
        vel: new THREE.Vector3(0.03 - 0.05 * i, 0.015, 0.02),
        held: false,
      };
    });
    this.place();
  }
  update() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    for (const t of this.list) {
      if (t.held) continue;
      t.pos.addScaledVector(t.vel, dt);
      t.mesh.rotateY(dt * (0.1 + t.vel.length()));
      this.bounce(t);
      t.vel.multiplyScalar(Math.exp(-dt * 0.08)); // the air in here
    }
    this.place();
  }
  private bounce({ pos, vel }: Thing) {
    const wide = this.r - SKIN - SIZE;
    const across = Math.hypot(pos.x, pos.z);
    if (across > wide) {
      const n = new THREE.Vector3(pos.x / across, 0, pos.z / across);
      pos.x *= wide / across;
      pos.z *= wide / across;
      const into = vel.dot(n);
      if (into > 0) vel.addScaledVector(n, -1.7 * into);
    }
    if (this.square) {
      const half = this.square - SIZE;
      for (const k of ["x", "z"] as const) {
        if (Math.abs(pos[k]) <= half) continue;
        pos[k] = Math.sign(pos[k]) * half;
        vel[k] *= -0.7;
      }
    }
    const lo = SKIN + SIZE;
    const hi = this.h - SKIN - SIZE;
    if (pos.y < lo || pos.y > hi) {
      pos.y = Math.min(hi, Math.max(lo, pos.y));
      vel.y = -0.7 * vel.y;
    }
  }
  private place() {
    for (const t of this.list)
      t.mesh.position.copy(t.pos).applyMatrix4(this.frame);
  }
  /** The thing a palm at p (the room's axes) can take hold of. */
  near(p: THREE.Vector3) {
    return this.list.find((t) => t.pos.distanceTo(p) < CATCH);
  }
  /** Held: it goes where the palm goes, and on as it was thrown. */
  hold(t: Thing) {
    let was = performance.now();
    t.held = true;
    floatSound("push", 0.6);
    return {
      move: (p: THREE.Vector3) => {
        const now = performance.now();
        const dt = Math.max(0.005, (now - was) / 1000);
        was = now;
        t.vel
          .lerp(p.clone().sub(t.pos).divideScalar(dt), 0.5)
          .clampLength(0, 2.5);
        t.pos.copy(p);
      },
      drop: () => void (t.held = false),
    };
  }
}
