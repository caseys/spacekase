import {
  boxCopies,
  usualBy,
  byOf,
  type AttachNode,
  type Craft,
  type CraftPart,
  type LoosePart,
} from "../vessel/craft";
import {
  facing,
  nodeOf,
  nodesOf,
  partDef,
  type PartNode,
} from "../vessel/catalog";
import { hung, moved as movedBy, partQ } from "../vessel/dock";
import { joinedAt } from "../vessel/joins";
import { add, conj, qRotate, qmul, qY, rotY, sub, type Vec3 } from "../sim/vec";
import { mirrorCopy, ringFree } from "./pointSym";
import { tilted, worldAt } from "./turns";

/** A picked-up subtree, relative to its root part (index 0). */
export type Held = LoosePart;
/** node: the point of the parent this copy takes, where it isn't the placement's (the points of a ring). */
export interface Pose {
  pos: Vec3;
  rot: number;
  pitch?: number;
  roll?: number;
  parent: CraftPart | null;
  node?: AttachNode;
  /** A reflection of the first copy, not a turn of it. */ flip?: true;
}
/** by: which of its own points the held part hangs by. replace: the parts (a symmetry group) whose place the one in hand takes. */
export interface Placement {
  node: AttachNode;
  by?: AttachNode;
  poses: Pose[];
  replace?: CraftPart[];
}

interface Host {
  craft: () => Craft;
  held: () => Held[] | null;
  sym: () => number;
  symMirror: () => boolean | "x";
  siblings: (p: CraftPart) => CraftPart[];
}

/** Where the part in hand and its symmetry copies go on: the points of the craft, and the pose of each copy. */
export class Poses {
  constructor(private readonly host: Host) {}
  private get craft() {
    return this.host.craft();
  }
  private get held() {
    return this.host.held();
  }
  private get sym() {
    return this.host.sym();
  }
  private get symMirror() {
    return this.host.symMirror();
  }
  private get siblings() {
    return this.host.siblings;
  }

  /** How far the parts in hand shift when they are turned, for the point c of the first to stay where it is. */
  private heldShift(held: Held[], c: Vec3): Vec3 {
    return sub(c, qRotate(partQ(held[0]), c));
  }
  /** In the air they turn about the middle of the first. */
  floatShift(held: Held[]): Vec3 {
    return this.heldShift(held, [0, partDef(held[0].part).h / 2, 0]);
  }
  /** The held parts as they go on at a pose: turned about the point they hang by, and in a mirror image reflected. */
  heldFor(held: Held[], node: AttachNode, pose: Pose, by?: AttachNode): Held[] {
    const h0 = held[0];
    if (!tilted(h0) && !h0.rot) return held;
    const d = partDef(h0.part);
    const at = pose.node ?? node;
    const on: Vec3 =
      at === "surface"
        ? [-d.srfR, d.srfY ?? d.h / 2, 0]
        : (nodeOf(d, by ?? usualBy(at))?.at ?? [0, 0, 0]);
    const shift = this.heldShift(held, on);
    return held.map((h) => {
      const rel = add(h.rel, shift);
      if (!pose.flip) return { ...h, rel };
      return {
        ...h,
        rel: [rel[0], rel[1], -rel[2]] as Vec3,
        rot: -h.rot,
        pitch: -h.pitch,
      };
    });
  }

  /** Nothing is on this point of p, p doesn't hang by it, and it isn't joined to another part's (joins.ts). */
  nodeFree(p: CraftPart, which: AttachNode) {
    if (p.parent >= 0 && byOf(p) === which) return false;
    return (
      !this.craft.parts.some((c) => c.parent === p.id && c.node === which) &&
      !joinedAt(this.craft, p, which)
    );
  }
  /** Which of the held part's own points it would hang by on point `x`: the usual end (its bottom, but its top under a point that looks down), else for a point straight up or down the first of its own looking the other way, else any; if nothing of the held is on it. */
  heldEnd(held: Held[], x: PartNode): AttachNode | null {
    const hd = partDef(held[0].part);
    const free = (n: AttachNode) =>
      !held.some((h) => h.parent === 0 && h.node === n);
    const face = facing(x);
    const usual =
      face > 0 || (!face && x.dir[1] > -0.5 && !hd.engine) ? "bottom" : "top"; // an engine on an arm: its nozzle outward
    if (nodeOf(hd, usual) && free(usual)) return usual;
    return (
      nodesOf(hd).find(
        ([n, y]) => (!face || facing(y) === -face) && free(n),
      )?.[0] ?? null
    );
  }
  /** Where the held part stands when its point `by` is put on point `node` of t. */
  heldOn(t: CraftPart, node: AttachNode, by: AttachNode): Pose {
    return {
      ...hung(
        t,
        nodeOf(partDef(t.part), node)!,
        nodeOf(partDef(this.held![0].part), by)!,
      ),
      parent: t,
    };
  }
  /** A point of t, in craft space. */
  nodeAt(t: CraftPart, node: AttachNode): Vec3 {
    return worldAt(t, nodeOf(partDef(t.part), node)!.at);
  }
  /** The held part on point `node` of t (by its own `by`), and its copies: on each of t's copies, or round the axis of t on a ring of its points. */
  stackPoses(t: CraftPart, node: AttachNode, by: AttachNode): Pose[] {
    const sibs = this.siblings(t).filter((s) => nodeOf(partDef(s.part), node));
    if (sibs.length > 1) return sibs.map((s) => this.heldOn(s, node, by));
    const one = this.heldOn(t, node, by);
    if (this.symMirror) {
      const c = mirrorCopy(t, node, this.symMirror, one, {
        by: nodeOf(partDef(this.held![0].part), by)!,
        free: (m) => this.nodeFree(t, m),
      });
      return c ? [one, c] : [one];
    }
    const ring = ringFree(t, node, this.sym, (m) => this.nodeFree(t, m));
    if (!ring || ring.length < 2) return [one];
    // Each copy is the first turned about the axis of t.
    const Q = partQ(t);
    return ring.map((r): Pose => {
      if (!tilted(t) && !tilted(one)) {
        return {
          pos: add(t.pos, rotY(sub(one.pos, t.pos), r.a)),
          rot: one.rot + r.a,
          parent: t,
          node: r.node,
        };
      }
      const q = qmul(qmul(Q, qY(r.a)), conj(Q));
      return {
        ...movedBy(one, { q, p: sub(t.pos, qRotate(q, t.pos)) }),
        parent: t,
        node: r.node,
      };
    });
  }

  /** A side placement on t with its symmetry copies: round the axis, or on each of t's own copies. */
  around(t: CraftPart, pos: Vec3, rot: number, roll = 0): Pose[] {
    // A lean with the hull's side (surfacePose) is the same on every copy: reflected or turned about the axis, the wall leans alike.
    return this.copiesAround(t, pos, rot, roll).map((p) =>
      roll && !p.roll && !p.pitch ? { ...p, roll } : p,
    );
  }
  private copiesAround(
    t: CraftPart,
    pos: Vec3,
    rot: number,
    roll: number,
  ): Pose[] {
    // On a flat-sided part the copies are reflections, not turns: left and right, and with four, front and back too.
    if (partDef(t.part).box && !tilted(t) && this.siblings(t).length < 2) {
      return boxCopies(t, pos, rot, this.symMirror ? 2 : this.sym || 1).map(
        (c) => ({
          ...c,
          parent: t,
        }),
      );
    }
    const onAxis = Math.hypot(t.pos[0], t.pos[2]) < 0.01;
    if (
      !onAxis &&
      !(
        this.symMirror === "x" &&
        Math.abs(t.pos[0]) < 0.01 &&
        this.siblings(t).length < 2
      )
    ) {
      // (on the middle plane a part by itself can have a left and a right)
      // The copies of a part go round the axis of what they hang on, when that is one part; else round the rocket's.
      const on = this.siblings(t).every((s) => s.parent === t.parent)
        ? this.craft.parts.find((q) => q.id === t.parent)
        : undefined;
      const x = on?.pos[0] ?? 0;
      const z = on?.pos[2] ?? 0;
      // Copies turned about a tilted part (or its arms): each takes the place t's does, carried over by the turn that took t to it.
      if (!t.mirror && (this.siblings(t).some(tilted) || (on && tilted(on)))) {
        const Qt = partQ(t);
        return this.siblings(t).map((s) => {
          const q = qmul(partQ(s), conj(Qt));
          return {
            ...movedBy(
              { pos, rot, pitch: 0, roll },
              { q, p: sub(s.pos, qRotate(q, t.pos)) },
            ),
            parent: s,
          };
        });
      }
      return this.siblings(t).map((s) =>
        t.mirror && s !== t
          ? t.mirror === "x"
            ? {
                pos: [2 * x - pos[0], pos[1], pos[2]],
                rot: Math.PI - rot,
                parent: s,
                flip: true as const,
              }
            : {
                pos: [pos[0], pos[1], 2 * z - pos[2]],
                rot: -rot,
                parent: s,
                flip: true as const,
              }
          : {
              pos: add(rotY(sub(pos, [x, 0, z]), s.rot - t.rot), [x, 0, z]),
              rot: rot + s.rot - t.rot,
              parent: s,
            },
      );
    }
    if (this.symMirror === "x") {
      return Math.abs(pos[0]) < 0.01
        ? [{ pos, rot, parent: t }]
        : [
            { pos, rot, parent: t },
            {
              pos: [-pos[0], pos[1], pos[2]],
              rot: Math.PI - rot,
              parent: t,
              flip: true,
            },
          ];
    }
    // Mirror copies reflect across the vertical plane through the craft's x axis (z → −z).
    if (this.symMirror && Math.abs(pos[2]) < 0.01)
      return [{ pos, rot, parent: t }]; // on the mirror plane: its own reflection
    if (this.symMirror) {
      return [
        { pos, rot, parent: t },
        { pos: [pos[0], pos[1], -pos[2]], rot: -rot, parent: t, flip: true },
      ];
    }
    const n = this.sym || 1; // all alike: points only
    return Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n;
      return { pos: rotY(pos, a), rot: rot + a, parent: t };
    });
  }
}
