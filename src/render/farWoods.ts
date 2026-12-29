// The woods where trees, and what grows on other worlds, are too far off to be drawn: pictures of them that face the camera, one each at first, then of
// clumps. Where each stands comes with the ground's tiles (chunkWorker.ts), by the same chances as the trees themselves, so
// that a tree and its picture are in the same place, as high and of the same color. All of them are one draw.
import * as THREE from "three/webgpu";
import {
  abs,
  atan,
  attribute,
  cameraViewMatrix,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  hash,
  interleavedGradientNoise,
  length,
  max,
  mix,
  modelWorldMatrix,
  normalize,
  positionGeometry,
  screenCoordinate,
  select,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { CLUMP, EVEN, FAR_KINDS, TURNED, WOOD } from "../terrain/scatter";
import { comesLater } from "./ahead";
import { plantPicture, throughYear } from "./flora";
import { HANDS_OVER, SCATTER_RANGE } from "./scatterMesh";
import { groundLit } from "./sharedLights";
import { BARE, SNOW, SNOW_COLOR } from "./snowfall";
import { leafless } from "./treeShadow";
import { setTurn } from "./turn";
import { greenery, settled, strongly } from "./vivid";

type Node = any;
/** From how many sides one of a kind is pictured: those that look the same all round, once. */
const SIDES = (kind: string) => (EVEN.has(kind) ? 1 : 8);
/** Below each other: from the side, and from higher and higher over it. rad. */
const TILTS = [0, 0.22, 0.6, 1.2];
const CELL = 160; // dots along one picture
const APART = 1.45; // how far out the plants of a clump stand, in heights of one
const GONE = [5_500, 7_200]; // m: between these each has its own end, where it dissolves
/** Those that have leaves, and lose them: the first of FAR_KINDS. */
const LEAFY = 2;

/** Side by side for each kind: one (from each of its sides), and a clump; of the broad-leaved tree one in leaf, one bare, then clumps: in leaf, half bare, bare. */
interface Column {
  kind: string;
  /** The plant itself is turned so far, rad. */
  turn: number;
  many: number;
  bald: number;
  /** Half a picture's width, and its height seen from the side, in plant heights. */
  wide: number;
  high: number;
}

/** The pictures, drawn once: the colors (a: whether there is anything), and which way each spot faces (r, g), leaf (b), its light (a). */
class Pictures {
  readonly color: THREE.RenderTarget;
  readonly faces: THREE.RenderTarget;
  readonly columns: Column[] = [];
  /** Of each of FAR_KINDS: its first column, how unlike each other they are, how much they glow. */
  readonly first = FAR_KINDS.map(() => 0);
  readonly spread = FAR_KINDS.map(() => 0);
  readonly glow = FAR_KINDS.map(() => 0);
  readonly sides = FAR_KINDS.map(SIDES);
  /** They are drawn once the shaders for that are there. */
  there = false;
  private readonly plants = new Map<string, ReturnType<typeof plantPicture>>();

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    kinds: ReadonlySet<string>,
  ) {
    const own = (key: string) =>
      uniform(0).onObjectUpdate(
        ({ object }) => (object?.userData[key] as number) ?? 0,
      );
    const bare = own("bare");
    const shift = own("shift");
    const { plants } = this;
    FAR_KINDS.forEach((kind, i) => {
      if (!kinds.has(kind)) return;
      const plant = plantPicture(kind, bare, shift);
      comesLater(plant.color);
      comesLater(plant.faces);
      plants.set(kind, plant);
      this.first[i] = this.columns.length;
      this.spread[i] = plant.spread;
      this.glow[i] = plant.glow;
      const p = plant.shape.attributes.position;
      let out = 0;
      let top = 0;
      for (let k = 0; k < p.count; k++) {
        out = Math.max(out, Math.hypot(p.getX(k), p.getZ(k)));
        top = Math.max(top, Math.abs(p.getY(k) - 0.5));
      }
      const n = this.sides[i];
      const ones = Array.from({ length: n }, (_, k) => [
        1,
        0,
        n > 1 ? (k / n) * Math.PI * 2 : 0,
      ]);
      const more =
        kind === "tree"
          ? [
              [1, 1, 0],
              [CLUMP, 0, 0],
              [CLUMP, 2, 0],
              [CLUMP, CLUMP, 0],
            ]
          : [[CLUMP, 0, 0]];
      for (const [many, bald, turn] of [...ones, ...more])
        this.columns.push({
          kind,
          turn,
          many,
          bald,
          wide: (many > 1 ? APART : 0) + out * 1.05,
          high: top * 1.05 + 0.02,
        });
    });
    const sheet = (type: THREE.TextureDataType) =>
      new THREE.RenderTarget(CELL * this.columns.length, CELL * TILTS.length, {
        type,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: true,
      });
    this.color = sheet(THREE.HalfFloatType);
    this.faces = sheet(THREE.UnsignedByteType);
    this.draw();
  }
  /** True: they have been drawn. Else that is done now, if it can be. */
  ready() {
    if (!this.there && !this.waits()) this.draw();
    return this.there;
  }
  private waits() {
    return [...this.plants.values()].some(
      (p) => p.color.userData.coming || p.faces.userData.coming,
    );
  }
  /** The first time only asks for the shaders, where they aren't there. */
  private draw() {
    const { renderer, plants } = this;
    const scene = new THREE.Scene();
    const tilted = new THREE.Group();
    scene.add(tilted);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
    cam.position.z = 20;
    const before = renderer.getRenderTarget();
    const had = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    const auto = renderer.autoClear;
    renderer.setClearColor(0x000000, 0);
    for (const rt of [this.color, this.faces]) {
      renderer.setRenderTarget(rt);
      renderer.clear();
    }
    renderer.autoClear = false;
    this.columns.forEach(({ kind, turn, many, bald, wide, high }, column) => {
      const plant = plants.get(kind)!;
      tilted.clear();
      for (let i = 0; i < many; i++) {
        const m = new THREE.Mesh(plant.shape);
        const a = i * 2.4 + 0.5;
        const out =
          many > 1 ? 0.25 + (APART - 0.25) * Math.sqrt(i / (many - 1)) : 0;
        m.position.set(Math.cos(a) * out, -0.5, Math.sin(a) * out);
        m.scale.setScalar(many > 1 ? 0.72 + 0.32 * ((i * 0.618) % 1) : 1);
        m.rotation.y = turn + i * 1.7;
        m.userData.shift = many > 1 ? (i * 0.618 + 0.1) % 1 : 0.5;
        m.userData.bare = +(i < bald);
        m.userData.early = true; // (nothing of them is shown before they are all there)
        tilted.add(m);
      }
      TILTS.forEach((tilt, row) => {
        tilted.rotation.x = tilt;
        const h = high * Math.cos(tilt) + wide * Math.sin(tilt);
        Object.assign(cam, { left: -wide, right: wide, top: h, bottom: -h });
        cam.updateProjectionMatrix();
        for (const what of ["color", "faces"] as const) {
          const rt = this[what];
          rt.viewport.set(column * CELL, row * CELL, CELL, CELL);
          rt.scissor.set(column * CELL, row * CELL, CELL, CELL);
          rt.scissorTest = true;
          for (const m of tilted.children)
            (m as THREE.Mesh).material = plant[what];
          renderer.setRenderTarget(rt);
          renderer.render(scene, cam);
        }
      });
    });
    renderer.autoClear = auto;
    renderer.setClearColor(had, alpha);
    renderer.setRenderTarget(before);
    if (this.waits()) return;
    this.there = true;
    this.drop();
  }
  private drop() {
    for (const { shape, color, faces } of this.plants.values()) {
      shape.dispose();
      color.dispose();
      faces.dispose();
    }
    this.plants.clear();
  }
  dispose() {
    this.drop();
    this.color.dispose();
    this.faces.dispose();
  }
}

const list = (all: readonly number[], i: Node): Node =>
  uniformArray([...all], "float").element(i.toInt());
/** Every other one is seen in a mirror, or the clumps would all be alike. (Not one that is pictured from its own side.) */
const flip = (tall: Node, sides: Node, clump: Node): Node =>
  hash(tall.mul(1e3).add(0.5).floor())
    .greaterThan(0.5)
    .and(sides.lessThan(1.5).or(clump.greaterThan(0.5)))
    .select(-1, 1);

/**
 * s: a clump gives way to the trees of finer ground, or they to it, dot by dot and at full height (a whole patch that grows or
 * shrinks is seen from far off): each takes so long, and waits up to so long before it, those that go a little longer.
 */
const TAKES = 0.4;
const WAITS = 2.6;
const LINGERS = 0.5;
/** So often the shadows are drawn again meanwhile, s. */
const AGAIN = 0.4;

/** Of a tile: where it is, its pictures' places, and what those are counted from (planet-fixed). */
interface Tile {
  face: number;
  level: number;
  ix: number;
  iy: number;
  woods: Float32Array | null;
  center: Vec3 | null;
}

/** One as it was when last shown (its own woods may be let go of since). */
interface Shown {
  of: Tile;
  woods: Float32Array;
  center: Vec3;
  /** When it came or went, s, and which of its plants grow or shrink for it. 0: long ago. */
  t: number;
  moves: ReadonlySet<number>;
}
const NONE: ReadonlySet<number> = new Set();
/** Does one of them lie on the other? */
const lies = (a: Tile, b: Tile): boolean => {
  if (a.level > b.level) return lies(b, a);
  const by = b.level - a.level;
  return a.face === b.face && b.ix >> by === a.ix && b.iy >> by === a.iy;
};
/** Those of FAR_KINDS that stand in clumps there. */
const clumped = (woods: Float32Array) => {
  const kinds = new Set<number>();
  for (let i = 3; i < woods.length; i += 4)
    if (Math.floor(woods[i]) % 4 === WOOD.clump)
      kinds.add(Math.floor(woods[i] / 4));
  return kinds;
};

export class FarWoods {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private places = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
  /** When each came (+) or went (−), s; 0: it has always been there. */
  private moves = new THREE.InstancedBufferAttribute(new Float32Array(1), 1);
  private readonly uNow = uniform(0);
  private of: Shown[] = [];
  private going: Shown[] = [];
  private middle: Vec3 = [0, 0, 0];
  private readonly uMiddle = uniform(new THREE.Vector3());
  /** The camera, from there, planet-fixed. */
  private readonly uEye = uniform(new THREE.Vector3());
  private readonly pictures: Pictures;

  /**
   * kinds: what grows there. seasons: the plants close by have them, and snow (no kernel, as in a headset: they don't).
   * soil: the ground's color at a place (planet-fixed), where they take some of it.
   */
  constructor(
    renderer: THREE.WebGPURenderer,
    kinds: ReadonlySet<string>,
    private readonly seasons: boolean,
    soil?: (at: Node) => Node,
  ) {
    const plane = new THREE.PlaneGeometry(2, 2);
    this.geometry.setAttribute("position", plane.attributes.position);
    this.geometry.setIndex(plane.index);
    this.geometry.setAttribute("wood", this.places);
    this.geometry.setAttribute("moves", this.moves);
    this.geometry.instanceCount = 0;
    this.pictures = new Pictures(renderer, kinds);
    this.mesh = new THREE.Mesh(this.geometry, this.look(soil));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** The pictures are there. */
  ready() {
    return this.pictures.ready();
  }

  /** Which picture each is drawn with, seen along `way` (from its root; up: there) by an eye at `eye` (from the middle). */
  private picked(eye: Node, way: (root: Node, up: Node) => Node) {
    const { columns, first, sides } = this.pictures;
    const { seasons } = this;
    const wood = attribute("wood", "vec4") as Node;
    const root = wood.xyz;
    const what = wood.w.floor().toVar();
    const which = what.mod(4).toVar();
    const clump = which.equal(WOOD.clump).select(float(1), float(0));
    const kind = what.div(4).floor().toVar();
    const tall = wood.w.fract().mul(128).toVar();
    const up: Node = normalize(root.add(this.uMiddle)).toVar();
    const far = length(eye.sub(root)).toVar();
    // Which of the pictures is the nearest to how it is seen.
    const to = way(root, up).toVar();
    const e = dot(to, up).toVar();
    const row = [0.11, 0.41, 0.9]
      .reduce(
        (n: Node, a) => n.add(e.greaterThan(Math.sin(a)).select(1, 0)),
        float(0),
      )
      .toVar();
    // How far a wood has dropped its leaves: all or none of a tree, and of a clump by halves.
    const share: Node = seasons ? BARE.mul(0.95) : float(0);
    const lot = tall.mul(71).fract();
    const bared = seasons
      ? leafless(tall).select(float(1), float(0))
      : float(0);
    // From which side: by how it is turned (chunkWorker.ts has the same axes), and where one looks from.
    const n = list(sides, kind).toVar();
    const x = normalize(
      cross(
        abs(up.y)
          .greaterThan(0.9)
          .select(vec3(1, 0, 0), vec3(0, 1, 0)),
        up,
      ),
    ).toVar();
    const from = atan(dot(to, cross(up, x)), dot(to, x));
    // (Local x is turned by the yaw toward up × x, and local z lies a quarter turn before it.)
    const side = tall
      .mul(TURNED)
      .fract()
      .mul(2 * Math.PI)
      .sub(from)
      .sub(Math.PI / 2)
      .div(2 * Math.PI)
      .mul(n)
      .add(0.5)
      .floor()
      .mod(n);
    const column = list(first, kind)
      .add(
        kind
          .equal(0)
          .select(
            mix(bared, share.mul(2).add(lot).floor().clamp(0, 2).add(2), clump),
            mix(side, n, clump),
          ),
      )
      .toVar();
    const wide = list(
      columns.map((c) => c.wide),
      column,
    ).toVar();
    const high = list(
      columns.map((c) => c.high),
      column,
    )
      .mul(list(TILTS.map(Math.cos), row))
      .add(wide.mul(list(TILTS.map(Math.sin), row)))
      .toVar();
    // (Small ones without leaves, which would be specks, go sooner.)
    const gone = kind
      .lessThan(LEAFY)
      .select(float(GONE[1]), tall.mul(400).min(GONE[1]))
      .toVar();
    // How high it is from there: at its own end it goes into the ground.
    const end = gone.mul(
      tall
        .mul(37)
        .fract()
        .mul(1 - GONE[0] / GONE[1])
        .oneMinus(),
    );
    const moves = attribute("moves", "float") as Node;
    // Come or gone so long ago, less its own wait.
    const since = this.uNow
      .sub(abs(moves))
      .sub(tall.mul(53).fract().mul(WAITS))
      .div(TAKES)
      .toVar();
    /** How much of its dots there are, 0..1. */
    const there = smoothstep(end, end.mul(0.93), far)
      .mul(
        moves
          .equal(0)
          .select(
            float(1),
            moves
              .greaterThan(0)
              .select(
                since.clamp(0, 1),
                since.sub(LINGERS).clamp(0, 1).oneMinus(),
              ),
          ),
      )
      .toVar();
    const size = there.greaterThan(0).select(tall, 0).toVar();
    const g = positionGeometry;
    const across = g.x.mul(flip(tall, n, clump));
    const at = varying(
      vec2(
        column.add(across.mul(0.49).add(0.5)).div(columns.length),
        row.add(g.y.mul(-0.49).add(0.5)).div(TILTS.length),
      ),
    ) as Node;
    const dots = at.mul(vec2(columns.length * CELL, TILTS.length * CELL));
    const lod = max(length(dFdx(dots)), length(dFdy(dots)))
      .max(1)
      .log2()
      .min(4.5)
      .toVar();
    const tilt = list(TILTS, row);
    return {
      root,
      up,
      which,
      clump,
      kind,
      tall,
      far,
      e,
      row,
      tilt,
      wide,
      high,
      size,
      there,
      at,
      lod,
    };
  }

  /**
   * Their shadows on level ground, as a mesh over a map: each the outline that the sun sees, laid out away from it.
   * sun: toward it, planet-fixed; from: the middle from the map's; x, z: the map's axes; half: m from its middle to its edge;
   * pole: where the shadow of a pole one meter high falls; eye: the camera.
   */
  shadows(on: {
    sun: Node;
    from: Node;
    x: Node;
    z: Node;
    half: Node;
    pole: Node;
    eye: Node;
  }) {
    const { root, tilt, wide, high, size, there, at, lod } = this.picked(
      on.eye,
      () => on.sun,
    );
    const g = positionGeometry;
    const long = length(on.pole);
    const dir = long
      .greaterThan(1e-3)
      .select(on.pole.div(max(long, 1e-3)), vec2(1, 0))
      .toVar();
    // (Its foot stays at the plant's, whichever picture it is.)
    const out = g.y
      .mul(high)
      .add(cos(tilt).mul(0.5))
      .mul(long.mul(long).add(1).sqrt());
    const p = root.add(on.from).toVar();
    const foot: Node = vec2(dot(p, on.x), dot(p, on.z)).toVar();
    const spot: Node = foot
      .add(dir.mul(out).mul(size))
      .add(vec2(dir.y.negate(), dir.x).mul(g.x.mul(wide)).mul(size))
      .div(on.half);
    const mat = comesLater(
      new THREE.MeshBasicNodeMaterial({
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: THREE.DoubleSide,
      }),
    );
    mat.vertexNode = vec4(spot, 0.5, 1);
    mat.blending = THREE.CustomBlending; // what overlaps darkens, never past full
    mat.blendSrc = THREE.OneFactor;
    mat.blendDst = THREE.OneMinusSrcColorFactor;
    const seen: Node = texture(this.pictures.color.texture, at);
    const dark = seen.level(lod).a.mul(varying(there)).toVar();
    // And in a, how far toward the sun the one stands that casts it, of those that do the farthest: for plants behind it.
    const sunward = varying(
      dot(foot, dir).div(on.half).mul(-0.5).add(0.5).clamp(0.01, 1),
    ) as Node;
    mat.blendEquationAlpha = THREE.MaxEquation;
    mat.blendSrcAlpha = THREE.OneFactor;
    mat.blendDstAlpha = THREE.OneFactor;
    mat.colorNode = vec3(dark);
    mat.opacityNode = dark.greaterThan(0.5).select(sunward, 0);
    const mesh = new THREE.Mesh(this.geometry, mat);
    mesh.frustumCulled = false;
    return mesh;
  }
  /** While some still come or go, s; and when their shadows were last due. */
  private until = 0;
  private last = 0;
  /** Counts how often there were others, or more or less of them, to cast shadows. */
  version = 0;
  /** What the places are counted from, planet-fixed. */
  get from() {
    return this.middle;
  }

  private look(soil?: (at: Node) => Node) {
    const { seasons } = this;
    const { color, faces, spread, glow, sides } = this.pictures;
    const to = (root: Node): Node => (this.uEye as Node).sub(root);
    const {
      root,
      up,
      which,
      clump,
      kind,
      tall,
      far,
      e,
      row,
      wide,
      high,
      size: full,
      there,
      at,
      lod,
    } = this.picked(this.uEye, (r) => normalize(to(r)));
    const way = to(root).div(far).toVar();
    const right: Node = normalize(cross(up, way).add(vec3(1e-5, 0, 0))).toVar();
    const over: Node = cross(way, right).toVar();
    const range = list(
      FAR_KINDS.map((k) => SCATTER_RANGE[k]),
      kind,
    ).toVar();
    const size = full
      .mul(
        which
          .equal(WOOD.past)
          .select(
            smoothstep(range.mul(0.78), range.mul(HANDS_OVER), far),
            float(1),
          ),
      )
      .toVar();
    const g = positionGeometry;
    const mat = new THREE.MeshLambertNodeMaterial();
    // (Toward the camera by as much as it is high, or its foot would be in the ground.)
    mat.positionNode = root
      .add(up.mul(size.mul(0.5)))
      .add(way.mul(size.mul(high).mul(row.greaterThan(0).select(1, 0))))
      .add(right.mul(g.x.mul(wide).mul(size)))
      .add(over.mul(g.y.mul(high).mul(size)));
    // (All that the dots need of it in one: few numbers can go from corners to dots.)
    const sent = varying(vec4(tall, clump, kind, e)) as Node;
    const height = sent.x.mul(1e3).add(0.5).floor().div(1e3).toVar();
    const c = (texture(color.texture, at) as Node).level(lod).toVar();
    const f = (texture(faces.texture, at) as Node).level(lod).toVar();
    const some = max(c.a, 0.01);
    const face = f.div(some).toVar();
    const bald = face.b.greaterThan(0.72).and(sent.z.lessThan(0.5)).toVar();
    // (Smaller, a picture is thinner: as much of it stays all the same. Between bare twigs there is more to see through.)
    const dots = interleavedGradientNoise(
      screenCoordinate.xy.add(height.mul(97).floor()),
    );
    mat.maskNode = c.a
      .greaterThan(
        mix(
          float(0.5),
          // (Thin crystals grow fat instead.)
          bald.or(sent.z.greaterThan(LEAFY - 0.5)).select(0.42, 0.22),
          lod.div(4.5),
        ),
      )
      .and((varying(there) as Node).greaterThan(dots));
    const sort = sent.z.add(0.5).floor().toVar();
    const grown = sort.lessThan(LEAFY).toVar();
    const leafy = grown.select(smoothstep(0.1, 0.35, face.b), 0).toVar();
    const nx = face.r
      .mul(2)
      .sub(1)
      .mul(flip(height, list(sides, sort), sent.y));
    const ny = face.g.mul(2).sub(1);
    const nz = sqrt(max(float(1).sub(nx.mul(nx)).sub(ny.mul(ny)), 0.02));
    const seen = (v: Node): Node =>
      varying(
        cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(v, 0))).xyz,
      ) as Node;
    const across = seen(over).toVar();
    const toward = seen(way).toVar();
    mat.normalNode = normalize(
      seen(right)
        .mul(nx)
        .add(across.mul(ny))
        .add(toward.mul(nz))
        .add(
          across
            .mul(sqrt(sent.w.mul(sent.w).oneMinus().max(0)))
            .add(toward.mul(sent.w))
            .mul(0.35)
            .mul(leafy),
        ),
    );
    // (In a clump each tree is of its own color.)
    const each = select(
      grown,
      select(bald, face.b.sub(0.8).mul(5), face.b.sub(0.4).mul(4)),
      face.b,
    )
      .clamp(0, 1)
      .mul(7)
      .floor()
      .div(7);
    const own = (k: number): Node =>
      height
        .mul(k)
        .fract()
        .add(each.mul(sent.y).mul((k % 7) + 3.3))
        .fract();
    const base = c.rgb.div(some).toVar();
    const leaves = face.b.greaterThan(0.25);
    const shade = base.g.mul(3.2).add(0.35);
    const tone = seasons
      ? select(sort.equal(0), throughYear(base, leaves, shade, own, bald), base)
      : base;
    const luck = (k: number): Node =>
      hash(
        height
          .mul(1e3)
          .add(0.5)
          .floor()
          .add(k * 977),
      );
    const tint = own(17).mul(2).sub(1).mul(list(spread, sort)).add(1);
    // (What has no leaves is drawn close by with its color twice over: flora.ts.)
    const lit = tone.mul(
      select(
        grown,
        vec3(mix(float(1), face.a.mul(0.95).add(0.5), leafy)),
        base,
      ),
    );
    const plain = lit.mul(tint).mul(mix(vec3(1), vec3(1.05, 1, 0.9), luck(3)));
    const shown = soil
      ? settled(plain, varying(soil(root.add(this.uMiddle))))
      : plain;
    if (glow.some((g) => g > 0)) mat.emissiveNode = base.mul(list(glow, sort));
    mat.colorNode = seasons
      ? mix(
          shown,
          SNOW_COLOR,
          select(
            grown,
            smoothstep(0.1, 0.9, ny).mul(0.75).mul(leafy),
            smoothstep(0.2, 0.75, ny).mul(0.85),
          ).mul(SNOW),
        )
      : shown;
    // (the half of it that is the ground's colour is not made stronger)
    strongly(mat, greenery(luck(29)).mul(soil ? 0.5 : 1));
    return groundLit(mat);
  }

  /** drawn: the ground's tiles now shown; bodyRel: the planet's middle, scene axes; eye: the camera, from it, planet-fixed. */
  show(
    drawn: readonly Tile[],
    bodyRel: Vec3,
    body: Body,
    spin: number,
    eye: Vec3,
  ) {
    const had = this.pictures.there;
    const has = this.ready()
      ? drawn.filter((n) => n.woods?.length && n.center)
      : [];
    this.mesh.visible = has.length > 0;
    if (!has.length) return;
    if (!had) this.version++;
    const now = (this.uNow.value = performance.now() / 1000);
    if (now < this.until && now > this.last + AGAIN) {
      this.last = now;
      this.version++;
    }
    if (
      has.length !== this.of.length ||
      has.some((n, i) => n !== this.of[i].of || n.woods !== this.of[i].woods)
    )
      this.gather(has);
    const [x, y, z] = this.middle;
    setTurn(this.mesh, body, spin);
    this.mesh.position
      .set(x, y, z)
      .applyQuaternion(this.mesh.quaternion)
      .add(new THREE.Vector3(...bodyRel));
    this.uEye.value.set(eye[0] - x, eye[1] - y, eye[2] - z);
  }
  private gather(has: Tile[]) {
    const now = this.uNow.value;
    const old = new Map(this.of.map((s) => [s.of, s]));
    const stay = new Set(has);
    const left = this.of.filter((s) => !stay.has(s.of));
    // Which plants of a tile that came or went stand elsewhere on what took its place: those in clumps, there or here.
    const change = (s: Tile, woods: Float32Array, others: Shown[]) => {
      const under = others.filter((o) => lies(o.of, s));
      if (!under.length) return NONE;
      const kinds = clumped(woods);
      for (const o of under) for (const k of clumped(o.woods)) kinds.add(k);
      return kinds;
    };
    const fresh: Shown[] = [];
    this.of = has.map((n) => {
      const was = old.get(n);
      if (was?.woods === n.woods) return was;
      const woods = n.woods!;
      const moves = change(n, woods, left);
      const s = { of: n, woods, center: n.center!, t: now, moves };
      fresh.push(s);
      return s;
    });
    this.going = this.going.filter(
      (s) => now - s.t < TAKES * (1 + LINGERS) + WAITS && !stay.has(s.of),
    );
    for (const s of left) {
      const moves = change(s.of, s.woods, fresh);
      if (moves.size) this.going.push({ ...s, t: now, moves });
    }
    this.version++;
    this.last = now;
    if (fresh.some((s) => s.moves.size))
      this.until = now + TAKES * (1 + LINGERS) + WAITS + AGAIN;
    const m = (this.middle = has[0].center!);
    this.uMiddle.value.set(...m);
    const shown = [...this.of, ...this.going];
    const n = shown.reduce((s, t) => s + t.woods.length, 0);
    if (n > this.places.array.length) {
      this.places = new THREE.InstancedBufferAttribute(
        new Float32Array(Math.ceil((n * 1.4) / 4) * 4),
        4,
      );
      this.places.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute("wood", this.places);
      this.moves = new THREE.InstancedBufferAttribute(
        new Float32Array(this.places.count),
        1,
      );
      this.moves.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute("moves", this.moves);
    }
    const all = this.places.array as Float32Array;
    const when = this.moves.array as Float32Array;
    const staying = this.of.length;
    let o = 0;
    for (const [k, { woods, center, t, moves }] of shown.entries()) {
      const [x, y, z] = center.map((c, i) => c - m[i]);
      const goes = k >= staying;
      const settled = !moves.size || now - t > TAKES + WAITS;
      for (let i = 0; i < woods.length; i += 4) {
        const w = woods[i + 3];
        const moving = moves.has(Math.floor(w / 4));
        if (goes && !moving) continue;
        when[o / 4] = goes ? -t : settled || !moving ? 0 : t;
        all[o++] = woods[i] + x;
        all[o++] = woods[i + 1] + y;
        all[o++] = woods[i + 2] + z;
        all[o++] = w;
      }
    }
    this.moves.clearUpdateRanges();
    this.moves.addUpdateRange(0, o / 4);
    this.moves.needsUpdate = true;
    this.places.clearUpdateRanges();
    this.places.addUpdateRange(0, o);
    this.places.needsUpdate = true;
    this.geometry.instanceCount = o / 4;
  }
  dispose() {
    this.pictures.dispose();
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
