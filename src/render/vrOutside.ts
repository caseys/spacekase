import { suitSound } from "../audio/suit";
import * as THREE from "three/webgpu";
import { HALF } from "../sim/evaPose";
import type { EvaSnap } from "../sim/protocol";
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
import { holdRung, palmOf, type Hold } from "./vrHold";
import { Trail, type Trailing } from "./vrTrail";

/** From the middle of an astronaut to their eyes, m. */
const EYES = BODY.eye - HALF;
/** The fastest a hand pushes off the hull, m/s. */
const FASTEST = 1.8;
const V = (v: Vec3) => new THREE.Vector3(...v);
const DOWN = new THREE.Vector3(0, -1, 0);

/** A hand on the hull: where (the ship's axes), and where the palm is (the player's place). */
interface Grip {
  at: THREE.Vector3;
  palm: THREE.Vector3;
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
  private readonly grips = new Set<Grip>();
  /** While a hand holds: how they are turned in the ship's axes, and where that has their middle. */
  private readonly held = new THREE.Quaternion();
  hold: { to: Vec3; v: Vec3 } | null = null;
  private readonly trail = new Trail();
  private readonly ship = new THREE.Matrix4();
  /** Their hands on the hull where there is weight: they stay upright. */
  readonly climb = new Climb();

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
      const back = shipQ.clone().invert();
      const turn = new THREE.Quaternion().setFromRotationMatrix(
        vr.place.matrixWorld,
      );
      const feet = this.climb
        .origin(back.multiply(turn))
        .applyMatrix4(this.ship);
      this.keep(dt, feet.clone().addScaledVector(V(up), HALF));
      this.feet = 1;
      const by = feet.sub(V(middle));
      return { feet: add(at.r, [by.x, by.y, by.z]), up, ahead, speed: null };
    }
    this.hold = null;
    const walks = o.mode === "ground" && !o.hull;
    this.feet += Math.max(-dt * 2, Math.min(dt * 2, +walks - this.feet));
    // On a ladder a little off it: a player's arms are longer than an astronaut's.
    const off = o.mode === "ladder" ? -0.35 : 0;
    const eyes = add(at.r, qRotate(at.q, [0, EYES, off]));
    const hung = add(eyes, scale(up, -vr.tall));
    const stood = add(at.r, scale(up, -HALF));
    const turn = vr.turning(dt);
    if (turn) vr.turn(turn);
    const { throttle, side, pitch } = vr.sticks;
    vr.carried = Math.max(
      vr.carried,
      Math.min(1, Math.hypot(throttle, side, pitch)),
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
    return o.mode === "free" && !o.hull && o.chute <= 0 && !this.climb.holding;
  }
  /** A hand has them, at this middle (scene): where that is on the ship, and how fast it goes. */
  private keep(dt: number, middle: THREE.Vector3) {
    const to = middle.applyMatrix4(this.ship.clone().invert());
    const was = this.hold;
    const v = new THREE.Vector3(...(was?.v ?? [0, 0, 0]));
    if (was && dt > 0)
      v.lerp(
        to.clone().sub(V(was.to)).divideScalar(dt),
        1 - Math.exp(-dt * 15),
      ).clampLength(0, FASTEST);
    this.hold = { to: [to.x, to.y, to.z], v: [v.x, v.y, v.z] };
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
      this.turn = new THREE.Quaternion().setFromRotationMatrix(
        vr.place.matrixWorld,
      );
      off.set(0, 0, 0);
      this.trail.reset();
    }
    const turn = this.turn;
    this.ship.compose(shipAt, shipQ, new THREE.Vector3(1, 1, 1));
    const mid = () => new THREE.Vector3(0, EYES, 0).applyQuaternion(turn);
    const eye = () => spot.clone().add(mid()).add(off);
    if (grips.size) {
      // Where the hands have them: the ship takes them along, however it turns.
      turn.copy(shipQ).multiply(held);
      const at = new THREE.Vector3();
      for (const g of grips)
        at.add(g.at.clone().applyQuaternion(shipQ).add(shipAt)).sub(
          g.palm.clone().applyQuaternion(turn),
        );
      at.divideScalar(grips.size);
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
    if (len(o.jet) > 0.1) vr.carried = Math.max(vr.carried, 0.6);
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
    act: (a: "grab" | "ledge") => void,
    climb: (up: number) => void,
  ): Hold | null {
    if (o.mode !== "ladder") {
      // With weight a plain hull can't be held: a hand up at an edge pulls them up onto it.
      if (!o.grab && !o.weightless) {
        if (o.ledge) act("ledge");
        return null;
      }
      if (!o.grab) return this.grab(hand, hull, vr);
      act("grab");
    }
    return holdRung(hand, () => vr.place.matrixWorld, climb);
  }

  /** A hand closes on the hull: it holds there, and moving it moves them. */
  grab(hand: THREE.Matrix4, hull: THREE.Object3D, vr: VrView): Hold | null {
    if (!this.turn)
      return this.climb.grab(
        hand,
        [hull],
        this.ship,
        () => vr.place.matrixWorld,
      );
    const p = palmOf(hand);
    if (!touches(p, [hull])) return null;
    const palm = (h: THREE.Matrix4) =>
      palmOf(h).applyMatrix4(vr.place.matrixWorld.clone().invert());
    const inv = this.ship.clone().invert();
    const at = p.applyMatrix4(inv);
    const g: Grip = { at, palm: palm(hand) };
    const ship = new THREE.Quaternion().setFromRotationMatrix(this.ship);
    this.held.copy(ship.invert()).multiply(this.turn);
    this.grips.add(g);
    suitSound("grip");
    return {
      at: () => g.at.clone().applyMatrix4(this.ship),
      move: (h) => void (g.palm = palm(h)),
      drop: () => void (this.grips.delete(g) && suitSound("release")),
    };
  }
}
