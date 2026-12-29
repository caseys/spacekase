/**
 * The sun's shadows of what stands still at a base (its buildings, the pad, the tower), over the whole of it. The sun's own
 * map (app/frameShips.ts) is a small box round the ship, drawn as often as something in it moves; this one is wide, and
 * kept until the sun has turned a little. Then a second one is drawn, a few things a frame, and one fades into the other.
 * A step is less than the sun is wide in the sky, so the two edges lie within what would be the shadow's own soft rim.
 * While the sun goes round too fast for that (time warp) there are none: they fade out, and are drawn for where it is then.
 */
import * as THREE from "three/webgpu";
import { allOfIt } from "./ahead";
import { Fn, If, float, mix, uniform } from "three/tsl";
import { Q } from "../quality";
import { solid, tarmac } from "./buildings";
import { evenly, roomFor, ShadowNode, type Frame } from "./crewShadow";
import { seesCasts } from "./merge";
import { isGround } from "./sharedLights";

type Node = any;
interface Built {
  material: THREE.Material;
}

/** rad the sun turns between one map and the next. */
const STEP = (0.25 * Math.PI) / 180;
/** Things drawn into a map in one frame. */
const A_FRAME = 12;
/** s for one map to fade into the next, and for all of them to come and go. */
const BLEND = 1.2;
const COME = 0.8;
/** s a step has to last, or they go; and to come back: a map drawn and faded in takes about 1.5. */
const SHORT = 1.7;
const LONG = 2.3;
/** s between looks at whether something was built, moved or broken. */
const LOOK = 1;
/** What reaches further than this, m, is no building (a runway's lamps in one). */
const WIDE = 150;
/** m from the base over which they go: they are too small to see from there. */
const FAR = [2500, 3500];
/** The sine of the sun's height over which they come. */
const LOW = [0.01, 0.05];
/**
 * Of the sun's light, how much the ground and the base still get in any shadow while the sun is low, and the sine of its
 * height by which that is none: the sky's own fill is weak then, and grass in the shadow of a building would be all but black.
 */
const SPILL = 0.4;
const HIGH = 0.6;

const stage = new THREE.Scene();
stage.matrixWorldAutoUpdate = false;

class Kept extends ShadowNode {
  /** How much of it shows. */
  readonly much = uniform(0);
  /** The way to the sun it is drawn for, in the axes of the ground. */
  readonly dir = new THREE.Vector3();
  /** Its camera, and how it is read, on the ground: that moves and turns with the world. */
  private readonly eye = new THREE.Matrix4();
  private readonly read = new THREE.Matrix4();
  private todo: THREE.Object3D[] = [];
  private fresh = false;
  constructor(readonly light = new THREE.DirectionalLight()) {
    super(light);
    light.castShadow = true;
    light.shadow.autoUpdate = false;
    Object.assign(light.shadow, { filterNode: evenly });
    light.shadow.camera.matrixWorldAutoUpdate = false;
    seesCasts(light);
  }
  forget() {
    this.todo = [];
  }
  get drawing() {
    return this.todo.length > 0;
  }
  /** Can be drawn into: what reads it has been built. */
  get there() {
    return !!this.shadowMap;
  }
  /** All of these, seen from the sun, from the next frame on. */
  begin(all: THREE.Mesh[], ground: THREE.Matrix4, dir: THREE.Vector3) {
    this.dir.copy(dir);
    const { shadow } = this.light;
    const { camera } = shadow;
    // The sun's axes, on the ground: as narrow as what throws the shadows, since those fall straight away from it.
    const turn = new THREE.Matrix4().lookAt(
      dir,
      new THREE.Vector3(),
      Math.abs(dir.y) > 0.99
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 1, 0),
    );
    const to = turn.clone().invert().multiply(ground.clone().invert());
    const box = new THREE.Box3();
    const one = new THREE.Box3();
    const m = new THREE.Matrix4();
    for (const o of all)
      box.union(
        one.copy(boxOf(o)).applyMatrix4(m.multiplyMatrices(to, o.matrixWorld)),
      );
    const size = box.getSize(new THREE.Vector3());
    const mid = box.getCenter(new THREE.Vector3());
    const [w, h] = [size.x / 2 + 1, size.y / 2 + 1];
    const near = 1;
    const far = size.z + 2 + 5000;
    Object.assign(camera, {
      left: -w,
      right: w,
      top: h,
      bottom: -h,
      near,
      far,
    });
    camera.updateProjectionMatrix();
    this.eye
      .copy(turn)
      .multiply(
        new THREE.Matrix4().makeTranslation(mid.x, mid.y, box.max.z + near + 1),
      );
    const texel = (2 * Math.max(w, h)) / shadow.mapSize.x;
    shadow.bias = -0.03 / far;
    shadow.normalBias = Math.max(0.02, texel * 1.6);
    this.todo = all;
    this.fresh = true;
    // (As three.js has it: from there to 0..1 across the map.)
    const flat = camera.coordinateSystem === THREE.WebGPUCoordinateSystem;
    const deep = flat || camera.reversedDepth;
    this.read
      .set(...HALF, 0, 0, deep ? 1 : 0.5, deep ? 0 : 0.5, 0, 0, 0, 1)
      .multiply(camera.projectionMatrix)
      .multiply(this.eye.clone().invert());
  }
  /** Where the ground is now. */
  place(ground: THREE.Matrix4) {
    const { camera, matrix } = this.light.shadow;
    camera.matrixWorld.multiplyMatrices(ground, this.eye);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    matrix.multiplyMatrices(this.read, _m.copy(ground).invert());
  }
  updateBefore(frame: Frame) {
    const { renderer } = frame;
    if (
      !this.todo.length ||
      (renderer as unknown as { _precompilationState: unknown })
        ._precompilationState !== null
    )
      return;
    this.updateShadow(frame);
  }
  renderShadow({ renderer, scene }: Frame) {
    const { shadow } = this.light;
    this.shadowMap.setSize(shadow.mapSize.width, shadow.mapSize.height);
    stage.children = this.todo.slice(0, A_FRAME);
    this.todo = this.todo.slice(A_FRAME);
    stage.overrideMaterial = scene.overrideMaterial;
    renderer.autoClear = this.fresh; // (three.js puts it back)
    this.fresh = false;
    allOfIt(() => renderer.render(stage, shadow.camera));
    stage.children = [];
  }
  /** 1 in the light. */
  setupShadowFilter(builder: unknown, of: { shadowCoord: Node }): Node {
    const c = of.shadowCoord;
    return Fn(() => {
      const lit = float(1).toVar();
      If(
        this.much
          .greaterThan(0)
          .and(c.x.sub(0.5).abs().lessThan(0.5))
          .and(c.y.sub(0.5).abs().lessThan(0.5))
          .and(c.z.sub(0.5).abs().lessThan(0.5)),
        () => {
          lit.assign(mix(1, super.setupShadowFilter(builder, of), this.much));
        },
      );
      return lit;
    })();
  }
}
const HALF = [0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5] as const;
const _m = new THREE.Matrix4();
const boxOf = (o: THREE.Mesh) => {
  if (o instanceof THREE.InstancedMesh) {
    if (!o.boundingBox) o.computeBoundingBox();
    return o.boundingBox!;
  }
  if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
  return o.geometry.boundingBox!;
};

/** What goes round by itself would be drawn anew all the time; and the door of a runway's radio shack, all alone out there, would make the map four times as large. */
const left = (o: THREE.Object3D) =>
  !!(o.userData.sweep || o.userData.gauge || o.userData.swing);
/** What throws a shadow there. A base seen from afar is drawn as one plain mesh that throws none: what stands for `userData.casts` counts though it is hidden. */
function castersOf(o: THREE.Object3D, out: THREE.Mesh[] = []) {
  if ((!o.visible && !o.userData.casts) || left(o)) return out;
  if (o instanceof THREE.Mesh && o.castShadow) {
    const box = o.geometry.attributes.position && boxOf(o);
    if (box && !box.isEmpty() && box.min.distanceTo(box.max) < 2 * WIDE)
      out.push(o);
  }
  for (const c of o.children) castersOf(c, out);
  return out;
}

/** All of them on the ground, each where it is now: what is hidden isn't put in its place (hidden.ts). */
function castersOn(ground: THREE.Object3D) {
  ground.updateWorldMatrix(true, true);
  return castersOf(ground);
}

export class KeptShadows {
  private on = new Kept();
  private next = new Kept();
  private readonly both: readonly [Kept, Kept] = [this.on, this.next];
  /** How much of `next` shows in place of `on`. */
  private blend = 0;
  /** How much of either: none in time warp, at night and from afar. */
  private much = 0;
  private has = false;
  private fast = true;
  private rate = 0;
  private looked = 0;
  private stands = "";
  private drawn = "";
  private then = 0;
  private readonly was = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly way = new THREE.Vector3();
  /** Of the sun, what they get in the shade. */
  private readonly spill = uniform(0);
  /** live: the light that the sun's own map lets through. With those kept, where there are any at this level. The darker of the two: a building in both is no darker. */
  with(live: Node): Node {
    const [a, b] = this.both as readonly Node[];
    return (Fn as unknown as (f: (b: Built) => Node) => () => Node)(
      ({ material }) => {
        this.sized();
        if (!Q().keptShadow || !roomFor(material)) return live;
        const lit = live.min(a.add(b).sub(1).max(0));
        // (The ship's shadow too, or the two would show where they meet.)
        const spills =
          isGround(material) || material === solid || material === tarmac;
        return spills ? mix(this.spill, 1, lit) : lit;
      },
    )();
  }
  /** (Before what reads them is built: a map made anew while it is being read is an error.) */
  private sized() {
    if (Q().keptShadow)
      for (const k of this.both)
        k.light.shadow.mapSize.setScalar(Q().keptShadow);
  }
  /** Another level: what is lit has other shaders if it now has them, or has none any more. */
  relook(scene: THREE.Scene) {
    const has = Q().keptShadow > 0;
    if (has === this.built) return;
    this.built = has;
    scene.traverse((o) => {
      if (o.receiveShadow)
        for (const m of [(o as THREE.Mesh).material].flat())
          if (m) m.needsUpdate = true;
    });
  }
  private built = Q().keptShadow > 0;
  /** ground: what it all stands on, where it is now; up: the way up there; far: m from who looks. */
  update(
    ground: THREE.Object3D,
    sunDir: THREE.Vector3,
    up: THREE.Vector3,
    far: number,
  ) {
    // Not in the picture, and faded: there is nothing to keep. (Back in it, what it turned meanwhile is over that whole time.)
    if (!ground.visible && !this.much && !this.has && !this.blending) return;
    const now = performance.now();
    const real = (now - this.then) / 1000;
    const dt = Math.min(0.1, real);
    this.then = now;
    if (!Q().keptShadow || !dt) return;
    const { dir, was, way } = this;
    const place = ground.matrix;
    dir.copy(sunDir).transformDirection(_m.copy(place).invert());
    way.subVectors(dir, was);
    // (as fast as it seems on the screen, whatever turns it)
    this.rate += (way.length() / real - this.rate) * Math.min(1, real * 5);
    was.copy(dir);
    const lasts = STEP / Math.max(1e-9, this.rate);
    this.fast = lasts < (this.fast ? LONG : SHORT);
    const { smoothstep } = THREE.MathUtils;
    const most =
      ground.visible && !this.fast
        ? smoothstep(sunDir.dot(up), LOW[0], LOW[1]) *
          (1 - smoothstep(far, FAR[0], FAR[1]))
        : 0;
    if (now - this.looked > LOOK * 1000 && most) {
      this.looked = now;
      this.stands = castersOn(ground)
        .map((o) => `${o.geometry.id} ${placeIn(place, o)}`)
        .join();
    }
    if (this.next.there && !this.next.drawing && most && !this.blending) {
      const off = this.on.dir.angleTo(dir);
      const past = _v.subVectors(dir, this.on.dir).dot(way) > 0;
      if (
        !this.has ||
        this.drawn !== this.stands ||
        off > STEP ||
        (past && off > STEP / 2)
      ) {
        // (For where the sun is halfway through its time.)
        _v.copy(dir);
        if (way.lengthSq() > 0) _v.addScaledVector(way.normalize(), STEP / 2);
        const all = castersOn(ground);
        if (all.length) this.next.begin(all, place, _v.normalize());
        this.drawn = this.stands;
        this.blending = all.length > 0;
        this.blend = 0;
      }
    }
    if (this.blending && !this.next.drawing) {
      this.blend = this.has ? Math.min(1, this.blend + dt / BLEND) : 1;
      if (this.blend === 1) {
        [this.on.much.value, this.next.much.value] = [0, 0];
        [this.on, this.next] = [this.next, this.on];
        this.blending = false;
        this.has = true;
        this.blend = 0;
      }
    }
    const to = this.has ? most : 0;
    this.much += THREE.MathUtils.clamp(to - this.much, -dt / COME, dt / COME);
    if (!this.much && !most) {
      // (What there is, is of another hour.)
      this.has = this.blending = false;
      this.next.forget();
    }
    this.spill.value =
      SPILL * this.much * (1 - smoothstep(sunDir.dot(up), 0, HIGH));
    const b = smoothstep(this.blend, 0, 1);
    this.on.much.value = this.much * (1 - b);
    this.next.much.value = this.much * b;
    if (this.next.drawing) ground.updateWorldMatrix(true, true); // (for those that are hidden)
    this.on.place(place);
    this.next.place(place);
  }
  private blending = false;
}
const _v = new THREE.Vector3();
/** Where it is on the ground, to 5 cm. */
function placeIn(ground: THREE.Matrix4, o: THREE.Object3D) {
  _v.setFromMatrixPosition(o.matrixWorld).applyMatrix4(
    _m.copy(ground).invert(),
  );
  return _v
    .toArray()
    .map((x) => Math.round(x * 20))
    .join(" ");
}
