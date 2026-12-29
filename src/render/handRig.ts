import * as THREE from "three/webgpu";

/**
 * A hand's joints and what moves them, whatever the hand looks like: its bones have the names WebXR gives a hand's
 * joints, and a hand that lacks a finger lacks its bones. At rest the fingers lie straight along the hand's −Y, the
 * palm facing −X on the left hand and +X on the right, the thumb's side +Z.
 */
export interface Curl {
  /** How far the fist is closed, 0..1. */
  grip: number;
  /** Above 0: the first finger is straight and the rest are closed. Below 0: it meets the thumb, a pinch. −1..1. */
  point: number;
  /** 0 up, 1 down on the fingers, 2 round a bar the hand holds. */
  thumb: number;
  /** Each digit's three joints closed till it touches what is held (handFit.ts), 0 open .. 1 closed: index, middle, ring, little, thumb (all three alike). */
  fit?: readonly (readonly number[])[];
}

const FINGERS = [
  "index-finger",
  "middle-finger",
  "ring-finger",
  "pinky-finger",
] as const;
export type Digit = (typeof FINGERS)[number] | "thumb";
/** A digit's three bones that bend, from the palm out. */
export const jointsOf = (d: Digit) =>
  d === "thumb"
    ? ["thumb-metacarpal", "thumb-phalanx-proximal", "thumb-phalanx-distal"]
    : [
        `${d}-phalanx-proximal`,
        `${d}-phalanx-intermediate`,
        `${d}-phalanx-distal`,
      ];

/**
 * A pose, radians. Each finger: how far its three joints bend, and how far it leans to the thumb's side. The thumb: how
 * far it turns in over the palm, down along the fingers and away from them, then how far its last two joints bend.
 */
const N = 21;
const THUMB = 16;
type Pose = readonly number[];
const pose = (
  index: Pose,
  middle: Pose,
  ring: Pose,
  pinky: Pose,
  thumb: Pose,
): Pose => [...index, ...middle, ...ring, ...pinky, ...thumb];

const FIST_FINGERS = [
  [1.32, 1.25, 0.62, 0],
  [1.36, 1.28, 0.62, 0],
  [1.4, 1.3, 0.62, 0],
  [1.42, 1.3, 0.62, 0],
] as const;
const POSES = {
  open: pose(
    [0, 0.02, 0.02, 0.16],
    [0.02, 0.02, 0.02, 0],
    [0.02, 0.03, 0.02, -0.16],
    [0.03, 0.04, 0.02, -0.22],
    [-0.1, 0, -0.12, -0.05, -0.08],
  ),
  relaxed: pose(
    [0.22, 0.26, 0.16, 0.05],
    [0.32, 0.34, 0.2, 0],
    [0.42, 0.4, 0.24, -0.05],
    [0.44, 0.42, 0.25, -0.08],
    [0.4, 0, 0, 0.2, 0.2],
  ),
  fist: pose(...FIST_FINGERS, [1.05, 0.12, 0.1, 0.45, 0.55]),
  up: pose(...FIST_FINGERS, [0.05, -0.95, 0, -0.1, -0.2]),
  point: pose(
    [0.02, 0.05, 0.04, 0],
    FIST_FINGERS[1],
    FIST_FINGERS[2],
    FIST_FINGERS[3],
    [1.05, 0.12, 0.1, 0.45, 0.45],
  ),
  pinch: pose(
    [1.02, 0.78, 0.4, 0.04],
    [0.5, 0.4, 0.25, 0],
    [0.36, 0.34, 0.2, -0.06],
    [0.34, 0.32, 0.2, -0.14],
    [0.92, 0, 0, 0.3, 0.42],
  ),
  bar: pose(
    [0.72, 0.98, 0.8, 0.02],
    [0.76, 1, 0.8, 0],
    [0.8, 1.02, 0.8, -0.02],
    [0.84, 1.02, 0.8, -0.04],
    [1.3, 0.05, 0, 0.3, 0.45],
  ),
};

/** How much of its way each digit goes in a second: the outer fingers close first, the thumb comes last. */
const PACE = [15, 19, 24, 28, 12];
/** Half closed already with the hand at ease. */
const EASE = 0.2;

const { lerp, clamp } = THREE.MathUtils;
/** The thumb's last joints bend towards the palm. */
const THUMB_AXIS = new THREE.Vector3(0, -0.62, -0.75).normalize();

/** Between two poses, one number of them. */
const mix = (a: Pose, b: Pose, i: number, k: number) => lerp(a[i], b[i], k);

/** A number of the pose with its joint so far closed: a finger's toward a fist, the thumb's toward its way round a bar. */
const fitted = (i: number, fit: readonly (readonly number[])[]) =>
  i < THUMB
    ? mix(POSES.open, POSES.fist, i, fit[i >> 2][i % 4 < 3 ? i % 4 : 0])
    : mix(POSES.open, POSES.bar, i, fit[4][0]);

/** What the number of the pose should be for a curl. Somebody else's comes over the network, and may be anything. */
function wanted(i: number, c: Curl): number {
  if (c.fit) return fitted(i, c.fit);
  const grip = clamp(c.grip, 0, 1);
  const thumb = clamp(c.thumb, 0, 1);
  const { open, relaxed, fist, up, point, pinch, bar } = POSES;
  let x: number;
  if (i < THUMB)
    x =
      grip < EASE
        ? mix(open, relaxed, i, grip / EASE)
        : mix(relaxed, fist, i, (grip - EASE) / (1 - EASE));
  else x = lerp(mix(open, up, i, grip), mix(relaxed, fist, i, grip), thumb);
  // (pointed at 0.75 already: more than 0.8 also shows others its ray)
  if (c.point > 0) x = lerp(x, point[i], Math.min(1, c.point / 0.75));
  else x = lerp(x, pinch[i], Math.min(1, -c.point));
  return lerp(x, bar[i], clamp(c.thumb - 1, 0, 1));
}

/**
 * The fingers as a controller feels them. held: they are round something. near: the first finger is by what it can
 * press. A fist with a finger off the trigger points; with the thumb off everything, it is up.
 */
export function fingers(
  c: Curl,
  pad: Gamepad | undefined,
  held: boolean,
  near: boolean,
) {
  const b = pad?.buttons;
  const grip = b?.[1]?.value ?? 0;
  const bent = !!b?.[0]?.touched;
  let down = false;
  for (let i = 3; i < 7; i++) down ||= !!b?.[i]?.touched;
  c.grip = held ? 0.85 : EASE + (1 - EASE) * grip;
  if (held) c.point = 0;
  else if (bent) c.point = -(b?.[0]?.value ?? 0) * (1 - grip);
  else c.point = near ? 1 : grip > 0.5 ? 0.75 : 0;
  c.thumb = held ? 2 : down ? 1 : 0.4 * (1 - grip);
}

/** Moves the joints of one hand. */
export class HandRig {
  private readonly now = new Float32Array(N);
  private readonly digits: (readonly THREE.Object3D[] | null)[];
  private readonly s: 1 | -1;
  private readonly axis: THREE.Vector3;

  /** wrist: what the joints hang on; they are found by their names. */
  constructor(wrist: THREE.Object3D, side: 0 | 1) {
    this.s = side === 0 ? 1 : -1;
    this.axis = new THREE.Vector3(
      THUMB_AXIS.x,
      this.s * THUMB_AXIS.y,
      this.s * THUMB_AXIS.z,
    );
    this.digits = [...FINGERS, "thumb" as const].map((d) => {
      const b = jointsOf(d).map((n) => wrist.getObjectByName(n));
      return b.every((x) => x !== undefined) ? b : null;
    });
  }

  /** dt: the fingers go there, each at its own pace; without it they are there. */
  drive(c: Curl, dt = Infinity) {
    const { now, s, digits } = this;
    for (let d = 0; d < digits.length; d++) {
      const b = digits[d];
      if (!b) continue;
      const k = 1 - Math.exp(-dt * PACE[d]);
      const at = 4 * d;
      const end = d === 4 ? N : at + 4;
      for (let i = at; i < end; i++) now[i] += (wanted(i, c) - now[i]) * k;
      if (d < 4) {
        b[0].rotation.set(-now[at + 3], 0, -s * now[at]);
        b[1].rotation.z = -s * now[at + 1];
        b[2].rotation.z = -s * now[at + 2];
      } else {
        b[0].rotation.set(now[at + 1], -s * now[at], -s * now[at + 2]);
        b[1].quaternion.setFromAxisAngle(this.axis, now[at + 3]);
        b[2].quaternion.setFromAxisAngle(this.axis, now[at + 4]);
      }
    }
  }
}
