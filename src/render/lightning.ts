// Lightning. The world is cut into cells some tens of km wide, and in each there is or isn't a strike every few seconds, by
// a roll of the cell, the time and how thick a front stands there (render/cloudCover.ts). The same roll is made in the
// shaders, which light the clouds, and here, for what is near: the bolt, the light it throws, and the thunder. So a storm
// flickers the same from the ground and from orbit, and for every player, and nothing has to be sent or kept.
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  asin,
  atan,
  attribute,
  cameraProjectionMatrix,
  clamp,
  cos,
  cross,
  exp,
  float,
  floor,
  length,
  max,
  modelViewMatrix,
  normalize,
  positionLocal,
  select,
  sin,
  smoothstep,
  uint,
  renderGroup,
  uniform,
  uvec3,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { fixedToWorld } from "../sim/axis";
import type { Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { carried } from "../sim/weather";
import { sampleTerrain } from "../terrain/height";
import { addSettings, choice } from "../ui/quickSettings";
import type { CloudCover } from "./cloudCover";
import { fxMaterial, toFx } from "./fx";
import { claimFlash } from "./sharedLights";
import { quatOf } from "./turn";

type Node = any;
const SLOT = 6; // s of the world's clock in which a cell has a strike or none
const LASTS = 0.9; // s, the longest a flash is seen
const LATEST = SLOT - LASTS; // s into its slot that one can start
const CELL = 40_000; // m
const OFTEN = 0.4; // the chance of a strike in a slot, under the thickest front
const REACH = 4; // cells round the camera that are looked through for what is near
const HIGH = 20_000; // m over the ground from where flashes are seen too far off to look through
const HEARD = 22_000; // m that thunder carries
const LIT = 60_000; // m that a flash lights the ground from
const COLOR = new THREE.Color(0.7, 0.8, 1);
const LS = "spacerace.flashes.v1";

/** The player has them fade in and out instead of flicker. */
let soft = false;
const uSoft = uniform(0);
function soften(v: boolean) {
  soft = v;
  uSoft.value = v ? 1 : 0;
}
const chosen = () => {
  try {
    const was = localStorage.getItem(LS);
    if (was) return was === "soft";
  } catch {
    // (no storage: as the system has it)
  }
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
};
const setting = () =>
  choice<boolean>(
    "flashes",
    "Comfort",
    "Lightning",
    () => [
      [false, "Full"],
      [true, "Soft", "Fades in and out, with no flicker"],
    ],
    () => soft,
    (v) => {
      soften(v);
      try {
        localStorage.setItem(LS, v ? "soft" : "full");
      } catch {
        // (kept until the page closes)
      }
    },
  );

/** What a flash adds to the light of the air, the clouds' undersides and the sky a sea mirrors, where the camera is. */
export const FLASH = uniform(new THREE.Color(0, 0, 0)).setGroup(renderGroup);

/** Three rolls, 0..1, from three whole numbers (Jarzynski and Olano's pcg3d). Its twin for shaders is below. */
function roll(a: number, b: number, c: number): Vec3 {
  const mix = (n: number) => (Math.imul(n, 1664525) + 1013904223) | 0;
  let [x, y, z] = [mix(a), mix(b), mix(c)];
  const stir = () => {
    x = (x + Math.imul(y, z)) | 0;
    y = (y + Math.imul(z, x)) | 0;
    z = (z + Math.imul(x, y)) | 0;
  };
  stir();
  x ^= x >>> 16;
  y ^= y >>> 16;
  z ^= z >>> 16;
  stir();
  return [x, y, z].map((n) => (n >>> 8) / 2 ** 24) as Vec3;
}
const rollOf = (cell: Node): Node =>
  Fn(() => {
    const v = uvec3(cell)
      .mul(uint(1664525))
      .add(uint(1013904223))
      .toVar() as Node;
    const stir = () => {
      v.x.addAssign(v.y.mul(v.z));
      v.y.addAssign(v.z.mul(v.x));
      v.z.addAssign(v.x.mul(v.y));
    };
    stir();
    v.assign(v.bitXor(v.shiftRight(uvec3(16))));
    stir();
    return vec3(v.shiftRight(uvec3(8))).div(2 ** 24);
  })();
const SECOND = 7919; // added to a cell's row for its second roll

/** How bright a flash is `age` s after it struck: twice, or once and slowly. */
function flicker(age: number) {
  if (age < 0 || age > LASTS) return 0;
  if (soft) return 0.35 * Math.sin((Math.PI * age) / LASTS) ** 2;
  const e = (x: number) => (x < 0 ? 0 : Math.exp(-x * 7));
  return Math.min(1, e(age) + 0.8 * e(age - 0.2));
}
const flickerOf = (age: Node): Node => {
  const e = (x: Node) => select(x.lessThan(0), float(0), exp(x.mul(-7)));
  const slow = sin(age.mul(Math.PI / LASTS));
  return select(
    uSoft.greaterThan(0.5),
    slow.mul(slow).mul(0.35),
    e(age)
      .add(e(age.sub(0.2)).mul(0.8))
      .min(1),
  );
};
/** The chance of a strike under a front as thick as this. */
const chance = (front: number, always: number) => {
  const x = Math.max(0, Math.min(1, (front - 0.35) / 0.5));
  return OFTEN * Math.max(x * x * (3 - 2 * x), always);
};

interface Strike {
  /** s of its slot it starts at. */ at: number;
  /** Unit direction, planet-fixed, and m over the sea of the ground there. */ d: Vec3;
  low: number;
  /** It comes down to the ground. */ bolt: boolean;
  seed: number;
  begun: boolean;
}
/** A strike as it begins, for the thunder: how far off, and which way (scene axes). */
export interface Struck {
  off: number;
  to: THREE.Vector3;
  bolt: boolean;
}

export class Lightning {
  private readonly uOn = uniform(0);
  private readonly uSlot = uniform(0, "uint");
  private readonly uAt = uniform(0); // s into the slot
  private readonly uRows = uniform(100);
  private readonly uCell = uniform(CELL);
  private readonly uAlways = uniform(0);
  private readonly uR = uniform(1);
  /** How far the cells are moved over in this slot, in cells: a strike keeps off their edges, so a place on one would never see any. */
  private readonly uShift = uniform(new THREE.Vector2());
  private body: Body | null = null;
  private always = 0;
  private cell = CELL;
  private rows = 100;
  private near: Strike[] = [];
  private nearOf = "";
  private readonly bolts = [new Bolt(), new Bolt()];
  /** Those of this frame. */
  readonly struck: Struck[] = [];

  constructor(private readonly cover: CloudCover) {
    soften(chosen());
    addSettings(() => [setting()]);
  }

  addTo(scene: THREE.Object3D) {
    for (const b of this.bolts) scene.add(b.group);
  }

  setBody(b: Body) {
    const clouds = b.atmosphere?.sky?.clouds;
    this.body = b;
    this.always = clouds?.lightning ?? 0;
    // (Where it never stops, there is more of it, and larger with the clouds.)
    this.cell = this.always
      ? 26_000 * (b.atmosphere?.sky?.cloudSize ?? 1)
      : CELL;
    this.rows = Math.max(4, Math.round((Math.PI * b.radius) / this.cell));
    this.uRows.value = this.rows;
    this.uCell.value = this.cell;
    this.uAlways.value = this.always;
    this.uR.value = b.radius;
    this.nearOf = "";
    this.near = [];
  }

  /** Cells round the world in a row. */
  private readonly across = (row: number, shift: number) =>
    Math.max(
      1,
      Math.floor(
        2 *
          this.rows *
          Math.cos(((row + 0.5 - shift) / this.rows - 0.5) * Math.PI) +
          0.5,
      ),
    );
  private readonly shift = (slot: number) => roll(slot, SECOND, 1).slice(0, 2);

  /** How brightly lightning lights the clouds at a unit direction in their own frame, 0..1. wider: seen from orbit, where a true one is a speck. */
  glow(l: Node, wider = 1): Node {
    return Fn(() => {
      const out = float(0).toVar();
      If(this.uOn.greaterThan(0), () => {
        const v = asin(clamp(l.y, -1, 1))
          .div(Math.PI)
          .add(0.5);
        const u = (atan as Node)(l.z, l.x)
          .div(2 * Math.PI)
          .add(0.5);
        const row = floor(v.mul(this.uRows).add(this.uShift.y)).toVar();
        const n = floor(
          cos(
            row
              .add(0.5)
              .sub(this.uShift.y)
              .div(this.uRows)
              .sub(0.5)
              .mul(Math.PI),
          )
            .mul(this.uRows)
            .mul(2)
            .add(0.5),
        )
          .max(1)
          .toVar();
        const col = floor(u.mul(n).add(this.uShift.x)).mod(n).toVar();
        const r = rollOf(uvec3(uint(col), uint(row), this.uSlot)).toVar();
        If(r.x.lessThan(OFTEN), () => {
          const lon = col
            .add(r.y.mul(0.5).add(0.25).sub(this.uShift.x))
            .div(n)
            .sub(0.5)
            .mul(2 * Math.PI);
          const lat = row
            .add(r.z.mul(0.5).add(0.25).sub(this.uShift.y))
            .div(this.uRows)
            .sub(0.5)
            .mul(Math.PI);
          const c = vec3(
            cos(lat).mul(cos(lon)),
            sin(lat),
            cos(lat).mul(sin(lon)),
          ).toVar();
          const r2 = rollOf(
            uvec3(uint(col), uint(row).add(uint(SECOND)), this.uSlot),
          );
          const age = this.uAt.sub(r2.x.mul(LATEST)).toVar();
          If(age.greaterThan(0).and(age.lessThan(LASTS)), () => {
            const often = max(
              smoothstep(0.35, 0.85, this.cover.at(c).w),
              this.uAlways,
            ).mul(OFTEN);
            const off = length(l.sub(c)).mul(this.uR).div(this.uCell).toVar();
            const core = off.div(0.05 * wider);
            const wide = off.div(0.13 * wider);
            out.assign(
              select(r.x.lessThan(often), float(1), float(0))
                .mul(flickerOf(age))
                .mul(
                  exp(core.mul(core).negate()).add(
                    exp(wide.mul(wide).negate()).mul(0.35),
                  ),
                )
                .mul(smoothstep(0.25, 0.18, off)),
            );
          });
        });
      });
      return out;
    })();
  }

  /** The strikes of a slot within some cells of a place. l: the camera's direction in the clouds' frame. */
  private look(slot: number, l: Vec3, turn: number) {
    const B = this.body!;
    const { rows } = this;
    const v = Math.asin(Math.max(-1, Math.min(1, l[1]))) / Math.PI + 0.5;
    const u = Math.atan2(l[2], l[0]) / (2 * Math.PI) + 0.5;
    const [sx, sy] = this.shift(slot);
    const row0 = Math.floor(v * rows + sy);
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    this.near = [];
    for (
      let row = Math.max(0, row0 - REACH);
      row <= Math.min(rows, row0 + REACH);
      row++
    ) {
      const n = this.across(row, sy);
      const col0 = Math.floor(u * n + sx);
      const wide = Math.min(REACH, Math.floor((n - 1) / 2));
      for (let k = -wide; k <= wide; k++) {
        const col = (col0 + k + n) % n;
        const [a, b, e] = roll(col, row, slot);
        if (a >= OFTEN) continue;
        const lon = ((col + 0.25 + 0.5 * b - sx) / n - 0.5) * 2 * Math.PI;
        const lat = ((row + 0.25 + 0.5 * e - sy) / rows - 0.5) * Math.PI;
        const q = Math.cos(lat);
        const at: Vec3 = [q * Math.cos(lon), Math.sin(lat), q * Math.sin(lon)];
        if (a >= chance(this.cover.frontAt(at), this.always)) continue;
        const [when, kind, seed] = roll(col, row + SECOND, slot);
        // (Back from the clouds' frame to the ground's: weather.ts carried.)
        const d: Vec3 = [at[0] * c + at[2] * s, at[1], at[2] * c - at[0] * s];
        const bolt = kind < 0.4 && B.terrain.recipe !== "gas";
        this.near.push({
          at: when * LATEST,
          d,
          low: bolt ? Math.max(0, sampleTerrain(B.id, d, B.radius).h) : 0,
          bolt,
          seed: Math.floor(seed * 2 ** 24),
          begun: false,
        });
      }
    }
  }

  /**
   * Once a frame. mid: the planet's middle; eye: the camera (scene axes); pf: the camera from the planet's middle, in the
   * ground's frame; still: time runs too fast for flashes. Gives how strongly the camera's surroundings are lit, 0 mostly.
   */
  update(
    t: number,
    pf: Vec3,
    spin: number,
    mid: THREE.Vector3,
    eye: THREE.Vector3,
    still: boolean,
    map: boolean,
  ) {
    const B = this.body;
    this.struck.length = 0;
    FLASH.value.setScalar(0);
    this.uOn.value = 0;
    for (const b of this.bolts) b.group.visible = false;
    const stormy =
      !!B?.atmosphere && (this.always || (B.seasons && !B.seasons.falls?.caps));
    if (!B || !stormy || still) return 0;
    const slot = Math.floor(t / SLOT);
    const at = t - slot * SLOT;
    this.uSlot.value = slot % 2 ** 24;
    this.uShift.value.fromArray(this.shift(slot % 2 ** 24));
    this.uAt.value = at;
    const r = Math.hypot(...pf);
    const high = r - B.radius;
    if (high > HIGH || map) {
      this.uOn.value = 1;
      this.nearOf = "";
      return 0;
    }
    const turn = carried(t, B);
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const l: Vec3 = [
      (pf[0] * c - pf[2] * s) / r,
      pf[1] / r,
      (pf[0] * s + pf[2] * c) / r,
    ];
    const of = `${B.id} ${slot}`;
    if (of !== this.nearOf) {
      this.nearOf = of;
      this.look(slot % 2 ** 24, l, turn);
      // (Those before now were seen, or came before one was here.)
      for (const x of this.near) x.begun = at > x.at + LASTS;
    }
    const base = B.atmosphere?.sky?.clouds?.base ?? 1500;
    let most = 0;
    let bolts = 0;
    for (const x of this.near) {
      const bright = flicker(at - x.at);
      if (!bright) continue;
      this.uOn.value = 1;
      const up = Math.max(400, x.bolt ? (base + x.low) / 2 : base);
      const foot = fixedToWorld(
        B,
        [
          x.d[0] * (B.radius + up),
          x.d[1] * (B.radius + up),
          x.d[2] * (B.radius + up),
        ],
        spin,
      );
      this.place.set(...foot).add(mid);
      const off = this.place.distanceTo(eye);
      if (!x.begun) {
        x.begun = true;
        if (off < HEARD)
          this.struck.push({
            off,
            to: this.place.clone().sub(eye).divideScalar(off),
            bolt: x.bolt,
          });
      }
      if (off > LIT) continue;
      if (x.bolt && high < base + 1000 && bolts < this.bolts.length)
        this.bolts[bolts++].show(B, x, base, spin, mid, bright, high < base);
      const lit = ((x.bolt ? 1 : 0.55) * bright * 5) / (1 + (off / 3000) ** 2);
      if (lit <= most) continue;
      most = lit;
      claimFlash(this.place, COLOR, lit, off);
    }
    FLASH.value.copy(COLOR).multiplyScalar(most);
    return most;
  }
  private readonly place = new THREE.Vector3();
}

const PIECES = 170;
/** One bolt: a jagged way down from the clouds with a few branches, in pieces that face the camera. */
class Bolt {
  readonly group = new THREE.Group();
  private readonly uBright = uniform(0);
  private readonly geo = new THREE.BufferGeometry();
  private readonly halo: THREE.Mesh;
  private seed = -1;

  constructor() {
    const g = this.geo;
    const verts = PIECES * 4;
    for (const [name, n] of [
      ["position", 3],
      ["way", 3],
      ["wide", 1],
      ["side", 1],
    ] as const)
      g.setAttribute(
        name,
        new THREE.BufferAttribute(new Float32Array(verts * n), n),
      );
    const side = g.attributes.side.array as Float32Array;
    const index: number[] = [];
    for (let i = 0; i < PIECES; i++) {
      side.set([-1, 1, -1, 1], i * 4);
      index.push(...[0, 1, 2, 2, 1, 3].map((k) => k + i * 4));
    }
    g.setIndex(index);
    const core = new THREE.Mesh(g, this.look(1, 0.0011, true));
    this.halo = new THREE.Mesh(g, this.look(16, 0.012, false));
    toFx(this.halo);
    for (const m of [core, this.halo]) {
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.group.visible = false;
  }

  /** times: how much wider than the bolt; least: how wide it is at least, as a share of how far off it is. */
  private look(times: number, least: number, core: boolean) {
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: !core,
      depthWrite: core,
      side: THREE.DoubleSide,
      fog: false,
    });
    if (!core) fxMaterial(m, "add");
    const side: Node = attribute("side", "float");
    const wide: Node = attribute("wide", "float");
    const at: Node = modelViewMatrix.mul(vec4(positionLocal, 1)).xyz;
    const way: Node = modelViewMatrix.mul(
      vec4(attribute("way", "vec3"), 0),
    ).xyz;
    const out = normalize(cross(way, at).add(vec3(1e-6, 0, 0)));
    const half = max(wide.mul(times), length(at).mul(least).mul(wide.min(1)));
    m.vertexNode = cameraProjectionMatrix.mul(
      vec4(at.add(out.mul(side).mul(half)), 1),
    );
    const strong: Node = (varying(wide) as Node).min(1).mul(this.uBright);
    if (core) m.colorNode = vec4(vec3(0.85, 0.9, 1).mul(strong.mul(14)), 1);
    else {
      const x = abs(varying(side) as Node).oneMinus();
      m.colorNode = vec4(
        vec3(0.45, 0.55, 1).mul(strong).mul(x.mul(x).mul(0.5)),
        1,
      );
    }
    return m;
  }

  show(
    B: Body,
    s: Strike,
    base: number,
    spin: number,
    mid: THREE.Vector3,
    bright: number,
    under: boolean,
  ) {
    if (this.seed !== s.seed) this.make(s, base);
    const foot = fixedToWorld(
      B,
      [s.d[0] * B.radius, s.d[1] * B.radius, s.d[2] * B.radius],
      spin,
    );
    this.group.position.set(...foot).add(mid);
    this.group.quaternion.copy(quatOf(B, spin));
    this.uBright.value = bright;
    this.halo.visible = under; // (it is laid over the clouds, which hide it from above)
    this.group.visible = true;
  }

  private make(s: Strike, base: number) {
    this.seed = s.seed;
    let n = 0;
    const rnd = () => roll(s.seed, n++, 17)[0];
    const up = new THREE.Vector3(...s.d);
    const e = new THREE.Vector3(0, 1, 0).cross(up).normalize();
    const f = up.clone().cross(e);
    const pos = this.geo.attributes.position.array as Float32Array;
    const way = this.geo.attributes.way.array as Float32Array;
    const wide = this.geo.attributes.wide.array as Float32Array;
    wide.fill(0);
    let piece = 0;
    const path = (a: THREE.Vector3, b: THREE.Vector3, halvings: number) => {
      let pts = [a, b];
      for (let h = 0; h < halvings; h++)
        pts = pts.flatMap((p, i) => {
          if (!i) return [p];
          const q = pts[i - 1];
          const far = q.distanceTo(p) * 0.17;
          const m = q
            .clone()
            .lerp(p, 0.4 + 0.2 * rnd())
            .addScaledVector(e, (rnd() * 2 - 1) * far)
            .addScaledVector(f, (rnd() * 2 - 1) * far);
          return [m, p];
        });
      return pts;
    };
    /** over: pieces in which its width goes from the one to the other. */
    const draw = (
      pts: THREE.Vector3[],
      from: number,
      to: number,
      over: number,
    ) => {
      for (let i = 1; i < pts.length && piece < PIECES; i++, piece++) {
        const w = (k: number) => from + (to - from) * Math.min(1, k / over);
        for (let k = 0; k < 4; k++) {
          const at = k < 2 ? i - 1 : i;
          pts[at].toArray(pos, (piece * 4 + k) * 3);
          // (Along the whole way there, so that one piece runs into the next.)
          pts[Math.min(at + 1, pts.length - 1)]
            .clone()
            .sub(pts[Math.max(at - 1, 0)])
            .toArray(way, (piece * 4 + k) * 3);
          wide[piece * 4 + k] = w(k < 2 ? i - 1 : i);
        }
      }
    };
    const lean = (much: number) => (rnd() * 2 - 1) * much * (base - s.low);
    const top = up
      .clone()
      .multiplyScalar(base + 300)
      .addScaledVector(e, lean(0.3))
      .addScaledVector(f, lean(0.3));
    const main = path(top, up.clone().multiplyScalar(s.low), 6);
    draw(main, 0.05, 1.6, 14); // (out of the cloud)
    for (let b = 0; b < 5; b++) {
      const i = Math.floor((0.1 + 0.6 * rnd()) * main.length);
      const long = (0.15 + 0.3 * rnd()) * (base - s.low);
      const end = main[i]
        .clone()
        .addScaledVector(up, -long)
        .addScaledVector(e, (rnd() * 2 - 1) * long)
        .addScaledVector(f, (rnd() * 2 - 1) * long);
      draw(path(main[i], end, 4), 0.8, 0.15, 16);
    }
    for (const a of ["position", "way", "wide"])
      this.geo.attributes[a].needsUpdate = true;
  }
}
