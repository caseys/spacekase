import * as THREE from "three/webgpu";
import { INSIDE, fovOf, seeOf } from "./insideView";
import type { Cabin } from "./openCabin";

/** Where the pilot's eye is and which way it looks, in capsule-part axes. A pilot body can supply this later. */
export interface EyePose {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
}

const YAW_MAX = 2.1;
const PITCH_MIN = -1.25;
const PITCH_MAX = 1.2;
const clamp = THREE.MathUtils.clamp;

/** Head turned by dragging, field of view by the wheel or a pinch. */
export class HeadLook implements EyePose {
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  /** Top to bottom, as the camera wants it. */
  fov = 60;
  private aspect = 16 / 9;
  private spec!: Cabin;
  private yaw = 0;
  private pitch = 0;
  /** Tilted over only to see something straight that is off to the side. */
  private roll = 0;
  /** Looking at the nose (+Y), head toward the hatch side (−Z): the navball's way up. */
  private readonly base = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0, -1, 0),
    ),
  );
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  get ahead() {
    return this.base;
  }
  constructor(spec: Cabin) {
    this.use(spec);
  }
  /** Easing toward something to read it, or back from it. */
  private to: { yaw: number; pitch: number; roll: number; fov: number } | null =
    null;
  /** Leaning in: how the head was before. */
  private back: { yaw: number; pitch: number } | null = null;
  /** How wide to see when not leaning in, corner to corner: kept apart from fov, which an upright phone holds down. */
  private see = INSIDE.see;
  use(spec: Cabin) {
    this.spec = spec;
    this.sit(0);
    this.reset();
  }
  /** Which couch the eye is in. */
  sit(seat: number) {
    const [x, y, z] = this.spec.eye;
    this.pos.set(x + (this.spec.seats[seat] ?? 0), y, z);
  }
  get near() {
    return this.back !== null;
  }
  /** Turn to a point and look closely enough that a thing w × h m there, its top toward `up`, fills the view. */
  lean(at: THREE.Vector3, up: THREE.Vector3, w: number, h: number) {
    const d = at.clone().sub(this.pos);
    const far = d.length();
    const v = d.divideScalar(far).applyQuaternion(this.base.clone().invert());
    this.back ??= this.to ?? { yaw: this.yaw, pitch: this.pitch }; // still on the way back from the last time: back to there
    const yaw = clamp(Math.atan2(-v.x, -v.z), -YAW_MAX, YAW_MAX);
    const pitch = clamp(Math.asin(clamp(v.y, -1, 1)), PITCH_MIN, PITCH_MAX);
    const seen = up.clone().applyQuaternion(
      this.base
        .clone()
        .multiply(
          new THREE.Quaternion().setFromEuler(this.euler.set(pitch, yaw, 0)),
        )
        .invert(),
    );
    this.to = {
      yaw,
      pitch,
      roll: Math.atan2(-seen.x, seen.y),
      fov: Math.min(
        fovOf(INSIDE.max, this.aspect),
        (2 * Math.atan(Math.max(h, w / this.aspect) / 2 / far) * 180) / Math.PI,
      ),
    };
  }
  /** Sit back again: to how it was, or looking where the head is now turned. */
  sitBack(stay = false) {
    if (!this.back) return;
    this.to = {
      ...(stay ? { yaw: this.yaw, pitch: this.pitch } : this.back),
      roll: 0,
      fov: fovOf(this.see, this.aspect),
    };
    this.back = null;
  }
  step(dt: number) {
    if (!this.to) return;
    const { to } = this;
    const k = 1 - Math.exp(-dt * 11);
    this.fov += (to.fov - this.fov) * k;
    this.roll += (to.roll - this.roll) * k;
    this.turnBy((to.yaw - this.yaw) * k, (to.pitch - this.pitch) * k);
    if (
      Math.abs(to.fov - this.fov) < 0.02 &&
      Math.abs(to.yaw - this.yaw) +
        Math.abs(to.pitch - this.pitch) +
        Math.abs(to.roll - this.roll) <
        2e-4
    ) {
      this.to = null;
    }
  }
  /** The pilot turns their head. */
  turn(yaw: number, pitch: number) {
    this.sitBack(true);
    this.turnBy(yaw, pitch);
    if (this.to) {
      this.to.yaw = this.yaw;
      this.to.pitch = this.pitch;
    }
  }
  private turnBy(yaw: number, pitch: number) {
    this.yaw = clamp(this.yaw + yaw, -YAW_MAX, YAW_MAX);
    this.pitch = clamp(this.pitch + pitch, PITCH_MIN, PITCH_MAX);
    this.quat
      .copy(this.base)
      .multiply(
        new THREE.Quaternion().setFromEuler(
          this.euler.set(this.pitch, this.yaw, this.roll),
        ),
      );
  }
  zoom(k: number) {
    this.sitBack(true);
    const fov = clamp(
      (this.to?.fov ?? this.fov) * k,
      fovOf(INSIDE.min, this.aspect),
      fovOf(INSIDE.max, this.aspect),
    );
    this.see = seeOf(fov, this.aspect);
    if (this.to) this.to.fov = fov;
    else this.fov = fov;
  }
  /** The screen has another shape (a phone turned): as much is seen as before. True: it has (a screen leaned in to is to be framed again). */
  fit(aspect: number): boolean {
    if (aspect === this.aspect) return false;
    const rest = this.rest();
    this.aspect = aspect;
    const down = this.rest() - rest;
    if (this.back) {
      this.back.pitch += down; // and what is leaned in to is framed again
    } else {
      if (this.to) {
        this.to.pitch += down;
        this.to.fov = fovOf(this.see, aspect);
      }
      this.fov = fovOf(this.see, aspect);
      this.turnBy(0, down);
    }
    return true;
  }
  /** Eyes a little down when the picture is low, so that the screens under the window are in it. rad */
  private rest() {
    return (
      (-Math.max(0, 48 - fovOf(INSIDE.see, this.aspect) / 2) * Math.PI) / 180
    );
  }
  reset() {
    this.to = this.back = null;
    this.roll = 0;
    this.see = INSIDE.see;
    this.fov = fovOf(this.see, this.aspect);
    this.turnBy(-this.yaw, this.rest() - this.pitch);
  }
}
