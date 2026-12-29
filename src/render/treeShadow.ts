// Shadows of what grows. All that stands near the camera is drawn from above into a map of the ground, as the outline the sun
// sees of it (farWoods.ts has the pictures), and the ground reads that with a single lookup, so it follows the terrain for
// free. Plants stand still and the sun creeps, so a map is redrawn only when the camera has moved a good way or new tiles have
// arrived, not every frame. There are two, one above the other in one texture: a sharp one close by and a wide one beyond.
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  select,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  positionGeometry,
} from "three/tsl";
import {
  Vec3,
  add,
  cross as vcross,
  dot as vdot,
  len,
  norm,
  scale,
  sub,
} from "../sim/vec";
import { Q } from "../quality";
import { BARE } from "./snowfall";
import { comesLater } from "./ahead";
import type { FarWoods } from "./farWoods";
import { FAR_KINDS } from "../terrain/scatter";
import { fixedToWorld, worldToFixed } from "../sim/axis";
import type { Body } from "../sim/bodies";

type Node = any;

const CAST = new Set<string>(FAR_KINDS);
/** Another kind (a mod's) that stands in for some of these: their shadows do for it. */
export const shadowed = (kind: string) => CAST.add(kind);
/** Does it have a shadow here? (Then none of the sun's own.) */
export const castsHere = (kind: string) => CAST.has(kind);
/** Has a broad-leaved tree of this height dropped its leaves? */
export const leafless = (height: Node): Node =>
  (varying(height.mul(71).fract()) as Node).lessThan(BARE.mul(0.95));
const DARK = 0.55; // how much of the ground's light they take
/** Dots along a map, and how far the two reach, m; and the same on slower computers. */
const LARGE = { size: 2048, reach: [350, 2_200] };
const SMALL = { size: 1024, reach: [200, 1_200] };

const paper = (size: number, plants: boolean) =>
  new THREE.RenderTarget(size, size * 2, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    format: plants ? THREE.RGBAFormat : THREE.RedFormat,
    type: THREE.UnsignedByteType,
    colorSpace: THREE.NoColorSpace,
  });
/** Both maps. For another size it is made anew: one that is resized, WebGL's ground would go on reading as it was. */
let shadeMap = paper(16, false);
const sheet = texture(shadeMap.texture) as Node;
const strength = uniform(0);
/** One of the two, for the ground: scene axes. */
const maps = [0, 1].map(() => ({
  center: uniform(new THREE.Vector3()),
  x: uniform(new THREE.Vector3(1, 0, 0)),
  z: uniform(new THREE.Vector3(0, 0, 1)),
  half: uniform(1),
  pole: uniform(new THREE.Vector2(1, 0)),
}));
/** 1 where plants are shaded too (Q().plantShade). */
const onPlants = uniform(0);

/** Light left on the ground at render-space p, 1 (open) down to ~0.45 under a crown. vertex: read in a vertex shader. */
export function treeShade(p: Node, vertex = false): Node {
  const wide: Node = vertex
    ? float(0)
    : max(length(dFdx(p)), length(dFdy(p))).toVar();
  const of = (i: number) => {
    const m = maps[i];
    const d = p.sub(m.center).toVar();
    const q = vec2(dot(d, m.x), dot(d, m.z)).div(m.half).toVar(); // −1..1 across the map
    // Fades out, never a hard border.
    const there = smoothstep(1, 0.8, max(abs(q.x), abs(q.y))).toVar();
    const read = () =>
      sheet
        .sample(vec2(q.x.mul(0.5).add(0.5), q.y.mul(-0.25).add(0.25 + i / 2)))
        .level(
          vertex
            ? float(0)
            : wide.mul(SIZE.div(2)).div(m.half).max(1).log2().min(6),
        ).r;
    return { d, there, read };
  };
  const [near, far] = [of(0), of(1)];
  const here = smoothstep(
    4000,
    3000,
    abs(dot(far.d, cross(maps[1].x, maps[1].z))),
  );
  const s = Fn(() => {
    const o = float(0).toVar();
    If(near.there.lessThan(1).and(far.there.greaterThan(0)), () => {
      o.assign(far.read().mul(far.there));
    });
    If(near.there.greaterThan(0), () => {
      o.assign(mix(o, near.read(), near.there));
    });
    return o;
  })();
  return float(1).sub(s.mul(here).mul(strength).mul(DARK));
}
/**
 * Light left on a plant, 1 (open) down, by the shadows of others that stand nearer the sun: where a dot of it would throw its
 * own, there is one of theirs. p: the dot, root: the plant's foot (render space, both from the corners).
 */
export function plantShade(p: Node, root: Node): Node {
  const of = (i: number) => {
    const m = maps[i];
    const up = cross(m.x, m.z).negate();
    const flat = (v: Node) => vec2(dot(v, m.x), dot(v, m.z));
    const foot = flat(root.sub(m.center));
    const q: Node = flat(p.sub(m.center)).add(
      (m.pole as Node).mul(dot(p.sub(root), up)),
    );
    const own: Node = dot(foot, normalize(m.pole));
    return varying(vec3(q, own.mul(-0.5)).div(m.half)) as Node;
  };
  const both = [of(0), of(1)];
  return Fn(() => {
    const o = float(1).toVar();
    If((onPlants as Node).mul(strength).greaterThan(0), () => {
      const near = max(abs(both[0].x), abs(both[0].y)).lessThan(0.95).toVar();
      const v: Node = select(near, both[0], both[1]).toVar();
      const i = select(near, float(0), float(0.5));
      const a = sheet
        .sample(vec2(v.x.mul(0.5).add(0.5), v.y.mul(-0.25).add(0.25).add(i)))
        .level(float(0)).a;
      // (Not by itself, nor by one right beside it: so many m nearer the sun, by how finely that is told.)
      const least = select(near, float(5), float(24)).div(
        select(near, maps[0].half, maps[1].half).mul(2),
      );
      const there = max(abs(v.x), abs(v.y)).lessThan(1).select(1, 0);
      const hid = smoothstep(least, least.mul(1.6), a.sub(v.z.add(0.5)));
      o.subAssign(hid.mul(there).mul(strength).mul(DARK));
    });
    return o;
  })();
}
const SIZE = uniform(16) as Node;
/** Whose shadows are in the maps. */
let holds: Map[] | null = null;

/** One of the two, as it is drawn: planet-fixed. */
class Map {
  private readonly scene = new THREE.Scene();
  private readonly on = {
    sun: uniform(new THREE.Vector3()),
    from: uniform(new THREE.Vector3()),
    x: uniform(new THREE.Vector3()),
    z: uniform(new THREE.Vector3()),
    half: uniform(1),
    pole: uniform(new THREE.Vector2()),
    eye: uniform(new THREE.Vector3()),
  };
  private readonly mesh: THREE.Mesh;
  private at: {
    c: Vec3;
    x: Vec3;
    z: Vec3;
    sun: Vec3;
    n: number;
    t: number;
  } | null = null;

  constructor(
    private readonly i: number,
    private readonly woods: FarWoods,
  ) {
    // (The other map stays: only this half is wiped.)
    const wipe = comesLater(
      new THREE.MeshBasicNodeMaterial({
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        transparent: true,
        blending: THREE.NoBlending,
      }),
    );
    wipe.vertexNode = vec4(positionGeometry.xy, 0.5, 1);
    wipe.colorNode = vec3(0);
    wipe.opacityNode = float(0);
    const all = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), wipe);
    all.frustumCulled = false;
    all.renderOrder = -1;
    this.mesh = woods.shadows(this.on);
    this.scene.add(all, this.mesh);
  }

  /** Is it due? If so, where it now lies is set. */
  stale(foot: Vec3, up: Vec3, sun: Vec3, half: number, fresh: boolean) {
    const a = this.at;
    const now = performance.now();
    const { version: n } = this.woods;
    if (
      !fresh &&
      a &&
      this.on.half.value === half &&
      len(sub(foot, a.c)) < half * 0.12 &&
      vdot(a.sun, sun) > 0.99999 &&
      // New tiles are worth a redraw at most a few times a second.
      (a.n === n || now - a.t < (this.i ? 900 : 300))
    )
      return false;
    const x = norm(vcross(Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], up));
    this.at = { c: foot, x, z: vcross(x, up), sun, n, t: now };
    this.on.half.value = half;
    return true;
  }
  /** For the ground: where it lies now. */
  lie(bodyRel: Vec3, body: Body, spin: number) {
    const m = this.at;
    if (!m) return;
    const u = maps[this.i];
    u.center.value.set(...add(bodyRel, fixedToWorld(body, m.c, spin)));
    u.x.value.set(...fixedToWorld(body, m.x, spin));
    u.z.value.set(...fixedToWorld(body, m.z, spin));
    u.half.value = this.on.half.value;
    u.pole.value.copy(this.on.pole.value);
  }
  draw(r: THREE.WebGPURenderer, cam: THREE.Camera, eye: Vec3, sinE: number) {
    const { c, x, z, sun } = this.at!;
    const { on } = this;
    const { from } = this.woods;
    const k = -1 / Math.max(sinE, 0.35); // a low sun doesn't throw shadows across the county
    on.sun.value.set(...sun);
    on.from.value.set(...sub(from, c));
    on.eye.value.set(...sub(eye, from));
    on.x.value.set(...x);
    on.z.value.set(...z);
    on.pole.value.set(vdot(sun, x) * k, vdot(sun, z) * k);
    this.paint(r, cam, shadeMap.width);
  }
  ask(r: THREE.WebGPURenderer, cam: THREE.Camera) {
    for (const o of this.scene.children) o.userData.early = true;
    this.paint(r, cam, 1);
    for (const o of this.scene.children) o.userData.early = false;
    this.at = null;
  }
  /** wide: how much of its half. */
  private paint(r: THREE.WebGPURenderer, cam: THREE.Camera, wide: number) {
    const n = shadeMap.width;
    shadeMap.viewport.set(0, this.i * n, wide, wide);
    shadeMap.scissor.set(0, this.i * n, wide, wide);
    shadeMap.scissorTest = true;
    const old = r.getRenderTarget();
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(shadeMap);
    r.render(this.scene, cam);
    r.setRenderTarget(old);
    r.autoClear = auto;
  }
  /** Its shaders are still being built: not all of it could be drawn. */
  get waits() {
    const parts = this.scene.children as THREE.Mesh[];
    return parts.some((m) => (m.material as THREE.Material).userData.coming);
  }
  again() {
    this.at = null;
  }
  dispose() {
    for (const m of this.scene.children as THREE.Mesh[])
      (m.material as THREE.Material).dispose();
  }
}

/** The picture for the level there is. True: it is a new one. */
function fits(size: number, plants: boolean) {
  const other = shadeMap.width !== size || onPlants.value !== +plants;
  onPlants.value = +plants;
  SIZE.value = size;
  if (!other) return false;
  shadeMap.dispose();
  shadeMap = paper(size, plants);
  sheet.value = shadeMap.texture;
  return true;
}

export class TreeShadows {
  private readonly cam = new THREE.OrthographicCamera(); // unused by what is drawn: it places itself
  private readonly two: Map[];
  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    woods: FarWoods,
  ) {
    this.two = [0, 1].map((i) => new Map(i, woods));
  }

  /** A dot of each is drawn, to have their shaders built: whoever's map it is draws it anew. */
  ask() {
    const { ocean, plantShade } = Q();
    fits((ocean >= 3 ? LARGE : SMALL).size, plantShade);
    holds = null;
    for (const m of this.two) m.ask(this.renderer, this.cam);
  }

  /** After the woods' tiles are set for this frame. sunW: world direction to the sun. */
  update(
    camPF: Vec3,
    bodyRel: Vec3,
    body: Body,
    spin: number,
    R: number,
    sunW: Vec3,
  ) {
    const up = norm(camPF);
    const s = worldToFixed(body, sunW, spin);
    const sinE = vdot(up, s);
    strength.value = Math.max(0, Math.min(1, (sinE - 0.03) / 0.15));
    if (!strength.value) return;
    const { ocean, plantShade: plants } = Q();
    const { size, reach } = ocean >= 3 ? LARGE : SMALL;
    const fresh = fits(size, plants) || holds !== this.two;
    holds = this.two;
    let drawn = false;
    this.two.forEach((m, i) => {
      // (One a frame.)
      if (fresh || !drawn)
        if (m.stale(scale(up, R), up, s, reach[i], fresh)) {
          m.draw(this.renderer, this.cam, camPF, sinE);
          drawn = true;
        }
      m.lie(bodyRel, body, spin);
    });
    // (Both: they have the same shaders.)
    if (this.two.some((m) => m.waits)) for (const m of this.two) m.again();
  }
  dispose() {
    for (const m of this.two) m.dispose();
    if (holds !== this.two) return;
    strength.value = 0;
    holds = null;
  }
}
