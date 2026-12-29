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
import atlasWorker from "../terrain/atlasWorker.ts?worker&url";
import { keepMap, keptMap } from "./keptMaps";

type Node = any;
/** Pieces of ground and faces of a world's map that came so far: while more come, nothing has hung. */
export const groundPieces = { came: 0 };

/** The map at a planet-fixed unit direction, by its place in the picture (read). */
function sampled(dir: Node, N: Node, read: (uv: Node) => Node): Node {
  const W = N.add(2);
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
    const s: Node = atan(a).mul(4 / Math.PI);
    const t: Node = atan(b).mul(4 / Math.PI); // undo the tangent warp
    const u: Node = (face as Node)
      .mul(W)
      .add(1)
      .add(s.add(1).mul(N.div(2)))
      .div(W.mul(6));
    const v = float(1)
      .add(t.add(1).mul(N.div(2)))
      .div(W);
    return read(vec2(u, v));
  })();
}

/** Where a material that goes from world to world reads the map of the one it is at (terrain.ts, RockGround). */
export class AtlasSlot {
  readonly ready = uniform(0);
  readonly uN = uniform(1);
  private readonly blank = mapOf(1);
  readonly map: Node = texture(this.blank);
  sample(dir: Node): Node {
    return sampled(dir, this.uN, (uv) => this.map.sample(uv));
  }
  /** No world has it: what was there is gone. */
  clear() {
    this.ready.value = 0;
    this.map.value = this.blank;
  }
}
/** An empty map, N texels a face. */
function mapOf(N: number) {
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
  return tex;
}

/**
 * A body's planet-wide data map: 6 cube faces side by side, each N+2 texels square
 * (1-texel border so filtering never bleeds across faces). Texel = (height m, aux,
 * steepness, cloud coverage) as half floats. Baked in background workers; until it's
 * ready `ready` is 0 and shaders fall back to per-vertex data.
 */
export class BodyAtlas {
  readonly ready: AtlasSlot["ready"];
  readonly texture: THREE.DataTexture;
  /** Of the map held. */
  N: number;
  /** The same, for the shaders. */
  readonly uN: AtlasSlot["uN"];

  private disposed = false;
  private turn = 0;
  private readonly workers = new Set<Worker>();

  constructor(
    private body: Body,
    N: number,
    private readonly slot: AtlasSlot | null = null,
  ) {
    this.ready = slot?.ready ?? uniform(0);
    this.uN = slot?.uN ?? uniform(1);
    this.N = this.wanted = this.uN.value = N;
    this.texture = mapOf(N);
    this.ready.value = 0;
    if (slot) slot.map.value = this.texture;
  }

  /** Resolves when the map is live. Home's, which the first flight waits for, is kept from one visit to the next. */
  async bake(N = this.N) {
    const turn = ++this.turn;
    this.stop();
    const made = this.body.id === 0 && `${atlasWorker} ${N}`;
    const tex = this.texture;
    const W = N + 2;
    const length = 6 * W * W * 4;
    const kept = made && (await keptMap("home", made));
    if (this.disposed || turn !== this.turn) return;
    let data = kept as Uint16Array | null;
    if (data?.length !== length) {
      const has = tex.image.data as Uint16Array | null;
      data = has?.length === length ? has : new Uint16Array(length);
      await this.work(N, data);
      if (this.disposed || turn !== this.turn) return;
      if (made) keepMap("home", made, data);
    }
    if (N !== this.N) {
      tex.dispose();
      this.N = this.uN.value = N;
    }
    tex.image = { data, width: 6 * W, height: W };
    tex.onUpdate = () => {
      tex.image.data = null;
      tex.onUpdate = null;
    }; // on the GPU now: drop our copy (75 MB on ultra)
    tex.needsUpdate = true;
    this.ready.value = 1;
  }
  /** As fine as another level has it: what is there is shown until the new one is made. */
  resize(N: number) {
    if (N === this.wanted) return;
    this.wanted = N;
    this.bake(N).catch((e) => {
      console.warn("Planet data map failed", e);
      if (this.wanted === N) this.wanted = this.N; // (what is there stays)
    });
  }
  /** Another one is being made. */
  get remaking() {
    return this.wanted !== this.N;
  }
  private wanted: number;
  /** All faces, with a small worker pool. */
  private async work(N: number, dst: Uint16Array) {
    // each worker holds ~120 MB on ultra: few on tablets and phones
    const workers = Math.max(
      1,
      Math.min(
        navigator.maxTouchPoints > 1 ? 2 : 6,
        Math.floor((navigator.hardwareConcurrency || 4) / 2),
      ),
    );
    const W = N + 2;
    const faces = [0, 1, 2, 3, 4, 5];
    const run = () =>
      new Promise<void>((done) => {
        const w = new Worker(atlasWorker, {
          type: "module",
          name: worldsName(),
        });
        this.workers.add(w);
        pictureFor(w)(this.body.id);
        let f: number | undefined;
        const next = () => {
          f = faces.shift();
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
            N,
          };
          w.postMessage(req);
        };
        w.onmessage = (
          ev: MessageEvent<{ face: number; data: Uint16Array }>,
        ) => {
          groundPieces.came++;
          const { face, data } = ev.data;
          for (let y = 0; y < W; y++)
            dst.set(
              data.subarray(y * W * 4, (y + 1) * W * 4),
              (y * 6 * W + face * W) * 4,
            );
          next();
        };
        // (Out of memory, perhaps: what it had in hand is left to the others.)
        w.onerror = () => {
          w.terminate();
          this.workers.delete(w);
          if (f !== undefined) faces.push(f);
          done();
        };
        next();
      });
    await Promise.all(Array.from({ length: workers }, run));
    if (faces.length) await run();
    if (faces.length) throw new Error("Its worker stopped");
  }

  private stop() {
    for (const w of this.workers) w.terminate();
    this.workers.clear();
  }
  /** Stop any bake still running and free the texture. */
  dispose() {
    this.disposed = true;
    this.stop();
    this.slot?.clear();
    this.texture.dispose();
  }

  /** TSL: sample the map at a planet-fixed unit direction. */
  sample(dir: Node): Node {
    return sampled(dir, this.uN, (uv) => texture(this.texture, uv));
  }
}
