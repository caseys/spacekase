// Where the clouds are now, as a map round the world: what the world has anyway (Tellus from its data map, others from their
// pattern, sky.ts), thinned and thickened by the weather (sim/weather.ts). Everything that draws clouds reads this one map:
// the march, the globe seen from orbit, the shadows and the cheap sheet. It turns with the clouds, so wind costs nothing.
import * as THREE from "three/webgpu";
import {
  asin,
  atan,
  clamp,
  cos,
  float,
  mix,
  mx_fractal_noise_float,
  screenUV,
  sin,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { carried, cloudTime, frontLow, swell } from "../sim/weather";
import { cloudCoverage, smooth } from "../terrain/height";
import type { BodyAtlas } from "./atlas";

type Node = any;
const W = 384; // the weather's grid, longitude by latitude: some 20 km a step round Tellus, for the edges of its fronts
const H = 192;
const ROWS = 4; // of it worked out a frame
const MW = 2048; // the map
const MH = 1024;
const STRIP = 64; // rows of it drawn a frame
const EVERY = 15; // s of the world's clock between rounds: a front changes by a six-hundredth
const MOST = 0.12; // the weather's change in one round: in fast time warp the sky settles to its average and doesn't flicker
const JUMP = 300; // s the clock can be out by before it counts as set
const SWING = 0.3; // cover the weather gives or takes, short of a front
const FRONT = 0.6; // and what a front adds
const GATHERED = [70_000, 170_000] as const; // m round a place that clouds gather over: all of them, and none
const PUFFS = 0.0008; // tiles of billows a second
const RUSH = 50; // times as fast the billows change at most, in time warp

/** Where a unit direction lies on a longitude/latitude map. */
export const onGlobe = (d: Node): Node =>
  vec2(
    (atan as Node)(d.z, d.x)
      .div(2 * Math.PI)
      .add(0.5),
    asin(clamp(d.y, float(-1), float(1)))
      .div(Math.PI)
      .add(0.5),
  );

/** The grid's columns: the cosine and sine of the longitude of each. */
const EAST = Array.from(
  { length: W },
  (_, i) => ((i + 0.5) / W - 0.5) * 2 * Math.PI,
);
const EAST_COS = Float64Array.from(EAST, Math.cos);
const EAST_SIN = Float64Array.from(EAST, Math.sin);
/** From what it was towards what it is now, by so much at most. */
const near = (was: number, now: number, most: number) =>
  most === Infinity ? now : was + Math.max(-most, Math.min(most, now - was));

/** Tellus's own cover on the grid: always the same, and long to work out, so once. */
let tellus: Float32Array | null = null;
function tellusCover() {
  if (tellus) return tellus;
  tellus = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    const la = ((j + 0.5) / H - 0.5) * Math.PI;
    const [y, r] = [Math.sin(la), Math.cos(la)];
    for (let i = 0; i < W; i++)
      tellus[j * W + i] = cloudCoverage([r * EAST_COS[i], y, r * EAST_SIN[i]]);
  }
  return tellus;
}

export class CloudCover {
  private readonly target = new THREE.RenderTarget(MW, MH, {
    wrapS: THREE.RepeatWrapping,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  /** How far the billows have drifted, in tiles. */
  readonly puffs = uniform(new THREE.Vector3());
  private readonly bytes = new Uint8Array(W * H * 4);
  private readonly grid = new THREE.DataTexture(this.bytes, W, H);
  private readonly swells = new Float32Array(W * H);
  private readonly fronts = new Float32Array(W * H);
  private lie: Float32Array | null = null; // Tellus's own cover there; null: another world's
  private readonly quad: THREE.QuadMesh;
  private readonly uTellus = uniform(1);
  private readonly uFine = uniform(1);
  private readonly uFray = uniform(1);
  private body: Body | null = null;
  private row = 0; // of the grid, next
  private strip = MH; // of the map, next (MH: it is done)
  private done = -Infinity; // the world's time of the last round
  private was = 0;
  private puffed = 0; // the clouds' time the billows are at
  /** Where a mod has clouds gather (planet-fixed), how thick a front, and the rounds still to be done at once for it. */
  private over: Vec3 = [1, 0, 0];
  private much = 0;
  private haste = 0;
  private seen = -1; // whether Tellus's data map was there when this was drawn
  /** Goes up each time the map has changed. */
  version = 0;

  /** lie: the worlds' own patterns (x the layer's cover, y the thin sheet's, z darker regions). */
  constructor(
    lie: THREE.Texture,
    private readonly atlas: BodyAtlas,
  ) {
    this.grid.wrapS = THREE.RepeatWrapping;
    this.grid.minFilter = this.grid.magFilter = THREE.LinearFilter;
    const lon: Node = screenUV.x.sub(0.5).mul(2 * Math.PI);
    const lat: Node = screenUV.y.sub(0.5).mul(Math.PI);
    const dir = vec3(cos(lat).mul(cos(lon)), sin(lat), cos(lat).mul(sin(lon)));
    const own: Node = texture(lie, screenUV).level(float(0)).toVar();
    const tellus = mix(float(0.35), atlas.sample(dir).w, atlas.ready);
    const w: Node = texture(this.grid, screenUV).level(float(0)).toVar();
    // Fronts are smooth: where they pass, streaks and gaps some tens of km wide break the clouds up, and drift slowly
    // themselves. Under a front there are fewer gaps.
    const fray: Node = mx_fractal_noise_float(
      dir
        .mul(vec3(1, 1.7, 1))
        .mul(this.uFine)
        .add(this.puffs.mul(0.15)),
      4,
      2.0,
      0.6,
    )
      .mul(w.y.mul(-0.75).add(0.95))
      .sub(0.07)
      .mul(this.uFray);
    const cover = mix(own.x, tellus, this.uTellus)
      .add(w.x.sub(0.5).mul(2 * SWING))
      .add(w.y.mul(FRONT))
      .min(0.95)
      .add(fray);
    const mat = new THREE.NodeMaterial();
    mat.blending = THREE.NoBlending;
    mat.fragmentNode = vec4(
      clamp(cover, 0, 1),
      own.y,
      own.z.mul(this.uTellus.oneMinus()),
      w.y,
    );
    this.quad = new THREE.QuadMesh(mat);
  }

  /** x: cover; y: the thin sheet's own; z: 0..1 regions of the darker colour; w: how thick a front it is. d: unit, the clouds' frame. */
  at(d: Node): Node {
    return texture(this.target.texture, onGlobe(d)).level(float(0));
  }

  /** How thick a front is at a unit direction, in the clouds' frame: as the map has it. */
  frontAt(l: Vec3) {
    const x = (Math.atan2(l[2], l[0]) / (2 * Math.PI) + 0.5) * W - 0.5;
    const y = (Math.asin(Math.max(-1, Math.min(1, l[1]))) / Math.PI + 0.5) * H;
    const [i, j] = [Math.floor(x), Math.floor(y - 0.5)];
    const [u, v] = [x - i, y - 0.5 - j];
    const at = (a: number, b: number) =>
      this.fronts[Math.max(0, Math.min(H - 1, j + b)) * W + ((i + a + W) % W)];
    return (
      (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) +
      (at(0, 1) * (1 - u) + at(1, 1) * u) * v
    );
  }

  setBody(b: Body, tellus: boolean) {
    this.body = b;
    this.uTellus.value = tellus ? 1 : 0;
    this.uFine.value = b.radius / 70_000;
    this.uFray.value = tellus || b.seasons?.rain ? 1 : 0;
    this.done = -Infinity;
    this.much = 0;
  }

  /** Clouds gather over a place in some seconds, as thick a front as `much`, and stay there; 0: they go again. d: planet-fixed, null to leave them where they are. */
  gather(d: Vec3 | null, much: number) {
    if (d) this.over = d;
    if (much === this.much) return;
    this.much = much;
    this.haste = Math.ceil(1 / MOST);
  }

  private work(t: number, rows: number, most: number) {
    const b = this.body!;
    const a = carried(t, b);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const [ox, oy, oz] = this.over;
    const [gx, gz] = [ox * c - oz * s, ox * s + oz * c]; // (in the clouds' frame)
    const l: Vec3 = [0, 0, 0];
    if (most === Infinity) this.lie = b.id === 0 ? tellusCover() : null;
    for (let j = this.row; j < this.row + rows; j++) {
      const la = ((j + 0.5) / H - 0.5) * Math.PI;
      const [y, r] = [Math.sin(la), Math.cos(la)];
      for (let i = 0; i < W; i++) {
        l[0] = r * EAST_COS[i];
        l[1] = y;
        l[2] = r * EAST_SIN[i];
        const k = j * W + i;
        const sw = b.seasons ? swell(t, b, l) : 0;
        let f = frontLow(t, b, y, sw, this.lie?.[k] ?? 0);
        if (this.much > f) {
          const off = Math.hypot(l[0] - gx, y - oy, l[2] - gz) * b.radius;
          const gone = smooth(GATHERED[0], GATHERED[1], off);
          f = Math.max(f, this.much * (1 - gone));
        }
        this.swells[k] = near(this.swells[k], sw, most);
        this.fronts[k] = near(this.fronts[k], f, most);
        this.bytes[k * 4] =
          255 * Math.max(0, Math.min(1, this.swells[k] * 0.5 + 0.5));
        this.bytes[k * 4 + 1] = 255 * this.fronts[k];
      }
    }
    this.row += rows;
    if (this.row < H) return;
    this.row = 0;
    if (this.haste) this.haste--;
    this.done = t;
    this.strip = 0;
    this.grid.needsUpdate = true;
  }

  /** Once a frame. t: the world's clock; dt: s since the last frame; warp: how fast that clock runs. */
  update(renderer: THREE.WebGPURenderer, t: number, dt: number, warp: number) {
    // The clock was set (another save, a jump ahead): all of it anew.
    if (Math.abs(t - this.was - warp * dt) > JUMP + 5 * warp * dt)
      this.done = -Infinity;
    this.was = t;
    const at = cloudTime(t);
    const ahead = at - this.puffed;
    this.puffed = Math.abs(ahead) > RUSH * dt ? this.puffed + RUSH * dt : at;
    const p =
      (this.puffed * PUFFS * (this.body?.atmosphere?.sky?.clouds?.churn ?? 1)) %
      2000; // (whole tiles at every one of their speeds: 1, 0.22 and 0.5)
    this.puffs.value.set(p, 0, p * 0.625);
    const { ready } = this.atlas;
    if (this.done === -Infinity) {
      this.row = 0;
      this.work(t, H, Infinity);
      this.puffed = at;
      this.draw(renderer, MH);
    } else if (this.strip < MH) this.draw(renderer, STRIP);
    else if (
      this.row ||
      this.haste ||
      // (A world without seasons has no weather: its map stays as it is, but for a mod's clouds.)
      ((this.body?.seasons ?? this.much) && Math.abs(t - this.done) >= EVERY)
    )
      this.work(t, ROWS, MOST);
    else if (this.seen !== ready.value) this.strip = 0;
  }

  private draw(renderer: THREE.WebGPURenderer, rows: number) {
    if (this.strip >= MH) this.strip = 0;
    if (!this.strip) this.seen = this.atlas.ready.value;
    const rt = this.target;
    rt.scissor.set(0, this.strip, MW, rows);
    rt.scissorTest = true;
    const before = renderer.getRenderTarget();
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(rt);
    this.quad.render(renderer);
    renderer.setRenderTarget(before);
    renderer.autoClear = clear;
    this.strip += rows;
    if (this.strip >= MH) this.version++;
  }
}
