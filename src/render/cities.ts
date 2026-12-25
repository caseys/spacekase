import * as THREE from "three/webgpu";
import {
  color,
  exp,
  float,
  floor,
  fract,
  fwidth,
  hash,
  instanceIndex,
  attribute,
  mix,
  modelViewMatrix,
  mx_noise_float,
  normalGeometry,
  positionGeometry,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  step,
  time,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { fixedToWorld } from "../sim/axis";
import { BODIES, TELLUS } from "../sim/bodies";
import { cities, City } from "../terrain/height";
import { PLOT, ROAD, givesWay, type CityLayout } from "../terrain/cityLayout";
import { towns } from "../terrain/towns";
import type { Vec3 } from "../sim/vec";
import { add, dot, len, sub } from "../sim/vec";
import { fxMaterial } from "./fx";
import { plotLook } from "./cityPlots";
import { pixelSize } from "./groundNoise";
import { Q } from "../quality";
import { DRAWN, sparks } from "./nightLights";
import { oneOf, room } from "./rooms";
import { groundLit } from "./sharedLights";
import { SNOW, SNOW_COLOR } from "./snowfall";
import { SUN_DIR } from "./terrain";
import { treeShade } from "./treeShadow";
import { uniform } from "three/tsl";

/**
 * Tellus's cities up close: one instanced box mesh for the buildings and one for the streets, built lazily for the
 * nearest city when the camera comes within `SHOW` metres, hidden otherwise. Windows are procedural in the shader (a
 * grid per facade, each pane lit or not by a hash) and light up when the sun is below the city's horizon. Everything
 * lives in a local frame on the city's levelled ground, so float32 stays accurate. From orbit the terrain shader's
 * night-lights take over (terrain.ts).
 */
const SHOW = 26_000;
/** The same for a small town: no other is nearer to it than 26 km. */
const SHOW_TOWN = 26_000;
/** m: from here on a place is drawn flat, and a big city, for its towers. */
const FLAT = 9_000;
const FLAT_BIG = 15_000;
const MIN_CAP = 2_048;

/** A box a metre each way, its base at 0, with a roof of two slopes along z. The ridge is at 2: the shader puts it where it belongs. */
function houseShape(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const face = (n: number[], ...p: number[][]) => {
    for (let i = 2; i < p.length; i++) {
      pos.push(...p[0], ...p[i - 1], ...p[i]);
      nor.push(...n, ...n, ...n);
    }
  };
  const h = 0.5;
  const at = (x: number, y: number, z: number) => [x * h, y, z * h];
  for (const s of [1, -1]) {
    // Two long walls, two with a gable, two slopes.
    face([s, 0, 0], at(s, 0, s), at(s, 0, -s), at(s, 1, -s), at(s, 1, s));
    face(
      [0, 0, s],
      at(-s, 0, s),
      at(s, 0, s),
      at(s, 1, s),
      at(0, 2, s),
      at(-s, 1, s),
    );
    face([0, 1, 0], at(s, 1, s), at(s, 1, -s), at(0, 2, -s), at(0, 2, s));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/** m: from here up a house has a mast with a red light on it, in a big city and elsewhere. */
const TALL = [70, 21];
/** How flat the sun can stand for a shadow: below this they grow no longer. */
const LOWEST = 0.3;

let worker: Worker | null = null;
function layoutOf(c: City): Promise<CityLayout> {
  worker ??= new Worker(new URL("./cityWorker.ts", import.meta.url), {
    type: "module",
  });
  const w = worker;
  return new Promise((ok) => {
    const hear = (e: MessageEvent<{ seed: number; L: CityLayout }>) => {
      if (e.data.seed !== c.seed) return; // another city's, asked for before
      w.removeEventListener("message", hear);
      ok(e.data.L);
    };
    w.addEventListener("message", hear);
    w.postMessage(c);
  });
}

interface Built {
  city: City;
  group: THREE.Group;
  roads: THREE.InstancedMesh;
  blocks: THREE.InstancedMesh;
  shades: THREE.InstancedMesh;
  lights: THREE.InstancedMesh;
}

class Settled {
  readonly group = new THREE.Group();
  /** The city being built, a slice per frame. */
  private job: { city: City; steps: Generator<void, Built> } | null = null;
  private readonly uUp = uniform(new THREE.Vector3(0, 1, 0));
  /** The way to the sun in the city's own frame. */
  private readonly uSun = uniform(new THREE.Vector3(0, 1, 0));
  /** The camera in the city's own frame, and how its grid is turned (cos, sin). */
  private readonly uEye = uniform(new THREE.Vector3());
  private readonly uTurn = uniform(new THREE.Vector2(1, 0));
  /** From far off lamps and windows are too small to be seen, and the town glows instead, as the ground does from further yet (terrain.ts): 0 near by, 1 there. */
  private readonly uGlow = uniform(0);
  /** 1: its houses aren't drawn, only where they are. */
  private readonly uFlat = uniform(0);
  /** How much of the ground between the lights is left out at night. */
  private readonly uThin = uniform(0);
  /** 1: there are rooms behind the windows. 0: only dark glass, which costs less. */
  readonly uRooms = uniform(1);
  private readonly shade = fxMaterial(
    new THREE.MeshBasicNodeMaterial(),
    "over",
  );
  private readonly beacon = new THREE.MeshBasicNodeMaterial();
  private readonly tip = new THREE.OctahedronGeometry(0.9);
  private readonly bMat: THREE.MeshStandardNodeMaterial;
  private readonly rMat: THREE.MeshStandardNodeMaterial;
  private readonly box: THREE.BufferGeometry;
  private readonly house: THREE.BufferGeometry;
  private active: Built | null = null;
  private readonly R = BODIES[0].radius;

  /** which: of these only the nearest is there, from show m on. */
  constructor(
    private readonly which: () => City[],
    private readonly show: number,
    private readonly drawn: (typeof DRAWN)[number],
  ) {
    this.group.visible = false;
    this.box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.house = houseShape();
    // Night factor: the sun below the horizon at the city (its up vector is a uniform, set for the shown city).
    const night: any = smoothstep(0.03, -0.1, SUN_DIR.dot(this.uUp));
    // Buildings: per-instance (width, depth, height, seed) give the facade grid and the tint.
    this.bMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.85,
      metalness: 0.05,
      flatShading: true, // a roof's slope is made in the shader
    });
    this.rMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
    this.night = night;
    this.finish();
  }

  private night: any;

  /** Yields between slices of work: a city is some 5,000 buildings, a hitch if placed in one go. */
  private *build(c: City): Generator<void, Built> {
    const got: { L?: CityLayout } = {};
    void layoutOf(c).then((x) => (got.L = x));
    while (!got.L) yield;
    const L = got.L;
    const group = new THREE.Group();
    // Blocks
    const nB = L.nBuildings;
    const tall: number[] = [];
    for (let o = 0; o < nB * 6; o += 6)
      if (L.buildings[o + 4] > TALL[c.major ? 0 : 1]) tall.push(o);
    // (A mast is a house too thin for windows.)
    const blocks = this.instanced(this.bMat, nB + tall.length, this.house);
    const dims = blocks.geometry.attributes.dims.array as Float32Array;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const ang = (c.seed % 6283) / 1000;
    // Upright on a round world: 3 km from the middle the ground is 3.5 m lower. (x east, z north; y up; the grid is turned)
    const Y = new THREE.Vector3(0, 1, 0);
    const up = new THREE.Vector3();
    const tilt = new THREE.Quaternion();
    const stand = (x: number, y: number, z: number, turn: number) => {
      p.set(x, y - (x * x + z * z) / (2 * this.R), z);
      tilt.setFromUnitVectors(Y, up.set(x / this.R, 1, z / this.R).normalize());
      q.setFromAxisAngle(Y, turn).premultiply(tilt);
    };
    for (let i = 0; i < nB; i++) {
      if (i && i % 4_000 === 0) yield;
      const o = i * 6;
      stand(L.buildings[o], 0, L.buildings[o + 1], -ang);
      s.set(L.buildings[o + 2], L.buildings[o + 4], L.buildings[o + 3]);
      m.compose(p, q, s);
      blocks.setMatrixAt(i, m);
      dims.set(
        [
          L.buildings[o + 2],
          L.buildings[o + 4],
          L.buildings[o + 3],
          L.buildings[o + 5],
        ],
        i * 4,
      );
    }
    // How far out the houses go and how high, m, with their roofs and masts.
    let wide = 0;
    let top = 0;
    for (let o = 0; o < nB * 6; o += 6) {
      const [x, z, w, d, h] = L.buildings.subarray(o, o + 5);
      wide = Math.max(wide, Math.hypot(x, z) + (w + d) / 2);
      top = Math.max(top, h + 0.38 * w);
    }
    const lights = this.instanced(this.beacon, tall.length, this.tip);
    tall.forEach((o, i) => {
      const [x, z, , , h, seed] = L.buildings.subarray(o, o + 6);
      const mast = h * (0.12 + 0.2 * seed);
      top = Math.max(top, h + mast);
      stand(x, h, z, -ang);
      m.compose(p, q, s.set(0.5, mast, 0.5));
      blocks.setMatrixAt(nB + i, m);
      dims.set([0.5, mast, 0.5, seed], (nB + i) * 4);
      stand(x, h + mast, z, 0);
      lights.setMatrixAt(i, m.compose(p, q, s.set(1, 1, 1)));
    });
    // Their shadows are the same houses, laid flat.
    const shades = new THREE.InstancedMesh(
      blocks.geometry,
      this.shade,
      blocks.instanceMatrix.count,
    );
    shades.instanceMatrix = blocks.instanceMatrix;
    shades.count = blocks.count;
    // Roads, and the blocks between them: the same boxes, told apart by a width of 0.
    const nR = L.nRoads;
    const nP = L.plots.length / PLOT;
    const roads = this.instanced(this.rMat, nR + nP);
    const lane = roads.geometry.attributes.dims.array as Float32Array;
    let out = 0;
    for (let i = 0; i < nR; i++) {
      const o = i * ROAD;
      // (A parkway lies on top of the streets it crosses.)
      const y = 0.25 + 0.08 * L.roads[o + 7];
      stand(L.roads[o], y, L.roads[o + 1], -L.roads[o + 4]);
      s.set(L.roads[o + 2], 0.12, L.roads[o + 3]);
      out = Math.max(out, Math.hypot(p.x, p.z) + (s.x + s.z) / 2);
      m.compose(p, q, s);
      roads.setMatrixAt(i, m);
      lane.set(
        [L.roads[o + 2], L.roads[o + 5], L.roads[o + 3], L.roads[o + 6]],
        i * 4,
      );
    }
    for (let i = 0; i < nP; i++) {
      const [x, z, w, d, kind] = L.plots.subarray(i * PLOT, (i + 1) * PLOT);
      stand(x, 0.14, z, -ang);
      s.set(w, 0.12, d);
      out = Math.max(out, Math.hypot(x, z) + (w + d) / 2);
      m.compose(p, q, s);
      roads.setMatrixAt(nR + i, m);
      lane.set([w, kind, 0, d], (nR + i) * 4);
    }
    // None is drawn while the city is out of sight. (By hand: the shader lowers the roofs, lays the shadows down as far
    // off as the lowest sun throws them, and swells the beacons to 22 m.)
    const within = (m: THREE.InstancedMesh, r: number) => {
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), r + 50);
      m.frustumCulled = true;
    };
    within(blocks, wide + top);
    within(lights, wide + top);
    within(shades, wide + top / LOWEST);
    within(roads, out);
    group.add(blocks, roads, shades, lights);
    this.group.add(group);
    group.visible = false;
    return { city: c, group, roads, blocks, shades, lights };
  }

  /**
   * n boxes with room for at least MIN_CAP: three switches to a different shader for small counts, so every
   * city (and the warm-up) shares the same two pipelines.
   */
  private instanced(mat: THREE.Material, n: number, shape = this.box) {
    const cap = Math.max(MIN_CAP, n);
    const geo = shape.clone();
    geo.setAttribute(
      "dims",
      new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4),
    );
    const m = new THREE.InstancedMesh(geo, mat, cap);
    m.count = n;
    m.frustumCulled = false; // (the warm-up's must be drawn wherever they are)
    return m;
  }

  /** For the loading screen's warm-up frame: one tiny box per material, so the first city compiles nothing in flight. */
  warm(): THREE.Object3D {
    const g = new THREE.Group();
    g.add(
      this.instanced(this.bMat, 1, this.house),
      this.instanced(this.rMat, 1),
      this.instanced(this.shade, 1, this.house),
      this.instanced(this.beacon, 1, this.tip),
    );
    return g;
  }

  private drop(b: Built) {
    this.group.remove(b.group);
    for (const m of [b.blocks, b.roads, b.shades, b.lights]) {
      m.geometry.dispose();
      m.dispose();
    }
  }

  /** The two materials' shader graphs. */
  private finish() {
    const dims: any = attribute("dims", "vec4"); // per-mesh (an instanced buffer on each city's geometry)
    const size = vec3(dims.x, dims.y, dims.z);
    // A low house has a pitched roof: its ridge, the points over 1, is lifted.
    const low: any = step(dims.y, 13).mul(step(float(0.12), dims.w));
    const ridge = step(float(1.5), positionGeometry.y);
    // (By now each box is where it stands: the ridge is twice as high as the walls.)
    const lift = low.mul(0.38).mul(dims.x).sub(dims.y).mul(ridge);
    this.bMat.positionNode = positionLocal.add(vec3(0, lift, 0));
    // Metres from the box's base centre, its roof as it is and not as it was made.
    const m = varying(positionGeometry.mul(size).add(vec3(0, lift, 0)));
    const n = normalGeometry;
    const side = step(float(0.5), n.y.abs().oneMinus()); // walls only
    const u = mix(m.x, m.z, step(float(0.5), n.x.abs())); // along the wall
    const seed = floor(dims.w.mul(1000).add(0.5)); // (whole, or what little it varies over a wall cuts windows in two)
    // Each house has one of five patterns of windows, in one of four sizes: single, in bands, narrow and tall, all
    // glass, in pairs. (Low ones: single, narrow or in pairs.) For each: a bay's width and a floor's height in m, then
    // how much of the bay is window, and from where to where up the floor.
    const single = [vec2(3.2, 3.6), vec3(0.6, 0.25, 0.75)];
    const bands = [vec2(6.4, 3.6), vec3(0.97, 0.32, 0.74)];
    const narrow = [vec2(2.1, 3.9), vec3(0.42, 0.14, 0.84)];
    const glazed = [vec2(2.5, 3.4), vec3(0.76, 0.16, 0.86)];
    const pairs = [vec2(4.8, 3.5), vec3(0.74, 0.28, 0.8)];
    const kind = hash(seed.add(11));
    const look = (i: 0 | 1): any =>
      mix(
        oneOf(kind, single[i], bands[i], narrow[i], glazed[i], pairs[i]),
        oneOf(kind, single[i], narrow[i], pairs[i]),
        low,
      );
    const bay = look(0).mul(
      mix(
        oneOf(
          hash(seed.add(17)),
          float(0.75),
          float(1),
          float(1.3),
          float(1.7),
        ),
        oneOf(hash(seed.add(17)), float(0.75), float(0.95)),
        low,
      ),
    );
    const frame = look(1);
    const inPairs = mix(step(0.8, kind), step(2 / 3, kind), low);
    // As many as fit, so that none is cut at a corner.
    const wide: any = mix(dims.x, dims.z, step(float(0.5), n.x.abs()));
    const many = floor(vec2(wide, dims.y).div(bay).add(0.5)).max(1);
    const grid: any = vec2(u.div(wide).add(0.5), m.y.div(dims.y)).mul(many);
    const face = floor(n.x.mul(2).add(n.z).add(3.5)).mul(101); // each wall has its own
    const cell = floor(grid).add(vec2(face, 0));
    const inBay: any = fract(grid);
    const off = inBay.x.sub(0.5).abs();
    const any1 = hash(cell.x.mul(7.31).add(cell.y.mul(13.7)).add(seed));
    // (In some houses nearly everybody is up, in others hardly anybody.)
    const lit = step(hash(seed.add(23)).mul(0.5).add(0.2), any1);
    const pane = step(off, frame.x.mul(0.5))
      .mul(step(inPairs.mul(0.05), off))
      .mul(step(frame.y, inBay.y))
      .mul(step(inBay.y, frame.z))
      .mul(step(m.y, dims.y))
      .mul(step(float(2), wide)); // not on a mast
    const pick = hash(seed.add(5));
    const tint = mix(
      mix(
        mix(color(0xc9c2b4), color(0x9a8576), step(float(0.3), pick)),
        color(0x8c949e),
        step(float(0.55), pick),
      ),
      color(0xd9dde0),
      step(float(0.8), pick),
    );
    // Walls of low houses are painted; their roofs are tile, slate or thatch.
    const other: any = fract(seed.mul(0.37));
    const paint = mix(
      mix(
        mix(color(0xf1e6cf), color(0xe9b79a), step(float(0.35), other)),
        color(0x9fc0c8),
        step(float(0.6), other),
      ),
      color(0xe8d27c),
      step(float(0.82), other),
    );
    const which = hash(seed.add(31));
    const tiles = oneOf(
      which,
      color(0xa8503a),
      color(0x4f5f70),
      color(0x6b6e70),
      color(0x7d4436),
      color(0xb08a4e),
      color(0x55604f),
    );
    // Flat ones are mostly a gray: tar, gravel, concrete; a few are copper gone green, brick or sand.
    const flat = oneOf(
      which,
      color(0x3b3d40),
      color(0x5a5f66),
      color(0x7b7d7e),
      color(0x989a98),
      color(0x4c4a48),
      color(0x6a6258),
      color(0x5f8073),
      color(0x84503f),
      color(0xa3926f),
    );
    const wall = mix(tint, paint, low);
    const roof = mix(
      wall,
      mix(flat, tiles, low).mul(
        oneOf(
          hash(seed.add(37)),
          float(0.35),
          float(0.45),
          float(0.6),
          float(1),
        ),
      ),
      step(float(0.5), n.y),
    );
    const up = step(float(0.5), n.y);
    // By day the panes are dark, and too far off to be told apart they tint the wall.
    const near = smoothstep(0.8, 0.3, fwidth(grid.x).max(fwidth(grid.y)));
    const share = frame.x.mul(frame.z.sub(frame.y)).mul(step(float(2), wide));
    const glass = mix(share, pane, near).mul(side);
    const one: any = hash(
      cell.x.mul(3.17).add(cell.y.mul(29.3)).add(seed.mul(1.7)),
    );
    const p: any = positionLocal.sub(this.uEye);
    const turn: any = this.uTurn;
    const px = p.x.mul(turn.x).add(p.z.mul(turn.y));
    const pz = p.z.mul(turn.x).sub(p.x.mul(turn.y));
    const onX = step(float(0.5), n.x.abs());
    const size2 = vec2(wide, dims.y).div(many);
    const behind = room({
      on: this.uRooms
        .mul(side)
        .mul(near)
        .mul(step(off, frame.x.mul(0.5)))
        .greaterThan(0.01),
      at: inBay.mul(size2),
      size: size2,
      look: vec3(mix(px, pz, onX), p.y, px.mul(n.x).add(pz.mul(n.z)).negate()),
      pane: vec2(
        inBay.x.sub(0.5).div(frame.x).add(0.5),
        inBay.y.sub(frame.y).div(frame.z.sub(frame.y)),
      ),
      blur: fwidth(grid.x).max(fwidth(grid.y)),
      own: one,
      plain: vec3(0.09, 0.12, 0.15),
    });
    this.bMat.colorNode = mix(
      mix(
        roof.mul(float(0.75).add(positionGeometry.y.min(1).mul(0.35))),
        mix(vec3(0.09, 0.12, 0.15), behind.xyz, near),
        glass.mul(0.9),
      ),
      SNOW_COLOR,
      up.mul(SNOW).mul(which.mul(7).fract().mul(0.16).add(0.02)), // (more has blown off one than off another)
    );
    // At night each house has a light of its own, from amber to a cold white; here and there a window has another, as
    // where somebody is watching something; and the taller ones have shops below.
    const own = mix(
      mix(vec3(1.0, 0.66, 0.4), vec3(1.0, 0.74, 0.48), step(0.3, other)),
      mix(vec3(1.0, 0.86, 0.68), vec3(0.85, 0.92, 1.0), step(0.85, other)),
      step(0.62, other),
    );
    const odd = mix(
      mix(vec3(0.25, 0.42, 1.0), vec3(1.0, 0.3, 0.4), step(0.991, one)),
      vec3(0.25, 0.75, 0.6),
      step(0.997, one),
    );
    const neon = mix(
      mix(vec3(0.02, 0.8, 0.7), vec3(1.0, 0.05, 0.4), step(0.35, other)),
      vec3(1.0, 0.25, 0.02),
      step(0.7, other),
    );
    const shop = step(cell.y, 0.5).mul(low.oneMinus()).mul(step(0.45, pick));
    const glow = mix(own, odd.mul(0.4), step(0.988, one)).mul(
      lit.mul(one.mul(0.35).add(0.15)).mul(behind.w.mul(1.4)),
    );
    // By day a few have their lamps on, which hardly shows.
    const lamp = vec3(1.0, 0.82, 0.6).mul(step(0.88, any1)).mul(0.16);
    this.bMat.emissiveNode = mix(
      lamp.mul(near).mul(behind.w),
      mix(glow, neon.mul(0.22), shop),
      this.night,
    )
      .mul(pane)
      .mul(side)
      .add(this.glow(float(0.62)));
    this.shadows(lift);
    this.beacons();
    groundLit(this.bMat);
    this.street();
    groundLit(this.rMat);
  }

  /**
   * A house's shadow: the same house with every point put down on the ground, away from the sun. Of a thing without dents
   * the sides that face the sun cover its shadow once, and the others once more: so only the first are drawn.
   */
  private shadows(lift: any) {
    const at: any = positionLocal.add(vec3(0, lift, 0));
    const R2 = 2 * this.R;
    const ground = (p: any) => p.x.mul(p.x).add(p.z.mul(p.z)).div(-R2);
    const sun: any = this.uSun;
    const go = at.y.sub(ground(at)).max(0).div(sun.y.max(LOWEST));
    const to: any = at.sub(sun.mul(go));
    this.shade.positionNode = vec3(to.x, ground(to).add(0.45), to.z);
    this.shade.colorNode = vec3(0.01, 0.015, 0.035);
    this.shade.opacityNode = smoothstep(0.02, 0.22, sun.y).mul(0.5);
  }

  /** The red lights on the masts: they swell and fade, not all at once, and are never too small to be seen. */
  private beacons() {
    const at = modelViewMatrix.mul(vec4(positionLocal, 1)).xyz;
    const more = at.length().div(450).clamp(1, 24).sub(1);
    this.beacon.positionNode = positionLocal.add(positionGeometry.mul(more));
    const turn = time.mul(2.1).add(float(instanceIndex).mul(2.4));
    const on = smoothstep(0.1, 0.9, sin(turn)).mul(0.9).add(0.1);
    this.beacon.colorNode = mix(
      vec3(0.35, 0.02, 0.02),
      vec3(1.4, 0.02, 0.01).mul(on),
      this.night,
    );
  }

  /** The streets: tarmac with a line down the middle, pavements, crossings at every junction, and lamps that light them at night. */
  private street() {
    const dims: any = attribute("dims", "vec4"); // length, how far along its middle is, width, junction to junction (m)
    const s = dims.y.add(positionGeometry.x.mul(dims.x));
    const u: any = positionGeometry.z.mul(dims.z).abs();
    const half = dims.z.mul(0.5);
    const walk = dims.z.mul(0.18);
    const kerb = half.sub(walk);
    // m to the middle of the nearest junction: there the streets are one, and both paint the same.
    const j = fract(s.div(dims.w)).sub(0.5).abs().mul(dims.w);
    const soft: any = fwidth(s).max(fwidth(u)).max(0.02);
    const over = (x: any, at: any) =>
      smoothstep(soft.negate(), soft, x.sub(at)); // 1 past it
    const pavement = over(u, kerb).mul(over(j, kerb));
    const bars = over(fract(u.div(1.3)).mul(1.3), 0.65);
    const crossing = over(j, half.add(0.6))
      .mul(over(j, half.add(3.2)).oneMinus())
      .mul(bars)
      .mul(over(u, kerb.sub(0.3)).oneMinus());
    const middle = over(u, 0.1)
      .oneMinus()
      .mul(over(j, half.add(5)))
      .mul(step(fract(s.div(8)), 0.45));
    // Too far off to tell them apart: none of it, or it would shimmer.
    const near = smoothstep(1.2, 0.3, soft);
    const paint = crossing.max(middle).mul(near);
    const worn = mx_noise_float(vec3(s.mul(0.11), u.mul(0.4), dims.y)).mul(
      0.12,
    );
    const tar = mix(vec3(0.05, 0.052, 0.057), vec3(0.5, 0.49, 0.44), paint);
    const c = mix(tar, vec3(0.3, 0.29, 0.27), pavement.mul(near)).mul(
      worn.add(1),
    );
    // Not a street but the block between them.
    const plot = step(dims.z, 0.5);
    const gx: any = positionGeometry.x.mul(dims.x);
    const gz: any = positionGeometry.z.mul(dims.w);
    const laid = plotLook(
      dims.y,
      vec2(gx, gz),
      vec2(dims.x, dims.w),
      near,
      fwidth(gx).max(fwidth(gz)).max(0.02),
    );
    // Roofs, as they look from too far off to make out the houses.
    const tile = hash(
      floor(gx.div(13))
        .add(floor(gz.div(13)).mul(37))
        .add(float(instanceIndex).mul(11))
        .add(5000),
    );
    const built = this.uFlat.mul(step(dims.y, 1.5));
    const roofs = oneOf(
      tile,
      vec3(0.2, 0.1, 0.08),
      vec3(0.07, 0.08, 0.1),
      vec3(0.16, 0.17, 0.17),
      vec3(0.24, 0.2, 0.15),
      vec3(0.12, 0.17, 0.13),
    );
    this.rMat.roughnessNode = mix(float(0.95), laid.rough, plot);
    this.rMat.colorNode = mix(
      mix(c, mix(laid.color, roofs, built), plot).mul(treeShade(positionWorld)),
      SNOW_COLOR,
      mix(
        pavement.mul(0.35).add(0.08),
        mix(laid.dry, float(0.12), built),
        plot,
      ).mul(SNOW), // the streets are cleared
    );
    const post = fract(s.div(26)).sub(0.5).mul(26);
    const pool = exp(
      post
        .mul(post)
        .add(u.sub(kerb).mul(u.sub(kerb)))
        .div(-70),
    );
    // Streets, blocks with houses, parking lots, and what is dark.
    const lamps: any = this.glow(
      mix(
        float(0.8),
        mix(
          float(0.62),
          mix(float(0.06), float(0.3), step(dims.y.sub(4).abs(), 0.5)),
          step(1.5, dims.y),
        ),
        plot,
      ),
    ).toVar();
    // At night from some way off only the lights are drawn, or the town would be a dark patch on the ground.
    const here: any = floor(positionLocal.div(17));
    const crumb: any = hash(here.x.add(here.z.mul(131)).add(9000));
    this.rMat.maskNode = crumb
      .greaterThanEqual(this.night.mul(this.uThin))
      .or(lamps.x.greaterThan(0.2));
    this.rMat.emissiveNode = vec3(1.0, 0.72, 0.4)
      .mul(this.night)
      .mul(mix(vec3(0.1), c.mul(pool).mul(1.6), near))
      .mul(this.uGlow.mul(-0.6).add(1))
      .mul(plot.oneMinus())
      .add(lamps);
  }

  /** From the middle distance: points of light, the same on a roof as on the ground below it. share: how many. */
  private glow(share: any) {
    // (Fewer while they're still far apart on the screen: they are not to run together.)
    const lit = share.mul(this.uThin.mul(0.6).add(0.4));
    const at = vec3(positionLocal.x, 0, positionLocal.z);
    return sparks(at, lit, pixelSize(), 16, true)
      .mul(this.uThin.mul(1.3).add(1))
      .add(vec3(1, 0.55, 0.24).mul(lit).mul(0.06))
      .mul(this.uGlow)
      .mul(this.night);
  }

  /**
   * camPlanet: the camera in Tellus's planet-fixed frame; bodyRel: Tellus's centre relative to the render origin;
   * spin: its rotation about Y. Shows the nearest city within range, with rooms behind its windows or without.
   */
  update(
    camPlanet: Vec3,
    bodyRel: Vec3,
    spin: number,
    visible: boolean,
    rooms = true,
  ) {
    const q = Q();
    this.uRooms.value = rooms && q.rooms ? 1 : 0;
    let best: City | null = null;
    let bd = this.show;
    if (visible) {
      for (const c of this.which()) {
        const centre: Vec3 = [
          c.dir[0] * (this.R + c.h),
          c.dir[1] * (this.R + c.h),
          c.dir[2] * (this.R + c.h),
        ];
        const d = len(sub(camPlanet, centre));
        if (d < bd && !givesWay(c)) {
          bd = d;
          best = c;
        }
      }
    }
    // Out of range: hidden, but kept, so circling at the edge doesn't rebuild it. Only one city is ever held.
    this.drawn.much.value = 0;
    if (!best) {
      this.group.visible = false;
      return;
    }
    if (this.active?.city !== best) {
      if (this.active) {
        this.drop(this.active);
        this.active = null;
      }
      if (this.job?.city !== best)
        this.job = { city: best, steps: this.build(best) };
      const step = this.job.steps.next();
      if (!step.done) {
        this.group.visible = false;
        return;
      }
      this.active = step.value;
      this.job = null;
    }
    // Near by: houses. From the middle distance: flat, with the colors of their roofs, and points of light at night.
    const far = THREE.MathUtils.smoothstep(bd, 1_500, FLAT * q.cityNear * 0.8);
    this.uGlow.value = far;
    const edge = (best.major ? FLAT_BIG : FLAT) * q.cityNear;
    const flat = bd > edge;
    this.uThin.value = THREE.MathUtils.smoothstep(bd, edge, edge * 1.5) * 1.01;
    this.uFlat.value = flat ? 1 : 0;
    this.drawn.dir.value.set(...best.dir);
    this.drawn.r.value = best.r;
    this.drawn.much.value =
      1 - THREE.MathUtils.smoothstep(bd, this.show * 0.88, this.show);
    const b = this.active;
    b.group.visible = true;
    this.group.visible = true;
    b.blocks.visible = b.lights.visible = !flat;
    b.shades.visible = !flat && q.cityShadows;
    // Local frame on the sphere: y up, x east, z north; then the planet's spin; then the planet's place.
    const up = best.dir;
    let east: Vec3 = [-up[2], 0, up[0]];
    const el = Math.hypot(east[0], east[2]) || 1;
    east = [east[0] / el, 0, east[2] / el];
    const north: Vec3 = [
      up[1] * east[2],
      up[2] * east[0] - up[0] * east[2],
      -up[1] * east[0],
    ];
    // (With the lean of Tellus's axis, where it has one.)
    const e = fixedToWorld(TELLUS, east, spin);
    const u = fixedToWorld(TELLUS, up, spin);
    const nn = fixedToWorld(TELLUS, north, spin);
    const mat = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(...e),
      new THREE.Vector3(...u),
      new THREE.Vector3(...nn),
    );
    const pos = add(
      bodyRel,
      fixedToWorld(
        TELLUS,
        [
          up[0] * (this.R + best.h),
          up[1] * (this.R + best.h),
          up[2] * (this.R + best.h),
        ],
        spin,
      ),
    );
    mat.setPosition(pos[0], pos[1], pos[2]);
    b.group.matrixAutoUpdate = false;
    b.group.matrix.copy(mat);
    b.group.matrixWorldNeedsUpdate = true;
    this.uUp.value.set(u[0], u[1], u[2]);
    const from = sub(camPlanet, [
      up[0] * (this.R + best.h),
      up[1] * (this.R + best.h),
      up[2] * (this.R + best.h),
    ]);
    this.uEye.value.set(dot(from, east), dot(from, up), dot(from, north));
    const ang = (best.seed % 6283) / 1000;
    this.uTurn.value.set(Math.cos(ang), Math.sin(ang));
    const sun = SUN_DIR.value;
    this.uSun.value.set(
      sun.x * e[0] + sun.y * e[1] + sun.z * e[2],
      sun.x * u[0] + sun.y * u[1] + sun.z * u[2],
      sun.x * nn[0] + sun.y * nn[1] + sun.z * nn[2],
    );
  }
}

/** Tellus's cities and its small towns: the nearest of each, so that a town coming near doesn't take a city away. */
export class Cities {
  readonly group = new THREE.Group();
  private readonly layers = [
    new Settled(cities, SHOW, DRAWN[0]),
    new Settled(towns, SHOW_TOWN, DRAWN[1]),
  ];
  constructor() {
    this.group.add(...this.layers.map((l) => l.group));
  }
  update(...a: Parameters<Settled["update"]>) {
    for (const l of this.layers) l.update(...a);
  }
  /** For the loading screen's warm-up frame. */
  warm(): THREE.Object3D {
    const g = new THREE.Group();
    g.add(...this.layers.map((l) => l.warm()));
    return g;
  }
}
