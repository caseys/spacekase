import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  attribute,
  exp,
  float,
  floor,
  fract,
  fwidth,
  hash,
  mix,
  normalLocal,
  normalView,
  positionLocal,
  positionView,
  positionViewDirection,
  smoothstep,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { counted } from "./merge";
import { REACTOR_FINS, SOLAR_ROWS, type OwnKind } from "../terrain/base";
import type { PadBuilding, RunwayKind } from "../terrain/ground";
import {
  PAD_HALF,
  PAD_RAISE,
  RAMP,
  STAIRS,
  stairsUp,
  type PadKind,
} from "../terrain/sites";
import { fxMaterial } from "./fx";
import { CLOSE_UP, bump, closeUp } from "./grain";
import { aslant, noise1, pavedSlope, pixelSize } from "./groundNoise";
import { beam } from "./padGear";
import { rainedOn } from "./puddles";
import { getAccent, onAccent } from "./partmesh";
import { camp, campPad, field, fieldPad } from "./camp";
import { hillPad } from "./heavyPad";
import { ringPad } from "./ringPad";
import {
  canvas,
  hall,
  lab,
  leanto,
  longhangar,
  rigtent,
  shed,
} from "./workshops";

/**
 * The models of the buildings round a launch pad (terrain/base.ts has their plots and walls), and the ramps and
 * stairs up to its deck. Each is built with its front to +z, standing on y 0. Everything shares one material:
 * color, finish and the light of the lamps at night are baked into the vertices, so the lamps cost no lights (a
 * real one would be paid for by every lit pixel in the world) and a building is a draw call or two, plus its doors.
 */
/** 0 day .. 1 dark. */
export const NIGHT = uniform(0);
export const ACCENT = uniform(new THREE.Color(getAccent()));
export const LAMP = new THREE.Color(0xffe2b4);
onAccent(() => ACCENT.value.set(getAccent()));

export const solid = new THREE.MeshStandardNodeMaterial();
{
  // finish: roughness (over 1: lit by the lamp of a room, by that much), metalness, share of the livery colour, own light at night (below 0: cool, like a screen). A livery share below 0: bare concrete, with grain seen close. glow: lamplight falling on it.
  const f = attribute("finish", "vec4") as any;
  const glow = attribute("glow", "float") as any;
  const base = mix(vertexColor().rgb as any, ACCENT as any, f.z.max(0));
  solid.colorNode = base;
  solid.roughnessNode = f.x.min(1);
  solid.metalnessNode = f.y;
  solid.emissiveNode = (base as any)
    .mul(uniform(LAMP))
    .mul(glow)
    .add((vec3(1, 0.6, 0.24) as any).mul(f.w.max(0)))
    .add((vec3(0.16, 0.62, 1) as any).mul(f.w.negate().max(0)))
    .mul(NIGHT)
    .add((base as any).mul(vec3(1, 0.86, 0.66)).mul(f.x.sub(1).max(0)));
  // Concrete within 30 m: its grain, and on what faces up a joint every 5 m, a dark groove never narrower than a pixel.
  const close = () =>
    CLOSE_UP()
      .greaterThan(0)
      .and(f.z.lessThan(0))
      .and(positionView.z.negate().lessThan(30));
  const fade = () => smoothstep(30, 15, positionView.z.negate() as any);
  solid.colorNode = Fn(() => {
    const c = (base as any).toVar();
    If(close(), () => {
      const half = pixelSize().mul(1.5).max(0.012).toVar();
      const off = fract((positionLocal as any).xz.div(5))
        .sub(0.5)
        .mul(5)
        .abs();
      const line: any = off.div(half).oneMinus().clamp(0, 1);
      const joint = line.x
        .max(line.y)
        .mul(float(0.025).div(half).min(1))
        .mul(step(0.9, (normalLocal as any).y));
      c.mulAssign(joint.mul(fade()).mul(0.45).oneMinus());
    });
    return c;
  })();
  rainedOn(solid, step(f.x, 1)); // (not in rooms)
  solid.normalNode = Fn(() => {
    const n = (normalView as any).toVar();
    If(close(), () => {
      const px = pixelSize().toVar();
      const rough = aslant(positionLocal as any, (q) =>
        noise1(q, 0.15, px),
      ) as any;
      n.assign(bump(n, rough.yzw.mul(0.004).mul(fade())));
    });
    return n;
  })();
}
/** m: tarmac's stones and cracks end, fading from 3 m short of it; its one coarser grain ends; and that one fades from. */
const STONES = 7;
const GRAIN = 80;
const THINS = 50;
/**
 * Tarmac's grain by how far off it is: x the shade of its stones, y cracks, zw its slope along the ground (m per m).
 * full: all four, close by. cheap: x alone, from there to GRAIN. Past that nothing of either runs.
 */
export const tarGrain = (full: () => any, cheap: () => any): any =>
  Fn(() => {
    const o = vec4(0).toVar();
    const far = positionView.z.negate() as any;
    If(far.lessThan(STONES), () => {
      o.assign(full().mul(smoothstep(STONES, STONES - 3, far) as any));
    });
    If(far.greaterThan(STONES - 3).and(far.lessThan(GRAIN)), () => {
      const much = (smoothstep(STONES - 3, STONES, far) as any).mul(
        smoothstep(GRAIN, THINS, far),
      );
      o.x.addAssign(cheap().mul(much));
    });
    return o;
  })().toVar();
/** The tilt of that grain, by a normal map's worth: nothing runs past the stones. much: 0..1 of it. */
export const tarBump = (grain: any, much?: any): any =>
  Fn(() => {
    const n = (normalView as any).toVar();
    if (closeUp())
      If(positionView.z.negate().lessThan(STONES), () => {
        const slope = much ? grain.zw.mul(much) : grain.zw;
        n.assign(bump(n, vec3(slope.x, 0, slope.y)));
      });
    return n;
  })();
/**
 * Tarmac: stones, wheel tracks worn smooth, patches of newer tar, cracks, and paint that has seen some traffic.
 * lane: metres right of the middle, metres along, and whether there is paint. (What to wear, and where, after
 * github.com/StarKnightt/coast-run.)
 */
export const tarmac = new THREE.MeshStandardNodeMaterial();
{
  const l = attribute("lane", "vec3") as any;
  const u = l.x;
  const s = l.y;
  const glow = attribute("glow", "float") as any;
  const p = positionLocal.xz as any;
  const px = pixelSize().toVar();
  const noise = (k: number, o: number) =>
    pavedSlope(vec3(p.x.mul(k), p.y.mul(k), o), px.mul(k));
  const wide = noise(0.11, 0).x;
  const midAll = noise(0.9, 4);
  const mid = midAll.x;
  const stretch = floor(s.div(13).add(u.sign().mul(0.21))) as any;
  const dice = hash(stretch.add(u.sign().mul(17)).add(400)) as any;
  const along = fract(s.div(13).add(u.sign().mul(0.21))) as any;
  const patch = step(0.74, dice)
    .mul(step(0.15, along))
    .mul(step(along, dice.mul(0.8)))
    .mul(step(0.3, u.abs()))
    .mul(step(u.abs(), 2.9));
  const track = exp(
    u.abs().sub(1.75).abs().sub(0.8).div(0.32).pow(2).negate(),
  ) as any;
  // Close by, the stones (6 mm or so) and the walls of the cracks (6 mm deep) also tilt, to catch a low sun.
  const grain = tarGrain(
    () => {
      const fine = noise(7, 9);
      const line21 = noise(0.42, 21);
      const off = line21.x.add(mid.mul(0.12)).toVar();
      const open = smoothstep(0.1, 0.35, wide) as any;
      // (the tilt is only worked out where it is used: Close-up detail)
      const slope = () => {
        const wall = off.abs().sub(0.012).div(0.023).clamp(0, 1);
        const groove = line21.yz
          .mul(0.42)
          .add(midAll.yz.mul(0.9 * 0.12))
          .mul(wall.mul(wall.oneMinus()).mul((6 / 0.023) * 0.006))
          .mul(off.sign())
          .mul(open)
          .mul(smoothstep(0.03, 0.012, px));
        return fine.yz.mul(7 * 0.012).add(groove);
      };
      return vec4(
        fine.x,
        (smoothstep(0.035, 0.012, off.abs()) as any).mul(open),
        closeUp() ? slope() : vec2(0),
      );
    },
    () => noise(1.6, 13).x,
  );
  const fine = grain.x;
  const crack = grain.y;
  const soft = (fwidth(u) as any).max(0.01);
  const line = (at: number, w: number) =>
    smoothstep(soft.add(w), float(w).sub(soft), u.abs().sub(at).abs()) as any;
  const paint = line(3.15, 0.07)
    .max(line(0, 0.08).mul(step(fract(s.div(8)), 0.45)))
    .mul(l.z)
    .mul(smoothstep(-0.75, -0.2, mid.add(fine.mul(0.5))))
    .mul(float(1).sub(track.mul(0.3)));
  let c = mix(
    vec3(0.036, 0.038, 0.042),
    vec3(0.062, 0.063, 0.065),
    wide.mul(0.5).add(mid.mul(0.25)).add(0.5),
  ) as any;
  c = c
    .mul(fine.mul(0.45).add(1))
    .mul(patch.mul(-0.17).add(1))
    .mul(track.mul(-0.22).add(1))
    .mul(crack.mul(-0.7).add(1));
  c = mix(c, vec3(0.5, 0.49, 0.44), paint);
  tarmac.colorNode = c;
  tarmac.roughnessNode = (float(0.93) as any)
    .sub(track.mul(0.14))
    .sub(patch.mul(0.08));
  tarmac.metalnessNode = float(0);
  tarmac.emissiveNode = c.mul(uniform(LAMP)).mul(glow).mul(NIGHT);
  const wet = rainedOn(tarmac);
  // A puddle lies flat.
  tarmac.normalNode = tarBump(grain, wet.y.oneMinus());
}
/** The building in hand: see-through, green where it can stand and red where it can't. */
export const GHOST = uniform(new THREE.Color(0x6be38f));
export const ghostMat = fxMaterial(new THREE.MeshBasicNodeMaterial(), "over");
ghostMat.colorNode = (GHOST as any).mul(
  normalView.dot(positionViewDirection).abs().mul(0.5).add(0.6),
);
ghostMat.opacityNode = float(0.42);

interface Finish {
  rough?: number;
  metal?: number;
  tint?: number;
  lit?: number;
  ry?: number;
  grain?: boolean;
}
export type Lamp = [x: number, y: number, z: number, reach?: number];
/** Being built to be seen from far off, or for a slow computer: no parts smaller than this, m, and few triangles in what is left (0: all of it). */
let coarse = 0;
const SMALL = 2.2; // about a pixel where the ones for afar come in
/** For a slow computer, close by: what one walks past, holds on to or steps over is still there. */
export const LIGHT = 0.5;
/** From some tens of metres off: all there is to tell apart is there, with fewer sides to what is round. */
export const MID = 0.15;
export function coarsely<T>(f: () => T, small = SMALL): T {
  const was = coarse;
  coarse = small;
  try {
    return f();
  } finally {
    coarse = was;
  }
}
export const isCoarse = () => coarse > 0;
export class Kit {
  private readonly parts: THREE.BufferGeometry[] = [];
  /** keep: an attribute its parts have of their own. */
  constructor(private readonly keep?: string) {}
  /** Where what is added goes (null: where it is). */
  place: THREE.Matrix4 | null = null;
  /** How bright what is added is by the lamp of a room, day and night (0: outdoors). Kept as roughness over 1. */
  room = 0;
  /** The top of the slab it stands on (null: none): what stands there is in its own shade at the foot. */
  foot: number | null = null;
  get empty() {
    return !this.parts.length;
  }
  add(g0: THREE.BufferGeometry, color: number, f: Finish = {}) {
    if (coarse && this.parts.length) {
      g0.computeBoundingBox();
      const b = g0.boundingBox!;
      if (
        Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) <
        coarse
      )
        return this;
    }
    const g = g0.index ? g0.clone() : counted(g0);
    const n = g.attributes.position.count;
    const c = new THREE.Color(color);
    if (f.ry) g.rotateY(f.ry);
    if (this.place) g.applyMatrix4(this.place);
    for (const k of Object.keys(g.attributes)) {
      if (k !== "position" && k !== "normal" && k !== this.keep)
        g.deleteAttribute(k);
    }
    const put = (k: string, v: number[]) => {
      const a = new Float32Array(n * v.length);
      for (let i = 0; i < n; i++) a.set(v, i * v.length);
      g.setAttribute(k, new THREE.BufferAttribute(a, v.length));
    };
    put("color", [c.r, c.g, c.b]);
    put("finish", [
      this.room ? 1 + this.room : (f.rough ?? 0.85),
      f.metal ?? 0,
      f.grain || color === CONCRETE ? -1 : (f.tint ?? 0),
      f.lit ?? 0,
    ]);
    this.parts.push(g);
    return this;
  }
  /** A box w × h × d standing on y, centred on x, z; cut small enough for lamplight to fall off across it. */
  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: number,
    f?: Finish,
  ) {
    const mid = coarse > 0 && coarse < LIGHT;
    const cut = (l: number) =>
      Math.max(
        1,
        Math.min(mid ? 8 : coarse ? 3 : 16, Math.round(l / (mid ? 4 : 2.4))),
      );
    return this.add(
      new THREE.BoxGeometry(w, h, d, cut(w), cut(h), cut(d)).translate(
        x,
        y + h / 2,
        z,
      ),
      color,
      f,
    );
  }
  tube(
    r0: number,
    r1: number,
    h: number,
    x: number,
    y: number,
    z: number,
    color: number,
    f?: Finish,
    sides = 24,
  ) {
    return this.add(
      new THREE.CylinderGeometry(
        r1,
        r0,
        h,
        coarse ? Math.max(5, sides >> 1) : sides,
        coarse ? 1 : Math.max(1, Math.round(h / 2)),
      ).translate(x, y + h / 2, z),
      color,
      f,
    );
  }
  bar(
    a: [number, number, number],
    b: [number, number, number],
    t: number,
    color: number,
    f?: Finish,
  ) {
    return this.add(
      beam(new THREE.Vector3(...a), new THREE.Vector3(...b), t),
      color,
      f,
    );
  }
  /** All of it as one geometry, lit by these lamps. */
  done(lamps: Lamp[]): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts);
    if (this.foot !== null) this.shadeFeet(g, this.foot);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const glow = new Float32Array(p.count);
    // With many lamps (long roads) only the ones close enough to show are added up, found by squares of 64 m.
    const all = lamps.length <= 40;
    const by = new Map<string, Lamp[]>();
    const Q = 64;
    if (!all) {
      for (const l of lamps) {
        for (let a = -1; a <= 1; a++) {
          for (let b = -1; b <= 1; b++) {
            const s = `${Math.floor(l[0] / Q) + a},${Math.floor(l[2] / Q) + b}`;
            const had = by.get(s);
            if (had) had.push(l);
            else by.set(s, [l]);
          }
        }
      }
    }
    let was = "";
    let some: Lamp[] = lamps;
    for (let i = 0; i < p.count; i++) {
      if (!all) {
        const s = `${Math.floor(p.getX(i) / Q)},${Math.floor(p.getZ(i) / Q)}`;
        if (s !== was) {
          was = s;
          some = by.get(s) ?? [];
        }
      }
      for (const [x, y, z, reach = 7] of some) {
        const dx = x - p.getX(i);
        const dy = y - p.getY(i);
        const dz = z - p.getZ(i);
        const d = Math.hypot(dx, dy, dz) || 1;
        glow[i] +=
          (Math.max(0, (dx * n.getX(i) + dy * n.getY(i) + dz * n.getZ(i)) / d) *
            0.9 +
            0.1) /
          (1 + (d / reach) ** 2) ** 1.5;
      }
    }
    g.setAttribute("glow", new THREE.BufferAttribute(glow, 1));
    return g;
  }
  /**
   * Darkens the outdoor foot row of what stands on the slab, on faces that don't look up; it fades out by the next
   * row. A piece whose next row is over 3 m up (or that has none, as the slab itself) is left alone.
   */
  private shadeFeet(g: THREE.BufferGeometry, foot: number) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const c = g.attributes.color;
    const f = g.attributes.finish;
    let from = 0;
    for (const part of this.parts) {
      const to = from + part.attributes.position.count;
      let next = Infinity;
      for (let i = from; i < to; i++) {
        const y = p.getY(i);
        if (y > foot + 0.05 && y < next) next = y;
      }
      if (next <= foot + 3) {
        for (let i = from; i < to; i++) {
          if (Math.abs(p.getY(i) - foot) > 0.05) continue;
          if (n.getY(i) >= 0.5 || f.getX(i) > 1) continue;
          c.setXYZ(i, c.getX(i) * 0.72, c.getY(i) * 0.72, c.getZ(i) * 0.72);
        }
      }
      from = to;
    }
  }
}

export const TAR = 0x3b3d41;
const WHITE = 0xe9e9e4;
const PALE = 0xc9cbc8;
const CONCRETE = 0xa5a29a;
const STEEL = 0x7b8288;
const DARK = 0x2c3136;
const GLASS = 0x3d6680;
const LAWN = 0x55703a;
const LEAF = 0x3f6230;

export interface Turning {
  geo: THREE.BufferGeometry;
  at: [number, number, number];
  /** rad/s at its fastest, and where in its sweep it starts. */ rate: number;
  phase: number;
}
export interface Door {
  geo: THREE.BufferGeometry;
  at: [number, number, number];
  /** How far it goes to open, and what is left of its height (a shutter rolls up). */ go: [
    number,
    number,
    number,
  ];
  left: number;
}
export interface Model {
  still: THREE.BufferGeometry;
  turning: Turning[];
  /** The water in a tower's sight glasses: it sinks toward its foot. */ gauge?: {
    geo: THREE.BufferGeometry;
    at: [number, number, number];
  };
  doors: Door[];
  /** Painted boards (render/camp.ts). */ boards?: THREE.BufferGeometry;
  /** The trodden ground it stands on. */ ground?: THREE.BufferGeometry;
  lamps: Lamp[];
  /** Red lights that pulse. */ beacons: Lamp[];
}

/** A lamp post with its head over (x, z). */
export function post(
  k: Kit,
  lamps: Lamp[],
  x: number,
  z: number,
  h: number,
  y = 0,
  reach?: number,
) {
  k.tube(0.1, 0.07, h, x, y, z, STEEL, { rough: 0.5, metal: 0.6 }, 8).box(
    0.7,
    0.12,
    0.7,
    x,
    y + h,
    z,
    DARK,
  );
  lamps.push([x, y + h - 0.15, z, reach]);
}
/** What f makes, turned half round the pad's middle (way Math.PI) or not (0), its lamps with it. */
export function turned(
  k: Kit,
  lamps: Lamp[],
  way: number,
  f: (lamps: Lamp[]) => void,
) {
  const was = k.place;
  const own: Lamp[] = [];
  const s = way ? -1 : 1;
  k.place = new THREE.Matrix4().makeRotationY(way);
  f(own);
  k.place = was;
  for (const [x, y, z, reach] of own) lamps.push([s * x, y, s * z, reach]);
}
/** A dish of radius r, looking up at 45° along +z, with its feed on three legs. The origin is the pivot. */
function dish(r: number): Kit {
  const k = new Kit();
  const depth = r * 0.36;
  const prof: THREE.Vector2[] = [];
  const n = coarse ? 5 : 12;
  const tilt = Math.PI / 4;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    prof.push(
      new THREE.Vector2(Math.max(0.001, t * r * 0.985), depth * t * t - 0.12),
    );
  }
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    prof.push(new THREE.Vector2(Math.max(0.001, t * r), depth * t * t));
  }
  const face = (g: THREE.BufferGeometry) =>
    g.translate(0, r * 0.16, 0).rotateX(tilt);
  const shell = new THREE.LatheGeometry(prof, coarse ? 20 : 40);
  shell.computeVertexNormals();
  k.add(face(shell), 0xf1f1ee, { rough: 0.55 });
  k.add(
    face(
      new THREE.TorusGeometry(r, r * 0.02, coarse ? 4 : 6, coarse ? 20 : 48)
        .rotateX(Math.PI / 2)
        .translate(0, depth - 0.04, 0),
    ),
    PALE,
    {
      tint: 1,
      rough: 0.5,
    },
  );
  const tip = new THREE.Vector3(0, r * 0.82, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3;
    k.add(
      face(
        beam(
          new THREE.Vector3(
            Math.cos(a) * r * 0.72,
            depth * 0.52,
            Math.sin(a) * r * 0.72,
          ),
          tip,
          r * 0.022,
        ),
      ),
      STEEL,
      { metal: 0.5, rough: 0.5 },
    );
  }
  k.add(
    face(
      new THREE.CylinderGeometry(r * 0.1, r * 0.06, r * 0.16, 14).translate(
        0,
        r * 0.82,
        0,
      ),
    ),
    DARK,
  );
  // Ribs behind it, the hub, and the yoke it hangs in.
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    k.add(
      face(
        beam(
          new THREE.Vector3(0, -r * 0.16, 0),
          new THREE.Vector3(
            Math.cos(a) * r * 0.8,
            depth * 0.64 - 0.16,
            Math.sin(a) * r * 0.8,
          ),
          r * 0.025,
        ),
      ),
      STEEL,
      { metal: 0.5, rough: 0.5 },
    );
  }
  k.add(
    face(
      new THREE.CylinderGeometry(r * 0.2, r * 0.14, r * 0.2, 16).translate(
        0,
        -r * 0.12,
        0,
      ),
    ),
    PALE,
  );
  k.box(r * 0.5, r * 0.22, r * 0.5, 0, -r * 0.3, 0, PALE);
  for (const s of [-1, 1])
    k.box(r * 0.08, r * 0.45, r * 0.26, s * r * 0.24, -r * 0.2, 0, PALE);
  return k;
}

function comms(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const glass: Finish = { rough: 0.15, metal: 0.1 };
  const shine: Finish = { rough: 0.15, metal: 0.1, lit: 0.75 };
  // The plot: a slab with a kerb, lawns, and a forecourt open to the road in front.
  k.box(40, 1.15, 32, 0, -1, 0, CONCRETE, { rough: 0.95 });
  k.box(7, 0.06, 5, 0, 0.15, 13.5, TAR, { rough: 0.95 }).box(
    23,
    0.06,
    5.4,
    5,
    0.15,
    8.4,
    TAR,
    { rough: 0.95 },
  );
  for (const [w, d, x, z] of [
    [14.5, 4, 11.6, 13.4],
    [6, 4, -7, 13.4],
    [13, 3.6, 3, -12.6],
    [2.4, 14, 18.2, 2],
  ]) {
    k.box(w, 0.16, d, x, 0.15, z, LAWN, { rough: 1 });
  }
  // Two floors: plain below, a long band of windows above, a parapet in the livery colour.
  k.box(18, 4, 12, 3, 0.15, -3, PALE).box(18.8, 3.5, 12.8, 3, 4.15, -3, WHITE, {
    rough: 0.6,
  });
  k.box(19, 0.45, 13, 3, 7.65, -3, WHITE, { tint: 1, rough: 0.6 }).box(
    18,
    0.1,
    12,
    3,
    8.05,
    -3,
    0x8d8f8c,
  );
  k.box(18.9, 1.5, 0.1, 3, 5.2, 3.41, GLASS, shine).box(
    18.9,
    1.5,
    0.1,
    3,
    5.2,
    -9.41,
    GLASS,
    shine,
  );
  k.box(0.1, 1.5, 12.2, -6.41, 5.2, -3, GLASS, glass);
  for (let x = -5; x <= 11; x += 2) {
    k.box(0.14, 1.5, 0.12, x, 5.2, 3.46, WHITE).box(
      0.14,
      1.5,
      0.12,
      x,
      5.2,
      -9.46,
      WHITE,
    );
  }
  for (const x of [-4.6, -2.4, 7.6])
    k.box(1.3, 1.7, 0.1, x, 1.3, 3.02, GLASS, shine);
  for (const x of [-4, -1, 2, 5, 8])
    k.box(1.6, 1.1, 0.1, x, 1.9, -9.02, GLASS, glass);
  // The lobby: glass under a canopy on two columns.
  k.box(6, 3.2, 1.6, 3, 0.15, 3.8, GLASS, shine);
  for (const x of [0.05, 2, 4, 5.95])
    k.box(0.12, 3.2, 0.12, x, 0.15, 4.62, WHITE);
  k.box(8.4, 0.28, 4, 3, 3.4, 5, WHITE, { tint: 1, rough: 0.6 });
  for (const x of [-0.7, 6.7])
    k.tube(
      0.13,
      0.13,
      3.3,
      x,
      0.15,
      6.6,
      STEEL,
      { metal: 0.6, rough: 0.4 },
      10,
    );
  // The control room: a round tower with windows all the way round.
  k.tube(3.2, 3.2, 7.6, 12.5, 0.15, 1, WHITE, { rough: 0.6 }, 36).tube(
    3.2,
    3.75,
    0.5,
    12.5,
    7.75,
    1,
    PALE,
    {},
    36,
  );
  k.tube(3.55, 3.65, 1.7, 12.5, 8.25, 1, GLASS, shine, 36)
    .tube(3.9, 3.9, 0.4, 12.5, 9.95, 1, WHITE, { tint: 1, rough: 0.6 }, 36)
    .tube(3.6, 3.2, 0.35, 12.5, 10.35, 1, PALE, {}, 36);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    k.box(
      0.12,
      1.7,
      0.12,
      12.5 + Math.cos(a) * 3.66,
      8.25,
      1 + Math.sin(a) * 3.66,
      WHITE,
    );
  }
  // On the roofs: a radome, whip antennas, air plant.
  k.tube(1.7, 1.7, 0.7, -1.6, 8.1, -5, PALE).add(
    new THREE.IcosahedronGeometry(2.3, 2).translate(-1.6, 10.5, -5),
    0xf4f4f1,
    { rough: 0.5 },
  );
  k.box(2.4, 1.2, 1.8, 3.2, 8.1, -6.4, STEEL).box(
    1.5,
    0.9,
    1.5,
    3.4,
    8.1,
    -0.6,
    STEEL,
  );
  for (const [x, z, h] of [
    [11.4, 0.2, 4.2],
    [13.6, 1.6, 3.2],
    [12.4, 2.4, 5],
  ]) {
    k.tube(0.05, 0.025, h, x, 10.6, z, WHITE, { metal: 0.4, rough: 0.4 }, 6);
  }
  // The big dishes' pedestals.
  k.tube(2.1, 1.5, 6.6, -13, 0.15, -5, WHITE, { rough: 0.6 }, 28)
    .tube(1.75, 1.75, 0.5, -13, 6.5, -5, WHITE, { tint: 1 }, 28)
    .box(1, 2, 0.1, -13, 0.15, -2.95, DARK);
  k.tube(0.85, 0.65, 3.2, -14, 0.15, 9, WHITE, { rough: 0.6 }, 20).tube(
    0.6,
    0.6,
    1,
    8.6,
    8.1,
    -5.4,
    PALE,
    {},
    16,
  );
  // The mast: a lattice that narrows, with drums, panels and a whip on it.
  {
    const mx = 16.5;
    const mz = -12;
    const H = 28;
    const f: Finish = { rough: 0.5, metal: 0.5 };
    const half = (y: number) => 1 - (0.65 * y) / H;
    const n = 10;
    const c = (y: number, i: number): [number, number, number] => {
      const s = half(y);
      return [
        mx + (i === 1 || i === 2 ? s : -s),
        y + 0.15,
        mz + (i > 1 ? s : -s),
      ];
    };
    k.box(3, 0.4, 3, mx, 0.15, mz, CONCRETE);
    for (let b = 0; b < n; b++) {
      const y = (b * H) / n;
      const y1 = ((b + 1) * H) / n;
      const color = b % 2 ? 0xd9d9d5 : 0xc0392b; // banded, for aircraft
      for (let i = 0; i < 4; i++) {
        k.bar(c(y, i), c(y1, i), 0.13, color, f)
          .bar(c(y1, i), c(y1, (i + 1) % 4), 0.08, color, f)
          .bar(c(y, i), c(y1, (i + 1) % 4), 0.06, color, f);
      }
    }
    for (const [y, a] of [
      [15, 0.4],
      [18, 2.6],
      [21, 4.4],
    ]) {
      k.add(
        new THREE.CylinderGeometry(0.85, 0.85, 0.6, 20)
          .rotateX(Math.PI / 2)
          .rotateY(a)
          .translate(mx + Math.sin(a) * 1.1, y, mz + Math.cos(a) * 1.1),
        0xf1f1ee,
      );
    }
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3;
      k.add(
        new THREE.BoxGeometry(0.4, 2.2, 0.18)
          .translate(0, 0, 0.75)
          .rotateY(a)
          .translate(mx, 25.6, mz),
        WHITE,
      );
    }
    k.tube(0.07, 0.03, 4.5, mx, H, mz, WHITE, f, 6);
    beacons.push([mx, H + 4.8, mz], [mx, 14.4, mz + 1]);
  }
  // People come here: cars, hedges, trees, benches, a flag.
  for (const [x, color] of [
    [9.4, 0xb23a2e],
    [12.2, 0xdedfdd],
    [15, 0x2f5d8a],
  ]) {
    k.box(1.8, 0.75, 4, x, 0.45, 8.5, color, { rough: 0.35, metal: 0.3 }).box(
      1.6,
      0.6,
      2.1,
      x,
      1.2,
      8.3,
      GLASS,
      glass,
    );
    for (const sx of [-0.8, 0.8]) {
      for (const sz of [-1.3, 1.3]) {
        k.add(
          new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12)
            .rotateZ(Math.PI / 2)
            .translate(x + sx, 0.55, 8.5 + sz),
          0x17181a,
        );
      }
    }
  }
  for (const [x, z, s] of [
    [7.5, 13.4, 1],
    [12, 13.6, 1.25],
    [17, 13.2, 1.1],
    [-6.6, 13.6, 1.15],
    [18.2, 6.6, 0.9],
    [18.2, -2.5, 1.1],
    [-1, -12.6, 1.1],
    [6.5, -12.7, 1],
  ]) {
    k.tube(0.16, 0.12, 1.6 * s, x, 0.3, z, 0x6a4f38, {}, 7).add(
      new THREE.IcosahedronGeometry(1.25 * s, 1)
        .scale(1, 1.2, 1)
        .translate(x, 0.3 + 2.7 * s, z),
      LEAF,
      { rough: 1 },
    );
  }
  k.box(0.7, 0.7, 3, -2.2, 0.15, 4.9, LEAF, { rough: 1 }).box(
    0.7,
    0.7,
    3,
    8.3,
    0.15,
    4.9,
    LEAF,
    { rough: 1 },
  );
  k.box(2, 0.1, 0.5, -4.6, 0.6, 6.2, 0x8a6a48)
    .box(0.12, 0.45, 0.4, -5.4, 0.15, 6.2, DARK)
    .box(0.12, 0.45, 0.4, -3.8, 0.15, 6.2, DARK);
  k.tube(
    0.08,
    0.05,
    9,
    -8.6,
    0.15,
    12.6,
    WHITE,
    { metal: 0.5, rough: 0.4 },
    8,
  ).box(2.6, 1.6, 0.05, -7.25, 7.3, 12.6, WHITE, { tint: 1 });
  for (const [x, z] of [
    [4.2, 14.4],
    [-4.2, 14.4],
    [18.6, 10.8],
    [-18.4, 14.2],
    [-18.4, -14.4],
    [3, -14.8],
  ]) {
    post(k, lamps, x, z, 4.6, 0.15);
  }
  lamps.push(
    [3, 3.2, 6.2, 4],
    [-9.4, 0.9, -0.6, 9],
    [-8.6, 0.8, -10.6, 8],
    [14, 0.8, -8.5, 10],
    [12.5, 0.9, 6.6, 6],
  ); // under the canopy, and floodlights at the feet of the dish, the mast and the tower
  for (const [x, y, z] of lamps.slice(-4))
    k.box(0.7, 0.45, 0.45, x, y - 0.75, z, DARK);
  const turned = (
    r: number,
    at: [number, number, number],
    rate: number,
    phase: number,
  ): Turning => ({
    geo: dish(r).done(
      lamps.map(([x, y, z, reach]) => [x - at[0], y - at[1], z - at[2], reach]),
    ),
    at,
    rate,
    phase,
  });
  return {
    still: k.done(lamps),
    lamps,
    beacons,
    doors: [],
    turning: [
      turned(6.4, [-13, 9, -5], 0.05, 0.6),
      turned(3, [-14, 4.3, 9], 0.09, 2),
      turned(1.6, [8.6, 9.6, -5.4], 0.13, 4),
    ],
  };
}

// ---- What several of them are made of ------------------------------------------------------------------------
export const SHINE: Finish = { rough: 0.15, metal: 0.1, lit: 0.75 };
export const DIM: Finish = { rough: 0.15, metal: 0.1 };
export const TRIM: Finish = { tint: 1, rough: 0.6 };
export const METAL: Finish = { rough: 0.45, metal: 0.55 };
const YELLOW = 0xe0b021;
const RED = 0xb23a2e;
const WOOD = 0x8a6a48;
/** A wall or a bank standing on `base` whose top follows topAt, from a to b along x (or z) and between c and d across. */
export function bank(
  k: Kit,
  along: "x" | "z",
  a: number,
  b: number,
  c: number,
  d: number,
  base: number | ((s: number) => number),
  topAt: (s: number) => number,
  color: number,
  f?: Finish,
) {
  const n = (l: number, by: number) =>
    Math.max(1, Math.min(coarse ? 10 : 60, Math.round(Math.abs(l) / by)));
  const g =
    along === "x"
      ? new THREE.BoxGeometry(1, 1, 1, n(b - a, 0.5), 5, n(d - c, 1.6))
      : new THREE.BoxGeometry(1, 1, 1, n(d - c, 1.6), 5, n(b - a, 0.5));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = (along === "x" ? p.getX(i) : p.getZ(i)) + 0.5;
    const w = (along === "x" ? p.getZ(i) : p.getX(i)) + 0.5;
    const s = a + (b - a) * u;
    const t = c + (d - c) * w;
    const lo = typeof base === "number" ? base : base(s);
    const y = lo + (p.getY(i) + 0.5) * (topAt(s) - lo);
    p.setXYZ(i, along === "x" ? s : t, y, along === "x" ? t : s);
  }
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return k.add(flat, color, f);
}
export const slab = (k: Kit, hx: number, hz: number) => {
  k.foot = 0.15;
  return k.box(2 * hx, 1.15, 2 * hz, 0, -1, 0, CONCRETE, { rough: 0.95 });
};
export function tree(k: Kit, x: number, z: number, s = 1) {
  k.tube(0.16, 0.12, 1.6 * s, x, 0.3, z, 0x6a4f38, {}, 7).add(
    new THREE.IcosahedronGeometry(1.25 * s, 1)
      .scale(1, 1.2, 1)
      .translate(x, 0.3 + 2.7 * s, z),
    LEAF,
    { rough: 1 },
  );
}
export function wheels(
  k: Kit,
  x: number,
  z: number,
  sx: number,
  zs: number[],
  r: number,
  w: number,
  y = 0.15,
) {
  for (const s of [-sx, sx]) {
    for (const q of zs) {
      k.add(
        new THREE.CylinderGeometry(r, r, w, 14)
          .rotateZ(Math.PI / 2)
          .translate(x + s, y + r, z + q),
        0x17181a,
      ).add(
        new THREE.CylinderGeometry(r * 0.5, r * 0.5, w + 0.04, 10)
          .rotateZ(Math.PI / 2)
          .translate(x + s, y + r, z + q),
        PALE,
        METAL,
      );
    }
  }
}
export function car(k: Kit, x: number, z: number, color: number) {
  k.box(1.8, 0.75, 4, x, 0.45, z, color, { rough: 0.35, metal: 0.3 }).box(
    1.6,
    0.6,
    2.1,
    x,
    1.2,
    z - 0.2,
    GLASS,
    DIM,
  );
  wheels(k, x, z, 0.8, [-1.3, 1.3], 0.34, 0.26);
}
/** An open rover: a frame on six wheels, two seats, a mast with a small dish. */
export function rover(k: Kit, x: number, z: number, color = WHITE) {
  wheels(k, x, z, 1.15, [-1.6, 0, 1.6], 0.5, 0.4);
  k.box(1.7, 0.22, 4.2, x, 0.85, z, STEEL, METAL)
    .box(1.9, 0.5, 1.3, x, 1.07, z - 1.4, color, { rough: 0.5 })
    .box(1.7, 0.3, 0.7, x, 1.07, z + 1.7, color, { tint: 1, rough: 0.5 });
  for (const s of [-0.45, 0.45]) {
    k.box(0.6, 0.15, 0.6, x + s, 1.3, z, DARK).box(
      0.6,
      0.8,
      0.12,
      x + s,
      1.4,
      z - 0.36,
      DARK,
    );
  }
  k.tube(0.04, 0.04, 1.5, x + 0.7, 1.5, z - 1.6, STEEL, METAL, 6).add(
    new THREE.ConeGeometry(0.5, 0.22, 16, 1)
      .rotateX(Math.PI)
      .translate(x + 0.7, 3.05, z - 1.6),
    0xf1f1ee,
  );
}
function bench(k: Kit, x: number, z: number, ry = 0) {
  const put = (
    w: number,
    h: number,
    d: number,
    px: number,
    y: number,
    color: number,
  ) =>
    k.add(
      new THREE.BoxGeometry(w, h, d)
        .translate(px, y + h / 2, 0)
        .rotateY(ry)
        .translate(x, 0, z),
      color,
    );
  put(2, 0.1, 0.5, 0, 0.6, WOOD);
  put(0.12, 0.45, 0.4, -0.8, 0.15, DARK);
  put(0.12, 0.45, 0.4, 0.8, 0.15, DARK);
}
export function flag(
  k: Kit,
  x: number,
  z: number,
  h: number,
  color: number,
  f?: Finish,
) {
  k.tube(0.08, 0.05, h, x, 0.15, z, WHITE, METAL, 8).box(
    2.6,
    1.6,
    0.05,
    x + 1.35,
    h - 1.7,
    z,
    color,
    f,
  );
}
/** Lamps as seen from a part that has its own origin. */
export const from = (lamps: Lamp[], [x, y, z]: [number, number, number]) =>
  lamps.map(([a, b, c, r]): Lamp => [a - x, b - y, c - z, r]);
/** What is outdoors lit by the lamps outdoors, what is indoors by those inside. */
export const both = (out: Kit, lamps: Lamp[], inside: Kit, inner: Lamp[]) =>
  mergeGeometries([out.done(lamps), inside.done(inner)]);
/** A lit tube under a ceiling. */
export function strip(
  k: Kit,
  inner: Lamp[],
  x: number,
  y: number,
  z: number,
  l: number,
  reach: number,
) {
  k.box(0.35, 0.1, l, x, y, z, 0xf4f1e6, { lit: 1.6 });
  inner.push([x, y - 0.2, z, reach]);
}

// ---- Vehicle assembly building ---------------------------------------------------------------------------------
function assembly(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  slab(k, 28, 28);
  k.box(44, 0.06, 13, -3, 0.15, 20.5, TAR, { rough: 0.95 });
  for (const x of [-15.5, 1.5])
    for (const s of [-5, 5]) k.box(0.3, 0.02, 13, x + s, 0.21, 20.5, YELLOW);
  // The high bay: 50 m of it, ribbed, dark panels down its corners.
  const H = 50;
  const X = -7;
  const Z = -5; // 34 × 34, front at z 12
  k.box(34, H, 34, X, 0.15, Z, WHITE, { rough: 0.7 });
  for (const s of [-1, 1]) {
    k.box(0.5, H, 5, X + s * 17.05, 0.15, Z + 12, 0x55595d).box(
      0.5,
      H,
      5,
      X + s * 17.05,
      0.15,
      Z - 12,
      0x55595d,
    );
    for (let z = -8; z <= 8; z += 4)
      k.box(0.35, H - 2, 0.5, X + s * 17.1, 0.15, Z + z, PALE);
    for (const y of [14, 26, 38])
      k.box(0.2, 1.2, 15, X + s * 17.06, y, Z, GLASS, SHINE);
  }
  for (let x = -14; x <= 14; x += 4)
    k.box(0.5, H - 2, 0.35, X + x, 0.15, Z - 17.1, PALE);
  k.box(35, 1.6, 35, X, H - 0.6, Z, WHITE, TRIM).box(
    33,
    0.2,
    33,
    X,
    H + 1,
    Z,
    0x8d8f8c,
  );
  // Two doors a rocket can stand in, each of leaves that slide up one behind the other.
  for (const x of [-15.5, 1.5]) {
    k.box(12.4, 43.5, 0.5, x, 0.15, 12.1, 0x55595d);
    for (let i = 0; i < 7; i++) {
      const y = 0.25 + i * 6;
      const z = 12.75 - i * 0.05;
      k.box(11, 5.85, 0.3, x, y, z, i % 2 ? 0xbfc3c4 : 0xcdd0d0, {
        rough: 0.55,
        metal: 0.15,
      });
      for (const q of [-3.6, 0, 3.6])
        k.box(0.18, 5.7, 0.12, x + q, y, z + 0.18, STEEL, METAL);
      if (i === 5) k.box(9.6, 1.5, 0.08, x, y + 2.2, z + 0.2, GLASS, SHINE);
    }
  }
  // Between them the livery, with a ringed planet on it.
  k.box(3.4, 43.5, 0.5, X, 0.15, 12.3, WHITE, TRIM);
  k.add(
    new THREE.CylinderGeometry(1.15, 1.15, 0.2, 32)
      .rotateX(Math.PI / 2)
      .translate(X, 37, 12.65),
    WHITE,
    {
      lit: 0.35,
    },
  );
  k.add(
    new THREE.TorusGeometry(1.5, 0.09, 8, 48)
      .scale(1, 0.3, 1)
      .rotateZ(0.4)
      .translate(X, 37, 12.75),
    DARK,
  );
  // On the roof: plant, a crane house, rails of antennas.
  for (const [x, z, w, h, d] of [
    [-16, -12, 6, 2.6, 5],
    [-7, -14, 4, 1.8, 4],
    [3, -10, 5, 3.4, 8],
  ]) {
    k.box(w, h, d, x, H + 1.1, z, STEEL, { rough: 0.7 });
  }
  k.tube(0.1, 0.04, 8, -20, H + 1.1, 8, WHITE, METAL, 6);
  beacons.push(
    [-20, H + 9.4, 8],
    [-23.4, H + 1.6, 11.4],
    [9.4, H + 1.6, 11.4],
    [-23.4, H + 1.6, -21.4],
    [9.4, H + 1.6, -21.4],
  );
  // The low bay beside it: workshops and offices.
  k.box(14, 19, 28, 17, 0.15, -6, PALE)
    .box(14.6, 0.9, 28.6, 17, 18.7, -6, WHITE, TRIM)
    .box(13.4, 0.1, 27.4, 17, 19.6, -6, 0x8d8f8c);
  for (const y of [3.4, 7.4, 11.4, 15]) {
    k.box(11.6, 1.6, 0.12, 17, y, 8.05, GLASS, SHINE).box(
      0.12,
      1.6,
      24,
      24.05,
      y,
      -6,
      GLASS,
      y === 7.4 ? DIM : SHINE,
    );
    for (let x = 13; x < 23; x += 2) k.box(0.14, 1.6, 0.14, x, y, 8.1, WHITE);
  }
  k.box(4, 2.8, 1.4, 14, 0.15, 8.6, GLASS, SHINE).box(
    5.4,
    0.25,
    3,
    14,
    3,
    9.4,
    WHITE,
    TRIM,
  );
  k.box(3, 1.6, 3, 14, 19.7, -12, STEEL).box(4, 1.2, 2.4, 19, 19.7, -2, STEEL);
  // A flatbed with a stage on its way in, and people's cars.
  k.box(2.6, 0.4, 9, 1.5, 1, 20, DARK)
    .box(2.4, 2, 2, 1.5, 0.9, 25.6, RED, { rough: 0.4 })
    .box(2.2, 0.8, 0.1, 1.5, 1.9, 26.62, GLASS, DIM);
  wheels(k, 1.5, 20, 1.15, [-3.6, -2.4, 2.4, 5.6], 0.5, 0.4);
  k.add(
    new THREE.CylinderGeometry(1.2, 1.2, 7.4, 24)
      .rotateX(Math.PI / 2)
      .translate(1.5, 2.6, 19.6),
    WHITE,
    {
      rough: 0.4,
    },
  )
    .add(
      new THREE.CylinderGeometry(1.22, 1.22, 0.8, 24)
        .rotateX(Math.PI / 2)
        .translate(1.5, 2.6, 21.6),
      WHITE,
      TRIM,
    )
    .add(
      new THREE.CylinderGeometry(0.85, 0.35, 1.1, 18, 1, true)
        .rotateX(Math.PI / 2)
        .translate(1.5, 2.6, 15.4),
      DARK,
      METAL,
    );
  car(k, 21.5, 14, 0x2f5d8a);
  car(k, 24.6, 14, 0xdedfdd);
  k.box(7, 0.16, 3, 23, 0.15, 25, LAWN, { rough: 1 });
  for (const x of [20.8, 25]) tree(k, x, 25, 1.1);
  for (const [x, z] of [
    [-26, 26],
    [-7, 26.6],
    [11, 26],
    [26.6, 10],
    [-26.6, -26],
    [26.6, -26],
  ]) {
    post(k, lamps, x, z, 7, 0.15, 11);
  }
  // Floodlights at its feet, washing up the walls.
  for (const [x, z] of [
    [-22.5, 18],
    [-7, 18.5],
    [8.6, 18],
    [-26.6, -5],
    [-7, -25.6],
    [26.4, -6],
  ]) {
    lamps.push([x, 1.2, z, 20]);
    k.box(1, 0.6, 0.7, x, 0.15, z, DARK);
  }
  for (const y of [22, 40]) lamps.push([-7, y, 18, 13]);
  return {
    still: k.done(lamps),
    lamps: lamps.slice(0, -2),
    beacons,
    turning: [],
    doors: [],
  };
}

// ---- Hangar ----------------------------------------------------------------------------------------------------------
function hangar(): Model {
  const k = new Kit();
  const i = new Kit();
  const lamps: Lamp[] = [];
  const inner: Lamp[] = [];
  const R = 18;
  const Z0 = -18;
  const Z1 = 12;
  const DOORW = 15;
  const DOORH = 9;
  slab(k, 24, 24);
  k.box(40, 0.06, 11.4, 0, 0.15, 18.2, TAR, { rough: 0.95 }).box(
    0.3,
    0.02,
    11.4,
    0,
    0.21,
    18.2,
    YELLOW,
  );
  const roof = (x: number) => 4 + 11 * Math.sqrt(Math.max(0, 1 - (x / R) ** 2));
  /** An arch of the roof's shape: out m outside it and in m inside, from z0 to z1. */
  const arch = (
    to: Kit,
    z0: number,
    z1: number,
    out: number,
    inn: number,
    color: number,
    f?: Finish,
  ) => {
    const pts = (o: number) => {
      const l: THREE.Vector2[] = [new THREE.Vector2(R + o, 0.1)];
      for (let a = 0; a <= 28; a++) {
        const t = (a / 28) * Math.PI;
        l.push(
          new THREE.Vector2(Math.cos(t) * (R + o), 4 + Math.sin(t) * (11 + o)),
        );
      }
      l.push(new THREE.Vector2(-R - o, 0.1));
      return l;
    };
    const s = new THREE.Shape([...pts(out), ...pts(inn).reverse()]);
    to.add(
      new THREE.ExtrudeGeometry(s, {
        depth: z1 - z0,
        steps: Math.max(1, Math.round((z1 - z0) / 2)),
        bevelEnabled: false,
      }).translate(0, 0, z0),
      color,
      f,
    );
  };
  arch(k, Z0, Z1, 0.45, 0.2, WHITE, { rough: 0.5, metal: 0.15 });
  arch(i, Z0 + 0.1, Z1 - 0.1, 0.19, 0, 0xd9dad6);
  for (let z = Z0; z <= Z1 + 0.1; z += 5) {
    arch(
      k,
      z - 0.3,
      z + 0.3,
      0.75,
      0.3,
      z === Z1 || z === Z0 ? WHITE : PALE,
      z === Z1 || z === Z0 ? TRIM : undefined,
    );
  }
  // Its gable ends: the back with a row of windows, the front round the doors.
  bank(k, "x", -R, R, Z0, Z0 + 0.2, 0.1, roof, PALE);
  bank(i, "x", -R, R, Z0 + 0.2, Z0 + 0.3, 0.1, roof, 0xd9dad6);
  for (const [to, a, b] of [
    [k, Z1 - 0.2, Z1],
    [i, Z1 - 0.3, Z1 - 0.2],
  ] as [Kit, number, number][]) {
    bank(to, "x", -R, -DOORW, a, b, 0.1, roof, WHITE);
    bank(to, "x", DOORW, R, a, b, 0.1, roof, WHITE);
    bank(to, "x", -DOORW, DOORW, a, b, DOORH + 0.15, roof, WHITE);
  }
  for (let x = -7.5; x <= 7.5; x += 3) {
    k.box(2.4, 1.6, 0.1, x, 10.9, Z1 + 0.02, GLASS, SHINE).box(
      2.4,
      1.6,
      0.1,
      x,
      8.5,
      Z0 - 0.03,
      GLASS,
      SHINE,
    );
  }
  // Rails for the doors, out past the walls on both sides.
  k.box(41, 0.5, 1.5, 0, DOORH + 0.15, Z1 + 0.75, STEEL, METAL).box(
    41,
    0.06,
    1.4,
    0,
    0.15,
    Z1 + 0.75,
    STEEL,
    METAL,
  );
  for (const s of [-1, 1])
    k.box(0.35, DOORH, 0.35, s * 20.3, 0.15, Z1 + 1.3, STEEL, METAL);
  // Indoors: a painted floor, lamps, benches, and a trainer jet.
  i.box(35.6, 0.08, 29.4, 0, 0.14, -3, 0xb9bcba, { rough: 0.35 });
  for (const s of [-1, 1]) i.box(0.25, 0.02, 27, s * 11, 0.22, -3, YELLOW);
  for (const x of [-7.5, 7.5])
    for (const z of [-13, -3, 7]) strip(i, inner, x, 12.1, z, 5, 11);
  for (const z of [-13, -3, 7])
    i.bar([-13.4, 11, z + 2.5], [13.4, 11, z + 2.5], 0.22, STEEL, METAL);
  for (const z of [-14, -10, -6]) {
    i.box(1.2, 1, 3, 15.6, 0.2, z, RED, { rough: 0.5 }).box(
      1.4,
      0.1,
      3.2,
      15.6,
      1.2,
      z,
      STEEL,
      METAL,
    );
  }
  for (const [z, h] of [
    [-14, 2.2],
    [-11.4, 1.2],
    [-8.6, 1.8],
  ]) {
    i.box(2, h, 2, -15, 0.2, z, WOOD);
  }
  {
    const z = -4;
    const y = 2.1;
    const f: Finish = { rough: 0.3, metal: 0.2 };
    i.add(
      new THREE.CylinderGeometry(0.85, 0.85, 8, 20)
        .rotateX(Math.PI / 2)
        .translate(0, y, z),
      WHITE,
      f,
    )
      .add(
        new THREE.ConeGeometry(0.85, 4.4, 20)
          .rotateX(Math.PI / 2)
          .translate(0, y, z + 6.2),
        WHITE,
        TRIM,
      )
      .add(
        new THREE.CylinderGeometry(0.85, 0.55, 2, 20, 1, true)
          .rotateX(Math.PI / 2)
          .translate(0, y, z - 5),
        DARK,
        METAL,
      );
    i.add(
      new THREE.SphereGeometry(0.7, 18, 12)
        .scale(0.85, 0.9, 2.6)
        .translate(0, y + 0.6, z + 2.6),
      GLASS,
      DIM,
    );
    const wing = (pts: [number, number][], t: number) =>
      new THREE.ExtrudeGeometry(
        new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b))),
        {
          depth: t,
          bevelEnabled: false,
        },
      );
    for (const s of [-1, 1]) {
      const g = wing(
        s > 0
          ? [
              [0.6, -2],
              [0.6, 1.6],
              [6, -1.4],
              [6, -2.4],
            ]
          : [
              [-0.6, 1.6],
              [-0.6, -2],
              [-6, -2.4],
              [-6, -1.4],
            ],
        0.16,
      );
      i.add(g.rotateX(Math.PI / 2).translate(0, y - 0.2, z), WHITE, f);
      const t = wing(
        s > 0
          ? [
              [0.5, -0.8],
              [0.5, 0.8],
              [2.7, -0.4],
              [2.7, -1],
            ]
          : [
              [-0.5, 0.8],
              [-0.5, -0.8],
              [-2.7, -1],
              [-2.7, -0.4],
            ],
        0.12,
      );
      i.add(t.rotateX(Math.PI / 2).translate(0, y + 0.1, z - 4.8), WHITE, f);
      i.tube(0.07, 0.07, 1.2, s * 1.4, 0.6, z - 1, STEEL, METAL, 8).add(
        new THREE.CylinderGeometry(0.4, 0.4, 0.25, 14)
          .rotateZ(Math.PI / 2)
          .translate(s * 1.4, 0.6, z - 1),
        0x17181a,
      );
    }
    i.add(
      wing(
        [
          [-1.2, 0],
          [1.4, 0],
          [-0.4, 2.8],
          [-1.5, 2.8],
        ],
        0.14,
      )
        .translate(0, 0, -0.07)
        .rotateY(-Math.PI / 2)
        .translate(0, y + 0.7, z - 4.4),
      WHITE,
      TRIM,
    );
    i.tube(0.07, 0.07, 1.2, 0, 0.6, z + 5, STEEL, METAL, 8).add(
      new THREE.CylinderGeometry(0.34, 0.34, 0.2, 14)
        .rotateZ(Math.PI / 2)
        .translate(0, 0.54, z + 5),
      0x17181a,
    );
    for (let q = 0; q < 6; q++)
      i.box(
        0.7,
        0.08,
        0.3,
        1.6,
        0.5 + q * 0.34,
        z + 2.2 + q * 0.28 - 1,
        YELLOW,
      );
    for (const q of [1.3, 1.9])
      i.bar([q, 0.2, z + 1], [q, 2.4, z + 2.8], 0.07, YELLOW);
  }
  for (const [x, z] of [
    [-22, 20],
    [22, 20],
    [-22, -20],
    [22, -20],
  ]) {
    post(k, lamps, x, z, 6, 0.15, 9);
  }
  for (const s of [-1, 1]) {
    k.box(0.7, 0.4, 0.7, s * 12, DOORH + 1.2, Z1 + 1, DARK);
    lamps.push([s * 12, DOORH + 1.1, Z1 + 1.7, 8]);
  }
  for (const s of [-1, 1]) {
    k.box(0.8, 0.5, 0.5, s * 21.6, 0.15, -3, DARK);
    lamps.push([s * 21.6, 0.9, -3, 11]);
  }
  // Six leaves, three to a side, that stack up outside the walls.
  const doors: Door[] = [];
  for (const s of [-1, 1]) {
    for (let q = 0; q < 3; q++) {
      const d = new Kit();
      const at: [number, number, number] = [
        s * (2.5 + 5 * q),
        0.2,
        Z1 + 0.3 + (2 - q) * 0.42,
      ];
      d.box(4.98, DOORH, 0.24, 0, 0, 0, q % 2 ? 0xcdd0d0 : 0xbfc3c4, {
        rough: 0.5,
        metal: 0.2,
      });
      for (const x of [-1.6, 0, 1.6])
        d.box(0.14, DOORH - 0.4, 0.07, x, 0.2, 0.14, STEEL, METAL);
      d.box(4.98, 0.8, 0.28, 0, 1.2, 0, WHITE, TRIM).box(
        3.8,
        1.1,
        0.26,
        0,
        6.4,
        0,
        GLASS,
        SHINE,
      );
      doors.push({
        geo: d.done(from(lamps, at)),
        at,
        go: [s * (15 - 5 * q), 0, 0],
        left: 1,
      });
    }
  }
  return {
    still: both(k, lamps, i, inner),
    lamps,
    beacons: [[0, 16.2, Z1 - 0.2]],
    turning: [],
    doors,
  };
}

// ---- Garage ------------------------------------------------------------------------------------------------------------
function garage(): Model {
  const k = new Kit();
  const i = new Kit();
  const lamps: Lamp[] = [];
  const inner: Lamp[] = [];
  const H = 5.6;
  const Z0 = -10;
  const Z1 = 3;
  const BAYS = [-11, -3.5, 4];
  const IN = 0xd5d6d1;
  slab(k, 18, 16);
  k.box(35, 0.06, 12.4, 0, 0.15, 9.7, TAR, { rough: 0.95 });
  // Walls with an inside and an outside, round three bays and an office.
  const wall = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
  ) => {
    k.box(w, h, d, x, y, z, PALE);
    i.box(
      nx ? 0.08 : w,
      h,
      nz ? 0.08 : d,
      x + nx * (w / 2 + 0.03),
      y,
      z + nz * (d / 2 + 0.03),
      IN,
    );
  };
  wall(30, H, 0.3, 0, 0.15, Z0 + 0.15, 0, 1);
  wall(0.3, H, 13, -14.85, 0.15, -3.5, 1, 0);
  wall(0.3, H, 13, 7.9, 0.15, -3.5, -1, 0);
  k.box(7, H, 13, 11.5, 0.15, -3.5, PALE);
  for (const [a, b] of [
    [-15, -14],
    [-8, -6.5],
    [-0.5, 1],
    [7, 8.1],
  ]) {
    wall(b - a, H, 0.3, (a + b) / 2, 0.15, Z1 - 0.15, 0, -1);
  }
  for (const x of BAYS) wall(6, H - 4.4, 0.3, x, 4.55, Z1 - 0.15, 0, -1);
  k.box(31, 0.35, 14, 0, H + 0.15, -3.5, WHITE, { rough: 0.6 })
    .box(31.4, 0.75, 0.3, 0, H - 0.1, 3.6, WHITE, TRIM)
    .box(0.3, 0.75, 14.2, 15.6, H - 0.1, -3.5, WHITE, TRIM)
    .box(0.3, 0.75, 14.2, -15.6, H - 0.1, -3.5, WHITE, TRIM);
  i.box(22.5, 0.08, 12.6, -3.5, H, -3.5, IN).box(
    22.5,
    0.08,
    12.6,
    -3.5,
    0.14,
    -3.5,
    0xa9aca9,
    { rough: 0.4 },
  );
  // Rooflights, and what keeps it cool.
  for (const x of BAYS) {
    bank(
      k,
      "x",
      x - 2,
      x + 2,
      -8,
      0.5,
      H + 0.4,
      (s) => H + 0.6 + (s - x + 2) * 0.35,
      WHITE,
    ).box(0.08, 1.1, 7.8, x + 2.02, H + 0.75, -3.75, GLASS, SHINE);
  }
  k.box(2.4, 1.2, 2, 11.5, H + 0.5, -6, STEEL).box(
    1.4,
    0.8,
    1.4,
    12.4,
    H + 0.5,
    -1.6,
    STEEL,
  );
  // The office.
  k.box(1.2, 2.3, 0.1, 9.3, 0.15, Z1 + 0.02, DARK)
    .box(3.6, 1.6, 0.1, 12.6, 1.3, Z1 + 0.02, GLASS, SHINE)
    .box(0.1, 1.6, 7, 15.02, 1.3, -3.5, GLASS, SHINE);
  for (const x of [11.4, 12.6, 13.8])
    k.box(0.1, 1.6, 0.1, x, 1.3, Z1 + 0.06, WHITE);
  // Indoors: a rover in the middle, one up on a lift, benches and tyres.
  rover(i, -3.5, -3.6);
  rover(i, 4, -4.5, 0xd98a2b);
  i.box(3.4, 1.8, 0.8, -11, 0.2, -9.2, RED, { rough: 0.45 })
    .box(3.6, 0.12, 1, -11, 2, -9.1, STEEL, METAL)
    .box(4.6, 1.6, 0.08, -11, 2.7, -9.6, DARK);
  for (const x of [-12.6, -11.8, -10.6, -9.6])
    i.box(0.14, 0.9, 0.06, x, 3, -9.53, x < -11 ? YELLOW : PALE, METAL);
  for (const [x, z, n] of [
    [-13.6, -4, 4],
    [-13.6, -5.4, 3],
    [-13.5, -2.7, 2],
  ]) {
    for (let q = 0; q < n; q++) {
      i.add(
        new THREE.TorusGeometry(0.38, 0.17, 8, 16)
          .rotateX(Math.PI / 2)
          .translate(x, 0.4 + q * 0.34, z),
        0x17181a,
      );
    }
  }
  for (const x of [1.6, 6.4]) i.box(0.3, 3.6, 0.3, x, 0.2, -4.5, YELLOW, METAL);
  i.box(3, 2.2, 0.7, -3.5, 0.2, -9.3, STEEL, METAL).box(
    1.6,
    1.6,
    1.6,
    6.4,
    0.2,
    -8.6,
    WOOD,
  );
  for (const x of BAYS) {
    strip(i, inner, x, H - 0.25, -6.6, 3, 6);
    strip(i, inner, x, H - 0.25, -1, 3, 6);
    i.box(0.16, 0.02, 11, x - 3.2, 0.22, -3.5, YELLOW);
  }
  // Out front: bay marks, a rover that is charging, a drum or two.
  BAYS.forEach((x, n) => {
    for (const s of [-3, 3]) k.box(0.16, 0.02, 8.6, x + s, 0.22, 8, WHITE);
    for (let q = 0; q <= n; q++)
      k.box(
        0.25,
        0.9,
        0.06,
        x + (q - n / 2) * 0.5,
        4.85,
        Z1 + 0.03,
        WHITE,
        TRIM,
      );
    lamps.push([x, 4.75, Z1 + 1, 5]);
    k.box(0.6, 0.2, 0.9, x, 4.95, Z1 + 0.7, DARK);
  });
  rover(k, 12.5, 8.6);
  k.box(0.6, 1.7, 0.5, 15.4, 0.15, 6.4, WHITE, TRIM).box(
    0.4,
    0.4,
    0.06,
    15.4,
    1.2,
    6.68,
    GLASS,
    { lit: -1.4 },
  );
  for (const [x, z] of [
    [-16.6, -2],
    [-16.6, -3.2],
    [-16.4, -4.6],
  ]) {
    k.tube(0.4, 0.4, 1.1, x, 0.15, z, 0x2f5d8a, { rough: 0.5 }, 14);
  }
  k.box(1.4, 0.16, 20, 17.2, 0.15, -3.5, LAWN, { rough: 1 });
  for (const [x, z] of [
    [-16.6, 12.6],
    [16.6, 12.6],
    [-16.8, -12.6],
    [16.6, -12.8],
  ]) {
    post(k, lamps, x, z, 5, 0.15);
  }
  const doors = BAYS.map((x): Door => {
    const d = new Kit();
    const at: [number, number, number] = [x, 4.55, Z1 - 0.42];
    const W = 5.98;
    // Hung from its top: it shortens upward as it rolls up.
    d.box(W, 4.38, 0.1, 0, -4.38, 0, 0xbfc3c4, { rough: 0.5, metal: 0.25 });
    for (let y = 0.2; y < 4.3; y += 0.4)
      d.box(W, 0.05, 0.14, 0, -y, 0, STEEL, METAL);
    d.box(W, 0.35, 0.16, 0, -4.38, 0, YELLOW).box(
      3.6,
      0.5,
      0.14,
      0,
      -1.9,
      0,
      GLASS,
      SHINE,
    );
    return { geo: d.done(from(lamps, at)), at, go: [0, 0, 0], left: 0.05 };
  });
  return {
    still: both(k, lamps, i, inner),
    lamps,
    beacons: [],
    turning: [],
    doors,
  };
}

// ---- Water tower -------------------------------------------------------------------------------------------------------------
function tower(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const Z = -3;
  const BLUE = 0x2f5d8a;
  const leg = (i: number, r: number): [number, number] => {
    const a = ((i + 0.5) * Math.PI) / 3;
    return [Math.cos(a) * r, Z + Math.sin(a) * r];
  };
  slab(k, 10, 12);
  k.box(18, 0.06, 5.6, 0, 0.15, 8.6, TAR, { rough: 0.95 });
  // Six legs, braced, round the pipe that goes up the middle.
  for (let i = 0; i < 6; i++) {
    const [x, z] = leg(i, 5.6);
    const [u, w] = leg(i, 4.9);
    k.tube(0.6, 0.5, 0.5, x, 0.15, z, CONCRETE, {}, 12).bar(
      [x, 0.4, z],
      [u, 18.6, w],
      0.42,
      WHITE,
      METAL,
    );
    for (const [y, r, r1] of [
      [0.6, 5.6, 5.36],
      [6.6, 5.36, 5.13],
      [12.6, 5.13, 4.9],
    ]) {
      const [a, b] = leg(i, r);
      const [c, d] = leg(i + 1, r1);
      const [e, f] = leg(i + 1, r);
      const [g, h] = leg(i, r1);
      k.bar([a, y, b], [c, y + 5.8, d], 0.1, STEEL, METAL)
        .bar([e, y, f], [g, y + 5.8, h], 0.1, STEEL, METAL)
        .bar([g, y + 5.9, h], [c, y + 5.9, d], 0.2, WHITE, METAL);
    }
  }
  k.tube(0.9, 0.9, 18.5, 0, 0.15, Z, WHITE, { rough: 0.5 }, 20).tube(
    1.3,
    1.3,
    1.2,
    0,
    0.15,
    Z,
    BLUE,
    METAL,
    20,
  );
  // The tank, with a walk round it.
  k.tube(1.6, 6.3, 2.6, 0, 17.2, Z, WHITE, { rough: 0.4 }, 48)
    .tube(6.3, 6.3, 5.6, 0, 19.8, Z, WHITE, { rough: 0.4 }, 48)
    .tube(6.3, 0.5, 2.2, 0, 25.4, Z, WHITE, { rough: 0.4 }, 48)
    .tube(6.35, 6.35, 0.8, 0, 24.5, Z, WHITE, TRIM, 48);
  k.tube(7.3, 7.3, 0.14, 0, 19.7, Z, STEEL, METAL, 48);
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12;
    const b = a + Math.PI / 12;
    const p = (t: number, y: number): [number, number, number] => [
      Math.cos(t) * 7.2,
      y,
      Z + Math.sin(t) * 7.2,
    ];
    k.bar(p(a, 19.8), p(a, 20.9), 0.06, YELLOW, METAL).bar(
      p(a, 20.9),
      p(b, 20.9),
      0.06,
      YELLOW,
      METAL,
    );
  }
  for (const s of [-0.28, 0.28])
    k.bar([5.1, 0.4, Z + s], [6.9, 19.8, Z + s], 0.07, STEEL, METAL);
  for (let y = 0.8; y < 19.6; y += 0.45) {
    const x = 5.1 + ((y - 0.4) / 19.4) * 1.8;
    k.bar([x, y, Z - 0.28], [x, y, Z + 0.28], 0.05, STEEL, METAL);
  }
  k.tube(0.3, 0.3, 0.5, 0, 27.5, Z, STEEL, METAL, 12);
  beacons.push([0, 28.3, Z]);
  // Sight glasses on four sides: how full it is can be read from the pad.
  const glass = new Kit();
  const at: [number, number, number] = [0, 20, Z];
  for (let i = 0; i < 4; i++) {
    const turn = (g: THREE.BufferGeometry) =>
      g.rotateY((i * Math.PI) / 2 + Math.PI / 4);
    k.add(
      turn(
        new THREE.BoxGeometry(1.9, 4.6, 0.3).translate(0, 2.2, 6.3),
      ).translate(0, 20, Z),
      DARK,
      { rough: 0.4 },
    );
    glass.add(
      turn(new THREE.BoxGeometry(1.5, 4.2, 0.2).translate(0, 2.1, 6.42)),
      0x3f9fe0,
      { rough: 0.15, lit: -1.6 },
    );
  }
  // Down at its foot: the valve house and its pipe to the pad, and fans that cool what comes back.
  k.box(4, 2.4, 2.8, -5.5, 0.15, 6.7, PALE)
    .box(4.3, 0.25, 3.1, -5.5, 2.5, 6.7, WHITE, TRIM)
    .box(0.9, 2, 0.08, -6.4, 0.15, 8.14, DARK)
    .box(1.2, 0.7, 0.08, -4.7, 1.2, 8.14, GLASS, SHINE);
  k.bar([0, 0.8, Z], [0, 0.8, 6.7], 0.8, BLUE, METAL)
    .bar([0, 0.8, 6.7], [-3.6, 0.8, 6.7], 0.8, BLUE, METAL)
    .bar([0, 0.8, 6.7], [4.2, 0.8, 6.7], 0.5, BLUE, METAL);
  k.tube(0.7, 0.7, 0.14, 0, 1.6, 2.6, RED, METAL, 18).bar(
    [0, 0.9, 2.6],
    [0, 1.7, 2.6],
    0.12,
    STEEL,
    METAL,
  );
  k.box(3.2, 2.1, 2.4, 5.7, 0.15, 6.7, STEEL, METAL);
  for (let y = 0.5; y < 2.1; y += 0.3) k.box(3, 0.08, 0.1, 5.7, y, 7.92, DARK);
  for (const x of [4.95, 6.45])
    k.tube(0.65, 0.65, 0.3, x, 2.25, 6.7, DARK, {}, 20);
  for (const [x, z] of [
    [-9, 11],
    [9, 11],
  ]) {
    post(k, lamps, x, z, 5, 0.15);
  }
  // Lit from below at night.
  for (let i = 0; i < 6; i += 2) {
    const [x, z] = leg(i, 7.2);
    k.box(0.6, 0.4, 0.4, x, 0.15, z, DARK);
    lamps.push([x * 1.15, 12, Z + (z - Z) * 1.15, 9]);
  }
  return {
    still: k.done(lamps),
    lamps: lamps.slice(0, 2),
    beacons,
    turning: [],
    gauge: { geo: glass.done([]), at },
    doors: [],
  };
}

// ---- Solar field: rows of cells that look up, and the batteries they fill
function solar(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const CELLS = 0x1b2b57;
  k.box(40, 1.05, 32, 0, -1, 0, 0x8f8e88, { rough: 1 });
  for (const z of SOLAR_ROWS) {
    for (let x = -16; x <= 8; x += 4.8)
      k.tube(0.1, 0.1, 1.5, x, 0.05, z, STEEL, METAL, 8);
    k.box(28, 0.14, 0.14, -4, 1.5, z, STEEL, METAL);
    for (let x = -15.7; x < 10; x += 4.68) {
      k.box(4.5, 0.1, 3, x, 1.66, z, PALE, METAL).box(
        4.34,
        0.03,
        2.84,
        x,
        1.755,
        z,
        CELLS,
        { rough: 0.18, metal: 0.3 },
      );
      // the lines between the cells
      for (const u of [-1.08, 0, 1.08])
        k.box(0.04, 0.012, 2.84, x + u, 1.782, z, PALE);
      k.box(4.34, 0.012, 0.04, x, 1.782, z, PALE);
    }
    k.bar([10, 1.5, z], [10.9, 0.15, z], 0.1, STEEL, METAL);
  }
  k.box(0.3, 0.12, 20, 10.9, 0.05, -2.4, STEEL, METAL).box(
    1.6,
    0.12,
    0.3,
    11.6,
    0.05,
    -2.4,
    STEEL,
    METAL,
  );
  // The batteries: a row of cabinets under one roof, each with vents to the front.
  k.box(5.2, 0.25, 12, 15, 0.05, -2, CONCRETE)
    .box(4.6, 2.3, 11.2, 15, 0.3, -2, WHITE, { rough: 0.5 })
    .box(5, 0.25, 11.8, 15, 2.6, -2, WHITE, TRIM);
  for (let z = -6.8; z < 3; z += 1.6) {
    k.box(0.08, 1.9, 1.35, 12.68, 0.5, z, PALE, { rough: 0.4 });
    for (let y = 0.8; y < 2.1; y += 0.3)
      k.box(0.03, 0.08, 1, 12.63, y, z, STEEL);
    k.box(0.05, 0.1, 0.1, 12.62, 2.2, z + 0.5, 0x4be08a);
  }
  lamps.push([12.2, 2.7, -5], [12.2, 2.7, 1]);
  return { still: k.done(lamps), lamps, beacons: [], turning: [], doors: [] };
}

// ---- Reactor: a core in a thick round wall, tall radiators to both sides, and the house that makes current of its heat
function reactor(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const Z = -5;
  slab(k, 16, 16);
  // The wall round it, stepped, and the dome on it.
  k.tube(5.6, 5.2, 2.2, 0, 0.15, Z, CONCRETE, { rough: 1 }, 48)
    .tube(5.25, 5.25, 0.25, 0, 2.3, Z, WHITE, TRIM, 48)
    .tube(3.9, 3.9, 1.1, 0, 2.5, Z, WHITE, { rough: 0.45 }, 40)
    .add(
      new THREE.SphereGeometry(
        3.9,
        isCoarse() ? 14 : 40,
        isCoarse() ? 5 : 12,
        0,
        Math.PI * 2,
        0,
        Math.PI / 2,
      )
        .scale(1, 0.42, 1)
        .translate(0, 3.6, Z),
      WHITE,
      { rough: 0.45 },
    )
    .tube(0.7, 0.7, 0.3, 0, 5.15, Z, STEEL, METAL, 20);
  for (let a = 0; a < 12; a++) {
    const t = ((a + 0.5) * Math.PI) / 6;
    k.tube(
      0.13,
      0.13,
      0.2,
      Math.cos(t) * 4.55,
      2.5,
      Z + Math.sin(t) * 4.55,
      STEEL,
      METAL,
      8,
    );
  }
  // Radiators: thin sheets on edge, so that they see the sky and hardly the sun.
  for (const x of REACTOR_FINS) {
    for (const z of [-11, -5, 1])
      k.box(0.24, 6, 0.24, x, 0.15, z, STEEL, METAL);
    for (let z = -11.8; z < 1.5; z += 2.3)
      k.box(0.1, 4.7, 2.15, x, 1.2, z + 1.1, PALE, { rough: 0.35 });
    for (const y of [1, 5.95])
      k.box(0.3, 0.22, 14, x, y, Z, WHITE, y > 2 ? TRIM : METAL);
  }
  // Hot out and cool back, from the core to each side.
  for (const s of [-1, 1])
    for (const [z, c] of [
      [-6, RED],
      [-4, 0x2f5d8a],
    ] as const)
      k.bar([s * 5, 1.1, z], [s * 13.4, 1.1, z], 0.32, c, METAL);
  // The house, with the pipes that feed it and its door to the road.
  for (const x of [-1.6, 1.6])
    k.bar([x, 1.2, 0], [x, 1.2, 5.2], 0.5, x < 0 ? RED : 0x2f5d8a, METAL);
  k.box(8.6, 2.9, 4.2, 0, 0.15, 7.3, WHITE, { rough: 0.5 })
    .box(9, 0.3, 4.6, 0, 3.05, 7.3, WHITE, TRIM)
    .box(1.1, 2.1, 0.08, -2.8, 0.15, 9.42, STEEL, { rough: 0.5 })
    .box(3, 0.8, 0.08, 1.4, 1.5, 9.42, GLASS, { lit: -1.4 });
  for (const x of [-2.2, 0, 2.2])
    k.tube(0.5, 0.5, 0.6, x, 3.35, 6.6, STEEL, METAL, 16);
  for (const [x, z] of [
    [-14.8, 14.6],
    [14.8, 14.6],
  ])
    post(k, lamps, x, z, 6, 0.15);
  lamps.push([-2.8, 2.7, 10, 6], [0, 5, 2.4, 7]);
  return {
    still: k.done(lamps),
    lamps,
    beacons: [[0, 5.7, Z]],
    turning: [],
    doors: [],
  };
}

// ---- Mine: a headframe over the shaft, a gallery up into the furnace house, and what comes out stacked by the road
function mine(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const X = -4.5;
  const Z = -6.5;
  const SPOIL = 0x6f675c;
  const GLOW = 0xff9a3a;
  slab(k, 16, 16);
  // The shaft's collar, and four legs drawing in to the wheel over it.
  k.tube(1.7, 1.7, 0.7, X, 0.15, Z, CONCRETE, { rough: 1 }, 32).tube(
    1.3,
    1.3,
    0.05,
    X,
    0.85,
    Z,
    DARK,
    {},
    32,
  );
  const at = (s: number, t: number, y: number): [number, number, number] => {
    const half = 2.2 - (y / 8.2) * 1.4;
    return [X + s * half, y, Z + t * half];
  };
  for (const s of [-1, 1])
    for (const t of [-1, 1])
      k.bar(at(s, t, 0.15), at(s, t, 8.2), 0.3, YELLOW, METAL);
  for (const y of [2.8, 5.5, 8.2])
    for (const s of [-1, 1]) {
      k.bar(at(s, -1, y), at(s, 1, y), 0.18, STEEL, METAL);
      k.bar(at(-1, s, y), at(1, s, y), 0.18, STEEL, METAL);
    }
  for (const s of [-1, 1]) {
    k.bar(at(s, -1, 2.8), at(s, 1, 5.5), 0.12, STEEL, METAL);
    k.bar(at(s, 1, 5.5), at(s, -1, 8.2), 0.12, STEEL, METAL);
  }
  k.add(
    new THREE.TorusGeometry(0.8, 0.13, 8, isCoarse() ? 12 : 32)
      .rotateY(Math.PI / 2)
      .translate(X, 8.95, Z),
    DARK,
    METAL,
  )
    .bar([X - 0.8, 8.95, Z], [X + 0.8, 8.95, Z], 0.16, STEEL, METAL)
    .bar([X, 8.2, Z], [X, 8.95, Z], 0.2, STEEL, METAL)
    .bar([X, 8.95, Z - 0.8], [X, 0.9, Z - 0.8], 0.06, DARK)
    .bar([X, 9.6, Z + 0.4], [X, 2.5, -1.6], 0.06, DARK);
  // The winch house that works the cable.
  k.box(3, 2.2, 2.6, X, 0.15, -1.5, WHITE, { rough: 0.5 })
    .box(3.3, 0.25, 2.9, X, 2.35, -1.5, WHITE, TRIM)
    .box(1.6, 0.6, 0.08, X, 1.2, -0.18, GLASS, SHINE);
  // The covered gallery that takes the ore up.
  k.bar([-3.6, 1.2, -6], [0.3, 3.9, -4.5], 0.9, PALE, METAL)
    .bar([-3.6, 1.72, -6], [0.3, 4.42, -4.5], 0.16, DARK)
    .bar([-1.6, 0.15, -5.25], [-1.6, 2.35, -5.25], 0.22, STEEL, METAL);
  // The furnace house, its chimney, and the door that glows.
  k.box(7, 4.3, 8, 3.5, 0.15, -3, WHITE, { rough: 0.55 })
    .box(7.4, 0.3, 8.4, 3.5, 4.45, -3, WHITE, TRIM)
    .tube(0.85, 0.65, 4.7, 5.4, 4.75, -5.2, CONCRETE, { rough: 1 }, 32)
    .tube(0.72, 0.72, 0.4, 5.4, 8.6, -5.2, RED, {}, 32)
    .tube(0.5, 0.5, 0.05, 5.4, 9.45, -5.2, DARK, {}, 24)
    .box(2.6, 2.7, 0.12, 3.5, 0.15, 1.05, DARK, METAL)
    .box(1.9, 2.1, 0.06, 3.5, 0.3, 1.13, GLOW, { lit: 2.4 })
    .box(2.6, 0.1, 0.06, 3.5, 1.4, 1.18, DARK)
    .box(0.9, 0.16, 2.4, 3.5, 0.15, 2.4, STEEL, METAL)
    .box(0.55, 0.05, 2.3, 3.5, 0.31, 2.4, GLOW, { lit: 1.6 });
  for (const x of [1.2, 5.8]) k.box(1.1, 0.7, 0.08, x, 2.7, 1.04, GLASS, SHINE);
  // Spoil.
  for (const [x, z, r, h] of [
    [-11.6, -5.5, 3.8, 2.9],
    [-11, -0.6, 2.6, 1.8],
  ] as const)
    k.tube(r, 0.2, h, x, 0.15, z, SPOIL, { rough: 1 }, 24);
  // Finished beams and plates, on timbers, for a ship to load.
  for (const z of [7.2, 9, 10.8])
    k.box(0.3, 0.25, 0.3, 7.6, 0.15, z, DARK)
      .box(0.3, 0.25, 0.3, 11.4, 0.15, z, DARK)
      .box(6, 0.12, 0.7, 9.5, 0.4, z, STEEL, METAL)
      .box(6, 0.4, 0.14, 9.5, 0.52, z, STEEL, METAL)
      .box(6, 0.12, 0.7, 9.5, 0.92, z, STEEL, METAL);
  for (let i = 0; i < 6; i++)
    k.box(
      3.4,
      0.14,
      2.6,
      -9.5,
      0.15 + i * 0.22,
      9,
      i % 2 ? PALE : STEEL,
      METAL,
    );
  for (const x of [-14.5, 14.5]) post(k, lamps, x, 14.5, 5.5, 0.15);
  lamps.push([3.5, 3.1, 2.2, 6], [-4.5, 3.6, 0.6, 6]);
  return {
    still: k.done(lamps),
    lamps,
    beacons: [[X, 9.9, Z]],
    turning: [],
    doors: [],
  };
}

// ---- Fuel plant: the cracking column and two smaller ones, a pipe rack, a low round tank and the compressors' shed
function plant(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const BLUE = 0x2f5d8a;
  slab(k, 16, 16);
  // The columns, domed, on their footings; the big one has galleries and a ladder.
  for (const [x, z, r, h] of [
    [-6, -7, 1.5, 7.4],
    [-2, -8.2, 0.9, 5.4],
    [0.6, -8.2, 0.9, 4.6],
  ] as const) {
    k.tube(r + 0.3, r + 0.3, 0.5, x, 0.15, z, CONCRETE, {}, 32)
      .tube(r, r, h, x, 0.65, z, WHITE, { rough: 0.45 }, 32)
      .tube(r, r * 0.25, r * 0.55, x, h + 0.65, z, WHITE, { rough: 0.45 }, 32)
      .tube(r + 0.04, r + 0.04, 0.5, x, h - 0.4, z, WHITE, TRIM, 32);
  }
  for (const y of [3.6, 6.2])
    k.tube(2.1, 2.1, 0.12, -6, y, -7, STEEL, METAL, 32).tube(
      2.1,
      2.1,
      0.06,
      -6,
      y + 0.9,
      -7,
      YELLOW,
      METAL,
      32,
    );
  for (const s of [-0.28, 0.28])
    k.bar([-6 + s, 0.65, -5.4], [-6 + s, 7.1, -5.4], 0.07, STEEL, METAL);
  for (let y = 1; y < 7; y += 0.45)
    k.bar([-6.28, y, -5.4], [-5.72, y, -5.4], 0.05, STEEL, METAL);
  // The low tank, its roof a shallow dome.
  k.tube(2.8, 2.8, 0.4, 5.4, 0.15, -7.2, CONCRETE, {}, 48)
    .tube(2.6, 2.6, 2.6, 5.4, 0.55, -7.2, WHITE, { rough: 0.4 }, 48)
    .tube(2.6, 0.5, 0.8, 5.4, 3.15, -7.2, WHITE, { rough: 0.4 }, 48)
    .tube(2.64, 2.64, 0.5, 5.4, 2.3, -7.2, WHITE, TRIM, 48)
    .tube(0.25, 0.25, 0.5, 5.4, 3.9, -7.2, STEEL, METAL, 12);
  // The rack, with the pipes along it and up into the columns and the tank.
  for (const x of [-6, -2, 2, 6]) {
    for (const z of [-4.4, -3])
      k.box(0.22, 3.4, 0.22, x, 0.15, z, STEEL, METAL);
    k.box(0.24, 0.2, 1.8, x, 3.45, -3.7, STEEL, METAL);
  }
  for (const [z, y, c] of [
    [-4.2, 3.82, RED],
    [-3.7, 3.82, BLUE],
    [-3.2, 3.8, PALE],
  ] as const)
    k.bar([-6.2, y, z], [6.4, y, z], 0.3, c, METAL);
  k.bar([-6, 3.82, -4.2], [-6, 3.82, -5.6], 0.3, RED, METAL)
    .bar([-2, 3.82, -3.7], [-2, 3.82, -7.4], 0.3, BLUE, METAL)
    .bar([0.6, 3.8, -3.2], [0.6, 3.8, -7.4], 0.3, PALE, METAL)
    .bar([5.4, 3.82, -3.7], [5.4, 3.4, -5], 0.3, BLUE, METAL);
  // Down to the valves by the road side, where the depot's lines start.
  for (const [x, z, c] of [
    [2.8, -4.2, RED],
    [4.2, -3.7, BLUE],
  ] as const) {
    k.bar([x, 3.82, z], [x, 1, z], 0.3, c, METAL)
      .bar([x, 1, z], [x, 1, 3], 0.3, c, METAL)
      .bar([x, 1, 3], [x, 0.15, 3], 0.3, c, METAL)
      .tube(0.4, 0.4, 0.12, x, 1.4, 1.6, YELLOW, METAL, 16)
      .bar([x, 1, 1.6], [x, 1.4, 1.6], 0.1, STEEL, METAL)
      .box(0.5, 0.7, 0.5, x, 0.15, -0.6, CONCRETE);
  }
  // The compressors' shed, with fans on its roof and a machine at its side.
  k.box(6.6, 2.8, 4.4, -4.6, 0.15, 1, WHITE, { rough: 0.5 })
    .box(7, 0.3, 4.8, -4.6, 2.95, 1, WHITE, TRIM)
    .box(1.1, 2.1, 0.08, -6.6, 0.15, 3.22, STEEL, { rough: 0.5 })
    .box(3, 0.8, 0.08, -3.6, 1.4, 3.22, GLASS, { lit: -1.4 });
  for (const x of [-6.4, -4.6, -2.8])
    k.tube(0.7, 0.7, 0.35, x, 3.25, 0.6, STEEL, METAL, 24).tube(
      0.55,
      0.55,
      0.04,
      x,
      3.6,
      0.6,
      DARK,
      {},
      24,
    );
  k.add(
    new THREE.CylinderGeometry(0.8, 0.8, 2.4, isCoarse() ? 12 : 32)
      .rotateX(Math.PI / 2)
      .translate(0.1, 1.15, 0.8),
    PALE,
    METAL,
  )
    .box(1.4, 0.4, 2, 0.1, 0.15, 0.8, CONCRETE)
    .bar([0.1, 1.8, 0.8], [0.1, 3.82, -3.2], 0.25, PALE, METAL);
  // The vent stack, stayed, with its light.
  k.tube(0.45, 0.3, 9.6, 8.2, 0.15, 0.5, STEEL, METAL, 24).tube(
    0.42,
    0.42,
    0.7,
    8.2,
    9.3,
    0.5,
    RED,
    {},
    24,
  );
  for (const [x, z] of [
    [6.8, 2.8],
    [9.8, 2.8],
    [8.2, -2],
  ] as const)
    k.bar([x, 0.15, z], [8.2, 6.5, 0.5], 0.05, DARK);
  for (const x of [-14.5, 14.5]) post(k, lamps, x, 13, 5.5, 0.15);
  lamps.push([-6.6, 2.7, 4.2, 6], [1.5, 5, -1.8, 8]);
  return {
    still: k.done(lamps),
    lamps,
    beacons: [[8.2, 10.3, 0.5]],
    turning: [],
    doors: [],
  };
}

// ---- Habitat: two round-ended modules banked with regolith, a tunnel between them, an airlock to the road, and a shield deck over all
function habitat(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const DUST = 0x8f8b83;
  const sides = isCoarse() ? 12 : 40;
  slab(k, 12, 12);
  // A part of the hull lying front to back: a round wider than it is tall.
  const hull = (x: number, z: number, l: number, grow: number) =>
    new THREE.CylinderGeometry(1.45, 1.45, l, sides, 1, l < 1)
      .rotateX(Math.PI / 2)
      .scale(1.5 * grow, grow, 1)
      .translate(x, 1.6, z);
  for (const x of [-3.8, 3.8]) {
    k.add(hull(x, -1, 9.4, 1), WHITE, { rough: 0.45 });
    for (const z of [-5.6, -1, 3.6]) k.add(hull(x, z, 0.3, 1.02), WHITE, TRIM);
    for (const z of [-5.7, 3.7])
      k.add(
        new THREE.SphereGeometry(1, sides, sides >> 1)
          .scale(2.175, 1.45, 1.2)
          .translate(x, 1.6, z),
        WHITE,
        { rough: 0.45 },
      );
    // the bank against its outer side
    k.add(
      new THREE.SphereGeometry(1, sides, 8, 0, Math.PI * 2, 0, Math.PI / 2)
        .scale(1.35, 2, 5.6)
        .translate(x * 1.48, 0.15, -1),
      DUST,
      { rough: 1 },
    );
    // Windows: in each end, and on the side that looks to the door.
    for (const z of [-6.82, 4.82])
      k.add(
        new THREE.CylinderGeometry(0.45, 0.45, 0.2, 24)
          .rotateX(Math.PI / 2)
          .translate(x, 1.8, z),
        GLASS,
        SHINE,
      );
    for (const z of [1.2, 2.8])
      k.box(0.12, 0.6, 0.9, x - Math.sign(x) * 2.17, 1.4, z, GLASS, SHINE);
  }
  // The tunnel between, and the airlock out of it.
  k.add(
    new THREE.CylinderGeometry(1.1, 1.1, 3.4, sides)
      .rotateZ(Math.PI / 2)
      .translate(0, 1.4, -1),
    PALE,
    { rough: 0.5 },
  )
    .box(2, 2.4, 5, 0, 0.15, 2, PALE, { rough: 0.5 })
    .box(2.4, 2.7, 0.4, 0, 0.15, 4.6, WHITE, TRIM)
    .box(1.3, 2.1, 0.08, 0, 0.15, 4.82, STEEL, METAL)
    .box(0.6, 0.45, 0.04, 0, 1.55, 4.87, GLASS, SHINE)
    .box(0.1, 0.4, 0.06, 0.45, 1, 4.88, YELLOW, METAL)
    .box(0.5, 0.14, 0.2, 0, 2.87, 4.8, DARK);
  // The antenna.
  k.tube(0.08, 0.05, 2.6, 5.2, 3.4, -5.4, STEEL, METAL, 8)
    .box(1.1, 0.06, 0.06, 5.2, 5.2, -5.4, STEEL, METAL)
    .box(0.7, 0.06, 0.06, 5.2, 5.6, -5.4, STEEL, METAL)
    .add(
      new THREE.SphereGeometry(0.6, 20, 6, 0, Math.PI * 2, 0, Math.PI / 3)
        .rotateX(Math.PI * 1.25)
        .translate(5.2, 4.8, -5.1),
      WHITE,
      { rough: 0.4 },
    );
  for (const x of [-10, 10]) post(k, lamps, x, 10, 4, 0.15);
  lamps.push([0, 2.8, 5.4, 5]);
  return {
    still: k.done(lamps),
    lamps,
    beacons: [[5.2, 6.05, -5.4]],
    turning: [],
    doors: [],
  };
}

// ---- Fuel depot --------------------------------------------------------------------------------------------------------------
function depot(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const T = -12;
  slab(k, 18, 20);
  k.box(35, 0.06, 23, 0, 0.15, 7.8, TAR, { rough: 0.95 });
  // A low wall round the tanks, to hold what they would spill.
  for (const z of [-19, -5]) k.box(34.4, 0.75, 0.4, 0, 0.15, z, CONCRETE);
  for (const x of [-17, 17]) k.box(0.4, 0.75, 14, x, 0.15, T, CONCRETE);
  // Two upright tanks, with a ladder each, and a round one for what has to stay cold.
  for (const x of [-11, -1]) {
    k.tube(4.1, 4.1, 0.4, x, 0.15, T, CONCRETE, {}, 40)
      .tube(3.8, 3.8, 8.6, x, 0.5, T, WHITE, { rough: 0.45 }, 40)
      .tube(3.8, 0.6, 1, x, 9.1, T, WHITE, { rough: 0.45 }, 40)
      .tube(3.84, 3.84, 0.9, x, 7.4, T, WHITE, TRIM, 40);
    for (const y of [2.8, 5.2]) k.tube(3.84, 3.84, 0.1, x, y, T, PALE, {}, 40);
    for (const s of [-0.28, 0.28])
      k.bar([x + s, 0.5, T + 3.95], [x + s, 9.9, T + 3.95], 0.07, STEEL, METAL);
    for (let y = 0.9; y < 9.8; y += 0.4)
      k.bar(
        [x - 0.28, y, T + 3.95],
        [x + 0.28, y, T + 3.95],
        0.05,
        STEEL,
        METAL,
      );
    k.tube(0.22, 0.22, 0.9, x, 9.9, T, STEEL, METAL, 10);
  }
  k.add(
    new THREE.SphereGeometry(
      3.9,
      isCoarse() ? 14 : 40,
      isCoarse() ? 8 : 24,
    ).translate(11, 6.6, T),
    WHITE,
    {
      rough: 0.35,
    },
  ).tube(3.95, 3.95, 0.5, 11, 6.35, T, WHITE, TRIM, 40);
  for (let a = 0; a < 8; a++) {
    const t = ((a + 0.5) * Math.PI) / 4;
    k.tube(
      0.2,
      0.2,
      6.4,
      11 + Math.cos(t) * 3.85,
      0.15,
      T + Math.sin(t) * 3.85,
      PALE,
      METAL,
      10,
    );
  }
  k.tube(0.25, 0.25, 1, 11, 10.4, T, STEEL, METAL, 10);
  beacons.push([11, 11.6, T]);
  // Pipes from each to the pump, over the wall.
  for (const [x, to, c] of [
    [-11, -3, RED],
    [-1, 0, 0x2f5d8a],
    [11, 3, PALE],
  ] as const) {
    k.bar([x, 1.3, T + 3.6], [x, 1.3, -6.4], 0.3, c, METAL)
      .bar([x, 1.3, -6.4], [to, 1.3, -6.4], 0.3, c, METAL)
      .bar([to, 1.3, -6.4], [to, 1.3, -3.4], 0.3, c, METAL);
    k.tube(0.4, 0.4, 0.12, x, 1.75, -7.2, YELLOW, METAL, 14);
  }
  // The pump: gauges, a lit front, three hoses on reels and the post that charges.
  k.box(8.4, 2.1, 1.6, 0, 0.15, -2.8, WHITE, { rough: 0.5 })
    .box(8.6, 0.3, 1.8, 0, 2.2, -2.8, WHITE, TRIM)
    .box(2.2, 0.7, 0.08, 0, 1.4, -1.98, GLASS, { lit: -1.4 });
  for (const [x, c] of [
    [-3, RED],
    [3, 0x2f5d8a],
  ] as const) {
    k.add(
      new THREE.TorusGeometry(0.55, 0.16, 8, 24).translate(x, 1.15, -1.85),
      0x17181a,
    )
      .add(
        new THREE.TorusGeometry(0.55, 0.16, 8, 24).translate(x, 1.15, -1.6),
        0x17181a,
      )
      .add(
        new THREE.CylinderGeometry(0.3, 0.3, 0.6, 16)
          .rotateX(Math.PI / 2)
          .translate(x, 1.15, -1.7),
        c,
        METAL,
      );
    k.bar([x + 0.55, 1.1, -1.6], [x + 0.75, 0.24, -1], 0.12, 0x17181a).bar(
      [x + 0.75, 0.24, -1],
      [x * 1.4, 0.24, 0.6],
      0.12,
      0x17181a,
    );
  }
  // Where to park: a box on the tarmac with its corners marked.
  for (const x of [-9, 9]) {
    for (const z of [2, 17]) {
      k.box(3, 0.02, 0.2, x - Math.sign(x) * 1.4, 0.22, z, YELLOW).box(
        0.2,
        0.02,
        3,
        x,
        0.22,
        z + (z < 9 ? 1.4 : -1.4),
        YELLOW,
      );
    }
  }
  k.box(0.16, 0.02, 9, 0, 0.22, 9.5, YELLOW);
  for (const x of [-5.6, 5.6])
    k.tube(0.14, 0.14, 1, x, 0.15, -1.4, YELLOW, {}, 10);
  for (const [x, z] of [
    [-16.6, -2.6],
    [16.6, -2.6],
    [-16.6, 18.6],
    [16.6, 18.6],
  ]) {
    post(k, lamps, x, z, 6, 0.15);
  }
  lamps.push([0, 3.4, -0.8, 6], [-6, 5, -6, 7], [5, 5, -6, 7]);
  return { still: k.done(lamps), lamps, beacons, turning: [], doors: [] };
}

// ---- Mission control ---------------------------------------------------------------------------------------------------------
function mission(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  slab(k, 22, 20);
  k.box(8, 0.06, 10, 0, 0.15, 15, TAR, { rough: 0.95 });
  for (const s of [-1, 1])
    k.box(16, 0.16, 6.4, s * 13, 0.15, 13.8, LAWN, { rough: 1 });
  // A dark ground floor set back under a wide white one that is nearly all window.
  k.box(30, 4.2, 17, 0, 0.15, -5, 0x4a4f55, { rough: 0.7 });
  for (let x = -14; x <= 14; x += 2.8)
    k.box(0.35, 4.2, 0.4, x, 0.15, 3.6, PALE);
  k.box(9, 3.4, 0.3, 0, 0.15, 3.6, GLASS, SHINE);
  for (const x of [-4.5, -1.5, 1.5, 4.5])
    k.box(0.14, 3.4, 0.2, x, 0.15, 3.75, WHITE);
  k.box(37, 0.7, 23, 0, 4.35, -4.5, WHITE, { rough: 0.5 })
    .box(35.6, 3, 21.6, 0, 5.05, -4.5, GLASS, SHINE)
    .box(37, 0.9, 23, 0, 8.05, -4.5, WHITE, { rough: 0.5 })
    .box(37.2, 0.3, 23.2, 0, 8.3, -4.5, WHITE, TRIM);
  for (let x = -17.5; x <= 17.6; x += 2.5)
    for (const z of [6.35, -15.35]) k.box(0.16, 3, 0.16, x, 5.05, z, WHITE);
  for (let z = -13; z <= 5; z += 2.5)
    for (const x of [-17.85, 17.85]) k.box(0.16, 3, 0.16, x, 5.05, z, WHITE);
  for (const x of [-16, -8, 8, 16])
    k.bar([x, 0.15, 5.4], [x * 0.94, 4.4, 4.4], 0.4, WHITE);
  // The room itself: a drum on top, with the light of its screens in the windows.
  k.tube(9, 9, 1.2, 0, 8.9, -5, PALE, {}, 48).tube(
    8.7,
    9.4,
    2.6,
    0,
    10.1,
    -5,
    0x24506e,
    { rough: 0.15, metal: 0.1, lit: -0.8 },
    48,
  );
  for (let a = 0; a < 24; a++) {
    const t = (a * Math.PI) / 12;
    k.bar(
      [Math.cos(t) * 8.76, 10.1, -5 + Math.sin(t) * 8.76],
      [Math.cos(t) * 9.46, 12.7, -5 + Math.sin(t) * 9.46],
      0.16,
      WHITE,
    );
  }
  k.tube(10, 10, 0.5, 0, 12.7, -5, WHITE, TRIM, 48).tube(
    9.9,
    6,
    0.9,
    0,
    13.2,
    -5,
    WHITE,
    { rough: 0.6 },
    48,
  );
  k.tube(0.14, 0.06, 9, 0, 14, -5, WHITE, METAL, 8);
  beacons.push([0, 23.3, -5]);
  for (const y of [16.5, 18.5])
    k.bar([-1.4, y, -5], [1.4, y, -5], 0.08, WHITE, METAL);
  k.tube(0.8, 0.6, 1, 13.5, 8.9, -10, PALE, {}, 16)
    .box(3, 1.3, 2.2, -13, 8.9, -11, STEEL)
    .box(2, 1, 2, -13, 8.9, -7, STEEL);
  // The countdown clock on the lawn.
  {
    const x0 = 13;
    const z = 15.4;
    const seg = (x: number, on: string) => {
      const at: Record<string, [number, number, number, number]> = {
        a: [0.7, 0.14, 0, 1.5],
        b: [0.14, 0.7, 0.36, 0.8],
        c: [0.14, 0.7, 0.36, 0],
        d: [0.7, 0.14, 0, -0.06],
        e: [0.14, 0.7, -0.36, 0],
        f: [0.14, 0.7, -0.36, 0.8],
        g: [0.7, 0.14, 0, 0.72],
      };
      for (const c of on) {
        const [w, h, dx, y] = at[c];
        k.box(w, h, 0.05, x + dx, 1.5 + y, z + 0.32, 0xff9a3a, { lit: 2.4 });
      }
    };
    k.box(8.6, 2.9, 0.6, x0, 0.8, z, 0x15181c, { rough: 0.5 })
      .box(9, 0.6, 1.2, x0, 0.3, z, CONCRETE)
      .box(8.9, 0.2, 0.8, x0, 3.7, z, WHITE, TRIM);
    k.box(0.9, 0.14, 0.05, x0 - 3.3, 2.95, z + 0.32, 0xff9a3a, { lit: 2.4 })
      .box(0.14, 1.5, 0.05, x0 - 3.3, 1.45, z + 0.32, 0xff9a3a, { lit: 2.4 })
      .box(0.6, 0.14, 0.05, x0 - 2.2, 2.2, z + 0.32, 0xff9a3a, { lit: 2.4 }); // T −
    seg(x0 - 1, "abcdef");
    seg(x0 + 0.25, "abcdef");
    seg(x0 + 2, "bc");
    seg(x0 + 3.25, "abcdef"); // 00:10
    for (const y of [1.85, 2.5])
      k.box(0.16, 0.16, 0.05, x0 + 1.15, y, z + 0.32, 0xff9a3a, { lit: 2.4 });
  }
  flag(k, -18.5, 14.4, 9, WHITE, TRIM);
  flag(k, -14.5, 14.4, 10, 0xdedfdd);
  flag(k, -10.5, 14.4, 9, 0x2f5d8a);
  for (const [x, z, s] of [
    [-19.5, 11.6, 1],
    [-6, 12, 1.1],
    [7, 11.8, 1.1],
    [19.6, 11.4, 1.2],
  ]) {
    tree(k, x, z, s);
  }
  for (const s of [-1, 1]) bench(k, s * 5, 8.8);
  for (const [x, z] of [
    [-4.8, 16.8],
    [4.8, 16.8],
    [-20.6, 16.6],
    [20.6, 16.8],
    [-20.6, -16.8],
    [20.6, -16.8],
  ]) {
    post(k, lamps, x, z, 4.8, 0.15);
  }
  lamps.push([-9, 4, 4.9, 4], [0, 4, 5.2, 4], [9, 4, 4.9, 4]); // under the overhang
  for (const s of [-1, 1]) {
    lamps.push([s * 11, 9.4, 3, 7]);
    k.box(0.6, 0.4, 0.4, s * 11, 8.95, 3, DARK);
  }
  const at: [number, number, number] = [13.5, 10.6, -10];
  return {
    still: k.done(lamps),
    lamps,
    beacons,
    doors: [],
    turning: [{ geo: dish(2).done(from(lamps, at)), at, rate: 0.1, phase: 1 }],
  };
}

// ---- The crew's place: a saucer of a bar by a pool the shape of a lunar sea -------------------------------------------------------
function lounge(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const X = 4;
  const Z = -5;
  slab(k, 18, 20);
  k.box(4, 0.06, 15.4, X, 0.15, 11.9, PALE, { rough: 0.95 }).box(
    11,
    0.06,
    2.6,
    0,
    0.16,
    18.6,
    TAR,
    { rough: 0.95 },
  );
  for (const [w, d, x, z] of [
    [4, 24, 15.6, -4],
    [35, 2.2, 0, -16.6],
    [12, 5, 11.5, 14.8],
    [4, 4, -15.6, 15.6],
  ]) {
    k.box(w, 0.16, d, x, 0.15, z, LAWN, { rough: 1 });
  }
  // Glass all the way round under a roof like a flying saucer, with portholes in its rim.
  k.tube(7.6, 7.6, 0.5, X, 0.15, Z, WOOD, {}, 40).tube(
    7,
    7,
    3.2,
    X,
    0.65,
    Z,
    GLASS,
    SHINE,
    40,
  );
  for (let a = 0; a < 16; a++) {
    const t = (a * Math.PI) / 8;
    k.box(
      0.16,
      3.2,
      0.16,
      X + Math.cos(t) * 7.04,
      0.65,
      Z + Math.sin(t) * 7.04,
      WHITE,
    );
  }
  const saucer = new THREE.LatheGeometry(
    (
      [
        [0.01, 3.6],
        [7, 3.7],
        [10, 4.7],
        [10.4, 5.1],
        [10, 5.5],
        [6.4, 6.7],
        [4, 7.1],
        [0.01, 7.2],
      ] as [number, number][]
    ).map(([r, y]) => new THREE.Vector2(r, y)),
    56,
  ).toNonIndexed();
  saucer.computeVertexNormals();
  k.add(saucer.translate(X, 0, Z), WHITE, { rough: 0.35, metal: 0.15 }).add(
    new THREE.TorusGeometry(10.35, 0.2, 8, 72)
      .rotateX(Math.PI / 2)
      .translate(X, 5.1, Z),
    WHITE,
    TRIM,
  );
  for (let a = 0; a < 20; a++) {
    const t = (a * Math.PI) / 10;
    k.add(
      new THREE.SphereGeometry(0.26, 10, 8).translate(
        X + Math.cos(t) * 8.9,
        4.28,
        Z + Math.sin(t) * 8.9,
      ),
      0xfff0cf,
      { lit: 1.8 },
    );
  }
  k.add(
    new THREE.SphereGeometry(3.4, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2)
      .scale(1, 0.75, 1)
      .translate(X, 7, Z),
    GLASS,
    { rough: 0.1, metal: 0.1, lit: 0.55 },
  );
  for (let a = 0; a < 4; a++) {
    k.add(
      new THREE.TorusGeometry(3.43, 0.07, 6, 28, Math.PI)
        .scale(1, 0.75, 1)
        .rotateY((a * Math.PI) / 4)
        .translate(X, 7, Z),
      WHITE,
    );
  }
  // The way in: steps, double doors, a canopy.
  k.box(4, 0.3, 1.6, X, 0.15, Z + 8, WOOD)
    .box(2.6, 2.6, 0.5, X, 0.65, Z + 7, DARK)
    .box(1.1, 2.3, 0.1, X - 0.6, 0.7, Z + 7.28, GLASS, SHINE)
    .box(1.1, 2.3, 0.1, X + 0.6, 0.7, Z + 7.28, GLASS, SHINE);
  // Stools and a bar seen through the glass would be hidden by its own light; they sit outside instead.
  k.box(8.6, 0.12, 9, -11.2, 0.15, -10.6, WOOD);
  k.box(5, 1.1, 0.9, -11.4, 0.25, -13.6, WOOD).box(
    5.4,
    0.12,
    1.2,
    -11.4,
    1.35,
    -13.6,
    WHITE,
    TRIM,
  );
  for (let q = 0; q < 4; q++) {
    k.tube(0.06, 0.06, 0.8, -13 + q * 1.1, 0.25, -12.2, STEEL, METAL, 6).tube(
      0.26,
      0.26,
      0.12,
      -13 + q * 1.1,
      1.05,
      -12.2,
      RED,
      {},
      12,
    );
  }
  for (const [x, z] of [
    [-13.4, -9],
    [-9, -8.4],
  ]) {
    k.tube(0.8, 0.8, 0.08, x, 0.95, z, WHITE, {}, 18)
      .tube(0.06, 0.06, 2.6, x, 0.25, z, STEEL, METAL, 6)
      .add(
        new THREE.ConeGeometry(1.7, 0.7, 10).translate(x, 3, z),
        WHITE,
        TRIM,
      );
    for (let a = 0; a < 3; a++) {
      const t = a * 2.1 + x;
      k.tube(
        0.25,
        0.25,
        0.45,
        x + Math.cos(t) * 1.25,
        0.25,
        z + Math.sin(t) * 1.25,
        WOOD,
        {},
        10,
      );
    }
  }
  // The Sea of Tranquility: a pool in grey moonstone, with craters for hot tubs.
  {
    const edge = (o: number) => {
      const l: THREE.Vector2[] = [];
      for (let a = 0; a < 64; a++) {
        const t = (a * Math.PI) / 32;
        const r =
          4.4 +
          0.7 * Math.sin(2 * t + 0.6) +
          0.5 * Math.sin(3 * t + 2) +
          0.25 * Math.sin(5 * t) +
          o;
        l.push(new THREE.Vector2(Math.cos(t) * r * 1.15, Math.sin(t) * r));
      }
      return new THREE.Shape(l);
    };
    const flat = (o: number, h: number) =>
      new THREE.ExtrudeGeometry(edge(o), { depth: h, bevelEnabled: false })
        .rotateX(-Math.PI / 2)
        .translate(-9.4, 0.15, 4.2);
    k.add(flat(1.1, 0.1), 0x9a9a98, { rough: 1 })
      .add(flat(0.35, 0.28), 0xc4c4c0, { rough: 0.9 })
      .add(flat(0, 0.3), 0x2a8fb5, { rough: 0.06, lit: -0.4 });
    for (const [x, z, r] of [
      [-2.2, 8.2, 1.3],
      [-15.2, 10.4, 1.1],
    ]) {
      k.tube(
        r + 0.7,
        r + 0.25,
        0.65,
        x,
        0.15,
        z,
        0xb0b0ac,
        { rough: 1 },
        24,
      ).tube(r, r, 0.68, x, 0.15, z, 0x2a8fb5, { rough: 0.06, lit: -0.5 }, 24);
    }
    for (const [x, ry] of [
      [-13, 0.2],
      [-10.8, 0],
      [-8.6, -0.2],
    ]) {
      k.add(
        new THREE.BoxGeometry(0.8, 0.12, 1.9)
          .translate(0, 0.5, 0)
          .rotateY(ry)
          .translate(x, 0.05, 11.6),
        WHITE,
      ).add(
        new THREE.BoxGeometry(0.8, 0.12, 0.9)
          .rotateX(-0.8)
          .translate(0, 0.75, 1.15)
          .rotateY(ry)
          .translate(x, 0.05, 11.6),
        WHITE,
        TRIM,
      );
    }
  }
  // A fire to sit round.
  k.tube(1, 1.1, 0.5, 11.6, 0.15, 10, 0x77726a, { rough: 1 }, 16)
    .tube(0.8, 0.8, 0.54, 11.6, 0.15, 10, DARK, { lit: 1.2 }, 14)
    .add(
      new THREE.ConeGeometry(0.4, 1.1, 8).translate(11.6, 1.2, 10),
      0xff8a2a,
      { lit: 1 },
    )
    .add(
      new THREE.ConeGeometry(0.25, 0.8, 8).translate(11.95, 1, 10.2),
      0xffb04a,
      { lit: 1.2 },
    );
  for (let a = 0; a < 5; a++) {
    const t = (a * 2 * Math.PI) / 5 + 0.3;
    bench(
      k,
      11.6 + Math.cos(t) * 2.8,
      10 + Math.sin(t) * 2.8,
      -t + Math.PI / 2,
    );
  }
  // Its sign: a ringed planet on a pole.
  k.tube(0.16, 0.12, 8, -15.6, 0.15, 15.6, WHITE, METAL, 10).add(
    new THREE.SphereGeometry(1.3, 24, 16).translate(-15.6, 9.2, 15.6),
    0xff9a4a,
    { lit: 0.45, rough: 0.5 },
  );
  k.add(
    new THREE.TorusGeometry(2.1, 0.14, 8, 56)
      .rotateX(Math.PI / 2 - 0.35)
      .rotateZ(0.3)
      .translate(-15.6, 9.2, 15.6),
    0x58c8ff,
    { lit: -0.8 },
  );
  // Strings of lights over the terrace.
  const poles: [number, number][] = [
    [-16.6, -2],
    [-16.6, -15],
    [-5.8, -15.2],
    [-4.6, 13.4],
    [-16.8, 12.8],
  ];
  const H = 4.6;
  for (const [x, z] of poles) k.tube(0.08, 0.06, H, x, 0.15, z, DARK, {}, 8);
  for (const [a, b] of [
    [0, 1],
    [1, 2],
    [0, 2],
    [0, 4],
    [3, 4],
    [0, 3],
  ]) {
    const [x0, z0] = poles[a];
    const [x1, z1] = poles[b];
    const n = Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.5);
    const at = (q: number): [number, number, number] => {
      const t = q / n;
      return [x0 + (x1 - x0) * t, H - 3.2 * t * (1 - t), z0 + (z1 - z0) * t];
    };
    for (let q = 0; q < n; q++) {
      k.bar(at(q), at(q + 1), 0.03, DARK);
      if (q) {
        k.add(
          new THREE.SphereGeometry(0.13, 7, 5)
            .translate(...at(q))
            .translate(0, -0.14, 0),
          0xfff0cf,
          { lit: 2.4 },
        );
      }
    }
  }
  for (const [x, z, s] of [
    [15.6, -13, 1.2],
    [16, -7, 1],
    [15.4, 1, 1.15],
    [8, 15.4, 1],
    [15.8, 14.6, 1.2],
    [-9, -16.6, 1],
    [6, -16.6, 1.1],
  ]) {
    tree(k, x, z, s);
  }
  const glares = lamps;
  for (const [x, z] of [
    [1.4, 16.6],
    [6.8, 16.6],
    [16.8, 5.4],
  ]) {
    post(k, glares, x, z, 4, 0.15);
  }
  const still = k.done([
    ...lamps,
    [-12, 3.4, -9, 5],
    [-9, 3.6, 5, 5],
    [11.6, 1.6, 10, 4],
    [X, 3, Z + 9, 5],
    [X - 8.6, 3, Z, 4],
    [X + 8.6, 3, Z, 4],
    [X, 11, Z + 9, 8],
  ]);
  return { still, lamps, beacons: [], turning: [], doors: [] };
}

// ---- Up to the deck: a ramp at both ends and stairs behind the tower, solid to the ground -------------------------------------------
/** In the gear's frame (x north, y up from the deck, z east). */
export interface Way {
  geo: THREE.BufferGeometry;
  lamps: Lamp[];
}
const ways = new Map<string, Way>();
/** (Of a camp or a field station it is the whole pad: render/camp.ts; and of a heavy one: heavyPad.ts, ringPad.ts.) */
export function approach(pad: PadKind): Way {
  const key = `${pad.level} ${coarse}`;
  const had = ways.get(key);
  if (had) return had;
  const way =
    pad.level === 0
      ? campPad(pad)
      : pad.level === 1
        ? fieldPad(pad)
        : pad.heavy
          ? pad.heavy === "hill"
            ? hillPad()
            : ringPad()
          : bigWay();
  ways.set(key, way);
  return way;
}
function bigWay(): Way {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const H = PAD_RAISE;
  const W = PAD_HALF;
  const far = W + RAMP.L;
  const base = -H - 0.6;
  const grey = 0x7c7972;
  const f: Finish = { rough: 0.95 };
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -far : W;
    const x1 = s < 0 ? -W : far;
    const top = (x: number) =>
      -H * Math.max(0, Math.min(1, (Math.abs(x) - W) / RAMP.L));
    bank(k, "x", x0, x1, -RAMP.z1, -RAMP.z0, base, top, grey, f);
    for (const [a, b] of [
      [-RAMP.z1 - 0.4, -RAMP.z1],
      [-RAMP.z0, -RAMP.z0 + 0.4],
    ]) {
      bank(k, "x", x0, x1, a, b, base, (x) => top(x) + 0.45, 0x9a978f, f);
      bank(
        k,
        "x",
        x0,
        x1,
        a + 0.05,
        b - 0.05,
        (x) => top(x) + 0.45,
        (x) => top(x) + 0.48,
        YELLOW,
      );
    }
    for (let q = 4; q < RAMP.L; q += 4) {
      bank(
        k,
        "x",
        s * (W + q) - 1,
        s * (W + q) + 1,
        -13.1,
        -12.9,
        (x) => top(x) - 0.05,
        (x) => top(x) + 0.02,
        0xd8d5c8,
      );
    }
    for (const q of [2, 17, 32])
      post(
        k,
        lamps,
        s * (W + q),
        -RAMP.z1 - 1,
        4 + H - (H * q) / RAMP.L,
        -H,
        9,
      );
  }
  // Steps up both halves of the deck, each down to the ground, between two walls with handrails.
  const { half, run, rest, steps } = STAIRS;
  const long = 2 * run + rest;
  const foot = -W - long;
  const tread = run / steps;
  const rise = H / 2 / steps;
  const line = (z: number) => -H + stairsUp(z - foot);
  for (const side of [0, Math.PI]) {
    turned(k, lamps, side, (at) => {
      for (let fl = 0; fl < 2; fl++) {
        for (let q = 0; q < steps; q++) {
          const y = -H + fl * (H / 2) + (q + 1) * rise;
          const z = foot + fl * (run + rest) + (q + 0.5) * tread;
          const under = Math.max(base, y - 2 * rise); // (what is lower is behind the step before it)
          k.box(
            2 * half,
            y - under,
            tread,
            0,
            under,
            z,
            q === steps - 1 || !q ? 0xa5a29a : grey,
            f,
          ).box(
            2 * half,
            0.03,
            0.06,
            0,
            y - 0.02,
            z - tread / 2 + 0.03,
            YELLOW,
          );
        }
      }
      k.box(
        2 * half,
        -H / 2 - base,
        rest,
        0,
        base,
        foot + run + rest / 2,
        grey,
        f,
      );
      for (const s of [-1, 1]) {
        const a = s < 0 ? -half - 0.35 : half;
        bank(
          k,
          "z",
          foot - 0.2,
          -W,
          a,
          a + 0.35,
          base,
          (z) => line(z) + 0.4,
          0x9a978f,
          f,
        );
        const x = s * (half + 0.17);
        const marks = [
          foot,
          foot + run / 2,
          foot + run,
          foot + run + rest,
          foot + 1.5 * run + rest,
          -W - 0.1,
        ];
        marks.forEach((z, q) => {
          const y = line(z);
          k.bar([x, y, z], [x, y + 1.15, z], 0.07, YELLOW, METAL);
          if (q) {
            for (const h of [0.75, 1.12]) {
              k.bar(
                [x, line(marks[q - 1]) + h, marks[q - 1]],
                [x, y + h, z],
                0.055,
                YELLOW,
                METAL,
              );
            }
          }
        });
        for (const z of [foot - 0.6, foot + run + rest / 2]) {
          post(k, at, s * (half + 0.9), z, z < foot ? 3.6 : 3.6 + H / 2, -H, 6);
        }
      }
      k.box(9, 0.62, 5, 0, base, foot - 2.2, 0x9b988f, f); // paving at their foot
    });
  }
  return { geo: k.done(lamps), lamps };
}

const MAKE: Record<Exclude<OwnKind, RunwayKind | PadBuilding>, () => Model> = {
  camp,
  field,
  comms,
  rigtent,
  shed,
  hall,
  assembly,
  canvas,
  hangar,
  longhangar,
  leanto,
  garage,
  lab,
  mission,
  lounge,
  depot,
  solar,
  reactor,
  mine,
  plant,
  habitat,
  tower,
};
const made = new Map<string, Model>();
/** (A runway isn't one of these: render/runway.ts.) */
export const modelOf = (kind: Exclude<OwnKind, RunwayKind | PadBuilding>) => {
  const key = `${kind} ${coarse}`;
  let m = made.get(key);
  if (!m) made.set(key, (m = MAKE[kind]()));
  return m;
};
