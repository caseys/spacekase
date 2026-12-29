import * as THREE from "three/webgpu";
import { modulePose } from "../modules";
import type { FlightSave } from "../sim/protocol";
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { freeObjects } from "./free";
import { fxMaterial, toFx } from "./fx";
import { poseModel, restWheel } from "./models";
import { wornBy } from "./paints";
import { buildPart } from "./partmesh";
import { claimPoint } from "./sharedLights";

/** The welding tool's work on screen: the beam and its sparks, what it points at lit up, and what it holds. */
export const BEAM = {
  cut: 0xff5a3c,
  hold: 0x59d2ff,
  weld: 0xffc46a,
  no: 0xff3b30,
  ok: 0x5dff9b,
} as const;
const SPARKS = 36;

export class WeldView {
  readonly group = new THREE.Group();
  private readonly core: THREE.Mesh;
  private readonly glow: THREE.Mesh;
  private readonly sparks: THREE.InstancedMesh;
  private readonly bits = Array.from({ length: SPARKS }, () => ({
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    life: 0,
  }));
  private next = 0;
  private readonly tint = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
  });
  private readonly beamMat = fxMaterial(
    new THREE.MeshBasicMaterial({ opacity: 0.9 }),
    "add",
  );
  private readonly glowMat = fxMaterial(
    new THREE.MeshBasicMaterial({ opacity: 0.22 }),
    "add",
  );
  private readonly sparkMat = fxMaterial(
    new THREE.MeshBasicMaterial({ color: 0xffd9a0 }),
    "add",
  );
  private lit: {
    of: THREE.Object3D[];
    shells: { o: THREE.Mesh; from: THREE.Object3D }[];
  } | null = null;
  private copies: THREE.Group[] = [];
  private fresh = false;

  constructor() {
    const tube = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(
      0,
      0.5,
      0,
    );
    this.core = new THREE.Mesh(tube, this.beamMat);
    this.glow = new THREE.Mesh(tube, this.glowMat);
    this.sparks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      this.sparkMat,
      SPARKS,
    );
    for (const o of [this.core, this.glow, this.sparks]) {
      o.frustumCulled = false;
      o.visible = false;
      toFx(o);
      this.group.add(o);
    }
  }

  /** Light up these parts (null: none). */
  light(of: THREE.Object3D[] | null, color: number) {
    if (
      of &&
      of.length === this.lit?.of.length &&
      of.every((o, i) => o === this.lit!.of[i])
    ) {
      this.tint.color.setHex(color);
      return;
    }
    if (this.lit) {
      const old = this.lit.shells.map((s) => s.o);
      old.forEach((o) => o.removeFromParent());
      freeObjects(...old);
      this.lit = null;
    }
    if (!of?.length) return;
    this.tint.color.setHex(color);
    this.lit = { of: [...of], shells: of.flatMap((o) => this.shellsOf(o)) };
    for (const s of this.lit.shells) this.group.add(s.o);
  }
  private shellsOf(root: THREE.Object3D) {
    const out: { o: THREE.Mesh; from: THREE.Object3D }[] = [];
    root.traverseVisible((m) => {
      if (
        !(m as THREE.Mesh).isMesh ||
        (m as THREE.InstancedMesh).isInstancedMesh ||
        ((m as THREE.Mesh).material as THREE.Material).transparent
      ) {
        return;
      }
      const o = new THREE.Mesh((m as THREE.Mesh).geometry, this.tint);
      o.matrixAutoUpdate = false;
      o.frustumCulled = false;
      out.push({ o, from: m });
    });
    return out;
  }

  /** What is in the beam: one group for each copy, about its first part. Null: nothing. */
  hold(
    c: Compiled | null,
    s?: Pick<FlightSave, "mods" | "lost">,
    heads: Set<number>[] = [],
  ) {
    this.light(null, 0);
    const old = this.copies;
    for (const g of old) {
      g.removeFromParent();
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    if (old.length) freeObjects(...old);
    this.copies = [];
    if (!c) return;
    this.fresh = true;
    const wears = wornBy(c);
    for (const set of heads) {
      const g = new THREE.Group();
      const zero = c.parts[[...set][0]].pos;
      for (const i of set) {
        if (s?.lost.includes(i)) continue;
        const p = c.parts[i];
        const d = partDef(p.def);
        const m = buildPart(d, wears(p), p);
        restWheel(m, p);
        m.position.set(
          p.pos[0] - zero[0],
          p.pos[1] - zero[1],
          p.pos[2] - zero[2],
        );
        m.rotation.set(p.pitch, p.rot, p.roll, "YXZ");
        if (s?.mods?.[i]) poseModel(m, modulePose(d, s.mods[i]));
        g.add(m);
      }
      new THREE.Box3()
        .setFromObject(g)
        .getCenter((g.userData.centre = new THREE.Vector3()));
      this.copies.push(g);
      this.group.add(g);
    }
  }
  /** Where the copies are to be (relative to the view's centre); they glide there. */
  put(
    at: { p: THREE.Vector3; q: THREE.Quaternion }[],
    dt: number,
    color: number | null,
  ) {
    const k = this.fresh ? 1 : 1 - Math.exp(-dt * 16);
    this.fresh = false;
    this.copies.forEach((g, i) => {
      if (!at[i]) return;
      g.position.lerp(at[i].p, k);
      g.quaternion.slerp(at[i].q, k);
    });
    this.light(color === null ? null : this.copies, color ?? 0);
  }
  /** What the beam holds on to: the middle of them all, or of the first. */
  middle(all: boolean) {
    const v = new THREE.Vector3();
    const of = all ? this.copies : this.copies.slice(0, 1);
    for (const g of of) {
      v.add(
        (g.userData.centre as THREE.Vector3)
          .clone()
          .applyQuaternion(g.quaternion)
          .add(g.position),
      );
    }
    return v.divideScalar(Math.max(1, of.length));
  }

  /** The beam this frame. work: it cuts or welds, with sparks. Null: off. */
  beam(
    b: {
      from: THREE.Vector3;
      to: THREE.Vector3;
      color: number;
      work: boolean;
    } | null,
    dt: number,
  ) {
    for (const s of this.lit?.shells ?? []) {
      s.from.updateWorldMatrix(true, false);
      s.o.matrix.copy(s.from.matrixWorld);
      s.o.matrixWorldNeedsUpdate = true;
    }
    this.core.visible = this.glow.visible = !!b;
    if (b) {
      const d = b.to.clone().sub(b.from);
      const l = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        d.divideScalar(Math.max(l, 1e-6)),
      );
      const flick = 0.85 + 0.3 * Math.random();
      const r = b.work ? 0.012 : 0.007;
      for (const [m, w] of [
        [this.core, r],
        [this.glow, r * 5],
      ] as const) {
        m.position.copy(b.from);
        m.quaternion.copy(q);
        m.scale.set(w * flick, l, w * flick);
      }
      this.beamMat.color.setHex(b.color).lerp(new THREE.Color(0xffffff), 0.5);
      this.glowMat.color.setHex(b.color);
      claimPoint(
        b.to.clone().addScaledVector(d, -0.25),
        b.color,
        (b.work ? 14 : 2) * flick,
        9,
      );
      if (b.work) {
        for (let n = Math.ceil(dt * 90); n-- > 0;) {
          const s = this.bits[(this.next = (this.next + 1) % SPARKS)];
          s.p.copy(b.to);
          s.life = 0.25 + Math.random() * 0.35;
          s.v
            .copy(d)
            .multiplyScalar(-1.5)
            .add(
              new THREE.Vector3(
                Math.random() - 0.5,
                Math.random() - 0.5,
                Math.random() - 0.5,
              ).multiplyScalar(5),
            );
        }
      }
    }
    const m = new THREE.Matrix4();
    let any = false;
    this.bits.forEach((s, i) => {
      s.life -= dt;
      if (s.life > 0) {
        any = true;
        s.p.addScaledVector(s.v, dt);
      }
      const w = s.life > 0 ? 0.018 * Math.min(1, s.life * 5) : 0;
      this.sparks.setMatrixAt(i, m.makeScale(w, w, w).setPosition(s.p));
    });
    this.sparks.visible = any;
    this.sparks.instanceMatrix.needsUpdate = true;
  }
}
