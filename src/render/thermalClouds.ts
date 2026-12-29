// The small clouds that stand on rising air: each a few hundred metres wide, flat below, on its own in the sky.
// Each is drawn with care into a picture of its own, a tile of one sheet, and only drawn again once it would look different:
// seen from another side, by another sun, or grown. One a frame at most. A frame then costs one read of a tile where a cloud
// is, for the full sky (sky.ts) as for the cheap one and the headset (vrSky.ts), where the pictures hang in the scene.
// Within one, or close by, where a flat picture won't do, the full sky marches through that one cloud.
import * as THREE from "three/webgpu";
import {
  Break,
  Fn,
  If,
  Loop,
  clamp,
  cross,
  dot,
  exp,
  float,
  fract,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  texture,
  texture3D,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import { atBody, atWorld } from "../sim/axis";
import type { Body } from "../sim/bodies";
import { risingBy, still, type RisingAir } from "../sim/thermals";
import {
  add,
  cross as crossed,
  dot as dotted,
  len,
  norm,
  scale,
  sub,
  type Vec3,
} from "../sim/vec";

type Node = any;
const MOST = 36; // clouds, and tiles
const SIDE = 6; // tiles along the sheet
const HEADS = 18; // round lumps a cloud is heaped up of
const REACH = 14_000; // m
const HIGH = 30_000; // m up: they are too small to see from there
const NEAR = 1.7; // of its radius: closer, its picture won't do

/** d: the way to it from the planet's middle, planet-fixed; m across, m tall; life: 0 to 1 it grows, on to 2 it comes apart. */
export interface Thermal {
  d: Vec3;
  wide: number;
  tall: number;
  life: number;
  seed: number;
  /** How much of it there is to see, 0..1: it comes out of clear air, and goes back into it. */ there: number;
}
/** One cloud and the picture there is of it. */
interface Slot {
  c: Thermal;
  tile: number;
  /** Its own axes, planet-fixed: east, up, north. */ axes: [Vec3, Vec3, Vec3];
  /** How it differs from the next (ways), and m from its foot to its middle. */
  way: ReturnType<typeof ways>;
  middle: number;
  /** m round its middle that hold all of it. */ r: number;
  /** As it was drawn: from where (its own axes), by which sun, how far on in life, at what share of the tile. Null: never. */
  drawn: {
    eye: Vec3;
    sun: Vec3;
    life: number;
    part: number;
    /** The picture's two sides, planet-fixed. */
    right: Vec3;
    over: Vec3;
  } | null;
  // Worked out anew for each frame. The way from its middle to the camera and to the sun, in its own axes, and how far that is.
  readonly to: Vec3;
  readonly light: Vec3;
  far: number;
}
/** v in a cloud's own axes, put in out. */
function own({ axes }: Slot, v: Vec3, out: Vec3) {
  for (let i = 0; i < 3; i++) out[i] = dotted(v, axes[i]);
}
/** And the other way. */
const fixed = ({ axes: [e, u, n] }: Slot, v: Vec3): Vec3 =>
  add(add(scale(e, v[0]), scale(u, v[1])), scale(n, v[2]));
const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const Z: Vec3 = [0, 0, 1];
const chance = (seed: number, k: number) => {
  const x = Math.sin(seed * 91.7 + k * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};
/** How one differs from the next. foot: m its foot is over where clouds begin; loose: 0 firm to 1 falling apart; thin: how thick it is, of the thickest. */
function ways({ seed, life }: Thermal) {
  const young = 1 - Math.min(1, life);
  return {
    foot: -70 + 330 * chance(seed, 90) ** 1.5,
    loose: Math.max(
      Math.max(0, life - 1),
      0.32 * chance(seed, 91) ** 2 + 0.2 * young,
    ),
    thin: (0.4 + 0.6 * chance(seed, 92)) * (1 - 0.5 * young),
  };
}
const vectors = (n: number) =>
  Array.from({ length: n }, () => new THREE.Vector4());

/** What a cloud is made of, for a march: its lumps, and (half its width, its height, how loose, its seed). */
class Heap {
  readonly heads = uniformArray(vectors(HEADS));
  readonly form = uniform(new THREE.Vector4(1, 1, 0, 0));
  readonly thin = uniform(1);
  set(c: Thermal) {
    const rnd = (k: number) => chance(c.seed, k);
    const w = c.wide / 2;
    const h = heightOf(c);
    // A broad low body, a ring of uneven ones round it, and heads that boil up over them in one to three towers, the first
    // the highest, where it rises most. Some are long and narrow.
    const a = rnd(30) * Math.PI * 2;
    const narrow = 1 - 0.42 * rnd(33);
    const [ca, sa] = [Math.cos(a), Math.sin(a)];
    const put = (i: number, x: number, y: number, z: number, r: number) => {
      const less = (z * ca - x * sa) * (1 - narrow); // (what it is aside of its long way)
      (this.heads.array[i] as THREE.Vector4).set(
        x + less * sa,
        y,
        z - less * ca,
        r,
      );
    };
    const towers = 1 + Math.floor(rnd(31) * 2.99);
    const [lx, lz] = [Math.cos(a) * w * 0.25, Math.sin(a) * w * 0.25];
    put(0, 0, h * 0.16, 0, Math.min(w * 0.6 * narrow, h * 0.62));
    put(1, lx * 0.8, h * 0.42, lz * 0.8, Math.min(w * 0.46, h * 0.4));
    for (let i = 2; i < 9; i++) {
      const b = ((i - 2 + rnd(i) * 0.8) / 7) * Math.PI * 2;
      const r = w * (0.2 + 0.17 * rnd(i + 20));
      const out = w * (0.92 - 0.25 * rnd(i + 10)) - r * 0.75;
      put(
        i,
        Math.cos(b) * out,
        r * (0.2 + 0.4 * rnd(i + 60)),
        Math.sin(b) * out,
        r,
      );
    }
    for (let i = 9; i < HEADS; i++) {
      const tower = (i - 9) % towers;
      const last = Math.ceil((HEADS - 9 - tower) / towers) - 1;
      const up = Math.floor((i - 9) / towers) / last;
      const top = tower ? 0.45 + 0.4 * rnd(70 + tower) : 1;
      const high = 0.3 + 0.7 * up ** 0.8;
      const b = a + (i - 9) * 2.4 + rnd(i) * 0.9;
      const r = Math.min(w, h) * (0.3 - 0.07 * high + 0.09 * rnd(i + 40));
      const out =
        w *
        (towers > 1 ? 0.36 : 0.62) *
        (1.12 - 0.85 * high) *
        (0.6 + 0.6 * rnd(i + 50));
      // Where the tower stands: the first over the middle or near it, the others along the long way of it.
      const on =
        tower === 1 ? -0.5 : tower === 2 ? 0.62 : towers > 1 ? 0.12 : 0;
      put(
        i,
        lx * high * 1.3 + ca * w * on + Math.cos(b) * out,
        Math.max(r * 0.4, h * high * top - r),
        lz * high * 1.3 + sa * w * on + Math.sin(b) * out,
        r,
      );
    }
    const { loose, thin } = ways(c);
    this.thin.value = thin;
    this.form.value.set(w, h, loose, c.seed);
  }
}
const heightOf = (c: Thermal) => c.tall * Math.min(1, 0.4 + 0.6 * c.life);

/** m to the skin of it from q (less than 0: inside), about; q: its own axes, from the middle of its foot. fine: with its small billows. */
function skin(q: Node, heap: Heap, shape: Node, fine: boolean): Node {
  const { form } = heap as { form: Node };
  const w = form.x;
  const old = form.z;
  const k = w.mul(0.1);
  const d = float(1e6).toVar();
  for (let i = 0; i < HEADS; i++) {
    const s: Node = heap.heads.element(i);
    const e = length(q.sub(s.xyz)).sub(s.w);
    const f = clamp(float(0.5).add(d.sub(e).div(k).mul(0.5)), 0, 1);
    d.assign(mix(d, e, f).sub(k.mul(f).mul(f.oneMinus())));
  }
  const at = q.add(vec3(form.w.mul(911), form.w.mul(377), form.w.mul(613)));
  const lumps = (size: number): Node =>
    texture3D(shape, at.div(size)).r.sub(0.5);
  d.subAssign(lumps(640).mul(w.mul(mix(float(0.42), float(0.8), old))));
  if (fine)
    d.subAssign(
      lumps(230)
        .mul(0.7)
        .add(lumps(83).mul(0.3))
        .mul(w.mul(mix(float(0.26), float(0.45), old))),
    );
  // It has a flat foot while it grows, and none to speak of as it dies.
  const foot = q.y.negate().add(lumps(410).mul(mix(float(10), float(70), old)));
  return max(d, mix(foot, foot.sub(w.mul(0.12)), old)).add(
    old.mul(w).mul(0.16),
  );
}
/** 1/m at so many m to its skin: thin at its edge, where the sky shows through, and thicker inside. */
const thick = (d: Node, heap: Heap): Node => {
  const old = (heap.form as Node).z;
  const deep = mix(float(38), float(120), old);
  const x = clamp(d.negate().div(deep), 0, 1);
  return x
    .mul(x.mul(0.6).add(0.4))
    .mul(mix(float(0.045), float(0.009), old))
    .mul(heap.thin as Node);
};
export type Lit = (h: Node, od: Node, dens: Node, k: Node, d: Node) => Node;

/** Along d from o (its own axes) between t0 and t1: light in rgb, how much is stopped in a. least: m, the shortest step. */
function through(
  o: Node,
  d: Node,
  t0: Node,
  t1: Node,
  steps: Node,
  least: Node,
  bit: Node,
  heap: Heap,
  shape: Node,
  sun: Node,
  bounces: Node,
  lit: Lit,
): Node {
  const L = vec3(0).toVar();
  const T = float(1).toVar();
  const t = t0.add(least.mul(bit)).toVar();
  const { form } = heap as { form: Node };
  Loop(
    { start: 0, end: steps, name: "tk" } as Node,
    (() => {
      If(t.greaterThan(t1).or(T.lessThan(0.01)), () => {
        Break();
      });
      const p = o.add(d.mul(t)).toVar();
      const s = skin(p, heap, shape, true).toVar();
      const go = max(s.mul(0.5), least).toVar();
      const dens = thick(s, heap).toVar();
      If(dens.greaterThan(1e-5), () => {
        const od = float(0).toVar();
        const far = form.x.mul(0.9).div(bounces.mul(bounces));
        Loop(
          { start: 0, end: bounces, name: "tj" } as Node,
          (({ tj }: { tj: Node }) => {
            const j = float(tj);
            const on = j.add(0.5).mul(j.add(0.5)).mul(far);
            od.addAssign(
              thick(skin(p.add(sun.mul(on)), heap, shape, false), heap).mul(
                j.mul(2).add(1).mul(far),
              ),
            );
          }) as Node,
        );
        const tr = exp(dens.mul(go).negate());
        const k = clamp(p.y.div(form.y), 0, 1);
        L.addAssign(lit(p.y, od, dens, k, d).mul(T).mul(tr.oneMinus()));
        T.mulAssign(tr);
      });
      t.addAssign(go);
    }) as Node,
  );
  return vec4(L, T.oneMinus());
}

export class ThermalClouds {
  private slots: Slot[] = [];
  private tile = 0; // dots along one
  private readonly sheet = new THREE.RenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  // The nearest first, scene axes from the planet's middle. Its middle and radius; the picture's two sides, with the tile's
  // number and how much of the tile it fills; half its width, and how much light comes through it.
  private readonly mid = uniformArray(vectors(MOST));
  private readonly right = uniformArray(vectors(MOST));
  private readonly over = uniformArray(vectors(MOST));
  private readonly wide = uniformArray(vectors(MOST));
  private readonly count = uniform(0, "int");
  // The one being drawn, in its own axes.
  private readonly heap = new Heap();
  private readonly uEye = uniform(new THREE.Vector3());
  private readonly uSun = uniform(new THREE.Vector3());
  private readonly uRight = uniform(new THREE.Vector3());
  private readonly uOver = uniform(new THREE.Vector3());
  /** Its radius, the tile's column and row, and how much of the tile. */
  private readonly uTile = uniform(new THREE.Vector4());
  private readonly uSteps = uniform(48, "int");
  private readonly uBounces = uniform(4, "int");
  private readonly quad = new THREE.QuadMesh(new THREE.NodeMaterial());
  // The one close by: the eye and the sun in its axes, and the way from the scene's axes to them.
  private readonly close = new Heap();
  private readonly uCloseEye = uniform(new THREE.Vector3());
  private readonly uCloseSun = uniform(new THREE.Vector3());
  private readonly uCloseTo = uniform(new THREE.Matrix3());
  private readonly uCloseR = uniform(0); // 0: there is none
  private readonly uCloseThere = uniform(1);
  /** The cloud `close` is set to. */
  private closeOf: Thermal | null = null;
  // Used again each frame: a way, and the planet's axes in the scene's.
  private readonly off: Vec3 = [0, 0, 0];
  private readonly turn = {
    x: new THREE.Vector3(),
    y: new THREE.Vector3(),
    z: new THREE.Vector3(),
  };

  constructor(
    private readonly shape: Node,
    private readonly lit: (sun: Node) => Lit,
  ) {
    const mat = new THREE.NodeMaterial();
    mat.blending = THREE.NoBlending;
    mat.fragmentNode = this.picture();
    this.quad.material = mat;
  }

  private placed = { t: NaN, at: [0, 0, 0] as Vec3, calm: false };
  /** What rises about the camera, as it was last looked up. */
  air: RisingAir[] = [];
  /** The clouds on the air that rises about the camera (sim/thermals.ts), looked up now and then. at: planet-fixed, m from the middle. */
  place(b: Body, t: number, at: Vec3) {
    const was = this.placed;
    if (
      Math.abs(t - was.t) < 2 &&
      still.on === was.calm &&
      len(sub(at, was.at)) < 800
    )
      return;
    this.placed = { t, at, calm: still.on };
    const r = len(at);
    const high = r - b.radius >= HIGH;
    if (high && !this.air.length && !this.slots.length) return;
    this.air = high ? [] : risingBy(b, scale(at, 1 / r), t, REACH);
    const { smoothstep: ease } = THREE.MathUtils;
    this.set(
      this.air.map(({ d, wide, life, seed }) => {
        const size = 1.1 + 0.55 * chance(seed, 93);
        const w = wide * size * (0.45 + 0.55 * ease(life, 0, 0.9));
        return {
          d,
          wide: w,
          tall: w * (0.4 + 0.5 * chance(seed, 94)),
          life,
          seed,
          there: ease(life, 0, 0.3) * (1 - ease(life, 1.55, 1.97)),
        };
      }),
    );
  }
  /** These there are, and no others. One that is there already (the same place) keeps its picture. */
  set(list: Thermal[]) {
    const had = new Map(this.slots.map((s) => [s.c.d.join(), s]));
    const next = list.slice(0, MOST).map((c) => had.get(c.d.join()) ?? { c });
    const used = new Set(next.flatMap((s) => ("tile" in s ? [s.tile] : [])));
    const free = Array.from({ length: MOST }, (_, i) => i).filter(
      (i) => !used.has(i),
    );
    this.slots = next.map((s, i) => {
      const c = list[i];
      const up = norm(c.d);
      const east = norm(crossed([0, 1, 0], up));
      const h = heightOf(c);
      const r = Math.hypot(c.wide * 0.62, h * 0.62);
      const now = {
        c,
        axes: [east, up, crossed(east, up)] as Slot["axes"],
        r,
        way: ways(c),
        middle: h * 0.45,
      };
      return "tile" in s
        ? { ...s, ...now }
        : {
            ...now,
            tile: free.shift()!,
            drawn: null,
            to: [0, 0, 0],
            light: [0, 0, 0],
            far: 0,
          };
    });
  }

  /** base: m from the planet's middle to their feet; eye: the camera, from there too (scene axes); dot: rad a dot of the screen is wide. */
  update(
    renderer: THREE.WebGPURenderer,
    b: Body,
    t: number,
    base: number,
    eye: THREE.Vector3,
    sun: THREE.Vector3,
    dot: number,
    marches: boolean,
  ) {
    const q = Q();
    if (this.slots.length && this.tile !== q.thermalTile) {
      this.tile = q.thermalTile;
      this.sheet.setSize(SIDE * this.tile, SIDE * this.tile);
      for (const s of this.slots) s.drawn = null;
    }
    this.uSteps.value = q.thermalSteps;
    this.uBounces.value = q.cloudLight;
    const at = atBody(b, t, [eye.x, eye.y, eye.z]);
    const light = atBody(b, t, [sun.x, sun.y, sun.z]);
    this.sort(at, light, base);
    // (The farthest that can be shown are only just there: none comes or goes at once.)
    const all = Math.min(this.slots.length, q.thermals);
    const edge = Math.min(REACH, this.slots.at(all)?.far ?? REACH);
    this.redraw(renderer, all, dot);
    const by = this.closest(b, t, marches && all > 0);
    this.show(b, t, base, all, edge, by);
    if (this.boards) {
      const n = this.count.value;
      this.boards.count = n;
      this.boards.visible = n > 0;
      this.boards.renderOrder = eye.length() > base + 1_200 ? -2 : -0.5;
    }
  }

  /** The nearest first. at, light: the camera from the planet's middle and the way to the sun, planet-fixed. */
  private sort(at: Vec3, light: Vec3, base: number) {
    const { slots, off } = this;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const h = base + s.way.foot + s.middle;
      for (let k = 0; k < 3; k++) off[k] = at[k] - s.axes[1][k] * h;
      own(s, off, s.to);
      own(s, light, s.light);
      s.far = len(s.to);
      // (They are in order but for one or two: each is only moved up past those it is nearer than.)
      let j = i;
      for (; j > 0 && slots[j - 1].far > s.far; j--) slots[j] = slots[j - 1];
      slots[j] = s;
    }
  }

  /** Draws the picture that is most out of date, if any is. all: how many of them are shown; dot: rad a dot of the screen is wide. */
  private redraw(renderer: THREE.WebGPURenderer, all: number, dot: number) {
    let most = 2; // (dots: less than that is not seen)
    let next: Slot | null = null;
    let size = 1;
    for (let i = 0; i < all; i++) {
      const s = this.slots[i];
      if (s.far < s.r * 1.15) continue;
      const dots = (2 * s.r) / s.far / dot;
      let part = 1;
      while (part > 0.125 && (part / 2) * this.tile >= dots) part /= 2;
      const out = this.outBy(s, part, dots);
      if (out <= most) continue;
      most = out;
      next = s;
      size = part;
    }
    if (!next) return;
    const { to, light, middle, tile, c, r } = next;
    const way = norm(to);
    const right = norm(
      crossed(Math.abs(way[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0], way),
    );
    const over = crossed(way, right);
    const from: Vec3 = [to[0], to[1] + middle, to[2]];
    this.heap.set(c);
    this.uEye.value.set(...from);
    this.uSun.value.set(...light);
    this.uRight.value.set(...right);
    this.uOver.value.set(...over);
    const [x, y] = [tile % SIDE, Math.floor(tile / SIDE)];
    this.uTile.value.set(r, x, y, size);
    this.draw(renderer, x, y, size);
    next.drawn = {
      eye: from,
      sun: [...light],
      life: c.life,
      part: size,
      right: fixed(next, right),
      over: fixed(next, over),
    };
  }

  /** How many of its dots something in the middle of the front of a cloud's picture would be out of place by; and what the light and time do. */
  private outBy(s: Slot, part: number, dots: number) {
    const { drawn, to, light, far, middle } = s;
    if (!drawn) return 1e3 + dots;
    const { eye, sun } = drawn;
    const up = eye[1] - middle;
    const was = Math.hypot(eye[0], up, eye[2]);
    const turned = Math.hypot(
      to[0] / far - eye[0] / was,
      to[1] / far - up / was,
      to[2] / far - eye[2] / was,
    );
    return (
      turned * this.tile * part * 0.25 +
      Math.abs(part - drawn.part) * 8 +
      Math.hypot(light[0] - sun[0], light[1] - sun[1], light[2] - sun[2]) * 40 +
      Math.abs(s.c.life - drawn.life) * 40
    );
  }

  /** The nearest is marched through where one is close by. Tells whether it is. */
  private closest(b: Body, t: number, marches: boolean) {
    const s = this.slots.at(0);
    const by = marches && !!s && s.far < s.r * NEAR;
    this.uCloseR.value = by ? s.r : 0;
    if (!by) return false;
    const { c, to, light, axes } = s;
    if (this.closeOf !== c) this.close.set((this.closeOf = c));
    this.uCloseThere.value = c.there;
    this.uCloseEye.value.set(to[0], to[1] + s.middle, to[2]);
    this.uCloseSun.value.set(...light);
    const [e, u, n] = axes.map((x) => atWorld(b, t, x));
    this.uCloseTo.value.set(...e, ...u, ...n);
    return true;
  }

  /** Puts those that have a picture where they are now. by: the nearest is marched through. */
  private show(
    b: Body,
    t: number,
    base: number,
    all: number,
    edge: number,
    by: boolean,
  ) {
    let n = 0;
    const { x, y, z } = this.turn;
    if (all) {
      x.set(...atWorld(b, t, X));
      y.set(...atWorld(b, t, Y));
      z.set(...atWorld(b, t, Z));
    }
    const put = (a: typeof this.mid, v: Vec3, by: number, w: number) =>
      (a.array[n] as THREE.Vector4).set(
        (x.x * v[0] + y.x * v[1] + z.x * v[2]) * by,
        (x.y * v[0] + y.y * v[1] + z.y * v[2]) * by,
        (x.z * v[0] + y.z * v[1] + z.z * v[2]) * by,
        w,
      );
    for (let i = 0; i < all; i++) {
      const s = this.slots[i];
      const { drawn, axes, c, r, far, way } = s;
      if (!drawn) continue;
      put(this.mid, axes[1], base + way.foot + s.middle, r);
      put(this.right, drawn.right, 1, s.tile);
      put(this.over, drawn.over, 1, drawn.part);
      const there =
        c.there * (1 - THREE.MathUtils.smoothstep(far, edge * 0.8, edge));
      (this.wide.array[n] as THREE.Vector4).set(
        c.wide / 2,
        Math.max(way.loose, 0.5 - 0.5 * way.thin),
        // (Less than 0: the march has it, and only its shadow is wanted.)
        by && !i ? -there : there,
        THREE.MathUtils.smoothstep(far, r * 0.9, r * NEAR),
      );
      n++;
    }
    this.count.value = n;
  }

  private draw(
    renderer: THREE.WebGPURenderer,
    x: number,
    y: number,
    part: number,
  ) {
    const rt = this.sheet;
    const { tile } = this;
    rt.scissor.set(x * tile, y * tile, tile * part, tile * part);
    rt.scissorTest = true;
    const before = renderer.getRenderTarget();
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(rt);
    this.quad.render(renderer);
    renderer.setRenderTarget(before);
    renderer.autoClear = clear;
  }
  private picture(): Node {
    return (
      Fn(() => {
        const u: Node = this.uTile;
        const at = screenUV.mul(SIDE).sub(u.yz).div(u.w).sub(0.5).mul(2);
        const r = u.x;
        const mid = vec3(0, (this.heap.form as Node).y.mul(0.45), 0);
        const o: Node = this.uEye;
        const p = mid
          .add((this.uRight as Node).mul(at.x.mul(r)))
          .add((this.uOver as Node).mul(at.y.mul(r)));
        const d = normalize(p.sub(o)).toVar();
        const got = vec4(0).toVar();
        const b = dot(mid.sub(o), d);
        const off = mid.sub(o).sub(d.mul(b));
        const half = sqrt(max(r.mul(r).sub(dot(off, off)), 0)).toVar();
        If(half.greaterThan(0), () => {
          const least = r.mul(2.2).div(float(this.uSteps));
          const bit = fract(
            sin(dot(screenUV, vec2(1271.9, 3117.3))).mul(43758.5),
          );
          got.assign(
            through(
              o,
              d,
              b.sub(half),
              b.add(half),
              (this.uSteps as Node).mul(2),
              least,
              bit,
              this.heap,
              this.shape,
              this.uSun,
              this.uBounces,
              this.lit(this.uSun),
            ),
          );
        });
        return got;
      }) as Node
    )();
  }
  private read(i: Node, at: Node): Node {
    const tile = (this.right.element(i) as Node).w;
    const part = (this.over.element(i) as Node).w;
    const x = tile.mod(SIDE);
    const y = tile.div(SIDE).floor();
    return texture(
      this.sheet.texture,
      vec2(x, y).add(at.mul(0.5).add(0.5).mul(part)).div(SIDE),
    ).level(float(0));
  }

  /** For the full sky: light in rgb and what shows through in a; and how far off it is, by how much it stops. o: the eye. */
  seen(o: Node, d: Node, end: Node, bit: Node) {
    const L = vec3(0).toVar();
    const T = float(1).toVar();
    const far = float(0).toVar();
    const lay = (c: Node, t: Node) => {
      const a = c.a.mul(T).toVar();
      L.addAssign(c.rgb.mul(T));
      far.addAssign(t.mul(a));
      T.mulAssign(c.a.oneMinus());
    };
    const R: Node = this.uCloseR;
    If(R.greaterThan(0), () => {
      const eye: Node = this.uCloseEye;
      const way = (this.uCloseTo as Node).mul(d).toVar();
      const mid = vec3(0, (this.close.form as Node).y.mul(0.45), 0);
      const b = dot(mid.sub(eye), way);
      const off = mid.sub(eye).sub(way.mul(b));
      const half = sqrt(max(R.mul(R).sub(dot(off, off)), 0));
      const t0 = max(b.sub(half), 0).toVar();
      const t1 = min(b.add(half), end).toVar();
      If(t1.greaterThan(t0).and(half.greaterThan(0)), () => {
        lay(
          through(
            eye,
            way,
            t0,
            t1,
            this.uSteps,
            R.mul(3).div(float(this.uSteps)),
            bit,
            this.close,
            this.shape,
            this.uCloseSun,
            this.uBounces,
            this.lit(this.uCloseSun),
          )
            .mul(this.uCloseThere)
            .toVar(),
          max(b.sub(half.mul(0.5)), t0),
        );
      });
    });
    Loop(
      { start: int(0), end: this.count, type: "int", name: "ti" } as Node,
      (({ ti }: { ti: Node }) => {
        const mid: Node = this.mid.element(ti);
        const to = mid.xyz.sub(o);
        const b = dot(to, d);
        const off = to.sub(d.mul(b));
        If(
          b
            .greaterThan(0)
            .and(dot(off, off).lessThan(mid.w.mul(mid.w)))
            .and((this.wide.element(ti) as Node).z.greaterThan(0)),
          () => {
            const right = (this.right.element(ti) as Node).xyz;
            const over = (this.over.element(ti) as Node).xyz;
            const face = cross(right, over);
            const t = dot(to, face).div(dot(d, face)).toVar();
            const hit = d.mul(t).sub(to);
            const at = vec2(dot(hit, right), dot(hit, over)).div(mid.w).toVar();
            If(
              at.x.abs().max(at.y.abs()).lessThan(0.97).and(t.lessThan(end)),
              () => {
                lay(
                  this.read(ti, at)
                    .mul((this.wide.element(ti) as Node).z)
                    .toVar(),
                  t,
                );
              },
            );
          },
        );
      }) as Node,
    );
    return { L, T, far };
  }

  /** What of the sun's light comes past them to a place on the ground. */
  shade(p: Node, sun: Node): Node {
    return (
      Fn(() => {
        const s = float(1).toVar();
        Loop(
          { start: int(0), end: this.count, type: "int", name: "ts" } as Node,
          (({ ts }: { ts: Node }) => {
            const w: Node = this.wide.element(ts);
            const to = (this.mid.element(ts) as Node).xyz.sub(p);
            const b = dot(to, sun);
            const off = length(to.sub(sun.mul(b)));
            s.mulAssign(
              smoothstep(w.x.mul(1.05), w.x.mul(0.4), off)
                .mul(b.greaterThan(0).select(float(0.42), float(0)))
                .mul(w.y.mul(0.85).oneMinus())
                .mul(w.z.abs())
                .oneMinus(),
            );
          }) as Node,
        );
        return vec4(s, 0, 0, 0);
      }) as Node
    )().x;
  }

  private boards: THREE.InstancedMesh | null = null;
  /** The same pictures hung in the scene, for a sky with no pass of its own (vrSky.ts). middle: the planet's, scene axes; bright: from this light to that sky's. */
  hang(middle: Node, bright: Node) {
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    // (The farthest first: they are laid over one another.)
    const i = int(
      max(float(this.count).sub(1).sub(float(instanceIndex)), 0),
    ) as Node;
    const mid: Node = this.mid.element(i);
    const at = varying(positionGeometry.xy);
    m.positionNode = middle
      .add(mid.xyz)
      .add(
        (this.right.element(i) as Node).xyz.mul(positionGeometry.x.mul(mid.w)),
      )
      .add(
        (this.over.element(i) as Node).xyz.mul(positionGeometry.y.mul(mid.w)),
      );
    const n = varying(float(i)).add(0.5).floor().toInt();
    const c = this.read(n, (at as Node).mul(0.97)).toVar();
    // (Right by it, it gives way.)
    const seen: Node = this.wide.element(n);
    const w = seen.w.mul(max(seen.z, 0));
    m.colorNode = vec4(c.rgb.div(max(c.a, 0.001)).mul(bright), c.a.mul(w));
    const mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(2, 2),
      m,
      MOST,
    );
    const one = new THREE.Matrix4();
    for (let k = 0; k < MOST; k++) mesh.setMatrixAt(k, one);
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.boards = mesh;
    return mesh;
  }
}
