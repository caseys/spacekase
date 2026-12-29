import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  cameraPosition,
  cameraWorldMatrix,
  dot,
  float,
  length,
  max,
  min,
  mix,
  modelViewMatrix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalize,
  positionView,
  select,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { HILL } from "../terrain/hill";
import { RING } from "../terrain/ring";
import type { PadKind } from "../terrain/ground";

/**
 * Transparent effects (plume, smoke, vapor, fire) render in their own pass on this layer, depth-tested
 * against the world but writing no depth, and are laid over the sky composite afterwards. Drawn in the
 * world pass they would either be painted over by clouds/haze (no depth) or hide the sky behind their
 * faint edges (depth), which made the plume look like an opaque balloon.
 */
export const FX_LAYER = 2;
/** Liquids (leakSpray.ts, padFx.ts): drawn as soft blobs into a picture of their own, which the sky lays over as one surface. */
export const LIQUID_LAYER = 3;

/** The way to the sun (world axes), kept current by the sky. */
export const sunWorld = new THREE.Vector3(0, 1, 0);

type Node = any;

/** VR draws the effects straight into the picture, whose alpha has to stay 1: three.js darkens what has less. */
let made: THREE.Material[] | null = null;
let straight = false;
const alphaOf = (m: THREE.Material) => {
  m.blendSrcAlpha = straight ? THREE.OneMinusDstAlphaFactor : THREE.ZeroFactor;
  if (straight) m.blendDstAlpha = THREE.OneFactor;
};
/** Remember every effect made from now on, so that they can be switched (the VR page only). */
export function trackFx() {
  made ??= [];
}
/** on: drawn straight into the picture (in a headset); off: into the pass the sky lays over the world. */
export function fxStraight(on: boolean) {
  if (on === straight) return;
  straight = on;
  for (const m of made ?? []) {
    alphaOf(m);
    if (!on) m.blendDstAlpha = m.blendDst;
  }
}

/**
 * Blend so the pass (cleared to rgb 0, a 1) holds premultiplied light in rgb and the transmittance of
 * everything behind in a: 'add' glows without hiding anything, 'over' covers by its alpha.
 */
export function fxMaterial<M extends THREE.Material>(
  m: M,
  mode: "add" | "over",
): M {
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.CustomBlending;
  m.blendEquation = m.blendEquationAlpha = THREE.AddEquation;
  m.blendSrc = THREE.SrcAlphaFactor;
  m.blendDst = mode === "add" ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  m.blendDstAlpha = m.blendDst;
  alphaOf(m);
  if (made) {
    made.push(m);
    fromCabin(m);
  }
  return m;
}

/** A cabin as the gas outside it is held against: its wall round its axis, m, in its own axes, and its windows. */
export interface Shell {
  windows: THREE.Vector3[][];
  /** How far its wall is from the axis at each height, and how high it is. */
  wide: (y: number) => number;
  tall: number;
}
const uClosed = uniform(0);
const uToCabin = uniform(new THREE.Matrix4());
/** Its wall: how far out at the foot, how much farther each m up from there, and (w) its height. */
const uWall = uniform(new THREE.Vector4());
/** Where its wall bends, twice four times: how high, m, and how much farther out it goes each m from there on than below. */
const uBends = [0, 1].map(() => ({
  at: uniform(new THREE.Vector4()),
  by: uniform(new THREE.Vector4()),
}));
/** A wall as straight pieces: as above. */
interface Wall {
  foot: number;
  slope: number;
  at: number[];
  by: number[];
}
const walls = new WeakMap<Shell, Wall>();
/**
 * A cabin's wall as it is, to within a few mm: of many heights, those where straight pieces between the ones had so far
 * are farthest off it. (One slope for all of it stood out past the hull at a capsule's nose, and a parachute lying there,
 * seen through a window, was cut.)
 */
function wallOf(cabin: Shell): Wall {
  const known = walls.get(cabin);
  if (known) return known;
  const N = 512;
  const y = (i: number) => (cabin.tall * i) / N;
  const r = Array.from({ length: N + 1 }, (_, i) => cabin.wide(y(i)));
  const ends = [0, N];
  for (let k = 0; k < uBends.length * 4; k++) {
    let worst = 0;
    let where = -1;
    for (let j = 0; j + 1 < ends.length; j++) {
      const [a, b] = [ends[j], ends[j + 1]];
      for (let i = a + 1; i < b; i++) {
        const off = Math.abs(
          r[i] - (r[a] + ((r[b] - r[a]) * (i - a)) / (b - a)),
        );
        if (off > worst) [worst, where] = [off, i];
      }
    }
    if (worst < 1e-3) break;
    ends.push(where);
    ends.sort((a, b) => a - b);
  }
  const slopes = ends
    .slice(1)
    .map((b, j) => (r[b] - r[ends[j]]) / (y(b) - y(ends[j])));
  const wall: Wall = { foot: r[0], slope: slopes[0], at: [], by: [] };
  for (let j = 1; j < slopes.length; j++) {
    wall.at.push(y(ends[j]));
    wall.by.push(slopes[j] - slopes[j - 1]);
  }
  walls.set(cabin, wall);
  return wall;
}
const uThrough = uniform(0);
/** A ball round each window: its middle in the world, and how large. */
const uWindows = [0, 1, 2].map(() => uniform(new THREE.Vector4()));
/** One sits in there: no gas from outside is drawn within its walls in a headset, and no parachute (outOfCabin) on any screen. place: where it is in the world; null: nobody does. */
export function keepOut(cabin: Shell | null, place?: THREE.Matrix4) {
  uClosed.value = cabin ? 1 : 0;
  if (!cabin || !place) return;
  const { foot, slope, at, by } = wallOf(cabin);
  uToCabin.value.copy(place).invert();
  uWall.value.set(foot, slope, 0, cabin.tall);
  uBends.forEach((u, i) => {
    // (one there isn't bends it by nothing)
    u.at.value.fromArray([0, 1, 2, 3].map((j) => at[4 * i + j] ?? 0));
    u.by.value.fromArray([0, 1, 2, 3].map((j) => by[4 * i + j] ?? 0));
  });
}
/** A ball round a window's outline. */
export function roundWindow(loop: THREE.Vector3[]) {
  const mid = loop
    .reduce((s, p) => s.add(p), new THREE.Vector3())
    .divideScalar(loop.length);
  return { mid, r: Math.max(...loop.map((p) => p.distanceTo(mid))) };
}
/** A puff that neither eye would see through one of these windows is not drawn. null: all are. */
export function onlyThrough(cabin: Shell | null, place?: THREE.Matrix4) {
  const all = !cabin || !place || cabin.windows.length > uWindows.length;
  uThrough.value = all ? 0 : 1;
  if (all) return;
  uWindows.forEach((u, i) => {
    // (one there isn't is the first once more)
    const { mid, r } = roundWindow(cabin.windows[i] ?? cabin.windows[0]);
    mid.applyMatrix4(place);
    u.value.set(mid.x, mid.y, mid.z, r);
  });
}
/** Does this eye see any of a ball through a window? What it sees through one is taken for a cone. */
const throughWindow = (mid: Node, r: Node): Node => {
  const off: Node = mid.sub(cameraPosition);
  const far2: Node = dot(off, off);
  return uWindows
    .map((w: Node): Node => {
      const to: Node = w.xyz.sub(cameraPosition);
      const far: Node = length(to).max(1e-3);
      const wide: Node = w.w.div(far).min(1);
      const along: Node = dot(off, to).div(far);
      const beside: Node = far2.sub(along.mul(along)).max(0).sqrt();
      const narrow: Node = float(1).sub(wide.mul(wide)).max(0).sqrt();
      return beside
        .mul(narrow)
        .sub(along.mul(wide))
        .lessThan(r)
        .or(far.lessThan(w.w));
    })
    .reduce((a, b) => a.or(b))
    .or(uThrough.lessThan(0.5));
};
/**
 * Nothing of what this draws shows within the walls of the cabin one sits in (keepOut). For what may come through them and
 * is no gas: a parachute lying over the hull. On a flat screen too, where it would show in the windows as if it were outside.
 */
export function outOfCabin<M extends THREE.Material>(m: M): M {
  const mat = m as unknown as THREE.NodeMaterial;
  if (!mat.isNodeMaterial) return m;
  const at: Node = (uToCabin as Node).mul(
    (cameraWorldMatrix as Node).mul(vec4(positionView, 1)),
  );
  const wall: Node = uBends.reduce(
    (r: Node, u): Node => r.add(dot(max(vec4(at.y).sub(u.at), vec4(0)), u.by)),
    (uWall as Node).x.add(uWall.y.mul(at.y)),
  );
  mat.maskNode = uClosed
    .lessThan(0.5)
    .or(at.y.lessThan(0))
    .or(at.y.greaterThan(uWall.w))
    .or(length(at.xz).greaterThan(wall));
  return m;
}
/** What a headset needs, where the cabin stands in the world itself: on a flat screen it is laid over all of this. */
function fromCabin(m: THREE.Material) {
  const mat = outOfCabin(m) as THREE.SpriteNodeMaterial;
  if (!mat.isSpriteNodeMaterial) return;
  const plain = mat.setupPositionView.bind(mat);
  mat.setupPositionView = (builder) => {
    const mid: Node = (modelWorldMatrix as Node).mul(
      vec4(vec3((mat.positionNode as Node) ?? 0), 1),
    ).xyz;
    const size: Node = vec2((mat.scaleNode as Node) ?? 1);
    const r: Node = length(size)
      .mul(0.5)
      .mul(length((modelWorldMatrix as Node).element(0).xyz));
    // (all its corners in one place: nothing of it is drawn)
    return select(
      throughWindow(mid, r),
      vec4(plain(builder) as Node),
      vec4(0, 0, -1, 1),
    );
  };
}

/** Every effect made, for as long as something else holds it. */
const all = new Set<WeakRef<THREE.Object3D>>();
/** Those in it already: one sent through toFx again is not kept twice. */
const known = new WeakSet<THREE.Object3D>();
/** Send the graphics card the first n of what there is of an attribute. */
export function upTo(a: THREE.BufferAttribute, n: number) {
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * a.itemSize);
  a.needsUpdate = true;
}
export function toFx(o: THREE.Object3D) {
  o.traverse((c) => {
    c.layers.set(FX_LAYER);
    if (!("material" in c) || known.has(c)) return;
    known.add(c);
    all.add(new WeakRef(c));
  });
}
/** Does this draw anything, as far as it goes itself? In doubt it does. */
function draws(o: THREE.Object3D) {
  const { material, geometry, count } = o as THREE.InstancedMesh;
  if (!Array.isArray(material) && !material.visible) return false;
  const many = geometry as THREE.InstancedBufferGeometry;
  return (many.isInstancedBufferGeometry ? many.instanceCount : count) !== 0;
}
/**
 * Is any effect to be seen in this scene, wherever the camera looks? The effects' pass isn't drawn otherwise. It knows
 * those that went through toFx only: a copy of one (clone) has to go through it too. The same for the liquids, by their layer.
 */
export function anyFx(scene: THREE.Object3D, layer = FX_LAYER): boolean {
  for (const ref of all) {
    const o = ref.deref();
    if (!o) {
      all.delete(ref);
      continue;
    }
    if (!(o.layers.mask & (1 << layer)) || !draws(o)) continue;
    let p: THREE.Object3D | null = o;
    while (p?.visible && p !== scene) p = p.parent;
    if (p === scene && p.visible) return true;
  }
  return false;
}

/** What of a puff's card its smoke fills, as a ball (radius). */
const BALL = 0.42;
/** m from the pad where the ground is no longer taken for flat. */
const FLAT = [150, 300] as const;
/**
 * Puffs over a pad, whose deck and ground would cut their cards off along straight lines. A card stands for a ball: it is
 * drawn at the ball's near side, as large as before to the eye, and shows only what of the ball no deck or ground hides,
 * with a soft, ragged edge. (fireball.ts does the same over open ground.)
 */
export class PadSeam {
  private readonly on = uniform(0);
  private readonly at = uniform(new THREE.Vector3());
  private readonly up = uniform(new THREE.Vector3(0, 1, 0));
  private readonly along = uniform(new THREE.Vector3(1, 0, 0));
  private readonly east = uniform(new THREE.Vector3(0, 0, 1));
  private readonly half = uniform(0);
  private readonly trench = uniform(0);
  private readonly floor = uniform(0);
  /** Half as wide as its chute is (0: it has none), and is its hole round. */
  private readonly chute = uniform(0);
  private readonly round = uniform(0);

  /** On this pad (null: none near). Where the middle of its deck is and which way its axes go, as the puffs are placed. */
  set(
    pad: PadKind | null,
    at: readonly number[] = [0, 0, 0],
    up: readonly number[] = [0, 1, 0],
    along: readonly number[] = [1, 0, 0],
    east: readonly number[] = [0, 0, 1],
  ) {
    this.on.value = pad ? 1 : 0;
    if (!pad) return;
    this.at.value.fromArray(at);
    this.up.value.fromArray(up);
    this.along.value.fromArray(along);
    this.east.value.fromArray(east);
    this.half.value = pad.slab
      ? -1e3
      : pad.heavy === "ring"
        ? RING.r
        : pad.half; // (a camp's deck is only a stand)
    this.trench.value = pad.trench;
    this.floor.value = (pad.slab ?? 0) - pad.raise; // (the ground round the pad and in its trench)
    this.chute.value = pad.heavy === "hill" ? HILL.chute.half : 0;
    this.round.value = pad.heavy ? 1 : 0;
  }

  /**
   * mid, size: a card's. much: 0 for those that are no puffs. Gives where to draw it, by how much smaller, how far off its
   * middle is, and (a: how much it hides there; rag: noise about 0) what of that is left.
   */
  card(mid: Node, size: Node, much: Node = float(1)) {
    const inPad = (v: Node): Node =>
      vec3(dot(v, this.along), dot(v, this.up), dot(v, this.east));
    const eye: Node = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
    const R: Node = size.mul(BALL).max(0.01);
    const middle: Node = inPad(mid.sub(this.at));
    const here: Node = this.on
      .mul(much)
      .mul(smoothstep(FLAT[1], FLAT[0], length(middle.xz)));
    // (One high over the deck touches nothing, and stays where it is.)
    const low: Node = here.mul(smoothstep(2, 1.2, middle.y.div(R)));
    const near: Node = float(1)
      .sub(
        R.div(length(mid.sub(eye)).max(0.01))
          .min(0.6)
          .mul(low),
      )
      .toVarying();
    const midView: Node = modelViewMatrix.mul(vec4(mid, 1)).xyz.toVarying();
    const [mV, eV, hV]: Node[] = [middle, inPad(eye.sub(this.at)), low].map(
      (x) => x.toVarying(),
    );
    const axis = (v: Node): Node =>
      modelViewMatrix.mul(vec4(v, 0)).xyz.toVarying();
    const [aV, uV, sV] = [this.along, this.up, this.east].map(axis);
    const parts = (rag: Node): Node => {
      const on: Node = positionView.div(near);
      const off: Node = on.sub(midView);
      const bulge: Node = R.mul(R).sub(dot(off, off)).max(0).sqrt();
      const d: Node = off.sub(normalize(on).mul(bulge)).toVar();
      const p: Node = mV.add(vec3(dot(d, aV), dot(d, uV), dot(d, sV))).toVar();
      // Where the look at it goes through the deck's level, if it is below that; else where it is.
      const t: Node = select(
        p.y.lessThan(0).and(eV.y.greaterThan(0)),
        eV.y.div(eV.y.sub(p.y).max(0.01)),
        float(1),
      );
      const q: Node = mix(eV.xz, p.xz, t).toVar();
      // How far in on the deck that is, m (under 0: beside it, or over what the fire goes out by).
      const square: Node = min(
        this.half.sub(max(abs(q.x), abs(q.y))),
        abs(q.y).sub(this.trench),
      );
      const r: Node = length(vec2(q.x, q.y));
      const hole: Node = min(
        min(this.half.sub(r), r.sub(RING.hole)),
        select(
          this.chute.greaterThan(0),
          max(abs(q.x).sub(this.chute), q.y.negate()),
          float(1e3),
        ),
      );
      const deck: Node = select(this.round.greaterThan(0.5), hole, square);
      const ragged = rag.mul(0.4);
      const over: Node = smoothstep(0, 0.35, p.y.div(R).add(ragged));
      const beside: Node = smoothstep(
        0,
        -0.2,
        deck.div(R).add(ragged.mul(0.5)),
      );
      const ground: Node = smoothstep(
        0,
        0.35,
        p.y.sub(this.floor).div(R).add(ragged),
      );
      return mix(float(1), max(over, beside).mul(ground), hV);
    };
    // (worked out only where there is something of it to see and it is low enough to touch anything: many lie over another)
    const shown = Fn(([a, rag]: Node[]): Node => {
      const left: Node = a.toVar();
      If(left.greaterThan(0.004).and(hV.greaterThan(0)), () => {
        left.mulAssign(parts(rag));
      });
      return left;
    }) as unknown as (a: Node, rag: Node) => Node;
    return {
      position: mix(eye, mid, near) as Node,
      scale: near,
      depth: midView.z.negate(),
      shown,
    };
  }
}
