import type { Splashes } from "./splash";
import { freeObjects } from "./free";
import * as THREE from "three/webgpu";
import { Q } from "../quality";
import type { Body } from "../sim/bodies";
import { dragOf } from "../sim/aero";
import { density, spin, surfaceVelocity } from "../sim/bodies";
import { propagate } from "../sim/kepler";
import { Quat, Vec3, add, dot, len, norm, scale, sub } from "../sim/vec";
import { MAX_HEIGHT, groundHeight } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import { rcsCap } from "../vessel/dock";
import { settle } from "../vessel/tanks";
import { Compiled, attachedAt, orient } from "../vessel/craft";
import { G0 } from "../config";
import { LITTLE, airAt, charge } from "../sim/boom";
import type { Blow } from "../terrain/impacts";
import { flameOf, SPREAD, TAKEN } from "../sim/engineHeat";
import { FUMES, skinAfter, T_AMBIENT } from "../sim/limits";
import { keep, shells, weigh } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import type { HitMsg, Piece, Snapshot } from "../sim/protocol";
import type { RocketView } from "./rocket";
import type { Wreck } from "./wreck";
import { Chaff, sourcesOf, type Source } from "./chaff";
import { atBody, atWorld, qAtWorld, worldToFixed } from "../sim/axis";

/**
 * What is loose about the ship flown and is for show only (the flight sim never sees it): fairing halves, what a stage
 * drops that weighs under 5 kg, parts off a ship nobody flies, and chaff. Stages and boosters are ships in the sim
 * (vessel/shed.ts, live.loose), which strike as any ship does. Each thing here is a rigid box about its centre of mass
 * in the body-centred inertial frame: gravity, drag on the area it shows the airflow, aerodynamic damping, a spring
 * push and tip-off at separation, and on reaching the ground it is handed to a Wreck (gently: lands and topples; hard:
 * breaks up). It passes through the vessel. Culled once far from it.
 *
 * The vessel feels only the springs' reaction at staging (a ship piece's too: recoil), gathered into one HitMsg a
 * frame for the sim.
 */

/** Spring push at separation, m/s: along the axis for a stage, outward for boosters and fairings (and along the point for what leaves a sideways one). */
const PUSH_AXIAL = 1.0;
const PUSH_RADIAL = 1.5;
const PUSH_FAIRING = 2.5;
/** m/s apart at the most, however hard a part says its decoupler shoves: more would be a blow, not a spring. */
const PUSH_MOST = 20;
/** K at which a dropped piece in the ship's flame burns up: what a plain hull takes. */
const BURNS = 1300;
/** m/s a rocket's exhaust leaves at, for the power in a flame where only its thrust is known here. */
const EXHAUST = 3000;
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
interface DBody {
  obj: THREE.Group; // pose: centre of mass
  inner: THREE.Group; // parts, offset by −CoM
  r: Vec3;
  v: Vec3; // body-relative inertial, m, m/s
  q: THREE.Quaternion; // world (inertial) attitude
  w: THREE.Vector3; // rad/s, world axes
  m: number;
  /** What of its propellant goes off, as kg of Kerolox (charge() in sim/boom.ts). */
  charge: number;
  I: THREE.Vector3; // principal moments (local axes), kg·m²
  h: THREE.Vector3; // box half-extents, local
  c: THREE.Vector3; // box centre relative to CoM, local
  A: THREE.Vector3; // projected area facing each local axis, m²
  shell: boolean; // fairing half
  ph: [number, number, number]; // flutter phases
  age: number; // s since separation
  born?: number; // sim time of its state when spawned this frame (not yet advanced)
  /** K, while the ship's flame has warmed it (scorched). */
  hot?: number;
  /** Motors that fire as it is dropped (EngineSpec.onDrop): N in its own axes, where from its CoM, and for how many s. */
  motors?: { F: THREE.Vector3; at: THREE.Vector3; s: number }[];
}

/**
 * The vessel for reactions and its flame: r the bottom of the stack (craft height base), nose,
 * length and radius of the stack, velocity, attitude and mass; view, c, k its parts.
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
  /** N its engines push with now, where that is a flame's (not a jet's or a propeller's): dropped pieces in it burn. */
  flame?: number;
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

  /** The last snapshot of the stage before this one. */
  private before: Snapshot | null = null;
  /** How full of monopropellant the ship was when event k let go: what is left has the same share, if it has room for any; else as it was seen before; else as launched, full. */
  private monoAt(
    c: Compiled,
    k: number,
    gone: (i: number) => boolean,
    now: Pick<Snapshot, "mono" | "stageIdx" | "gen">,
  ) {
    const b = this.before;
    const was = b?.gen === now.gen && b.stageIdx <= k ? b : null;
    for (const s of [now, was]) {
      const room =
        s &&
        rcsCap(c, (i) => !gone(i) && attachedAt(c, c.parts[i].seg, s.stageIdx));
      if (room) return Math.min(1, s.mono / room);
    }
    return 1;
  }
  /**
   * The segments `segs`, which stage event k has just dropped, become free bodies. r, v, q: the
   * vessel this frame (r at craft height `base`, the new stack bottom); prop: kg per pool.
   */
  separate(
    view: RocketView,
    c: Compiled,
    k: number,
    segs: number[],
    B: Body,
    t: number,
    r: Vec3,
    v: Vec3,
    q: Quat,
    base: number,
    now: Pick<
      Snapshot,
      "prop" | "tank" | "inv" | "worn" | "mono" | "stageIdx" | "gen"
    >,
    ves: VesselPose | null,
  ) {
    const { prop } = now;
    if (B.id !== this.bodyId) this.clear();
    this.bodyId = B.id;
    if (isNaN(this.tLast)) this.tLast = t;
    const qv = new THREE.Quaternion(q[0], q[1], q[2], q[3]);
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

    // (what stayed is as full of monopropellant as what goes; crates count as left behind)
    const gone = (i: number) => view.torn.has(i);
    const kept = keep(
      c,
      (i) => segs.includes(c.parts[i].seg) && !gone(i),
      now.inv,
    );
    weigh(kept, settle(c, prop, now.tank, gone), {
      rcsProp: kept.room * this.monoAt(c, k, gone, now),
      worn: now.worn,
    });
    const { parts } = kept;
    for (const u of units) {
      // Mass and centre of mass from the parts.
      let m = 0;
      const com = new THREE.Vector3();
      if (u.shell) {
        m = Math.max(5, u.dry);
        u.box.getCenter(com).multiplyScalar(m);
      }
      for (const s of u.segs) {
        const w = massProps([
          ...parts.flatMap((x) => (c.parts[x.part].seg === s ? [x.at] : [])),
          ...shells(c, (seg) => seg === s),
        ]);
        com.addScaledVector(v3(w.com, tv), w.m);
        m += w.m;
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
      // A decoupler that says how hard it shoves: that impulse on both sides sets them this far apart.
      const shove = u.segs.length
        ? c.segments[Math.min(...u.segs)].shove
        : undefined;
      if (shove !== undefined)
        dv = Math.min(PUSH_MOST, shove * (1 / m + (ves ? 1 / ves.mass : 0)));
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
        charge(c, prop, (s) => u.segs.includes(s), [...view.torn]),
        size,
        cc.clone().sub(com),
        u.shell,
      );
      const nb = this.list[this.list.length - 1];
      nb.born = t; // already at time t: no step from the last frame
      const motors = u.segs.flatMap((s) =>
        c.parts.flatMap((p, i) => {
          const d = partDef(p.def);
          const e = d.engine;
          if (p.seg !== s || !e?.onDrop || !(e.thrustVac > 0)) return [];
          const F =
            e.thrustVac * (c.engines.find((x) => x.part === i)?.limit ?? 1);
          return {
            F: v3(orient(p, [0, 1, 0])).multiplyScalar(F),
            at: v3(p.pos).sub(com),
            s: (d.prop * e.ispVac * G0) / F,
          };
        }),
      );
      if (motors.length) nb.motors = motors;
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
    charge: number,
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
      charge,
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
  /** The spring's reaction on the vessel from a piece that is a ship: J N·s, at `arm` from its middle (inertial). */
  recoil(ves: VesselPose, J: Vec3, arm: Vec3) {
    this.push(ves, J, add(Debris.vCom(ves), arm));
  }
  /** Impulse J (N·s, inertial) on the vessel at world point p: linear and angular. */
  private push(ves: VesselPose, J: Vec3, p: Vec3) {
    const M = Math.max(1, ves.mass);
    const [It, Ir] = Debris.vInertia(ves);
    const dv = scale(J, 1 / M);
    this.hit.dv = add(this.hit.dv, dv);
    ves.v = add(ves.v, dv);
    const tau = Debris.toBody(ves, sub(p, Debris.vCom(ves))).cross(
      Debris.toBody(ves, J),
    );
    this.hit.dw = add(this.hit.dw, [tau.x / It, tau.y / Ir, tau.z / It]);
  }

  /**
   * Advance to sim time t and place everything (focus: the world point drawn at the origin).
   * vessel: for its flame and how far off a piece is (null: none). Hands landed pieces to the wreck.
   */
  update(
    t: number,
    B: Body,
    focus: Vec3,
    bodyPos: Vec3,
    vessel: VesselPose | null,
    hidden: boolean,
  ) {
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
      const landed = this.advance(b, B, dt, t, low, maxSteps, focus, bodyPos);
      if (landed) {
        this.list.splice(i, 1);
        continue;
      }
      if (vessel && this.scorched(b, vessel, B, t, dt, focus, bodyPos)) {
        this.remove(i);
        continue;
      }
      const dist = vessel ? len(sub(b.r, vessel.r)) : 0;
      if (dist > (len(b.r) > low ? TRACK_DIST : CULL_DIST)) {
        this.remove(i);
        continue;
      }
      b.obj.visible = dist < HIDE_DIST;
      if (!b.obj.visible) continue;
      b.obj.position.copy(v3(sub(add(bodyPos, b.r), focus)));
      b.obj.quaternion.copy(b.q);
    }
  }

  /**
   * The ship's flame on a dropped piece (sim/engineHeat.ts has the ship's own parts and other ships): in it, the piece heats
   * as a skin does, and past what a hull takes it is gone in bits. One flame for the ship, from the bottom of its stack, by
   * all its thrust. True: it has burned up, and is to be taken away.
   */
  private scorched(
    b: DBody,
    ves: VesselPose,
    B: Body,
    t: number,
    dt: number,
    focus: Vec3,
    bodyPos: Vec3,
  ): boolean {
    const F = ves.flame ?? 0;
    if (!(F > 0) && b.hot === undefined) return false;
    if (!(dt > 0) || dt > 5) {
      b.hot = undefined; // (a long step: it has gone cold)
      return false;
    }
    let q = 0;
    if (F > 0) {
      const far = flameOf({ thrustVac: F });
      const back = arr(tv.set(0, -1, 0).applyQuaternion(tq.set(...ves.q)));
      const to = sub(b.r, ves.r);
      const along = dot(to, back);
      const wide = 0.6 * ves.radius + SPREAD * Math.max(0, along);
      if (
        along > 0 &&
        along < far &&
        len(sub(to, scale(back, along))) < wide + Math.max(b.h.x, b.h.y, b.h.z)
      )
        q =
          ((0.5 * F * EXHAUST * TAKEN) / (Math.PI * wide * wide)) *
          (1 - along / far);
    }
    b.hot = skinAfter(b.hot ?? T_AMBIENT, q, Infinity, dt);
    if (!q && b.hot < T_AMBIENT + 5) b.hot = undefined;
    if (!(b.hot! >= BURNS)) return false;
    if (this.chaff.ready && b.obj.visible) {
      b.obj.position.copy(v3(sub(add(bodyPos, b.r), focus)));
      b.obj.quaternion.copy(b.q);
      this.chaff.burst(
        B,
        t,
        sourcesOf(b.obj),
        sub(focus, bodyPos),
        b.v,
        Math.min(Q().chaff / 2, 30 + b.m * 0.6, 400),
        4,
      );
    }
    return true;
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
        const F = dragOf(B, rl - B.radius, s, CD * area, null, { rho }) * s;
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
    for (const k of b.motors ?? []) {
      // (a step that runs past its burning out gets only what was left of it)
      const on = Math.min(h, k.s - b.age);
      if (on <= 0) continue;
      a = add(a, scale(arr(tv.copy(k.F).applyQuaternion(b.q)), on / (h * b.m)));
      const tau = tv2.copy(k.at).cross(k.F); // local
      tqi.copy(b.q).invert();
      const wl = tv.copy(b.w).applyQuaternion(tqi);
      wl.x += (tau.x / b.I.x) * on;
      wl.y += (tau.y / b.I.y) * on;
      wl.z += (tau.z / b.I.z) * on;
      b.w.copy(wl.applyQuaternion(b.q));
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
    // Wreck frame: planet-fixed, anchored at the ground point under the piece.
    const anchor = scale(d, B.radius + gh);
    const air = airAt(B, anchor);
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
    if (speed > BREAK_SPEED) {
      const to = tv3.set(...vRel).applyQuaternion(tq.copy(b.q).invert());
      const face =
        (Math.abs(to.x) * b.A.x +
          Math.abs(to.y) * b.A.y +
          Math.abs(to.z) * b.A.z) /
        speed;
      this.strikes(B, anchor, vFix, {
        mass: b.m,
        charge: b.charge,
        face,
      });
    }
    if (speed > BREAK_SPEED && b.charge > FUMES) {
      // Propellant aboard: it bursts (fireball sized by what of it goes off).
      this.wreck.explode(
        [...b.inner.children],
        anchor,
        vFix,
        true,
        b.charge,
        air,
        B.id,
        B.radius,
        t,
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
          t,
          bodyRel,
        );
      }
      b.obj.removeFromParent();
      freeObjects(b.obj);
    } else {
      const w = new THREE.Vector3(...worldToFixed(B, [b.w.x, b.w.y, b.w.z], a));
      this.wreck.drop(b.obj, vFix, w, anchor, air, B.id, B.radius, t, bodyRel);
    }
    return true;
  }

  private loose = new Map<number, THREE.Group>();
  private looseAt = new Map<number, { p: Piece; t: number }>();
  private seen: Snapshot | null = null;
  /** What the snapshots since the last drawn frame said about loose pieces: a piece's last word, and who is gone. A frame can span several snapshots, and a sleep or a going is said only once. */
  private inbox: {
    pieces: Map<number, { p: Piece; t: number }>;
    gone: NonNullable<Snapshot["gone"]>;
    t: number;
  } = { pieces: new Map(), gone: [], t: 0 };

  /** Take what a snapshot says of loose pieces (main calls this for every one that arrives; drawLoose draws from it). */
  note(snap: Snapshot) {
    if (this.seen === snap) return;
    if (this.seen && this.seen.stageIdx !== snap.stageIdx)
      this.before = this.seen;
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
      airAt(B, anchor),
      B.id,
      B.radius,
      t,
      sub(bodyPos, focus),
    );
  }

  /** Debris that the caps take away near by, as drawn (its parts): it goes in bits. v: body-relative inertial. */
  scrap(body: number, parts: THREE.Object3D[], v: Vec3, kg: number) {
    const f = this.frame;
    if (f?.B.id !== body || !this.chaff.ready || !parts.length) return;
    const n = Math.min(Q().chaff / 2, 30 + kg * 0.6, 400);
    const from = parts.flatMap((o) => sourcesOf(o));
    this.chaff.burst(f.B, f.t, from, sub(f.focus, f.bodyPos), v, n, 4);
  }

  /** A piece that went off: a fireball sized by what was in it, up to a little one (kg). Where, planet-fixed, for what follows of it (app/solid.ts goUp). */
  private pop(
    obj: THREE.Group,
    last: Piece,
    kg: number,
    B: Body,
    t: number,
    bodyPos: Vec3,
    focus: Vec3,
  ) {
    const fuel = Math.min(kg, LITTLE);
    // (where it is drawn: as place has it)
    const late = last.asleep ? 0 : Math.max(0, Math.min(2, t - this.inbox.t));
    const { r, v } = propagate(last.r, last.v, late, B.mu);
    const at = atBody(B, t, r);
    const bodyRel = sub(bodyPos, focus);
    obj.updateMatrixWorld(true);
    this.wreck.explode(
      [...obj.children[0].children],
      at,
      atBody(B, t, sub(v, surfaceVelocity(B, r))),
      false,
      fuel,
      airAt(B, r),
      B.id,
      B.radius,
      t,
      bodyRel,
      true,
    );
    obj.removeFromParent();
    freeObjects(obj);
    return { at, kg: fuel };
  }

  /** One of them came down hard. at, v: planet-fixed. */
  strikes: (B: Body, at: Vec3, v: Vec3, what: Blow) => void = () => {};

  /** The sim's loose pieces (collide-everything-plan.md): made once from the flown ship's part meshes, placed each frame, handed to the wreck when gone. Returns those that went off just now. */
  drawLoose(
    snap: Snapshot,
    view: RocketView,
    B: Body,
    t: number,
    focus: Vec3,
    bodyPos: Vec3,
  ) {
    const booms: { at: Vec3; kg: number }[] = [];
    if (snap.body !== B.id) return booms;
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
        if (g.bang)
          booms.push(this.pop(obj, last, g.bang, B, t, bodyPos, focus));
        else if (!g.chaff || !this.shatter(obj, last, B, t, focus, bodyPos))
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
    return booms;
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
    const out = sub(at, Debris.vCom(ves)); // (none, if it is all there is of the ship)
    this.add(
      obj,
      inner,
      at,
      add(
        add(ves.v, kick),
        scale(out, (1 + Math.random()) / Math.max(1e-6, len(out))),
      ),
      qv,
      w,
      Math.max(5, d.mass),
      0,
      size,
      cc,
      false,
    );
    return true;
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
    this.seen = this.before = null;
    for (const b of this.list) b.obj.removeFromParent();
    freeObjects(...this.list.map((b) => b.obj));
    this.list = [];
    this.hit = Debris.noHit();
    this.bodyId = -1;
    this.tLast = NaN;
  }
}
