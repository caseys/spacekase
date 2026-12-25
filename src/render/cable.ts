import * as THREE from "three/webgpu";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { Ribbon } from "./ribbon";

const N = 64;
/** Bright, so that it is seen lying in the grass, against the sky and in a low sun. */
const ROPE = [1, 0.74, 0.16, 1];
/** The winch's cable (terrain/winch.ts). Let go, its end comes down on a little parachute while the drum reels it in. Places turn with the planet, m. */
export class CableView {
  readonly group = new THREE.Group();
  private readonly line = new Ribbon(N, false, true, false);
  private readonly chute = new THREE.Mesh(
    new THREE.SphereGeometry(1.2, 20, 8, 0, 2 * Math.PI, 0, 1.25),
    new THREE.MeshStandardNodeMaterial({
      color: 0xd9702a,
      side: THREE.DoubleSide,
      roughness: 1,
    }),
  );
  private drum: Vec3 | null = null;
  private end: Vec3 = [0, 0, 0];
  private loose = false;
  /** Let go, and still coming down. */
  get dropping() {
    return this.loose;
  }
  /** It has pulled: gone from its hook, it falls. One that only lay there is just gone. */
  private taut = false;
  constructor() {
    for (let i = 0; i < N; i++) this.line.cols.set(ROPE, i * 4);
    this.line.commitColors();
    this.group.add(this.line, this.chute);
    this.group.visible = false;
  }
  clear() {
    this.drum = null;
    this.taut = false;
    this.group.visible = false;
  }
  /** on: hooked to a ship at `hook`, pulled this hard (in the ship's weights; null: lying there, waiting). ground: how far up the ground is there, m from the middle. turn: to the planet's own turn now. */
  update(
    on: { drum: Vec3; hook: Vec3; pull: number | null } | null,
    dt: number,
    ground: (d: Vec3) => number,
    turn: (p: Vec3) => Vec3,
  ): Vec3 | null {
    if (on) {
      this.drum = on.drum;
      this.end = on.hook;
      this.loose = false;
      this.taut = on.pull !== null;
    } else if (this.drum && this.taut) this.loose = true;
    else this.clear();
    if (!this.drum) return null;
    if (this.loose) {
      const to = sub(this.drum, this.end);
      const far = len(to);
      const up = norm(this.end);
      const low = ground(up) + 0.3;
      if (far < 15) {
        this.clear();
        return null;
      }
      const flat = sub(to, scale(up, dot(to, up)));
      const out = len(flat);
      const next =
        out > 0.01
          ? add(this.end, scale(flat, Math.min(1, (35 * dt) / out)))
          : this.end;
      this.end = scale(norm(next), Math.max(low, len(this.end) - 7 * dt));
    }
    this.group.visible = true;
    const to = sub(this.drum, this.end);
    const far = len(to);
    const up = norm(this.drum);
    const sag =
      ((far * far) / 1e6) *
      (this.loose ? 30 : 4 + 14 / (0.3 + (on?.pull ?? 0)));
    const { pts } = this.line;
    for (let i = 0; i < N; i++) {
      const k = (i / (N - 1)) ** 2; // (close together by the hook, where it is looked at)
      const p = add(
        this.end,
        sub(scale(to, k), scale(up, 4 * sag * k * (1 - k))),
      );
      const d = norm(p);
      const low = ground(d) + 0.08;
      pts.set(turn(sub(len(p) < low ? scale(d, low) : p, this.end)), i * 3);
    }
    this.line.commitPoints();
    this.chute.visible = this.loose;
    if (this.loose) {
      const u = turn(norm(this.end));
      this.chute.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(...u),
      );
      this.chute.position.set(...scale(u, 1.2));
    }
    return this.end;
  }
}
