import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { restWheel } from "../render/models";
import { signal } from "../render/vivid";
import {
  conj,
  qRotate,
  qmul,
  sub,
  type Quat,
  type Vec3,
  rotY,
} from "../sim/vec";
import {
  facing,
  nodeOf,
  nodesOf,
  partDef,
  sizeMiss,
  PartNode,
} from "../vessel/catalog";
import { AttachNode, Craft, CraftPart, byOf, usualBy } from "../vessel/craft";
import { hung, moved as movedBy, partQ, type Move } from "../vessel/dock";
import {
  UP,
  quatOf,
  reflected,
  tilted,
  turnPos,
  turnQ,
  worldAt,
  type Turn,
} from "./turns";

/** A gizmo drag in progress: parts keep their start pose so the whole drag is relative and snaps cleanly. */
interface GDrag {
  kind: "move" | "yaw";
  axis: number;
  o: THREE.Vector3;
  t0: number;
  a0: number;
  undo: string;
  moved: boolean;
  ids: number[];
  start: Map<number, { pos: Vec3; rot: number; pitch: number; roll: number }>;
  p0: Vec3;
  snap?: { t: number; node: AttachNode; by: AttachNode } | null;
  /** Snapped on a point that isn't straight up or down: the part turns to meet it, not only moves. */
  turn?: Move | null;
  /** Symmetry copies of what is dragged: each keeps to the mirrored or turned pose of `lead`, with what hangs on it. */
  follow: { lead: number; head: number; ids: number[]; turn: Turn }[];
}
interface Host {
  craft: () => Craft;
  setCraft: (c: Craft) => void;
  sel: () => Set<number>;
  mode: () => "off" | "move" | "rotate";
  snapOn: () => boolean;
  /** How high the craft is shown above where it is in its own space. */
  lift: () => number;
  cam: THREE.PerspectiveCamera;
  mouse: THREE.Vector2;
  ray: THREE.Raycaster;
  craftGroup: THREE.Group;
  snapV: (v: number) => number;
  snapA: (a: number) => number;
  siblings: (p: CraftPart) => CraftPart[];
  subtree: (id: number) => CraftPart[];
  frameOf: (p: CraftPart) => Quat | null;
  autoStage: () => void;
  /** A change is done: this is the craft to undo to. */
  keepUndo: (craft: string) => void;
  rebuild: () => void;
  readout: (m: string) => void;
  toast: (m: string) => void;
}

/** The handles of what is selected: arrows that move it and rings that turn it, and a drag of one of them. */
export class Gizmo {
  constructor(private readonly host: Host) {
    this.buildGizmo();
  }
  private get craft() {
    return this.host.craft();
  }
  private get sel() {
    return this.host.sel();
  }
  private get mode() {
    return this.host.mode();
  }
  private get snapOn() {
    return this.host.snapOn();
  }
  private get lift() {
    return this.host.lift();
  }
  private get cam() {
    return this.host.cam;
  }
  private get mouse() {
    return this.host.mouse;
  }
  private get ray() {
    return this.host.ray;
  }
  private get craftGroup() {
    return this.host.craftGroup;
  }
  private get snapV() {
    return this.host.snapV;
  }
  private get snapA() {
    return this.host.snapA;
  }
  private get siblings() {
    return this.host.siblings;
  }
  private get subtree() {
    return this.host.subtree;
  }
  private get frameOf() {
    return this.host.frameOf;
  }
  private get autoStage() {
    return this.host.autoStage;
  }
  private get rebuild() {
    return this.host.rebuild;
  }
  private get readout() {
    return this.host.readout;
  }
  private get toast() {
    return this.host.toast;
  }

  readonly gizmo = new THREE.Group();
  private gMove = new THREE.Group();
  private gYaw = new THREE.Group();
  gdrag: GDrag | null = null;

  private buildGizmo() {
    const mat = (c: number) =>
      signal(
        new THREE.MeshBasicMaterial({
          color: c,
          depthTest: false,
          transparent: true,
          opacity: 0.95,
        }),
      );
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const tag = (m: THREE.Mesh, g: string, i: number) => {
      m.userData.g = g;
      m.userData.i = i;
      m.renderOrder = 20;
      return m;
    };
    const cols = [0xff5a5a, 0x5aff7a, 0x5a9aff];
    const dirs = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
    ];
    dirs.forEach((d, i) => {
      const a = new THREE.Group();
      a.add(
        tag(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.035, 0.035, 0.85).translate(
              0,
              0.425,
              0,
            ),
            mat(cols[i]),
          ),
          "move",
          i,
        ),
        tag(
          new THREE.Mesh(
            new THREE.ConeGeometry(0.11, 0.32).translate(0, 1.0, 0),
            mat(cols[i]),
          ),
          "move",
          i,
        ),
        tag(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.18, 0.18, 1.25).translate(0, 0.65, 0),
            hitMat,
          ),
          "move",
          i,
        ),
      );
      a.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
      this.gMove.add(a);
    });
    // Rotate: one ring per axis (X red, Y green, Z blue), each in the plane it turns in.
    const flat = [
      (g: THREE.BufferGeometry) => g.rotateY(Math.PI / 2),
      (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2),
      (g: THREE.BufferGeometry) => g,
    ];
    flat.forEach((f, i) =>
      this.gYaw.add(
        tag(
          new THREE.Mesh(
            f(new THREE.TorusGeometry(1.1 - i * 0.04, 0.035, 8, 72)),
            mat(cols[i]),
          ),
          "yaw",
          i,
        ),
        tag(
          new THREE.Mesh(
            f(new THREE.TorusGeometry(1.1 - i * 0.04, 0.12, 6, 48)),
            hitMat,
          ),
          "yaw",
          i,
        ),
      ),
    );
    this.gizmo.add(this.gMove, this.gYaw);
    this.gizmo.visible = false;
  }

  /** Gizmo centre in craft space (the selection's middle). */
  private pivot(): THREE.Vector3 {
    const v = new THREE.Vector3();
    let n = 0;
    for (const id of this.sel) {
      const p = this.craft.parts.find((x) => x.id === id);
      if (p) {
        v.add(new THREE.Vector3(...worldAt(p, [0, partDef(p.part).h / 2, 0])));
        n++;
      }
    }
    return n ? v.divideScalar(n) : v;
  }
  gizmoHit() {
    if (!this.gizmo.visible) return null;
    this.ray.setFromCamera(this.mouse, this.cam);
    const h = this.ray
      .intersectObject(this.mode === "move" ? this.gMove : this.gYaw, true)
      .find((x) => x.object.userData.g);
    return h
      ? {
          kind: h.object.userData.g as "move" | "yaw",
          axis: h.object.userData.i as number,
        }
      : null;
  }
  private turnTo(a: CraftPart, b: CraftPart): Turn {
    // Copies on one part go round that part's axis; copies on several go round the rocket's.
    const on =
      a.parent === b.parent
        ? this.craft.parts.find((p) => p.id === a.parent)
        : undefined;
    const x = on?.pos[0] ?? 0;
    const z = on?.pos[2] ?? 0;
    const d = b.rot - a.rot;
    if (on && a.node === "surface" && partDef(on.part).box && !tilted(on)) {
      const la = rotY(sub(a.pos, on.pos), -on.rot);
      const lb = rotY(sub(b.pos, on.pos), -on.rot);
      return {
        mirror: false,
        a: 0,
        x,
        z,
        box: {
          at: on.pos,
          rot: on.rot,
          fx: la[0] * lb[0] < -1e-4,
          fz: la[2] * lb[2] < -1e-4,
        },
      };
    }
    // Round a part that is tilted, or on its arms: by where they are about its axis, and not by which way they face.
    const nx = on && nodeOf(partDef(on.part), a.node);
    if (
      on &&
      !a.mirror &&
      (tilted(on) || (nx && !facing(nx))) &&
      this.siblings(a).length > 1
    ) {
      const q = new THREE.Quaternion(...partQ(on));
      const ax = UP.clone().applyQuaternion(q);
      const v = (p: CraftPart) => {
        const w = new THREE.Vector3(...sub(p.pos, on.pos));
        return w.addScaledVector(ax, -w.dot(ax));
      };
      const va = v(a);
      const vb = v(b);
      const an = Math.atan2(ax.dot(va.clone().cross(vb)), va.dot(vb));
      return { mirror: false, a: an, x, z, about: { q, at: on.pos } };
    }
    // Crafts saved before pairs were marked: a pair that isn't opposite each other is a mirror pair.
    const pair =
      this.siblings(a).length === 2 &&
      Math.abs(Math.cos(d) + 1) > 1e-3 &&
      Math.abs(Math.sin((a.rot + b.rot) / 2)) < 1e-3;
    return { mirror: a.mirror ?? pair, a: d, x, z };
  }
  /** byKey: there is no pointer to follow, and gizmoDrag is told how far. */
  gizmoStart(
    h: { kind: "move" | "yaw"; axis: number },
    byKey = false,
  ): boolean {
    const prim = this.craft.parts.find((p) => p.id === [...this.sel][0]);
    if (!prim) return false;
    // One of each symmetry group leads; its copies follow, selected or not.
    const ids: CraftPart[] = [];
    const follow: GDrag["follow"] = [];
    const taken = new Set<number>();
    const under = new Set<number>();
    for (const id of this.sel)
      for (const p of this.subtree(id)) if (p.id !== id) under.add(p.id);
    const take = (p: CraftPart) => {
      const l = this.subtree(p.id).filter((q) => !taken.has(q.id));
      for (const q of l) taken.add(q.id);
      return l;
    };
    for (const id of this.sel) {
      if (taken.has(id) || under.has(id)) continue;
      const p = this.craft.parts.find((q) => q.id === id)!;
      ids.push(...take(p));
      for (const s of this.siblings(p)) {
        if (!taken.has(s.id) && s.part === p.part) {
          follow.push({
            lead: id,
            head: s.id,
            ids: take(s).map((q) => q.id),
            turn: this.turnTo(p, s),
          });
        }
      }
    }
    const all = this.craft.parts.filter((p) => taken.has(p.id));
    const o = this.pivot();
    const g: GDrag = {
      kind: h.kind === "move" ? "move" : "yaw",
      axis: h.axis,
      o,
      t0: 0,
      a0: 0,
      undo: JSON.stringify(this.craft),
      moved: false,
      follow,
      ids: ids.map((p) => p.id),
      start: new Map(
        all.map((p) => [
          p.id,
          {
            pos: [...p.pos] as Vec3,
            rot: p.rot,
            pitch: p.pitch ?? 0,
            roll: p.roll ?? 0,
          },
        ]),
      ),
      p0: [...prim.pos] as Vec3,
    };
    if (byKey) {
      /* told how far */
    } else if (g.kind === "move") {
      const t = this.axisParam(g);
      if (t === null) return false;
      g.t0 = t;
    } else {
      const a = this.yawAngle(g);
      if (a === null) return false;
      g.a0 = a;
    }
    this.gdrag = g;
    return true;
  }
  private axisParam(g: GDrag): number | null {
    this.ray.setFromCamera(this.mouse, this.cam);
    const d = new THREE.Vector3();
    d.setComponent(g.axis, 1);
    const o = g.o.clone();
    o.y += this.lift;
    const w = o.sub(this.ray.ray.origin);
    const rd = this.ray.ray.direction;
    const b = d.dot(rd);
    const den = 1 - b * b;
    return den < 1e-4 ? null : (b * rd.dot(w) - d.dot(w)) / den;
  }
  private yawAngle(g: GDrag): number | null {
    this.ray.setFromCamera(this.mouse, this.cam);
    const at = new THREE.Vector3();
    const n = new THREE.Vector3();
    n.setComponent(g.axis, 1);
    const c = new THREE.Vector3(g.o.x, g.o.y + this.lift, g.o.z);
    if (!this.ray.ray.intersectPlane(new THREE.Plane(n, -n.dot(c)), at))
      return null;
    at.sub(c);
    // Right-handed angle about the axis: u × v = axis.
    const [u, v] =
      g.axis === 0
        ? [
            [0, 1, 0],
            [0, 0, 1],
          ]
        : g.axis === 1
          ? [
              [0, 0, 1],
              [1, 0, 0],
            ]
          : [
              [1, 0, 0],
              [0, 1, 0],
            ];
    return Math.atan2(
      at.dot(new THREE.Vector3(...v)),
      at.dot(new THREE.Vector3(...u)),
    );
  }
  gizmoDrag(by?: number) {
    const g = this.gdrag!;
    const moved = (
      id: number,
      pos: Vec3,
      rot: number,
      pitch: number,
      roll: number,
    ) => {
      const p = this.craft.parts.find((x) => x.id === id)!;
      p.pos = pos;
      p.rot = rot;
      if (pitch || roll) {
        p.pitch = pitch;
        p.roll = roll;
      } else {
        delete p.pitch;
        delete p.roll;
      }
      const m = this.craftGroup.children.find((c) => c.userData.pid === id);
      if (m) {
        m.position.set(...pos);
        m.rotation.set(pitch, rot, roll, "YXZ");
        restWheel(m, { def: p.part, rot, pitch, roll });
      }
    };
    if (g.kind === "move") {
      const t = by === undefined ? this.axisParam(g) : 0;
      if (t === null) return;
      const a = g.axis;
      const off = new THREE.Vector3(); // total move, craft space
      off.setComponent(a, by ?? this.snapV(g.p0[a] + (t - g.t0)) - g.p0[a]);
      const stuck = g.snap ? `${g.snap.t}:${g.snap.node}` : "";
      g.snap = null;
      g.turn = null;
      // A nudge goes just as far as it says: clicking back onto a point would undo it.
      if (this.snapOn && by === undefined) {
        // Parts click together: a free end of the moving part (top, bottom or a point of its own) near the free end of another that looks the other way snaps onto it (all axes).
        const prim = this.craft.parts.find((p) => p.id === [...this.sel][0])!;
        const pd = partDef(prim.part);
        const skip = new Set(g.start.keys());
        const st = g.start.get(prim.id)!;
        const me = { pos: g.p0, rot: st.rot, pitch: st.pitch, roll: st.roll };
        const mine = nodesOf(pd).filter(
          ([n]) =>
            !this.craft.parts.some((c) => c.parent === prim.id && c.node === n),
        );
        const slung = tilted(st) && !!this.frameOf(prim); // it lies on an arm now: upright again on an upright end
        let best = 0.5;
        let pick: {
          o: CraftPart;
          node: AttachNode;
          by: AttachNode;
          to: THREE.Vector3;
          turn: Move | null;
        } | null = null;
        const from = (x: PartNode) =>
          new THREE.Vector3(...worldAt(me, x.at)).add(off);
        for (const o of this.craft.parts) {
          if (skip.has(o.id) || (g.follow.length && !this.nodeTwins(g, o)))
            continue;
          const held = o.parent >= 0 && !skip.has(o.parent) ? byOf(o) : null; // the end it hangs by itself
          for (const [node, x] of nodesOf(partDef(o.part))) {
            if (
              node === held ||
              this.craft.parts.some(
                (c) => c.parent === o.id && c.node === node && !skip.has(c.id),
              )
            ) {
              continue;
            }
            const to = new THREE.Vector3(...worldAt(o, x.at));
            for (const [by, y] of mine) {
              // Nearest wins; between near ones, the size that fits.
              const d = from(y).distanceTo(to) + 0.05 * sizeMiss(x, y);
              const meet = !facing(x) || facing(y) === -facing(x);
              if (!meet || d >= best) continue;
              const straight = facing(x) && !tilted(o) && !slung;
              best = d;
              // Straight up or down it moves and keeps its turn; on a slant it turns to meet the point.
              let turn: Move | null = null;
              if (!straight) {
                const h = hung(o, x, y);
                const q = qmul(partQ(h), conj(partQ(me)));
                turn = { q, p: sub(h.pos, qRotate(q, me.pos)) };
              }
              pick = { o, node, by, to: to.clone().sub(from(y)), turn };
            }
          }
        }
        if (pick) {
          g.snap = { t: pick.o.id, node: pick.node, by: pick.by };
          g.turn = pick.turn;
          if (!pick.turn) off.add(pick.to);
        }
        if (!g.snap) {
          // No node nearby: still line up on the centreline / neighbours' node heights while moving along one axis.
          let bestE = 0.3;
          let fix: number | null = null;
          const cur = off.getComponent(a);
          const tryAt = (want: number, have: number) => {
            const e = want - have;
            if (Math.abs(e) < bestE) {
              bestE = Math.abs(e);
              fix = cur + e;
            }
          };
          if (a === 1) {
            for (const o of this.craft.parts) {
              if (skip.has(o.id)) continue;
              const od = partDef(o.part);
              for (const y of [o.pos[1], o.pos[1] + od.h]) {
                tryAt(y, g.p0[1] + cur);
                tryAt(y, g.p0[1] + cur + pd.h);
              }
            }
          } else tryAt(0, g.p0[a] + cur);
          if (fix !== null) off.setComponent(a, fix);
        }
      }
      const now = g.snap ? `${g.snap.t}:${g.snap.node}` : "";
      if (now !== stuck)
        audio.play(now ? "ed_snap" : "ed_unsnap", {
          bus: "ui",
          gain: now ? 1 : 0.6,
        });
      for (const id of g.ids) {
        const s = g.start.get(id)!;
        if (g.turn) {
          const r = movedBy(s, g.turn);
          moved(id, r.pos, r.rot, r.pitch ?? 0, r.roll ?? 0);
        } else
          moved(
            id,
            [s.pos[0] + off.x, s.pos[1] + off.y, s.pos[2] + off.z],
            s.rot,
            s.pitch,
            s.roll,
          );
      }
      g.moved = g.moved || off.lengthSq() > 0 || !!g.turn;
      const went = off.getComponent(a);
      this.readout(
        g.snap
          ? "Attaching"
          : `${"XYZ"[a]} ${went < 0 ? "−" : "+"}${Math.abs(went).toFixed(2)} m`,
      );
    } else {
      const ang = by === undefined ? this.yawAngle(g) : 0;
      if (ang === null) return;
      const th = by ?? this.snapA(ang - g.a0);
      const ax = new THREE.Vector3();
      ax.setComponent(g.axis, 1);
      const dq = new THREE.Quaternion().setFromAxisAngle(ax, th);
      for (const id of g.ids) {
        const s = g.start.get(id)!;
        const r = new THREE.Vector3(
          s.pos[0] - g.o.x,
          s.pos[1] - g.o.y,
          s.pos[2] - g.o.z,
        ).applyQuaternion(dq);
        const q = dq
          .clone()
          .multiply(
            new THREE.Quaternion().setFromEuler(
              new THREE.Euler(s.pitch, s.rot, s.roll, "YXZ"),
            ),
          );
        const e = new THREE.Euler().setFromQuaternion(q, "YXZ");
        const whole = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v); // a hair off upright counts as tilted
        moved(
          id,
          [g.o.x + r.x, g.o.y + r.y, g.o.z + r.z],
          e.y,
          whole(e.x),
          whole(e.z),
        );
      }
      g.moved = g.moved || th !== 0;
      this.readout(
        `${Math.round((Math.atan2(Math.sin(th), Math.cos(th)) * 180) / Math.PI)}°`,
      );
    }
    for (const f of g.follow) {
      const l = this.craft.parts.find((p) => p.id === f.lead)!;
      const s = g.start.get(f.head)!;
      const to = new THREE.Vector3(...turnPos(f.turn, l.pos));
      let q = quatOf(l);
      if (f.turn.box) q = reflected(f.turn.box, q);
      else if (f.turn.mirror) {
        q.set(-q.x, -q.y, q.z, q.w);
        if (f.turn.mirror === "x")
          q.premultiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI));
      } else q.premultiply(turnQ(f.turn));
      const dq = q.multiply(quatOf(s).invert());
      for (const id of f.ids) {
        const c = g.start.get(id)!;
        const v = new THREE.Vector3(...sub(c.pos, s.pos))
          .applyQuaternion(dq)
          .add(to);
        const e = new THREE.Euler().setFromQuaternion(
          dq.clone().multiply(quatOf(c)),
          "YXZ",
        );
        moved(
          id,
          [v.x, v.y, v.z],
          e.y,
          Math.abs(e.x) < 1e-9 ? 0 : e.x,
          Math.abs(e.z) < 1e-9 ? 0 : e.z,
        );
      }
    }
  }
  /** For a symmetry group to click onto a node of `o`: the copy of `o` each follower would take (null if they can't all have one). */
  private nodeTwins(g: GDrag, o: CraftPart): CraftPart[] | null {
    const used = new Set([o.id]);
    const out: CraftPart[] = [];
    for (const f of g.follow) {
      const at = turnPos(f.turn, o.pos);
      const t = this.siblings(o).find(
        (q) => !used.has(q.id) && Math.hypot(...sub(q.pos, at)) < 0.05,
      );
      if (!t) return null;
      used.add(t.id);
      out.push(t);
    }
    return out;
  }
  /** Escape in the middle of a handle drag: everything back where it was. */
  gizmoCancel() {
    const g = this.gdrag!;
    this.gdrag = null;
    this.host.setCraft(JSON.parse(g.undo));
    this.readout("");
    this.rebuild();
  }
  /** Brighten the handle the pointer is on. */
  lightHandle(h: { kind: "move" | "yaw"; axis: number } | null) {
    this.gizmo.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.userData.g) return;
      const m = o.material as THREE.MeshBasicMaterial;
      if (!m.visible) return;
      const base: number = (o.userData.c ??= m.color.getHex());
      m.color.setHex(base);
      if (h && o.userData.g === h.kind && o.userData.i === h.axis)
        m.color.lerp(new THREE.Color(0xffffff), 0.65);
    });
  }

  gizmoEnd() {
    const g = this.gdrag;
    this.gdrag = null;
    if (g) this.readout("");
    if (!g?.moved) return;
    // Clicked onto a node: the part becomes that part's child there (staging and detaching follow the stack).
    const prim = this.craft.parts.find((p) => p.id === [...this.sel][0]);
    if (g.snap && prim && g.snap.t !== prim.id) {
      const twins =
        this.nodeTwins(
          g,
          this.craft.parts.find((p) => p.id === g.snap!.t)!,
        ) ?? [];
      const hang = (s: CraftPart, on: number) => {
        s.parent = on;
        s.node = g.snap!.node;
        if (g.snap!.by !== usualBy(s.node)) s.by = g.snap!.by;
        else delete s.by;
      };
      g.follow.forEach((f, i) => {
        const s = this.craft.parts.find((p) => p.id === f.head)!;
        if (twins[i]) hang(s, twins[i].id);
      });
      hang(prim, g.snap.t);
      this.autoStage();
      this.toast("Attached");
    }
    this.host.keepUndo(g.undo);
    this.rebuild();
  }

  /** Once a frame: the handles at the middle of the selection, as large as the view is far. */
  show(held: boolean, dist: number) {
    const showG = this.mode !== "off" && this.sel.size > 0 && !held;
    this.gizmo.visible = showG;
    if (showG) {
      const c = this.pivot();
      this.gizmo.position.set(c.x, c.y + this.lift, c.z);
      this.gizmo.scale.setScalar(Math.max(0.4, dist * 0.07));
      this.gMove.visible = this.mode === "move";
      this.gYaw.visible = this.mode === "rotate";
    }
  }
}
