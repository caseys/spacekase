import * as THREE from "three/webgpu";
import { setTurn } from "./turn";
import { type Body } from "../sim/bodies";

/**
 * A picture laid over a planet or moon in the map. image: 2:1, east-west by pole to pole, north up; a planet-fixed direction
 * d is at x = atan2(-d.z, d.x) / 2π of the width (wrapped round), y = acos(d.y) / π of the height. Change `version` when it has been redrawn.
 */
export interface MapOverlay {
  name: string;
  image: HTMLCanvasElement;
  version: number;
  /** Lines for the planet's menu about the place clicked (planet-fixed, unit length). */
  about?(place: [number, number, number]): string[];
}

/** Draws the overlay of the one planet looked at. */
export class OverlayBall {
  private readonly mat = new THREE.MeshBasicMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  private readonly mesh: THREE.Mesh;
  private shown: { image: HTMLCanvasElement; version: number } | null = null;
  constructor(scene: THREE.Scene) {
    const W = 128;
    const H = 64;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= H; j++) {
      for (let i = 0; i <= W; i++) {
        const a = (i / W) * 2 * Math.PI;
        const p = (j / H) * Math.PI;
        pos.push(
          Math.sin(p) * Math.cos(a),
          Math.cos(p),
          -Math.sin(p) * Math.sin(a),
        );
        uv.push(i / W, 1 - j / H);
        if (i < W && j < H) {
          const k = j * (W + 1) + i;
          idx.push(k, k + W + 1, k + 1, k + 1, k + W + 1, k + W + 2);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, this.mat);
    // Over the ground and the air (the near side only, so it needs no depth), under the orbit lines.
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
  update(
    o: MapOverlay | null,
    radius = 1,
    at: readonly [number, number, number] = [0, 0, 0],
    turn = 0,
    body?: Body,
  ) {
    this.mesh.visible = !!o;
    if (!o) return;
    if (this.shown?.image !== o.image) {
      this.mat.map?.dispose();
      this.mat.map = new THREE.CanvasTexture(o.image);
      this.mat.map.colorSpace = THREE.SRGBColorSpace;
      this.mat.map.magFilter = THREE.LinearFilter;
      this.mat.map.anisotropy = 4;
      this.mat.needsUpdate = true;
    } else if (this.shown.version !== o.version)
      this.mat.map!.needsUpdate = true;
    this.shown = { image: o.image, version: o.version };
    this.mesh.position.set(...at);
    if (body) setTurn(this.mesh, body, turn);
    else this.mesh.rotation.y = turn;
    this.mesh.scale.setScalar(radius);
  }
}
