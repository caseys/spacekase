import * as THREE from "three/webgpu";
import { builtin, clamp, screenUV, texture, uniform } from "three/tsl";
import { drawPart } from "./groundNoise";
import { vrStep } from "./vrLog";
import { VR_SAFE, straight, vrLook, vrPrefs, wantsStraight } from "./vrPrefs";
import { KEEPS, frames } from "../app/frames";
import { LOW, knownHere, ownOf } from "../app/graphicsFit";

/** How much of the headset's own resolution can be asked for, each way. 0: Auto. */
export const SHARP_STEPS = [0, 0.7, 0.85, 1, 1.2, 1.4];

/** What was picked. (A value saved from the older steps, that is none of these, counts as Auto.) */
export const sharpPicked = () =>
  SHARP_STEPS.includes(vrPrefs.sharp) ? vrPrefs.sharp : 0;

/** Auto: what was measured on it when they asked (app/graphicsCheck.ts), else what is known to suit the headset (app/graphicsFit.ts). Else more on a Quest 3S, and a step less at the lowest quality. */
function autoSharp(look = vrLook()) {
  const own = ownOf("headset").levels[look]?.found?.sharp;
  if (own) return own;
  const known = knownHere("headset");
  if (known) return known.sharp;
  const at = SHARP_STEPS.indexOf(
    /\bQuest 3/.test(navigator.userAgent) ? 1.2 : 1,
  );
  return SHARP_STEPS[look === "low" ? at - 1 : at];
}

/** What the next session is drawn at. */
export function sharpness() {
  const k = sharpPicked() || autoSharp();
  return VR_SAFE ? Math.min(LOW, k) : k;
}
/**
 * What the next session's picture is made for. With Auto never less than the headset's own size, of which a part is drawn: how
 * sharp it can be is measured in it, and what was measured is then played with the same buffers.
 */
export function sessionSharp() {
  const k = sharpness();
  // (drawn straight into the headset's picture, no part of it can be)
  return sharpPicked() || VR_SAFE || wantsStraight() ? k : Math.max(1, k);
}

/** How much of the picture is drawn while frames run late, each way: a quarter fewer dots. There is no lower step. */
const LESS = 0.85;
/** s the game is at rest before it is eased: a hold-up while things come in says nothing of the sharpness. */
const REST = 5;
/** ms it is so, at most twice in so long. */
const SPELL = 2000;
const AGAIN = 64_000;

/**
 * A little less sharp for a moment, when the graphics chip is what makes frames late. It can't get stuck so: a spell ends by
 * the clock, however the frames go, and there are two in 64 s at most.
 */
export class Easing {
  /** When each spell of late began. */
  private spells: number[] = [];
  private times = 0;
  /** The pictures of the second that is being looked at. */
  private readonly second = frames.tally();
  reset() {
    this.spells = [];
    this.times = 0;
    this.second.clear();
  }
  /** How much of the picture is drawn now, each way. */
  get share() {
    const began = this.spells.at(-1);
    const on = began !== undefined && performance.now() - began < SPELL;
    return on && vrPrefs.ease && !straight ? LESS : 1;
  }
  /** For the menu. */
  get told() {
    const n = this.times;
    return n ? `Lowered ${n === 1 ? "once" : `${n} times`} this session` : "";
  }
  /** A picture is done. plays: it is one of play. */
  frame(plays: boolean) {
    const w = this.second;
    if (!plays || !vrPrefs.ease || straight || !frames.settled(REST))
      return w.clear();
    if (w.ms < 1000) return;
    // (with the processor late too, fewer dots would not help: chip leaves those out)
    const { chip, n } = w;
    w.clear();
    if (n - chip >= KEEPS * n || this.share < 1) return;
    const now = performance.now();
    this.spells = this.spells.filter((t) => now - t < AGAIN);
    if (this.spells.length > 1) return;
    this.spells.push(now);
    this.times++;
    vrStep("less sharp for 2 s", `${chip} of ${n} frames late`);
  }
}

/**
 * Draws the eyes into a part of the game's own buffer, which the last copy into the headset's picture stretches over all of
 * it: the headset's own size can't change while it is on. In the middle of the buffer, not in a corner: three.js has a Quest
 * draw that buffer coarser toward its edges (XRManager.foveateBoundTexture), and what one looks at would be coarse.
 */
export class Part {
  private readonly k = uniform(1);
  /** What is left free on each side, as a share of the buffer. */
  private readonly side = uniform(0);
  constructor(renderer: THREE.WebGPURenderer) {
    const r = renderer as unknown as {
      _getFrameBufferTarget(): THREE.RenderTarget | null;
      _nodes: { getOutputNode(of: THREE.Texture): unknown };
      currentColorSpace: string;
      xr: { isPresenting: boolean };
    };
    const target = r._getFrameBufferTarget.bind(r);
    r._getFrameBufferTarget = () => {
      const t = target();
      if (r.xr.isPresenting && t && this.k.value < 1) {
        const [w, h] = [t.viewport.z, t.viewport.w];
        t.viewport.multiplyScalar(this.k.value);
        t.viewport.x += w * this.side.value;
        t.viewport.y += h * this.side.value;
        t.viewport.floor();
      }
      return t;
    };
    const plain = r._nodes.getOutputNode.bind(r._nodes);
    r._nodes.getOutputNode = (of) => {
      if (!r.xr.isPresenting) return plain(of);
      // (not past the dots that were drawn: beyond is what was there before)
      const { width } = of.image as { width: number };
      const uv = clamp(
        screenUV.mul(this.k).add(this.side),
        this.side.add(1 / width),
        this.side.add(this.k).sub(1 / width),
      );
      const node = texture(of, uv);
      return (
        of.isArrayTexture ? node.depth(builtin("gl_ViewID_OVR")) : node
      ).renderOutput(renderer.toneMapping, r.currentColorSpace);
    };
  }
  /** For the frame about to be drawn. */
  set(share: number, eyes: THREE.ArrayCamera) {
    // (nothing would stretch the part over the whole picture)
    if (straight) share = 1;
    this.k.value = share;
    drawPart(share);
    const side = (this.side.value = (1 - share) / 2);
    if (share >= 1) return;
    const parts = eyes.cameras.map(
      (c) =>
        (c as THREE.PerspectiveCamera & { viewport: THREE.Vector4 }).viewport,
    );
    // (both eyes may stand side by side in it)
    const w = Math.max(...parts.map((v) => v.x + v.z));
    const h = Math.max(...parts.map((v) => v.y + v.w));
    for (const v of parts) {
      v.multiplyScalar(share);
      v.x += w * side;
      v.y += h * side;
      v.floor();
    }
  }
}
