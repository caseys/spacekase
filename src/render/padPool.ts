import * as THREE from "three/webgpu";
import {
  float,
  lights,
  mix,
  positionLocal,
  smoothstep,
  texture,
  time,
  transformNormalToView,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { HILL, chuteFloor, hillUp } from "../terrain/hill";
import { RING, ringUp } from "../terrain/ring";
import type { PadKind } from "../terrain/ground";
import { bakedNoise, NOISE_PERIOD } from "./noiseTex";
import { raining, skyIn } from "./puddles";

type Node = any;

/** m under a depth of 1, for which way it runs: a full, shallow pool. */
const DEEP = 0.02;
/** Depth that a drop of the deluge brings to half a metre square, and that a mild, dry day takes a second. */
const DROP = 2.2;
const DRIES = 0.014;
/** What the fire takes a second, and s the ground stays hot after it. */
const BOILS = 1.6;
const HOT = 7;
const TICK = 1 / 30;
/** How far its ripples tip it, for what glints in it. */
const TIPS = 1.6;
/** Nothing there to lie on: it falls off. */
const GONE = -1e6;

/** How fast wet ground dries, 1 on a mild, dry day: more when it is hot (K) and the sun is up (-1..1), little in frost and in rain; with no air (0..1) it boils away. */
export function dries(sky: { K: number; air: number }, sun: number) {
  const warm = 2 ** ((sky.K - 290) / 12);
  const lit = 0.6 + 0.8 * Math.max(0, sun);
  const day = Math.max(0.15, Math.min(2.5, warm * lit)) / (1 + 9 * raining());
  return day + 8 * (1 - Math.min(1, sky.air * 2));
}

/** The ground a pad's water can lie on: m in the gear's frame, and how high it is there. */
interface Floor {
  x: [from: number, to: number];
  z: [from: number, to: number];
  cell: number;
  /** drawn at y; run: how much lower water finds it, to run off by. None: it falls off there. */
  at(x: number, z: number): { y: number; run: number } | null;
}
/** top: what a heavy pad has over that, round the hole for the fire (none on the others, whose deck is one with it). */
function floorOf(pad: PadKind, top: boolean): Floor | null {
  const { heavy, level, raise, trench, half, stand } = pad;
  if (top) {
    if (!heavy) return null;
    const up = heavy === "hill" ? hillUp : ringUp;
    return {
      x: [-14, 14],
      z: [-14, 14],
      cell: 0.4,
      // (it falls a little toward the hole)
      at: (x, z) => {
        const r = Math.hypot(x, z);
        return r > RING.hole && up(x, z, stand) === raise
          ? { y: 0, run: -0.012 * r }
          : null;
      },
    };
  }
  if (heavy === "hill") {
    const { half: wide, back, low, end } = HILL.chute;
    return {
      x: [-wide, wide],
      z: [back, end],
      cell: 0.6,
      at: (_, z) => ({
        y: (z < low ? chuteFloor(z) : 0) + 0.05 - raise,
        run: 0.008 * Math.max(0, z - low),
      }),
    };
  }
  if (heavy)
    return {
      x: [-22, 22],
      z: [-22, 22],
      cell: 0.55,
      at: (x, z) => ({
        y: RING.apron.y - raise,
        run: 0.006 * Math.hypot(x, z),
      }),
    };
  const far = half + 6;
  return {
    x: [-far, far],
    z: [-half * 0.7, half * 0.7],
    cell: Math.max(0.4, half / 44),
    // (the deck falls a little toward the trench, and the trench to both its ends)
    at: (x, z) => {
      const deck = Math.abs(x) < half && Math.abs(z) > trench;
      return deck
        ? { y: 0, run: -0.012 * (Math.abs(z) - trench) }
        : {
            // (over the wedge under the ship that turns the fire)
            y:
              Math.max(
                0,
                level === 2 ? (raise - 2.4) * (1 - Math.abs(x) / 9) : 0,
              ) +
              0.05 -
              raise,
            run: 0.012 * Math.abs(x),
          };
    },
  };
}
const middle = ({ x, z, cell }: Floor, i: number, j: number) =>
  [x[0] + (i + 0.5) * cell, z[0] + (j + 0.5) * cell] as const;
/** Smooth hollows a few metres wide, 0..1. */
const hollow = (x: number, z: number) =>
  0.5 +
  0.2 * Math.sin(x * 1.31 + 1.7 * Math.sin(z * 0.83)) +
  0.2 * Math.sin(z * 1.57 + 1.3 * Math.sin(x * 0.71 + 2)) +
  0.1 * Math.sin(x * 3.1 + z * 2.3);

/**
 * The deluge's water once it has landed: a thin sheet on the pad and in the trench, chute or apron, drawn flat on the
 * ground. It spreads, runs downhill and off the edges, stays a while in the hollows, and dries: sooner on a hot, sunny day,
 * at once under the fire. A look only.
 */
export class PadPool {
  readonly mesh: THREE.Mesh;
  private pad: PadKind | null = null;
  private floor: Floor | null = null;
  private nx = 0;
  private nz = 0;
  /** How deep it is in each cell, how it is stirred, and how high the ground is as water finds it, in depths. */
  private deep = new Float32Array(0);
  private stir = new Float32Array(0);
  private moved = new Float32Array(0);
  private bed = new Float32Array(0);
  private data = new Uint8Array(0);
  /** By cell, the first corner of its square (-1: it has none). Only wet ones and those beside them are drawn: `index`. */
  private corner = new Int32Array(0);
  private index = new THREE.BufferAttribute(new Uint32Array(0), 1);
  private readonly tex: Node;
  private readonly light = uniform(1);
  private acc = 0;
  private hot = 0;
  private any = false;

  constructor(
    pad: PadKind,
    private readonly top = false,
  ) {
    this.tex = texture(
      new THREE.DataTexture(new Uint8Array(2), 1, 1, THREE.RGFormat),
    );
    const p: Node = positionLocal.xz;
    const seen: Node = this.tex.sample(uv());
    const depth = seen.x.mul(4);
    const stir = seen.y;
    // Two sheets of ripples that cross.
    const lumps = (at: Node) => bakedNoise(at.mod(NOISE_PERIOD));
    const waves = (at: Node): Node =>
      lumps(at.mul(1.9).add(vec2(time.mul(0.9), time.mul(-0.5)))).add(
        lumps(at.mul(2.7).add(vec2(time.mul(-0.6), time.mul(1.1)))),
      );
    const w: Node = waves(p).toVar();
    const slope = vec2(
      waves(p.add(vec2(0.12, 0))).sub(w),
      waves(p.add(vec2(0, 0.12))).sub(w),
    ).mul(stir.mul(0.5).add(0.06));
    // (its edge is ragged, not the cells')
    const d = depth.add(lumps(p.mul(1.3)).sub(0.5).mul(depth.min(0.5)));
    const film = smoothstep(0.02, 0.2, d);
    const pool = smoothstep(0.25, 1.1, d);
    const foam = smoothstep(1.02, 1.4, w).mul(stir).mul(film).mul(0.6);
    const rim = pool.mul(pool.oneMinus()).mul(0.5);
    // Lit, though it has no color of its own: the flame, the floodlights and the sun glint in it.
    const mat = new THREE.MeshPhysicalNodeMaterial({
      color: 0,
      metalness: 0,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    // What it adds to the light, and in alpha how much it darkens what is under it.
    mat.emissiveNode = (vec3(0.21, 0.27, 0.3) as Node)
      .mul(pool.mul(0.6).add(rim))
      .add((vec3(0.72, 0.88, 1) as Node).mul(foam))
      .mul(this.light)
      .add(skyIn(slope, pool.mul(0.85).add(film.mul(0.15))));
    mat.opacityNode = mix(film.mul(0.34), float(0.5), pool).add(foam.mul(0.4));
    mat.normalNode = transformNormalToView(
      vec3(slope.x.mul(-TIPS), 1, slope.y.mul(-TIPS)).normalize(),
    );
    mat.roughnessNode = mix(float(0.4), float(0.14), pool);
    mat.specularIntensityNode = pool.mul(0.8).add(film.mul(0.2));
    mat.blending = THREE.CustomBlending;
    mat.blendSrc = THREE.OneFactor;
    mat.blendDst = THREE.OneMinusSrcAlphaFactor;
    mat.blendSrcAlpha = THREE.ZeroFactor;
    mat.blendDstAlpha = THREE.OneFactor;
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.lie(pad);
  }
  /** What glints in it: these and no others, as every light more is work in each wet pixel. */
  glints(by: THREE.Light[]) {
    (this.mesh.material as THREE.MeshPhysicalNodeMaterial).lightsNode =
      lights(by);
  }
  /** Some of it is left. */
  get wet() {
    return this.any;
  }
  clear() {
    this.deep.fill(0);
    this.stir.fill(0);
    this.any = this.mesh.visible = false;
    this.hot = 0;
  }

  /** On this pad. */
  lie(pad: PadKind) {
    if (pad === this.pad) return;
    this.pad = pad;
    this.clear();
    const f = (this.floor = floorOf(pad, this.top));
    if (!f) return;
    const nx = (this.nx = Math.ceil((f.x[1] - f.x[0]) / f.cell));
    const nz = (this.nz = Math.ceil((f.z[1] - f.z[0]) / f.cell));
    this.deep = new Float32Array(nx * nz);
    this.stir = new Float32Array(nx * nz);
    this.moved = new Float32Array(nx * nz);
    this.bed = new Float32Array(nx * nz);
    this.data = new Uint8Array(nx * nz * 2);
    const pos: number[] = [];
    const uvs: number[] = [];
    this.corner = new Int32Array(nx * nz).fill(-1);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const [x, z] = middle(f, i, j);
        const here = f.at(x, z);
        if (!here) {
          this.bed[j * nx + i] = GONE;
          continue;
        }
        const { y, run } = here;
        this.bed[j * nx + i] = (y - run) / DEEP + hollow(x, z) * 1.1;
        // Each cell its own square, or the edge of the deck would be a slope of water: as high as its neighbours only where
        // the ground is one piece there.
        const at = pos.length / 3;
        for (const [a, b] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          const [cx, cz] = [
            f.x[0] + (i + a) * f.cell,
            f.z[0] + (j + b) * f.cell,
          ];
          const there = f.at(cx, cz)?.y ?? y;
          pos.push(
            cx,
            (Math.abs(there - y) < f.cell * 2 ? there : y) + 0.04,
            cz,
          );
          uvs.push((i + a) / nx, (j + b) / nz);
        }
        this.corner[j * nx + i] = at;
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    this.index = new THREE.BufferAttribute(new Uint32Array(nx * nz * 6), 1);
    this.index.setUsage(THREE.DynamicDrawUsage);
    geo.setIndex(this.index);
    geo.setDrawRange(0, 0);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geo;
    this.tex.value.dispose();
    const tex = new THREE.DataTexture(this.data, nx, nz, THREE.RGFormat);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    this.tex.value = tex;
    this.clear();
  }
  /** A drop lands at x, z. */
  land(x: number, z: number) {
    const { floor: f, nx, nz } = this;
    if (!f) return;
    const i = Math.floor((x - f.x[0]) / f.cell);
    const j = Math.floor((z - f.z[0]) / f.cell);
    if (i < 1 || j < 1 || i >= nx - 1 || j >= nz - 1) return;
    const k = j * nx + i;
    // (over the cells about it, or it is seen to land in squares)
    for (const [o, part] of [
      [0, 0.4],
      [1, 0.15],
      [-1, 0.15],
      [nx, 0.15],
      [-nx, 0.15],
    ]) {
      this.deep[k + o] = Math.min(
        4,
        this.deep[k + o] + (DROP * part * 0.25) / (f.cell * f.cell),
      );
      this.stir[k + o] = Math.min(1, this.stir[k + o] + part);
    }
    this.any = true;
  }

  /** The ground under it, gone s of the world's time on. */
  cool(gone: number, fire: number) {
    this.hot = fire ? 1 : Math.max(0, this.hot - gone / HOT);
  }
  /**
   * dt s of the picture; gone: s of the world's time (it dries by that); dry: how fast this weather dries it, 1 a mild
   * day; fire: how hard the engines blow (0: not); near: how much of the fire reaches x, z, 0..1; steam: some of it boils off there.
   */
  update(
    dt: number,
    gone: number,
    dry: number,
    fire: number,
    light: number,
    near: (x: number, z: number) => number,
    steam: (x: number, y: number, z: number) => void,
  ) {
    this.cool(gone, fire);
    const { floor } = this;
    if (!this.any || !floor) return;
    this.light.value = Math.max(0.2, light);
    this.acc = Math.min(this.acc + dt, 3 * TICK);
    while (this.acc >= TICK) {
      this.acc -= TICK;
      this.run();
    }
    const { nx, nz, deep, stir, data } = this;
    const less = DRIES * dry * gone;
    const boil = BOILS * this.hot * this.hot * Math.max(1, Math.sqrt(fire));
    const calm = Math.exp(-1.6 * gone);
    let any = false;
    for (let j = 0, k = 0; j < nz; j++)
      for (let i = 0; i < nx; i++, k++) {
        let d = deep[k];
        if (d > 0) {
          d -= less;
          if (boil) {
            const [x, z] = middle(floor, i, j);
            const much = boil * near(x, z);
            if (d > 0.1 && Math.random() < 0.05 * much * dt)
              steam(x, floor.at(x, z)?.y ?? 0, z);
            d -= much * gone;
          }
          deep[k] = d = Math.max(0, d);
          any ||= d > 0.02;
        }
        stir[k] *= calm;
        data[k * 2] = Math.min(255, d * 63.75);
        data[k * 2 + 1] = stir[k] * 255;
      }
    if (!any) this.clear();
    this.any = this.mesh.visible = any;
    this.tex.value.needsUpdate = true;
    if (any) this.outline();
  }

  /** Which squares are to be drawn. */
  private outline() {
    const { nx, nz, deep, corner, index } = this;
    const to = index.array;
    let n = 0;
    for (let j = 1; j < nz - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        const at = corner[k];
        // (the picture of it is smoothed, and so reaches over the edge of its cells)
        if (
          at < 0 ||
          Math.max(
            deep[k],
            deep[k - 1],
            deep[k + 1],
            deep[k - nx],
            deep[k + nx],
            deep[k - nx - 1],
            deep[k - nx + 1],
            deep[k + nx - 1],
            deep[k + nx + 1],
          ) < 0.015
        )
          continue;
        to[n++] = at;
        to[n++] = at + 2;
        to[n++] = at + 1;
        to[n++] = at;
        to[n++] = at + 3;
        to[n++] = at + 2;
      }
    index.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, n);
  }

  /** One step of it running downhill: to each lower neighbour a share of what stands higher. What reaches the rim is gone. */
  private run() {
    const { nx, nz, deep, bed, moved } = this;
    moved.fill(0);
    for (let j = 1; j < nz - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        const d = deep[k];
        if (d < 0.03) continue; // (what only wets it stays)
        const h = bed[k] + d;
        for (const o of [1, -1, nx, -nx]) {
          const fall = h - bed[k + o] - deep[k + o];
          if (fall <= 0) continue;
          const q = 0.08 * Math.min(d, fall);
          moved[k] -= q;
          moved[k + o] += q;
        }
      }
    for (let k = 0; k < deep.length; k++)
      deep[k] =
        bed[k] === GONE ? 0 : Math.max(0, Math.min(4, deep[k] + moved[k]));
    for (let i = 0; i < nx; i++) deep[i] = deep[(nz - 1) * nx + i] = 0;
    for (let j = 0; j < nz; j++) deep[j * nx] = deep[j * nx + nx - 1] = 0;
  }
}
