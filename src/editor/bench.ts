import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { inWorld } from "../plugins/manifests";
import { priceOf, stepsOf } from "../progress/parts";
import { secret } from "../progress/steps";
import { BODIES, BODY_ORDER } from "../sim/bodies";
import {
  conj,
  dot,
  norm,
  qAxisAngle,
  qmul,
  qRotate,
  rotY,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { PARTS, nodeOf, partDef, type PartDef } from "../vessel/catalog";
import { partQ } from "../vessel/dock";
import { applyDrop, stageItems, type StageItem } from "../vessel/staging";
import type { Earning } from "../world/earning";
import { extras } from "./extras";
import type { Palette } from "./palette";
import type { Placing } from "./placement";
import type { Held, Poses } from "./poses";
import type { ShipPanel } from "./shipPanel";
import { remember } from "./sortParts";
import { keepWhere } from "./where";
import type { Craft, CraftPart } from "../vessel/craft";
import type { MenuRow } from "../ui/partMenu";
import type { AutoRules } from "./autoRules";
import { paintRow, type PaintChoice } from "./paintRow";
import type { PartGroup, PartRows } from "./partRows";

/** The ship as a whole: vacuum Δv, m/s; thrust to weight at liftoff (null: none); kg; m; what is wrong with it. */
export interface Facts {
  dv: number;
  twr: number | null;
  mass: number;
  height: number;
  warn: string;
}
/** What the palette's tools say and do. */
export type Tool =
  | "undo"
  | "redo"
  | "sym"
  | "snap"
  | "angle"
  | "mass"
  | "lift"
  | "thrust"
  | "rcs"
  | "balance"
  | "lay"
  | "fresh"
  | "save";
export interface BenchState {
  /** Goes up with every change. */
  version: number;
  craft: Craft;
  facts: Facts | null;
  sym: string;
  snap: boolean;
  angle: number;
  mass: boolean;
  lift: boolean;
  thrust: boolean;
  /** The thrusters' overlay (balanceShow.ts). */ rcs: boolean;
  lying: boolean;
  holding: boolean;
  /** Where it is launched from (null: no site yet). */
  site: string | null;
}
/** A stage: what it fires, and what that gives (null: no engine burns in it). */
export interface StageNow {
  items: StageItem[];
  dv: number | null;
}
/** The staging as it is, first to fire first; the figures are for the world and air chosen. Worked out anew each call: ask after a change. */
export interface StagesNow {
  list: StageNow[];
  dv: number;
  twr: number | null;
  /** "Tellus, sea level". */
  where: string;
}
/** What is dragged in the staging, and where it lands (applyDrop in vessel/staging.ts). */
export interface StageFrom {
  e: number;
  ids: number[] | null;
}
export type StageTo = { before: number } | { into: number };
export interface World {
  id: number;
  name: string;
  /** Set in under its planet. */
  moon: boolean;
  on: boolean;
}

/**
 * The builder (editor.ts) as hands use it (vrBuilder.ts): the same craft, rules, undo and sounds as with a pointer. Places
 * are the model's own, m of the real ship from the floor up; near is how close counts as near there.
 */
export interface Bench {
  scene: THREE.Scene;
  /** The floor and lamps. */
  room: THREE.Group;
  /** The ship: put it where, and as large, as it is to be seen. */
  model: THREE.Group;
  /** What can be lifted: the ship's parts, and those set down beside it. */
  parts: THREE.Group;
  loose: THREE.Group;
  tools: Record<Tool, () => unknown>;
  state(): BenchState;
  /** What the thrusters' overlay says while it is on: what the part with this id adds, else (null, or one that adds nothing) what is left to say of the ship. */
  balance(id: number | null): string[];
  /** The parts there are. */
  list(): PartDef[];
  /** Why a part can't be had yet ("": it can). */
  lock(d: PartDef): string;
  /** What a part costs (null: nothing has to be paid for in this world). */
  price(d: PartDef): number | null;
  /** The settings of one part. Those like it by symmetry change along. */
  part: {
    /** It and those like it by symmetry (empty: it is gone). */
    twins(id: number): number[];
    /** Its settings, as the page's part menu has them. Anew after each change: what one of them does may change the rest. */
    rows(id: number): { group: PartGroup; row: MenuRow }[];
    /** A copy of it, with what hangs on it, into the hand. */
    copy(id: number, at: THREE.Vector3, near: number): void;
    /** It goes, with what hangs on it: a step to undo. */
    remove(id: number): void;
  };
  stages: {
    now(): StagesNow;
    move(from: StageFrom, to: StageTo): void;
    /** Back in the usual order. */
    auto(): void;
    /** What the figures can be for. */
    worlds(): World[];
    /** null: that world has no air to choose. */
    vacuum(): boolean | null;
    where(w: { body?: number; vacuum?: boolean }): void;
  };
  /** The ship's paint, as the page's "Ship paint" row has it. */
  paint(): PaintChoice;
  /** What the ship is called. Not a step to undo, as on the page. */
  name(text: string): void;
  /** Change the design: a step to undo. */
  edit(f: (c: Craft) => void): void;
  /** Its action buttons. */
  auto: AutoRules;
  begin(say: (text: string) => void, buzz: (ms: number) => void): void;
  /** Back to the page. */
  end(): void;
  /** A new part into the hand. */
  take(d: PartDef, at: THREE.Vector3, near: number): void;
  /** One of `parts` or `loose`, with what hangs on it. */
  lift(o: THREE.Object3D, at: THREE.Vector3, near: number): void;
  /** wrist: how the hand has turned since it took the part, in the model's axes; it turns along. */
  move(at: THREE.Vector3, near: number, wrist: THREE.Quaternion): void;
  /** Turn it a step, 1 to the left or -1. */
  turn(way: 1 | -1): void;
  /** With a part in hand, another like it (vrBuilder.ts says when). false: there is none to be had just now. */
  copy(): boolean;
  /** Let go: it goes where it has clicked on (true), else stays there. bin: it goes away. */
  drop(bin: boolean): boolean;
  /** Each frame. */
  step(dt: number): void;
}

/** What the headset's hands need of the builder. */
interface Host {
  scene: THREE.Scene;
  room: THREE.Group;
  model: THREE.Group;
  craftGroup: THREE.Group;
  looseGroup: THREE.Group;
  poses: Poses;
  spot: Placing;
  ship: ShipPanel;
  rows: PartRows;
  palette: Palette;
  tools: Bench["tools"];
  auto: () => AutoRules;
  earning: () => Earning | null;
  craft: () => Craft;
  balance: (id: number | null) => string[];
  /** The tools as they are set, and where it is launched from. */
  shows: () => Omit<BenchState, "version" | "craft" | "facts" | "holding">;
  name: (text: string) => void;
  held: () => Held[] | null;
  setHeld: (h: Held[]) => void;
  carry: () => { id: number; moved: boolean } | null;
  grip: () => THREE.Vector3 | null;
  setGrip: (g: THREE.Vector3 | null) => void;
  /** Only this part, with no handles on it (null: none). */
  select: (id: number | null) => void;
  /** How high the craft is shown above where it is in its own space. */
  lift: () => number;
  snapOn: () => boolean;
  angleStep: () => number;
  snapA: (a: number) => number;
  siblings: (p: CraftPart) => CraftPart[];
  paintRow: (ps: CraftPart[]) => MenuRow[];
  grab: (d: PartDef) => void;
  copyPart: (p: CraftPart) => void;
  liftPart: (ptr: number, x: number, y: number, p: CraftPart) => void;
  liftLoose: (ptr: number, x: number, y: number, i: number) => void;
  turnBy: (q: Quat) => void;
  turnHeld: (axis: Vec3) => void;
  commit: () => void;
  putBack: () => void;
  setDown: () => void;
  clearHeld: () => void;
  dropHeld: () => void;
  deleteSel: () => void;
  change: (f: (c: Craft) => void) => void;
  pushUndo: () => void;
  /** Forget the last step to undo. */
  dropUndo: () => void;
  autoStage: () => void;
  rebuild: () => void;
  /** Model files have come since it was last asked. */
  modelsCame: () => boolean;
  pose: () => void;
  /** Upright or on its belly, as it was on the page. */
  lay: () => void;
}

/** The builder by hand, in a headset (vrBuilder.ts). */
export class Hands {
  /** A headset has the builder now. */
  on = false;
  constructor(private readonly h: Host) {}
  /** Where the hand has what it carries, craft space (null: the pointer carries it), and how near is near, m there. */
  hand: THREE.Vector3 | null = null;
  near = 1;
  /** The wrist's turn as it is given to what the hand holds: in the model's axes, as it lies on the held parts (in the axes of the spot), and the spot whose direction it keeps ("": none). */
  private wrist: { set: Quat; on: Quat; spot: string } | null = null;
  private handStart: {
    at: THREE.Vector3;
    moved: boolean;
    /** It holds a copy that hasn't gone anywhere yet: let go now, there is none. */
    copy?: boolean;
  } | null = null;
  private onBuzz: ((ms: number) => void) | null = null;
  private onSay: ((text: string) => void) | null = null;
  /** Goes up with every change of the design or of what is shown of it. */
  version = 0;
  buzz(ms: number) {
    if (this.onBuzz) this.onBuzz(ms);
    else navigator.vibrate?.(ms);
  }
  say(text: string) {
    this.onSay?.(text);
  }
  /** Let go of what the hand carries. bin: over the palette. */
  private letGo(bin: boolean) {
    const moved = this.handStart?.moved;
    const c = this.h.carry();
    const stays = !moved && (!!c || !!this.handStart?.copy);
    const on = !!this.h.held() && !stays && !bin && !!this.h.spot.placement;
    if (this.h.held() && c && !moved) this.h.putBack();
    else if (this.h.held() && this.handStart?.copy && !moved) this.h.dropHeld();
    else if (this.h.held() && bin) {
      audio.play("ed_drop", { bus: "ui" });
      this.h.dropHeld();
    } else if (this.h.held() && this.h.spot.placement) {
      audio.play("ed_attach", { bus: "ui" });
      this.h.commit();
      if (c) this.h.dropUndo(); // a move is one step to undo
    } else if (this.h.held()) {
      audio.play("ed_drop", { bus: "ui" });
      this.h.setDown();
    }
    this.hand = this.handStart = null;
    return on;
  }
  /**
   * Another like what the hand holds. A part off the ship goes back where it was, and the hand has a copy of it; one
   * that is new, or lay beside the ship, is put down here first (false: a copy that hasn't been anywhere).
   */
  private copyHeld() {
    const { h, hand } = this;
    const held = h.held();
    const grip = h.grip();
    const c = h.carry();
    if (!held || !hand || (this.handStart?.copy && !this.handStart.moved))
      return false;
    if (c && c.id >= 0) {
      h.putBack();
      h.copyPart(h.craft().parts.find((p) => p.id === c.id)!);
    } else {
      const like = held.map((p) => ({ ...p, ...extras(p) }));
      this.letGo(false);
      h.clearHeld();
      h.setHeld(like);
      audio.play("ed_pick", { bus: "ui" });
    }
    this.hand = hand;
    h.setGrip(grip); // it stays where it was in the hand
    this.handStart = { at: hand.clone(), moved: false, copy: true };
    this.wrist = null;
    h.spot.updatePlacement();
    return true;
  }
  /** The hand is there now, craft space from the floor up. near: how close counts as near, m. */
  private handAt(at: THREE.Vector3, near: number) {
    this.near = near;
    this.hand = at.clone().setY(at.y - this.h.lift());
    const s = (this.handStart ??= { at: this.hand.clone(), moved: false });
    s.moved ||= s.at.distanceTo(this.hand) > near * 0.3;
    const c = this.h.carry();
    if (c) c.moved = s.moved;
  }
  /**
   * The hand has turned so since it took the part, and what it holds turns with it: by steps of the angle where that
   * snaps. On a point or a side, which way it faces is theirs, and only the turn about that counts. true: it turned.
   */
  private followWrist(wrist: THREE.Quaternion) {
    const pl = this.h.spot.placement;
    const pose = pl?.poses[0];
    let w: Quat = [wrist.x, wrist.y, wrist.z, wrist.w];
    let axis: Vec3 | null = null;
    const on = pose?.parent;
    if (pl?.replace)
      w = [0, 0, 0, 1]; // it stands as the one it replaces
    else if (pl && pose && on)
      axis =
        pl.node === "surface"
          ? rotY([1, 0, 0], pose.rot)
          : norm(
              qRotate(
                partQ(on),
                nodeOf(partDef(on.part), pose.node ?? pl.node)!.dir,
              ),
            );
    const was = this.wrist;
    const spot = axis ? this.h.spot.snapKey : "";
    const same = was?.spot === spot;
    let to: Quat;
    if (axis) {
      // (the part of the turn that is about the axis)
      const a = 2 * Math.atan2(dot([w[0], w[1], w[2]], axis), w[3]);
      const round = Math.atan2(Math.sin(a), Math.cos(a));
      w = qAxisAngle(axis, round);
      to = qAxisAngle(axis, this.h.snapA(round));
    } else
      to =
        pl?.replace || !this.h.snapOn()
          ? w
          : this.tidy(wrist, same ? was.set : null);
    const apart = (a: Quat, b: Quat) =>
      2 *
      Math.acos(
        Math.min(
          1,
          Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]),
        ),
      );
    // It stays on its step until the hand is clearly nearer another one.
    const keep =
      same &&
      this.h.snapOn() &&
      apart(w, to) > apart(w, was.set) - this.h.angleStep() / 5;
    const set = keep ? was.set : to;
    if (same && this.h.snapOn() && apart(set, was.set) > 0.01) this.buzz(4);
    const P: Quat = pose && !pl.replace ? partQ(pose) : [0, 0, 0, 1];
    const now = qmul(qmul(conj(P), set), P);
    const before: Quat = was?.on ?? [0, 0, 0, 1];
    if (apart(now, before) < 1e-4) {
      this.wrist = { set, on: before, spot };
      return false;
    }
    this.wrist = { set, on: now, spot };
    this.h.turnBy(qmul(now, conj(before)));
    // (turned on purpose: let go now, it is not put back)
    if (this.handStart && apart(set, [0, 0, 0, 1]) > 0.05) {
      this.handStart.moved = true;
      const c = this.h.carry();
      if (c) c.moved = true;
    }
    this.poseGhost();
    return true;
  }
  /**
   * The wrist's turn for a part that is clear of the ship: tipped over by quarter turns only, and turned about what is
   * up for it by the angle's steps. Let go anywhere, it stands or lies as if set down, not as the hand happened to be.
   * was: the turn it has now; it tips over only once the hand is well past half way.
   */
  private tidy(wrist: THREE.Quaternion, was: Quat | null): Quat {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(wrist);
    const old = was && qRotate(was, [0, 1, 0]);
    let to = AXES[0];
    let most = -Infinity;
    for (const a of AXES) {
      const stays = old && dot(old, [a.x, a.y, a.z]) > 0.99;
      const k = up.dot(a) + (stays ? 0.25 : 0);
      if (k > most) [to, most] = [a, k];
    }
    const base = new THREE.Quaternion().setFromUnitVectors(AXES[0], to);
    // (what is left once it is tipped that way: a turn about that)
    const t = new THREE.Quaternion()
      .setFromUnitVectors(up, to)
      .multiply(wrist)
      .multiply(base.clone().invert());
    const a = 2 * Math.atan2(t.x * to.x + t.y * to.y + t.z * to.z, t.w);
    const round = this.h.snapA(Math.atan2(Math.sin(a), Math.cos(a)));
    const q = new THREE.Quaternion().setFromAxisAngle(to, round).multiply(base);
    return [q.x, q.y, q.z, q.w];
  }
  /** The ghosts' parts as the held ones are turned now. */
  private poseGhost() {
    const pl = this.h.spot.placement;
    this.h.spot.ghost.children.forEach((g, i) => {
      const held = pl
        ? this.h.poses.heldFor(this.h.held()!, pl.node, pl.poses[i], pl.by)
        : this.h.held()!;
      held.forEach((h, j) => {
        g.children[j].position.set(...h.rel);
        g.children[j].rotation.set(h.pitch, h.rot, h.roll, "YXZ");
      });
    });
  }
  /** What the headset's builder may do with this one. */
  get bench(): Bench {
    return (this.made ??= this.makeBench());
  }
  private made: Bench | null = null;
  private makeBench(): Bench {
    const { h } = this;
    return {
      scene: h.scene,
      room: h.room,
      model: h.model,
      parts: h.craftGroup,
      loose: h.looseGroup,
      tools: h.tools,
      balance: h.balance,
      state: () => ({
        version: this.version,
        craft: h.craft(),
        facts: h.ship.facts,
        holding: !!h.held(),
        ...h.shows(),
      }),
      list: () => {
        const e = h.earning();
        const x = e?.on ? e.now : null;
        return PARTS.filter(
          (d) =>
            !d.hidden &&
            (!d.plugin || inWorld(d.plugin)) &&
            !(
              x && stepsOf(d).some((s) => !x.steps.has(s) && secret(s, x.done))
            ),
        );
      },
      lock: (d) => (h.earning()?.on ? h.palette.lockOf(d) : ""),
      price: (d) => (h.earning()?.on ? priceOf(d) : null),
      part: this.benchPart(),
      stages: this.benchStages(),
      paint: () => paintRow(h.craft().theme, (id) => h.rows.setTheme(id))[0],
      name: (text) => {
        h.name(text);
        this.version++;
      },
      edit: (f) => h.change(f),
      auto: h.auto(),
      begin: (say, buzz) => {
        h.dropHeld();
        h.select(null);
        this.on = true;
        this.onSay = say;
        this.onBuzz = buzz;
        h.rebuild();
      },
      end: () => {
        if (h.held()) this.letGo(!h.carry());
        this.on = false;
        this.hand = this.handStart = this.onSay = this.onBuzz = null;
        h.model.matrixAutoUpdate = true;
        h.model.position.set(0, 0, 0);
        h.model.quaternion.identity();
        h.model.scale.setScalar(1);
        h.lay();
      },
      take: (d, at, near) => {
        this.hand = this.handStart = this.wrist = null;
        this.handAt(at, near);
        remember(d.id);
        h.grab(d);
      },
      lift: (o, at, near) => {
        this.hand = this.handStart = this.wrist = null;
        this.handAt(at, near);
        const { pid, loose } = o.userData as { pid?: number; loose?: number };
        const p = h.craft().parts.find((q) => q.id === pid);
        if (p) h.liftPart(-1, 0, 0, p);
        else if (loose !== undefined) h.liftLoose(-1, 0, 0, loose);
      },
      move: (at, near, wrist) => {
        if (!h.held()) return;
        this.handAt(at, near);
        this.followWrist(wrist); // by the spot it was on
        const spot = h.spot.snapKey;
        h.spot.updatePlacement();
        if (h.spot.snapKey !== spot && this.followWrist(wrist))
          h.spot.updatePlacement();
      },
      turn: (way) => {
        if (!h.held()) return;
        if (this.handStart) this.handStart.moved = true;
        h.turnHeld([0, way, 0]);
      },
      copy: () => this.copyHeld(),
      drop: (bin) => this.letGo(bin),
      step: (dt) => {
        if (h.modelsCame()) {
          h.rebuild();
          h.spot.ghostCopies = 0;
          if (h.held()) h.spot.drawGhost();
        }
        h.auto().step(dt);
        h.pose();
        if (h.held()) h.spot.slide(dt);
      },
    };
  }
  /** One part's settings, for the glass. */
  private benchPart(): Bench["part"] {
    const { h } = this;
    const find = (id: number) => h.craft().parts.find((p) => p.id === id);
    return {
      twins: (id) => {
        const p = find(id);
        return p ? h.siblings(p).map((q) => q.id) : [];
      },
      rows: (id) => {
        const p = find(id);
        if (!p) return [];
        const paints = h.paintRow([p]);
        return [
          ...h.rows.grouped([p]),
          ...paints.map((row) => ({ group: "paint" as const, row })),
        ];
      },
      copy: (id, at, near) => {
        const p = find(id);
        if (!p) return;
        this.hand = this.handStart = this.wrist = null;
        this.handAt(at, near);
        h.copyPart(p);
        this.handStart!.copy = true;
      },
      remove: (id) => {
        h.select(id);
        audio.play("ed_drop", { bus: "ui" });
        h.deleteSel();
        h.select(null);
      },
    };
  }
  private benchStages(): Bench["stages"] {
    const { h } = this;
    const { ship } = h;
    const { where } = ship;
    const air = () => !!BODIES[where.body].atmosphere;
    return {
      now: () => {
        const { here, dv, twr, wrong } = ship.figures();
        const list = stageItems(h.craft()).map((items, e) => {
          const p = here.find((x) => x.k === e + 1);
          const pushes = p && (p.mdot || p.twrSL > 0);
          return { items, dv: pushes ? p.dvSL : wrong.has(e) ? 0 : null };
        });
        const { name } = BODIES[where.body];
        const high = where.vacuum || !air();
        return {
          list,
          dv,
          twr,
          where: `${name}, ${high ? "vacuum" : "sea level"}`,
        };
      },
      move: (from, to) => h.change((c) => applyDrop(c, from, to)),
      auto: () => {
        h.pushUndo();
        h.autoStage();
        h.rebuild();
      },
      worlds: () =>
        BODY_ORDER.filter((b) => !b.star).map(({ id, name, parent }) => ({
          id,
          name,
          moon: parent !== null && !BODIES[parent].star,
          on: id === where.body,
        })),
      vacuum: () => (air() ? where.vacuum : null),
      where: ({ body, vacuum }) => {
        if (body !== undefined) where.body = body;
        if (vacuum !== undefined) where.vacuum = vacuum;
        keepWhere(where);
        ship.drawStages();
        this.version++;
      },
    };
  }
}
/** The ways a part clear of the ship can have its top: up first. */
const AXES = [
  [0, 1, 0],
  [0, -1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));
