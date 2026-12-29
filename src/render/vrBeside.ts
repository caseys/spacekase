import * as THREE from "three/webgpu";
import { palmOf, pulledBy, type Hold, type Pulled } from "./vrHold";
import { Blink } from "./vrKeep";
import type { VrView } from "./vr";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { type Body } from "../sim/bodies";
import { surfaceHeight } from "../terrain/height";
import { atBody } from "../sim/axis";
import { northRaw } from "../sim/north";
import { poleOf } from "../sim/pole";

/** How far off they stand before their hands have pulled the view, m. */
const AWAY = 25;
/**
 * Pulled about by the hands, the ship is as a model so much of its size, at about arm's length: a hand moves the view so
 * many times as far as it goes itself. And the smallest and largest that model gets.
 */
const SHIP = [0.02, 0.002, 0.1] as const;
/** Where the eyes are taken to be in their place. */
const EYES = new THREE.Vector3(0, 1.6, 0);
/** Round them: rad the view swings for a metre of the hand, sideways and up, and how many times e nearer or farther. */
const SWING = [4, 3, 4] as const;
/** How high over their middle it goes, rad: from level with it, well short of over the top. And how near and far, m. */
const HIGH = [0, 0.87] as const;
const FAR = [1.5, 15] as const;
/** The view round somebody: its bearing from them against north, how high over them, how far off; and the hand's palm. */
interface Round {
  turn: number;
  high: number;
  far: number;
  palm: THREE.Vector3 | null;
}
/** What the view takes of the flight. */
export interface Flown {
  /** A stick that flies it is pushed. */
  sticks: boolean;
  /** The chase view's eye, and the way it looks (level). first: it is taken anew. */
  behind(first: boolean): { eye: Vec3; ahead: Vec3 };
  /** Where the eyes can be instead, if not in the ground or a wall (world). Else only the feet are kept over the ground. */
  clear?(eye: Vec3): Vec3;
}

/**
 * The view from outside: a player with nothing to sit in or walk on stands beside the ship wherever it is, and goes with
 * it. Hands that close pull the view about as they do the builder's model. Nothing of the ship is touched. A push of a
 * stick takes it to the flat screen's chase view, level, until hands pull it again.
 *
 * Round a crew member (follows), one hand only swings it round them, level and facing them; two pull it about as above.
 */
export class Beside {
  /** This frame's view is this one. */
  on = false;
  /** The ship as a model in their place, as hands have pulled it (null: they haven't). */
  private at: THREE.Vector3 | null = null;
  private yaw = 0;
  private size: number;
  /** The hands that hold, in their place. */
  private readonly hands = new Set<{ m: THREE.Matrix4 }>();
  private from: Pulled | null = null;
  /** Swung round them by a hand (null: it isn't), and two hands have held and not yet both let go. */
  private round: Round | null = null;
  private pair = false;
  /** The chase view is up, the way it looked a frame ago, and the sticks were pushed then. */
  private chase = false;
  private looked: Vec3 = [0, 0, 0];
  private pushed = false;
  /** It goes over to chase in the dark, not by a slide. */
  private readonly blink = new Blink();

  /** away, sizes: as AWAY and SHIP, for what is looked at. follows: it is the chase view until hands pull it. */
  constructor(
    private readonly away = AWAY,
    private readonly sizes: readonly [number, number, number] = SHIP,
    private readonly follows = false,
  ) {
    this.size = sizes[0];
  }

  reset() {
    this.at = this.from = this.round = null;
    this.pair = false;
    this.yaw = 0;
    this.size = this.sizes[0];
    this.hands.clear();
    this.chase = this.pushed = false;
    this.blink.mesh.removeFromParent();
  }
  /** A hand closes. place: where their place is in the scene. */
  grab(hand: THREE.Matrix4, place: () => THREE.Matrix4): Hold {
    // (in their place, which this moves: from the scene it would feed itself)
    const own = (m: THREE.Matrix4) => place().clone().invert().multiply(m);
    const mine = { m: own(hand) };
    this.hands.add(mine);
    this.from = null;
    if (this.round) this.round.palm = null;
    return {
      move: (m) => void (mine.m = own(m)),
      drop: () => {
        this.hands.delete(mine);
        this.from = null;
        if (this.round) this.round.palm = null;
      },
    };
  }

  /** Each frame that they are there, feet above the ground. */
  stand(
    vr: VrView,
    camera: THREE.PerspectiveCamera,
    rel: (world: Vec3) => Vec3,
    B: Body,
    t: number,
    r: Vec3,
    ship: Vec3,
    centre: Vec3,
    flown: Flown,
    dt: number,
    scene: THREE.Scene,
  ) {
    this.on = true;
    const up = norm(r);
    const north = norm(northRaw(poleOf(B), up));
    const grounded = (feet: Vec3) => {
      if (flown.clear) return feet; // (its eyes are seen to, below)
      const c = sub(feet, centre);
      const d = norm(c);
      const low =
        B.radius + surfaceHeight(B.id, atBody(B, t, d), B.radius) - len(c);
      return low > 0 ? add(feet, scale(d, low)) : feet;
    };
    // The first push of a stick: chase, and whatever hands had pulled gives way.
    const goes =
      !this.chase &&
      ((flown.sticks && !this.pushed) ||
        (this.follows && !this.at && !this.round));
    this.pushed = flown.sticks;
    if (goes) {
      this.reset();
      this.chase = this.pushed = true;
      this.blink.hit();
    }
    let feet = grounded(add(ship, scale(north, -this.away)));
    let ahead = north;
    if (this.chase) {
      const c = flown.behind(goes);
      ahead = c.ahead;
      feet = grounded(sub(c.eye, scale(up, EYES.y)));
      // (the edges darken as it brings them round)
      const turned = Math.acos(Math.min(1, dot(ahead, this.looked)));
      if (!goes && dt > 0 && len(this.looked) > 0)
        vr.carried = Math.max(vr.carried, Math.min(1, turned / dt));
      this.looked = ahead;
    }
    // Their place's axes before anything is pulled, as vr.stand makes them.
    const y = new THREE.Vector3(...up);
    const back = new THREE.Vector3(...north).negate();
    const x = new THREE.Vector3().crossVectors(y, back).normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    const axes = new THREE.Matrix4().makeBasis(x, y, z);
    // Round them: level, facing them, so they stay in the middle.
    const swung = ({ turn, high, far }: Round) => {
      const out = x.clone().multiplyScalar(Math.sin(turn));
      out.addScaledVector(z, Math.cos(turn));
      const eye = out.clone().multiplyScalar(far * Math.cos(high));
      eye.addScaledVector(y, far * Math.sin(high) - EYES.y);
      feet = grounded(add(ship, eye.toArray()));
      ahead = out.negate().toArray();
    };
    if (this.round) swung(this.round);
    if (!this.hands.size) this.pair = false;
    else if (this.hands.size > 1) this.pair = true;
    // (a crew member's view is pulled about by two hands; the ship's by one too)
    const free = this.hands.size > (this.follows ? 1 : 0);
    if (free && !this.at) {
      // Pulled from where they are now, which from then on stays put against north.
      const inAxes = axes.clone().transpose();
      const faces = new THREE.Vector3(...ahead).applyMatrix4(inAxes);
      this.yaw = Math.atan2(faces.x, -faces.z);
      this.size = this.sizes[0];
      this.at = new THREE.Vector3(...sub(feet, ship))
        .applyMatrix4(inAxes)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw)
        .add(EYES)
        .multiplyScalar(-this.size)
        .add(EYES);
      this.chase = false;
      this.round = null;
    }
    if (free) {
      const now = [...this.hands].map((h) => h.m);
      this.from ??= {
        at: this.at!.clone(),
        yaw: this.yaw,
        size: this.size,
        hands: now.map((m) => m.clone()),
        turn: 0,
      };
      const to = pulledBy(this.from, now, this.sizes[1], this.sizes[2]);
      this.at!.copy(to.at);
      this.yaw = to.yaw;
      this.size = to.size;
    }
    if (this.at) {
      // The world pulled one way is they themselves gone the other.
      axes.multiply(new THREE.Matrix4().makeRotationY(-this.yaw));
      const off = EYES.clone()
        .sub(this.at)
        .divideScalar(this.size)
        .sub(EYES)
        .applyMatrix4(axes);
      feet = grounded(add(ship, off.toArray()));
      ahead = new THREE.Vector3(0, 0, -1).applyMatrix4(axes).toArray();
    }
    // One hand, and not the one left over of two: it drags them round, as it would the world.
    if (this.follows && this.hands.size === 1 && !this.pair) {
      const palm = palmOf([...this.hands][0].m);
      if (!this.round) {
        // From where the view is now, turned to face them.
        const off = new THREE.Vector3(...sub(feet, ship)).addScaledVector(
          y,
          EYES.y,
        );
        const far = off.length();
        this.round = {
          turn: Math.atan2(off.dot(x), off.dot(z)),
          high: THREE.MathUtils.clamp(Math.asin(off.dot(y) / far), ...HIGH),
          far: THREE.MathUtils.clamp(far, ...FAR),
          palm: null,
        };
        const was = ahead;
        swung(this.round);
        // (in the dark, if that is a jump)
        if (dot(was, ahead) < 0.97 || Math.abs(this.round.far - far) > 1)
          this.blink.hit();
        this.at = null;
        this.chase = false;
      }
      const o = this.round;
      if (o.palm) {
        const by = palm.clone().sub(o.palm);
        const turn = -by.x * SWING[0];
        const high = THREE.MathUtils.clamp(o.high - by.y * SWING[1], ...HIGH);
        const far = THREE.MathUtils.clamp(
          o.far * Math.exp(-by.z * SWING[2]),
          ...FAR,
        );
        // (the edges darken as it carries them round)
        const moved = Math.hypot(turn, high - o.high, Math.log(far / o.far));
        if (dt > 0) vr.carried = Math.max(vr.carried, Math.min(1, moved / dt));
        o.turn += turn;
        o.high = high;
        o.far = far;
        swung(o);
      }
      o.palm = palm;
    }
    if (flown.clear) {
      const high = scale(up, vr.tall);
      feet = sub(flown.clear(add(feet, high)), high);
    }
    vr.stand(camera, rel(feet), up, ahead);
    this.blink.update(dt, camera.position, scene);
  }
}
