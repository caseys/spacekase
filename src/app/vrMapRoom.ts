import * as THREE from "three/webgpu";
import { Shell } from "../editor/vrDrum";
import type { CrewMember } from "../crew/roster";
import { fixedToWorld } from "../sim/axis";
import { BODIES, bodyPos, HOLE, spin, WORLDS, type Body } from "../sim/bodies";
import { timeOn } from "./chart";
import { ringAt, SPOT_COLOR } from "./ground";
import { ROOM } from "../world/sites";
import { elements, upOf } from "../sim/kepler";
import { type Patch } from "../sim/predict";
import { add, cross, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import {
  patchLine,
  type MapNow,
  type MapView,
  type Spot,
} from "../render/cockpitMap";
import { Wearer } from "../render/vrAvatar";
import type { VrView } from "../render/vr";
import type { Grip } from "./nodePanel";
import { palmOf, pulse, stickOf, type Hold } from "../render/vrHold";
import { REACH, VrMap, type Arm, type MapBurn } from "../render/vrMap";
import type { Aim, Target } from "../render/vrPanel";
import { keepVr, vrPrefs } from "../render/vrPrefs";
import { queue, type ManeuverNode } from "./ctx";
import { did } from "./lessons";
import { school } from "./school";
import { inAu, SYSTEMS } from "../ui/starArrows";
import { VrStars } from "../render/vrStars";
import { VrLesson } from "../render/vrLesson";
import { VrMapPlan, type PlanDo, type PlanNow } from "./vrMapPlan";

/**
 * The map in a headset, a place of its own: the builder's dark room with the map over a round table, and the planner in the
 * hand. Nothing else is drawn meanwhile, which is what makes it quick; the flight goes on all the same (main.ts, frame()).
 */
export interface MapRoomHost extends Omit<
  PlanDo,
  "leave" | "push" | "stars" | "starsOn"
> {
  map(v: MapView): MapNow;
  plan(): PlanNow;
  /** Now, s; the ship's world, and where it is there. */
  time(): number;
  ship(): { body: number; r: Vec3 };
  /** How far the ship's own orbit goes, and the burns' after it, m. */
  reach(): number;
  target(): number | null;
  /** Where a burn could go: the path before burn i, from then on. */
  paths(): { i: number; ps: Patch[]; from: number; till: number }[];
  picked(): ManeuverNode | null;
  addNode(t: number, i: number): void;
  editNode(f: (n: ManeuverNode) => void): void;
  /** An arm that is pulled so far (as on the page, dots) changes the burn, dt s on. True: it has just caught something. */
  pull(
    axis: (typeof AXES)[number],
    sign: number,
    off: number,
    dt: number,
    grip: Grip,
  ): boolean;
  colors: string[];
  crew(): CrewMember | undefined;
  /** The room's light on what is held, as in the builder. */
  shine(): THREE.Texture | null;
}
const AXES = ["pg", "nm", "rd"] as const;
type Side = "left" | "right";
/** How near a beam or a hand has to come, m. */
const NEAR = 0.028;
const FLOOR = 0x2c3036;
/** How far the map can lean, degrees: from lying flat to nearly upright. */
const LEAN = 75;
/** The map has been taken hold of and moved, as far as the lesson goes: this far by the hands, m, or so fast by the stick. */
const MOVED = 0.05;
const PUSHED = 0.3;
/** The world is looked after this often meanwhile, ms; so are the map's lines, in between. */
const EACH = 100;

export class VrMapRoom {
  on = false;
  private readonly scene = new THREE.Scene();
  private readonly table = new THREE.Group();
  private readonly map = new VrMap(SPOT_COLOR);
  /** All the stars there are, on the same table, in the map's stead. */
  private readonly stars = new VrStars(SYSTEMS, inAu);
  /** How far two hands have gone apart over them: far enough, and it is the map again. */
  private apart = 1;
  private readonly shell = new Shell(() => {});
  private readonly plan: VrMapPlan;
  private readonly wearer: Wearer;
  private readonly place = new THREE.Matrix4();
  private readonly camera = new THREE.PerspectiveCamera();
  /** The headset's era its shaders were built in (vr.ts). */
  private warm = 0;
  private view: MapView = { body: 0, span: 1, mid: [0, 0, 0] };
  private now: MapNow | null = null;
  private lines: {
    i: number;
    p: Patch;
    till: number;
    from: number;
    pts: Vec3[];
  }[] = [];
  /** Level with the orbit it is about; and how far the player has turned it. */
  private readonly level = new THREE.Quaternion();
  private yaw = 0;
  private wide = 0;
  private builtAt = 0;
  private workedAt = 0;
  private readonly grips = new Map<Side, THREE.Vector3>();
  private was: THREE.Vector3[] = [];
  /** What the working hand has of the burn: an arm, from where; or the ball (null). */
  private pull:
    | (Grip & {
        arm: Arm | null;
        from: THREE.Vector3;
        way: THREE.Vector3;
      })
    | null = null;
  private by = 0;
  private hot: THREE.Vector3 | null = null;
  private flick = false;
  /** Where the map is on its way to: what is to be in the middle, and middle to edge. */
  private goal: MapView | null = null;
  /** What the beam is over, in the table's axes, and what that is, if anything. */
  private over: { at: THREE.Vector3; spot: Spot | null } | null = null;
  /** How fast it is zoomed and turned, and slides on once it was let go of. */
  private readonly speed = { zoom: 0, turn: 0 };
  private readonly glide = new THREE.Vector3();
  private lean = vrPrefs.mapLean;
  private readonly lesson = new VrLesson("map");
  /** How far the hands have taken it since they took hold, m. */
  private moved = 0;

  constructor(
    private readonly vr: VrView,
    private readonly host: MapRoomHost,
  ) {
    this.plan = new VrMapPlan(this.shell, () => host.plan(), {
      ...host,
      push: (axis, by) => host.editNode((n) => void (n[AXES[axis]] += by)),
      leave: () => this.close(),
      stars: () => this.among(!this.stars.on),
      starsOn: () => this.stars.on,
    });
    this.wearer = new Wearer(this.scene, () => vr);
    this.scene.background = new THREE.Color(0x0e131b);
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(30, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: FLOOR }),
    );
    floor.material.color.multiplyScalar(0.35);
    const grid = new THREE.GridHelper(60, 30, 0x2b323c, 0x20262e);
    grid.position.y = 0.01;
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(-3, 6, 4);
    this.table.add(this.map.group);
    this.map.group.add(this.stars.group);
    this.scene.add(
      floor,
      grid,
      key,
      new THREE.HemisphereLight(0xb9ccff, 0x2a2622, 1.1),
      this.table,
      this.shell.group,
      this.lesson.group,
    );
  }

  private get idle(): Side {
    return vrPrefs.swap ? "right" : "left";
  }
  private get busy(): Side {
    return vrPrefs.swap ? "left" : "right";
  }
  beam(side: XRHandedness) {
    return side !== this.idle && this.pull === null;
  }

  open() {
    if (this.on) return;
    this.on = true;
    this.vr.aside(true);
    this.scene.environment ??= this.host.shine();
    this.plan.wake();
    this.yaw = 0;
    this.wide = 0;
    this.among(false);
    this.whole();
    this.view = this.goal!;
    this.goal = null;
    this.home(this.host.time());
    this.build();
    this.level.copy(this.levelled());
    this.fit(1.6);
    this.lesson.begin(this.place, this.host.paths().length > 0);
  }
  close() {
    if (!this.on) return;
    this.on = false;
    this.lesson.end();
    this.pull = null;
    this.grips.clear();
    this.still();
    if (this.lean !== vrPrefs.mapLean)
      keepVr({ mapLean: Math.round(this.lean) });
    this.vr.aside(false);
  }
  /** Whatever it was doing by itself, it stops. (After it, A begins with the ship's own orbit again.) */
  private still() {
    this.wide = 0;
    this.goal = null;
    this.glide.set(0, 0, 0);
  }
  /** The table, for whoever's eyes are so high. */
  private fit(eyes: number) {
    const y = Math.max(0.55, Math.min(1.15, eyes - 0.55));
    this.table.position.set(0.1, y, -0.72);
  }

  /** The ship's orbit and the burns after it; pressed again, the way to the target, or what is round it; and round again. */
  private whole() {
    const { body } = this.host.ship();
    const views: MapView[] = [
      { body, span: this.host.reach() * 1.25, mid: [0, 0, 0] },
    ];
    const target = this.host.target();
    let C = BODIES[body];
    while (C.parent !== null && C.orbit) {
      const a = C.orbit.a;
      C = BODIES[C.parent];
      let far = a;
      let T = target === null ? null : BODIES[target];
      while (T && T.parent !== C.id)
        T = T.parent === null ? null : BODIES[T.parent];
      if (T?.orbit) far = Math.max(far, T.orbit.a);
      views.push({ body: C.id, span: far * 1.2, mid: [0, 0, 0] });
    }
    // Its moons: as far out as the target, if that is one of them, else all.
    const moons = WORLDS.flatMap((b) =>
      b.parent === body && b.orbit ? [{ id: b.id, a: b.orbit.a }] : [],
    );
    const aimed = moons.find((b) => b.id === target);
    const far = aimed?.a ?? Math.max(0, ...moons.map((b) => b.a));
    if (far && BODIES[body].parent !== null)
      views.splice(1, 0, { body, span: far * 1.2, mid: [0, 0, 0] });
    const n = this.wide;
    this.still();
    this.wide = n + 1;
    const i = n % (views.length + 1);
    this.among(i === views.length);
    this.goal = views[i] ?? null;
  }
  /** Further out than all the map has: the stars; or the map again. */
  private among(on: boolean) {
    this.apart = 1;
    this.map.inside.visible = !on;
    if (on) {
      this.goal = null;
      this.pull = null;
      this.glide.set(0, 0, 0);
      const { body, r } = this.host.ship();
      this.stars.show(BODIES[body], r, this.host.time());
    } else this.stars.hide();
  }
  /** The map is about that star from now on, and all that goes round it. */
  private visit(b: Body) {
    this.still();
    this.among(false);
    const far = WORLDS.map((w) => (w.parent === b.id && w.orbit?.a) || 0);
    this.goal = {
      body: b.id,
      span: 1.2 * Math.max(b.radius * 4, ...far),
      mid: [0, 0, 0],
    };
    pulse(this.vr.hand(this.busy)?.pad, 0.4, 30);
  }
  /** What is pointed at comes to the middle, and near. */
  private fly() {
    if (this.stars.on) {
      if (this.stars.at) this.visit(this.stars.at);
      return;
    }
    if (!this.over) return;
    const { at, spot } = this.over;
    this.still();
    if (spot?.body !== undefined) {
      const b = BODIES[spot.body];
      const span = Math.min(b.radius * 4, b.orbit ? b.soi * 0.75 : Infinity);
      this.goal = { body: b.id, span, mid: [0, 0, 0] };
    } else
      this.goal = {
        body: this.view.body,
        span: this.view.span / 3,
        mid: spot ? spot.at : this.place3(at),
      };
    pulse(this.vr.hand(this.busy)?.pad, 0.4, 30);
  }
  /** On the way there: what is to be in the middle glides to it as all gets larger, or smaller. */
  private travel(dt: number) {
    const { goal, view } = this;
    if (!goal) return;
    const t = this.host.time();
    const to = add(
      goal.mid,
      sub(bodyPos(BODIES[goal.body], t), bodyPos(BODIES[view.body], t)),
    );
    if (Math.hypot(...sub(view.mid, to)) > 4 * Math.max(view.span, goal.span)) {
      // Too far off to be seen coming.
      this.view = goal;
      this.goal = null;
      return this.build();
    }
    const left = Math.exp(-dt * 5);
    const span = goal.span * (view.span / goal.span) ** left;
    const off = scale(sub(view.mid, to), (left * span) / view.span);
    this.view = { ...view, span, mid: add(to, off) };
    this.home(t);
    if (
      Math.abs(Math.log(span / goal.span)) < 0.01 &&
      Math.hypot(...off) < span * 0.005
    )
      this.goal = null;
  }
  /** In another world's reach, or out of this one's: that is the one in the middle, and nothing seems to move. */
  private home(t: number) {
    const v = this.view;
    const C = BODIES[v.body];
    if (C.parent !== null && C.orbit && v.span > 1.2 * C.soi) {
      const P = BODIES[C.parent];
      this.view = {
        ...v,
        body: P.id,
        mid: add(v.mid, sub(bodyPos(C, t), bodyPos(P, t))),
      };
      return;
    }
    for (const b of WORLDS) {
      if (b.parent !== C.id || !b.orbit || v.span > 0.8 * b.soi) continue;
      const off = sub(v.mid, sub(bodyPos(b, t), bodyPos(C, t)));
      if (Math.hypot(...off) > 0.8 * b.soi) continue;
      this.view = { ...v, body: b.id, mid: off };
      return;
    }
  }
  private zoom(by: number) {
    const C = BODIES[this.view.body];
    let most = Infinity;
    if (C.parent === null)
      most =
        1.3 *
        Math.max(
          C.radius * 4,
          ...WORLDS.map((b) => (b.parent === C.id && b.orbit ? b.orbit.a : 0)),
        );
    if (by > 1 && this.view.span * by > most) this.among(true);
    const span = Math.max(C.radius * 0.2, Math.min(most, this.view.span * by));
    this.view = { ...this.view, span };
  }
  private build() {
    this.home(this.host.time());
    this.now = this.host.map(this.view);
    this.map.build(this.now, this.eye);
    this.builtAt = performance.now();
    const t = this.host.time();
    const { body } = this.host.ship();
    const mid = bodyPos(BODIES[this.view.body], t);
    this.lines = this.host.paths().flatMap(({ i, ps, from, till }) =>
      ps.map((p) => {
        const at = p.body === body ? t : p.t0;
        const C = BODIES[this.view.body];
        const off = sub(
          bodyPos(BODIES[p.body], at),
          at === t ? mid : bodyPos(C, at),
        );
        return {
          i,
          p,
          from,
          till,
          pts: patchLine(p, 180).map((v) => add(v, off)),
        };
      }),
    );
  }
  private levelled() {
    const { x, y } = this.now!;
    return new THREE.Quaternion()
      .setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(
          new THREE.Vector3(...x),
          new THREE.Vector3(...cross(x, y)),
          new THREE.Vector3(...y).negate(),
        ),
      )
      .invert();
  }
  private get eye() {
    return {
      mid: this.view.mid,
      k: REACH / this.view.span,
      turn: new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw)
        .multiply(this.level),
    };
  }

  // ---- What hands and beams find ----
  /** A place on a path near a ray, or near a hand (long: 0). */
  private onPath(ray: THREE.Ray, near: number, only?: number) {
    let best: { i: number; t: number; at: THREE.Vector3; d: number } | null =
      null;
    const { eye } = this;
    for (const { i, p, pts, from, till } of this.lines) {
      if (only !== undefined && i !== only) continue;
      let least: number = best?.d ?? near;
      let found: { v: Vec3; at: THREE.Vector3 } | null = null;
      for (const v of pts) {
        const at = this.map.at(v, eye);
        if (at.length() > REACH) continue;
        const d = ray.distanceToPoint(at);
        if (d < least) {
          least = d;
          found = { v, at };
        }
      }
      if (!found) continue;
      const t0 = this.host.time();
      const C = BODIES[this.view.body];
      const when = p.body === this.host.ship().body ? t0 : p.t0;
      const r = sub(
        found.v,
        sub(bodyPos(BODIES[p.body], when), bodyPos(C, when)),
      );
      const t = timeOn(p, r, from);
      if (t < from || t > till || (p.end !== "none" && t > p.t1)) continue;
      best = { i, t, at: found.at, d: least };
    }
    return best;
  }
  /** In the table's axes: it leans. */
  private get inverse() {
    const { group } = this.map;
    group.updateWorldMatrix(true, false);
    return group.matrixWorld.clone().invert();
  }
  private local(ray: THREE.Ray) {
    return ray.clone().applyMatrix4(this.inverse);
  }
  /** Where a ray meets the table, if it does. */
  private onTable(ray: THREE.Ray) {
    const p = ray.intersectPlane(
      new THREE.Plane(new THREE.Vector3(0, 1, 0)),
      new THREE.Vector3(),
    );
    return p && p.length() < REACH ? p : null;
  }
  private readonly aim: Target = (world): Aim | null => {
    const ray = this.local(world.ray);
    const far = (p: THREE.Vector3) => p.distanceTo(ray.origin);
    if (this.stars.on) {
      this.over = null;
      const at = this.stars.find(ray, NEAR);
      if (!at) return null;
      const b = this.stars.at!;
      if (b !== HOLE) this.hot = at; // (its picture is plain enough)
      return {
        far: far(at),
        press: () => {
          this.visit(b);
          did("pick");
        },
      };
    }
    const flat = this.onTable(ray);
    this.over = flat && { at: flat, spot: null };
    const show = (p: THREE.Vector3) => {
      this.hot = p;
    };
    const arm = this.map
      .arms()
      .map((a) => ({ ...a, d: ray.distanceToPoint(a.at) }))
      .filter((a) => a.d < NEAR * 1.3)
      .sort((a, b) => a.d - b.d)[0] as
      (ReturnType<VrMap["arms"]>[number] & { d: number }) | undefined;
    if (arm) {
      show(arm.at);
      return {
        far: far(arm.at),
        press: () => this.take(arm),
        drag: () => {},
        drop: () => this.drop(),
      };
    }
    const { eye } = this;
    let spot: { s: Spot; at: THREE.Vector3; d: number } | null = null;
    for (const s of this.now?.spots ?? []) {
      if (!s.id && s.body === undefined && s.kind !== "me") continue;
      const at = this.map.at(s.at, eye);
      if (s.kind === "site" || !this.map.shows(s, at)) continue;
      const d = Math.max(0, ray.distanceToPoint(at) - (s.radius ?? 0) * eye.k);
      if (d < (spot?.d ?? NEAR)) spot = { s, at, d };
    }
    if (spot) {
      const { s, at } = spot;
      this.over = { at, spot: s };
      show(at);
      if (s.id) return { far: far(at), press: () => this.picks(s.id!) };
    }
    const on = this.onPath(ray, NEAR * 0.7);
    // A launch site, unless a path is nearer: low orbits go right over them.
    let least = Math.min(NEAR * 0.7, on?.d ?? Infinity);
    let site: { s: Spot; at: THREE.Vector3 } | null = null;
    for (const s of this.now?.spots ?? []) {
      if (s.kind !== "site") continue;
      const at = this.map.at(s.at, eye);
      const d = ray.distanceToPoint(at);
      if (d >= least || !this.map.shows(s, at)) continue;
      least = d;
      site = { s, at };
    }
    if (site) {
      const { s, at } = site;
      this.over = { at, spot: s };
      show(at);
      return { far: far(at), press: () => this.picks(s.id!) };
    }
    // (right by the handles it was them that were meant)
    if (!on || this.map.arms().some((a) => a.at.distanceTo(on.at) < 0.06))
      return null;
    show(on.at);
    return {
      far: far(on.at),
      press: () => {
        this.host.addNode(on.t, on.i);
        did("burn");
      },
    };
  };
  /** Something on the map is picked. */
  private picks(id: string) {
    this.now?.aim(id);
    did("pick");
  }
  get targets(): Target[] {
    return this.on ? [this.plan.aim, this.lesson.aim, this.aim] : [];
  }
  private take(a: { arm: Arm | null; way: THREE.Vector3 }) {
    const h = this.vr.hand(this.busy);
    if (!h) return;
    const way = a.way.clone().transformDirection(this.map.group.matrixWorld);
    this.pull = { arm: a.arm, way, from: palmOf(h.at), caught: null };
  }
  private drop() {
    this.pull = null;
    this.by = 0;
  }
  /** A hand closes: round one of the handles, else round the map. */
  grab(at: THREE.Matrix4): Hold | null {
    if (!this.on) return null;
    const side = this.vr.hand("left")?.at === at ? "left" : "right";
    if (side === this.busy && !this.stars.on) {
      const palm = palmOf(at).applyMatrix4(this.inverse);
      const arm = this.map
        .arms()
        .map((a) => ({ ...a, d: a.at.distanceTo(palm) }))
        .filter((a) => a.d < 0.06)
        .sort((a, b) => a.d - b.d)[0] as
        ReturnType<VrMap["arms"]>[number] | undefined;
      if (arm) {
        this.take(arm);
        return { move: () => {}, drop: () => this.drop() };
      }
    }
    this.grips.set(side, palmOf(at));
    this.moved = 0;
    this.was = [];
    this.still();
    return {
      move: (m) => void this.grips.set(side, palmOf(m)),
      drop: () => {
        this.grips.delete(side);
        this.was = [];
      },
    };
  }
  /** The lower button: all of it again, from nearer or further off. The stick pressed in: to what is pointed at. */
  press(key: "a" | "stick") {
    if (key === "a") this.whole();
    else this.fly();
    return true;
  }

  // ---- Each frame ----
  /** One hand slides the map, two also turn it and bring it nearer. */
  private slide(dt: number) {
    const { inverse, was, glide } = this;
    const hands = [...this.grips.values()].map((p) =>
      p.clone().applyMatrix4(inverse),
    );
    this.was = hands;
    if (!hands.length && glide.lengthSq() > 1e-5) {
      // Let go of on the way, it slides on a little.
      const by = glide.clone().multiplyScalar(dt);
      this.slip(by.negate(), new THREE.Vector3());
      glide.multiplyScalar(Math.exp(-dt * 4));
    }
    if (!hands.length || was.length !== hands.length) return;
    const mid = (h: THREE.Vector3[]) =>
      h.length > 1 ? h[0].clone().add(h[1]).multiplyScalar(0.5) : h[0].clone();
    const [a, b] = [mid(was).setY(0), mid(hands).setY(0)];
    this.moved += a.distanceTo(b);
    if (this.moved > MOVED) did("move");
    let by = 1;
    let turn = 0;
    if (hands.length > 1) {
      const p = was[1].clone().sub(was[0]);
      const q = hands[1].clone().sub(hands[0]);
      by = Math.max(0.05, p.length()) / Math.max(0.05, q.length());
      turn = Math.atan2(-q.z, q.x) - Math.atan2(-p.z, p.x);
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    }
    if (this.stars.on) {
      // One hand takes them round the middle.
      if (hands.length < 2) turn = Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x);
      this.yaw += Math.atan2(Math.sin(turn), Math.cos(turn));
      this.apart *= by;
      if (this.apart < 0.8) this.among(false);
      return;
    }
    this.slip(a, b, by, turn);
    if (dt > 0) glide.lerp(b.sub(a).divideScalar(dt), 1 - Math.exp(-dt * 20));
  }
  /** What was over one place of the table is over another now, and it is so much further off, and turned. */
  private slip(a: THREE.Vector3, b: THREE.Vector3, by = 1, turn = 0) {
    const under = this.place3(a);
    this.zoom(by);
    this.yaw += turn;
    const now = this.place3(b);
    this.view = {
      ...this.view,
      mid: add(this.view.mid, sub(under, now)),
    };
  }
  /** What of the world is at a place over the table, m from the middle world. */
  private place3(p: THREE.Vector3): Vec3 {
    const { k, turn, mid } = this.eye;
    const v = p.clone().applyQuaternion(turn.invert()).divideScalar(k);
    return add(mid, [v.x, v.y, v.z]);
  }
  private sticks(dt: number) {
    const axes = (s: Side) => {
      return stickOf(this.vr.hand(s)?.pad);
    };
    const [x, tip] = axes(this.idle);
    const on = Math.abs(x) > (this.flick ? 0.35 : 0.65);
    if (on && !this.flick) {
      this.plan.turn(Math.sign(x));
      pulse(this.vr.hand(this.idle)?.pad, 0.3, 20);
    }
    this.flick = on;
    if (Math.abs(tip) > Math.abs(x))
      this.lean = Math.max(0, Math.min(LEAN, this.lean - tip * dt * 60));
    this.map.group.rotation.x = (this.lean * Math.PI) / 180;
    // It gathers speed, and comes to rest: where the beam is stays there.
    const [turn, near] = axes(this.busy);
    const across = Math.abs(turn) > Math.abs(near);
    if (Math.hypot(turn, near) > 0.3) this.still(); // (less may come from pressing it in)
    const { speed } = this;
    const soon = 1 - Math.exp(-dt * 9);
    speed.turn += ((across ? turn : 0) * 1.8 - speed.turn) * soon;
    speed.zoom += ((across ? 0 : near) * 2.4 - speed.zoom) * soon;
    if (Math.abs(speed.turn) > 0.005) this.yaw += speed.turn * dt;
    if (Math.abs(speed.turn) + Math.abs(speed.zoom) > PUSHED) did("move");
    if (Math.abs(speed.zoom) < 0.005) return;
    if (this.stars.on) {
      // Nearer: to the star that is pointed at, or where the map was.
      if (near > -0.3) return;
      if (this.stars.at) this.visit(this.stars.at);
      else this.among(false);
      return;
    }
    const at = this.over?.at ?? new THREE.Vector3();
    this.slip(at, at, Math.exp(speed.zoom * dt));
  }
  /** What is pulled at pulls the burn. */
  private shape(dt: number) {
    const { pull } = this;
    const h = this.vr.hand(this.busy);
    if (!pull || !h) return;
    const { arm, from, way } = pull;
    if (arm) {
      this.by = Math.max(-0.05, Math.min(0.3, palmOf(h.at).sub(from).dot(way)));
      if (this.host.pull(AXES[arm.axis], arm.sign, this.by * 700, dt, pull))
        pulse(h.pad, 0.6, 40);
      return;
    }
    const n = this.host.picked();
    const i = n ? queue.indexOf(n) : -1;
    const ray = new THREE.Ray(
      new THREE.Vector3().setFromMatrixPosition(h.at),
      new THREE.Vector3(0, 0, -1).transformDirection(h.at),
    );
    const on = i < 0 ? null : this.onPath(this.local(ray), 0.12, i);
    if (on && n && Math.abs(on.t - n.t) > 0.5)
      this.host.editNode((x) => void (x.t = on.t));
  }
  private burn(): MapBurn | null {
    const n = this.host.picked();
    const at = this.now?.spots.find((s) => s.id === `burn${n?.id}`)?.at;
    if (!n?.pre || n.begun || !at || this.host.time() > n.t) return null;
    const { r, v: going, body } = n.pre;
    const v = norm(len(going) ? going : r); // (at the very top of a way straight up it stands still)
    // (As the burn itself has it (sim/plan.ts), however little it goes sideways.)
    const h = cross(r, going);
    const up = len(h) ? norm(h) : upOf(elements(r, going, BODIES[body].mu));
    return {
      at,
      axes: [v, up, cross(v, up)].map((way, i) => ({
        way,
        color: this.host.colors[i],
        dv: n[AXES[i]],
      })),
    };
  }
  /** Is it time to look after the world too? It is, now and then: all of it goes on, unseen. */
  works(now: number) {
    if (now - this.workedAt < EACH) return false;
    this.workedAt = now;
    return true;
  }
  /** menu: something else has the controllers. busy: this frame has had enough to do. */
  frame(dt: number, menu: boolean, now: number, busy: boolean) {
    const { vr } = this;
    vr.standAt(this.camera, this.place);
    if (vr.rehomed) this.fit(vr.eyesAt);
    if (this.warm !== vr.era) {
      this.stars.group.visible = true;
      const built = vr.warmed(this.scene, (build) => build());
      this.stars.group.visible = this.stars.on;
      if (!built) return vr.render(null, now);
      this.warm = vr.era;
    }
    if (!menu) {
      this.sticks(dt);
      this.slide(dt);
      this.shape(dt);
    }
    this.travel(dt);
    const old = now - this.builtAt;
    if (
      !this.stars.on &&
      (this.map.far(this.eye) || (!busy && old > (this.pull ? EACH / 2 : EACH)))
    )
      this.build();
    this.level.slerp(this.levelled(), 1 - Math.exp(-dt * 6));

    const t = this.host.time();
    const m = this.now!;
    const head = vr.headAt().at.applyMatrix4(this.place);
    const ring = ringAt();
    this.map.place(
      this.eye,
      { id: this.view.body, radius: m.radius, color: m.color },
      this.burn(),
      this.pull?.arm ? { ...this.pull.arm, by: this.by } : null,
      (id) => turnedTo(id, t),
      head,
      ring && { ...ring, least: ROOM },
    );
    this.stars.frame(this.yaw, head, this.map.group);
    this.map.point(this.pull ? null : this.hot);
    this.hot = null;
    this.held();
    this.plan.update(dt);
    // (flight school shows them round itself)
    this.lesson.update(dt, head, vr.bare, !menu && !school?.flying());
    this.wearer.wear(dt, this.host.crew(), "stand", 0, undefined, null, (w) => {
      w.curls[this.idle === "left" ? 0 : 1] = {
        grip: 0.85,
        point: 0,
        thumb: 2,
      };
    });
    vr.render(this.scene, now);
  }
  /** The palette goes where the hand is that has it. */
  private held() {
    const { group } = this.shell;
    const h = this.vr.hand(this.idle);
    group.visible = !!h && !this.vr.questioned;
    if (!h) return;
    h.at.decompose(group.position, group.quaternion, group.scale);
    group.position.copy(palmOf(h.at));
    group.updateMatrixWorld(true);
  }
}
const turnedTo = (id: number, t: number) => {
  const b = BODIES[id];
  const a = spin(b, t);
  const [x, y, z] = (
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as Vec3[]
  ).map((v) => new THREE.Vector3(...fixedToWorld(b, v, a)));
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(x, y, z),
  );
};
