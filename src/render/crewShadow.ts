/**
 * The shadow of those outside, on the ship and on the ground. In the sun's own shadow map (app/frameShips.ts) a person
 * beside a big ship is a few texels, and high up there is no such map at all. So they have a small one of their own, round
 * whoever is nearest to the camera, with nothing in it but people: cheap to draw, and read only by what lies inside it.
 */
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  float,
  max,
  mix,
  reference,
  renderGroup,
  smoothstep,
  texture,
  uniform,
  vec2,
} from "three/tsl";
import { LIGHT, Q } from "../quality";
import { placedOnce } from "./hidden";

type Node = any;
export interface Frame {
  frameId: number;
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera?: THREE.Camera;
}
/** What of three's shadow node is used here (its types leave most of it out). */
interface Shadow {
  /** None before the first thing it falls on is built. */
  shadowMap: THREE.RenderTarget;
  updateBefore(frame: Frame): void;
  updateShadow(frame: Frame): void;
  setupRenderTarget(
    shadow: unknown,
    builder: unknown,
  ): { shadowMap: THREE.RenderTarget };
  renderShadow(frame: Frame): void;
  setupShadowFilter(builder: unknown, of: object): Node;
  setup(builder: { material: THREE.Material }): Node;
}
const Threes = THREE.ShadowNode as unknown as new (
  light: THREE.Light,
) => Shadow;
/**
 * three's own shadow of a light, but for the color picture it draws beside the depth: nothing reads it, so it has one channel
 * instead of four. For a light with nothing more to say: `light.shadow.shadowNode = new ShadowNode(light)`.
 */
export class ShadowNode extends Threes {
  setupRenderTarget(shadow: unknown, builder: unknown) {
    const made = super.setupRenderTarget(shadow, builder);
    made.shadowMap.texture.format = THREE.RedFormat;
    return made;
  }
}

/**
 * How a map is read: a soft edge, five texels wide (three where LIGHT), so the coarser the map the softer the shadow. Each
 * read is of four texels at once, weighted so that together they make an even slope: nothing jitters from pixel to pixel,
 * as in three's own filter, which showed as grain on a hull. After Castaño, "Shadow Mapping Summary".
 */
export const evenly = Fn(
  ({ depthTexture, shadowCoord, shadow }: Record<string, any>) => {
    const size: Node = reference("mapSize", "vec2", shadow);
    const at: Node = shadowCoord.xy.mul(size).toVar();
    const base: Node = at.add(0.5).floor().toVar();
    const s: Node = at.add(0.5).sub(base).toVar();
    // (Where to read, in texels from the base, and what each read weighs; along x and y at once.)
    const rows: [at: Node, weighs: Node][] = LIGHT
      ? [
          [s.negate().add(2).div(s.mul(-2).add(3)).sub(1), s.mul(-2).add(3)],
          [s.div(s.mul(2).add(1)).add(1), s.mul(2).add(1)],
        ]
      : [
          [s.mul(-2).add(3).div(s.mul(-3).add(4)).sub(2), s.mul(-3).add(4)],
          [s.add(3).div(7), vec2(7)],
          [s.div(s.mul(3).add(1)).add(2), s.mul(3).add(1)],
        ];
    const reads = rows.map(([a, w]) => [a.toVar(), w.toVar()]);
    const lit: Node = float(0).toVar();
    for (const [ax, wx] of reads)
      for (const [ay, wy] of reads) {
        const uv = base.sub(0.5).add(vec2(ax.x, ay.y)).div(size);
        const read: Node = texture(depthTexture, uv);
        lit.addAssign(read.compare(shadowCoord.z).mul(wx.x).mul(wy.y));
      }
    return lit.div(LIGHT ? 16 : 144);
  },
);
/** 1 while the sun's map is the box of a cabin, or of somebody alone on EVA (app/frameShips.ts). */
export const smallBox = uniform(0);
const ONE_READ = "spacerace.oneReadShadow";
const oneReadKept = () => {
  try {
    return localStorage.getItem(ONE_READ) === "1";
  } catch {
    return false;
  }
};
let readsOne = false;
/**
 * A trial for the Quest (the settings' Development): in those small boxes the map is read once, with the chip's own
 * comparing of four texels, for `evenly`'s reads. Picked as the sun is made: no shader is built anew in flight.
 */
export const oneRead = {
  on: oneReadKept,
  /** As this page was built. */
  loaded: () => readsOne,
  set: (on: boolean) => {
    try {
      localStorage.setItem(ONE_READ, on ? "1" : "0");
    } catch {
      /* private mode */
    }
  },
};
const onceInSmallBox = Fn((from: Record<string, any>) => {
  const lit: Node = float(0).toVar();
  If(smallBox.greaterThan(0), () => {
    const read: Node = texture(from.depthTexture, from.shadowCoord.xy);
    lit.assign(read.compare(from.shadowCoord.z));
  }).Else(() => {
    lit.assign((evenly as (of: object) => Node)(from));
  });
  return lit;
});
/** The layers of a map with nothing in it (app/frameShips.ts, high up): one that nothing is on. */
export const NOTHING = 1 << 30;
/**
 * 1 while there is a shadow to read, else 0 and the map isn't read: a read costs the same when nothing comes of it. Asked
 * anew for each picture as it is drawn, so it can't be a picture behind.
 */
const there = (
  { shadow }: THREE.DirectionalLight | THREE.SpotLight,
  drawn = () => true,
): Node =>
  uniform(0)
    .setGroup(renderGroup)
    .onRenderUpdate(() =>
      shadow.intensity > 0 && shadow.camera.layers.mask !== NOTHING && drawn()
        ? 1
        : 0,
    );
/** m each way from the middle of the box. */
const HALF = 5;
const BODY = 1.3; // m: how far somebody reaches from their middle
/** Those in the box now. */
let inBox: THREE.Object3D[] = [];
const own = new THREE.DirectionalLight();
own.castShadow = true;
own.shadow.normalBias = 0.012;
own.shadow.intensity = 0;
own.shadow.autoUpdate = false;
Object.assign(own.shadow.camera, {
  left: -HALF,
  right: HALF,
  top: HALF,
  bottom: -HALF,
  near: 0.1,
});
/** A scene with the people alone, who stay where they are in the real one. */
const stage = new THREE.Scene();
stage.matrixWorldAutoUpdate = false;

const without = new WeakSet<THREE.Material>();
/** No shadow of theirs on this: water hardly shows one, and the sea has no room for another texture (16 in all). */
export function noCrewShadow<M extends THREE.Material>(m: M): M {
  without.add(m);
  return m;
}
export const roomFor = (m: THREE.Material) => !without.has(m);
class CrewShadow extends ShadowNode {
  private readonly much = there(own);
  setup(builder: { material: THREE.Material }): Node {
    return without.has(builder.material) ? float(1) : super.setup(builder);
  }
  renderShadow({ renderer, scene }: Frame) {
    const { shadow } = own;
    (
      shadow as unknown as { updateMatrices(l: THREE.Light): void }
    ).updateMatrices(own);
    this.shadowMap.setSize(shadow.mapSize.width, shadow.mapSize.height);
    stage.children = inBox;
    stage.overrideMaterial = scene.overrideMaterial;
    renderer.render(stage, shadow.camera);
  }
  setupShadowFilter(builder: unknown, of: { shadowCoord: Node }): Node {
    const c = of.shadowCoord;
    return Fn(() => {
      const lit = float(1).toVar();
      If(
        this.much
          .greaterThan(0)
          .and(c.x.sub(0.5).abs().lessThan(0.5))
          .and(c.y.sub(0.5).abs().lessThan(0.5))
          .and(c.z.lessThan(1)),
        () => {
          lit.assign(super.setupShadowFilter(builder, of));
        },
      );
      return lit;
    })();
  }
}
/** m, and as a share of its size, that something may have moved or turned since its shadow was drawn: less than shows in the map. */
const MOVED = 0.01;
const TURNED = 3e-4;
/** What moves in a shader or on its bones isn't noticed: the map is drawn at least every so many frames. */
const AT_LEAST = 4;
/** 1: the sun's own map fades towards its sides; 0: all of what is seen lies in it (a cabin, the launch site from above). */
export const sidesFade = uniform(1);
const eye = new THREE.Vector3();
const aimed = new THREE.Vector3();
const view = new THREE.Matrix4();
/** What cast a shadow when the map was last drawn, and from where: 18 numbers each (its matrix, and what counts the changes of its shape). */
class Casters {
  private readonly of: THREE.Object3D[] = [];
  private readonly at: number[] = [];
  private n = 0;
  private same = true;
  private readonly box = new THREE.Frustum();
  /** Met hidden, and not shown since. */
  private readonly hid = new WeakSet<THREE.Object3D>();
  /** Is all of it as it was? Kept as it is now if not, or if it is to be. */
  still(scene: THREE.Object3D, sun: THREE.DirectionalLight, keep: boolean) {
    this.n = 0;
    this.same = true;
    const { camera } = sun.shadow;
    this.aim(sun);
    this.see(sun, 0, camera.right, keep);
    this.see(sun.target, 0, Math.round(Math.log(camera.far) * 100), keep);
    this.walk(scene, camera.layers, keep);
    if (this.of.length !== this.n) this.same = false;
    if (keep) this.of.length = this.n;
    return this.same;
  }
  /**
   * What the map would be drawn with now, as three.js has it (LightShadow.updateMatrices). Not the shadow's own frustum:
   * that is of the last drawing, and to bring it up would move how the map is read.
   */
  private aim({ shadow, matrixWorld, target }: THREE.DirectionalLight) {
    const { camera } = shadow;
    eye.setFromMatrixPosition(matrixWorld);
    aimed.setFromMatrixPosition(target.matrixWorld);
    view.lookAt(eye, aimed, camera.up).setPosition(eye).invert();
    this.box.setFromProjectionMatrix(
      view.premultiply(camera.projectionMatrix),
      camera.coordinateSystem,
      camera.reversedDepth,
    );
  }
  /** Is it drawn into the map at all? Up-sun the box reaches to the sun's place, so what is tall out there is in it. */
  private into(o: THREE.Mesh) {
    // (three.js works out an instanced thing's ball once: not to be done before its instances are in place)
    const many = o as THREE.InstancedMesh;
    if (!o.frustumCulled || (many.isInstancedMesh && !many.boundingSphere))
      return true;
    return this.box.intersectsObject(o);
  }
  private walk(o: THREE.Object3D, layers: THREE.Layers, keep: boolean) {
    if (!o.visible) {
      this.hid.add(o);
      return;
    }
    if (inBox.includes(o)) return;
    // Hidden things aren't put in their places (render/hidden.ts), and this looks before the picture does: one just shown
    // would be looked for where it last stood, outside the box, and its shadow come only with a later look.
    if (this.hid.delete(o)) o.updateWorldMatrix(true, true, true);
    if (
      o.castShadow &&
      o instanceof THREE.Mesh &&
      o.layers.test(layers) &&
      this.into(o)
    ) {
      const places =
        o instanceof THREE.InstancedMesh
          ? o.instanceMatrix.version + o.count / 1e6
          : 0;
      const p = o.geometry.attributes.position as { version?: number };
      this.see(o, places, p?.version ?? 0, keep);
    }
    for (const c of o.children) {
      if (!this.same && !keep) return;
      this.walk(c, layers, keep);
    }
  }
  private see(o: THREE.Object3D, a: number, b: number, keep: boolean) {
    const { of, at } = this;
    const k = this.n++;
    const i = k * 18;
    const m = o.matrixWorld.elements;
    if (this.same) {
      this.same = of[k] === o && at[i + 16] === a && at[i + 17] === b;
      for (let j = 0; j < 16 && this.same; j++)
        this.same = Math.abs(at[i + j] - m[j]) < (j > 11 ? MOVED : TURNED);
    }
    if (!keep) return;
    of[k] = o;
    for (let j = 0; j < 16; j++) at[i + j] = m[j];
    at[i + 16] = a;
    at[i + 17] = b;
  }
}
/**
 * The sun's own map, without those who have the sharp one: the blurred edge of the coarse one would show round it. While
 * nothing in it moves (a ship standing on its pad) it stays as it is, but for one frame in a few.
 */
class ShipShadow extends ShadowNode {
  private readonly casters = new Casters();
  private frame = -1;
  private draws = true;
  private stood = 0;
  private readonly much: Node;
  constructor(readonly sun: THREE.DirectionalLight) {
    super(sun);
    this.much = there(sun);
  }
  updateBefore(frame: Frame) {
    const { sun, casters } = this;
    if (sun.shadow.autoUpdate && frame.frameId !== this.frame) {
      this.frame = frame.frameId;
      this.draws =
        ++this.stood >= AT_LEAST || !casters.still(frame.scene, sun, false);
      if (this.draws) {
        this.stood = 0;
        casters.still(frame.scene, sun, true);
      }
    }
    if (this.draws || sun.shadow.needsUpdate || !sun.shadow.autoUpdate)
      super.updateBefore(frame);
  }
  due(scene: THREE.Scene) {
    if (++this.stood < 8 && this.casters.still(scene, this.sun, false))
      return false;
    this.stood = 0;
    this.casters.still(scene, this.sun, true);
    return true;
  }
  /** Less and less towards the sides: what is bigger than the box (a hall, the pad) left pieces of shadow on the grass, cut off straight. */
  setupShadowFilter(builder: unknown, of: { shadowCoord: Node }): Node {
    const off: Node = of.shadowCoord.xy.sub(0.5).abs().mul(2);
    const gone = smoothstep(0.6, 1, max(off.x, off.y)).mul(sidesFade);
    return Fn(() => {
      const lit = float(1).toVar();
      If(this.much.greaterThan(0), () => {
        lit.assign(mix(super.setupShadowFilter(builder, of), 1, gone));
      });
      return lit;
    })();
  }
  renderShadow(frame: Frame) {
    const off: THREE.Object3D[] = [];
    for (const g of inBox)
      g.traverse((o) => {
        if (!o.castShadow) return;
        o.castShadow = false;
        off.push(o);
      });
    super.renderShadow(frame);
    for (const o of off) o.castShadow = true;
  }
}

/** Once, as the sun is made. more: what else is in its way (render/keptShadow.ts), given the light its own map lets through. */
export function crewShadows(
  sun: THREE.DirectionalLight,
  more: (live: Node) => Node,
) {
  // (Its size from the start: a map made anew while what reads it is being drawn is an error.)
  own.shadow.mapSize.setScalar(Q().crewShadow);
  readsOne = oneReadKept();
  Object.assign(sun.shadow, {
    filterNode: readsOne ? onceInSmallBox : evenly,
  });
  Object.assign(own.shadow, { filterNode: evenly });
  (sun.shadow as unknown as { shadowNode: Node }).shadowNode = more(
    (ships = new ShipShadow(sun)),
  ).mul((people = new CrewShadow(own)));
}

/**
 * In a headset the map is drawn anew only now and then: is it time to? Not while nothing in it moves (a ship on its pad),
 * but for one time in eight, for what moves unnoticed.
 */
export const shadowsDue = (scene: THREE.Scene) => ships?.due(scene) ?? true;
let ships: ShipShadow | null = null;
let people: CrewShadow | null = null;

/** The lamps that can throw shadows (render/lampPool.ts): their maps go before the picture too. */
export const lampCasts = new Set<THREE.SpotLight>();
/** While a headset's eyes are drawn (shadowsFirst): no lamp's map then, not even its first. */
let inEyes = false;
/** A lamp's shadow. Its map is read only while the lamp shines and there is a shadow in it: not before it has been drawn. */
export class LampShadow extends ShadowNode {
  private drawn = false;
  private readonly much: Node;
  constructor(lamp: THREE.SpotLight) {
    super(lamp);
    // (A lamp of the pool that nobody has claimed is dark: what its map holds is of no use.)
    this.much = there(lamp, () => this.drawn && lamp.intensity > 0);
  }
  setupRenderTarget(shadow: unknown, builder: unknown) {
    this.drawn = false;
    return super.setupRenderTarget(shadow, builder);
  }
  updateBefore(frame: Frame) {
    if (!inEyes) super.updateBefore(frame);
  }
  renderShadow(frame: Frame) {
    super.renderShadow(frame);
    this.drawn = true;
  }
  setupShadowFilter(builder: unknown, of: object): Node {
    return Fn(() => {
      const lit = float(1).toVar();
      If(this.much.greaterThan(0), () => {
        lit.assign(super.setupShadowFilter(builder, of));
      });
      return lit;
    })();
  }
}

/**
 * draw, with the shadows' own pictures drawn before it, where three draws them in the middle of it: when the first thing they
 * fall on comes up. A Quest that draws both eyes at once (multiview.ts) loses all that comes after such a break, and the
 * world was gone in every fourth picture but for its sky. (Their first time is a picture late: until then there is no map.)
 */
export function shadowsFirst(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  draw: () => void,
) {
  if (!ships || !people) return draw();
  const { sun } = ships;
  const both = [
    [ships, sun],
    [people, own],
  ] as const;
  placedOnce(scene, () => {
    for (const [node, { shadow }] of both) {
      if (!node.shadowMap || !(shadow.needsUpdate || shadow.autoUpdate))
        continue;
      node.updateShadow({ renderer, scene, camera, frameId: 0 });
      shadow.needsUpdate = false;
    }
    for (const l of lampCasts) {
      const node = (l.shadow as unknown as { shadowNode: Shadow }).shadowNode;
      if (
        !l.shadow.needsUpdate ||
        !l.castShadow ||
        l.parent !== scene ||
        !node.shadowMap
      )
        continue;
      node.updateShadow({ renderer, scene, camera, frameId: 0 });
      l.shadow.needsUpdate = false;
    }
    // (A lamp whose shader is built in this picture has its map drawn before the next.)
    inEyes = true;
    try {
      keepShadows(sun, draw);
    } finally {
      inEyes = false;
    }
  });
}

/**
 * Has the shaders asked for with which these throw the sun's shadow (hidden or not), in just the way the map is drawn
 * (shadowsFirst): three finds what it made of them again then. The map is spoiled by it, and drawn anew with the next picture.
 * three.js never asks for these ahead: ShadowNode does nothing while compileAsync is at work. False: there is no map yet.
 */
export function askShadows(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  some: THREE.Object3D[],
) {
  if (!ships?.shadowMap || ships.sun.parent !== scene) return false;
  const all = scene.children;
  const was = some.map((o) => ({
    o,
    visible: o.visible,
    castShadow: o.castShadow,
    frustumCulled: o.frustumCulled,
    children: o.children,
  }));
  for (const o of some)
    Object.assign(o, {
      visible: true,
      castShadow: true,
      frustumCulled: false,
      children: [],
    });
  scene.children = some;
  // (three puts all of it back only where nothing throws)
  const { RendererUtils: U } = THREE;
  const r = renderer as unknown as Record<string, unknown> & {
    lighting: { _cache: unknown[] };
    _nodes: { nodeFrame: { renderId: number } };
  };
  const inner = [
    "_callDepth",
    "_currentRenderContext",
    "_currentRenderObjectFunction",
    "_handleObjectFunction",
    "_currentRenderBundle",
  ].map((k) => [k, r[k]] as const);
  const lit = r.lighting._cache.length;
  const id = r._nodes.nodeFrame.renderId;
  const state = U.saveRendererState(renderer);
  const seen = U.saveSceneState(scene);
  const auto = scene.matrixWorldAutoUpdate;
  const name = scene.name;
  const { layers } = ships.sun.shadow.camera;
  const mask = layers.mask;
  try {
    ships.updateShadow({ renderer, scene, camera, frameId: 0 });
  } catch (e) {
    U.restoreRendererState(renderer, state);
    U.restoreSceneState(scene, seen);
    for (const [k, v] of inner) r[k] = v;
    r.lighting._cache.length = lit;
    r._nodes.nodeFrame.renderId = id;
    Object.assign(scene, { matrixWorldAutoUpdate: auto, name });
    layers.mask = mask;
    throw e;
  } finally {
    scene.children = all;
    for (const { o, ...so } of was) Object.assign(o, so);
    ships.sun.shadow.needsUpdate = true;
  }
  return true;
}

/** Both maps stay as they are while something else is drawn with the same sun. */
export function keepShadows(sun: THREE.DirectionalLight, draw: () => void) {
  const all = [sun.shadow, own.shadow];
  const was = all.map((s) => [s.autoUpdate, s.needsUpdate]);
  for (const s of all) s.autoUpdate = s.needsUpdate = false;
  draw();
  all.forEach((s, i) => {
    s.needsUpdate ||= was[i][1];
    s.autoUpdate = was[i][0];
  });
}

const mid = new THREE.Vector3();
const spot = new THREE.Vector3();
/** people: those outside, nearest to the camera first; reach: m down-sun as far as there is anything their shadow can fall on. */
export function crewShadowFrame(
  people: THREE.Object3D[],
  sunDir: THREE.Vector3,
  reach: number,
  strength: number,
) {
  const { shadow } = own;
  const size = Q().crewShadow;
  const on = people.length > 0 && strength > 0;
  shadow.intensity = on ? strength : 0;
  shadow.autoUpdate = on;
  inBox = [];
  if (!on) return;
  if (shadow.mapSize.x !== size) shadow.mapSize.set(size, size);
  mid.copy(people[0].position);
  inBox = people.filter(
    (g) => spot.copy(g.position).sub(mid).length() < HALF - 2 * BODY,
  );
  own.target.position.copy(mid);
  own.position.copy(mid).addScaledVector(sunDir, HALF);
  own.updateMatrixWorld();
  own.target.updateMatrixWorld();
  shadow.camera.far = 2 * HALF + reach;
  shadow.bias = -0.012 / shadow.camera.far; // (in depth, so that it stays 12 mm)
  shadow.camera.updateProjectionMatrix();
}
