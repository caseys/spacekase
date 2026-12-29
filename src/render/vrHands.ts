import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import type { Curl } from "./handRig";
import { VrBody } from "./vrBody";
import type { MenuHost, MenuLine } from "./vrMenu";
import type { Aim } from "./vrPanel";

/**
 * Hands without controllers, and look-and-pinch. A tracked hand is made to look like a controller to the rest: its ray's
 * place becomes the hand's own, taken from the joints, a pinch is the trigger, a fist the grip, and the fingertip is what
 * touches. It points along the headset's own ray for it. Where the player looks and pinches (transient-pointer), that
 * ray presses.
 */
/** How far apart thumb and first finger tips are as a pinch begins and ends, m. */
const [PINCH, APART] = [0.02, 0.035];
/** How closed a hand is as it takes hold and lets go, 0..1: what vr.ts asks of a grip. */
const [SHUT, OPEN] = [0.6, 0.35];
/** How near a fingertip is to a thing as it touches it and leaves it, m. */
const [TOUCH, LEAVE] = [0.02, 0.05];
/** A pinch at nothing, pointed this far down at least, is for the floor. */
const DOWN = -0.35;
/** ms a hand that holds is waited for, out of sight, before it counts as open. */
const GRACE = 200;
const FINGERS = ["index", "middle", "ring", "pinky"] as const;

interface Hand {
  ray: THREE.XRTargetRaySpace;
  from: XRInputSource | null;
  beam: THREE.Mesh;
  dot: THREE.Mesh;
  held: Aim | null;
  hold: unknown;
  poked: boolean;
  curl: Curl;
}
interface Button {
  pressed: boolean;
  touched: boolean;
  value: number;
}
interface State {
  on: boolean;
  pinch: boolean;
  /** How closed it is, and whether that counts as a fist. */
  fist: number;
  shut: boolean;
  /** The pinch began at the floor. */
  floor: boolean;
  pinched: boolean;
  /** The fingertip is what aims, not the ray. */
  near: boolean;
  curl: Curl;
  pointer: THREE.Matrix4;
  buttons: Button[];
  pad: Gamepad;
  /** When the joints were last known, and whether its source has gone meanwhile. */
  seen: number;
  gone: boolean;
}
interface Look {
  source: XRInputSource;
  /** In the headset's space. */
  at: THREE.Matrix4;
  begun: boolean;
  ended: boolean;
  held: Aim | null;
}

const press = (b: Button, on: boolean, value = +on) => {
  b.pressed = on;
  b.value = value;
};
const along = (ray: THREE.Raycaster, m: THREE.Matrix4, behind: number) => {
  ray.ray.origin.setFromMatrixPosition(m);
  ray.ray.direction.set(0, 0, -1).transformDirection(m);
  ray.ray.origin.addScaledVector(ray.ray.direction, -behind);
};
const pushed = (ray: THREE.Raycaster, aim: Aim) =>
  audio.from(ray.ray.at(aim.far, new THREE.Vector3()), () => aim.press());

export class VrHands {
  private readonly joints: THREE.XRHandSpace[];
  private readonly state = new Map<Hand, State>();
  private readonly looks: Look[] = [];
  /** This session has looked and pinched: the hands then leave the far presses to that. */
  private looked = false;
  private readonly at3 = new THREE.Matrix4();

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly rig: THREE.Object3D,
    private readonly hands: readonly Hand[],
  ) {
    this.joints = [0, 1].map((i) => renderer.xr.getHand(i));
  }

  /** Hands or eyes are in use: there are no buttons for some things then. */
  get any() {
    return this.looked || this.hands.some((h) => !!h.from?.hand);
  }

  start(session: XRSession) {
    this.looked = false;
    this.looks.length = 0;
    session.addEventListener("selectstart", (e) => {
      const source = e.inputSource;
      if (source.targetRayMode !== "transient-pointer") return;
      this.looked = true;
      const look: Look = {
        source,
        at: new THREE.Matrix4(),
        begun: false,
        ended: false,
        held: null,
      };
      this.place(look, e.frame);
      this.looks.push(look);
    });
    session.addEventListener("selectend", (e) => {
      for (const l of this.looks)
        if (l.source === e.inputSource) l.ended = true;
    });
  }
  private place(look: Look, frame: XRFrame) {
    const space = this.renderer.xr.getReferenceSpace();
    const pose = space && frame.getPose(look.source.targetRaySpace, space);
    if (pose) look.at.fromArray(pose.transform.matrix);
  }

  private of(h: Hand): State {
    let s = this.state.get(h);
    if (!s) {
      const buttons = Array.from({ length: 6 }, () => ({
        pressed: false,
        touched: false,
        value: 0,
      }));
      s = {
        on: false,
        pinch: false,
        fist: 0,
        shut: false,
        floor: false,
        pinched: false,
        near: false,
        curl: { grip: 0.2, point: 0, thumb: 0.5 },
        pointer: new THREE.Matrix4(),
        buttons,
        pad: { buttons, axes: [] } as unknown as Gamepad,
        seen: 0,
        gone: false,
      };
      this.state.set(h, s);
    }
    return s;
  }

  /** Each frame, before the rig's matrices are used: tracked hands are put where their joints are. */
  pose() {
    this.hands.forEach((h, i) => {
      const s = this.of(h);
      // (no source of its own here: nothing to show, and a look's is one of those)
      if (!h.from) h.ray.visible = false;
      s.on = !!h.from?.hand;
      if (!s.on) return;
      const seen = !s.gone && this.read(h, s, this.joints[i].joints);
      const now = performance.now();
      if (seen) s.seen = now;
      // A hand that holds goes on holding, where it was, through a moment out of sight.
      const kept = !seen && !!h.hold && now - s.seen < GRACE;
      h.ray.visible = seen || kept;
      if (seen || kept) return;
      s.pinch = s.shut = s.floor = false;
      s.fist = 0;
      if (s.gone) {
        s.gone = s.on = false;
        h.from = null;
      }
    });
  }
  /** Its source has gone. True: a tracked hand that holds, which is waited for. */
  lost(h: Hand) {
    const s = this.of(h);
    return (s.gone = !!h.hold && !!h.from?.hand);
  }
  /** And it, or another, is there. */
  found(h: Hand) {
    this.of(h).gone = false;
  }
  /** False: the joints aren't known just now. */
  private read(h: Hand, s: State, joints: THREE.XRHandSpace["joints"]) {
    const j = joints as Partial<Record<string, THREE.XRJointSpace>>;
    const p = (name: string) => (j[name]?.visible ? j[name].position : null);
    const wrist = p("wrist");
    const middle = p("middle-finger-phalanx-proximal");
    const index = p("index-finger-phalanx-proximal");
    const pinky = p("pinky-finger-phalanx-proximal");
    const tip = p("index-finger-tip");
    const thumb = p("thumb-tip");
    if (!wrist || !middle || !index || !pinky || !tip || !thumb) return false;
    // As a controller is held: the fingers along −Z, the thumb's side +Y.
    const z = wrist.clone().sub(middle).normalize();
    const y = index.clone().sub(pinky);
    y.addScaledVector(z, -y.dot(z)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    h.ray.matrix
      .makeBasis(x, y, z)
      .setPosition(
        wrist.clone().addScaledVector(z, -(0.045 + VrBody.SIZE.palm)),
      );
    h.ray.matrix.decompose(h.ray.position, h.ray.quaternion, h.ray.scale);
    h.ray.matrixWorldNeedsUpdate = true;
    // A finger's curl: how near its tip has come to the wrist, for its length.
    const curls = FINGERS.map((f) => {
      const chain = [
        "phalanx-proximal",
        "phalanx-intermediate",
        "phalanx-distal",
        "tip",
      ].map((k) => p(`${f}-finger-${k}`));
      let last = wrist;
      let long = 0;
      for (const c of chain) {
        if (!c) return 0;
        long += c.distanceTo(last);
        last = c;
      }
      const reach = last.distanceTo(wrist) / Math.max(0.01, long);
      return THREE.MathUtils.clamp((0.95 - reach) / 0.45, 0, 1);
    });
    const rest = (curls[1] + curls[2] + curls[3]) / 3;
    s.fist = Math.min(curls[0], rest);
    s.shut = s.fist > (s.shut ? OPEN : SHUT);
    const apart = tip.distanceTo(thumb);
    s.pinch = apart < (s.pinch ? APART : PINCH) && (s.pinch || !s.shut);
    const c = s.curl;
    c.grip = rest;
    if (curls[0] < 0.3 && rest > SHUT) c.point = 1;
    else c.point = -THREE.MathUtils.clamp((0.06 - apart) / 0.04, 0, 1);
    c.thumb = rest;
    return true;
  }

  /**
   * What a hand aims at; `ray` comes as the hand's own and leaves as what found it. A tracked hand's fingertip goes
   * first, then the headset's ray.
   */
  aim(
    h: Hand,
    ray: THREE.Raycaster,
    behind: number,
    find: (ray: THREE.Raycaster) => Aim | null,
    ring: boolean,
  ): Aim | null {
    const s = this.of(h);
    if (!s.on) return find(ray);
    const space = this.renderer.xr.getReferenceSpace();
    const pose =
      space &&
      !s.gone &&
      this.renderer.xr.getFrame()?.getPose(h.from!.targetRaySpace, space)
        ?.transform;
    if (pose)
      s.pointer.fromArray(pose.matrix).premultiply(this.rig.matrixWorld);
    // (a drag goes on as it began)
    let aim: Aim | null = null;
    if (!h.held || s.near) {
      this.fingertip(h, ray, behind);
      aim = find(ray);
      s.near =
        !!aim && (!!h.held || aim.far - behind < (h.poked ? LEAVE : TOUCH));
    }
    if (!s.near) {
      along(ray, s.pointer, behind);
      aim = find(ray);
    }
    if (s.pinch && !s.pinched)
      s.floor =
        ring &&
        !aim &&
        !h.hold &&
        new THREE.Vector3(0, 0, -1).transformDirection(s.pointer).y < DOWN;
    s.pinched = s.pinch;
    s.floor &&= s.pinch;
    this.buttons(s);
    return aim;
  }
  private fingertip(h: Hand, ray: THREE.Raycaster, behind: number) {
    const j = this.joints[this.hands.indexOf(h)].joints as Partial<
      Record<string, THREE.XRJointSpace>
    >;
    const tip = j["index-finger-tip"]?.position;
    const root = j["index-finger-phalanx-proximal"]?.position;
    if (!tip || !root) return;
    const to = this.rig.matrixWorld;
    ray.ray.direction.copy(tip).sub(root).transformDirection(to);
    ray.ray.origin.copy(tip).applyMatrix4(to);
    ray.ray.origin.addScaledVector(ray.ray.direction, -behind);
  }
  /** As a controller's: the trigger, the grip, and (at the floor) the right one's B. */
  private buttons(s: State) {
    press(s.buttons[0], s.pinch && !s.floor && !this.looked);
    press(s.buttons[1], s.shut, s.fist);
    press(s.buttons[5], s.floor);
  }

  /** A hand's buttons: a controller's own, or what a tracked hand does. */
  pad(h: Hand): Gamepad | undefined {
    const s = this.of(h);
    return s.on ? s.pad : h.from?.gamepad;
  }
  /** Where a hand is and points, world: at the floor, a tracked one's ray. */
  at(h: Hand) {
    const s = this.of(h);
    return s.on && s.floor ? this.at3.copy(s.pointer) : h.ray.matrixWorld;
  }
  /** The beam and its dot, along the headset's ray for a tracked hand. far: m. */
  show(h: Hand, far: number) {
    const s = this.of(h);
    const rel = new THREE.Matrix4();
    if (s.on) rel.copy(h.ray.matrixWorld).invert().multiply(s.pointer);
    rel.decompose(h.beam.position, h.beam.quaternion, new THREE.Vector3());
    h.dot.position.set(0, 0, -far).applyMatrix4(rel);
    if (s.on && this.looked) h.beam.visible = h.dot.visible = false;
  }
  /** The fingers that are drawn: as theirs are, or round what they hold. */
  curl(h: Hand) {
    const s = this.of(h);
    if (!s.on) return;
    if (h.hold) Object.assign(h.curl, { grip: 0.85, point: 0, thumb: 2 });
    else Object.assign(h.curl, s.curl);
  }

  /** Each frame: where one looks and pinches is pressed, as with a trigger. busy: a hand is at something itself. */
  look(
    ray: THREE.Raycaster,
    behind: number,
    find: (ray: THREE.Raycaster) => Aim | null,
    busy: boolean,
  ) {
    for (const l of [...this.looks]) {
      const frame = this.renderer.xr.getFrame();
      if (!l.ended && frame) this.place(l, frame);
      along(ray, this.at3.multiplyMatrices(this.rig.matrixWorld, l.at), behind);
      if (!l.begun && !busy) {
        l.held = find(ray);
        if (l.held) pushed(ray, l.held);
      } else l.held?.drag?.(ray);
      l.begun = true;
      if (!l.ended) continue;
      l.held?.drop?.();
      this.looks.splice(this.looks.indexOf(l), 1);
    }
  }

  /** The menu, with what only buttons did while there are none. */
  menu(
    host: MenuHost,
    game: { building(): unknown; inOut(): void },
    recenter: () => void,
  ): MenuHost {
    const then = (label: string, go: () => void): MenuLine => ({
      label,
      go: () => {
        host.toggle(false);
        go();
      },
    });
    const lines = () => {
      const [first, ...rest] = host.lines();
      if (!this.any) return [first, ...rest];
      const own = [then("Recenter", recenter)];
      if (!game.building())
        own.unshift(then("Cockpit in/out", () => game.inOut()));
      return [first, ...own, ...rest];
    };
    return Object.create(host, { lines: { value: lines } }) as MenuHost;
  }
}
