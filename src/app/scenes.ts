/**
 * Cut scenes in flight: somebody getting out of a ship or into it goes through its hatch, or jumps from it, seen from
 * outside. In a headset the player's own view is never carried along: it goes dark, they stand outside and watch
 * themself, and after another moment of dark they are themself again.
 * Any key or press skips it. The simulation has already done what is shown (render/scene/timeline.ts).
 */
import { register } from "./presence";
import * as THREE from "three/webgpu";
import { craft, evaId, mapMode, rocket, snap } from "./ctx";
import type { EvaSnap, Snapshot } from "../sim/protocol";
import { exitOf } from "../sim/evaPose";
import { orient } from "../vessel/craft";
import { partDef, type PartDef } from "../vessel/catalog";
import type { Move } from "../render/crewModel";
import type { CrewView, Footing } from "../render/crewView";
import type { ChaseCamera } from "../render/camera";
import type { Cockpit } from "../render/cockpit";
import {
  hatchBy,
  hatchesOn,
  hatchOpen,
  openness,
  blowRoof,
  faceRoof,
  mendRoofs,
  roofEdge,
  swingHatches,
  swingRoofs,
  workHatch,
} from "../render/hatchSwing";
import type { CrewAction } from "../plugins/api";
import type { VrView } from "../render/vr";
import { Blink } from "../render/vrKeep";
import {
  byWay,
  letGo,
  overSide,
  step,
  through,
  turned,
  wayBy,
  wayFrom,
  type Walker,
  type Way,
} from "../render/scene/hatchScene";
import { overSide as overSeat, sideWay } from "../render/scene/sideScene";
import { BailWatch, leap } from "../render/scene/bailScene";
import { ladderBy, upLadder, type Rungs } from "../render/scene/ladderScene";
import { SceneCamera, sees, type Pose } from "../render/scene/sceneCamera";
import { Timeline } from "../render/scene/timeline";
import { framing } from "./shots/panels";
import { doorsNear, shipsNear } from "./frameShips";

/** Where the view may stand before a hatch: along the hull away from the hinge, over it, and out of it, m. The first with nothing in between is taken. */
const SPOTS = [
  [0.55, 0.56, 1.95],
  [-0.55, 0.56, 1.95],
  [0.9, 1.1, 1.6],
  [0, 1.4, 1.7],
  [-0.9, 1.1, 1.6],
  [1.6, 0.8, 1.3],
];
/** How far round from behind them the view may end up, rad: the least that will do. */
const TURNS = [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.5, -2.5];
/** The same for one who comes down the side of a plane: how far round from straight off it, rad. */
const OVER = [0.8, -0.8, 1.2, -1.2, 0.3];
/** In space there is more room, and more of the ship to see. */
const OFF = 1.7;

interface Host {
  view: CrewView;
  scene: THREE.Scene;
  camera: THREE.Camera;
  vr(): boolean;
  /** In a seat, looking out of it. */
  inside(): boolean;
  /** Asked to go out, and to be played once they are. */
  wanted(): string | null;
  chase: ChaseCamera;
  /** What the view can't look through. */
  solids(): THREE.Object3D[];
  /** Into the seat's view: through their own eyes. */
  sit(): void;
}
/** What somebody outside is doing as a scene begins or ends (null: nothing it could show). */
const doing = (o: EvaSnap): Move | null =>
  (
    ({
      ground: "stand",
      ladder: "ladder",
      swim: "swim",
      free: "fly",
    }) as Record<string, Move | undefined>
  )[o.mode] ?? null;

export class Scenes {
  /** Who is in one, and how it is broken off. */
  private readonly playing = new Map<string, () => void>();
  private cam: SceneCamera | null = null;
  /** They are bailing out, and how the axes the view goes by are turned while they do. */
  private bail: { watch: BailWatch; turn: THREE.Quaternion } | null = null;
  /** How many have leapt, for no two in a row to do it alike. */
  private leaps = Math.floor(Math.random() * 5);
  /** Whose scene has the view. */
  private lead: string | null = null;
  private readonly blink = new Blink();
  /** The last frame: who sat in which part, and who was out, doing what. */
  private was: {
    snap: Snapshot;
    of: object;
    aboard: Map<string, number>;
    out: Map<string, Move | null>;
  } | null = null;
  /** Where everybody and the view were then, in the ship's axes. */
  private readonly stood = new Map<string, Footing>();
  private eye: Pose | null = null;
  /** Where the ship was drawn then: everything else in the scene still is where it was drawn with that. */
  private readonly drawn = new THREE.Matrix4();
  /** Whom the player was last, and when. */
  private self = { id: "", at: 0 };

  constructor(private readonly host: Host) {
    register({ name: "scene", is: () => this.busy, leave: () => this.halt() });
    const skip = (e: Event) => {
      if (this.lead && !(e as KeyboardEvent).repeat) this.end(this.lead, true);
    };
    for (const what of ["keydown", "pointerdown", "wheel"])
      addEventListener(what, skip, { capture: true, passive: true });
  }

  // ---- Each frame ----------------------------------------------------------------------------------------
  /** Before the crew are drawn: who has gone out or come in since the last. */
  crew() {
    const now = snap!;
    const { was } = this;
    const aboard = new Map(now.crew.aboard.map((c) => [c.id, c.part]));
    const out = new Map(now.crew.out.map((o) => [o.id, doing(o)]));
    if (evaId) this.self = { id: evaId, at: performance.now() };
    if (was && now.t < was.snap.t) mendRoofs(rocket.group);
    if (!was || !this.follows(was, now)) this.halt();
    else if (was.snap !== now) {
      for (const [id, move] of out)
        if (was.aboard.has(id)) this.goes(id, was.aboard.get(id)!, false, move);
      for (const [id, part] of aboard)
        if (was.out.has(id)) this.goes(id, part, true, was.out.get(id)!);
      // Into another ship, or out of one: not the one flown here.
      for (const [id, move] of was.out)
        if (move && !out.has(id) && !aboard.has(id))
          this.across(id, true, move);
      for (const [id, move] of out)
        if (move && !was.out.has(id) && !was.aboard.has(id))
          this.across(id, false, move);
    }
    this.was = { snap: now, of: craft, aboard, out };
  }
  /** Still the same flight of the same ship, a moment later. */
  private follows(was: { snap: Snapshot; of: object }, now: Snapshot) {
    const gone = now.t - was.snap.t;
    return (
      was.of === craft &&
      was.snap.stageIdx === now.stageIdx &&
      gone >= 0 &&
      gone < 2 &&
      now.effWarp <= 1 &&
      now.mode !== "destroyed" &&
      !mapMode
    );
  }
  /** What the player outside can do with the hatch they stand by: shut it, or open it again. */
  doors(): CrewAction[] {
    const at = evaId && this.host.view.footing(evaId);
    const h = at && hatchBy(doorsNear(), at.p);
    if (!h) return [];
    return [
      {
        key: "K",
        label: openness(h) > 0.5 ? "Close hatch" : "Open hatch",
        act: () => workHatch(h),
      },
    ];
  }
  /** Once they are: the hatches in the hulls stand open for whoever is at them outside, on every ship drawn. */
  hatches(dt: number, cockpit: Cockpit) {
    const people = this.host.view.spots();
    const out = [
      ...snap!.crew.out.map((o) => o.id),
      ...this.playing.keys(),
    ].flatMap((id) => this.host.view.footing(id)?.p ?? []);
    for (const { group } of shipsNear()) {
      swingHatches(group, people, dt);
      swingRoofs(group, out, dt);
    }
    cockpit.hatch(hatchOpen(rocket.group));
  }
  /** While the view is a scene's (not in a headset): palettes away, bars top and bottom. */
  private put: (() => void) | null = null;
  /**
   * Getting in or out is a quick cut: no bars, the controls stay, for play to carry on through it. Only bailing out of a
   * falling ship is framed as a scene.
   */
  private framed() {
    const on = !!this.cam && !!this.bail && !this.host.vr();
    if (on && !this.put) this.put = framing();
    else if (!on && this.put) {
      this.put();
      this.put = null;
    }
  }
  /** Once the view is where the game has it. */
  view(dt: number) {
    this.framed();
    const { camera, view } = this.host;
    const ship = this.ship();
    const back = ship.clone().invert();
    if (this.cam) {
      const axes = this.axes();
      if (this.bail?.watch.frame(dt)) this.cam.leave(false);
      const usual = moved(footOf(camera), axes.clone().invert());
      const at = this.cam.frame(dt, usual);
      if (this.host.vr()) {
        // Nothing takes them back but another moment of dark.
        if (this.cam.leaving) {
          this.free();
          this.blink.hit();
        }
      } else if (!this.host.inside()) {
        const { p, q } = moved(at, axes);
        camera.position.copy(p);
        camera.quaternion.copy(q);
      }
      if (this.cam?.done) this.free();
    }
    this.drawn.copy(ship);
    this.eye = moved(footOf(camera), back);
    this.stood.clear();
    for (const { id } of [...snap!.crew.aboard, ...snap!.crew.out]) {
      const at = view.footing(id);
      if (at) this.stood.set(id, moved(at, back));
    }
  }
  /** In a headset: dark at once, clearing over about a third of a second (a ship taken in place). */
  dark() {
    this.blink.hit();
  }
  /** A scene is playing. */
  get busy() {
    return !!this.cam || this.playing.size > 0;
  }
  /** The player, in a headset, watches themself from outside: they are there and not in their seat. */
  get watching() {
    return !!this.cam && this.host.vr();
  }
  /** In a headset: stands them where the view of the scene is, which holds still. True: this has put them somewhere. */
  stand(vr: VrView | undefined | null, camera: THREE.PerspectiveCamera) {
    if (!vr || !this.watching) return false;
    vr.hang(camera, this.axes().multiply(this.cam!.still()));
    return true;
  }
  /** Once the player's eyes are where they are. */
  eyes(dt: number) {
    const { camera, scene } = this.host;
    this.blink.update(dt, camera.position, scene);
  }

  // ---- One of them ---------------------------------------------------------------------------------------
  private ship() {
    const { position, quaternion, scale } = rocket.group;
    return new THREE.Matrix4().compose(position, quaternion, scale);
  }
  /** What the view of a scene goes by: the ship, or where it is but not how it turns. */
  private axes() {
    const { position, scale } = rocket.group;
    const { bail } = this;
    return bail
      ? new THREE.Matrix4().compose(position, bail.turn, scale)
      : this.ship();
  }
  private isPlayer(id: string) {
    const { self } = this;
    return (
      id === evaId ||
      id === this.host.wanted() ||
      (id === self.id && performance.now() - self.at < 5_000)
    );
  }
  private goes(id: string, part: number, inward: boolean, move: Move | null) {
    // (in a headset it goes dark for a moment whenever they are somewhere else)
    if (this.host.vr() && this.isPlayer(id)) this.blink.hit();
    // An airlock they leave from where they float in it.
    const p = craft.parts[part];
    if (!move || !p || partDef(p.def).airlock) return;
    if (!inward && snap!.crew.way === "bail") return this.jumps(id, part);
    this.end(id, true);
    this.play(id, part, inward, move);
  }
  /** The way out of a part whose hatch doesn't swing. */
  private doorless(part: number): Way | null {
    const exit = exitOf(craft.parts[part]);
    const { bottom, bottomStowed } = craft;
    return (
      exit &&
      wayFrom(exit, (snap!.gear ? bottom : bottomStowed)[snap!.stageIdx])
    );
  }
  private jumps(id: string, part: number) {
    const { host, eye } = this;
    const last = this.isPlayer(id) ? id : host.wanted();
    const door = hatchesOn(rocket.part(part).mesh)[0];
    const way = door ? wayBy(door, rocket.group) : this.doorless(part);
    if (!way) return;
    blowRoof(rocket.part(part).mesh);
    if (!this.bail && eye && last) {
      this.halt();
      const watch = new BailWatch(way);
      this.bail = { watch, turn: rocket.group.quaternion.clone() };
      this.lead = last;
      const up = new THREE.Vector3(...snap!.r)
        .normalize()
        .applyQuaternion(this.bail.turn.clone().invert());
      this.cam = new SceneCamera(eye, watch.eye, up, () => watch.mark, 0.25);
    }
    if (id === this.lead) this.bail?.watch.jumped();
    const nth = this.leaps++;
    const make = (there: () => Pose, go: (at: Walker) => void) =>
      new Timeline(leap(way, nth, there, go));
    this.play(id, part, false, "fly", make);
  }
  private play(
    id: string,
    part: number,
    inward: boolean,
    move: Move,
    make?: (there: () => Pose, go: (at: Walker) => void) => Timeline,
  ) {
    const from = this.stood.get(id);
    let line: Timeline | null = null;
    /** Where the simulation has them now, or had them last. */
    let there: Pose | null = (inward && from) || null;
    let mine = this.isPlayer(id);
    let at: Walker | null = null;
    const door = { way: null as Way | null };
    this.playing.set(id, () => door.way && letGo(door.way));
    this.host.view.acts.set(id, (m, dt, now) => {
      const ship = this.ship();
      if (now) there = moved(now, ship.clone().invert());
      const go = (w: Walker) => (at = w);
      if (there && make) line ??= make(() => there!, go);
      line ??= this.line(part, inward, move, from, () => there, go, door);
      line?.frame(dt);
      if (line && door.way && mine)
        this.lookOn(id, door.way, there!, move, () => at ?? there!);
      mine = false;
      const is: Walker | null = at ?? (there && { ...there, move });
      m.group.visible = !!is;
      if (is) {
        const { p, q } = moved(is, ship);
        m.group.position.copy(p);
        m.group.quaternion.copy(q);
        const { move, up, speed = 0, mood = "happy" } = is;
        m.pose(dt, { move, up, speed, mood });
      }
      if (!line || line.over) {
        // In, and in a seat: on through their eyes, as the air comes back and the helmets come off.
        if (line && inward && this.isPlayer(id) && !this.host.vr())
          this.host.sit();
        this.end(id, false);
      }
    });
  }
  /** The way out of a cockpit with a roof: from the middle of the edge that lies on. */
  private underRoof(part: number): Way | null {
    const edge = roofEdge(rocket.part(part).mesh);
    const way = edge && this.doorless(part);
    if (!way) return null;
    const p = craft.parts[part];
    const [x, y, z] = orient(p, edge);
    way.at.add(
      new THREE.Vector3(p.pos[0] + x, p.pos[1] + y, p.pos[2] + z).sub(
        new THREE.Vector3(...exitOf(p)!.at),
      ),
    );
    return way;
  }
  private line(
    part: number,
    inward: boolean,
    move: Move,
    from: Pose | undefined,
    there: () => Pose | null,
    go: (at: Walker) => void,
    door: { way: Way | null },
  ): Timeline | null {
    const outside = inward ? from : there();
    if (!outside) return null;
    const ways = hatchesOn(rocket.part(part).mesh)
      .map((h) => wayBy(h, rocket.group))
      .filter((w) => byWay(w, outside.p));
    ways.sort(
      (a, b) => a.at.distanceTo(outside.p) - b.at.distanceTo(outside.p),
    );
    if (ways[0]) {
      door.way = ways[0];
      const end = inward ? () => outside : () => there()!;
      return new Timeline(through(ways[0], inward, end, move, go));
    }
    // From the foot of the ladder: up it, and in.
    const l = inward ? ladderBy(rocket.group, outside.p) : null;
    if (l) {
      door.way = l.way;
      return new Timeline(upLadder(l.rungs, outside, l.way, go));
    }
    const roof = this.underRoof(part);
    if (roof) {
      door.way = roof;
      // (`clear` is the part's X)
      const x = outside.p.clone().sub(roof.at).dot(roof.clear);
      faceRoof(rocket.part(part).mesh, x);
      const end = inward ? () => outside : () => there()!;
      return new Timeline(overSide(roof, inward, end, move, go));
    }
    if (!partDef(craft.parts[part].def).crew?.sit) return null;
    // An open seat: over the side.
    // (from the seat's own view nobody was drawn in it: where it is)
    const seat = inward ? there() : (from ?? seatOf(part));
    if (!seat) return null;
    const ground = () => {
      const p = inward ? (from ?? null) : there();
      return p && { ...p, move };
    };
    door.way = sideWay({ ...seat, move: "sit" }, outside.p);
    return new Timeline(overSeat({ ...seat, move: "sit" }, ground, inward, go));
  }
  /**
   * Somebody goes into a ship that isn't the one flown here, or comes out of one: another player's while ships meet, or
   * one's own lying about. Played if they were (or are) at one of its hatches; the view stays where it is.
   */
  /**
   * The player's own climbs into another ship of theirs lying about: seen going in, and then done (the switch to it).
   * False: there is no way in to be seen there, so it is to be done at once. (Asked again meanwhile, it waits.)
   */
  climbs(id: string, ship: string, done: () => void): boolean {
    if (this.playing.has(id)) return true;
    const left = this.stood.get(id);
    const move = this.was?.out.get(id);
    const only = shipsNear().find(
      (s) => s.whose !== "flown" && s.id === ship,
    )?.group;
    if (!left || !move || !only) return false;
    if (!this.hatchNear(moved(left, this.drawn).p, only)) return false;
    this.across(id, true, move, done, only);
    return true;
  }
  private across(
    id: string,
    inward: boolean,
    move: Move,
    done?: () => void,
    only?: THREE.Object3D,
  ) {
    const left = this.stood.get(id);
    const from = inward && left ? moved(left, this.drawn) : null;
    if (inward && !from) return;
    let on: Elsewhere | null = null;
    let line: Timeline | null = null;
    let there: Pose | null = null;
    let at: Walker | null = null;
    let waited = 0;
    this.end(id, true);
    this.playing.set(id, () => {
      if (on?.way) letGo(on.way);
      done?.();
    });
    this.host.view.acts.set(id, (m, dt, now) => {
      const p = from?.p ?? now?.p;
      if (!on && p) on = this.hatchNear(p, only);
      // (nowhere to go in or come out by: as they were; and one who comes out is waited for)
      if (!on) {
        waited += dt;
        if (p || waited > 2) this.end(id, false);
        else m.group.visible = false;
        return;
      }
      on.ship.updateWorldMatrix(true, false);
      const ship = on.ship.matrixWorld;
      const back = ship.clone().invert();
      on.end ??= from && moved(from, back);
      if (now) there = moved(now, back);
      const end = on.end ?? there;
      const go = (w: Walker) => (at = w);
      if (end && !line && on.rungs && inward)
        line = new Timeline(upLadder(on.rungs, end, on.way!, go));
      else if (end && !line && on.way)
        line = new Timeline(
          through(on.way, inward, () => (inward ? end : there!), move, go),
        );
      else if (end && !line && on.seat) {
        const seat = on.seat;
        line = new Timeline(
          inward
            ? step({ ...end, move }, () => seat, go)
            : step(seat, () => there && { ...there, move }, go),
        );
      }
      line?.frame(dt);
      const is: Walker | null = at ?? (there && { ...there, move });
      m.group.visible = !!is;
      if (is) {
        const { p, q } = moved(is, ship);
        m.group.position.copy(p);
        m.group.quaternion.copy(q);
        m.pose(dt, {
          move: is.move,
          up: is.up,
          speed: is.speed ?? 0,
          mood: is.mood ?? "happy",
        });
      }
      if (line?.over) this.end(id, false);
    });
  }
  /**
   * A hatch of another ship drawn here that somebody there (in the scene) could have come out of, or be going in by.
   * only: that ship, which they are known to be getting into: its nearest way in within reach of boarding it.
   */
  private hatchNear(p: THREE.Vector3, only?: THREE.Object3D) {
    for (const { group: ship, whose } of shipsNear()) {
      if (only ? ship !== only : whose === "flown") continue;
      if (!ship.parent) continue;
      ship.updateWorldMatrix(true, false);
      const local = p.clone().applyMatrix4(ship.matrixWorld.clone().invert());
      const ways = hatchesOn(ship)
        .map((h) => wayBy(h, ship))
        .filter((w) =>
          only ? w.at.distanceTo(local) < BOARDS : byWay(w, local),
        )
        .sort((a, b) => a.at.distanceTo(local) - b.at.distanceTo(local));
      if (ways[0]) return { ship, way: ways[0], end: null };
      const l = ladderBy(ship, local);
      if (l) return { ship, way: l.way, rungs: l.rungs, end: null };
      const seat = seatNear(ship, local, only ? BOARDS : SEAT_REACH);
      if (seat) return { ship, seat, end: null };
    }
    return null;
  }
  /** The view goes along, if it is the player and there is somewhere to stand. */
  private lookOn(id: string, w: Way, end: Pose, move: Move, at: () => Pose) {
    const { host, eye } = this;
    if (!eye) return;
    if (!host.vr() && host.inside() && host.wanted() !== id) return;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(end.q);
    const spot = ([along, over, out]: number[], far: number) =>
      w.at
        .clone()
        .addScaledVector(w.clear, along * far)
        .addScaledVector(up, over * far)
        .addScaledVector(w.out, out * far);
    const chest = end.p.clone().addScaledVector(up, 1);
    // Up and over the side: from beside whoever comes down there, and not from over their head.
    const aside = chest.clone().sub(w.at).projectOnPlane(up).normalize();
    const over = move === "stand" && w.out.dot(up) > 0.7;
    const high = Math.max(1.1, w.at.clone().sub(chest).dot(up) + 0.7);
    const spots = [
      ...(over
        ? OVER.map((by) =>
            chest
              .clone()
              .addScaledVector(aside.clone().applyAxisAngle(up, by), 5)
              .addScaledVector(up, high),
          )
        : []),
      ...(move === "stand" ? [] : SPOTS.map((s) => spot(s, OFF))),
      ...SPOTS.map((s) => spot(s, 1)),
    ];
    if (move === "stand" && id === evaId) this.lookPast(chest, end, up);
    // Both the hatch and whoever stands before it have to be in sight.
    const marks = [w.at.clone().addScaledVector(w.out, over ? 1 : 0.25), chest];
    const best = spots.find((s) => marks.every((m) => this.clear(m, s)));
    if (!best) return;
    this.lead = id;
    this.cam = new SceneCamera(eye, best, up, () => {
      const a = at();
      const middle = new THREE.Vector3(0, 0.75, 0).applyQuaternion(a.q);
      return middle.add(a.p).lerp(w.at, 0.5);
    });
  }

  /** Whether nothing solid is between two places (the ship's axes). */
  private clear(a: THREE.Vector3, b: THREE.Vector3) {
    const { drawn, host } = this;
    const [from, to] = [a, b].map((p) => p.clone().applyMatrix4(drawn));
    return sees(from, to, host.solids(), host.camera);
  }
  /** The view ends up behind them: or as near to that as leaves them in sight, when the ship is in the way. */
  private lookPast(chest: THREE.Vector3, end: Pose, up: THREE.Vector3) {
    const { chase } = this.host;
    const behind = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(end.q)
      .multiplyScalar(Math.cos(chase.el) * chase.dist)
      .addScaledVector(up, Math.sin(chase.el) * chase.dist);
    const body = [chest, chest.clone().addScaledVector(up, -0.6)];
    const turn = TURNS.find((by) => {
      const eye = behind.clone().applyAxisAngle(up, by).add(chest);
      return body.every((p) => this.clear(p, eye));
    });
    chase.az -= turn ?? 0;
  }

  // ---- The end -------------------------------------------------------------------------------------------
  private end(id: string, hurry: boolean) {
    this.playing.get(id)?.();
    this.playing.delete(id);
    this.host.view.acts.delete(id);
    // (a leap is short: the view stays on till they have all jumped)
    if (this.lead === id && (hurry || !this.bail)) this.cam?.leave(hurry);
  }
  private free() {
    this.bail?.watch.end();
    this.cam = this.lead = this.bail = null;
  }
  /** Another ship, another time, the map: at once. */
  private halt() {
    for (const id of [...this.playing.keys()]) this.end(id, true);
    this.free();
  }
}

/** Another ship drawn here that somebody goes into or comes out of: through that hatch, or into or out of that open seat (ship's axes). */
interface Elsewhere {
  ship: THREE.Object3D;
  way?: Way;
  /** Up this ladder to that hatch, first. */
  rungs?: Rungs;
  seat?: Walker;
  end: Pose | null;
}
/** m from where one gets in to an open seat that somebody there could be about to take, or have left. */
const SEAT_REACH = 3.5;
/** m from a way in that somebody who is known to board that ship may be, for it to be seen (from a ladder's foot they are in at once). */
const BOARDS = 4;
/** Where whoever sits in that part of the ship flown sits (ship's axes). */
function seatOf(part: number): Walker | null {
  const sit = partDef(craft.parts[part].def).crew?.sit;
  const mesh = rocket.part(part).mesh;
  if (!sit) return null;
  const m = new THREE.Matrix4();
  for (
    let x: THREE.Object3D | null = mesh;
    x && x !== rocket.group;
    x = x.parent
  ) {
    if (x.matrixAutoUpdate) x.updateMatrix();
    m.premultiply(x.matrix);
  }
  const turn = new THREE.Quaternion().setFromRotationMatrix(m);
  const up = new THREE.Vector3(...sit.up).applyQuaternion(turn);
  const face = new THREE.Vector3(...sit.face).applyQuaternion(turn);
  return {
    p: new THREE.Vector3(...sit.at).applyMatrix4(m),
    q: turned(up, face),
    move: "sit",
  };
}
/** An open seat of that ship (one with no hatch: a plane's) whose way in is close to p (ship's axes). */
function seatNear(
  ship: THREE.Object3D,
  p: THREE.Vector3,
  reach: number,
): Walker | null {
  let found: Walker | null = null;
  ship.traverse((o) => {
    const c = o.userData.crew as PartDef["crew"];
    if (found || !c?.sit) return;
    const m = new THREE.Matrix4();
    for (let x: THREE.Object3D | null = o; x && x !== ship; x = x.parent) {
      if (x.matrixAutoUpdate) x.updateMatrix();
      m.premultiply(x.matrix);
    }
    const hatch = new THREE.Vector3(...c.hatch).applyMatrix4(m);
    if (hatch.distanceTo(p) > reach) return;
    const turn = new THREE.Quaternion().setFromRotationMatrix(m);
    const up = new THREE.Vector3(...c.sit.up).applyQuaternion(turn);
    const face = new THREE.Vector3(...c.sit.face).applyQuaternion(turn);
    found = {
      p: new THREE.Vector3(...c.sit.at).applyMatrix4(m),
      q: turned(up, face),
      move: "sit",
    };
  });
  return found;
}

const footOf = (o: THREE.Object3D): Pose => ({
  p: o.position.clone(),
  q: o.quaternion.clone(),
});
/** The same place in other axes. */
function moved<P extends Pose>({ p, q }: P, by: THREE.Matrix4): Pose {
  const turn = new THREE.Quaternion().setFromRotationMatrix(by);
  return { p: p.clone().applyMatrix4(by), q: turn.multiply(q) };
}
