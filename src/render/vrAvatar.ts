import * as THREE from "three/webgpu";
import type { CrewMember } from "../crew/roster";
import { OtherHead } from "./otherHead";
import { wearer } from "./airlockAlarm";
import { clothMat, CrewModel } from "./crewModel";
import { afloatMaterial } from "./interiors";
import { indoors } from "./sharedLights";
import { VrBody } from "./vrBody";
import type { Trailing } from "./vrTrail";
import type { Curl } from "./handRig";
import type { PackPush } from "./packArms";
import { armsOf, GROWN, reach, record, type Own } from "./limbs";
import type { VrView } from "./vr";

/** The face of somebody else, for whoever looks at it. */
export interface Face {
  /** Which way their head is turned, world; null: not known (they sit at a screen), and it turns to whom they talk to. */
  look: THREE.Quaternion | null;
  /** The eyes that see them, world. */
  eyes: THREE.Matrix4;
  /** How loud their voice is now (root mean square, 0..1). Only asked while their face is looked at. */
  loud: () => number;
}
/** Where the player's own head and hands are, for the body they see when they look down. */
export interface Worn {
  /** Where the player's place is, world: its floor (sitting: the eyes of someone who sits still) the origin, ahead its −Z. */
  place: THREE.Matrix4;
  /** The eyes, in it, and which way the body is turned there, to the left. */
  head: THREE.Vector3;
  yaw: number;
  /** What each hand points along (−Z) and holds, world: left, right. And how its fingers are. */
  hands: (THREE.Matrix4 | null)[];
  curls: (Curl | null)[];
  /** Told each frame where the left forearm (by the wrist) and hand are, with the arms as they are now: a watch is between. */
  strap?: (fore: THREE.Object3D, hand: THREE.Object3D) => void;
  /** How high the eyes are when they stand up straight. */
  tall: number;
  /** In a seat; on their feet; or neither (afloat, on a ladder). */
  how: "sit" | "stand" | "hang";
  /** What lights them: the sky, a cockpit, or a station's lamps, and how bright those are, 0..1. */
  light: "sky" | "cabin" | "room";
  lamp: number;
  /** How fast they walk, m/s. */
  speed: number;
  /** Outside with the jetpack on: what it does. */
  jet?: PackPush | null;
  /** Afloat: the body comes after the head, so. */
  trail?: Trailing;
  /** Sitting: their legs, where there is little room (seatLegs.ts). */
  legs?: readonly [number, number];
  helmet?: boolean;
  /** In a cabin with walls: how many metres a point (world; it is used up) is outside it, for their elbows. */
  room?: (p: THREE.Vector3) => number;
  /** The welding tool is in their right hand. */
  tool?: boolean;
  /** Somebody else's: they have a head, and a face that moves while it is looked at. */
  face?: Face;
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Lower than this, the eyes of someone who stands haven't been measured yet, m. */
const MEASURED = 1.2;
/** Fingers round a grip. */
const ROUND: Curl = { grip: 0.85, point: 0, thumb: 2 };

/** A player's body in VR (one's own, or somebody else's), moved by their head and hands: one for each light it is seen in. */
export class Avatar {
  private readonly bodies = new Map<string, CrewModel>();
  /** Materials made for a body in some light. */
  private readonly own = new Map<CrewModel, THREE.Material[]>();
  private readonly head = new OtherHead();
  private gait = 0;
  /** (one, filled anew each frame) */
  private readonly limits: Own = { chest: new THREE.Matrix4() };
  constructor(private readonly scene: THREE.Object3D) {}

  private bodyOf(who: CrewMember, light: Worn["light"], other: boolean) {
    const key = JSON.stringify([who, other, light]);
    let m = this.bodies.get(key);
    if (!m) {
      // Somebody else's, or their old suit.
      for (const [k, old] of this.bodies) {
        if (k.endsWith(`,"${light}"]`)) {
          this.drop(old);
          this.bodies.delete(k);
        }
      }
      // (their own face is never seen, so it needn't be a fine one)
      m = new CrewModel(who, other && "live");
      m.helmetOn = m.jetOn = false;
      m.packOn = light === "sky";
      m.self = !other;
      m.group.userData.own = !other; // (a hand is never laid on their own: handFit.ts)
      // (both faces now, to be lit alike)
      if (other) for (const fine of [false, true]) m.fine = fine;
      this.light(m, light);
      this.bodies.set(key, m);
      this.scene.add(m.group);
    }
    for (const x of this.bodies.values()) x.group.visible = x === m;
    return m;
  }
  /** What the crew share isn't theirs to be lit by a cabin's lamps, or a room's: materials of its own. */
  private light(m: CrewModel, light: Worn["light"]) {
    const own: THREE.Material[] = [];
    this.own.set(m, own);
    if (light === "sky") return;
    const cloth = clothMat();
    if (light === "room") m.suit.paint(afloatMaterial());
    const made = new Map<THREE.Material, THREE.Material>();
    m.group.traverse((o) => {
      const x = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      if (!x.isMesh || x.material === m.suit.mesh.material) return;
      let mat = made.get(x.material);
      if (!mat) {
        mat =
          light === "room" && x.material === cloth
            ? afloatMaterial()
            : x.material.clone();
        made.set(x.material, mat);
        own.push(mat);
      }
      x.material = mat;
    });
    if (light === "cabin") indoors(m.group);
  }
  private drop(m: CrewModel) {
    m.dispose();
    for (const x of this.own.get(m) ?? []) x.dispose();
    this.own.delete(m);
  }
  hide() {
    for (const m of this.bodies.values()) m.group.visible = false;
  }
  /** Where the beam of the tool in their hand comes out, world (null: they have none). */
  muzzle(): THREE.Vector3 | null {
    for (const m of this.bodies.values())
      if (m.group.visible && m.toolOn) return m.muzzleAt(new THREE.Vector3());
    return null;
  }
  /** Gone for good. */
  dispose() {
    for (const m of this.bodies.values()) this.drop(m);
    this.bodies.clear();
  }

  /** Each frame, once the player has been given their place. */
  wear(dt: number, who: CrewMember, w: Worn) {
    const m = this.bodyOf(who, w.light, !!w.face);
    if (!m.ail()) m.well();
    const b = m.suit;
    const alarm = w.light === "room" ? wearer.alarm : 0;
    if (w.light === "room") {
      m.group.traverse((o) => {
        o.userData.lamp = w.lamp;
        o.userData.alarm = alarm;
      });
    }
    const { SIZE } = VrBody;
    const { group } = m;
    m.helmetOn = !!w.helmet;
    m.jetOn = !!w.jet;
    const grips = !!w.jet && !w.jet.stowed;
    m.controls.update(dt, grips);
    // The jetpack's grips are in their hands, but for one that is about to press something.
    if (grips) w.curls = w.curls.map((c) => (c && c.point < 1 ? ROUND : c));
    m.toolOn = !!w.tool;
    if (w.tool) w.curls = [w.curls[0], w.curls[1] && ROUND];
    if (w.trail) {
      this.trail(group, b, w.trail);
      this.arms(dt, b, w);
      if (w.tool) m.aimTool(w.hands[1]);
      m.controls.follow(w.hands);
      m.fire(dt, w.jet ?? null);
      return b;
    }
    const size =
      w.how === "sit" ? 1 : Math.max(0.75, Math.min(1.5, w.tall / SIZE.eye));
    const turn = new THREE.Quaternion().setFromAxisAngle(
      V(0, 1, 0),
      w.yaw + Math.PI,
    );
    const at = V(0, -SIZE.eye, -SIZE.front)
      .multiplyScalar(size)
      .applyQuaternion(turn)
      .add(w.head);
    this.legs(dt, b, w, at.y / size);
    new THREE.Matrix4()
      .compose(at, turn, V(size, size, size))
      .premultiply(w.place)
      .decompose(group.position, group.quaternion, group.scale);
    this.arms(dt, b, w);
    if (w.tool) m.aimTool(w.hands[1]);
    m.controls.follow(w.hands);
    m.fire(dt, w.jet ?? null);
    if (w.face) this.head.update(dt, m, w.face);
    return b;
  }
  private trail(
    group: THREE.Object3D,
    b: VrBody,
    { ship, at, turn, torso, thigh, shin }: Trailing,
  ) {
    const { bones } = b;
    new THREE.Matrix4()
      .compose(at, turn, V(1, 1, 1))
      .premultiply(ship)
      .decompose(group.position, group.quaternion, group.scale);
    bones.torso.quaternion.copy(torso);
    bones.legs.forEach((l, s) => {
      // Nobody holds both legs alike.
      l.top.quaternion.copy(thigh);
      l.top.rotateZ(s ? -0.05 : 0.05).rotateX(s ? 0.08 : -0.08);
      l.shin.quaternion.copy(shin);
      l.shin.rotateX(s ? 0 : 0.14);
      l.foot.rotation.x = 0.45;
    });
  }
  private arms(dt: number, b: VrBody, w: Worn) {
    const { group, bones } = b;
    group.updateWorldMatrix(true, true);
    const inv = bones.torso.matrixWorld.clone().invert();
    const back = bones.torso
      .getWorldQuaternion(new THREE.Quaternion())
      .invert();
    // Arms as long as theirs: from how tall they are (not yet measured: a grown-up's), on a body of the size it is drawn, and
    // where its shoulders are from its eyes.
    const size = new THREE.Vector3().setFromMatrixScale(
      bones.torso.matrixWorld,
    );
    const eyes = w.head.clone().applyMatrix4(w.place).applyMatrix4(inv);
    const arm = armsOf(
      w.tall > MEASURED ? w.tall : GROWN,
      size.x,
      eyes,
      bones.arms[0].top.position,
    );
    const own = this.limits;
    own.chest = bones.torso.matrixWorld;
    own.seat = w.how === "sit" ? eyes : undefined;
    own.room = w.room;
    for (const s of [0, 1] as const)
      reach(dt, b, s, w.hands[s], w.curls[s], inv, back, arm, own);
    // (the forearm by the wrist, where it has all of its roll, and the hand)
    if (w.hands[0]) w.strap?.(bones.arms[0].roll.at(-1)!, bones.arms[0].hand);
  }
  /** low: how far the soles would be under the floor (below 0), with straight legs. */
  private legs(dt: number, b: VrBody, w: Worn, low: number) {
    const { thigh, shin } = VrBody.SIZE;
    const amp = w.how === "stand" ? Math.min(1, w.speed / 1.4) * 0.5 : 0;
    this.gait += w.speed * dt * 3.4;
    // Lower than they stand: their knees are bent.
    const bent =
      w.how === "stand"
        ? Math.acos(Math.max(0, Math.min(1, 1 + low / (thigh + shin))))
        : 0;
    b.bones.legs.forEach((l, s) => {
      const g = this.gait + s * Math.PI;
      let top = -Math.sin(g) * amp - (bent > 0.2 ? bent : 0);
      let knee =
        Math.max(0, Math.cos(g)) * amp * 1.5 + (bent > 0.2 ? 2 * bent : 0);
      if (w.how === "sit") [top, knee] = w.legs ?? [-1.45, 1.35];
      if (w.how === "hang") [top, knee] = [-0.35, 0.7];
      const k = Math.min(1, dt * 12);
      l.top.rotation.x += (top - l.top.rotation.x) * k;
      l.shin.rotation.x += (knee - l.shin.rotation.x) * k;
      l.foot.rotation.x =
        w.how === "stand" ? -(l.top.rotation.x + l.shin.rotation.x) : 0;
      l.top.rotation.z = (s ? -1 : 1) * (w.how === "sit" ? 0.12 : 0.03);
    });
  }
}

/** The player's own body in VR: whoever sits in the seat, is outside, or (on the pad) will have the first seat. */
export class Wearer {
  private avatar: Avatar | null = null;
  /** Whose body it is, while one is seen. */
  who: string | undefined;
  /** They have the welding tool out. */
  tool = false;
  muzzle() {
    return this.avatar?.muzzle() ?? null;
  }
  constructor(
    private readonly scene: THREE.Scene,
    private readonly vr: () => VrView,
  ) {}
  /** Each frame; who: null or none, nobody's body is seen. */
  wear(
    dt: number,
    who: CrewMember | undefined,
    how: "stand" | "hang",
    speed = 0,
    trail?: Trailing,
    jet: PackPush | null = null,
    /** the last word on it */ also?: (w: Worn) => void,
  ) {
    this.avatar ??= new Avatar(this.scene);
    this.who = who?.id;
    if (!who) return this.avatar.hide();
    const w: Worn = {
      ...this.vr().body(how),
      speed,
      trail,
      jet,
      tool: this.tool,
    };
    also?.(w);
    const b = this.avatar.wear(dt, who, w);
    const v = this.vr();
    const look = new THREE.Quaternion()
      .setFromRotationMatrix(w.place)
      .multiply(v.headAt().look);
    record(who.id, b.bones.torso, w.hands, w.curls, look);
  }
  hide() {
    this.who = undefined;
    this.avatar?.hide();
  }
}
