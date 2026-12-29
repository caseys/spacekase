import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import {
  boxFace,
  surfacePose,
  type AttachNode,
  type Craft,
  type CraftPart,
} from "../vessel/craft";
import {
  nodeOf,
  nodesOf,
  partDef,
  sizeMiss,
  type PartDef,
} from "../vessel/catalog";
import { type Vec3 } from "../sim/vec";
import { dressed } from "./dressed";
import { outline } from "./heldGlow";
import { drawPoints } from "./pointRings";
import type { Held, Placement, Poses } from "./poses";
import { cover, handSide } from "./sides";
import { tilted } from "./turns";

const SNAP_PX = 40;
interface Host {
  poses: Poses;
  craft: () => Craft;
  held: () => Held[] | null;
  carry: () => object | null;
  /** From the pointer to the origin of the part in hand (null: centred). */
  grip: () => THREE.Vector3 | null;
  /** Where the hand has what it carries in a headset (null: the pointer carries it), and how near is near. */
  hand: () => THREE.Vector3 | null;
  near: () => number;
  ui: () => HTMLDivElement;
  /** How high the craft is shown above where it is in its own space. */
  lift: () => number;
  lying: () => boolean;
  /** The side the camera is on, round the ship's axis. */
  round: () => number;
  el: () => number;
  snapOn: () => boolean;
  angleStep: () => number;
  sym: () => number;
  cam: THREE.PerspectiveCamera;
  mouse: THREE.Vector2;
  craftGroup: THREE.Group;
  snapV: (v: number) => number;
  snapA: (a: number) => number;
  siblings: (p: CraftPart) => CraftPart[];
  canSwap: (p: CraftPart, d: PartDef) => boolean;
  swapPos: (p: CraftPart, id: string) => Vec3;
  hitPart: (filter?: (p: CraftPart) => boolean) => {
    p: CraftPart;
    h: THREE.Intersection;
    obj: THREE.Object3D;
  } | null;
  dragPoint: () => THREE.Vector3 | null;
  buzz: (ms: number) => void;
  discard: (g: THREE.Group) => void;
  wake: () => void;
}

/** Where the part in hand would go if let go now, and its ghost and the free points that show it. */
export class Placing {
  constructor(private readonly host: Host) {}
  private get craft() {
    return this.host.craft();
  }
  private get held() {
    return this.host.held();
  }
  private get carry() {
    return this.host.carry();
  }
  private get grip() {
    return this.host.grip();
  }
  private get hand() {
    return this.host.hand();
  }
  private get near() {
    return this.host.near();
  }
  private get ui() {
    return this.host.ui();
  }
  private get lift() {
    return this.host.lift();
  }
  private get lying() {
    return this.host.lying();
  }
  private get round() {
    return this.host.round();
  }
  private get el() {
    return this.host.el();
  }
  private get snapOn() {
    return this.host.snapOn();
  }
  private get angleStep() {
    return this.host.angleStep();
  }
  private get sym() {
    return this.host.sym();
  }
  private get poses() {
    return this.host.poses;
  }
  private get cam() {
    return this.host.cam;
  }
  private get mouse() {
    return this.host.mouse;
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
  private get canSwap() {
    return this.host.canSwap;
  }
  private get swapPos() {
    return this.host.swapPos;
  }
  private get hitPart() {
    return this.host.hitPart;
  }
  private get dragPoint() {
    return this.host.dragPoint;
  }
  private get buzz() {
    return this.host.buzz;
  }
  private get discard() {
    return this.host.discard;
  }
  private get wake() {
    return this.host.wake;
  }
  private q = <T extends Element>(s: string) => this.ui.querySelector<T>(s)!;

  ghost = new THREE.Group();
  dots = new THREE.Group();
  placement: Placement | null = null;
  /** What the part in hand is clicked onto, and what is left of its slide into (or out of) that spot. */
  snapKey = "";
  private detent: number | null = null;
  private readonly glide = new THREE.Vector3();
  readonly ghostAt = new THREE.Vector3();
  ghostCopies = 0;
  private ghostLike = "";
  private toScreen(v: Vec3) {
    const s = new THREE.Vector3(v[0], v[1] + this.lift, v[2]).project(this.cam);
    return {
      x: ((s.x + 1) / 2) * innerWidth,
      y: ((1 - s.y) / 2) * innerHeight,
      front: this.cam.reversedDepth ? s.z > 0 : s.z < 1,
    };
  }
  /** Where the part in hand floats when nothing holds it. */
  private floatPos(): THREE.Vector3 | null {
    const at = this.dragPoint();
    return (
      at?.add(
        this.grip ??
          new THREE.Vector3(0, -partDef(this.held![0].part).h / 2, 0),
      ) ?? null
    );
  }

  /**
   * How the part in hand sits on a side: its height is settled when it attaches, and dragging then slides it
   * round the hull. A clear pull up or down frees the height again, until the pointer rests.
   */
  side: {
    t: number;
    y: number; // the part it is on, and the height of its attach point
    ref: number | null; // pointer height it was settled at (null: take the next)
    back: boolean; // on the far side of the hull
    at: number; // when it attached
    free: boolean;
    moved: number;
    last: number; // height following the pointer; when it last moved, and where
  } | null = null;
  /** Attached a moment ago, not just brushed past: dragging across the hull goes round it rather than swapping or stacking. */
  private get settled() {
    return !!this.side && performance.now() - this.side.at > 300;
  }
  /** Height y of hd's attach point on t, lined up with the hull (the one behind, on a side decoupler) if that is within reach, m: bottoms, tops or middles. */
  private lineUp(t: CraftPart, hd: PartDef, y: number, reach: number) {
    const ay = hd.srfY ?? hd.h / 2;
    const own = partDef(t.part).kind === "radial";
    const hull = (own && this.craft.parts.find((p) => p.id === t.parent)) || t;
    const d = partDef(hull.part);
    const ends = [
      hull.pos[1],
      hull.pos[1] + d.h - hd.h,
      hull.pos[1] + (d.h - hd.h) / 2,
    ].map((e) => e + ay);
    if (own) ends.push(t.pos[1] + (partDef(t.part).h - hd.h) / 2 + ay);
    const e = ends.reduce((a, b) =>
      Math.abs(b - y) < Math.abs(a - y) ? b : a,
    );
    return Math.abs(e - y) < reach ? e : this.snapV(y);
  }
  /** The attach height for the part in hand on `t`, the pointer being at `cy` (px: screen pixels per metre). */
  private sideHeight(t: CraftPart, cy: number, px: number): number {
    const hd = partDef(this.held![0].part);
    const big = hd.srfR > 0.3;
    const line = (y: number, reach: number) =>
      this.lineUp(t, hd, y, reach / px);
    const now = performance.now();
    if (this.side?.t !== t.id) {
      this.side = {
        t: t.id,
        y: line(cy, big ? 140 : 14),
        ref: cy,
        back: false,
        at: now,
        free: false,
        moved: now,
        last: cy,
      };
    }
    const k = this.side;
    if (!this.snapOn) return (k.y = cy);
    k.ref ??= cy;
    if (!k.free) {
      const up = (cy - k.ref) * px * (this.el < 0 ? -1 : 1); // the far side looks higher from above, lower from below
      if (this.lying) {
        /* along the ship is across the screen: it says nothing about sides */
      } else if (up > 30) k.back = true;
      else if (up < -30) k.back = false;
      if (Math.abs(up) > (big ? 80 : 28)) {
        k.free = true;
        k.moved = now;
        k.last = cy;
      }
    } else if (now - k.moved > 300) {
      k.free = false;
      k.ref = cy;
    } else if (Math.abs(cy - k.last) * px > 3) {
      k.moved = now;
      k.last = cy;
    }
    if (k.free) k.y = line(cy, big ? 60 : 14);
    return k.y;
  }

  /** Place of the part in hand against the side of one on the craft, if it is close enough to a hull. */
  private sidePlace(
    fp: THREE.Vector3,
  ): { t: CraftPart; pos: Vec3; rot: number; roll?: number } | null {
    const hd = partDef(this.held![0].part);
    const ay = hd.srfY ?? hd.h / 2;
    const cy = fp.y + ay;
    const px =
      innerHeight /
      2 /
      Math.tan((this.cam.fov * Math.PI) / 360) /
      Math.max(
        1,
        this.cam.position.distanceTo(
          new THREE.Vector3(fp.x, fp.y + this.lift, fp.z),
        ),
      ); // screen px per metre there
    const az = this.round;
    const rx = Math.cos(az);
    const rz = -Math.sin(az); // square to the axis and to the view: the camera's right, while it stands
    const faceOf = (t: CraftPart): Vec3 => [
      Math.cos(t.rot),
      0,
      -Math.sin(t.rot),
    ];
    const across = (t: CraftPart) =>
      (fp.x - t.pos[0]) * rx + (fp.z - t.pos[2]) * rz;
    let best: CraftPart | null = null;
    let bd = SNAP_PX;
    for (const t of this.craft.parts) {
      const d = partDef(t.part);
      if (!d.srfTarget || d.box || tilted(t)) continue; // a flat face is taken where the pointer hits it
      const held = this.side?.t === t.id;
      const locked = held && !this.side!.free;
      let dd: number;
      if (d.kind === "radial") {
        // It wins over the hull behind it. By where it looks to be: it may sit nearer or farther than the drag plane.
        const n = faceOf(t);
        const y = locked ? this.side!.y : cover(t, hd, cy);
        const R = d.srfR + hd.srfR;
        const a = this.toScreen([t.pos[0] + n[0] * R, y, t.pos[2] + n[2] * R]);
        const b = this.toScreen([fp.x, cy, fp.z]);
        dd = Math.hypot(a.x - b.x, a.y - b.y) * (held ? 0.65 : 1);
        dd = dd < SNAP_PX * 1.5 ? dd / 1000 - (held ? 2 : 1) : Infinity;
      } else {
        if (!locked && (cy < t.pos[1] - 0.01 || cy > t.pos[1] + d.h + 0.01))
          continue;
        const r = Math.max(d.rTop, d.rBot);
        const u = Math.abs(across(t));
        if (!held && (u < r * 0.5 || u < 0.05)) continue; // over its middle, not its side
        dd = Math.max(0, u - r - hd.srfR) * px * (held ? 0.5 : 1);
        if (held && dd < SNAP_PX) dd -= SNAP_PX; // it keeps what it is on, crossing in front of others
      }
      if (dd < bd) {
        bd = dd;
        best = t;
      }
    }
    if (!best) return null;
    const t = best;
    const d = partDef(t.part);
    let y = this.sideHeight(t, cy, px);
    let n: Vec3;
    let r: number;
    if (d.kind === "radial") {
      y = cover(t, hd, y);
      n = faceOf(t);
      r = d.srfR;
    } else {
      r =
        d.rBot +
        (d.rTop - d.rBot) * Math.max(0, Math.min(1, (y - t.pos[1]) / d.h));
      // Round the hull to where the pointer is across it, on the near side or the far one.
      const u = Math.max(-1, Math.min(1, across(t) / (r + hd.srfR)));
      const w = Math.sqrt(1 - u * u) * (this.side!.back ? -1 : 1);
      const a = this.snapA(
        Math.atan2(u * rz + w * Math.cos(az), u * rx + w * Math.sin(az)),
      );
      n = [Math.cos(a), 0, Math.sin(a)];
    }
    return {
      t,
      ...surfacePose(
        hd.id,
        [t.pos[0] + n[0] * r, y, t.pos[2] + n[2] * r],
        n,
        d,
        r,
      ),
    };
  }

  updatePlacement() {
    const held = this.held;
    if (!held) return;
    if (this.hand && this.craft.parts.length)
      return this.settle(...this.handPlace(held));
    const hd = partDef(held[0].part);
    let pl: Placement | null = null;
    let onto = -1; // onto: the part it would attach to
    if (!this.craft.parts.length) {
      pl = { node: "top", poses: [{ pos: [0, 0, 0], rot: 0, parent: null }] };
    } else {
      // 1. Stack nodes, by screen distance: of the part from where it would sit, or of the pointer from the node.
      // Once on, it holds on a little longer, so it clicks in and out rather than flickering.
      const fp = this.floatPos();
      const fs = fp && this.toScreen([fp.x, fp.y, fp.z]);
      const mx = ((this.mouse.x + 1) / 2) * innerWidth;
      const my = ((1 - this.mouse.y) / 2) * innerHeight;
      let best: {
        t: CraftPart;
        node: AttachNode;
        by: AttachNode;
        pos: Vec3;
      } | null = null;
      let bd = SNAP_PX;
      for (const t of this.craft.parts) {
        for (const [node, x] of nodesOf(partDef(t.part))) {
          const by = this.poses.nodeFree(t, node)
            ? this.poses.heldEnd(held, x)
            : null;
          if (!by) continue;
          const at = this.poses.nodeAt(t, node);
          const pos = this.poses.heldOn(t, node, by).pos;
          const s = this.toScreen(at);
          const to = this.toScreen(pos);
          let dd = Math.min(
            Math.hypot(s.x - mx, s.y - my),
            fs ? Math.hypot(to.x - fs.x, to.y - fs.y) : Infinity,
          );
          dd += 6 * sizeMiss(x, nodeOf(partDef(held[0].part), by)!);
          if (this.snapKey === `${t.id}:${node}`) dd *= 0.65;
          if (s.front && dd < bd) {
            bd = dd;
            best = { t, node, by, pos };
          }
        }
      }
      // Over the middle of a part of its own kind: take its place.
      const settled = this.settled;
      if (settled && !this.side!.free) best = null;
      const over = held.length === 1 && !settled ? this.hitPart() : null;
      let swap: CraftPart | null = null;
      if (over && !tilted(over.p) && this.canSwap(over.p, hd)) {
        const o = over.p;
        const od = partDef(o.part);
        const mid = this.toScreen([o.pos[0], o.pos[1] + od.h / 2, o.pos[2]]);
        const edge = this.toScreen([
          o.pos[0] + Math.cos(this.round) * Math.max(od.rTop, od.rBot),
          o.pos[1] + od.h / 2,
          o.pos[2] - Math.sin(this.round) * Math.max(od.rTop, od.rBot),
        ]);
        const f = (over.h.point.y - this.lift - o.pos[1]) / od.h;
        if (
          f > 0.15 &&
          f < 0.85 &&
          Math.hypot(mx - mid.x, this.lying ? my - mid.y : 0) <
            0.55 * Math.hypot(edge.x - mid.x, this.lying ? edge.y - mid.y : 0)
        ) {
          swap = o;
        }
      }
      const side =
        !swap && !best && fp && hd.srf && hd.srfR > 0.3
          ? this.sidePlace(fp)
          : null;
      if (swap) {
        onto = swap.id;
        pl = this.swapFor(swap, hd);
      } else if (side) {
        onto = side.t.id;
        pl = {
          node: "surface",
          poses: this.poses.around(side.t, side.pos, side.rot, side.roll),
        };
      } else if (best) {
        const b = best;
        onto = b.t.id;
        pl = {
          node: b.node,
          by: b.by,
          poses: this.poses.stackPoses(b.t, b.node, b.by),
        };
      } else if (hd.srf) {
        // 2. Surface attach on a part's side.
        const hit = this.hitPart(
          (p) => partDef(p.part).srfTarget && !tilted(p),
        ); // a side goes round an upright part
        const face = hit?.h.face;
        if (hit && face) {
          const n = face.normal
            .clone()
            .transformDirection(hit.h.object.matrixWorld);
          n.y = 0;
          if (n.length() > 0.5) {
            n.normalize();
            // Snap the side the part faces to 15° steps and its height to the grid, so legs and fins line up.
            if (this.snapOn) {
              const a = this.snapA(Math.atan2(n.z, n.x));
              n.set(Math.cos(a), 0, Math.sin(a));
            }
            const t = hit.p;
            const td = partDef(t.part);
            if (td.box) {
              const at = hit.h.point;
              const f = boxFace(t, td, [at.x, at.y - this.lift, at.z], (v) =>
                this.snapV(v),
              );
              const pose = surfacePose(hd.id, f.p, f.n);
              onto = t.id;
              pl = {
                node: "surface",
                poses: this.poses.around(t, pose.pos, pose.rot, pose.roll),
              };
            } else {
              const px =
                innerHeight /
                2 /
                Math.tan((this.cam.fov * Math.PI) / 360) /
                Math.max(1, hit.h.distance);
              const y = this.sideHeight(t, hit.h.point.y - this.lift, px);
              const r =
                td.rBot +
                (td.rTop - td.rBot) *
                  Math.max(0, Math.min(1, (y - t.pos[1]) / td.h));
              const pt: Vec3 =
                td.kind === "radial"
                  ? [hit.h.point.x, y, hit.h.point.z]
                  : [t.pos[0] + n.x * r, y, t.pos[2] + n.z * r];
              const pose = surfacePose(hd.id, pt, [n.x, 0, n.z], td, r);
              onto = t.id;
              pl = {
                node: "surface",
                poses: this.poses.around(t, pose.pos, pose.rot, pose.roll),
              };
            }
          }
        }
      }
    }
    if (
      this.side &&
      !(pl?.node === "surface" && !pl.replace && onto === this.side.t)
    )
      this.side = null;
    this.settle(pl, onto);
  }
  /** The part in hand in place of p and its copies. */
  private swapFor(p: CraftPart, hd: PartDef): Placement {
    const all = this.siblings(p);
    return {
      node: p.node,
      replace: all,
      poses: all.map((s) => ({
        pos: this.swapPos(s, hd.id),
        rot: s.rot,
        ...(s.pitch ? { pitch: s.pitch } : {}),
        ...(s.roll ? { roll: s.roll } : {}),
        parent: s,
      })),
    };
  }
  /** That is where the part in hand goes from now on (null: nowhere): it is heard, felt and drawn. */
  private settle(pl: Placement | null, onto: number) {
    this.placement = pl;
    const key = pl ? `${onto}:${pl.replace ? "swap" : pl.node}` : "";
    const changed = key !== this.snapKey;
    const was = this.snapKey;
    this.snapKey = key;
    // Round the side of a part it moves in 15° detents: each one ticks.
    let detent: number | null = null;
    const host =
      pl?.node === "surface" && !pl.replace
        ? this.craft.parts.find((p) => p.id === onto)
        : null;
    if (host && this.snapOn) {
      detent = Math.round(
        Math.atan2(
          pl!.poses[0].pos[2] - host.pos[2],
          pl!.poses[0].pos[0] - host.pos[0],
        ) / this.angleStep,
      );
    }
    const turned =
      !changed &&
      detent !== null &&
      this.detent !== null &&
      detent !== this.detent;
    this.detent = detent;
    if (changed && pl && this.craft.parts.length) {
      audio.play("ed_snap", { bus: "ui" });
      this.buzz(8);
    } else if (changed && !pl && was)
      audio.play("ed_unsnap", { bus: "ui", gain: 0.6 });
    else if (turned) {
      audio.play("ed_tick", { bus: "ui" });
      this.buzz(4);
    }
    this.drawGhost(changed);
  }

  drawGhost(changed = false) {
    this.wake();
    const gone = new Set(this.placement?.replace?.map((p) => p.id));
    for (const o of this.craftGroup.children)
      o.visible = !gone.has(o.userData.pid);
    const held = this.held!;
    const was = this.ghostCopies
      ? this.ghost.children[0].position.clone()
      : null;
    const poses = this.placement?.poses;
    const n = poses ? poses.length : 1;
    const pl = this.placement;
    // Turned by hand, they stand differently by what they hang by, and in a mirror image.
    const like =
      tilted(held[0]) || held[0].rot
        ? (pl?.poses
            .map((p) => `${p.node ?? pl.node}${pl.by ?? ""}${!!p.flip}`)
            .join() ?? "")
        : "";
    if (n !== this.ghostCopies || like !== this.ghostLike) {
      this.ghostLike = like;
      this.discard(this.ghost);
      for (let i = 0; i < n; i++) {
        const g = new THREE.Group();
        for (const h of pl
          ? this.poses.heldFor(held, pl.node, pl.poses[i], pl.by)
          : held) {
          const m = dressed(h);
          m.position.set(...h.rel);
          m.rotation.set(h.pitch, h.rot, h.roll, "YXZ");
          g.add(m);
        }
        // (a headset's picture has no stencil to cut it out with; and there it is in the hand)
        if (!this.host.hand()) outline(g);
        this.ghost.add(g);
      }
      this.ghostCopies = n;
    }
    this.ghost.position.y = this.lift;
    if (poses) {
      poses.forEach((p, i) => {
        const g = this.ghost.children[i];
        g.position.set(...p.pos);
        g.rotation.set(p.pitch ?? 0, p.rot, p.roll ?? 0, "YXZ");
      });
    } else {
      const at = this.floatPos();
      const g = this.ghost.children[0];
      if (at) {
        g.position
          .copy(at)
          .add(new THREE.Vector3(...this.poses.floatShift(held)));
        g.rotation.set(0, 0, 0);
      }
    }
    // Clicking in or out of a spot, it slides there over a few frames instead of jumping.
    const g0 = this.ghost.children[0].position;
    this.ghostAt.copy(g0);
    if (changed && was) this.glide.subVectors(was, g0);
    g0.add(this.glide);
    // Free stack nodes as dots while holding. (A hand moves every frame: only when they change then.)
    if (this.hand && !changed && this.dots.visible) return;
    this.discard(this.dots); // the rings' geometry goes; their materials are kept
    this.dots.visible = this.craft.parts.length > 0;
    this.dots.position.y = this.lift;
    // The points of a ring that will all be filled light up together.
    const ring = new Set(
      this.placement?.poses.flatMap((p) =>
        p.node && p.parent ? [`${p.parent.id}:${p.node}`] : [],
      ),
    );
    drawPoints(this.dots, this.craft.parts, {
      free: (t, n) => this.poses.nodeFree(t, n),
      at: (t, n) => this.poses.nodeAt(t, n),
      by: (x) => this.poses.heldEnd(held, x),
      held: partDef(held[0].part),
      lit: ring,
      snap: this.snapKey,
      cam: this.cam,
      screen: (v) => this.toScreen(v),
    });
    const hd = partDef(held[0].part);
    const onto = `a green node${hd.srf ? " or the side of a part" : ""}`;
    const rep = this.placement?.replace;
    const drag = !!this.carry || this.ui.classList.contains("pt-dragging"); // let go to attach, rather than click
    this.q<HTMLDivElement>(".ed-tip").textContent = rep
      ? `${hd.name}: ${drag ? "let go" : "click"} to replace ${partDef(rep[0].part).name}${rep.length > 1 ? ` (×${rep.length})` : ""}`
      : this.placement
        ? `${hd.name}: ${drag ? "let go" : "click"} to attach${this.placement.poses.length > 1 ? ` (×${this.placement.poses.length})` : ""}`
        : drag
          ? `${hd.name}: drop it on ${onto}, or anywhere to set it down`
          : `${hd.name}: move onto ${onto} · Esc or right-click to discard`;
  }
  /** Where the part in hand would go, by how far off it really is: the nearest free point, side, or part to take the place of. */
  handPlace(held: Held[]): [Placement | null, number] {
    const hd = partDef(held[0].part);
    const fp = this.floatPos()!.add(
      new THREE.Vector3(...this.poses.floatShift(held)),
    );
    const from = (p: Vec3) => Math.hypot(p[0] - fp.x, p[1] - fp.y, p[2] - fp.z);
    let best: { t: CraftPart; make: () => Placement } | null = null;
    let bd = this.near;
    // Once on, it holds on a little longer.
    const offer = (
      t: CraftPart,
      key: string,
      far: number,
      make: () => Placement,
    ) => {
      const d = this.snapKey === `${t.id}:${key}` ? far * 0.65 : far;
      if (d < bd) {
        bd = d;
        best = { t, make };
      }
    };
    for (const t of this.craft.parts) {
      const td = partDef(t.part);
      for (const [node, x] of nodesOf(td)) {
        const by = this.poses.nodeFree(t, node)
          ? this.poses.heldEnd(held, x)
          : null;
        if (!by) continue;
        offer(t, node, from(this.poses.heldOn(t, node, by).pos) * 0.8, () => ({
          node,
          by,
          poses: this.poses.stackPoses(t, node, by),
        }));
      }
      if (tilted(t)) continue;
      if (held.length === 1 && this.canSwap(t, hd))
        offer(t, "swap", from(this.swapPos(t, hd.id)) * 1.6, () =>
          this.swapFor(t, hd),
        );
      const pose =
        hd.srf && td.srfTarget
          ? handSide(t, td, hd, fp, {
              lineUp: (y) => this.lineUp(t, hd, y, this.near / 4),
              snapV: (v) => this.snapV(v),
              snapA: (a) => this.snapA(a),
            })
          : null;
      if (pose)
        offer(t, "surface", pose.far, () => ({
          node: "surface",
          poses: this.poses.around(t, pose.pos, pose.rot, pose.roll),
        }));
    }
    const b = best as { t: CraftPart; make: () => Placement } | null;
    return b ? [b.make(), b.t.id] : [null, -1];
  }

  /** Nothing is in hand any more: no spot, no ghost, no points. */
  clear() {
    this.placement = null;
    this.snapKey = "";
    this.side = null;
    this.glide.set(0, 0, 0);
    this.discard(this.ghost);
    this.ghostCopies = 0;
    this.ghost.visible = true;
    this.dots.visible = false;
  }
  /** Once a frame, with a part in hand: what is left of the ghost's slide into (or out of) a spot. */
  slide(dt: number) {
    if (!this.ghostCopies) return;
    this.glide.multiplyScalar(Math.exp(-dt * 24));
    this.ghost.children[0].position.addVectors(this.ghostAt, this.glide);
  }
}
