import * as THREE from "three/webgpu";
import type { Mood, Move } from "../crewModel";
import { openness, poseHatch } from "../hatchSwing";
import type { Pose } from "./sceneCamera";
import type { Step } from "./timeline";
import type { Vec3 } from "../../sim/vec";

/** Somewhere on the way through a hatch: when (s), where their soles are, how they are turned, and what they do. */
interface Key extends Pose {
  at: number;
  move: Move;
  up?: number;
}
/** m from the middle of a hatch down to its sill. */
const SILL = 0.34;
/** Where the simulation has them is out of this hatch, and no further off than this, m. */
const REACH = 4;

/** A hatch, in the ship's axes: its middle, and which way is out of it. No door: an open seat, or a cabin without one that swings. */
export interface Way {
  door?: THREE.Object3D;
  at: THREE.Vector3;
  out: THREE.Vector3;
  /** Along the hull: away from the hinge, and up the door. */
  clear: THREE.Vector3;
  along: THREE.Vector3;
}
export function wayBy(door: THREE.Object3D, ship: THREE.Object3D): Way {
  // (its parent is the frame it swings in, which stands still in the ship)
  const m = new THREE.Matrix4();
  for (let o = door.parent; o && o !== ship; o = o.parent) {
    if (o.matrixAutoUpdate) o.updateMatrix();
    m.premultiply(o.matrix);
  }
  const axis = (x: number, y: number, z: number) =>
    new THREE.Vector3(x, y, z).transformDirection(m);
  return {
    door,
    at: new THREE.Vector3().setFromMatrixPosition(m),
    out: axis(0, 0, 1),
    clear: axis(-1, 0, 0),
    along: axis(0, 1, 0),
  };
}
/** The same where no door swings: from the place they jump from (sim/evaPose.ts exitOf), `base` m up the ship its axes begin. */
export function wayFrom(
  { at, out, along }: { at: Vec3; out: Vec3; along: Vec3 },
  base: number,
): Way {
  const o = new THREE.Vector3(...out);
  const a = new THREE.Vector3(...along);
  return {
    at: new THREE.Vector3(at[0], at[1] - base, at[2]),
    out: o,
    clear: o.clone().cross(a),
    along: a,
  };
}
/** (Close to a hull that leans they stand beside the hatch rather than before it.) Whether somebody standing there has just come out of it, or could be about to go in. */
export function byWay(w: Way, p: THREE.Vector3) {
  const d = p.clone().sub(w.at);
  return d.length() < REACH && d.dot(w.out) > -0.3;
}

/** Head along `up`, facing as near `face` as that allows. */
export function turned(up: THREE.Vector3, face: THREE.Vector3) {
  const y = up.clone().normalize();
  const z = face.clone().addScaledVector(y, -face.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z),
  );
}

/**
 * The way from inside to where they are outside: head first, hands on the frame, and up onto their feet if there is
 * something to stand on. Who ends up facing the ship, on its ladder, comes out on their back.
 */
function wayOutOf(w: Way, end: Pose, move: Move): Key[] {
  const { at, out } = w;
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(end.q);
  const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(end.q);
  const stands = move === "stand";
  const face = up
    .clone()
    .multiplyScalar(!stands && ahead.dot(out) < 0 ? 1 : -1);
  const soles = (along: number, down: number) =>
    at.clone().addScaledVector(out, along).addScaledVector(up, -down);
  const lying = (rise: number) =>
    turned(out.clone().addScaledVector(up, rise), face);
  const keys: Key[] = [
    { at: 0, p: soles(-1.5, 0.12), q: lying(0.1), move: "crawl", up: 0 },
    { at: 0.4, p: soles(-1.3, 0.14), q: lying(0.12), move: "crawl", up: 0 },
    { at: 1.1, p: soles(-0.7, 0.2), q: lying(0.3), move: "crawl", up: 1 },
  ];
  if (!stands) return [...keys, { at: 1.8, ...end, move }];
  const low = end.p.clone().sub(at).dot(up);
  // A step down, or a jump from the sill.
  const jump = low < -SILL - 0.4;
  keys.push({
    at: 1.7,
    p: soles(0.2, jump ? SILL : -low),
    q: turned(up.clone().addScaledVector(out, 0.25), out),
    move: "rise",
    up: 0.75,
  });
  if (jump)
    keys.push({
      at: 1.95,
      p: soles(0.45, SILL - 0.1),
      q: turned(up, out),
      move: "air",
    });
  keys.push({ at: jump ? 2.4 : 2.2, ...end, move });
  return keys;
}

/** Puts a body where the keys have it at t: soles and turn in the ship's axes. `live`: the last key, as it is by now. */
function between(keys: readonly Key[], t: number) {
  const n = Math.max(
    1,
    keys.findIndex((k) => k.at >= t),
  );
  const b = t >= keys.at(-1)!.at ? keys.at(-1)! : keys[n];
  const a = keys[keys.indexOf(b) - 1];
  const k = Math.min(1, Math.max(0, (t - a.at) / (b.at - a.at)));
  return {
    p: a.p.clone().lerp(b.p, k),
    q: a.q.clone().slerp(b.q, k),
    move: k > 0.5 ? b.move : a.move,
    up:
      a.up === undefined || b.up === undefined
        ? (b.up ?? a.up)
        : a.up + (b.up - a.up) * k,
  };
}

/** Somebody on their way through: where they are now, in the ship's axes. */
export interface Walker extends Pose {
  move: Move;
  up?: number;
  /** m/s of their legs, and how they look (as a rule still, and happy). */
  speed?: number;
  mood?: Mood;
}
/**
 * Through a hatch, out or in (the same way back: feet first, then the door shuts).
 * end: where the simulation has them outside, asked each frame.
 */
export function through(
  w: Way,
  inward: boolean,
  end: () => Pose,
  move: Move,
  go: (at: Walker) => void,
): Step[] {
  const door = (at: number, to: number, long: number): Step => {
    let from: number | null = null;
    return {
      at,
      for: long,
      run: (k) => {
        from ??= w.door ? openness(w.door) : 1;
        hold(w, from + (to - from) * k);
      },
    };
  };
  const long = wayOutOf(w, end(), move).at(-1)!.at;
  const start = inward ? 0.2 : 0.5;
  // (till the door is open they wait where they begin)
  const walk: Step = {
    at: 0,
    for: start + long,
    run: (_, t) => {
      const gone = Math.max(0, t - start);
      go(between(wayOutOf(w, end(), move), inward ? long - gone : gone));
    },
  };
  return inward
    ? [door(0, 1, 0.4), walk, door(start + long, 0, 0.5)]
    : [door(0, 1, 0.6), walk];
}
/** s the roof over a seat takes to be out of the way (hatchSwing.ts opens it for whoever is by it), and all of a climb. */
const ROOF = 0.8;
const CLIMB = 1.7;
/** m from that edge down to the soles' line of whoever sits there. */
const SITS = 0.74;
/** Out from under the roof of a cockpit and down beside it, or in: up onto their feet, over the side, a jump. w: from the middle of the edge the roof lies on. */
export function overSide(
  w: Way,
  inward: boolean,
  end: () => Pose,
  move: Move,
  go: (at: Walker) => void,
): Step[] {
  const keys = (): Key[] => {
    const to = end();
    const sit: Key = {
      at: 0,
      p: w.at
        .clone()
        .addScaledVector(w.out, -SITS)
        .addScaledVector(w.along, -0.15),
      q: turned(w.out, w.along),
      move: "sit",
    };
    if (move !== "stand") return [sit, { at: CLIMB, ...to, move }];
    const side = to.p.clone().sub(w.at).projectOnPlane(w.out);
    side.addScaledVector(w.along, -side.dot(w.along)).normalize();
    const q = turned(w.out, side.lengthSq() ? side : w.along);
    const on = (over: number, up: number) =>
      w.at.clone().addScaledVector(side, over).addScaledVector(w.out, up);
    return [
      sit,
      { at: 0.5, p: on(0, -0.55), q, move: "stand" },
      { at: 0.95, p: on(0.45, 0.05), q, move: "air" },
      { at: 1.25, p: on(0.85, 0.1), q, move: "air" },
      { at: CLIMB, ...to, move },
    ];
  };
  return [
    {
      at: 0,
      for: ROOF + CLIMB,
      run: (_, t) => {
        const gone = Math.max(0, t - ROOF);
        go(between(keys(), inward ? CLIMB - gone : gone));
      },
    },
  ];
}
/** That door is so far open, as if by a hand: else it goes by who is near. */
export function hold(w: Way, open: number) {
  if (!w.door) return;
  poseHatch(w.door, open);
  w.door.userData.hand = open;
  w.door.userData.minded = performance.now();
}
/** Nobody works that door any more: it goes by who is near again. */
export const letGo = (w: Way) => void delete w.door?.userData.hand;

/** Up from an open seat or down into it: from one place to the other, there is no door. */
export function step(
  from: Walker,
  to: () => Walker | null,
  go: (at: Walker) => void,
): Step[] {
  return [
    {
      at: 0,
      for: 0.8,
      run: (k) => {
        const b = to();
        if (!b) return;
        const p = from.p.clone().lerp(b.p, k);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(b.q);
        p.addScaledVector(up, 0.25 * Math.sin(k * Math.PI));
        go({
          p,
          q: from.q.clone().slerp(b.q, k),
          move: k < 0.35 ? from.move : k < 0.75 ? "air" : b.move,
        });
      },
    },
  ];
}
