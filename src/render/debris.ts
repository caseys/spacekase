import type { Splashes } from "./splash";
import { freeObjects } from "./free";
import * as THREE from "three/webgpu";
import { Q } from "../quality";
import type { Body } from "../sim/bodies";
import { density, spin, surfaceVelocity } from "../sim/bodies";
import { propagate } from "../sim/kepler";
import {
  NEAR_DIST,
  SLICE,
  isClear,
  shipBetween,
  type Fix,
  slices,
  guarded,
} from "./debrisGuard";
import { Quat, Vec3, add, dot, len, norm, scale, sub } from "../sim/vec";
import { MAX_HEIGHT, groundHeight } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import { Compiled, attachedAt, orient } from "../vessel/craft";
import type { HitMsg, Piece, Snapshot } from "../sim/protocol";
import type { RocketView } from "./rocket";
import type { Wreck } from "./wreck";
import { Chaff, sourcesOf, type Source } from "./chaff";
import { atBody, atWorld, qAtWorld, worldToFixed } from "../sim/axis";

/**
 * Separated stages, boosters, fairing halves and interstage shrouds as free bodies, simulated on
 * the main thread for show only (the flight sim never sees them). Each is a rigid box about its
 * centre of mass in the body-centred inertial frame: gravity, drag on the area it shows the
 * airflow (so a spent stage weathervanes heavy end first), aerodynamic damping, a spring push and
 * tip-off at separation, contact with the vessel, and on reaching the ground it is handed to a
 * Wreck (gently: lands and topples; hard: breaks up). Culled once far from the vessel.
 *
 * The vessel feels it: the spring's reaction at staging and collision impulses (with the spin an
 * off-centre push gives) are gathered into one HitMsg a frame for the sim, with the damage a hit
 * does by its energy: a bump, a dent or a small part torn off, or destruction.
 */

/** Spring push at separation, m/s: along the axis for a stage, outward for boosters and fairings (and along the point for what leaves a sideways one). */
const PUSH_AXIAL = 1.0;
const PUSH_RADIAL = 1.5;
const PUSH_FAIRING = 2.5;
/** Tip-off: rad/s the top swings outward (radial boosters on their aft hinge; fairing halves). */
const TIP_RADIAL = 0.12;
const TIP_FAIRING = 0.5;
/** Ground impact above this (m/s) breaks the piece up; below, it lands whole. */
const BREAK_SPEED = 25;
/**
 * Beyond HIDE_DIST a piece is not drawn but still flies its own orbit (cheap on rails). It is
 * forgotten beyond CULL_DIST while low (in air or near the ground it needs stepping), beyond
 * TRACK_DIST in vacuum; at most MAX_TRACKED pieces (oldest go first).
 */
const HIDE_DIST = 5_000;
const CULL_DIST = 30_000;
const TRACK_DIST = 2_000_000;
const MAX_TRACKED = 40;
const CD = 0.9;
const RESTITUTION = 0.3;
/** Collision energy (J): below, a bump; above HIT_DESTROY the vessel breaks up; between, damage. */
const HIT_DAMAGE = 2_000;
const HIT_DESTROY = 100_000;
/** Parts a hit can tear off (small things on the outside), and how close to the contact (m). */
const TEARABLE = new Set(["leg", "light", "chute"]);
const TEAR_REACH = 1.2;

interface DBody {
  obj: THREE.Group; // pose: centre of mass
  inner: THREE.Group; // parts, offset by −CoM
  r: Vec3;
  v: Vec3; // body-relative inertial, m, m/s
  q: THREE.Quaternion; // world (inertial) attitude
  w: THREE.Vector3; // rad/s, world axes
  m: number;
  fuel: number;
  I: THREE.Vector3; // principal moments (local axes), kg·m²
  h: THREE.Vector3; // box half-extents, local
  c: THREE.Vector3; // box centre relative to CoM, local
  A: THREE.Vector3; // projected area facing each local axis, m²
  shell: boolean; // fairing half: no vessel contact
  ph: [number, number, number]; // flutter phases
  age: number; // s since separation
  hitAge: number; // age at its last damaging hit (one per contact)
  guard: boolean; // just separated from the vessel: no damage until clear of it (debrisGuard)
  side: Vec3; // unit vector from the vessel towards where it was dropped
  clear: boolean; // has been clear of the vessel once
  born?: number; // sim time of its state when spawned this frame (not yet advanced)
}

/**
 * The vessel for contact and reactions: r the bottom of the stack (craft height base), nose,
 * length and radius of the stack, velocity, attitude and mass; view, c, k to tear parts off.
 */
export interface VesselPose {
  r: Vec3;
  v: Vec3;
  nose: Vec3;
  len: number;
  radius: number;
  q: Quat;
  mass: number;
  view: RocketView;
  c: Compiled;
  k: number;
  base: number;
}

const tv = new THREE.Vector3();
const tv2 = new THREE.Vector3();
const tv3 = new THREE.Vector3();
const tq = new THREE.Quaternion();
const tqi = new THREE.Quaternion();
const v3 = (a: Vec3, o = new THREE.Vector3()) => o.set(a[0], a[1], a[2]);
const arr = (o: THREE.Vector3): Vec3 => [o.x, o.y, o.z];

/**
 * Bounding box of a detached group in craft space. Its children are clones that still carry the
 * vessel's scene-space world matrices (setFromObject does not refresh them): refresh first.
 */
function craftBox(g: THREE.Group) {
  g.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(g);
}

/** Closest points between segments p0–p1 and q0–q1 (parameters s, t in 0..1). */
function segSeg(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3): [number, number] {
  const d1 = sub(p1, p0);
  const d2 = sub(q1, q0);
  const r = sub(p0, q0);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  let s = 0;
  let t = 0;
  if (a < 1e-9 && e < 1e-9) return [0, 0];
  if (a < 1e-9) t = Math.min(1, Math.max(0, f / e));
  else {
    const c = dot(d1, r);
    if (e < 1e-9) s = Math.min(1, Math.max(0, -c / a));
    else {
      const b = dot(d1, d2);
      const den = a * e - b * b;
      s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.min(1, Math.max(0, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.min(1, Math.max(0, (b - c) / a));
      }
    }
  }
  return [s, t];
}

/** What is solid throws a shadow once it is torn off the vessel (tearOff): as if all of this had, until undone. */
export function castAsDebris(root: THREE.Object3D) {
  const casts: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (
      o instanceof THREE.Mesh &&
      !o.castShadow &&
      !(o.material as THREE.Material).transparent
    ) {
      o.castShadow = true;
      casts.push(o);
    }
  });
  return () => casts.forEach((o) => (o.castShadow = false));
}

export class Debris {
  readonly group = new THREE.Group();
  /** A broken-off piece under the ray, flying or landed, or in one of `also`: not the fire, the smoke or the bits. */
  meets(ray: THREE.Raycaster, ...also: THREE.Object3D[]): boolean {
    return ray
      .intersectObjects([this.group, this.wreck.group, ...also], true)
      .some(({ object }) => {
        const m = object as THREE.Mesh & { isInstancedMesh?: boolean };
        if (!m.isMesh || m.isInstancedMesh) return false;
        if ([m.material].flat().some((x) => x.transparent)) return false;
        for (let o: THREE.Object3D | null = m; o; o = o.parent)
          if (!o.visible) return false;
        return true;
      });
  }
  private list: DBody[] = [];
  private bodyId = -1;
  private tLast = NaN;
  private readonly chaff = new Chaff();
  /** Where the last frame was (for throwChaff). */
  private frame: {
    B: Body;
    t: number;
    focus: Vec3;
    bodyPos: Vec3;
    vessel: VesselPose | null;
  } | null = null;

  constructor(
    private readonly wreck: Wreck,
    private readonly splashes: Splashes,
  ) {
    this.group.add(this.chaff.mesh);
  }

  /** For the console: n bits of the flown ship's skin, thrown up beside it. */
  throwChaff(n = 400) {
    const f = this.frame;
    if (!f?.vessel) return "no ship flying";
    const { B, t, vessel: ves } = f;
    const from: Source[] = [];
    ves.c.parts.forEach((_, i) => {
      if (ves.view.fitted(i)) from.push(...sourcesOf(ves.view.part(i).mesh));
    });
    const up = norm(ves.r);
    const aside = norm([up[2], 0, -up[0]]);
    const at = add(add(ves.r, scale(aside, ves.radius + 5)), scale(up, 1.5));
    // Each source's box, shrunk to a metre or two about that place.
    const small = from.map((s) => ({
      ...s,
      box: new THREE.Box3(
        new THREE.Vector3(-1, -1, -1),
        new THREE.Vector3(1, 1, 1),
      ),
      matrix: new THREE.Matrix4().makeTranslation(
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5,
      ),
    }));
    const ok = this.chaff.burst(B, t, small, at, ves.v, n, 5);
    return ok ? "thrown" : "no compute here";
  }

  get count() {
    return this.list.length;
  }

  /**
   * Stage events k0..k1−1 just fired: everything that left becomes free bodies. r, v, q: the
   * vessel this frame (r at craft height `base`, the new stack bottom); prop: kg per pool.
   */
  separate(
    view: RocketView,
    c: Compiled,
    k0: number,
    k1: number,
    B: Body,
    t: number,
    r: Vec3,
    v: Vec3,
    q: Quat,
    base: number,
    prop: number[],
    ves: VesselPose | null,
  ) {
    if (B.id !== this.bodyId) this.clear();
    this.bodyId = B.id;
    if (isNaN(this.tLast)) this.tLast = t;
    const qv = new THREE.Quaternion(q[0], q[1], q[2], q[3]);
    const segs = c.segments
      .map((s, i) => i)
      .filter((i) => c.segments[i].detach >= k0 && c.segments[i].detach < k1);
    const fairingSeg = new Set(c.fairings.map((f) => f.seg));
    // Units: each fairing half alone; other segments merged where they touch (a core and the
    // boosters that ride down with it are one rigid piece). Arms off different sideways points only
    // meet at what they leave: each goes its own way.
    interface Unit {
      g: THREE.Group;
      segs: number[];
      box: THREE.Box3;
      shell: boolean;
      dry: number;
    }
    const units: Unit[] = [];
    for (const s of segs) {
      const g = view.takeSegment(s);
      if (fairingSeg.has(s)) {
        for (const shellGroup of g.children) {
          for (const half of [...shellGroup.children]) {
            const u = new THREE.Group();
            const m = half;
            m.position.add(shellGroup.position);
            u.add(m);
            units.push({
              g: u,
              segs: [],
              box: craftBox(u),
              shell: true,
              dry: c.segments[s].dry / 2,
            });
          }
        }
        continue;
      }
      units.push({ g, segs: [s], box: craftBox(g), shell: false, dry: 0 });
    }
    const ways = (u: Unit) => u.segs.map((s) => c.segments[s].push);
    const apart = (a: Unit, b: Unit) => {
      const p = ways(a);
      const o = ways(b);
      return p.every((x) => x && o.every((y) => y && dot(x, y) < 0.99));
    };
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < units.length && !merged; i++) {
        for (let j = i + 1; j < units.length && !merged; j++) {
          const a = units[i];
          const b = units[j];
          if (
            a.shell ||
            b.shell ||
            apart(a, b) ||
            !a.box.clone().expandByScalar(0.05).intersectsBox(b.box)
          )
            continue;
          for (const o of [...b.g.children]) a.g.add(o);
          a.segs.push(...b.segs);
          a.box.union(b.box);
          units.splice(j, 1);
          merged = true;
        }
      }
    }

    for (const u of units) {
      // Mass and centre of mass from the parts (propellant spread over the tanks by capacity).
      let m = 0;
      let fuel = 0;
      const com = new THREE.Vector3();
      if (u.shell) {
        m = Math.max(5, u.dry);
        u.box.getCenter(com).multiplyScalar(m);
      }
      for (const s of u.segs) {
        const ps = c.parts.filter((p) => p.seg === s);
        const dryParts = ps.reduce(
          (a, p) => a + partDef(p.def).mass + (p.kg ?? 0),
          0,
        );
        const extra = Math.max(0, c.segments[s].dry - dryParts); // shroud skin
        fuel += prop[s] ?? 0;
        for (let j = c.segments.length; j < c.pools.length; j++)
          if (c.pools[j].seg === s) fuel += prop[j] ?? 0;
        for (const p of ps) {
          const d = partDef(p.def);
          const cap = c.pools[p.pool].cap;
          const mi =
            d.mass +
            (p.kg ?? 0) +
            (cap > 0 ? ((prop[p.pool] ?? 0) * d.prop) / cap : 0);
          com.addScaledVector(
            v3(add(p.pos, orient(p, [0, d.h / 2, 0])), tv),
            mi,
          );
          m += mi;
        }
        if (extra > 0) {
          com.addScaledVector(u.box.getCenter(tv), extra);
          m += extra;
        }
      }
      m = Math.max(m, 5);
      com.divideScalar(m);
      const size = u.box.getSize(new THREE.Vector3());
      const obj = new THREE.Group();
      const inner = u.g;
      inner.position.copy(com).negate();
      obj.add(inner);
      this.group.add(obj);
      const cc = u.box.getCenter(new THREE.Vector3());

      // Push and tip-off, in craft axes: outward from the axis for side pieces, else along it.
      const off = new THREE.Vector3(cc.x, 0, cc.z);
      const dir = new THREE.Vector3();
      const tip = new THREE.Vector3();
      let dv: number;
      const along = u.segs.length
        ? c.segments[Math.min(...u.segs)].push
        : undefined; // off a sideways point: along it (the piece's own head, not an arm still on it)
      if (along) {
        dir.set(...along);
        tip
          .crossVectors(new THREE.Vector3(0, 1, 0), dir)
          .multiplyScalar(TIP_RADIAL);
        dv = PUSH_RADIAL;
      } else if (u.shell || off.length() > 0.3) {
        dir.copy(off).normalize();
        tip
          .crossVectors(new THREE.Vector3(0, 1, 0), dir)
          .multiplyScalar(u.shell ? TIP_FAIRING : TIP_RADIAL);
        dv = u.shell ? PUSH_FAIRING : PUSH_RADIAL;
      } else {
        dir.set(0, cc.y < base ? -1 : 1, 0);
        dv = PUSH_AXIAL;
      }
      // A little random tumble on top (nothing separates perfectly).
      tip
        .add(
          tv
            .set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
            .multiplyScalar(0.06),
        )
        .applyQuaternion(qv);
      dir.applyQuaternion(qv);
      const at = add(
        r,
        arr(
          tv
            .copy(com)
            .setY(com.y - base)
            .applyQuaternion(qv),
        ),
      );
      // The spring sets them dv apart, shared by mass: it pushes back on the vessel just as hard.
      const share = ves ? ves.mass / (ves.mass + m) : 1;
      this.add(
        obj,
        inner,
        at,
        add(v, scale(arr(dir), dv * share)),
        qv.clone(),
        tip,
        m,
        fuel,
        size,
        cc.clone().sub(com),
        u.shell,
      );
      const nb = this.list[this.list.length - 1];
      nb.born = t; // already at time t: no step from the last frame
      nb.guard = !!ves; // protected from hurting the ship it just left
      if (ves) {
        const d = sub(at, Debris.vCom(ves));
        nb.side = len(d) > 1e-6 ? norm(d) : [0, 0, 0];
      }
      if (ves) this.push(ves, scale(arr(dir), -m * dv * share), at);
    }
  }

  private add(
    obj: THREE.Group,
    inner: THREE.Group,
    r: Vec3,
    v: Vec3,
    q: THREE.Quaternion,
    w: THREE.Vector3,
    m: number,
    fuel: number,
    size: THREE.Vector3,
    c: THREE.Vector3,
    shell: boolean,
  ) {
    while (this.list.length >= MAX_TRACKED) this.remove(0);
    const X = Math.max(0.2, size.x);
    const Y = Math.max(0.2, size.y);
    const Z = Math.max(0.2, size.z);
    this.list.push({
      obj,
      inner,
      r,
      v,
      q,
      w,
      m,
      fuel,
      I: new THREE.Vector3(
        (m * (Y * Y + Z * Z)) / 12,
        (m * (X * X + Z * Z)) / 12,
        (m * (X * X + Y * Y)) / 12,
      ),
      h: new THREE.Vector3(X / 2, Y / 2, Z / 2),
      c,
      A: new THREE.Vector3(Y * Z, X * Z, X * Y).multiplyScalar(
        shell ? 0.8 : 0.85,
      ),
      shell,
      ph: [Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28],
      age: 0,
      hitAge: -Infinity,
      guard: false,
      side: [0, 0, 0],
      clear: false,
    });
  }

  // What the vessel has felt since the last takeHit().
  private hit: HitMsg = Debris.noHit();
  private static noHit(): HitMsg {
    return {
      type: "hit",
      dv: [0, 0, 0],
      dw: [0, 0, 0],
      speed: 0,
      lost: [],
      dent: false,
      destroy: false,
    };
  }
  /** The gathered push and damage for the sim, or null if nothing happened. */
  takeHit(): HitMsg | null {
    const h = this.hit;
    if (
      len(h.dv) < 1e-4 &&
      len(h.dw) < 1e-5 &&
      !h.lost.length &&
      !h.dent &&
      !h.destroy &&
      h.speed === 0
    )
      return null;
    this.hit = Debris.noHit();
    return h;
  }

  /** Vessel inertia as a solid cylinder about its middle: [transverse, roll]. */
  private static vInertia(ves: VesselPose): [number, number] {
    const R = Math.max(0.3, ves.radius);
    const L = Math.max(1, ves.len);
    const M = Math.max(1, ves.mass);
    return [M * ((L * L) / 12 + (R * R) / 4), (M * R * R) / 2];
  }
  private static vCom(ves: VesselPose): Vec3 {
    return add(ves.r, scale(ves.nose, ves.len / 2));
  }
  /** Body-axis vector from an inertial one (vessel +Y is the nose). */
  private static toBody(ves: VesselPose, a: Vec3): THREE.Vector3 {
    return v3(a, new THREE.Vector3()).applyQuaternion(
      tqi.set(ves.q[0], ves.q[1], ves.q[2], ves.q[3]).invert(),
    );
  }
  private prev: Fix | null = null; // the vessel at the end of the last update
  private pushed: Vec3 = [0, 0, 0]; // velocity the vessel got from contacts this update
  private sliceT: number | undefined; // sim time of the slice being swept
  /** Impulse J (N·s, inertial) on the vessel at world point p: linear and angular. */
  private push(ves: VesselPose, J: Vec3, p: Vec3) {
    const M = Math.max(1, ves.mass);
    const [It, Ir] = Debris.vInertia(ves);
    const dv = scale(J, 1 / M);
    this.hit.dv = add(this.hit.dv, dv);
    ves.v = add(ves.v, dv); // later contacts this frame see it
    this.pushed = add(this.pushed, dv);
    const tau = Debris.toBody(ves, sub(p, Debris.vCom(ves))).cross(
      Debris.toBody(ves, J),
    );
    this.hit.dw = add(this.hit.dw, [tau.x / It, tau.y / Ir, tau.z / It]);
  }

  /**
   * Advance to sim time t and place everything (focus: the world point drawn at the origin).
   * vessel: for contact (null: none). Returns nothing; hands landed pieces to the wreck.
   */
  update(
    t: number,
    B: Body,
    focus: Vec3,
    bodyPos: Vec3,
    vessel: VesselPose | null,
    hidden: boolean,
  ) {
    const prev = this.prev?.t === this.tLast ? this.prev : null;
    const end: Fix | null = vessel ? { t, r: vessel.r, v: vessel.v } : null;
    this.prev = end;
    this.pushed = [0, 0, 0];
    this.group.visible = !hidden;
    this.frame = { B, t, focus, bodyPos, vessel };
    this.chaff.update(t, B, focus, bodyPos, vessel);
    if (!this.list.length) {
      this.tLast = t;
      this.bodyId = B.id;
      return;
    }
    if (B.id !== this.bodyId || !(t >= this.tLast)) {
      this.clear();
      this.tLast = t;
      return;
    }
    const dtFrame = t - this.tLast;
    this.tLast = t;
    const R = B.radius;
    const top = B.atmosphere?.top ?? 0;
    const low = R + Math.max(top, MAX_HEIGHT[B.id] ?? 10_000) + 2_000;
    // Integration steps are shared out, so a pile of falling pieces under time warp can't stall a frame.
    const maxSteps = Math.max(
      20,
      Math.min(600, Math.floor(1_500 / this.list.length)),
    );
    for (let i = this.list.length - 1; i >= 0; i--) {
      const b = this.list[i];
      const dt = b.born !== undefined ? Math.max(0, t - b.born) : dtFrame;
      b.born = undefined;
      const near =
        !!vessel &&
        len(sub(b.r, vessel.r)) < NEAR_DIST + len(sub(b.v, vessel.v)) * dt;
      const n = slices(dt, near);
      // A long frame is swept in slices along the ship's real path (last frame's pose to this one's); never in one go.
      let landed = false;
      for (let j = 0; j < n && !landed; j++) {
        const hs = dt / n;
        const tj = t - dt + (j + 1) * hs;
        landed = this.advance(b, B, hs, tj, low, maxSteps, focus, bodyPos);
        // Contact over this slice, with the ship where it was then (not only where it is now).
        if (!landed && vessel && end && prev && n > 1) {
          const at = shipBetween(prev, end, tj);
          const ves = { ...vessel, r: at.r, v: add(at.v, this.pushed) };
          this.sliceT = tj;
          this.sweep(b, ves, hs);
          this.sliceT = undefined;
          vessel.v = add(vessel.v, sub(ves.v, add(at.v, this.pushed)));
        }
      }
      if (landed) {
        this.list.splice(i, 1);
        continue;
      }
      const dist = vessel ? len(sub(b.r, vessel.r)) : 0;
      if (dist > (len(b.r) > low ? TRACK_DIST : CULL_DIST)) {
        this.remove(i);
        continue;
      }
      b.obj.visible = dist < HIDE_DIST;
      if (!b.obj.visible) continue;
      if (vessel && n === 1 && dt <= SLICE) this.sweep(b, vessel, dt);
      b.obj.position.copy(v3(sub(add(bodyPos, b.r), focus)));
      b.obj.quaternion.copy(b.q);
    }
  }

  /** Move one piece on by dt (to sim time tEnd); true if it reached the ground. */
  private advance(
    b: DBody,
    B: Body,
    dt: number,
    tEnd: number,
    low: number,
    maxSteps: number,
    focus: Vec3,
    bodyPos: Vec3,
  ): boolean {
    if (len(b.r) > low) {
      // Vacuum and well clear of the ground: exact two-body motion, free spin, any warp.
      ({ r: b.r, v: b.v } = propagate(b.r, b.v, dt, B.mu));
      this.spin(b, dt);
      b.age += dt;
      return false;
    }
    const n = Math.min(maxSteps, Math.max(1, Math.ceil(dt / 0.02)));
    const h = dt / n;
    for (let k = 0; k < n; k++) {
      this.step(b, B, h);
      if (this.ground(b, B, tEnd - dt + (k + 1) * h, focus, bodyPos))
        return true;
    }
    return false;
  }

  private spin(b: DBody, dt: number) {
    const wl = b.w.length();
    if (wl > 1e-6)
      b.q
        .premultiply(
          tq.setFromAxisAngle(tv.copy(b.w).divideScalar(wl), wl * dt),
        )
        .normalize();
  }

  /** One integration step: gravity, drag on the shown area (applied at the box centre), damping. */
  private step(b: DBody, B: Body, h: number) {
    const rl = len(b.r);
    let a = scale(b.r, -B.mu / (rl * rl * rl));
    const rho = density(B, rl - B.radius);
    if (rho > 0) {
      const va = sub(b.v, surfaceVelocity(B, b.r));
      const s = len(va);
      if (s > 1e-3) {
        tqi.copy(b.q).invert();
        const dl = v3(va, tv).divideScalar(s).applyQuaternion(tqi); // airflow direction, local
        const area =
          Math.abs(dl.x) * b.A.x +
          Math.abs(dl.y) * b.A.y +
          Math.abs(dl.z) * b.A.z;
        const F = 0.5 * rho * s * s * CD * area;
        a = add(a, scale(va, -Math.min(F / (b.m * s), 1 / h))); // long steps: drag may stop it, never reverse it
        // Torque: drag acts at the box centre, not the CoM (heavy end leads), plus rotational damping.
        const arm = tv2.copy(b.c).applyQuaternion(b.q);
        const Fw = v3(va, tv3).multiplyScalar(-F / s);
        const tau = arm.cross(Fw).applyQuaternion(tqi); // local
        const L = 2 * Math.max(b.h.x, b.h.y, b.h.z);
        if (b.shell) {
          // A curved shell is not a symmetric body: the flow pushes it about (it flutters and tumbles).
          const f = 0.04 * F * L;
          const a2 = b.age;
          tau.x += f * Math.sin(a2 * 0.9 + b.ph[0]);
          tau.y += f * Math.sin(a2 * 0.6 + b.ph[1]);
          tau.z += f * Math.sin(a2 * 1.3 + b.ph[2]);
        }
        const damp = 0.15 * rho * s * area * L * L;
        const wl = tv.copy(b.w).applyQuaternion(tqi);
        // Damping applied exactly (it is stiff for light shells: it must not reverse the spin).
        wl.x = (wl.x + (tau.x / b.I.x) * h) * Math.exp((-damp * h) / b.I.x);
        wl.y = (wl.y + (tau.y / b.I.y) * h) * Math.exp((-damp * h) / b.I.y);
        wl.z = (wl.z + (tau.z / b.I.z) * h) * Math.exp((-damp * h) / b.I.z);
        b.w.copy(wl.applyQuaternion(b.q));
      }
    }
    b.v = add(b.v, scale(a, h));
    b.r = add(b.r, scale(b.v, h));
    b.age += h;
    this.spin(b, h);
  }

  /** Touching the ground or sea: hand over to the wreck. Returns true if handed over. */
  private ground(
    b: DBody,
    B: Body,
    t: number,
    focus: Vec3,
    bodyPos: Vec3,
  ): boolean {
    const cw = add(b.r, arr(tv.copy(b.c).applyQuaternion(b.q)));
    // Higher than any ground: no terrain lookup (it is costly, and this runs every step).
    if (len(cw) - B.radius > (MAX_HEIGHT[B.id] ?? 10_000) + b.h.length())
      return false;
    const a = spin(B, t);
    const d = norm(atBody(B, t, cw));
    const up = v3(norm(cw), tv2);
    const ax = (x: number, y: number, z: number) =>
      Math.abs(tv3.set(x, y, z).applyQuaternion(b.q).dot(up));
    const support =
      ax(1, 0, 0) * b.h.x + ax(0, 1, 0) * b.h.y + ax(0, 0, 1) * b.h.z;
    const ground = groundHeight(B.id, d, B.radius);
    const gh = B.ocean ? Math.max(0, ground) : ground;
    if (len(cw) - B.radius - gh - support > 0) return false;
    const vRel = sub(b.v, surfaceVelocity(B, b.r));
    const speed = len(vRel);
    const air = !!B.atmosphere;
    // Wreck frame: planet-fixed, anchored at the ground point under the piece.
    const anchor = scale(d, B.radius + gh);
    const vFix = atBody(B, t, vRel);
    b.obj.visible = true; // it may have been out of sight
    b.obj.position.copy(v3(sub(add(bodyPos, b.r), focus)));
    b.obj.quaternion.copy(b.q);
    b.obj.updateMatrixWorld(true);
    const bodyRel = sub(bodyPos, focus);
    if (B.ocean && ground <= 0 && speed > 3) {
      const [, mid, long] = [b.h.x, b.h.y, b.h.z].sort((x, y) => x - y);
      this.splashes.add(B, anchor, Math.sqrt(mid * long), Math.min(speed, 60));
    }
    if (speed > BREAK_SPEED && b.fuel > 50) {
      // Propellant aboard: it bursts (fireball sized by what is left).
      this.wreck.explode(
        [...b.inner.children],
        anchor,
        vFix,
        true,
        b.fuel,
        air,
        B.id,
        B.radius,
        a,
        bodyRel,
        true,
      );
      b.obj.removeFromParent();
      freeObjects(b.obj); // (whatever the wreck didn't take of it)
    } else if (speed > BREAK_SPEED && b.inner.children.length > 1) {
      // Dry: it comes apart into its parts, which skid and tumble on, without fire.
      const w = new THREE.Vector3(...worldToFixed(B, [b.w.x, b.w.y, b.w.z], a));
      const keep = scale(vFix, 0.3);
      for (const o of [...b.inner.children]) {
        const kick = add(
          scale(
            [Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5],
            0.3 * speed,
          ),
          scale(d, Math.random() * 0.15 * speed),
        );
        const wo = w
          .clone()
          .add(
            tv
              .set(
                Math.random() - 0.5,
                Math.random() - 0.5,
                Math.random() - 0.5,
              )
              .multiplyScalar(4),
          );
        this.wreck.drop(
          o,
          add(keep, kick),
          wo,
          anchor,
          air,
          B.id,
          B.radius,
          a,
          bodyRel,
        );
      }
      b.obj.removeFromParent();
      freeObjects(b.obj);
    } else {
      const w = new THREE.Vector3(...worldToFixed(B, [b.w.x, b.w.y, b.w.z], a));
      this.wreck.drop(b.obj, vFix, w, anchor, air, B.id, B.radius, a, bodyRel);
    }
    return true;
  }

  /**
   * Contact over the whole frame, not just at its end: a fast piece (or a slow frame, or warp)
   * would pass through. Steps the relative straight-line motion back across the frame.
   */
  private sweep(b: DBody, ves: VesselPose, dt: number) {
    if (b.shell) return;
    const rel = sub(b.v, ves.v);
    const path = len(rel) * dt;
    if (path < 0.3) {
      this.contact(b, ves);
      return;
    }
    const size =
      ves.len / 2 +
      ves.radius +
      2 * Math.max(b.h.x, b.h.y, b.h.z) +
      b.c.length();
    if (len(sub(b.r, Debris.vCom(ves))) - path > size) {
      if (isClear(b, sub(b.r, Debris.vCom(ves)), Infinity)) b.clear = true;
      return; // can't have reached it
    }
    const end = b.r;
    const n = Math.min(400, Math.ceil(path / 0.2));
    for (let i = 1; i <= n; i++) {
      const left = (dt * (n - i)) / n;
      b.r = sub(end, scale(rel, left));
      if (this.contact(b, ves)) {
        b.r = add(b.r, scale(sub(b.v, ves.v), left));
        return;
      }
    }
    b.r = end;
  }

  /**
   * Contact with the vessel: both as capsules along their long axes. An approaching contact
   * bounces the piece off (restitution 0.3, with the spin the off-centre hit gives it). The
   * vessel is taken as immovable: the flight sim is not told.
   */
  private contact(b: DBody, ves: VesselPose): boolean {
    if (b.shell) return false;
    const hl = Math.max(b.h.x, b.h.y, b.h.z);
    const axis =
      b.h.y >= hl
        ? tv.set(0, 1, 0)
        : b.h.x >= hl
          ? tv.set(1, 0, 0)
          : tv.set(0, 0, 1);
    const rr = axis.y
      ? Math.max(b.h.x, b.h.z)
      : axis.x
        ? Math.max(b.h.y, b.h.z)
        : Math.max(b.h.x, b.h.y);
    const half = Math.max(0, hl - rr);
    axis.applyQuaternion(b.q);
    const cw = add(b.r, arr(tv2.copy(b.c).applyQuaternion(b.q)));
    const p0 = add(cw, scale(arr(axis), -half));
    const p1 = add(cw, scale(arr(axis), half));
    const rv = Math.min(ves.radius, ves.len / 2);
    const q0 = add(ves.r, scale(ves.nose, rv));
    const q1 = add(ves.r, scale(ves.nose, Math.max(rv, ves.len - rv)));
    const [s, u] = segSeg(p0, p1, q0, q1);
    const pd = add(p0, scale(sub(p1, p0), s));
    const pv = add(q0, scale(sub(q1, q0), u));
    const dv = sub(pd, pv);
    const dist = len(dv);
    if (dist >= rr + rv) {
      if (isClear(b, sub(b.r, Debris.vCom(ves)), dist - rr - rv))
        b.clear = true;
      return false;
    }
    // Deep overlap (an interstage shroud round the upper engine): the closest-point normal is
    // meaningless there, so push apart centre from centre.
    const n =
      dist > 0.25 * (rr + rv)
        ? scale(dv, 1 / dist)
        : norm(sub(cw, add(ves.r, scale(ves.nose, ves.len / 2))));
    const contactPt = sub(pd, scale(n, rr));
    const arm = v3(sub(contactPt, b.r), tv2);
    const vPt = add(b.v, arr(tv3.copy(b.w).cross(arm)));
    const vn = dot(sub(vPt, ves.v), n);
    if (vn >= 0) return false; // separating (as at the moment of staging)
    // Two-body impulse with both rotational inertias (the vessel's spin from the sim is ignored).
    tqi.copy(b.q).invert();
    const rn = tv3.copy(arm).cross(v3(n, tv)).applyQuaternion(tqi);
    const [It, Ir] = Debris.vInertia(ves);
    const vrn = Debris.toBody(ves, sub(contactPt, Debris.vCom(ves))).cross(
      Debris.toBody(ves, n),
    );
    const k =
      1 / b.m +
      (rn.x * rn.x) / b.I.x +
      (rn.y * rn.y) / b.I.y +
      (rn.z * rn.z) / b.I.z +
      1 / Math.max(1, ves.mass) +
      (vrn.x * vrn.x + vrn.z * vrn.z) / It +
      (vrn.y * vrn.y) / Ir;
    const j = (-(1 + RESTITUTION) * vn) / k;
    b.v = add(b.v, scale(n, j / b.m));
    rn.set(
      (rn.x * j) / b.I.x,
      (rn.y * j) / b.I.y,
      (rn.z * j) / b.I.z,
    ).applyQuaternion(b.q);
    b.w.add(rn);
    b.r = add(b.r, scale(n, Math.min(0.05, (rr + rv - dist) * 0.5))); // ease out of the overlap
    this.push(ves, scale(n, -j), contactPt);
    // Damage by the energy of the collision (½·m_eff·v²), once per contact.
    const E = (0.5 * vn * vn) / k;
    this.hit.speed = Math.max(this.hit.speed, -vn);
    if (E < HIT_DAMAGE || b.age - b.hitAge < 0.5 || guarded(b)) return true;
    b.hitAge = b.age;
    if (E >= HIT_DESTROY) {
      this.hit.destroy = true;
      return true;
    }
    const p = this.nearestTearable(ves, contactPt);
    if (p < 0) {
      this.hit.dent = true;
      return true;
    }
    // The sim tears it off and owns the piece (it comes back in a snapshot: drawLoose).
    if (ves.view.torn.has(p)) {
      this.hit.dent = true;
      return true;
    }
    this.hit.lost.push(p);
    return true;
  }

  private loose = new Map<number, THREE.Group>();
  private looseAt = new Map<number, { p: Piece; t: number }>();
  private seen: Snapshot | null = null;
  /** What the snapshots since the last drawn frame said about loose pieces: a piece's last word, and who is gone. A frame can span several snapshots, and a sleep or a going is said only once. */
  private inbox: {
    pieces: Map<number, { p: Piece; t: number }>;
    gone: { id: number; chaff: boolean; last?: Piece }[];
    t: number;
  } = { pieces: new Map(), gone: [], t: 0 };

  /** Take what a snapshot says of loose pieces (main calls this for every one that arrives; drawLoose draws from it). */
  note(snap: Snapshot) {
    if (this.seen === snap) return;
    this.seen = snap;
    const box = this.inbox;
    box.t = snap.t;
    for (const g of snap.gone ?? []) {
      box.pieces.delete(g.id);
      box.gone.push(g);
    }
    for (const p of snap.pieces ?? []) box.pieces.set(p.id, { p, t: snap.t });
  }

  /** Put a loose piece's group where the sim has it at time t: on its way (r, v, w from the snapshot at `from`), or lying and turning with the planet. */
  private place(
    obj: THREE.Group,
    p: Piece,
    B: Body,
    t: number,
    from: number,
    focus: Vec3,
    bodyPos: Vec3,
  ) {
    let at = p.r;
    if (p.asleep && p.pf && p.qpf) {
      at = atWorld(B, t, p.pf);
      const f = qAtWorld(B, t);
      obj.quaternion
        .set(f[0], f[1], f[2], f[3])
        .multiply(tq.set(p.qpf[0], p.qpf[1], p.qpf[2], p.qpf[3]));
    } else {
      const dt = Math.max(0, Math.min(2, t - from));
      if (dt > 0) at = propagate(p.r, p.v, dt, B.mu).r;
      obj.quaternion.set(p.q[0], p.q[1], p.q[2], p.q[3]);
      const wl = len(p.w);
      if (wl * dt > 1e-9)
        obj.quaternion.premultiply(
          tq.setFromAxisAngle(
            tv.set(p.w[0], p.w[1], p.w[2]).divideScalar(wl),
            wl * dt,
          ),
        );
    }
    obj.position.copy(v3(sub(add(bodyPos, at), focus)));
    obj.visible = obj.position.length() < 20_000;
  }

  /** A piece the sim has turned to chaff: it bursts into bits (chaff.ts). False: there is none here, so it goes as a retired one does. */
  private shatter(
    obj: THREE.Group,
    last: Piece,
    B: Body,
    t: number,
    focus: Vec3,
    bodyPos: Vec3,
  ): boolean {
    if (!this.chaff.ready) return false;
    if (obj.visible) {
      const origin = sub(focus, bodyPos);
      // Where it is drawn: a piece that lay asleep has turned with the planet since it was last told of.
      const at = add(origin, arr(obj.position));
      const v = last.asleep ? surfaceVelocity(B, at) : last.v;
      const n = Math.min(Q().chaff / 2, 30 + last.mass * 0.6, 400);
      this.chaff.burst(B, t, sourcesOf(obj), origin, v, n, 4);
    }
    obj.removeFromParent();
    freeObjects(obj);
    return true;
  }

  /** A piece the sim has retired (or turned to chaff where there is no compute): the picture lies on the ground a while and fades (Wreck.drop). */
  private handOff(
    obj: THREE.Group,
    last: Piece,
    B: Body,
    t: number,
    focus: Vec3,
    bodyPos: Vec3,
  ) {
    const a = spin(B, t);
    const d = norm(atBody(B, t, last.r));
    const ground = groundHeight(B.id, d, B.radius);
    const anchor = scale(
      d,
      B.radius + (B.ocean ? Math.max(0, ground) : ground),
    );
    const vFix = atBody(B, t, sub(last.v, surfaceVelocity(B, last.r)));
    const w = new THREE.Vector3(...worldToFixed(B, last.w, a));
    obj.updateMatrixWorld(true);
    this.wreck.drop(
      obj,
      vFix,
      w,
      anchor,
      !!B.atmosphere,
      B.id,
      B.radius,
      a,
      sub(bodyPos, focus),
    );
  }

  /** The sim's loose pieces (collide-everything-plan.md): made once from the flown ship's part meshes, placed each frame, handed to the wreck when gone. */
  drawLoose(
    snap: Snapshot,
    view: RocketView,
    B: Body,
    t: number,
    focus: Vec3,
    bodyPos: Vec3,
  ) {
    if (snap.body !== B.id) return;
    const make = (p: Piece) => {
      const obj = new THREE.Group();
      const inner = new THREE.Group();
      inner.position.set(-p.mid[0], -p.mid[1], -p.mid[2]);
      for (const i of p.parts) {
        const o = view.tearOff(i);
        if (o) inner.add(o);
      }
      obj.add(inner);
      this.group.add(obj);
      return obj;
    };
    this.note(snap); // (the latest one, if main did not hand it over already)
    const gone = this.inbox.gone;
    this.inbox.gone = [];
    for (const g of gone) {
      const obj = this.loose.get(g.id) ?? (g.last && make(g.last));
      this.loose.delete(g.id);
      this.looseAt.delete(g.id);
      if (!obj) continue;
      const last = g.last;
      if (!last) {
        obj.removeFromParent();
        freeObjects(obj);
      } else {
        this.place(obj, last, B, t, this.inbox.t, focus, bodyPos);
        if (!g.chaff || !this.shatter(obj, last, B, t, focus, bodyPos))
          this.handOff(obj, last, B, t, focus, bodyPos);
      }
    }
    for (const [id, at] of this.inbox.pieces) {
      if (!this.loose.has(id)) this.loose.set(id, make(at.p));
      this.looseAt.set(id, at);
    }
    this.inbox.pieces.clear();
    for (const [id, obj] of this.loose) {
      const at = this.looseAt.get(id);
      if (at) this.place(obj, at.p, B, t, at.t, focus, bodyPos);
    }
  }

  /** A part comes off a ship the sim does not hold loose pieces for (an idle one) and flies on by itself. False: it was gone already. */
  tear(ves: VesselPose, p: number, kick: Vec3 = [0, 0, 0]): boolean {
    const o = ves.view.tearOff(p);
    if (!o) return false;
    const d = partDef(ves.c.parts[p].def);
    const pos = ves.c.parts[p].pos;
    const com = new THREE.Vector3(pos[0], pos[1] + d.h / 2, pos[2]);
    const inner = new THREE.Group();
    const obj = new THREE.Group();
    inner.add(o);
    const box = craftBox(inner);
    const size = box.getSize(new THREE.Vector3());
    const cc = box.getCenter(new THREE.Vector3()).sub(com);
    inner.position.copy(com).negate();
    obj.add(inner);
    this.group.add(obj);
    const qv = new THREE.Quaternion(ves.q[0], ves.q[1], ves.q[2], ves.q[3]);
    const at = add(
      ves.r,
      arr(
        tv
          .copy(com)
          .setY(com.y - ves.base)
          .applyQuaternion(qv),
      ),
    );
    const w = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() - 0.5,
      Math.random() - 0.5,
    ).multiplyScalar(3);
    this.add(
      obj,
      inner,
      at,
      add(
        add(ves.v, kick),
        scale(norm(sub(at, Debris.vCom(ves))), 1 + Math.random()),
      ),
      qv,
      w,
      Math.max(5, d.mass),
      0,
      size,
      cc,
      false,
    );
    const nt = this.list[this.list.length - 1];
    nt.hitAge = 0; // not at once into the ship it came from
    nt.born = this.sliceT; // torn mid-frame: moved on from then at the next update
    return true;
  }

  /** The tearable part (attached, not yet gone) nearest a world point, within reach; -1 if none. */
  private nearestTearable(ves: VesselPose, p: Vec3): number {
    const lp = Debris.toBody(ves, sub(p, ves.r));
    lp.y += ves.base;
    let best = -1;
    let bd = Infinity;
    ves.c.parts.forEach((cp, i) => {
      const d = partDef(cp.def);
      if (!TEARABLE.has(d.kind) || !attachedAt(ves.c, cp.seg, ves.k)) return;
      const dist =
        lp.distanceTo(tv.set(cp.pos[0], cp.pos[1] + d.h / 2, cp.pos[2])) -
        Math.max(d.h / 2, d.rTop, d.rBot);
      if (dist < TEAR_REACH && dist < bd) {
        bd = dist;
        best = i;
      }
    });
    return best;
  }

  private remove(i: number) {
    const { obj } = this.list[i];
    obj.removeFromParent();
    freeObjects(obj);
    this.list.splice(i, 1);
  }

  /** Geometry is the vessel view's (shared): nothing to dispose here. */
  clear() {
    this.chaff.clear();
    this.frame = null;
    for (const o of this.loose.values()) o.removeFromParent();
    freeObjects(...this.loose.values());
    this.loose.clear();
    this.looseAt.clear();
    this.inbox = { pieces: new Map(), gone: [], t: 0 };
    this.seen = null;
    for (const b of this.list) b.obj.removeFromParent();
    freeObjects(...this.list.map((b) => b.obj));
    this.list = [];
    this.hit = Debris.noHit();
    this.bodyId = -1;
    this.tLast = NaN;
  }
}
