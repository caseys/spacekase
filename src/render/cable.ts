import * as THREE from "three/webgpu";
import { add, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { Ribbon } from "./ribbon";

const N = 64;
/** Bright, so that it is seen lying in the grass, against the sky and in a low sun. */
const ROPE = [1, 0.74, 0.16, 1];
/** The winch's cable (terrain/winch.ts), lying ready and pulling. Let go, it is gone: nothing hangs over the hills behind a glider. Places turn with the planet, m. */
export class CableView {
  readonly group = new THREE.Group();
  private readonly line = new Ribbon(N, false, true, false);
  /** It pulls. */
  taut = false;
  constructor() {
    for (let i = 0; i < N; i++) this.line.cols.set(ROPE, i * 4);
    this.line.commitColors();
    this.group.add(this.line);
    this.group.visible = false;
  }
  clear() {
    this.taut = false;
    this.group.visible = false;
  }
  /** on: hooked to a ship at `hook`, pulled this hard (in the ship's weights; null: lying there, waiting). ground: how far up the ground is there, m from the middle. turn: to the planet's own turn now. */
  update(
    on: { drum: Vec3; hook: Vec3; pull: number | null } | null,
    ground: (d: Vec3) => number,
    turn: (p: Vec3) => Vec3,
  ) {
    if (!on) return this.clear();
    this.taut = on.pull !== null;
    this.group.visible = true;
    const { drum, hook } = on;
    const to = sub(drum, hook);
    const far = len(to);
    const up = norm(drum);
    const sag = ((far * far) / 1e6) * (4 + 14 / (0.3 + (on.pull ?? 0)));
    const { pts } = this.line;
    for (let i = 0; i < N; i++) {
      const k = (i / (N - 1)) ** 2; // (close together by the hook, where it is looked at)
      const p = add(hook, sub(scale(to, k), scale(up, 4 * sag * k * (1 - k))));
      const d = norm(p);
      const low = ground(d) + 0.08;
      pts.set(turn(sub(len(p) < low ? scale(d, low) : p, hook)), i * 3);
    }
    this.line.commitPoints();
  }
}
