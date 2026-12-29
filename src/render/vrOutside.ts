import { audio } from "../audio/engine";
import { suitSound } from "../audio/suit";
import * as THREE from "three/webgpu";
import { BODIES, surfaceVelocity } from "../sim/bodies";
import { HALF } from "../sim/evaPose";
import type { EvaInput, EvaSnap } from "../sim/protocol";
import {
  add,
  dot,
  len,
  norm,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { BODY } from "./crewModel";
import type { Shown } from "./crewView";
import type { VrView } from "./vr";
import { Climb, touches } from "./vrClimb";
import { Grips, Pace, holdRung, palmOf, type Grip, type Hold } from "./vrHold";
import { Trail, type Trailing } from "./vrTrail";

/** From the middle of an astronaut to their eyes, m. */
const EYES = BODY.eye - HALF;
/** How fast the stick takes one about who holds on, m/s. */
const ABOUT = 1;
/** The fastest a hand pushes off the hull, m/s. */
const FASTEST = 1.8;
/** m/s in a jump at which the dark edges are all the way in. */
const RUSH = 5;
const V = (v: Vec3) => new THREE.Vector3(...v);
const DOWN = new THREE.Vector3(0, -1, 0);

/** What stands on the planet by them, for a hand: its frame (the planet's, in the scene), and whether there is something at a point of the scene. */
export interface Ground {
  frame: THREE.Matrix4;
  drawn: THREE.Object3D[];
  solid(p: THREE.Vector3): boolean;
}
/**
 * Where a player in VR is who is outside. On their feet or a ladder: at their astronaut's eyes, level. Adrift: any way
 * up. The jetpack turns them, or their hands on the hull do, and their body comes after them, as inside a station.
 */
export class OutsideStance {
  /** The way they first faced, kept level since; null: whichever way the astronaut faces next. */
  ahead: Vec3 | null = null;
  /** 1 with their feet on the ground, 0 with their eyes where the astronaut's are. */
  private feet = 1;
  /** Adrift, and turned so (world); null: level. */
  private turn: THREE.Quaternion | null = null;
  /** What turning about the head, not the body's middle, has moved them by. */
  private readonly off = new THREE.Vector3();
  private readonly mid = new THREE.Vector3();
  private readonly grips = new Grips();
  /** How fast a hand has them going (the ship's axes). */
  private readonly pace = new Pace();
  /** While a hand holds: how they are turned in the ship's axes, and where that has their middle. */
  private readonly held = new THREE.Quaternion();
  hold: EvaInput["hold"] = null;
  /** What their hands hold stands on the planet, not on the ship: `ship`, and the place they are held at, are in the planet's axes. */
  private land = false;
  /** They have let go, jumped or stepped off where there is weight: upright until their feet are on something, or the jetpack has them. */
  private falls = false;
  private readonly trail = new Trail();
  private readonly ship = new THREE.Matrix4();
  /** Their hands on the hull where there is weight: they stay upright. */
  readonly climb = new Climb();

  /** They hold on to something on the planet: place() and drift() want its frame then, not the ship's. */
  get onLand() {
    return this.land && (this.climb.holding || this.grips.size > 0);
  }

  /** The sticks turn them here. feet: from the planet's middle. speed: how fast they walk; null: not on their feet. */
  place(
    dt: number,
    o: EvaSnap,
    at: Shown,
    vr: VrView,
    middle: Vec3,
    shipCentre: Vec3,
    shipQ: THREE.Quaternion,
  ) {
    const up = norm(at.r);
    const flat = (v: Vec3) => {
      const f = sub(v, scale(up, dot(v, up)));
      return len(f) > 0.05 ? norm(f) : null;
    };
    if (this.turn) this.level();
    this.ship.compose(V(shipCentre), shipQ, new THREE.Vector3(1, 1, 1));
    const ahead = flat(this.ahead ?? qRotate(at.q, [0, 0, 1])) ??
      flat([0, 1, 0]) ?? [1, 0, 0];
    this.ahead = ahead;
    if (this.climb.holding) {
      // Where the hands have them, upright: the place they stand in, in the ship's axes and in the scene's.
      this.falls = !o.weightless;
      const back = shipQ.clone().invert();
      const turn = new THREE.Quaternion().setFromRotationMatrix(
        vr.place.matrixWorld,
      );
      // The stick takes them a little way, as they look.
      const { throttle, side } = vr.sticks;
      const by = new THREE.Vector3(side, 0, -throttle)
        .clampLength(0, 1)
        .multiplyScalar(ABOUT * dt)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), vr.headIn().yaw);
      this.climb.lean(by.applyQuaternion(turn).applyQuaternion(back));
      const feet = this.climb
        .origin(back.multiply(turn))
        .applyMatrix4(this.ship);
      this.climb.put(feet.clone().applyMatrix4(this.ship.clone().invert()), dt);
      this.keep(dt, feet.clone().addScaledVector(V(up), HALF));
      this.feet = 1;
      const off = feet.sub(V(middle));
      return {
        feet: add(at.r, [off.x, off.y, off.z]),
        up,
        ahead,
        speed: null,
      };
    }
    this.hold = null;
    const afoot = o.mode !== "free" || o.hull;
    if (afoot) this.falls = !o.weightless && o.mode !== "tumble";
    const jumps = this.falls && !afoot;
    const walks = o.mode === "ground" && !o.hull;
    const stands = walks || jumps;
    this.feet += Math.max(-dt * 2, Math.min(dt * 2, +stands - this.feet));
    // On a ladder a little off it: a player's arms are longer than an astronaut's.
    const off = o.mode === "ladder" ? -0.35 : 0;
    // (rolling over the ground turns their body, not the player's eyes)
    const eyes = add(
      at.r,
      o.mode === "tumble" ? scale(up, EYES) : qRotate(at.q, [0, EYES, off]),
    );
    const hung = add(eyes, scale(up, -vr.tall));
    const stood = add(at.r, scale(up, -HALF));
    const turn = vr.turning(dt);
    if (turn) vr.turn(turn);
    const { throttle, side, pitch } = vr.sticks;
    vr.carried = Math.max(
      vr.carried,
      Math.min(1, Math.hypot(throttle, side, pitch)),
      // (still sliding, or in a jump, the stick says nothing of how fast the ground goes by)
      walks ? Math.min(1, len(o.gv) / 2) : 0,
      jumps
        ? Math.min(
            1,
            len(sub(o.v, surfaceVelocity(BODIES[o.body], o.r))) / RUSH,
          )
        : 0,
    );
    return {
      feet: add(scale(hung, 1 - this.feet), scale(stood, this.feet)),
      up,
      ahead,
      speed: walks ? len(o.gv) : null,
    };
  }
  /** Somebody else's eyes: nothing of the last one's stays. */
  reset() {
    this.climb.reset();
    this.falls = false;
    this.level();
    this.ahead = null;
  }
  /** Back on something: level again, facing as they were. */
  level() {
    if (this.turn) {
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.turn);
      this.ahead = [f.x, f.y, f.z];
    }
    this.turn = null;
    this.grips.clear();
    this.hold = null;
  }
  /** Whether they are to be taken any way up. */
  loose(o: EvaSnap) {
    return (
      o.mode === "free" &&
      !o.hull &&
      o.chute <= 0 &&
      !this.climb.holding &&
      (!this.falls || o.pack)
    );
  }
  /** A hand has them, at this middle (scene): where that is on the ship, and how fast it goes. */
  private keep(dt: number, middle: THREE.Vector3) {
    const to = middle.applyMatrix4(this.ship.clone().invert());
    if (!this.hold) this.pace.reset();
    const v = this.pace.step(to, dt, FASTEST);
    this.hold = {
      to: [to.x, to.y, to.z],
      v: [v.x, v.y, v.z],
      hand: true,
      ...(this.land && { land: true }),
    };
  }

  /** How their astronaut is to be turned (the sim's +Z ahead), if the jetpack or a hand says. */
  face(o: EvaSnap): Quat | null {
    if (!this.turn || !(o.pack || this.hold)) return null;
    const q = this.turn
      .clone()
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          Math.PI,
        ),
      );
    return [q.x, q.y, q.z, q.w];
  }

  /**
   * A frame adrift. spot: their middle in the scene; shipAt, shipQ: the ship's centre of mass there, and its turn.
   * Puts the player, and says how their body trails.
   */
  drift(
    dt: number,
    o: EvaSnap,
    vr: VrView,
    camera: THREE.PerspectiveCamera,
    middle: Vec3,
    shipCentre: Vec3,
    shipQ: THREE.Quaternion,
  ): Trailing {
    const spot = V(middle);
    const shipAt = V(shipCentre);
    const { grips, off, held } = this;
    if (!this.turn) {
      // (as they stood, turned by the stick too: letting go of the ground turns nothing)
      const { swung } = vr;
      const stood = new THREE.Quaternion().setFromRotationMatrix(
        vr.place.matrixWorld,
      );
      off.setFromMatrixPosition(swung).applyQuaternion(stood);
      this.turn = stood.multiply(
        new THREE.Quaternion().setFromRotationMatrix(swung),
      );
      this.trail.reset();
    }
    const turn = this.turn;
    this.ship.compose(shipAt, shipQ, new THREE.Vector3(1, 1, 1));
    const mid = () => new THREE.Vector3(0, EYES, 0).applyQuaternion(turn);
    const eye = () => spot.clone().add(mid()).add(off);
    if (grips.size) {
      // Where the hands have them: the ship takes them along, however it turns.
      turn.copy(shipQ).multiply(held);
      const at = grips.origin(held).applyQuaternion(shipQ).add(shipAt);
      off.copy(at).sub(spot).sub(mid());
      this.keep(dt, at.sub(mid()));
    } else {
      this.hold = null;
      off.multiplyScalar(Math.exp(-dt * 2));
      this.steer(dt, o, vr, eye());
    }
    vr.hang(
      camera,
      new THREE.Matrix4().compose(eye(), turn, new THREE.Vector3(1, 1, 1)),
    );
    if (len(o.jet) > 0.1 || o.line?.reel)
      vr.carried = Math.max(vr.carried, 0.6);
    const inv = this.ship.clone().invert();
    const back = shipQ.clone().invert();
    this.trail.update(
      dt,
      camera.position.clone().applyMatrix4(inv),
      back.clone().multiply(camera.quaternion),
      DOWN.clone().applyQuaternion(back.multiply(turn)),
      (p) => p,
    );
    return this.trail.pose(this.ship);
  }
  /** The right stick turns them about their head: to a side, and with the jetpack on head over heels. */
  private steer(dt: number, o: EvaSnap, vr: VrView, eye: THREE.Vector3) {
    const turn = this.turn!;
    this.mid.set(0, EYES, 0).applyQuaternion(turn);
    const side = vr.turning(dt);
    const over = o.pack ? vr.turning(dt, "pitch") : 0;
    if (!side && !over) return;
    const { x, z, yaw } = vr.headIn();
    const head = new THREE.Vector3(x, 0, z);
    const was = head.clone().applyQuaternion(turn);
    const before = turn.clone().invert();
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    turn
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          side,
        ),
      )
      .multiply(new THREE.Quaternion().setFromAxisAngle(right, -over))
      .normalize();
    const by = turn.clone().multiply(before);
    // The eyes stay where they are: the body swings round under them.
    const mid = new THREE.Vector3(0, EYES, 0).applyQuaternion(turn);
    const eyes = eye.clone().add(was).sub(head.applyQuaternion(turn));
    this.off.add(eyes.sub(eye)).add(this.mid.sub(mid));
    this.trail.turn(eye.applyMatrix4(this.ship.clone().invert()), by);
  }

  /** A hand closes: round a ladder's rung, or else on the hull. climb: told how fast the rungs take them up, m/s. */
  take(
    hand: THREE.Matrix4,
    o: EvaSnap,
    hull: THREE.Object3D,
    vr: VrView,
    ground: () => Ground,
    act: (a: "grab" | "ledge") => void,
    climb: (up: number) => void,
  ): Hold | null {
    if (o.mode !== "ladder") {
      if (!o.grab) {
        const held = this.grab(hand, hull, vr, ground());
        // With nothing in the hand but an edge ahead, they pull themselves up onto that.
        if (!held && !o.weightless && o.ledge) act("ledge");
        return held;
      }
      act("grab");
    }
    return holdRung(hand, () => vr.place.matrixWorld, climb);
  }

  /** A hand closes on the hull, or on what stands on the ground: it holds there, and moving it moves them. */
  private grab(
    hand: THREE.Matrix4,
    hull: THREE.Object3D,
    vr: VrView,
    ground: Ground,
  ): Hold | null {
    const p = palmOf(hand);
    const onHull = touches(p, [hull]);
    if (!onHull && !ground.solid(p) && !touches(p, ground.drawn)) return null;
    // The first hand says what they are held by. The other is on something that keeps still against that.
    if (!this.climb.holding && !this.grips.size) {
      this.land = !onHull;
      this.hold = null;
      if (this.land) this.ship.copy(ground.frame);
      this.trail.reset();
    }
    if (!this.turn)
      return this.climb.grab(
        hand,
        [],
        this.ship,
        () => vr.place.matrixWorld,
        () => true,
      );
    const palm = (h: THREE.Matrix4) =>
      palmOf(h).applyMatrix4(vr.place.matrixWorld.clone().invert());
    const inv = this.ship.clone().invert();
    const at = p.applyMatrix4(inv);
    const g: Grip = { at, palm: palm(hand) };
    const ship = new THREE.Quaternion().setFromRotationMatrix(this.ship);
    this.held.copy(ship.invert()).multiply(this.turn);
    const release = this.grips.add(g, at.clone());
    audio.from(palmOf(hand), () => suitSound("grip"));
    return {
      lies: true,
      at: () => g.at.clone().applyMatrix4(this.ship),
      move: (h) => void (g.palm = palm(h)),
      drop: () => void (release() && suitSound("release")),
    };
  }
}
