import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  attribute,
  cameraPosition,
  cameraWorldMatrix,
  cos,
  exp,
  float,
  log,
  max,
  min,
  mix,
  modelWorldMatrixInverse,
  normalize,
  positionGeometry,
  pow,
  select,
  smoothstep,
  step,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { engineIn, type PartDef } from "../vessel/catalog";
import { at as curveAt } from "../vessel/curve";
import {
  DIALS,
  PATTERNS,
  type Dial,
  type Drive,
  type Flame,
} from "../vessel/flames";
import { fxMaterial, toFx } from "./fx";
import { strong } from "./vivid";

type Node = any;

/**
 * Flames that a part file draws itself (vessel/flames.ts): every layer of every nozzle of a ship in one draw call. Each is
 * one instance of the same grid, which the vertex shader bends into a tube or turns to the eye as a glow; what its dials say
 * goes along in the instance. So there is one shader for all flames there can be, and nothing to build when a mod brings new
 * ones.
 */

/** Four patterns that repeat, one in each channel, each using all of 0 to 1. */
const SIZE = 256;
let tiles: THREE.DataTexture | null = null;
function patterns() {
  if (tiles) return tiles;
  let seed = 20261220;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  /** Smooth noise with n cells from edge to edge. */
  const smooth = (n: number) => {
    const g = Float32Array.from({ length: n * n }, rnd);
    return (x: number, y: number) => {
      const u = (x / SIZE) * n;
      const v = (y / SIZE) * n;
      const i = Math.floor(u);
      const j = Math.floor(v);
      const s = (t: number) => t * t * (3 - 2 * t);
      const a = s(u - i);
      const b = s(v - j);
      const p = (dx: number, dy: number) =>
        g[((j + dy) % n) * n + ((i + dx) % n)];
      return (
        (p(0, 0) * (1 - a) + p(1, 0) * a) * (1 - b) +
        (p(0, 1) * (1 - a) + p(1, 1) * a) * b
      );
    };
  };
  const octaves = [3, 6, 12, 24, 48].map(smooth);
  const blob = smooth(26);
  const dots = Array.from({ length: 90 }, () => [rnd() * SIZE, rnd() * SIZE]);
  const near = (d: number) => Math.min(Math.abs(d), SIZE - Math.abs(d)) / SIZE;
  const made: ((x: number, y: number) => number)[] = [
    (x, y) => octaves.reduce((a, f, i) => a + f(x, y) / 2 ** i, 0),
    blob,
    rnd,
    (x, y) => {
      let a = 9;
      let b = 9;
      for (const [u, v] of dots) {
        const d = Math.hypot(near(x - u), near(y - v));
        if (d < a) [a, b] = [d, a];
        else if (d < b) b = d;
      }
      return b - a;
    },
  ];
  const px = new Uint8Array(SIZE * SIZE * 4);
  made.forEach((f, c) => {
    const v = Float32Array.from({ length: SIZE * SIZE }, (_, i) =>
      f(i % SIZE, Math.floor(i / SIZE)),
    );
    let lo = Infinity;
    let hi = -Infinity;
    for (const a of v) {
      lo = Math.min(lo, a);
      hi = Math.max(hi, a);
    }
    v.forEach((a, i) => (px[i * 4 + c] = (255 * (a - lo)) / (hi - lo)));
  });
  tiles = new THREE.DataTexture(px, SIZE, SIZE);
  tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping;
  tiles.magFilter = THREE.LinearFilter;
  tiles.minFilter = THREE.LinearMipmapLinearFilter;
  tiles.generateMipmaps = true;
  tiles.needsUpdate = true;
  return tiles;
}
/** Which channel a pattern is in, and from where to where it goes. */
const PATTERN: Record<string, [number, number, number]> = {
  clouds: [0, 0.2, 0.68],
  mist: [0, 0.42, 0.74],
  blobs: [1, 0.25, 0.84],
  specks: [1, -0.25, 0.45],
  grain: [2, 0.13, 0.84],
  cells: [3, 0, 1],
};

/** Floats of one instance: nine groups of four. */
const STRIDE = 36;
const NAMES = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
let shared: THREE.MeshBasicNodeMaterial | null = null;
function material() {
  if (shared) return shared;
  const m = fxMaterial(
    new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
    "over",
  );
  m.blendSrc = THREE.OneFactor; // its light is all there already, not to be thinned by what it hides
  const [A, B, C, D, E, F, G, H, I]: Node[] = NAMES.map((n) =>
    (attribute as Node)(`f${n}`, "vec4"),
  );
  // A: place, radius. B: way (its length: how long). C: flare, spread, burst, bell. D: first color, brightness. E: second
  // color, fade. F: rim, hollow, rough, tint. G: ease in, ease out, hold, aim. H: pattern's shift and repeats. I: its channel,
  // low, high; lobes (glow: -1).
  const glow = I.w.lessThan(-0.5);
  const along: Node = positionGeometry.y; // 0 at the nozzle, 1 at the far end
  const turn: Node = positionGeometry.x;
  const way: Node = normalize(B.xyz);
  // Any way square to it.
  const aslant = mix(vec3(0, 1, 0), vec3(1, 0, 0), step(0.9, abs(way.y)));
  const side: Node = normalize(way.cross(aslant));
  const a = turn.mul(Math.PI * 2);
  const out: Node = side.mul(cos(a)).add(way.cross(side).mul(a.sin()));
  const soon = exp(along.mul(-3));
  const wide = C.x
    .add(C.y.mul(along))
    .add(C.z.mul(along).mul(along))
    .add(C.w.mul(float(1).sub(soon)))
    .add(1)
    .mul(A.w);
  const tube = A.xyz.add(B.xyz.mul(along)).add(out.mul(wide));
  // A glow: the grid laid flat, facing the eye.
  const eyeSide = modelWorldMatrixInverse.mul(
    vec4((cameraWorldMatrix as Node).element(0).xyz, 0),
  ).xyz;
  const eyeUp = modelWorldMatrixInverse.mul(
    vec4((cameraWorldMatrix as Node).element(1).xyz, 0),
  ).xyz;
  const flat = A.xyz
    .add(eyeSide.mul(turn.sub(0.5).mul(A.w)))
    .add(eyeUp.mul(along.sub(0.5).mul(A.w)));
  const place: Node = select(glow, flat, tube);
  m.positionNode = place;

  const eye: Node = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  const vPlace: Node = varying(place);
  const vOut: Node = varying(out);
  const vAt: Node = varying(vec2(turn, along));
  // How fast it widens there, m to the m.
  const vSlope: Node = varying(
    C.y
      .add(C.z.mul(along).mul(2))
      .add(C.w.mul(soon).mul(3))
      .mul(A.w)
      .div(B.xyz.length().max(1e-4)),
  );
  const v = (n: Node): Node => varying(n);
  const [vB, vD, vE, vF, vG, vH, vI] = [B, D, E, F, G, H, I].map(v);

  m.colorNode = Fn(() => {
    const u = vAt.x;
    const s = vAt.y;
    const down = normalize(vB.xyz);
    const round = normalize(vOut);
    const toEye = normalize(eye.sub(vPlace));
    // How squarely the wall faces the eye, seen across the jet: looking along it doesn't count.
    const line = normalize(down.add(round.mul(vSlope)));
    const wall = normalize(round.sub(down.mul(vSlope)));
    const across = toEye.sub(line.mul(toEye.dot(line)));
    const facing = abs(wall.dot(across.div(across.length().max(1e-4)))).clamp(
      0,
      1,
    );
    const middle = smoothstep(0, 1, facing).max(1e-3);
    const edge = float(1).sub(middle).max(1e-3);

    const left = min(float(1).sub(s).mul(vG.z.add(1)), 1).max(1e-4);
    const body = pow(left, vE.w).toVar();
    const color = mix(
      vE.xyz,
      vD.xyz,
      min(pow(body.mul(middle.mul(0.5).add(0.5)).max(1e-4), vF.w), 1),
    );
    const all = texture(
      patterns(),
      vec2(u, float(1).sub(s)).mul(vH.zw).add(vH.xy),
    );
    const raw = select(
      vI.x.lessThan(0.5),
      all.x,
      select(
        vI.x.lessThan(1.5),
        all.y,
        select(vI.x.lessThan(2.5), all.z, all.w),
      ),
    );
    // The pattern, stronger than it is by "rough", and weaker near the nozzle.
    const spots = mix(mix(float(0.5), mix(vI.y, vI.z, raw), vF.z), 1, body);
    const soft = float(1).sub(spots).add(vF.z.mul(0.5));
    const ends = smoothstep(0, vG.x.max(1e-4), s).mul(
      facing.sub(s.sub(1).div(vG.y.max(1e-4)).add(1).max(0)).max(0),
    );
    const petals = mix(
      float(1),
      pow(abs(cos(u.mul(vI.w.max(0)).mul(Math.PI))), 2),
      vG.w,
    );
    const lit = pow(middle, soft.mul(vF.x))
      .mul(pow(edge, soft.mul(vF.y).clamp(0, 10)))
      .mul(body)
      .mul(ends)
      .mul(petals)
      .mul(spots)
      .mul(vD.w);
    // A glow: bright in the middle, gone at its rim; with "aim" less so from the front.
    const off = vAt.sub(0.5).length().mul(2);
    const ball = pow(max(float(1).sub(off), 0), 2.4)
      .mul(pow(max(down.dot(toEye), 1e-4), vG.w))
      .mul(vD.w);
    const isGlow = vI.w.lessThan(-0.5);
    const seen = select(isGlow, vD.xyz.mul(ball), color.mul(lit)).clamp(0, 8);
    // They are mixed for a screen, where more than white is cut off and the color goes with it. Here the color stays what it
    // is, and only how much light there is grows: past white that is for screens that can show it (vivid.ts).
    const much = max(max(seen.r, seen.g), seen.b);
    const hue = pow(seen.div(much.max(1e-4)), vec3(2.2));
    const light = select(
      much.lessThan(1),
      pow(much, 1.4),
      log(much.max(1)).add(1),
    );
    // A dense flame hides a little of what is behind: added to a bright sky, every color would turn white.
    // (and light added to white stays white: a faint one tints what is behind it instead, which over black shows the same)
    const faint = much.mul(float(1).sub(much).max(0)).mul(TINT);
    const cover = max(much.mul(much).mul(COVER), faint).min(MOST_COVER);
    return vec4(strong(hue).mul(light).mul(BRIGHT), cover);
  })();
  m.opacityNode = float(1);
  shared = m;
  return m;
}
const BRIGHT = 2.6;
const COVER = 0.35;
const MOST_COVER = 0.7;
const TINT = 2.4;
/** What an engine's brightest tube is brought up to in a vacuum at full throttle: a pack may leave it too faint to see. */
const SEEN = 0.18;

let sheet: THREE.BufferGeometry | null = null;
/** The grid: x round it, y along it. */
function grid() {
  if (sheet) return sheet;
  const g = new THREE.PlaneGeometry(1, 1, 28, 14).translate(0.5, 0.5, 0);
  return (sheet = g);
}

/** One engine in one of its modes. */
export interface Fire {
  flames: readonly Flame[];
  /** From the part's axes to the ship's. */ place: THREE.Matrix4;
  on: boolean;
  throttle: number;
  /** SEEN for an engine's, 0 for others; and the brightest its tubes asked to be, the frame before. */
  floor: number;
  peak: number;
  /** How its nozzle is turned. */ tilt: THREE.Quaternion;
}
/** Its flames burn in the next update, turned as its plume is. */
export function light(
  { own, plume }: { own?: Fire; plume: { mesh: THREE.Object3D } },
  throttle: number,
) {
  if (!own) return;
  own.on = true;
  own.throttle = throttle;
  own.tilt.copy(plume.mesh.quaternion);
}
const dial = { ...DIALS };
const base = Object.entries(DIALS) as [Dial, number][];
const STEP: Record<Drive["how"], (a: number, b: number) => number> = {
  set: (_, b) => b,
  times: (a, b) => a * b,
  plus: (a, b) => a + b,
  minus: (a, b) => a - b,
};
/** What a mod's file says may be anything. */
const kept = (m: number) => Math.max(-2000, Math.min(2000, m || 0));
const power = (x: number) => Math.max(0, Math.min(100, x || 0));
const _p = new THREE.Vector3();
const _w = new THREE.Vector3();

export class Flames {
  private readonly mesh = new THREE.Mesh();
  private readonly fires: Fire[] = [];
  private data: THREE.InstancedInterleavedBuffer | null = null;
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly seeds: number[] = [];
  /** The flames an engine (in this mode) brings itself, if it does. */
  add(
    { engine }: Pick<PartDef, "engine">,
    mode: string | undefined,
    { pos }: { pos: readonly number[] },
    turn: THREE.Quaternion,
  ): Fire | undefined {
    const { flames } = engineIn(engine!, mode);
    if (!flames) return undefined;
    const at = new THREE.Vector3(pos[0], pos[1], pos[2]);
    const fire = this.put(flames, at, turn);
    fire.floor = SEEN;
    return fire;
  }
  /** Flames at a place, turned: they go along its -Y. */
  put(flames: Flame[], at: THREE.Vector3, turn: THREE.Quaternion): Fire {
    const f = {
      flames,
      place: new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)),
      on: false,
      throttle: 0,
      floor: 0,
      peak: 0,
      tilt: new THREE.Quaternion(),
    };
    this.fires.push(f);
    return f;
  }
  /** With all of them added: where they are drawn. */
  hang(on: THREE.Object3D) {
    const most = this.fires.reduce(
      (n, f) => n + f.flames.reduce((k, x) => k + x.at.length, 0),
      0,
    );
    if (!most) return;
    const data = new THREE.InstancedInterleavedBuffer(
      new Float32Array(most * STRIDE),
      STRIDE,
    );
    data.setUsage(THREE.DynamicDrawUsage);
    this.data = data;
    this.geo.index = grid().index;
    this.geo.setAttribute("position", grid().getAttribute("position"));
    NAMES.forEach((n, i) =>
      this.geo.setAttribute(
        `f${n}`,
        new THREE.InterleavedBufferAttribute(data, 4, i * 4),
      ),
    );
    // One that shows nothing, so that the shader is ready before the first is lit (main.ts, warmVessel).
    (data.array as Float32Array)[5] = -1e-3;
    this.geo.instanceCount = 1;
    this.mesh.geometry = this.geo;
    this.mesh.material = material();
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
    for (let i = 0; i < most; i++) this.seeds.push(Math.random());
    toFx(this.mesh);
    on.add(this.mesh);
  }
  /** Times the speed of sound. */ mach = 0;
  /** pressure: 1 at the home planet's sea level. */
  update(pressure: number) {
    if (!this.data) return;
    const out = this.data.array as Float32Array;
    const now = performance.now() / 1000;
    const by = {
      throttle: 0,
      air: Math.sqrt(Math.max(0, pressure)),
      mach: this.mach,
    };
    let n = 0;
    let k = -1;
    for (const f of this.fires) {
      by.throttle = f.throttle;
      const want = f.floor * f.throttle * (1 - Math.min(1, by.air));
      const lift = f.peak > 0.001 && f.peak < want ? want / f.peak : 1;
      let peak = 0;
      for (const x of f.flames) {
        k++;
        if (!f.on) continue;
        for (const [d, v] of base) dial[d] = x.set[d] ?? v;
        for (const d of x.drives ?? [])
          dial[d.dial] = STEP[d.how](
            dial[d.dial],
            curveAt(d.curve, by[d.by]) +
              (d.jitter ? (Math.random() * 2 - 1) * d.jitter : 0),
          );
        if (x.shape === "tube") peak = Math.max(peak, dial.bright);
        dial.bright *= lift;
        if (!(dial.bright > 0.004)) continue;
        const long = kept(dial.long * dial.tall);
        const r = kept(dial.wide * dial.fat);
        if (!(Math.abs(long * r) > 1e-7) && x.shape === "tube") continue;
        const start = kept(dial.lift + dial.slip * dial.long);
        _w.set(...(x.way ?? [0, -1, 0]))
          .transformDirection(f.place)
          .applyQuaternion(f.tilt);
        const seed = this.seeds[k];
        const shift = (run: number, times: number) => {
          const s = (run * now + seed) * times;
          return s - Math.floor(s);
        };
        // Whole times round it, or there would be a seam.
        const round = Math.sign(dial.tileX) * Math.ceil(Math.abs(dial.tileX));
        const [channel, lo, hi] = PATTERN[x.pattern ?? PATTERNS[0]];
        for (const at of x.at) {
          _p.set(...at)
            .applyMatrix4(f.place)
            .addScaledVector(_w, start);
          // prettier-ignore
          out.set([
            _p.x, _p.y, _p.z, r,
            _w.x * long, _w.y * long, _w.z * long, 0,
            dial.flare, dial.spread, dial.burst, dial.bell,
            dial.r0, dial.g0, dial.b0, dial.bright,
            dial.r1, dial.g1, dial.b1, power(dial.fade),
            power(dial.rim), power(dial.hollow), x.pattern ? dial.rough : 0, power(dial.tint),
            dial.easeIn, dial.easeOut, dial.hold, x.shape === "glow" ? power(dial.aim) : dial.gaps,
            shift(dial.runX, round), shift(dial.runY, dial.tileY), round, dial.tileY,
            channel, lo, hi, x.shape === "glow" ? -1 : dial.lobes,
          ], n * STRIDE);
          n++;
        }
      }
      if (f.on) f.peak = peak;
    }
    for (const f of this.fires) f.on = false;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    this.data.clearUpdateRanges();
    this.data.addUpdateRange(0, n * STRIDE);
    this.data.needsUpdate = true;
  }
  hide() {
    this.mesh.visible = false;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.geo.index = null; // the grid is everybody's
    this.geo.deleteAttribute("position");
    this.geo.dispose();
  }
}
