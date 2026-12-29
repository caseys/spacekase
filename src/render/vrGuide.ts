import * as THREE from "three/webgpu";
import {
  act,
  doesNow,
  drawHand,
  HAND,
  isWay,
  NONE,
  pressedOn,
  pullsCord,
  VR_ACTS,
  way,
  type Side,
  type VrInput,
} from "./vrButtons";
import { Board } from "./vrPanel";

/**
 * Asked for by the key on the left wrist (vrGadget.ts), and never by itself: over each hand comes a picture of its
 * controller, with what everything on it does where you are now. What is pressed lights up on it. It goes when you look away.
 */
/** Where they are: at the controls of a ship or a plane, or moving it with its RCS, on foot, or outside (adrift, with the jetpack on, at a ladder or a hull). */
export type Where =
  | "fly"
  | "plane"
  | "shift"
  | "foot"
  | "ground"
  | "free"
  | "pack"
  | "ladder"
  | "hull";

/** How far off the middle of their sight a hand they look at may be, rad. */
const KEEPS = 0.85;
/** They looked away for this long, ms, or carried the hand this far, m. */
const AWAY = 400;
const FAR = 0.3;
/** m. */
const WIDE = 0.25;
const OVER = 0.15;
/** Both stand this much nearer to each other than the hands, if those are far enough apart. */
const INWARD = 0.05;

const STICKS: Partial<
  Record<Where, Record<"throttle" | "yaw" | "pitch" | "roll", string>>
> = {
  shift: {
    throttle: "Ahead, back",
    yaw: "Sideways",
    pitch: "Up, down",
    roll: "Roll",
  },
  foot: { throttle: "Walk", yaw: "Sidestep", pitch: NONE, roll: "Turn" },
  ground: { throttle: "Walk", yaw: "Sidestep", pitch: NONE, roll: "Turn" },
  hull: { throttle: "Walk", yaw: "Sidestep", pitch: NONE, roll: "Turn" },
  free: { throttle: NONE, yaw: NONE, pitch: NONE, roll: "Turn" },
  ladder: { throttle: NONE, yaw: NONE, pitch: "Climb", roll: "Turn" },
  pack: {
    throttle: "Ahead, back",
    yaw: "Sideways",
    pitch: "Nose up, down",
    roll: "Turn",
  },
};
/** At the controls of a ship or a plane. */
export const inShip = (where: Where | null) =>
  where === "fly" || where === "plane" || where === "shift";
/** What it does there, in a word or two. */
export function saysAt(
  where: Where,
  side: Side,
  id: VrInput | "trigger" | "grip",
  boards = false,
): string {
  const ship = inShip(where);
  if (id === "grip") return "Take hold";
  if (id === "trigger")
    return where === "pack"
      ? side === "right"
        ? "Fly up"
        : "Fly down"
      : where === "ground" || where === "hull" || where === "foot"
        ? "Press · both: jump"
        : "Point · press";
  if (isWay(id)) {
    const { does } = way(id);
    const said = STICKS[where]?.[does];
    if (said) return said;
    return where === "plane" && does === "throttle"
      ? "Throttle · brake"
      : doesNow(id);
  }
  const outside = !ship && where !== "foot";
  const stands = where === "ground" || where === "hull" || where === "foot";
  switch (act(id)) {
    case "menu":
      if (ship && pullsCord(id)) return VR_ACTS.sas;
      if (!outside || !pullsCord(id)) return VR_ACTS.menu;
      return where === "ground" || where === "hull"
        ? "Repack own parachute"
        : "Parachute";
    case "recenter":
      return doesNow(id);
    case "inOut":
      return ship ? doesNow(id) : boards ? "Climb in" : NONE;
    case "action":
      return stands || where === "free" || where === "pack" ? "Jump" : NONE;
    case "shift":
      return ship ? doesNow(id) : outside ? "Jetpack" : NONE;
    case "run":
      return where === "foot" || where === "ground" ? "Run" : NONE;
    case "lights":
      return where === "foot" ? NONE : doesNow(id);
    case "none":
      return NONE;
    default:
      return ship ? doesNow(id) : NONE;
  }
}

/**
 * Put a board by a hand, upright to the eyes whichever way the hand is turned, so that no arm is ever before it. at: the
 * hand, up: how far over it as they see it, side: to their right, m; k: how much of the way it goes
 * this frame.
 * All in the rig's axes, as head is.
 */
function faceEyes(
  mesh: THREE.Object3D,
  at: THREE.Vector3,
  head: THREE.Camera,
  up: number,
  side: number,
  k: number,
) {
  const z = head.position.clone().sub(at).normalize();
  const top = new THREE.Vector3(0, 1, 0).applyQuaternion(head.quaternion);
  const x = top.cross(z).normalize();
  const y = z.clone().cross(x);
  const to = at.clone().addScaledVector(y, up).addScaledVector(x, side);
  const turn = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(x, y, z),
  );
  mesh.position.lerp(to, k);
  mesh.quaternion.slerp(turn, k);
}
/** How far off the middle of what they see a place is, radians. */
const offSight = (head: THREE.Camera, at: THREE.Vector3) =>
  new THREE.Vector3(0, 0, -1)
    .applyQuaternion(head.quaternion)
    .angleTo(at.clone().sub(head.position));

export interface Held {
  side: Side;
  /** In the rig's axes, what it points along −Z. */
  ray: THREE.Object3D;
  pad: Gamepad | undefined;
  /** It has hold of something, or something else is over it. */
  busy: boolean;
}
interface State {
  board: Board | null;
  /** Where the hand was as it came. */
  at: THREE.Vector3;
  on: boolean;
  /** Last looked at. */
  seen: number;
}

export class VrGuide {
  private readonly state: Record<Side, State> = {
    left: fresh(),
    right: fresh(),
  };
  /** That hand's picture is there. */
  shows(side: Side) {
    return this.state[side].on;
  }
  /** Both hands, for as long as they are looked at. */
  open() {
    for (const s of Object.values(this.state)) {
      s.on = true;
      s.at.set(NaN, 0, 0);
      s.seen = performance.now() + 1_500; // (time to look from the key to the hands)
    }
  }
  /** Each frame. head: in the rig's axes. where: null: nothing to tell here. */
  update(
    hands: readonly Held[],
    head: THREE.Camera,
    where: Where | null,
    rig: THREE.Object3D,
    boards: boolean,
  ) {
    const now = performance.now();
    const [a, b] = hands;
    const apart = b ? a.ray.position.distanceTo(b.ray.position) : 1;
    const wide = THREE.MathUtils.clamp((apart - 0.16) / 0.12, 0, 1);
    for (const side of ["left", "right"] as const) {
      const s = this.state[side];
      const h = where && hands.find((x) => x.side === side);
      if (!h || h.busy) {
        this.shut(s);
        continue;
      }
      if (!s.on) continue;
      const at = new THREE.Vector3(0, 0, 0.045).applyMatrix4(h.ray.matrix);
      if (Number.isNaN(s.at.x)) s.at.copy(at);
      if (offSight(head, at) < KEEPS) s.seen = Math.max(s.seen, now);
      if (now - s.seen > AWAY || at.distanceTo(s.at) > FAR) this.shut(s);
      else
        this.draw(s, h, at, head, where, pressedOn(h.pad), rig, wide, boards);
    }
  }
  private shut(s: State) {
    s.on = false;
    s.board?.mesh.removeFromParent();
  }
  private draw(
    s: State,
    { side }: Held,
    at: THREE.Vector3,
    head: THREE.Camera,
    where: Where,
    pressed: ReturnType<typeof pressedOn>,
    rig: THREE.Object3D,
    wide: number,
    boards: boolean,
  ) {
    const tall = (WIDE * HAND.h) / HAND.w;
    const b = (s.board ??= new Board(WIDE, tall, HAND.w, HAND.h, true));
    const { mesh, g } = b;
    const { material } = mesh;
    const there = mesh.parent === rig;
    if (!there) {
      rig.add(mesh);
      material.opacity = 0;
    }
    material.opacity += (1 - material.opacity) * 0.15;
    const says = (id: VrInput | "trigger" | "grip") =>
      saysAt(where, side, id, boards);
    b.draw(`${where} ${boards} ${pressed.join()} ${this.set(side)}`, () => {
      // Glass, not a board: the hand and the world are seen through it.
      g.clearRect(0, 0, HAND.w, HAND.h);
      drawHand(
        g,
        side,
        null,
        pressed,
        (_, x, y, w, h) => plate(g, x, y, w, h),
        says,
      );
    });
    // The drawn controller stands right over the real one, its names to the outside.
    const mid = ((side === "left" ? 450 : 120) / HAND.w - 0.5) * WIDE;
    const inward = (side === "left" ? 1 : -1) * INWARD * wide;
    faceEyes(mesh, at, head, OVER, inward - mid, there ? 0.3 : 1);
  }
  /** What the player has set its buttons to. */
  private set(side: Side) {
    const ids = ["Upper", "Lower", "Stick", "X", "Y"] as const;
    return ids.map((k) => doesNow(`${side}${k}`)).join();
  }
}
const fresh = (): State => ({
  board: null,
  at: new THREE.Vector3(),
  on: false,
  seen: 0,
});
function plate(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  g.beginPath();
  g.roundRect(x, y, w, h, 14);
  g.fillStyle = "rgba(14,24,38,0.86)";
  g.fill();
}
