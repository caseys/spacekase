import * as THREE from "three/webgpu";
import type { CockpitPanel } from "./cockpitPanel";

/** Something a hand has taken hold of. Hands are as the headset gives them: ahead is −Z, the palm a little behind. */
export interface Hold {
  /** The hand has moved. dt: s since the last time. */
  move(hand: THREE.Matrix4, dt: number): void;
  drop(): void;
  /** Where it is (world): the hand is drawn round it, wherever the player's own is. null: drawn where theirs is. */
  at?(): THREE.Vector3;
  /** What it steers with, -1..1, as the sticks do. */
  stick?: { pitch: number; yaw: number; roll: number };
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
/** Rungs: the body goes up as fast as the hand comes down. to: told how fast, m/s. */
export function holdRung(
  hand: THREE.Matrix4,
  place: () => THREE.Matrix4,
  to: (up: number) => void,
): Hold {
  const high = (h: THREE.Matrix4) =>
    palmOf(h).applyMatrix4(place().clone().invert()).y;
  let was = high(hand);
  let up = 0;
  return {
    move(h, dt) {
      const y = high(h);
      if (dt > 0) up += ((was - y) / dt - up) * Math.min(1, dt * 14);
      was = y;
      to(up);
    },
    drop: () => to(0),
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
/** The cabin's controls, for a hand: places are world. */
interface Controls {
  /** null: ours aren't in this cabin. */ panel: CockpitPanel | null;
  /** Where the stick's knob is; null: there is none. */
  stick: (() => THREE.Vector3) | null;
  seat(): THREE.Matrix4;
  throttle: number;
  setThrottle(f: number): void;
  /** A screen's board that swings: how far the hand is from it, and how to take it. */
  board?: [number, () => Hold] | null;
  /** Take hold of the ball where a ray points. */
  roll(
    ray: THREE.Raycaster,
  ): ((ray: THREE.Raycaster | null, end?: "end") => void) | null;
}
const REACH = 0.07;
/** The throttle, the stick, the ball or a swinging board: whichever the hand is nearest to, within reach. */
export function holdControls(hand: THREE.Matrix4, c: Controls): Hold | null {
  const { panel, stick } = c;
  const p = palmOf(hand);
  const far = (at: THREE.Vector3, r: number) => at.distanceTo(p) - r;
  const near: [number, () => Hold | null][] = [];
  if (panel)
    near.push([far(panel.ballAt, 0.06), () => holdBall(hand, panel, c)]);
  if (panel?.lever.visible)
    near.push([far(panel.knob, 0.03), () => holdThrottle(p, panel, c)]);
  if (stick)
    near.push([
      far(stick(), 0.05),
      () => holdStick(hand, () => c.seat(), stick),
    ]);
  if (c.board) near.push(c.board);
  near.sort((a, b) => a[0] - b[0]);
  return near.length && near[0][0] < REACH ? near[0][1]() : null;
}
function holdThrottle(
  p: THREE.Vector3,
  panel: CockpitPanel,
  c: Controls,
): Hold {
  const off = c.throttle - panel.travel(p);
  return {
    at: () => panel.knob,
    move(h) {
      const f = panel.travel(palmOf(h)) + off;
      c.setThrottle(f < 0.03 ? 0 : f > 0.97 ? 1 : f);
    },
    drop() {},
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
