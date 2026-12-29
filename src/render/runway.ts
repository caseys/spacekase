import * as THREE from "three/webgpu";
import {
  attribute,
  cameraViewMatrix,
  exp,
  float,
  floor,
  fract,
  fwidth,
  instancedDynamicBufferAttribute,
  length,
  mix,
  modelWorldMatrix,
  positionLocal,
  positionView,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  plainOutfit,
  plainStrip,
  paint,
  soil,
  soils2,
  winchTruck,
  type Truck,
} from "./camp";
import {
  APPROACH,
  LANE,
  RUNWAYS,
  SLOPES_DOWN,
  TAXI,
  surfaceUp,
  vergeUp,
  type Runway,
  type RunwayKind,
} from "../terrain/ground";
import type { NearLamp } from "./lampPool";
import {
  Kit,
  LAMP,
  NIGHT,
  TAR,
  ghostMat,
  solid,
  tarBump,
  tarGrain,
  tarmac,
} from "./buildings";
import { closeUp } from "./grain";
import { pavedSlope, pixelSize } from "./groundNoise";
import { glare } from "./padGear";
import { radioShack, type ShackDoor } from "./shack";
import { shackSpot } from "../terrain/shack";

/**
 * A runway: its tarmac, paint and lights. Built round its own middle, lying along x with its road side to +z, on y 0.
 * It is long enough for the planet to curve away under it, so it is bent to a ball of radius R.
 */
const WIDE = LANE.wide;
/** Half its width with the shoulders. */
export const SHOULDER = LANE.tar;
const Y = LANE.thick;
const GAP = 50; // GAP: m between edge lights

/** The numbers at its ends, the way they are read coming in: from −x and from +x, for each quarter turn. */
const NUMBERS = ["36", "18", "27", "09"];
const ENDS = [
  [0, 1],
  [2, 3],
  [1, 0],
  [3, 2],
];
let numbers: THREE.CanvasTexture | null = null;
function numberMap() {
  if (numbers) return numbers;
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  const S = 256;
  c.width = 4 * S;
  c.height = S;
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, S);
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.font = `bold ${S}px Arial, Helvetica, sans-serif`;
  NUMBERS.forEach((t, i) => {
    const m = g.measureText(t);
    const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    g.save();
    g.translate((i + 0.5) * S, S * 0.96);
    g.scale((S * 0.84) / w, (S * 0.92) / h);
    g.fillText(
      t,
      (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
      -m.actualBoundingBoxDescent,
    );
    g.restore();
  });
  numbers = new THREE.CanvasTexture(c);
  numbers.anisotropy = 8;
  return numbers;
}

const made = new Map<RunwayKind, THREE.MeshStandardNodeMaterial>();
/** lane: metres along from the middle, metres across, and which number the nearer end has. */
function surface(kind: RunwayKind) {
  const had = made.get(kind);
  const { half: HALF, aim } = RUNWAYS[kind];
  if (had) return had;
  const m = new THREE.MeshStandardNodeMaterial();
  const lane = attribute("lane", "vec3") as any;
  const a = lane.x;
  const z = lane.y;
  const p = positionLocal.xz as any;
  const px = pixelSize().toVar();
  const noise = (x: any, y: any, o: number, fw: any) =>
    pavedSlope(vec3(x, y, o), fw);
  made.set(kind, m);
  // e: in from the nearer threshold (below 0: short of it). u: right of the middle, as a pilot coming in there sees it.
  const e = float(HALF).sub(a.abs()) as any;
  const u = z.mul(a.sign().negate());
  const w = z.abs();
  const se = (fwidth(a) as any).max(0.02);
  const su = (fwidth(z) as any).max(0.02);
  /** How much of a pixel s wide is within h of the middle of a stripe, d away from it. */
  const band = (d: any, h: number, s: any) =>
    float(h)
      .sub(d.abs())
      .div(s)
      .add(0.5)
      .clamp(0, 1)
      .mul(
        float(2 * h)
          .div(s)
          .min(1),
      ) as any;
  const box = (e0: number, e1: number, u0: number, u1: number) =>
    band(e.sub((e0 + e1) / 2), (e1 - e0) / 2, se).mul(
      band(w.sub((u0 + u1) / 2), (u1 - u0) / 2, su),
    );
  const near = smoothstep(160, 30, positionView.z.negate()) as any;
  const wide = noise(p.x.mul(0.02), p.y.mul(0.07), 2, px.mul(0.07)).x;
  const mid = noise(p.x.mul(0.5), p.y.mul(0.5), 5, px.mul(0.5)).x;
  // Stones close by, which also tilt to catch a low sun; one coarser grain further off.
  const grain = tarGrain(
    () => {
      const fine = noise(p.x.mul(6), p.y.mul(6), 9, px.mul(6));
      return vec4(fine.x, 0, closeUp() ? fine.yz.mul(6 * 0.012) : vec2(0));
    },
    () => noise(p.x.mul(1.6), p.y.mul(1.6), 17, px.mul(1.6)).x,
  );
  const fine = grain.x;
  // Tar laid in long lanes, a shade apart; paler shoulders; rubber where wheels come down.
  const strip = fract(floor(z.div(5.625)).mul(0.37)) as any;
  const seam = band(
    fract(z.div(5.625).add(0.5)).sub(0.5).mul(5.625),
    0.05,
    su,
  ).mul(near);
  let c = mix(
    vec3(0.05, 0.052, 0.056),
    vec3(0.085, 0.086, 0.088),
    wide.mul(0.5).add(mid.mul(0.2)).add(strip.mul(0.3)).add(0.35).clamp(0, 1),
  ) as any;
  c = c.mul(fine.mul(0.35).add(1)).mul(seam.mul(-0.4).add(1));
  const side = step(WIDE, w) as any;
  c = mix(
    c,
    vec3(0.2, 0.19, 0.17).mul(mid.mul(0.12).add(fine.mul(0.2)).add(1)),
    side,
  );
  const rubber = exp(
    e
      .sub(aim - 5)
      .div(aim / 2)
      .pow(2)
      .negate(),
  )
    .mul(exp(w.sub(3.6).div(3.2).pow(2).negate()))
    .mul(noise(z.mul(2.2), a.mul(0.012), 13, su.mul(2.2)).x.mul(0.6).add(0.75))
    .clamp(0, 0.8) as any;
  // White paint.
  const on = step(0, e) as any;
  let paint = band(w.sub(WIDE - 1.1), 0.45, su).mul(on); // the edges
  paint = paint.max(
    band(z, 0.45, su)
      .mul(step(78, e))
      .mul(band(fract(e.sub(78).div(50)).sub(0.3).mul(50), 15, se)),
  ); // the middle, broken
  paint = paint.max(
    band(e.sub(21), 15, se)
      .mul(band(fract(w.sub(2).div(3.1)).sub(0.29).mul(3.1), 0.9, su))
      .mul(step(1.9, w))
      .mul(step(w, 20.3)),
  ); // the threshold's keys
  paint = paint.max(box(aim - 25, aim + 25, 6, 13)); // where to aim
  for (const [at, n] of [
    [150, 3],
    [450, 2],
    [600, 1],
  ].filter(([at]) => at < HALF - 100)) {
    for (let i = 0; i < n; i++)
      paint = paint.max(box(at, at + 22, 6 + i * 3, 7.8 + i * 3)); // and to touch down
  }
  const q = vec2(u.div(13).add(0.5), e.sub(46).div(15)) as any;
  const inside = step(0, q.x)
    .mul(step(q.x, 1))
    .mul(step(0, q.y))
    .mul(step(q.y, 1)) as any;
  paint = paint.max(
    (
      texture(
        numberMap(),
        vec2(q.x.clamp(0.002, 0.998).add(lane.z.add(0.5).floor()).div(4), q.y),
      ) as any
    ).r.mul(inside),
  );
  c = mix(
    c,
    vec3(0.62, 0.61, 0.57),
    paint.mul(
      smoothstep(-0.9, -0.35, mid.add(fine.mul(0.5)).add(wide.mul(0.3))),
    ),
  );
  c = c.mul(rubber.mul(-0.75).add(1));
  // Yellow chevrons on what isn't to be landed on.
  const chev = band(
    fract(e.negate().add(w).div(9)).sub(0.5).mul(9),
    0.5,
    su.add(se),
  )
    .mul(step(e, -0.6))
    .mul(step(w, WIDE));
  c = mix(c, vec3(0.6, 0.4, 0.04), chev);
  m.colorNode = c;
  m.roughnessNode = (float(0.94) as any)
    .sub(rubber.mul(0.2))
    .sub(paint.mul(0.15));
  m.metalnessNode = float(0);
  m.normalNode = tarBump(grain);
  // The edge lights' pools.
  const d = length(
    vec2(fract(a.div(GAP).add(0.5)).sub(0.5).mul(GAP), w.sub(WIDE + 1.5)),
  ) as any;
  m.emissiveNode = c
    .mul(uniform(LAMP))
    .mul(float(1.1).div(d.div(5).pow(2).add(1).pow(1.5)))
    .mul(NIGHT);
  return m;
}

/** How far a ball of radius R falls away x, z m from its top. */
export const sag = (x: number, z: number, R: number) => {
  const d = x * x + z * z;
  return d / (R + Math.sqrt(R * R - d));
};
/** Lower every point by as much as that. */
export function bend(g: THREE.BufferGeometry, R: number) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++)
    p.setY(i, p.getY(i) - sag(p.getX(i), p.getZ(i), R));
  return g;
}
/** The tarmac, sloping down at its ends, with sides down into the ground. */
function tarmacOf(r: Runway, turn: number): THREE.BufferGeometry {
  const [a1] = r.tar;
  const a0 = -a1;
  const pos: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  const across = [-SHOULDER, -SHOULDER, -WIDE, 0, WIDE, SHOULDER, SHOULDER];
  const W = across.length;
  const n = Math.max(2, 2 * Math.round((a1 - a0) / 32));
  const flat1 = a1 - SLOPES_DOWN;
  const along = [
    ...Array.from({ length: n + 1 }, (_, i) => a0 + ((a1 - a0) * i) / n),
    -flat1,
    flat1,
  ].sort((a, b) => a - b);
  const last = along.length;
  for (let i = -1; i <= last; i++) {
    const a = along[Math.max(0, Math.min(last - 1, i))];
    const end = i < 0 || i === last;
    const top = surfaceUp(r, a);
    across.forEach((z, k) => {
      pos.push(a, end || !k || k === W - 1 ? top - 0.8 : top, z);
      lane.push(a, z, ENDS[turn][a < 0 ? 0 : 1]);
    });
    if (i >= 0) {
      for (let k = 0; k < W - 1; k++) {
        const q = i * W + k;
        idx.push(q, q + 1, q + W, q + 1, q + W + 1, q + W);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("lane", new THREE.Float32BufferAttribute(lane, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

export interface Light {
  at: THREE.Vector3;
  color: THREE.Color;
  /** Which way it shines (absent: all round). */
  aim?: THREE.Vector3;
  /** m across, seen from close by. */
  size: number;
  /** It flashes: 0..1 how far into each turn of the quick flashers, 2..3 of the slow ones. */
  flash?: number;
  /** White from higher than this above it, red from lower, degrees (a glide path light). It is lit by day too. */
  slope?: number;
}
const WARM = new THREE.Color(0xffe9c8);
const WHITE = new THREE.Color(0xf4f6ff);
const AMBER = new THREE.Color(0xffa51e);
const GREEN = new THREE.Color(0x35ff7a);
const RED = new THREE.Color(0xff2a18);
const BLUE = new THREE.Color(0x2f62ff);
/** The glide path lights' settings from the runway outwards, degrees: two red and two white is the 3° path. */
const SLOPES = [3.5, 3.17, 2.83, 2.5];
const ORANGE = 0xe8641c;
const PALE = 0xe9e9e4;
const DARK = 0x24282c;
const YELLOW = 0xe0b021;

// ---- Signs ---------------------------------------------------------------------------------------------------
/** What the signs say, in the order they are on the sheet: what is left of the runway, the taxiway, its name for each quarter turn. */
const SIGNS = [
  "1500",
  "1000",
  "800",
  "500",
  "400",
  "A",
  "",
  "",
  "36-18",
  "09-27",
  "18-36",
  "27-09",
];
const ROWS = SIGNS.length / 4;
const TAXIWAY = 5;
const NAMES = 8;
let signMat: THREE.MeshStandardNodeMaterial | null = null;
function signs() {
  if (signMat) return signMat;
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  const W = 256;
  const H = 128;
  c.width = 4 * W;
  c.height = ROWS * H;
  SIGNS.forEach((t, i) => {
    const x = (i % 4) * W;
    const y = Math.floor(i / 4) * H;
    const [back, ink] =
      i < TAXIWAY
        ? ["#0b0c0e", "#f4f4f0"]
        : i === TAXIWAY
          ? ["#0b0c0e", "#f2c21a"]
          : ["#b3140f", "#f7f7f4"];
    g.fillStyle = back;
    g.fillRect(x, y, W, H);
    g.strokeStyle = ink;
    g.lineWidth = 5;
    g.strokeRect(x + 7, y + 7, W - 14, H - 14);
    g.fillStyle = ink;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `bold ${i < NAMES ? 92 : 78}px Arial, Helvetica, sans-serif`;
    g.fillText(t, x + W / 2, y + H / 2 + 6, W - 30);
  });
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  signMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.6 });
  const ink = texture(map) as any;
  signMat.colorNode = ink.rgb;
  signMat.emissiveNode = ink.rgb.mul(NIGHT).mul(0.9); // lit from inside
  return signMat;
}

// ---- What stands round it ----------------------------------------------------------------------------------------
/** A building beside it: where along it, and on which side (1: the road's). */
export interface Berth {
  x: number;
  side: number;
}
export interface Outfit {
  fittings: THREE.BufferGeometry;
  /** The taxiways to what stands beside it. */ taxis: THREE.BufferGeometry | null;
  signs: THREE.BufferGeometry;
  /** They are painted by hand. */ painted?: true;
  lights: Light[];
  /** The radio shack's door, apart as it swings: at, its hinge, already lowered with the ground's curve. */
  door: ShackDoor;
}
/**
 * The radio shack, by the end of the runway where planes start, on the side away from the road. A plane starts 60 m in
 * from the south end of a runway lying north–south, and from the end its own quarter turn puts it at in the others.
 */
export function shackAt(
  k: Kit,
  lights: Light[],
  kind: RunwayKind,
  turn: number,
  ground: (x: number, z: number) => number,
): ShackDoor {
  const { x, z } = shackSpot(kind, turn);
  return radioShack(k, lights, x, z, ground);
}
/** Lights, signs, windsocks, masts. ground: how high the ground is over the runway's at x, z, m (its own plot is level; past that it need not be). */
export function runwayOutfit(
  kind: RunwayKind,
  R: number,
  turn: number,
  ground: (x: number, z: number) => number,
  berths: Berth[] = [],
  green = true,
  winch?: Truck,
): Outfit {
  if (RUNWAYS[kind].plain) {
    const o = plainOutfit(kind, green, ground, winch, turn);
    for (const l of o.lights) l.at.y -= sag(l.at.x, l.at.z, R);
    o.door.at[1] -= sag(o.door.at[0], o.door.at[2], R);
    bend(o.fittings, R);
    bend(o.signs, R);
    return o;
  }
  const {
    half: HALF,
    tar: [END],
    aim: AIM,
    signs: left,
  } = RUNWAYS[kind];
  const k = new Kit();
  const lights: Light[] = [];
  const boards: THREE.BufferGeometry[] = [];
  const put = (
    x: number,
    y: number,
    z: number,
    color: THREE.Color,
    size = 1.5,
    more: { way?: number; flash?: number; slope?: number } = {},
  ) => {
    const { way, ...rest } = more;
    lights.push({
      at: new THREE.Vector3(x, y, z),
      color,
      size,
      ...rest,
      ...(way
        ? { aim: new THREE.Vector3(way, (-x * way) / R, 0).normalize() }
        : {}),
    }); // (level where it stands)
  };
  const lamp = (x: number, z: number, color = YELLOW) =>
    k.tube(
      0.16,
      0.12,
      0.38,
      x,
      Math.abs(z) < SHOULDER ? surfaceUp(RUNWAYS[kind], x) : 0,
      z,
      color,
      { rough: 0.6 },
      6,
    );
  /** A board w wide facing turn `ry`, on two feet. */
  const board = (
    x: number,
    z: number,
    w: number,
    h: number,
    ry: number,
    cell: number,
    back: number | null = null,
  ) => {
    const face = (r: number, c: number) => {
      const q = new THREE.PlaneGeometry(w, h);
      const uv = q.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(
          i,
          ((c % 4) + uv.getX(i)) / 4,
          (ROWS - 1 - Math.floor(c / 4) + uv.getY(i)) / ROWS,
        );
      }
      boards.push(
        q
          .translate(0, 0.45 + h / 2, 0.16)
          .rotateY(r)
          .translate(x, 0, z),
      );
    };
    face(ry, cell);
    if (back !== null) face(ry + Math.PI, back);
    k.add(
      new THREE.BoxGeometry(w + 0.1, h + 0.1, 0.28)
        .translate(0, 0.45 + h / 2, 0)
        .rotateY(ry)
        .translate(x, 0, z),
      DARK,
    );
    for (const s of [-1, 1]) {
      k.add(
        new THREE.BoxGeometry(0.12, 0.5, 0.12)
          .translate(s * w * 0.35, 0.22, 0)
          .rotateY(ry)
          .translate(x, 0, z),
        YELLOW,
      );
    }
  };
  /** Where a light off the plot hangs: level with the runway, on a mast down to the ground, unless the ground is above it or a long way down. */
  const perch = (x: number, z: number, up: number) => {
    const g = ground(x, z);
    const y = g > 0 ? g : Math.min(0, g + 12);
    return { g, y: y + up };
  };
  const mast = (x: number, z: number, y: number, g: number) =>
    k.tube(
      y - g > 4 ? 0.14 : 0.07,
      0.05,
      y - g,
      x,
      g,
      z,
      ORANGE,
      { rough: 0.6 },
      6,
    );

  // Along the edges: white, then amber for who has only 600 m left (or half of it).
  for (let a = -HALF + GAP; a < HALF; a += GAP) {
    for (const s of [-1, 1]) {
      const z = s * (WIDE + 1.5);
      const flush = berths.some(
        (b) => b.side === s && Math.abs(b.x - a) < TAXI.half + 9,
      ); // set into the tarmac where planes come on
      if (!flush) lamp(a, z);
      for (const way of [-1, 1]) {
        put(
          a,
          flush ? Y + 0.06 : 0.55,
          z,
          -way * a > HALF - Math.min(600, HALF) ? AMBER : WARM,
          1.5,
          { way },
        );
      }
    }
  }
  // Down the middle, set into the tarmac: white, then red and white by turns, then red.
  for (let a = -HALF + 25; a < HALF; a += 25) {
    for (const way of [-1, 1]) {
      const left = HALF + way * a;
      const i = Math.round((a + HALF) / 25);
      put(
        a,
        Y + 0.06,
        0,
        left < 300 || (left < 900 && i % 2) ? RED : WHITE,
        0.8,
        { way },
      );
    }
  }
  for (const s of [-1, 1]) {
    // The threshold: green to who comes in, red to who runs out of runway; and the end of the tarmac.
    for (let z = -WIDE; z <= WIDE; z += 2.5) {
      const x = s * (HALF + 1);
      put(x, Y + 0.15, z, GREEN, 1.4, { way: s });
      put(x, Y + 0.15, z, RED, 1.4, { way: -s });
    }
    for (let z = -WIDE; z <= WIDE; z += 7.5) {
      lamp(s * (END - 1), z);
      put(s * (END - 1), 0.5, z, RED, 1.4, { way: -s });
    }
    // Where wheels come down: rows of three, either side of the middle.
    for (let e = 60; e <= Math.min(900, HALF - 60); e += 60) {
      for (const o of [-1, 1]) {
        for (let i = 0; i < 3; i++)
          put(s * (HALF - e), Y + 0.06, o * (9 + i * 1.5), WHITE, 0.8, {
            way: s,
          });
      }
    }
    // A quick pair of flashes marks the corners of the threshold.
    for (const o of [-1, 1]) {
      const z = o * (SHOULDER + 3);
      k.box(0.5, 0.7, 0.5, s * HALF, 0, z, ORANGE);
      put(s * HALF + s * 0.4, 0.6, z, WHITE, 4, { way: s, flash: 0.7 });
    }
    // The way in: bars of lights on masts, two of them wide, and flashes that run along them to the runway.
    for (let d = 30; d <= APPROACH; d += 30) {
      const x = s * (HALF + d);
      const { g, y } = perch(x, 0, 0.9);
      const wide = d === 150 || d === 300;
      const half = wide ? 15 : 2;
      const by = wide ? 2.5 : 1;
      k.box(0.12, 0.12, 2 * half + 0.4, x, y - 0.2, 0, ORANGE);
      for (const z of wide ? [-12, -4, 4, 12] : [0])
        mast(x, z, y - 0.1, Math.min(y - 0.4, ground(x, z)));
      for (let z = -half; z <= half + 0.01; z += by) {
        k.box(0.22, 0.22, 0.22, x, y - 0.08, z, DARK);
        put(x + s * 0.15, y + 0.05, z, WARM, 1.6, { way: s });
      }
      if (d > 30) {
        k.box(0.4, 0.4, 0.4, x, y + 0.1, 0, PALE);
        put(x + s * 0.3, y + 0.35, 0, WHITE, 5, {
          way: s,
          flash: 0.6 * (1 - d / APPROACH),
        });
      }
      if (g < y - 8) k.box(0.9, 0.3, 0.9, x, g, 0, 0xa5a29a);
    }
    // The glide path lights, on the left as a pilot comes in.
    SLOPES.forEach((slope, i) => {
      const x = s * (HALF - AIM);
      const z = s * (38 + i * 9);
      const g = ground(x, z);
      k.box(1.1, 0.5, 1.7, x, g + 0.45, z, ORANGE, { rough: 0.5 }).box(
        0.06,
        0.3,
        1.4,
        x + s * 0.57,
        g + 0.55,
        z,
        0x10151a,
        { rough: 0.1 },
      );
      for (const o of [-0.55, 0.55]) k.box(0.14, 0.5, 0.14, x, g, z + o, DARK);
      k.box(2, 0.12, 2.6, x, g, z, 0xa5a29a);
      put(x + s * 0.8, g + 0.75, z, WHITE, 3, { way: s, slope });
    });
    // Across from them, the radio beam that says the same: a mast with three aerials, and its hut.
    {
      const x = s * (HALF - AIM + 35);
      const z = -s * 62;
      const g = ground(x, z);
      const f = { rough: 0.5, metal: 0.4 };
      for (let i = 0; i < 6; i++) {
        for (const [p, q] of [
          [-0.35, -0.35],
          [0.35, -0.35],
          [0, 0.4],
        ]) {
          k.bar(
            [x + p, g + i * 2, z + q],
            [x + p, g + i * 2 + 2, z + q],
            0.09,
            i % 2 ? PALE : RED.getHex(),
            f,
          ).bar(
            [x + p, g + i * 2, z + q],
            [x - p, g + i * 2 + 2, z + q],
            0.05,
            i % 2 ? PALE : RED.getHex(),
            f,
          );
        }
      }
      for (const y of [4, 7.5, 11])
        k.box(0.35, 0.5, 2.4, x + s * 0.6, g + y, z, PALE);
      k.box(3, 2.5, 2.4, x - s * 4, g, z - s * 2, PALE)
        .box(3.3, 0.2, 2.7, x - s * 4, g + 2.5, z - s * 2, 0x8d8f8c)
        .box(0.9, 1.9, 0.06, x - s * 4, g + 0.1, z - s * 2 + 1.22, DARK);
      put(x, g + 12.4, z, RED, 2.4, { flash: 2 });
    }
    // Past the approach lights, the beam that keeps them on the middle: a fence of aerials.
    {
      const x = s * (HALF + APPROACH + 14);
      for (let i = -5; i <= 5; i++) {
        const z = i * 1.9;
        const g = ground(x, z);
        k.tube(0.06, 0.06, 2.2, x, g, z, ORANGE, {}, 6)
          .box(1.9, 0.09, 0.09, x, g + 2.1, z, ORANGE)
          .box(0.07, 0.5, 0.07, x + 0.6, g + 1.9, z, PALE)
          .box(0.07, 0.6, 0.07, x - 0.6, g + 1.85, z, PALE);
      }
      for (const z of [-11, 11]) put(x, ground(x, z) + 2.5, z, RED, 1.2);
    }
    // A windsock, lit from below.
    {
      const x = s * (HALF - 260);
      const z = -s * 35;
      const way = new THREE.Matrix4()
        .makeRotationZ(-Math.PI / 2 - 0.18)
        .setPosition(x, 5.9, z);
      k.tube(0.09, 0.06, 6, x, 0, z, PALE, { rough: 0.5, metal: 0.4 }, 8).box(
        1.6,
        0.25,
        1.6,
        x,
        0,
        z,
        0xa5a29a,
      );
      for (let i = 0; i < 5; i++) {
        const r = (j: number) => 0.46 - j * 0.052;
        k.add(
          new THREE.CylinderGeometry(r(i + 1), r(i), 0.68, 12, 1, true)
            .translate(0, 0.45 + i * 0.68, 0)
            .applyMatrix4(way),
          i % 2 ? 0xf1f1ee : 0xf0641e,
          { rough: 0.9, lit: 0.35 },
        );
      }
      put(x, 6.3, z, RED, 1);
    }
  }
  // How much is left, for either way.
  for (const a of left) {
    board(
      a,
      -SHOULDER - 3.5,
      2.6,
      1.3,
      -Math.PI / 2,
      SIGNS.indexOf(`${HALF - a}`),
      SIGNS.indexOf(`${HALF + a}`),
    );
  }
  // Where the road comes on: blue lights, the line to wait behind, and the signs beside it.
  for (const o of [-1, 1]) {
    for (const z of [31.5, 34, 36.5, 39]) {
      const x =
        o * (4.2 + 9 * (1 - Math.sqrt(Math.max(0, 1 - ((39 - z) / 9) ** 2))));
      lamp(x, z, 0x2a4fa8);
      put(x, 0.5, z, BLUE, 1.3);
    }
  }
  for (const [z, dash] of [
    [36.4, 1],
    [36.9, 1],
    [37.4, 0],
    [37.9, 0],
  ]) {
    for (let x = -3; x <= 3; x += 1)
      k.box(dash ? 0.55 : 1, 0.02, 0.2, x, 0.14, z, YELLOW, {
        rough: 0.9,
        lit: 0.05,
      });
  }
  board(6.9, 38, 3, 1.2, 0, NAMES + [0, 3, 2, 1][turn]);
  board(-6.4, 38, 1.8, 1.2, 0, TAXIWAY);
  // To what stands beside it: a wide taxiway, a line to follow from the doors, and blue lights.
  const taxi = new Kit("lane");
  for (const { x, side } of berths) {
    const z0 = SHOULDER;
    const z1 = LANE.plot + TAXI.gap;
    const w = TAXI.half;
    const r = 8;
    const pos: number[] = [];
    const lane: number[] = [];
    const at = (u: number, z: number) => {
      pos.push(x + u, Y, side * z);
      lane.push(u, z, 0);
    };
    const tri = (...p: [number, number][]) => {
      for (const [u, z] of side > 0 ? p : [p[0], p[2], p[1]]) at(u, z);
    };
    for (let z = z0; z < z1; z += 3) {
      const n = Math.min(z1, z + 3);
      tri([-w, z], [-w, n], [w, z]);
      tri([w, z], [-w, n], [w, n]);
    }
    // Rounded out where it meets the runway.
    const bow = (t: number): [number, number] => [
      w + r * (1 - Math.sin(t)),
      z0 + r * (1 - Math.cos(t)),
    ];
    for (let i = 0; i < 8; i++) {
      const [a, b] = [
        bow((i / 8) * (Math.PI / 2)),
        bow(((i + 1) / 8) * (Math.PI / 2)),
      ];
      tri([w, z0], b, a);
      tri([-w, z0], [-a[0], a[1]], [-b[0], b[1]]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("lane", new THREE.Float32BufferAttribute(lane, 3));
    g.computeVertexNormals();
    taxi.add(g, TAR);
    k.box(
      2 * w + 1,
      0.5,
      z1 - z0,
      x,
      Y - 0.54,
      (side * (z0 + z1)) / 2,
      0x9b988f,
      { rough: 0.95 },
    );
    k.box(0.3, 0.02, z1 - WIDE, x, Y + 0.01, (side * (WIDE + z1)) / 2, YELLOW, {
      rough: 0.9,
      lit: 0.05,
    });
    for (const o of [-1, 1]) {
      for (const z of [z0 + 4, z0 + 10, z0 + 16]) {
        const u =
          w +
          1 +
          (z < z0 + r ? r * (1 - Math.sqrt(1 - (1 - (z - z0) / r) ** 2)) : 0);
        lamp(x + o * u, side * z, 0x2a4fa8);
        put(x + o * u, 0.5, side * z, BLUE, 1.3);
      }
    }
  }
  // The field's own beacon, white and green by turns.
  {
    const x = 70;
    const z = -36;
    const f = { rough: 0.5, metal: 0.4 };
    for (let i = 0; i < 5; i++) {
      const w = (j: number) => 1 - j * 0.14;
      const c = i % 2 ? PALE : RED.getHex();
      for (const [p, q] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        k.bar(
          [x + p * w(i), i * 2.4, z + q * w(i)],
          [x + p * w(i + 1), i * 2.4 + 2.4, z + q * w(i + 1)],
          0.12,
          c,
          f,
        ).bar(
          [x + p * w(i), i * 2.4, z + q * w(i)],
          [x - q * w(i + 1), i * 2.4 + 2.4, z + p * w(i + 1)],
          0.06,
          c,
          f,
        );
      }
    }
    k.box(1.2, 0.15, 1.2, x, 12, z, DARK).tube(
      0.35,
      0.35,
      0.8,
      x,
      12.15,
      z,
      0xd8f0e6,
      { rough: 0.2, lit: 0.4 },
      12,
    );
    put(x, 12.7, z, WHITE, 5, { flash: 2 });
    put(x, 12.7, z, GREEN, 5, { flash: 2.5 });
  }
  const door = shackAt(k, lights, kind, turn, ground);
  door.at[1] -= sag(door.at[0], door.at[2], R);
  for (const l of lights) l.at.y -= sag(l.at.x, l.at.z, R);
  if (winch)
    winchTruck(k, winch.x, ground(winch.x, winch.z), winch.z, winch.way);
  return {
    fittings: bend(k.done([]), R),
    signs: bend(mergeGeometries(boards), R),
    taxis: taxi.empty ? null : bend(taxi.done([]), R),
    lights,
    door,
  };
}
export const taxiways = (o: Outfit) => {
  const m = o.taxis && new THREE.Mesh(o.taxis, tarmac);
  if (m) m.receiveShadow = true;
  return m;
};
export const signBoards = (o: Outfit) =>
  new THREE.Mesh(o.signs, o.painted ? paint() : signs());

/** The tarmac for who is far off: flat strips, as long as they can be without the ground coming through where it curves. */
function plainTarmac(
  { tar: [L] }: Runway,
  R: number,
  turn: number,
): THREE.BufferGeometry {
  const n = 2 * Math.ceil(L / Math.sqrt(8 * R * 0.03));
  const pos: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    for (const z of [-SHOULDER, SHOULDER]) {
      const a = -L + (2 * L * i) / n;
      pos.push(a, Y, z);
      lane.push(a, z, ENDS[turn][a < 0 ? 0 : 1]);
    }
  }
  for (let q = 0; q < 2 * n; q += 2)
    idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("lane", new THREE.Float32BufferAttribute(lane, 3));
  g.setIndex(idx);
  bend(g, R).computeVertexNormals();
  return g;
}

// ---- Its edge ------------------------------------------------------------------------------------------------
/**
 * How far the verge of each reaches out from its surface, m, and how much that wanders; over how far it frays away; how
 * far it comes in over the surface (strips of grass and gravel only, ragged there too). In the order of lane's z in soil.
 */
const VERGE: Record<
  RunwayKind,
  [of: number, reach: number, wander: number, fray: number, over: number]
> = {
  grass: [0, 4.2, 0.6, 2.6, 1.5],
  gravel: [1, 4.8, 1, 3.2, 1.6],
  airstrip: [2, 8.4, 1.4, 2.6, 0],
  runway: [3, 9.2, 0.6, 1.5, 0],
};
const verges = new Map<string, THREE.BufferGeometry>();
/**
 * The ground round a runway's surface, settling it into the land: one ring, all but flat on the level plot, with
 * rounded corners. It never leaves the plot, so past a tarmac's ends, where that stops short, it is narrow.
 */
function vergeOf(kind: RunwayKind, R: number) {
  const key = `${kind} ${R}`;
  const had = verges.get(key);
  if (had) return had;
  const {
    plot: [PX, PZ],
    tar: [L, W],
    plain,
  }: Runway = RUNWAYS[kind];
  const [of, reach, wander, fray, over] = VERGE[kind];
  // Where its edge is and which way out that faces, all the way round.
  const round: [x: number, z: number, nx: number, nz: number][] = [];
  const corners = [
    [L, W],
    [-L, W],
    [-L, -W],
    [L, -W],
  ];
  corners.forEach(([x, z], q) => {
    const [bx, bz] = corners[(q + 3) % 4];
    const a = (q * Math.PI) / 2;
    const n = Math.ceil(Math.hypot(x - bx, z - bz) / 5);
    for (let i = 0; i < n; i++)
      round.push([
        bx + ((x - bx) * i) / n,
        bz + ((z - bz) * i) / n,
        Math.round(Math.cos(a)),
        Math.round(Math.sin(a)),
      ]);
    for (let i = 0; i <= 8; i++) {
      const t = a + (i / 8) * (Math.PI / 2);
      round.push([x, z, Math.cos(t), Math.sin(t)]);
    }
  });
  round.push(round[0]);
  // m out from the edge, and how high (null: the outer edge). Against tarmac it banks up to just under the roads that
  // come on (and so the taxiways go over it), as wheels have it (terrain/ground.ts, vergeUp), and never quite down to the grass.
  const top = plain ? plain.thick + 0.012 : 0;
  const paved = (out: number, x: number) =>
    Math.max(
      0.03,
      vergeUp(RUNWAYS[kind], Math.max(0.3, out), surfaceUp(RUNWAYS[kind], x)),
    );
  const rows: [number | null, number][] = plain
    ? [
        [-over, top],
        [0, top],
        [1.6, 0.028],
        [null, 0.028],
      ]
    : [
        [-0.1, 0],
        [0.7, 0],
        [1.3, 0],
        [null, 0],
      ];
  const pos: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  let s = 0;
  round.forEach(([x, z, nx, nz], i) => {
    if (i) s += Math.hypot(x - round[i - 1][0], z - round[i - 1][1]) || 1;
    // (Two waves along it, so its outer edge is nowhere a ruled line.)
    const wave = 0.65 * Math.sin(s / 9.3) + 0.35 * Math.sin(s / 3.7 + 1.3);
    const wide = Math.min(reach + wander * wave, PZ - W - 0.2);
    const far = wide * nz * nz + Math.min(wide, PX - L - 0.05) * nx * nx;
    for (const [d, h] of rows) {
      const out = d ?? far;
      const y = plain ? h : paved(out, x);
      if (out < 0) {
        // In over the surface, in square corners, and further at the ends, where a strip frays further in.
        const ex = L + 3 * out;
        const ez = W + out;
        pos.push(
          Math.max(-ex, Math.min(ex, x)),
          y,
          Math.max(-ez, Math.min(ez, z)),
        );
      } else pos.push(x + nx * out, y, z + nz * out);
      lane.push(
        // (In over the surface it breaks up faster, so no ground shows between the two.)
        Math.min(
          (far - out) / fray,
          over ? (2 * (out + over)) / over : Infinity,
        ),
        out,
        of,
      );
    }
    if (!i) return;
    const n = rows.length;
    for (let r = 0; r < n - 1; r++) {
      const a = (i - 1) * n + r;
      const b = i * n + r;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("lane", new THREE.Float32BufferAttribute(lane, 3));
  const count = pos.length / 3;
  g.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(
      Array.from({ length: count * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  g.setAttribute("glow", new THREE.BufferAttribute(new Float32Array(count), 1));
  g.setIndex(idx);
  verges.set(key, bend(g, R));
  return g;
}

const decks = new Map<string, THREE.BufferGeometry>();
function deckOf(kind: RunwayKind, R: number, turn: number, plain: boolean) {
  const key = `${kind} ${R} ${turn} ${plain}`;
  const r = RUNWAYS[kind];
  let g = decks.get(key);
  if (!g) {
    decks.set(
      key,
      (g = r.plain
        ? bend(plainStrip(kind, plain), R)
        : plain
          ? plainTarmac(r, R, turn)
          : bend(tarmacOf(r, turn), R)),
    );
  }
  return g;
}
/** Where a runway at n, e goes on a ball of radius R: level with the ground at its middle. */
export function runwayPlace(
  n: number,
  e: number,
  turn: number,
  R: number,
): THREE.Matrix4 {
  const up = new THREE.Vector3(
    n / R,
    Math.sqrt(1 - (n * n + e * e) / (R * R)),
    e / R,
  );
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    up,
  );
  q.multiply(
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      (turn * Math.PI) / 2,
    ),
  );
  return new THREE.Matrix4().compose(
    new THREE.Vector3(n, R * (up.y - 1), e),
    q,
    new THREE.Vector3(1, 1, 1),
  );
}
/** The tarmac, with its verge unless it is a ghost. plain: to be seen from far off. */
export function runwayDeck(
  kind: RunwayKind,
  R: number,
  turn: number,
  ghost = false,
  plain = false,
  green = true,
): THREE.Mesh {
  const m = new THREE.Mesh(
    deckOf(kind, R, turn, plain),
    ghost
      ? ghostMat
      : RUNWAYS[kind].plain
        ? soils2(green, kind)
        : surface(kind),
  );
  m.receiveShadow = !ghost;
  if (!ghost) {
    const verge = new THREE.Mesh(vergeOf(kind, R), soil(green, true, kind));
    verge.receiveShadow = true;
    m.add(verge);
  }
  return m;
}
/** All of it, drawn together and wider than it is, for its picture: the short one is as much shorter there as it is. */
export function runwaySample(kind: RunwayKind): THREE.Group {
  const g = new THREE.Group();
  const { half, plain } = RUNWAYS[kind];
  const k = new Kit();
  const L = half * 0.09;
  const white = 0xe9e9e4;
  const f = { lit: 0.1 };
  k.box(2 * L + 8, 1, 46, 0, -0.5, 0, 0x9b988f).box(
    2 * L + 4,
    0.6,
    34,
    0,
    0.2,
    0,
    0x3b3d41,
  );
  for (const s of [-1, 1]) {
    k.box(2 * L, 0.2, 1, 0, 0.75, s * 15, white, f);
    for (let i = 0; i < 6; i++)
      k.box(13, 0.2, 2, s * (L - 9), 0.75, i * 4.8 - 12, white, f);
  }
  if (plain) {
    k.box(
      2 * L + 4,
      0.1,
      34,
      0,
      0.8,
      0,
      plain.of === "grass" ? 0x6f8f45 : 0xa39c8c,
    );
    for (const s of [-1, 1]) {
      for (let x = -L; x <= L; x += L / 2)
        k.box(
          2.4,
          2,
          2.4,
          x,
          0.8,
          s * 18,
          plain.of === "grass" ? white : 0xd9702a,
        );
    }
  } else
    for (let x = -L + 26; x < L - 22; x += 14)
      k.box(8, 0.2, 1.4, x + 2, 0.75, 0, white, f);
  g.add(new THREE.Mesh(k.done([]), solid));
  if (plain) return g;
  // (Both are framed as wide as the long one.)
  const W = RUNWAYS.runway.half * 0.09;
  const hold = new THREE.Mesh(
    new THREE.BoxGeometry(2 * W + 8, 1, 46),
    ghostMat,
  );
  hold.visible = false;
  g.add(hold);
  return g;
}

const MOST = 3000;
const REACH = 60; // m: a craft further from a lamp than this gets none of its light
const SHINE = 5000; // candela, as claimSpot has it
const SEEN = 60_000; // m: from here on its lights can't be made out
const DUSK = uniform(0);
const CLOCK = uniform(0);
/** night: 0 day .. 1 dark; t: s. */
export const lightRunways = (night: number, t: number) => {
  DUSK.value = 2.4 * night;
  CLOCK.value = t % 600;
};
/** The lights of every runway at one site in one draw. From far off each stays about as big on the screen, and fades. */
export class RunwayLights {
  // Where, and how it flashes (-1: it doesn't); its colour, and its glide slope (0: none); which way it shines (0, 0, 0: all round), and its size.
  private readonly at = new THREE.InstancedBufferAttribute(
    new Float32Array(MOST * 4),
    4,
  );
  private readonly color = new THREE.InstancedBufferAttribute(
    new Float32Array(MOST * 4),
    4,
  );
  private readonly aim = new THREE.InstancedBufferAttribute(
    new Float32Array(MOST * 4),
    4,
  );
  private readonly R = uniform(1);
  readonly sp: THREE.Sprite;
  /** Those that can light what goes by. */
  private lamps: Light[] = [];
  /** How many there are, and how many of them (the first) still count from far off. */
  private all = 0;
  private main = 0;
  constructor() {
    this.sp = glare(0xffffff, 1).sp;
    const m = this.sp.material as unknown as THREE.SpriteNodeMaterial;
    const [a, c, w] = [this.at, this.color, this.aim].map(
      (x) => instancedDynamicBufferAttribute(x) as any,
    );
    const at = a.xyz;
    const inView = (v: any) =>
      (cameraViewMatrix as any).mul((modelWorldMatrix as any).mul(v)).xyz;
    const eye = inView(vec4(at, 1));
    const far = length(eye) as any;
    const to = eye.div(far).negate();
    // Seen from in front only, if it shines one way.
    const ahead = mix(
      1,
      smoothstep(0.02, 0.2, to.dot(inView(vec4(w.xyz, 0)))),
      step(0.5, length(w.xyz)),
    ) as any;
    const up = inView(vec4(vec3(at.x, at.y.add(this.R), at.z).normalize(), 0));
    const deg = to
      .dot(up)
      .clamp(-1, 1)
      .asin()
      .mul(180 / Math.PI);
    const glide = step(0.1, c.w) as any;
    // (Glide path lights are a flat beam: nothing of them is seen from high above.)
    const color = mix(
      c.rgb,
      mix(
        vec3(1, 0.03, 0.01),
        vec3(1, 0.97, 0.9),
        smoothstep(-0.04, 0.04, deg.sub(c.w)),
      ),
      glide,
    );
    const quick = exp(fract(CLOCK.mul(1.6).sub(a.w)).mul(-18));
    const slow = exp(fract(CLOCK.mul(0.35).sub(a.w)).mul(-14));
    const flash = step(-0.5, a.w) as any;
    const on = mix(1, mix(quick, slow, step(1.5, a.w)).mul(1.8), flash) as any;
    const power = mix(DUSK, DUSK.max(1.5), glide.max(flash)) as any;
    // Drawn a little nearer on the same line of sight, so a glow seen along the ground isn't cut off by it.
    const pull = eye.mul(-0.08);
    const axis = (x: number, y: number, z: number) =>
      pull.dot(inView(vec4(x, y, z, 0)));
    m.positionNode = at.add(vec3(axis(1, 0, 0), axis(0, 1, 0), axis(0, 0, 1)));
    m.scaleNode = far.mul(0.004).max(1).mul(w.w);
    m.colorNode = color
      .mul(power)
      .mul(on)
      .mul(ahead)
      .mul(mix(1, smoothstep(25, 12, deg), glide))
      .mul(smoothstep(SEEN, SEEN / 4, far))
      .toVarying();
    this.sp.frustumCulled = false;
    this.sp.visible = false;
  }
  /** Seen from this far, m: the small ones set into the tarmac run together from a few km, and nothing is left of any from SEEN. */
  from(dist: number) {
    const n = dist > 6000 ? this.main : this.all;
    this.sp.count = Math.max(1, n);
    this.sp.visible = n > 0 && dist < SEEN;
  }
  /** Those that can shine on what is there, in the scene. */
  lampsNear(at: THREE.Vector3): NearLamp[] {
    const home = this.sp.parent;
    if (!home || !this.sp.visible || DUSK.value < 0.1) return [];
    home.updateWorldMatrix(true, false);
    const to = home.worldToLocal(at.clone());
    const way = new THREE.Vector3();
    return this.lamps
      .filter(
        (l) =>
          l.at.distanceTo(to) < REACH &&
          (!l.aim || l.aim.dot(way.subVectors(to, l.at)) >= 0),
      )
      .map((l) => ({
        at: l.at.clone().applyMatrix4(home.matrixWorld),
        color: l.color,
        power: (SHINE * DUSK.value) / 2.4,
        reach: REACH,
        key: l,
        low: true,
      }));
  }
  set(lights: Light[], R: number) {
    const big = lights.filter((l) => l.size >= 1);
    const list = [...big, ...lights.filter((l) => l.size < 1)];
    const n = Math.min(MOST, list.length);
    this.all = n;
    this.main = Math.min(n, big.length);
    this.lamps = big.filter((l) => l.flash === undefined && !l.slope);
    this.R.value = R;
    for (let i = 0; i < n; i++) {
      const { at, color, aim, size, flash, slope } = list[i];
      this.at.setXYZW(i, at.x, at.y, at.z, flash ?? -1);
      this.color.setXYZW(i, color.r, color.g, color.b, slope ?? 0);
      this.aim.setXYZW(i, aim?.x ?? 0, aim?.y ?? 0, aim?.z ?? 0, size);
    }
    this.at.needsUpdate = this.color.needsUpdate = this.aim.needsUpdate = true;
    this.from(0);
  }
}
