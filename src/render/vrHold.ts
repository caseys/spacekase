import * as THREE from "three/webgpu";
import type { CockpitPanel, Slide } from "./cockpitPanel";

/** Something a hand has taken hold of. Hands are as the headset gives them: ahead is −Z, the palm a little behind. */
export interface Hold {
  /** The hand has moved. dt: s since the last time. */
  move(hand: THREE.Matrix4, dt: number): void;
  drop(): void;
  /** Where it is (world): the hand is drawn round it, wherever the player's own is. null: drawn where theirs is. */
  at?(): THREE.Vector3;
  /** The drawn hand is laid on what it holds (handFit.ts): true, found among what is drawn there; or a known bar. */
  lies?: true | (() => Bar);
  /** What it steers with, -1..1, as the sticks do. */
  stick?: { pitch: number; yaw: number; roll: number };
}
/** A hand that holds what stands still in a frame: the point it holds (the frame's axes), and where its palm is (the player's place). */
export interface Grip {
  at: THREE.Vector3;
  palm: THREE.Vector3;
}
/**
 * The hands that hold, and where they have the player: the newest of them leads, one to one, against the way it goes.
 * Nothing jumps as a hand takes hold or lets go, and no hand turns anybody.
 */
export class Grips {
  private readonly list: Grip[] = [];
  /** What the leading palm is measured from (the frame's axes). */
  private readonly anchor = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  get size() {
    return this.list.length;
  }
  private palm() {
    return this.list[this.list.length - 1].palm
      .clone()
      .applyQuaternion(this.turn);
  }
  /** real: where the palm itself is now (the frame's axes), which may be off the point held. Returns: let go. */
  add(g: Grip, real: THREE.Vector3) {
    this.list.push(g);
    this.anchor.copy(real);
    return () => {
      const i = this.list.indexOf(g);
      if (i < 0) return false;
      const led = i === this.list.length - 1 && i > 0;
      const was = led ? this.anchor.clone().sub(this.palm()) : null;
      this.list.splice(i, 1);
      if (was) this.anchor.copy(this.palm()).add(was);
      return true;
    };
  }
  clear() {
    this.list.length = 0;
  }
  /** Where they have the origin of the player's place, turned so (the frame's axes). */
  origin(turn = this.turn) {
    this.turn.copy(turn);
    return this.anchor.clone().sub(this.palm());
  }
  /** It is somewhere else after all (a wall, a floor, or they turned about their head): the hands go on from there. */
  put(origin: THREE.Vector3, turn = this.turn) {
    if (!this.size) return;
    this.turn.copy(turn);
    this.anchor.copy(this.palm()).add(origin);
  }
  /** What they hold has gone up by so much, m. */
  lift(by: number) {
    this.anchor.y += by;
    for (const g of this.list) g.at.y += by;
  }
}
/** s over which the speed of one who lets go is taken. */
const WINDOW = 0.1;
/** How fast a place has been going of late. */
export class Pace {
  readonly v = new THREE.Vector3();
  private readonly seen: { p: THREE.Vector3; t: number }[] = [];
  private t = 0;
  reset() {
    this.seen.length = 0;
    this.v.set(0, 0, 0);
  }
  /** dt s since the last time; most: m/s. */
  step(p: THREE.Vector3, dt: number, most: number) {
    const { seen, v } = this;
    if (dt <= 0) return v;
    this.t += dt;
    seen.push({ p: p.clone(), t: this.t });
    while (seen.length > 2 && this.t - seen[1].t >= WINDOW) seen.shift();
    const span = this.t - seen[0].t;
    if (span > 0) v.subVectors(p, seen[0].p).divideScalar(span);
    return v.clampLength(0, most);
  }
  /** Moved by something that was no going (turned about their head): that doesn't count. */
  shift(by: THREE.Vector3) {
    for (const s of this.seen) s.p.add(by);
  }
}

/** A round bar, world: its ends and how thick it is, m. */
export interface Bar {
  a: THREE.Vector3;
  b: THREE.Vector3;
  r: number;
}
/** The middle of the palm, in a hand's own axes. */
const PALM = new THREE.Vector3(0, 0, 0.045);
export const palmOf = (hand: THREE.Matrix4) => PALM.clone().applyMatrix4(hand);
/** The hand, turned as it is, with its palm at p. */
export function palmAt(hand: THREE.Matrix4, p: THREE.Vector3) {
  const m = hand.clone().setPosition(0, 0, 0);
  return m.setPosition(p.clone().sub(PALM.clone().applyMatrix4(m)));
}
/** A controller shakes: k 0..1, for ms. */
export const pulse = (pad: Gamepad | undefined, k: number, ms: number) =>
  void (
    pad as unknown as
      | { hapticActuators?: { pulse?(k: number, ms: number): unknown }[] }
      | undefined
  )?.hapticActuators?.[0]?.pulse?.(k, ms);
/** How far a stick is pushed, 0 round the middle. */
export const dead = (v: number) => {
  const a = Math.abs(v);
  return a < 0.15
    ? 0
    : Math.round(Math.sign(v) * ((a - 0.15) / 0.85) ** 1.6 * 20) / 20;
};
/** The stick, or on controllers with none (Vive, older Windows ones) the touchpad: [x, y], each with dead(). */
export const stickOf = (pad?: Gamepad | null): [number, number] => {
  const a = pad?.axes ?? [];
  return [dead(a[2] || a[0] || 0), dead(a[3] || a[1] || 0)];
};
/** A push along one way of a stick: nothing for the first bit, gentle round the middle. */
const pushed = (v: number, full: number) => {
  const a = Math.min(1, Math.max(0, (Math.abs(v) / full - 0.12) / 0.88));
  return Math.round(Math.sign(v) * a ** 1.4 * 20) / 20;
};
/**
 * A control stick: where the hand goes from where it took hold is how far it is pushed, and a twist of the wrist is roll.
 * seat: world axes of whoever sits there (right, up, back).
 */
function holdStick(
  hand: THREE.Matrix4,
  seat: () => THREE.Matrix4,
  knob: () => THREE.Vector3,
  grip: () => Bar,
): Hold {
  const rel = (h: THREE.Matrix4) => seat().clone().invert().multiply(h);
  const from = rel(hand);
  const p0 = palmOf(from);
  const twist = (m: THREE.Matrix4) => {
    const ahead = new THREE.Vector3(0, 0, -1).transformDirection(m);
    return Math.atan2(ahead.x, -ahead.z);
  };
  const t0 = twist(from);
  const stick = { pitch: 0, yaw: 0, roll: 0 };
  return {
    stick,
    at: knob,
    lies: grip,
    move(h) {
      const now = rel(h);
      const d = palmOf(now).sub(p0);
      const t = twist(now) - t0;
      stick.pitch = pushed(-d.z, 0.09);
      stick.yaw = pushed(-d.x, 0.09);
      stick.roll = pushed(Math.atan2(Math.sin(t), Math.cos(t)), 0.6);
    },
    drop() {},
  };
}
/** The hands on rungs, in the order they took hold, and how fast each takes the body up. */
const rungs: { up: number }[] = [];
/** Rungs: the body goes up as fast as the hand comes down, the newest hand on them leading. to: told how fast, m/s. */
export function holdRung(
  hand: THREE.Matrix4,
  place: () => THREE.Matrix4,
  to: (up: number) => void,
): Hold {
  const high = (h: THREE.Matrix4) =>
    palmOf(h).applyMatrix4(place().clone().invert()).y;
  let was = high(hand);
  const mine = { up: 0 };
  rungs.push(mine);
  const tell = () => to(rungs[rungs.length - 1]?.up ?? 0);
  return {
    lies: true,
    move(h, dt) {
      const y = high(h);
      if (dt > 0) mine.up += ((was - y) / dt - mine.up) * Math.min(1, dt * 14);
      was = y;
      tell();
    },
    drop() {
      const i = rungs.indexOf(mine);
      if (i >= 0) rungs.splice(i, 1);
      tell();
    },
  };
}

/** Where the grip of the stick is from the eyes (right, up, back), and how high on it the hand goes. */
const STICK = new THREE.Vector3(0.27, -0.46, -0.3);
interface Pose {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
}
/** Beside the right knee of somebody whose eyes are there, for their own hand. */
export const reachOf = ({ pos, quat }: Pose): Pose => ({
  pos: STICK.clone().applyQuaternion(quat).add(pos),
  quat,
});
export const stickTop = (stick: THREE.Object3D) =>
  stick.localToWorld(new THREE.Vector3());
/** The stick's grip, where a fist goes round it (stick.ts). */
export const stickGrip = (stick: THREE.Object3D): Bar => ({
  a: stick.localToWorld(new THREE.Vector3(0, -0.04, 0)),
  b: stick.localToWorld(new THREE.Vector3(0, 0.04, 0)),
  r: 0.0165 * stick.scale.x,
});
/** Stand the stick upright with its grip there, pushed as the controls are. big: as a hand wants it. */
export function standStick(
  stick: THREE.Object3D,
  { pos, quat }: Pose,
  c: { pitch: number; yaw: number; roll: number },
  big = 1,
) {
  stick.position.copy(pos);
  stick.quaternion.copy(quat);
  stick.scale.setScalar(big);
  stick.rotateX(-c.pitch * 0.3);
  stick.rotateZ(c.yaw * 0.3);
  stick.rotateY(-c.roll * 0.3);
}
/** A lever taken hold of: where it is pulled to, 0..1 and past its ends too, and letting go. */
export interface Pull {
  to(f: number): void;
  drop?(): void;
}
/** The cabin's controls, for a hand: places are world. */
interface Controls {
  /** null: ours aren't in this cabin. */ panel: CockpitPanel | null;
  /** Where the stick's knob and its grip are; null: there is none. */
  stick: (() => THREE.Vector3) | null;
  grip(): Bar;
  seat(): THREE.Matrix4;
  throttle: number;
  setThrottle(f: number): void;
  /** How far out the flaps are, 0..1, and taking hold of their lever. */
  flaps: number;
  pullFlaps(): Pull;
  /** A screen's board that swings: how far the hand is from it, and how to take it. */
  board?: [number, () => Hold] | null;
  /** Take hold of the ball where a ray points. */
  roll(
    ray: THREE.Raycaster,
  ): ((ray: THREE.Raycaster | null, end?: "end") => void) | null;
}
const REACH = 0.07;
/** The throttle, the flaps' lever, the stick, the ball or a swinging board: whichever the hand is nearest to, within reach. */
export function holdControls(hand: THREE.Matrix4, c: Controls): Hold | null {
  const { panel, stick } = c;
  const p = palmOf(hand);
  const far = (at: THREE.Vector3, r: number) => at.distanceTo(p) - r;
  const near: [number, () => Hold | null][] = [];
  if (panel)
    near.push([far(panel.ballAt, 0.06), () => holdBall(hand, panel, c)]);
  const lever = (l: Slide, from: number, pull: () => Pull) => {
    if (l.group.visible)
      near.push([far(l.knob, 0.03), () => holdLever(p, l, from, pull())]);
  };
  if (panel) {
    lever(panel.lever, c.throttle, () => ({
      to: (f) => c.setThrottle(f < 0.03 ? 0 : f > 0.97 ? 1 : f),
    }));
    lever(panel.flaps, c.flaps, () => c.pullFlaps());
  }
  if (stick)
    near.push([
      far(stick(), 0.05),
      () =>
        holdStick(
          hand,
          () => c.seat(),
          stick,
          () => c.grip(),
        ),
    ]);
  if (c.board) near.push(c.board);
  near.sort((a, b) => a[0] - b[0]);
  return near.length && near[0][0] < REACH ? near[0][1]() : null;
}
function holdLever(
  p: THREE.Vector3,
  lever: Slide,
  from: number,
  pull: Pull,
): Hold {
  const off = from - lever.travel(p);
  return {
    at: () => lever.knob,
    lies: () => lever.bar,
    move: (h) => pull.to(lever.travel(palmOf(h)) + off),
    drop: () => pull.drop?.(),
  };
}
function holdBall(
  hand: THREE.Matrix4,
  panel: CockpitPanel,
  c: Controls,
): Hold | null {
  const ray = new THREE.Raycaster();
  const aim = (h: THREE.Matrix4) => {
    // From well back, so that a hand right on it still has a front to point at.
    const ahead = panel.ballAt
      .sub(new THREE.Vector3().setFromMatrixPosition(c.seat()))
      .normalize();
    ray.set(palmOf(h).addScaledVector(ahead, -0.3), ahead);
    return ray;
  };
  const roll = c.roll(aim(hand));
  return roll && { move: (h) => roll(aim(h)), drop: () => roll(null, "end") };
}

/** What hands pull about (a model, or the world as seen from outside), as it was when they took it: where it is in their place, how it is turned about up, how big. */
export interface Pulled {
  at: THREE.Vector3;
  yaw: number;
  size: number;
  hands: THREE.Matrix4[];
  /** How far they have turned it, last they could tell. */
  turn: number;
}
/** Which way a hand points over the floor; null: too near straight up or down to say. */
const facing = (hand: THREE.Matrix4) => {
  const v = new THREE.Vector3(0, 0, -1).transformDirection(hand);
  return Math.hypot(v.x, v.z) < 0.35 ? null : Math.atan2(-v.z, v.x);
};
/** Where it is now. One hand moves it, and turns it as the wrist turns; two turn it by where they are, and change its size. */
export function pulledBy(
  from: Pulled,
  now: readonly THREE.Matrix4[],
  least: number,
  most: number,
) {
  const hands = now.map(palmOf);
  const was = from.hands.map(palmOf);
  const mid = (h: THREE.Vector3[]) =>
    h.length > 1 ? h[0].clone().add(h[1]).multiplyScalar(0.5) : h[0];
  let k = 1;
  if (hands.length > 1) {
    const a = was[1].clone().sub(was[0]);
    const b = hands[1].clone().sub(hands[0]);
    const size = Math.max(
      least,
      Math.min(most, (from.size * b.length()) / Math.max(0.05, a.length())),
    );
    k = size / from.size;
    from.turn = Math.atan2(-b.z, b.x) - Math.atan2(-a.z, a.x);
  } else {
    const a = facing(from.hands[0]);
    const b = facing(now[0]);
    if (a !== null && b !== null)
      from.turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  }
  const at = from.at
    .clone()
    .sub(mid(was))
    .multiplyScalar(k)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), from.turn)
    .add(mid(hands));
  return { at, yaw: from.yaw + from.turn, size: from.size * k };
}

/** Darkens the edges of the view while the player is carried along: what moves there is what makes one ill. */
export class Tunnel {
  readonly mesh: THREE.Mesh;
  private readonly mat = new THREE.MeshBasicMaterial({
    color: 0x05070a,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.BackSide,
  });
  private now = 0;
  constructor() {
    // Rings round the way ahead: clear as far as 30° out, dark from 48°.
    const g = new THREE.SphereGeometry(1, 40, 24, 0, Math.PI * 2, 0.5, 2.64);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    const c = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const out = Math.acos(Math.max(-1, Math.min(1, -p.getZ(i))));
      c.set([1, 1, 1, THREE.MathUtils.smoothstep(out, 0.52, 0.84)], i * 4);
    }
    g.setAttribute("color", new THREE.BufferAttribute(c, 4));
    this.mat.vertexColors = true;
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.name = "dark edges";
    this.mesh.renderOrder = 900;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  /** to: how dark, 0..1. head: where it is in the rig. */
  update(dt: number, to: number, head: THREE.Camera) {
    this.now += (to - this.now) * Math.min(1, dt * (to > this.now ? 8 : 4));
    this.mesh.visible = this.now > 0.02;
    this.mat.opacity = this.now;
    this.mesh.position.copy(head.position);
    this.mesh.quaternion.copy(head.quaternion);
  }
}
