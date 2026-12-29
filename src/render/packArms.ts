import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { packFlames } from "../vessel/ownFlames";
import { Flames } from "./flames";
import { RcsFx } from "./rcsFx";

/**
 * The jetpack's hand controllers: folded against the back while it is off, swung out round both sides to the waist once
 * it is on, where their wearer sees them on looking down. In a headset the grips come into the hands and stay there, on arms
 * with an elbow (follow). In a torso's axes: front +Z, up +Y, from the middle of the back.
 */
const OUT = 1.45; // rad about the pivot: from behind to beside
const IN = 0.2; // rad, once out: the grips come in under the eyes
const SPEED = 3; // of the whole swing, a second

const METAL = new THREE.MeshStandardMaterial({
  color: 0xc4c9d1,
  roughness: 0.55,
  metalness: 0.4,
});
const GLOW = new THREE.MeshBasicMaterial({ color: 0x6dff9a });

/** Each half of an arm that follows a hand, m; farther than both reach, they stretch. */
const HALF_ARM = 0.42;
/** The middle of the palm in a hand's own axes (vrHold.ts), and from there down to where the arm meets the grip. */
const PALM = new THREE.Vector3(0, 0, 0.045);
const FOOT = new THREE.Vector3(0, -0.07, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);

/** One arm with its grip in a hand. */
class Follower {
  readonly group = new THREE.Group();
  private readonly halves = [0.045, 0.036].map(
    (thick) =>
      new THREE.Mesh(
        new THREE.BoxGeometry(thick * 0.8, thick, 1).translate(0, 0, 0.5),
        METAL,
      ),
  );
  private readonly grip = new THREE.Group();
  constructor() {
    const post = new THREE.Mesh(
      mergeGeometries([
        new THREE.BoxGeometry(0.065, 0.03, 0.08).translate(0, FOOT.y, 0),
        new THREE.BoxGeometry(0.024, 0.13, 0.024),
      ]),
      METAL,
    );
    const light = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.008, 0.018).translate(0, 0.069, 0),
      GLOW,
    );
    this.grip.add(post, light);
    this.group.add(...this.halves, this.grip);
  }
  /** from: its hinge, folded: where the grip is while it is off, hand: in the pack's axes; s: -1 or 1, its side; e: how far it is out, 0..1. */
  put(
    from: THREE.Vector3,
    folded: THREE.Vector3,
    hand: THREE.Matrix4,
    s: number,
    e: number,
  ) {
    const { grip, halves } = this;
    const at = PALM.clone().applyMatrix4(hand);
    grip.position.lerpVectors(folded, at, e);
    const turn = new THREE.Quaternion();
    hand.decompose(new THREE.Vector3(), turn, new THREE.Vector3());
    grip.quaternion.identity().slerp(turn, e);
    const to = FOOT.clone().applyQuaternion(grip.quaternion);
    to.add(grip.position).sub(from);
    // The elbow is out to the side and a little down, clear of the body.
    const far = Math.max(1e-3, to.length());
    const half = Math.max(HALF_ARM * (0.35 + 0.65 * e), far / 1.99);
    const out = new THREE.Vector3(s, -0.35, -0.15);
    out.addScaledVector(to, -out.dot(to) / (far * far)).normalize();
    const elbow = to
      .clone()
      .multiplyScalar(0.5)
      .addScaledVector(out, Math.sqrt(half * half - (far * far) / 4));
    const spans = [elbow, to.clone().sub(elbow)];
    halves.forEach((m, i) => {
      m.position.copy(from);
      if (i) m.position.add(elbow);
      m.scale.z = half;
      m.quaternion.setFromUnitVectors(AHEAD, spans[i].clone().normalize());
    });
  }
}

export class PackArms {
  readonly group = new THREE.Group();
  private readonly sides: THREE.Group[] = [];
  private readonly followers: Follower[] = [];
  private k = 0;

  /** wide: from the middle to where they are hinged. */
  constructor(wide: number) {
    for (const s of [-1, 1]) {
      const side = new THREE.Group();
      side.position.set(s * wide, 0, 0);
      const x = s * 0.035;
      // The arm, hanging from the hinge; a grip and its green light at the far end.
      const metal = new THREE.Mesh(
        mergeGeometries([
          new THREE.BoxGeometry(0.035, 0.045, 0.5).translate(x, 0, 0.25),
          new THREE.BoxGeometry(0.065, 0.05, 0.09).translate(x, 0.01, 0.52),
          new THREE.BoxGeometry(0.022, 0.07, 0.022).translate(x, 0.065, 0.52),
        ]),
        METAL,
      );
      const light = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, 0.008, 0.018).translate(x, 0.104, 0.52),
        GLOW,
      );
      side.add(metal, light);
      this.sides.push(side);
      this.group.add(side);
    }
    this.pose(0);
  }
  update(dt: number, on: boolean) {
    const k = Math.max(0, Math.min(1, this.k + (on ? dt : -dt) * SPEED));
    if (k !== this.k) this.pose((this.k = k));
  }
  /** After update(), for whoever wears the headset: each grip goes where that hand is (world; null: not known, and it stays at the waist). hands: left, right. */
  follow(hands: readonly (THREE.Matrix4 | null)[]) {
    if (!this.k) return;
    const e = this.k * this.k * (3 - 2 * this.k);
    this.group.updateWorldMatrix(true, false);
    const inv = this.group.matrixWorld.clone().invert();
    this.sides.forEach((side, i) => {
      const hand = hands[1 - i]; // (their left is +X)
      side.visible = !hand;
      let f = this.followers[i];
      if (f) f.group.visible = !!hand;
      if (!hand) return;
      if (!f) this.group.add((f = this.followers[i] = new Follower()).group);
      const s = i ? 1 : -1;
      const folded = new THREE.Vector3(0, 0, 0.52 * 0.35)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), -s * OUT)
        .add(side.position);
      f.put(side.position, folded, inv.clone().multiply(hand), s, e);
    });
  }
  private pose(k: number) {
    this.group.visible = k > 0;
    const e = k * k * (3 - 2 * k);
    this.sides.forEach((side, i) => {
      side.rotation.y = (i ? -1 : 1) * (OUT * (1 - e) - IN * e);
      side.scale.z = 0.35 + 0.65 * e;
    });
  }
}

/** What a jetpack is doing, in world axes. */
export interface PackPush {
  /** Which way it pushes, 0..1. */ push: THREE.Vector3;
  /** How much faster its wearer turns than a moment ago, rad/s. */ kick: THREE.Vector3;
  /** The air's pressure: 1 at home. */ air: number;
  /** Switched off, so this is a jump's one push: the hand controls stay stowed. */ stowed?: boolean;
}
/** A corner of the pack is this far from the middle between them all, and that is here in the pack's own axes. */
const CORNER = [0.135, 0.115];
const MIDDLE = [0, 0.16, -0.175] as const;
/** Four nozzles a corner: up or down, out to the side, ahead and behind. */
const NOZZLES = [-1, 1].flatMap((sx) =>
  [-1, 1].flatMap((sy) =>
    [
      [0, sy, 0],
      [sx, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
    ].map(([x, y, z]) => {
      const out = new THREE.Vector3(x, y, z);
      const at = new THREE.Vector3(sx * CORNER[0], sy * CORNER[1], MIDDLE[2]);
      return { at: at.addScaledVector(out, 0.034), out };
    }),
  ),
);
const NOZZLE = new THREE.MeshStandardMaterial({
  color: 0x3a3d42,
  roughness: 0.5,
  metalness: 0.5,
  side: THREE.DoubleSide,
});
const bells = () =>
  mergeGeometries(
    NOZZLES.map(({ at, out }) =>
      new THREE.CylinderGeometry(0.006, 0.013, 0.02, 8, 1, true)
        .translate(0, 0.01, 0)
        .applyQuaternion(
          new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, -1, 0),
            out,
          ),
        )
        .translate(at.x, at.y, at.z),
    ),
  );
/** s from one puff to the next while they push, and how much of a turn's start or stop makes them fire, rad/s. */
const PUFF = 0.13;
const FELT = 0.25;

/**
 * The jetpack's jets, the ship's thrusters made small (rcsFx.ts): those fire that push or turn its wearer the way they go.
 * In the pack's own axes: front +Z, up +Y.
 */
export class PackJets {
  readonly group = new THREE.Group();
  private readonly fx = new RcsFx();
  private readonly flames = new Flames();
  private readonly kick = new THREE.Vector3();
  private t = 0;
  constructor() {
    this.group.position.set(0, MIDDLE[1], 0);
    this.group.add(new THREE.Mesh(bells(), NOZZLE));
    const looks = packFlames();
    for (const { at, out } of NOZZLES)
      this.fx.addNozzle(at, out, this.flames, looks);
    this.flames.hang(this.group);
  }
  /** Those firing now, in its group's axes. */
  get firing() {
    return this.fx.firing;
  }
  /** Each frame. null: it is off. */
  update(dt: number, does: PackPush | null) {
    if (does) this.kick.add(does.kick);
    else this.kick.set(0, 0, 0);
    const turns = this.kick.length() > FELT;
    const idle = !turns && !(does && does.push.length() > 0.05);
    if (idle) this.fx.update(null);
    else {
      const back = this.group
        .getWorldQuaternion(new THREE.Quaternion())
        .invert();
      this.t += dt;
      const p = does!.push
        .clone()
        .applyQuaternion(back)
        .multiplyScalar(1 - 0.6 * ((this.t / PUFF) % 1));
      const k = this.kick
        .clone()
        .applyQuaternion(back)
        .setLength(turns ? 1 : 0);
      this.fx.update([k.x, k.y, k.z, p.x, p.y, p.z]);
    }
    this.kick.multiplyScalar(Math.exp(-dt * 9));
    this.flames.update(does?.air ?? 0);
  }
  dispose() {
    this.flames.dispose();
  }
}
