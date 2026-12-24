import * as THREE from "three/webgpu";
import type { Mood, Move } from "../crewModel";
import { hold, letGo, turned, type Walker, type Way } from "./hatchScene";
import type { Pose } from "./sceneCamera";
import type { Step } from "./timeline";

/** Where the view stands off the hatch, and what it looks at: out of it, along the hull away from the hinge, and up it, m. */
const EYE = [6, 3, -1.2] as const;
const LOOK = [2.9, 0.9, -0.7] as const;
/** s the hatch takes to fly open. */
const BLOWN = 0.12;
/** s it stays with the last one after they have jumped, and in all at most. */
const STAYS = 0.9;
const LONGEST = 5;

const off = (w: Way, [out, clear, along]: readonly [number, number, number]) =>
  w.at
    .clone()
    .addScaledVector(w.out, out)
    .addScaledVector(w.clear, clear)
    .addScaledVector(w.along, along);

/**
 * They jump, one after the other: the view holds still off the hatch, goes along with the ship but doesn't turn with
 * it, until the one the player goes on with has jumped.
 */
export class BailWatch {
  readonly eye: THREE.Vector3;
  readonly mark: THREE.Vector3;
  private t = 0;
  private since: number | null = null;
  constructor(private readonly way: Way) {
    this.eye = off(way, EYE);
    this.mark = off(way, LOOK);
  }
  /** The last one, whom it waits for. */
  jumped() {
    this.since ??= 0;
  }
  /** A frame on. True: it is over. */
  frame(dt: number) {
    this.t += dt;
    hold(this.way, Math.min(1, this.t / BLOWN));
    if (this.since !== null) this.since += dt;
    return this.t > LONGEST || (this.since ?? 0) > STAYS;
  }
  end() {
    letGo(this.way);
  }
}

/** A way to jump. */
interface Style {
  move: Move;
  mood: Mood;
  speed?: number;
  /** Which way their head and their face are as they come out: out of the hatch, and up the door. */
  head: readonly [number, number];
  face: readonly [number, number];
  /** How often they turn over, and about what (their own axes: +X their left, +Y up, +Z ahead). */
  turns: number;
  about: readonly [number, number, number];
  /** m to the side on the way. */
  aside: number;
}
const STYLES: readonly Style[] = [
  // A dive.
  {
    move: "crawl",
    mood: "happy",
    head: [1, 0.1],
    face: [0, -1],
    turns: 1,
    about: [1, 0, 0.25],
    aside: 0.3,
  },
  // A cannonball.
  {
    move: "sit",
    mood: "wow",
    head: [0.3, 1],
    face: [1, 0],
    turns: 2,
    about: [1, 0.2, 0],
    aside: -0.2,
  },
  // A cartwheel.
  {
    move: "air",
    mood: "happy",
    head: [0.6, 1],
    face: [1, 0],
    turns: -1,
    about: [0.15, 0.2, 1],
    aside: 0.6,
  },
  // Running on in the air.
  {
    move: "walk",
    mood: "wow",
    speed: 3.4,
    head: [0.2, 1],
    face: [1, 0],
    turns: 1,
    about: [0.3, 1, 0],
    aside: -0.5,
  },
  // Backwards, over the head.
  {
    move: "chute",
    mood: "happy",
    head: [0.4, 1],
    face: [-1, 0],
    turns: -1,
    about: [1, 0, -0.35],
    aside: 0.1,
  },
];
/** s from the hatch to where the simulation has them, and till they have stopped turning over. */
const LEAP = 0.35;
const TUMBLES = 1.7;
/** m from the soles to what they turn about. */
const MIDDLE = 0.65;

/** Out in a leap, the nth of them, each in their own way. there: where they really are by now. */
export function leap(
  w: Way,
  nth: number,
  there: () => Pose,
  go: (at: Walker) => void,
): Step[] {
  const s = STYLES[nth % STYLES.length];
  const way = ([out, along]: readonly [number, number]) =>
    w.out.clone().multiplyScalar(out).addScaledVector(w.along, along);
  const first = turned(way(s.head), way(s.face));
  const inside = w.at.clone().addScaledVector(w.out, -0.35);
  const about = new THREE.Vector3(...s.about).normalize();
  const middle = (q: THREE.Quaternion) =>
    new THREE.Vector3(0, MIDDLE, 0).applyQuaternion(q);
  return [
    {
      at: 0,
      for: TUMBLES,
      run: (_, t) => {
        const end = there();
        const k = Math.min(1, t / LEAP);
        // What is left of the turning: whole turns, so that it ends as they really are.
        const left = (1 - t / TUMBLES) ** 1.5;
        const spin = new THREE.Quaternion().setFromAxisAngle(
          about,
          -s.turns * 2 * Math.PI * left,
        );
        const q = first.clone().slerp(end.q.clone().multiply(spin), k);
        const p = inside
          .clone()
          .lerp(end.p.clone().add(middle(end.q)), k)
          .addScaledVector(w.clear, s.aside * Math.sin(Math.PI * left))
          .sub(middle(q));
        const { move, mood, speed } = s;
        go({ p, q, move: left < 0.12 ? "fly" : move, mood, speed });
      },
    },
  ];
}
