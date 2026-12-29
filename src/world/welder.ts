import { movedTo, movesNow } from "../vessel/pose";
import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import type { Fleet } from "../render/fleet";
import type { PartHit, RocketView } from "../render/rocket";
import { BEAM, WeldView } from "../render/weldView";
import { BODIES, spin } from "../sim/bodies";
import { HALF, stand } from "../sim/evaPose";
import { stillSave } from "../sim/idle";
import type { EvaSnap, FlightSave, Snapshot } from "../sim/protocol";
import {
  Quat,
  Vec3,
  add,
  conj,
  len,
  norm,
  qAxisAngle,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
} from "../sim/vec";
import { groundHeight, surfaceNormal } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import type { Compiled, Craft } from "../vessel/craft";
import { baseOf, type Side } from "../vessel/dock";
import {
  cantTake,
  fit,
  grab,
  kgs,
  sizeOf,
  take,
  type Grab,
  type Spot,
} from "../vessel/weld";
import type { Idle } from "./live";
import { packItem, type PackDest, type Unpack } from "../app/weldPack";
import type { Item } from "../vessel/items";
import { atBody, atWorld, qFixedTurn } from "../sim/axis";
import { lostIn } from "../sim/switches";

/** m from whoever holds the tool. */
const REACH = 15;
/** m a piece can be taken from the ship it is off before it goes back; s to cut or weld. */
const LEASH = 60;
const CUT = 0.9;
const WELD = 0.8;
const STEP = Math.PI / 12;

/** What is to be done: the parts off `from` (null: the ship being flown), and where they go. */
export interface Job {
  from: string | null;
  heads: number[];
  g: number;
  /** How much more than usual whoever has the tool can lift. */ lift: number;
  to:
    | { ship: string | null; spots: Spot[] }
    | { ground: { body: number; pf: Vec3; q: Quat } }
    /** Let go in space at time t. */
    | { space: { body: number; t: number; r: Vec3; v: Vec3; q: Quat } }
    /** Packed away, into a free place of whoever holds the tool or a locker. */
    | { pack: PackDest };
  /** A packed part unpacked onto the ship in `from`: nothing is taken off any ship. */
  unpack?: Unpack;
}
interface Host {
  rocket(): RocketView;
  craft(): Compiled;
  flown(): Craft;
  snap(): Snapshot | null;
  fleet: Fleet<Idle>;
  idle(id: string): Idle | undefined;
  craftOf(i: Idle): Craft | null;
  camera: THREE.PerspectiveCamera;
  /** In a headset the right hand has the tool, and aims it. */
  worn(): boolean;
  /** What that hand points along, scene axes. Null: it isn't there. */
  hand(): THREE.Ray | null;
  /** How much more than usual whoever has the tool lifts. */
  lift(): number;
  /** True once it is done. */
  run(j: Job): Promise<boolean>;
  /** Where a packed thing goes, or why it can't. */
  packTo(item: Item): PackDest | string;
  say(m: string): void;
}
/** Once a frame: the time, places relative to the view's centre, and the ship being flown and whoever has the tool as they are drawn (relative to their planets). */
export interface Frame {
  t: number;
  dt: number;
  rel(body: number, r: Vec3): Vec3;
  ship: { body: number; r: Vec3; v: Vec3; q: Quat };
  who: EvaSnap;
  at: { r: Vec3; v: Vec3; q: Quat };
}
interface Hover {
  ship: string | null;
  side: Side;
  b: Grab;
  why: string | null;
  name: string;
  at: Vec3;
}
interface Held {
  ship: string | null;
  heads: number[];
  off: Set<number>;
  ids: Set<number>;
  piece: Side;
  b: Grab;
  name: string;
  size: ReturnType<typeof sizeOf>;
  r: number;
  /** A new part out of a pack: it is on no ship, and can only be welded on. */
  fresh?: Unpack;
}
type Place = { to: Job["to"]; what: "weld" | "ground" | "space" } | null;
/** Where a command points the tool in place of the mouse: at a part of a ship, or at the ground so many metres ahead. */
export type Aim = { ship: string | null; part: number } | { ahead: number };

const vec = (v: Vec3) => new THREE.Vector3(...v);
const arr = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
const quat = (q: Quat) => new THREE.Quaternion(...q);

/** The tool somebody outside takes parts off ships with, and puts them back: a cutting and welding laser, and a beam that carries. */
export class Welder {
  readonly view = new WeldView();
  on = false;
  private hover: Hover | null = null;
  private held: Held | null = null;
  private place: Place = null;
  private tip = "";
  private bad = false;
  /** Cutting loose, or welding on: s left. */
  private work: {
    left: number;
    done: () => void;
    at: () => Vec3 | null;
    weld: boolean;
  } | null = null;
  private turn = 0;
  private pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  private lookT = 0;
  private known = new Map<string, string | null>();
  private busy = false;
  /** What the tool points at that a press would do something with, or say why not. */
  private aimed: Vec3 | null = null;
  private buzz = 0;
  private readonly label = document.createElement("div");

  constructor(
    private readonly h: Host,
    canvas: HTMLElement,
  ) {
    this.label.id = "weldTip";
    this.label.hidden = true;
    document.body.append(this.label);
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse")
        this.pointer = { x: e.clientX, y: e.clientY };
    });
  }
  private get touch() {
    return document.body.classList.contains("touch");
  }
  private get press() {
    return this.touch ? "Tap" : "Click";
  }
  get holding() {
    return !!this.held;
  }
  /** In a headset: where the trigger of the hand that has the tool does something now. (Let go in space from the watch: that trigger flies them up.) */
  get aim(): THREE.Vector3 | null {
    const free = this.on && !this.work && !this.busy;
    return free && this.aimed ? vec(this.aimed) : null;
  }
  /** What a click would do now, for the panel. */
  get does(): string | null {
    return !this.held || this.work
      ? null
      : this.place
        ? { weld: "Weld it on", ground: "Set it down", space: "Let it go" }[
            this.place.what
          ]
        : "Put it somewhere";
  }

  toggle() {
    if (this.on) this.off();
    else {
      this.on = true;
      this.known.clear();
      audio.play("ed_pick", { bus: "effects", route: "hull", gain: 0.6 });
    }
  }
  off() {
    if (!this.on) return;
    this.back(false);
    this.on = false;
    this.hover = null;
    this.view.light(null, 0);
    this.view.beam(null, 0);
    this.aimed = null;
    this.label.hidden = true;
  }
  /** Put back what is held, where it was. */
  back(say = true) {
    if (this.busy) return;
    this.work = null;
    this.place = null;
    if (!this.held) return;
    this.show(this.held, true);
    this.held = null;
    this.view.hold(null);
    this.known.clear();
    if (say) {
      audio.play("ed_unsnap", { bus: "effects", route: "hull" });
      this.h.say("Put back where it was");
    }
  }
  turnBy(n: number) {
    if (this.held) {
      this.turn += n * STEP;
      audio.play("ed_tick", { bus: "effects", route: "hull", gain: 0.5 });
    }
  }
  click(e?: { clientX: number; clientY: number; pointerType: string }) {
    if (e) this.pointer = { x: e.clientX, y: e.clientY };
    if (!this.on || this.busy || this.work) return;
    if (this.held) {
      if (e && e.pointerType !== "mouse") return; // a tap only says where: a button does it
      return this.put();
    }
    this.lookT = 0;
    this.wantCut = true;
  }
  private wantCut = false;

  // ---- What is there --------------------------------------------------------------------------------
  /** A ship as it is now, as far as taking it apart goes. */
  private side(ship: string | null): Side | null {
    if (ship !== null) {
      const i = this.h.idle(ship);
      const craft = i && this.h.craftOf(i);
      return i?.craft && craft
        ? { name: i.v.name, craft, c: i.craft, s: i.v.state }
        : null;
    }
    const s = this.h.snap();
    const c = this.h.craft();
    if (!s || s.mode === "destroyed") return null;
    const save: FlightSave = {
      ...stillSave(s, c),
      q: s.q,
      stageIdx: s.stageIdx,
      prop: s.prop,
      lost: [...lostIn(s.switches)],
      mods: s.mods,
      mode: s.mode === "rails" && s.thrust > 0 ? "flight" : s.mode,
      crew: { aboard: s.crew.aboard, out: [] },
      pad: s.pad,
    };
    return { name: c.name, craft: this.h.flown(), c, s: save };
  }
  private poseOf(
    ship: string | null,
    f: Frame,
  ): { body: number; r: Vec3; q: Quat; base: number } | null {
    if (ship === null) {
      const s = this.h.snap()!;
      return { ...f.ship, base: baseOf(this.h.craft(), s) };
    }
    const i = this.h.idle(ship);
    return i?.craft
      ? { ...this.poseIdle(i, f.t), base: baseOf(i.craft, i.v.state) }
      : null;
  }
  poseIdle: (i: Idle, t: number) => { body: number; r: Vec3; q: Quat } = () => {
    throw new Error("not set");
  };
  private show(h: Held, on: boolean) {
    const r = this.h.rocket();
    const parts = h.ship === null ? null : this.h.fleet.partsOf(h.ship);
    for (const i of h.off) {
      const m =
        h.ship === null
          ? r.torn.has(i)
            ? undefined
            : r.partMesh(i)
          : parts?.[i];
      if (m) m.visible = on;
    }
  }
  private ray() {
    if (this.pointed && this.now) return this.fromThem(this.now, this.pointed);
    const r = new THREE.Raycaster();
    const worn = this.h.worn();
    const hand = worn && this.h.hand();
    if (hand) r.ray.copy(hand);
    else
      r.setFromCamera(
        // (a headset without that hand: straight ahead)
        worn
          ? new THREE.Vector2()
          : new THREE.Vector2(
              (this.pointer.x / innerWidth) * 2 - 1,
              -(this.pointer.y / innerHeight) * 2 + 1,
            ),
        this.h.camera,
      );
    r.camera = this.h.camera;
    return r;
  }
  private hit(
    ray: THREE.Raycaster,
  ): (PartHit & { ship: string | null }) | null {
    const h = this.held;
    const none = new Set<number>();
    const own =
      this.h.snap()?.mode === "destroyed"
        ? null
        : this.h.rocket().hitPart(ray, h?.ship === null ? h.off : none);
    const other = this.h.fleet.hitPart(
      ray,
      200,
      (id, i) => h?.ship === id && h.off.has(i),
    );
    return own && (!other || own.dist <= other.dist)
      ? { ...own, ship: null }
      : other;
  }
  /** The ground a ray meets, in the planet's own frame. */
  private ground(
    ray: THREE.Raycaster,
    f: Frame,
    most: number,
  ): { pf: Vec3; dist: number } | null {
    const B = BODIES[f.who.body];
    const from = atBody(
      B,
      f.t,
      add(f.at.r, sub(arr(ray.ray.origin), f.rel(f.who.body, f.at.r))),
    );
    const dir = atBody(B, f.t, arr(ray.ray.direction));
    const under = (x: number) => {
      const p = add(from, scale(dir, x));
      return len(p) - B.radius < groundHeight(B.id, norm(p), B.radius);
    };
    let lo = 0;
    for (let x = 0.5; x <= most; x += 0.5) {
      if (!under(x)) {
        lo = x;
        continue;
      }
      let hi = x;
      for (let n = 0; n < 8; n++) {
        const m = (lo + hi) / 2;
        if (under(m)) hi = m;
        else lo = m;
      }
      return { pf: add(from, scale(dir, hi)), dist: hi };
    }
    return null;
  }
  private g(f: Frame) {
    const B = BODIES[f.who.body];
    const r = len(f.at.r);
    return r > B.radius + B.railsFloor ? 0 : B.mu / (r * r);
  }

  // ---- Once a frame ------------------------------------------------------------------------------------
  /** Returns where the tool points (relative to the view's centre), for whoever holds it to aim at. */
  frame(f: Frame | null): Vec3 | null {
    if (!this.on) return null;
    if (!f || f.who.mode === "tumble" || f.who.mode === "swim") {
      this.off();
      return null;
    }
    this.now = f;
    this.frames++;
    if (this.held) {
      this.show(this.held, false);
      this.carry(f);
    } else this.look(f);
    if (this.work && !this.busy) {
      const at = this.work.at();
      if (!at) this.work = null;
      else if ((this.work.left -= f.dt) <= 0) {
        const w = this.work;
        this.work = null;
        w.done();
      }
    }
    if (this.work && (this.buzz -= f.dt) < 0) {
      this.buzz = 0.09;
      audio.play("rcs_puff", {
        bus: "effects",
        route: "hull",
        gain: 0.16,
        rate: 2.6 + Math.random() * 0.8,
      });
    }
    this.tell();
    return this.held
      ? arr(this.middle)
      : (this.hover && !this.hover.why) || this.work
        ? (this.hover?.at ?? null)
        : null;
  }
  /** After everybody has been posed: the beam, from the tool in their hand. */
  draw(muzzle: THREE.Vector3 | null, dt: number) {
    if (!this.on) return;
    const w = this.work;
    const at = w?.at();
    const to = at ? vec(at) : this.held ? this.middle : null;
    this.view.beam(
      muzzle && to
        ? {
            from: muzzle,
            to,
            color: w ? (w.weld ? BEAM.weld : BEAM.cut) : BEAM.hold,
            work: !!w,
          }
        : null,
      dt,
    );
  }
  private look(f: Frame) {
    if (this.work) return;
    if ((this.lookT -= f.dt) > 0) {
      // The place was found a moment ago; the ship may have moved a little since.
      return;
    }
    this.lookT = 0.08;
    const cut = this.wantCut;
    this.wantCut = false;
    const h = this.hit(this.ray());
    const me = f.rel(f.who.body, f.at.r);
    const far = h ? len(sub(arr(h.at), me)) : Infinity;
    this.met = h && { ship: h.ship, part: h.part };
    this.hover = null;
    this.aimed = null;
    this.tip = "";
    this.bad = false;
    /** In a headset a press that does nothing says why, on the watch; what is only pointed at says nothing. */
    const no = (why: string) => {
      if (cut && this.h.worn()) this.h.say(why);
    };
    const side = h && far < REACH * 3 ? this.side(h.ship) : null;
    if (!h || !side) {
      this.view.light(null, 0);
      this.tip = cut ? "Point at a part of a ship" : "";
      no("Point at a part of a ship");
      return;
    }
    this.aimed = arr(h.at);
    if (h.part === null) {
      this.view.light(null, 0);
      this.tip = "That is under a cover";
      this.bad = true;
      no(this.tip);
      return;
    }
    const b = grab(side, h.part);
    const g = this.g(f);
    const key = `${h.ship}|${b.heads.join()}|${side.s.mode}|${side.s.stageIdx}|${side.craft.parts.length}|${g.toFixed(1)}|${side.s.crew?.aboard.length}|${this.h.lift()}`;
    if (!this.known.has(key))
      this.known.set(key, cantTake(side, b, g, h.ship === null, this.h.lift()));
    const why =
      far > REACH
        ? `Get closer: the beam reaches ${REACH} m`
        : this.known.get(key)!;
    const d = partDef(side.craft.parts.find((p) => p.id === b.heads[0])!.part);
    const core =
      !side.craft.bundle &&
      side.craft.parts.some((p) => p.parent === -1 && b.heads.includes(p.id)) &&
      !!this.known.get(key);
    const rest = core ? 0 : b.all.size - b.heads.length;
    const name = `${d.name}${b.heads.length > 1 ? ` ×${b.heads.length}` : ""}${rest ? ` and ${rest} more part${rest > 1 ? "s" : ""}` : ""}`;
    this.hover = { ship: h.ship, side, b, why, name, at: arr(h.at) };
    const meshes = h.ship === null ? null : this.h.fleet.partsOf(h.ship);
    this.view.light(
      side.craft.parts.flatMap((p, i) => {
        const m = (core ? b.heads.includes(p.id) : b.all.has(p.id))
          ? meshes
            ? meshes[i]
            : this.h.rocket().partMesh(i)
          : undefined;
        return m?.visible ? [m] : [];
      }),
      why ? BEAM.no : BEAM.hold,
    );
    this.tip = why
      ? `${name}\n${why}`
      : `${name} · ${kgs(b.total)}\n${cut ? "" : `${this.press} to ${b.whole ? "pick it up" : "cut it loose"}`}`;
    this.bad = !!why;
    if (!cut) return;
    if (why) {
      no(`${name}: ${why}`);
      audio.play("ed_unsnap", { bus: "effects", route: "hull", gain: 0.5 });
      return;
    }
    const hov = this.hover;
    const gap = sub(hov.at, me);
    this.work = {
      left: b.whole ? 0.1 : CUT,
      weld: false,
      at: () => add(gap, this.me),
      done: () => this.loose(hov),
    };
    this.me = me;
  }
  private me: Vec3 = [0, 0, 0];
  private pointed: Aim | null = null;
  private now: Frame | null = null;
  private frames = 0;
  /** What the beam last met. */
  private met: { ship: string | null; part: number | null } | null = null;
  /** For a command (app/welding.ts): points the beam from whoever has the tool; null: the mouse has it again. */
  aimAt(at: Aim | null) {
    this.pointed = at;
    this.met = null;
    this.lookT = 0;
    this.frames = 0;
  }
  /** How it goes, for a command. */
  get told() {
    return {
      frames: this.frames,
      working: !!this.work || this.busy || this.wantCut,
      why: this.tip.split("\n").pop() ?? "",
      met: this.met,
      place: this.place?.what ?? null,
    };
  }
  /** From their middle to the middle of the part aimed at, or down to the ground ahead. */
  private fromThem(f: Frame, at: Aim) {
    const me = vec(f.rel(f.who.body, f.at.r));
    const up = vec(norm(f.at.r));
    let to: THREE.Vector3 | null = null;
    if ("part" in at) {
      const mesh =
        at.ship === null
          ? this.h.rocket().partMesh(at.part)
          : this.h.fleet.partsOf(at.ship)?.[at.part];
      if (mesh)
        to = new THREE.Box3()
          .setFromObject(mesh)
          .getCenter(new THREE.Vector3());
    } else {
      to = vec(qRotate(f.at.q, [0, 0, 1]))
        .multiplyScalar(at.ahead)
        .addScaledVector(up, -HALF)
        .add(me);
    }
    const dir = to ? to.sub(me).normalize() : up.negate();
    const r = new THREE.Raycaster(me, dir);
    r.camera = this.h.camera;
    return r;
  }
  private loose(h: Hover) {
    const side = this.side(h.ship);
    if (
      !side ||
      !h.b.heads.every((id) => side.craft.parts.some((p) => p.id === id))
    )
      return;
    const { piece } = take(side, h.b);
    const at = new Map(piece.craft.parts.map((p, i) => [p.id, i]));
    const heads = piece.craft.bundle!;
    const own = heads.map((id) => {
      const s = new Set([at.get(id)!]);
      for (let n = -1; n !== s.size;) {
        n = s.size;
        piece.craft.parts.forEach((p, i) => {
          if (!heads.includes(p.id) && s.has(at.get(p.parent)!)) s.add(i);
        });
      }
      return s;
    });
    this.held = {
      ship: h.ship,
      heads: h.b.heads,
      ids: h.b.all,
      off: new Set(
        side.craft.parts.flatMap((p, i) => (h.b.all.has(p.id) ? [i] : [])),
      ),
      piece,
      b: h.b,
      name: h.name,
      size: sizeOf(piece.c),
      r: 0,
    };
    this.hover = null;
    this.turn = 0;
    this.view.hold(piece.c, piece.s, own);
    if (this.h.worn()) this.h.say(`${h.name} · ${kgs(h.b.total)}`);
    audio.play("ed_attach", { bus: "effects", route: "hull" });
  }
  private carry(f: Frame) {
    const h = this.held!;
    const me = f.rel(f.who.body, f.at.r);
    const pieces = h.piece.craft.bundle!.map((id) =>
      h.piece.craft.parts.find((p) => p.id === id)!,
    );
    const src = this.poseOf(h.ship, f);
    if (
      !src ||
      (!h.b.whole &&
        !h.fresh &&
        (src.body !== f.who.body || len(sub(src.r, f.at.r)) > LEASH))
    ) {
      this.back(false);
      this.h.say(
        "Too far from the ship: it went back where it was. Set it down first, then carry it on",
      );
      return;
    }
    if (this.work || this.busy) return;
    const ray = this.ray();
    const hit = this.hit(ray);
    this.met = hit && { ship: hit.ship, part: hit.part };
    const camFar = len(sub(arr(ray.ray.origin), me));
    const space = this.g(f) === 0;
    const gr = space ? null : this.ground(ray, f, camFar + REACH + 5);
    this.place = null;
    this.aimed = null;
    this.tip = "";
    this.bad = false;
    let at: { p: THREE.Vector3; q: THREE.Quaternion }[] | null = null;
    /** The whole bundle, its craft space at o turned by q. */
    const row = (o: Vec3, q: Quat) =>
      pieces.map((p) => ({ p: vec(add(o, qRotate(q, p.pos))), q: quat(q) }));
    if (
      hit &&
      (!gr || hit.dist < gr.dist) &&
      len(sub(arr(hit.at), me)) < REACH &&
      hit.part !== null
    ) {
      this.aimed = arr(hit.at);
      const side = this.side(hit.ship);
      const po = this.poseOf(hit.ship, f);
      if (side && po) {
        const o = sub(f.rel(po.body, po.r), qRotate(po.q, [0, po.base, 0]));
        const into = (v: Vec3) => qRotate(conj(po.q), v);
        // (A design is as built: a joint under that part may have moved it.)
        const bent = movesNow(side.c, side.s.mods)[hit.part];
        const back = (v: Vec3) => qRotate(conj(bent.q), v);
        const spots = fit(
          side,
          hit.part,
          back(sub(into(sub(arr(hit.at), o)), bent.p)),
          back(into(arr(hit.n))),
          h.piece.craft,
          h.b.mirror,
          this.turn,
          h.ship === hit.ship ? h.ids : new Set(),
        );
        if (typeof spots === "string") {
          this.tip = spots;
          this.bad = true;
        } else {
          const moves = movesNow(side.c, side.s.mods);
          at = spots.map((s) => {
            const m =
              moves[side.craft.parts.findIndex((p) => p.id === s.on)] ?? bent;
            return {
              p: vec(add(o, qRotate(po.q, movedTo(m, s.pos)))),
              q: quat(qNorm(qmul(qmul(po.q, m.q), s.q))),
            };
          });
          this.place = { what: "weld", to: { ship: hit.ship, spots } };
        }
      }
    } else if (gr) {
      const B = BODIES[f.who.body];
      const a = spin(B, f.t);
      const n = surfaceNormal(B.id, norm(gr.pf), B.radius, 1.5);
      const mine = atBody(B, f.t, f.at.r);
      const spot = atWorld(B, f.t, gr.pf);
      const p = f.rel(B.id, spot);
      this.aimed = p;
      if (len(sub(p, me)) > REACH) {
        this.tip = `Too far: the beam reaches ${REACH} m`;
        this.bad = true;
      } else if (B.ocean && groundHeight(B.id, norm(gr.pf), B.radius) <= 0) {
        this.tip = "It would sink";
        this.bad = true;
      } else {
        const q = qmul(
          stand(n, sub(mine, gr.pf)),
          qAxisAngle([0, 1, 0], this.turn),
        );
        const mid = h.size.mid;
        const base = baseOf(h.piece.c, h.piece.s);
        const foot = sub(gr.pf, qRotate(q, [mid[0], 0, mid[2]])); // its middle where the beam points
        at = row(
          f.rel(B.id, atWorld(B, f.t, sub(foot, qRotate(q, [0, base, 0])))),
          qmul(qFixedTurn(B, a), q),
        );
        this.place = {
          what: "ground",
          to: { ground: { body: B.id, pf: foot, q } },
        };
      }
    }
    if (!at) {
      // nowhere in particular: in front of them
      const far = camFar + 1.2 + h.size.r;
      const p = add(arr(ray.ray.origin), scale(arr(ray.ray.direction), far));
      const near =
        f.ship.body === f.who.body && len(sub(f.ship.r, f.at.r)) < 2000;
      const q = qNorm(
        qmul(
          space
            ? near
              ? f.ship.q
              : f.at.q
            : stand(norm(f.at.r), qRotate(f.at.q, [0, 0, 1])),
          qAxisAngle([0, 1, 0], this.turn),
        ),
      );
      const o = sub(p, qRotate(q, h.size.mid));
      at = row(o, q);
      if (space && !this.bad) {
        const r = add(
          f.at.r,
          sub(add(o, qRotate(q, [0, baseOf(h.piece.c, h.piece.s), 0])), me),
        );
        this.place = {
          what: "space",
          to: {
            space: {
              body: f.who.body,
              t: f.t,
              r,
              v: near ? f.ship.v : f.at.v,
              q,
            },
          },
        };
      } else if (!this.tip) this.tip = "Point at the ground, or at a ship";
    }
    if (h.fresh && this.place && this.place.what !== "weld") {
      this.place = null; // a part out of a pack is for a ship
      this.tip = "Point at the ship it goes on";
    }
    this.view.put(
      at,
      f.dt,
      this.bad ? BEAM.no : this.place?.what === "weld" ? BEAM.ok : null,
    );
    if (this.place) {
      this.tip = `${h.name} · ${kgs(h.b.total)}\n${this.touch ? "Tap where it goes, then use the button" : { weld: "Click to weld it on", ground: "Click to set it down", space: "Click to let it go" }[this.place.what]}`;
    }
    this.gNow = this.g(f);
  }
  private get middle() {
    return this.view.middle(this.place?.what !== "weld");
  }
  private gNow = 0;
  /** Do with what is held what the beam shows. */
  put() {
    const h = this.held;
    const p = this.place;
    if (!h || this.work || this.busy) return;
    if (!p) {
      this.h.say(this.tip.split("\n").pop() || "It can't go there");
      return;
    }
    if (p.what === "weld")
      this.work = {
        left: WELD,
        weld: true,
        at: () => arr(this.middle),
        done: () => this.go(p.to, "ed_attach"),
      };
    else this.go(p.to, "ed_drop");
  }
  /** Have what is held done: welded on, set down, let go or packed. */
  private go(to: Job["to"], sound: string) {
    const h = this.held;
    if (!h) return;
    const into = "ship" in to ? to.ship : null;
    this.busy = true;
    void this.h
      .run({
        from: h.fresh ? into : h.ship,
        heads: h.heads,
        g: this.gNow,
        lift: this.h.lift(),
        to,
        ...(h.fresh && { unpack: h.fresh }),
      })
      .then((ok) => {
        this.busy = false;
        if (!ok) return;
        this.held = null;
        this.place = null;
        this.known.clear();
        this.lookT = 0.2;
        this.view.hold(null);
        audio.play(sound, { bus: "effects", route: "hull" });
      });
  }
  /** What the piece in the beam packs as, if it can be packed. */
  get canPack(): boolean {
    const h = this.held;
    return (
      !!h &&
      !h.fresh &&
      !this.work &&
      !this.busy &&
      typeof packItem(h.piece) !== "string"
    );
  }
  /** Pack what is held into a free place of theirs or a locker in reach. */
  pack() {
    const h = this.held;
    if (!h || h.fresh || this.work || this.busy) return;
    const item = packItem(h.piece);
    if (typeof item === "string") return this.h.say(item);
    const dest = this.h.packTo(item);
    if (typeof dest === "string") return this.h.say(dest);
    this.go({ pack: dest }, "ed_unsnap");
  }
  /** Take a packed part out of where it lies and hold it in the beam, to weld it on a ship. */
  unpack(piece: Side, from: Unpack) {
    if (!this.on) this.toggle();
    this.back(false);
    this.held = {
      ship: null,
      heads: [],
      ids: new Set(),
      off: new Set(),
      piece,
      b: {
        heads: [1],
        all: new Set([1]),
        mass: 0,
        total: partDef(piece.craft.parts[0].part).mass,
        mirror: false,
        whole: false,
      },
      name: piece.name,
      size: sizeOf(piece.c),
      r: 0,
      fresh: from,
    };
    this.hover = null;
    this.turn = 0;
    this.view.hold(piece.c, piece.s, [new Set([0])]);
    audio.play("ed_attach", { bus: "effects", route: "hull" });
  }
  private tell() {
    const text = this.work
      ? this.work.weld
        ? "Welding…"
        : "Cutting…"
      : this.busy
        ? ""
        : this.tip;
    this.label.hidden = !text || this.h.worn();
    if (this.label.hidden) return;
    if (this.label.textContent !== text) this.label.textContent = text;
    this.label.classList.toggle("bad", this.bad && !this.work);
    this.label.style.transform = `translate(${Math.min(this.pointer.x + 18, innerWidth - 270)}px, ${Math.min(this.pointer.y + 14, innerHeight - 60)}px)`;
  }
}
