import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  atan,
  float,
  select,
  texture,
  uniform,
  vec2,
} from "three/tsl";
import { worldsName } from "../sim/added";
import { pictureFor } from "../terrain/pictures";
import type { Body } from "../sim/bodies";
import type { AtlasRequest } from "../terrain/atlasWorker";

type Node = any;

/**
 * A body's planet-wide data map: 6 cube faces side by side, each N+2 texels square
 * (1-texel border so filtering never bleeds across faces). Texel = (height m, aux,
 * steepness, cloud coverage) as half floats. Baked in background workers; until it's
 * ready `ready` is 0 and shaders fall back to per-vertex data.
 */
export class BodyAtlas {
  readonly ready = uniform(0);
  readonly texture: THREE.DataTexture;
  readonly N: number;

  private disposed = false;
  private readonly workers = new Set<Worker>();

  constructor(
    private body: Body,
    N: number,
  ) {
    this.N = N;
    const W = N + 2;
    const tex = new THREE.DataTexture(
      new Uint16Array(6 * W * W * 4),
      6 * W,
      W,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    this.texture = tex;
  }

  /** Bake all faces with a small worker pool; resolves when the map is live. */
  async bake() {
    // each worker holds ~120 MB on ultra: few on tablets and phones
    const workers = Math.max(
      1,
      Math.min(
        navigator.maxTouchPoints > 1 ? 2 : 6,
        Math.floor((navigator.hardwareConcurrency || 4) / 2),
      ),
    );
    const W = this.N + 2;
    const dst = this.texture.image.data as Uint16Array;
    const faces = [0, 1, 2, 3, 4, 5];
    const run = () =>
      new Promise<void>((done) => {
        const w = new Worker(
          new URL("../terrain/atlasWorker.ts", import.meta.url),
          { type: "module", name: worldsName() },
        );
        this.workers.add(w);
        pictureFor(w)(this.body.id);
        const next = () => {
          const f = faces.shift();
          if (f === undefined) {
            w.terminate();
            this.workers.delete(w);
            done();
            return;
          }
          const req: AtlasRequest = {
            body: this.body.id,
            R: this.body.radius,
            face: f,
            N: this.N,
          };
          w.postMessage(req);
        };
        w.onmessage = (
          ev: MessageEvent<{ face: number; data: Uint16Array }>,
        ) => {
          const { face, data } = ev.data;
          for (let y = 0; y < W; y++)
            dst.set(
              data.subarray(y * W * 4, (y + 1) * W * 4),
              (y * 6 * W + face * W) * 4,
            );
          next();
        };
        next();
      });
    await Promise.all(Array.from({ length: workers }, run));
    if (this.disposed) return;
    const tex = this.texture;
    tex.onUpdate = () => {
      tex.image.data = null;
      tex.onUpdate = null;
    }; // on the GPU now: drop our copy (75 MB on ultra)
    tex.needsUpdate = true;
    this.ready.value = 1;
  }

  /** Stop any bake still running and free the texture. */
  dispose() {
    this.disposed = true;
    for (const w of this.workers) w.terminate();
    this.workers.clear();
    this.texture.dispose();
  }

  /** TSL: sample the map at a planet-fixed unit direction. */
  sample(dir: Node): Node {
    const tex = this.texture;
    const N = this.N;
    const W = N + 2;
    return Fn(() => {
      const d = dir;
      const ax = abs(d.x);
      const ay = abs(d.y);
      const az = abs(d.z);
      const isX = ax.greaterThanEqual(ay).and(ax.greaterThanEqual(az));
      const isY = ay.greaterThan(ax).and(ay.greaterThanEqual(az));
      // Per face (see FACES in terrain/cube.ts): a = d·U / d·N, b = d·V / d·N.
      const face = select(
        isX,
        select(d.x.greaterThan(0), float(0), float(1)),
        select(
          isY,
          select(d.y.greaterThan(0), float(2), float(3)),
          select(d.z.greaterThan(0), float(4), float(5)),
        ),
      );
      const a = select(
        isX,
        select(d.x.greaterThan(0), d.y.div(d.x), d.z.div(d.x.negate())),
        select(
          isY,
          select(d.y.greaterThan(0), d.z.div(d.y), d.x.div(d.y.negate())),
          select(d.z.greaterThan(0), d.x.div(d.z), d.y.div(d.z.negate())),
        ),
      );
      const b = select(
        isX,
        select(d.x.greaterThan(0), d.z.div(d.x), d.y.div(d.x.negate())),
        select(
          isY,
          select(d.y.greaterThan(0), d.x.div(d.y), d.z.div(d.y.negate())),
          select(d.z.greaterThan(0), d.y.div(d.z), d.x.div(d.z.negate())),
        ),
      );
      const s = atan(a).mul(4 / Math.PI);
      const t = atan(b).mul(4 / Math.PI); // undo the tangent warp
      const u = face
        .mul(W)
        .add(1)
        .add(s.add(1).mul(N / 2))
        .div(6 * W);
      const v = float(1)
        .add(t.add(1).mul(N / 2))
        .div(W);
      return texture(tex, vec2(u, v));
    })();
  }
}
