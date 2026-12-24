import { suitSound } from "../audio/suit";
import * as THREE from "three/webgpu";
import type { EvaSnap } from "../sim/protocol";
import type { EvaButton } from "../ui/eva";
import { dead } from "./vrHold";
import { vrStep } from "./vrLog";
import { Board, type Aim } from "./vrPanel";
import { buttonFor } from "./vrButtons";

/**
 * On the left wrist of whoever is outside: everything their astronaut can do here that no button or hand does, as the
 * page's own row of buttons has it.
 */
const W = 400;
const ROW = 62;
export class VrSuit {
  private board: Board | null = null;
  private list: EvaButton[] = [];
  private at = 0;

  /** When B was last pressed too far from a hatch, performance.now(). */
  private lastBack = -Infinity;
  /** B outside: climb in at a hatch in reach; else, pressed again, to the ship without them. */
  back(
    hatch: boolean,
    climb: () => void,
    vr: { tell(text: string, ms: number): void },
    without: () => void,
  ) {
    const now = performance.now();
    if (hatch) climb();
    else if (now - this.lastBack < 4_000) without();
    else {
      this.lastBack = now;
      vr.tell(
        `No hatch here. ${buttonFor("inOut")} again: to the ship without them`,
        4_000,
      );
    }
  }

  /** Both triggers: a jump, unless the jetpack is on, when they are up and down. */
  triggers(o: EvaSnap | null, act: (a: "jump") => void) {
    if (!o?.pack) act("jump");
  }

  /** A or the right stick pressed in: taken if somebody (o) is outside. */
  press(
    key: "a" | "stick",
    o: EvaSnap | null,
    act: (a: "pack" | "jump" | "chute") => void,
  ) {
    if (!o) return false;
    if (key === "stick") act("pack");
    else act(o.mode === "ground" || o.hull ? "jump" : "chute");
    return true;
  }

  /** The panel for o, with what they can do now; null: nobody is outside. Asked a few times a second. */
  wrist(o: EvaSnap | null, buttons: (o: EvaSnap) => EvaButton[]): Board | null {
    if (!o) return null;
    const now = performance.now();
    if (now - this.at > 250) {
      this.at = now;
      // (what a hand or a button of its own already does isn't listed)
      this.list = buttons(o).filter(
        (b) => !/^(B|F|Space|R|P|Q|E)$/.test(b.key),
      );
    }
    const { list } = this;
    // As tall as what there is to do.
    const tall = ROW * Math.max(1, list.length) + 8;
    if (this.board?.H !== tall) {
      this.board?.dispose();
      this.board = new Board(0.15, (0.15 * tall) / W, W, tall);
    }
    const board = this.board;
    board.settle();
    board.draw(list.map((b) => `${b.label}${!!b.on}`).join(), () => {
      list.forEach((b, i) =>
        board.button(
          b.label,
          8,
          8 + i * ROW,
          W - 16,
          ROW - 8,
          () => {
            suitSound("press");
            this.list.find((x) => x.key === b.key)?.act();
          },
          b.on ? "on" : "plain",
        ),
      );
    });
    return board;
  }
}

/** The panel on the wrist above the tag, read by turning the wrist to the face, as a watch is. */
export class SuitHang {
  private worn: Board | null = null;

  /** head: in the rig's axes. */
  show(
    board: Board | null,
    wrist: THREE.Object3D,
    head: THREE.Camera,
    rig: THREE.Object3D,
  ) {
    if (this.worn !== board) this.worn?.mesh.removeFromParent();
    this.worn = board;
    if (!board) return;
    const { mesh } = board;
    if (mesh.parent !== wrist) {
      mesh.position.set(0, 0.07 + board.H / 5300, 0.09); // its foot above the tag
      mesh.rotation.set(-0.8, 0, 0);
      wrist.add(mesh);
    }
    wrist.updateWorldMatrix(false, false);
    mesh.updateMatrixWorld(true);
    const face = new THREE.Vector3(0, 0, 1).transformDirection(
      mesh.matrixWorld,
    );
    const to = head.position
      .clone()
      .applyMatrix4(rig.matrixWorld)
      .sub(new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld));
    mesh.visible = face.dot(to.normalize()) > (mesh.visible ? 0.45 : 0.65);
  }
  aim(ray: THREE.Raycaster): Aim | null {
    return this.worn?.aim(ray) ?? null;
  }
}

/** A trigger pulled at nothing: the right one is up, the left one down. */
export function lifts(
  sticks: { lift: number },
  from: XRInputSource | null,
  pad: Gamepad | undefined,
  idle: boolean,
) {
  const way = from?.handedness === "left" ? -1 : 1;
  if (idle) sticks.lift += way * dead(pad?.buttons[0]?.value ?? 0);
}
/** The right stick has just been pressed in. */
export function stickPressed(
  h: { from: XRInputSource | null; stick: boolean },
  down: boolean,
  host: { press(key: "stick"): boolean },
) {
  if (h.from?.handedness === "right" && down && !h.stick) host.press("stick");
  h.stick = down;
}
/** A, which is the right hand's lower button: did the game want it? */
export const tookA = (
  from: XRInputSource | null,
  host: { press(key: "a"): boolean },
) => from?.handedness === "right" && host.press("a");
/** Each button is named once in the reports: a headset's own may be anywhere. */
export function nameButtons(
  seen: Set<string>,
  side: XRHandedness | undefined,
  all: readonly GamepadButton[],
) {
  all.forEach((b, i) => {
    const name = `${side} ${i}`;
    if (!b.pressed || seen.has(name)) return;
    seen.add(name);
    vrStep("button", name);
  });
}
/** The sticks of somebody outside. Up and down: the triggers, except on a ladder, where the right stick climbs. */
export const outsideSticks = (
  s: { side: number; throttle: number; pitch: number; lift: number },
  mode: EvaSnap["mode"],
) => ({
  x: s.side,
  y: s.throttle,
  up: mode === "ladder" ? s.pitch : s.lift,
});
