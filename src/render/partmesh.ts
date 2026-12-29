import { addCarried } from "./carried";
import { painted } from "./merge";
import { hatchDoor } from "./hatchSwing";
import { turnOver } from "./shuttleWings";
import { addBend, addWinglet, upOf } from "./winglet";
import { drawPlaneSkin } from "./planeSkin";
import { buildAirbrake } from "./airbrakeShape";
import { podPeek } from "./podPeek";
import { mergeStill } from "./merge";
import { isStrong, strongly } from "./vivid";
import * as THREE from "three/webgpu";
import { addJoint } from "./jointShapes";
import { addPowerShape } from "./powerShapes";
import { addInstrumentShape, addSampleBox } from "./instrumentShapes";
import { addTelescopicLadder } from "./ladderShape";
import { addCounterShape, addSampleShape } from "./scienceShapes";
import {
  categoryOf,
  onFoot,
  partDef,
  PORT_RING,
  type PartDef,
  type Tire,
  END_FLAP,
} from "../vessel/catalog";
import { glossy, shineAs, shineLike, skyReflection } from "./shine";
import { setSkyFill } from "./crewMirror";
import { mirrorsCrew } from "./crewMirror";
import { footMoves, modelFor, onModels, setPoser, setWheel } from "./models";
import {
  applyPaint,
  forgetSurfaces,
  inStyle,
  patternOf,
  tellSurfaces,
} from "./paints";
import { decorate, decorateShell } from "./decor";
import { closeUp, reliefTex } from "./grain";
import { read } from "../gate/page";
import {
  SIDE_PORT,
  doorSpan,
  type CFairing,
  type CShroud,
  SUIT,
} from "../vessel/craft";
import { endFace, withEnds } from "./endCaps";
import { CAPSULES, GROOVE_COLOR, type Capsule } from "./capsuleSpec";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { addShape, bladesOf } from "./partshapes";
import {
  liveryOf,
  paintSheet,
  paintedPlate,
  tailOf,
  type Coat,
  type Livery,
} from "./finPaint";
import { buildBigGear } from "./gearShapes";
import { foldHub } from "../sim/wheels";
import { addPod } from "./lifepod";
import { addDuo } from "./duoShapes";
import { addRaft } from "./raft";

// Procedural part meshes. Each part's origin is its bottom node; +Y is up the stack.

function canvasTex(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D) => void,
  repeatX = 1,
) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.x = repeatX;
  t.anisotropy = 8;
  return t;
}

/** Tank skin: one texture tile = 2 m of height, 12 panels around: plates of slightly differing tone, seams and rivets. */
function panelTex(base: string, seam: string, line: string) {
  return canvasTex(512, 512, (g) => {
    const W = 512 / 12;
    g.fillStyle = base;
    g.fillRect(0, 0, 512, 512);
    // Each plate a touch lighter or darker than its neighbours.
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 2; j++) {
        const k = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
        const t = k - Math.floor(k) - 0.5;
        g.fillStyle =
          t > 0 ? `rgba(255,255,255,${t * 0.16})` : `rgba(0,0,0,${-t * 0.1})`;
        g.fillRect(i * W, j * 256, W, 256);
      }
    }
    const img = g.getImageData(0, 0, 512, 512);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 6;
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    drawSeams(g, line, seam, seam);
  });
}
/** The plates' edges, their seams and the rivets along those. */
function drawSeams(
  g: CanvasRenderingContext2D,
  line: string,
  seam: string,
  rivet: string,
) {
  g.fillStyle = line;
  for (let x = 0; x < 512; x += 512 / 12) g.fillRect(x, 0, 1.5, 512);
  for (const y of [0, 256]) {
    g.fillStyle = seam;
    g.fillRect(0, y, 512, 3);
    g.fillStyle = rivet;
    for (let x = 4; x < 512; x += 10.667) g.fillRect(x, y + 7, 2, 2);
  }
}
/** The same drawing as heights: the seams sunk, the rivets standing. */
function drawPlateHeights(g: CanvasRenderingContext2D) {
  g.fillStyle = "#808080";
  g.fillRect(0, 0, 512, 512);
  drawSeams(g, "#505050", "#404040", "#d0d0d0");
}

// Livery: the agency's three colors. Main (the accent) is for the stripes, canopy gores, nose cones, bands and the
// launch tower; second is the dark one beside it; body is what is white otherwise.
const HEX = /^#[0-9a-f]{6}$/i;
/** A body is a color, or one of these with a finish of its own. */
const FINISHES = {
  metal: {
    name: "Bare metal",
    color: "#a9aeb6",
    roughness: 0.3,
    metalness: 0.85,
  },
  night: { name: "Night", color: "#1d2026", roughness: 0.5, metalness: 0.2 },
};
/** The finishes a body can be in place of a color, for whoever offers them. @public */
export const bodyFinishes = Object.entries(FINISHES).map(([id, f]) => ({
  id,
  name: f.name,
}));
/** One of the colors: kept on this device, read, set, and told to whoever listens. */
function role(
  key: string,
  first: string,
  ok: (v: string) => boolean,
  show: (v: string) => void,
) {
  let now = first;
  try {
    const v = localStorage.getItem(key);
    if (v && ok(v)) now = v;
  } catch {
    /* private mode */
  }
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    on: (f: () => void) => listeners.add(f),
    set: (v: string) => {
      now = v;
      try {
        localStorage.setItem(key, v);
      } catch {
        /* private mode */
      }
      show(v);
      listeners.forEach((f) => f());
    },
  };
}
const main = role(
  "spacerace.accent.v1",
  "#e8672a",
  (v) => HEX.test(v),
  (hex) => {
    if (!M) return;
    M.accent.color.set(hex);
    drawStripes(M.stripesCv);
    M.stripes.map!.needsUpdate = true;
    drawCanopy(M.canopyCv);
    M.canopy.map!.needsUpdate = true;
  },
);
export const getAccent = main.get;
export const onAccent = main.on;
export const setAccent = main.set;
const second = role(
  "spacerace.second.v1",
  "#15171b",
  (v) => HEX.test(v),
  (hex) => M?.second.color.set(hex),
);
/** @public */
export const getSecond = second.get;
/** @public */
export const onSecond = second.on;
/** @public */
export const setSecond = second.set;
const body = role(
  "spacerace.body.v1",
  "#ffffff",
  (v) => HEX.test(v) || v in FINISHES,
  () => M && showBody(M),
);
/** A color (#rrggbb), or the id of a finish (bodyFinishes). @public */
export const getBody = body.get;
/** @public */
export const onBody = body.on;
/** @public */
export const setBody = body.set;
/** The body on what is white: its color over their own, and its finish in place of their paint's gloss. */
function showBody(m: NonNullable<typeof M>) {
  const f = FINISHES[body.get() as keyof typeof FINISHES] as
    (typeof FINISHES)["metal"] | undefined;
  for (const [x, own] of [
    [m.white, 0xffffff],
    [m.plane, 0xffffff],
    [m.nose, 0xeeede8],
  ] as const) {
    x.color.set(own).multiply(new THREE.Color(f?.color ?? body.get()));
    x.roughness = f?.roughness ?? 0.2;
    x.metalness = f?.metalness ?? 0.3; // (as glossy leaves them)
  }
}
function drawStripes(c: HTMLCanvasElement) {
  const g = c.getContext("2d")!;
  g.fillStyle = main.get();
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = "#161616";
  for (let i = -64; i < 64; i += 32) {
    g.beginPath();
    g.moveTo(i, 64);
    g.lineTo(i + 16, 64);
    g.lineTo(i + 80, 0);
    g.lineTo(i + 64, 0);
    g.fill();
  }
}
function drawCanopy(c: HTMLCanvasElement) {
  const g = c.getContext("2d")!;
  for (let i = 0; i < 16; i++) {
    g.fillStyle = i % 2 ? "#f4f1ea" : main.get();
    g.fillRect(i * 16, 0, 16, 64);
  }
}

/** White tiles with grey seams, every other row half a tile along: the material's color multiplies it. As heights too. */
function drawTiles(g: CanvasRenderingContext2D, seam = "#8d9096") {
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = seam;
  for (let j = 0; j < 4; j++) {
    g.fillRect(0, j * 64, 256, 3);
    for (let i = 0; i < 4; i++)
      g.fillRect(i * 64 + (j % 2) * 32, j * 64, 3, 64);
  }
}
/** Creases as heights: flat facets, each at its own. */
function drawCreases(g: CanvasRenderingContext2D) {
  let k = 7;
  const next = () => (k = (k * 16807) % 2147483647) / 2147483647;
  g.fillStyle = "#808080";
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 260; i++) {
    const [x, y] = [next() * 256, next() * 256];
    const v = Math.round(70 + next() * 120);
    g.fillStyle = `rgb(${v},${v},${v})`;
    for (const [ox, oy] of [
      [0, 0],
      [-256, 0],
      [0, -256],
      [-256, -256],
    ]) {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      for (let j = 0; j < 3; j++)
        g.lineTo(x + ox + (next() - 0.3) * 60, y + oy + (next() - 0.3) * 60);
      g.fill();
    }
  }
}

let M: ReturnType<typeof makeMaterials> | null = null;
function makeMaterials() {
  const stripes = canvasTex(64, 64, () => {}, 24);
  drawStripes(stripes.image);
  stripes.needsUpdate = true;
  const canopy = canvasTex(256, 64, () => {});
  drawCanopy(canopy.image);
  canopy.needsUpdate = true;
  // One for white, steel and foam, whose plates lie alike. Gentle: a glossy hull sparkles on a steep edge.
  const plates = closeUp() ? reliefTex(512, 3.5, drawPlateHeights) : null;
  const tiles = closeUp()
    ? reliefTex(256, 2.5, (g) => drawTiles(g, "#808080"), 4)
    : null;
  return {
    white: strongly(
      new THREE.MeshStandardMaterial({
        map: panelTex("#ecebe6", "#a9a9a3", "#d9d8d2"),
        normalMap: plates,
        roughness: 0.55,
        metalness: 0.05,
      }),
    ),
    /** What is for planes: light gray, and smoother than white, so that the light shows on it. */
    plane: strongly(
      new THREE.MeshStandardMaterial({
        map: canvasTex(1024, 1024, drawPlaneSkin),
        roughness: 0.42,
        metalness: 0.05,
      }),
    ),
    steel: new THREE.MeshStandardMaterial({
      map: panelTex("#b8bcc4", "#80848c", "#a8acb4"),
      normalMap: plates,
      roughness: 0.35,
      metalness: 0.7,
    }),
    foam: strongly(
      new THREE.MeshStandardMaterial({
        map: panelTex("#c7743a", "#9a5428", "#b9682f"),
        normalMap: plates,
        roughness: 0.88,
        metalness: 0,
      }),
    ),
    canopy: strongly(
      new THREE.MeshStandardMaterial({
        map: canopy,
        roughness: 0.8,
        side: THREE.DoubleSide,
      }),
    ),
    canopyCv: canopy.image,
    stripesCv: stripes.image,
    accent: strongly(
      new THREE.MeshStandardMaterial({
        color: main.get(),
        roughness: 0.45,
        metalness: 0.15,
      }),
    ),
    second: strongly(
      new THREE.MeshStandardMaterial({
        color: second.get(),
        roughness: 0.45,
        metalness: 0.15,
      }),
    ),
    /** Heat tiles: black, matt, their seams showing. */
    tile: new THREE.MeshStandardMaterial({
      map: canvasTex(256, 256, (g) => drawTiles(g), 4),
      normalMap: tiles,
      color: 0x1d1f23,
      roughness: 0.8,
      metalness: 0.06,
    }),
    /** Gold foil, creased. */
    foil: strongly(
      new THREE.MeshStandardMaterial({
        color: 0xc9a23a,
        roughness: 0.34,
        metalness: 1,
        normalMap: reliefTex(256, 2.5, drawCreases, 3),
      }),
    ),
    cap: withEnds({
      color: 0xd8d8d4,
      roughness: 0.6,
      metalness: 0.1,
    }),
    dark: withEnds(
      {
        color: 0x2a2b2e,
        roughness: 0.7,
        metalness: 0.3,
      },
      true,
    ),
    stripes: strongly(
      new THREE.MeshStandardMaterial({
        map: stripes,
        roughness: 0.6,
        metalness: 0.2,
      }),
    ),
    bell: new THREE.MeshStandardMaterial({
      color: 0x34302c,
      roughness: 0.32,
      metalness: 0.85,
      side: THREE.DoubleSide,
    }),
    copper: new THREE.MeshStandardMaterial({
      color: 0x8a5a3a,
      roughness: 0.4,
      metalness: 0.9,
    }),
    capsule: new THREE.MeshStandardMaterial({
      color: 0xd4d6da,
      roughness: 0.35,
      metalness: 0.55,
    }),
    shield: new THREE.MeshStandardMaterial({
      color: 0x3b2a20,
      roughness: 0.9,
      metalness: 0,
    }),
    gold: strongly(
      new THREE.MeshStandardMaterial({
        color: 0xc9a23a,
        roughness: 0.3,
        metalness: 1,
      }),
    ),
    nose: strongly(
      new THREE.MeshStandardMaterial({
        color: 0xeeede8,
        roughness: 0.5,
        metalness: 0.05,
      }),
    ),
    metal: withEnds({
      color: 0x9aa0a8,
      roughness: 0.4,
      metalness: 0.6,
    }),
  };
}
/** The names paints know the materials by; the rest go by their own. Anything in white, steel or foam is "skin". */
const SURFACES: Record<string, string> = {
  white: "skin",
  plane: "skin",
  steel: "skin",
  foam: "skin",
  nose: "skin",
  accent: "band",
  second: "trim",
  capsule: "hull",
};
const mats = () => {
  if (!M) {
    M = makeMaterials();
    for (const m of [M.white, M.plane, M.nose, M.cap]) glossy(m, 0.2, 0.3);
    for (const m of [M.accent, M.second, M.stripes]) glossy(m, 0.22, 0.3);
    for (const m of [M.steel, M.capsule, M.metal]) glossy(m, 0.18, 0.75);
    // These keep their own finish, and mirror the sky as gloss does: without it they are near black in shade.
    for (const m of [M.gold, M.foil, M.copper, M.bell])
      glossy(m, m.roughness, m.metalness);
    showBody(M);
    for (const [k, m] of Object.entries(M))
      if (m instanceof THREE.Material) m.name = SURFACES[k] ?? k;
  }
  return M;
};

/** Is it made for planes, or an airbrake? */
const forPlanes = (d: PartDef) =>
  /^(Aircraft|Wings)/.test(categoryOf(d)) ||
  d.shape === "cockpit" ||
  d.shape === "canopy" ||
  d.shape === "flightdeck" ||
  !!d.tire?.up ||
  !!d.airbrake;
/** The materials a part is built from. */
const matsFor = (d: PartDef) => {
  const m = mats();
  return forPlanes(d) ? { ...m, white: m.plane, sleek: true } : m;
};

/** Cylinder from y0 to y1 with the side UVs scaled so the skin tiles every 2 m. */
function skinned(
  rTop: number,
  rBot: number,
  y0: number,
  y1: number,
  side: THREE.Material,
  cap: THREE.Material,
) {
  const h = y1 - y0;
  const g = new THREE.CylinderGeometry(rTop, rBot, h, 48, 1, false);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // Side vertices come first: (radial segments + 1) × 2 rows.
  for (let i = 0; i < uv.count; i++)
    if (i < (48 + 1) * 2) uv.setY(i, uv.getY(i) * (h / 2));
  g.translate(0, y0 + h / 2, 0);
  endFace(g, "plate", (48 + 1) * 2); // the ends come after the side's two rows
  return new THREE.Mesh(g, [side, cap, cap]);
}

function lathe(profile: [number, number][], mat: THREE.Material, seg = 48) {
  return new THREE.Mesh(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      seg,
    ),
    mat,
  );
}

/**
 * A parachute's case on the side of a hull: a low oblong pyramid with its top cut off. Its base, on the hull (-X, srfR in), is
 * the part's height by its width; the sides slope in to a flat lid 2 srfR out, with a seam round it and a pull loop. A flange
 * edges the base. The canopy comes out through the lid.
 */
function sidePack(
  add: (o: THREE.Object3D) => void,
  d: PartDef,
  m: ReturnType<typeof mats>,
) {
  const s = d.srfR;
  const W = d.rBot; // half width
  const h = d.h;
  const k = 0.6; // the lid, as a share of the base each way
  const x0 = -s;
  const x1 = s;
  const base = [
    [x0, 0, -W],
    [x0, 0, W],
    [x0, h, W],
    [x0, h, -W],
  ];
  const top = base.map(
    ([, y, z]) => [x1, h / 2 + (y - h / 2) * k, z * k] as const,
  );
  const pos: number[] = [];
  const uv: number[] = [];
  const quad = (q: (readonly number[])[]) => {
    for (const i of [0, 1, 2, 0, 2, 3]) pos.push(...q[i]);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  };
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad([base[j], base[i], top[i], top[j]]); // a side, sloping in
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  sides.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  sides.computeVertexNormals();
  add(new THREE.Mesh(sides, RCS_GREY()));
  // The lid, a little proud of the sides' top edge, and its seam.
  const lw = 2 * W * k;
  const lh = h * k;
  add(
    new THREE.Mesh(
      new THREE.BoxGeometry(0.012, lh - 0.02, lw - 0.02).translate(
        x1 + 0.004,
        h / 2,
        0,
      ),
      m.cap,
    ),
  );
  const t = 0.007;
  for (const sy of [-1, 1])
    add(
      new THREE.Mesh(
        new THREE.BoxGeometry(t, t, lw).translate(
          x1 + 0.006,
          h / 2 + (sy * (lh - t)) / 2,
          0,
        ),
        m.dark,
      ),
    );
  for (const sz of [-1, 1])
    add(
      new THREE.Mesh(
        new THREE.BoxGeometry(t, lh, t).translate(
          x1 + 0.006,
          h / 2,
          (sz * (lw - t)) / 2,
        ),
        m.dark,
      ),
    );
  // The pull loop, near the lid's top, where the lines come out.
  add(
    new THREE.Mesh(
      new THREE.TorusGeometry(0.035, 0.007, 8, 16, Math.PI)
        .rotateZ(-Math.PI / 2)
        .rotateX(Math.PI / 2)
        .translate(x1 + 0.01, h / 2 + lh * 0.32, 0),
      m.accent,
    ),
  );
  // The flange round the base, on the hull.
  add(
    new THREE.Mesh(
      painted(
        new THREE.BoxGeometry(0.012, h + 0.03, 2 * W + 0.03).translate(
          x0 + 0.006,
          h / 2,
          0,
        ),
      ),
      m.dark,
    ),
  );
}

/** A side pack (sidePack) wrapped round a hull of radius r where it sits, its back on it all across: drawn flat, it is for a flat face. */
export function seatPack(g: THREE.Object3D, d: PartDef, r: number) {
  if (d.shape !== "sidepack" || !(r > d.rBot + 0.05) || !isFinite(r)) return;
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = (mesh.geometry = mesh.geometry.clone());
    const at = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) {
      const z = at.getZ(i);
      at.setX(i, at.getX(i) - (r - Math.sqrt(r * r - z * z)));
    }
    at.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  });
}

/** Leg hinge angle when stowed for launch: the main strut lies straight up along the hull. */
const LEG_FOLD = 2.667;
/**
 * Pose a leg (the 'legPivot' group) folded by f: 0 deployed, 1 stowed. The foot pad turns flat
 * against the hull and the brace tucks away, so a stowed leg sits ~0.1 m off the tank. press: m its foot is pushed up.
 */
function setLegFold(pivot: THREE.Object3D, f: number, press = 0) {
  pivot.rotation.z = f * LEG_FOLD;
  // Telescope: the piston and foot retract into the sleeve as the leg folds.
  const slide = pivot.getObjectByName("legSlide");
  if (slide) {
    const u = slide.userData as {
      dir: number[];
      travel: number;
      base?: number[];
    };
    u.base ??= slide.position.toArray();
    const k = -Math.min(u.travel, u.travel * f + press / Math.abs(u.dir[1]));
    slide.position.set(
      u.base[0] + u.dir[0] * k,
      u.base[1] + u.dir[1] * k,
      u.base[2] + u.dir[2] * k,
    );
  }
  const pad = pivot.getObjectByName("legPad");
  const brace = pivot.getObjectByName("legBrace");
  if (pad) pad.rotation.z = f * (Math.PI / 2 - LEG_FOLD);
  if (brace) {
    // The hull lug, seen from the swung leg's frame (undo the hinge rotation), to the sleeve point.
    const u = brace.userData as { anchor: number[]; onSleeve: number[] };
    const th = pivot.rotation.z;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const ax = u.anchor[0] * c + u.anchor[1] * s;
    const ay = -u.anchor[0] * s + u.anchor[1] * c;
    const dx = u.onSleeve[0] - ax;
    const dy = u.onSleeve[1] - ay;
    const len = Math.hypot(dx, dy);
    brace.position.set((ax + u.onSleeve[0]) / 2, (ay + u.onSleeve[1]) / 2, 0);
    brace.rotation.set(0, 0, Math.atan2(-dx, dy));
    brace.scale.set(1, len, 1);
    // Folded, the bar would cut through the hull: it tucks away (a real one folds with the strut).
    brace.visible = f < 0.35;
  }
}

/**
 * An RCS thruster quad: a rounded housing on a mounting plate with four small nozzles (up, down and
 * both ways round the hull), so it reads as a thruster rather than a loose block. Local +X is out of
 * the hull; the plate sits at x = 0.
 */
let RCS: {
  housing: THREE.BufferGeometry;
  nozzles: THREE.BufferGeometry;
  plate: THREE.BufferGeometry;
  grey: THREE.Material;
} | null = null;
export function rcsQuad(): THREE.Group {
  const m = mats();
  if (!RCS) {
    // Low and compact: a short rounded pod on the plate (it should read as part of the hull).
    const housing = new THREE.CylinderGeometry(0.065, 0.075, 0.08, 16)
      .rotateZ(Math.PI / 2)
      .translate(0.07, 0, 0);
    const cap = new THREE.SphereGeometry(
      0.065,
      16,
      8,
      0,
      Math.PI * 2,
      0,
      Math.PI / 2,
    )
      .scale(0.6, 1, 1)
      .rotateZ(-Math.PI / 2)
      .translate(0.11, 0, 0);
    const noz: THREE.BufferGeometry[] = [];
    for (const [dy, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const n = new THREE.CylinderGeometry(0.018, 0.034, 0.07, 10, 1, true);
      n.translate(0, 0.035, 0); // base at the housing, bell outward along +Y
      n.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(0, dy, dz),
        ),
      );
      n.translate(0.08, dy * 0.065, dz * 0.065);
      noz.push(n);
    }
    // The caller places the quad 6 cm out from the hull: pull it back so the plate sits on it.
    RCS = {
      housing: mergeGeometries([housing, cap]).translate(-0.06, 0, 0),
      nozzles: mergeGeometries(noz).translate(-0.06, 0, 0),
      plate: new THREE.BoxGeometry(0.03, 0.22, 0.2).translate(-0.045, 0, 0),
      grey: m.metal,
    };
  }
  const g = new THREE.Group();
  for (const [geo, mat] of [
    [RCS.plate, m.dark],
    [RCS.housing, RCS.grey],
    [RCS.nozzles, m.bell],
  ] as const) {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    g.add(o);
  }
  return g;
}

/** A cold tank's vent: a flat square grille on the hull, facing +X from the origin. size: its side, m. */
export function ventPlate(size: number): THREE.Mesh {
  VENT ??= {
    box: new THREE.BoxGeometry(0.15, 1, 1),
    slits: new THREE.MeshStandardMaterial({
      map: canvasTex(64, 64, (g) => {
        g.fillStyle = "#a6abb3";
        g.fillRect(0, 0, 64, 64);
        g.fillStyle = "#1b1e24";
        for (const y of [11, 27, 43]) g.fillRect(8, y, 48, 9);
      }),
      roughness: 0.5,
      metalness: 0.4,
    }),
  };
  const o = new THREE.Mesh(VENT.box, VENT.slits);
  o.scale.setScalar(size);
  return o;
}
let VENT: { box: THREE.BufferGeometry; slits: THREE.Material } | null = null;

const RCS_GREY = () => {
  rcsQuad();
  return RCS!.grey;
};
/** Capsule window glass (shared): dark and reflective, glowing warm from inside when the lights are on. */
let glass: THREE.MeshStandardMaterial | null = null;
const cabinGlass = () => {
  if (glass) return glass;
  glass = new THREE.MeshStandardMaterial({
    color: 0x6c8098,
    metalness: 0.75,
    roughness: 0.06,
    envMap: skyReflection(),
    emissive: 0xc9873e,
    emissiveIntensity: 0.45,
  });
  mirrorsCrew(glass);
  return glass;
};
let glassLit = true;
let glassDay = 1;
/** The glow shows at night; in sunlight the reflection wins. */
const glow = () => {
  cabinGlass().emissiveIntensity = glassLit ? 0.6 - 0.48 * glassDay : 0;
};
export function setCabinLights(on: boolean) {
  glassLit = on;
  glow();
}
const Y_UP = new THREE.Vector3(0, 1, 0);
const envTurn = new THREE.Quaternion();
/** The reflection's up follows the local vertical and dims with the sunlight (0 night .. 1 day); air: how much sky lights the hulls; thick: how much air is overhead, day or night. */
export function setWindowShine(
  up: THREE.Vector3,
  sun: number,
  air = 1,
  thick = 1,
) {
  setSkyFill(up, air, thick);
  const g = cabinGlass();
  glassDay = Math.min(1, sun);
  g.envMapIntensity = 0.05 + 0.95 * glassDay;
  glow();
  g.envMapRotation.setFromQuaternion(envTurn.setFromUnitVectors(Y_UP, up));
  shineLike(g);
}

/** The capsule's own variants of the shared materials: the groove's darker paint and the window recesses. */
let extras: {
  groove: THREE.MeshStandardMaterial;
  reveal: THREE.Material;
} | null = null;
function capsuleExtras() {
  if (!extras) {
    const groove = shineAs(mats().capsule.clone(), mats().capsule);
    const reveal = mats().dark.clone();
    groove.color.setHex(GROOVE_COLOR);
    groove.name = "groove";
    reveal.side = THREE.DoubleSide;
    extras = { groove, reveal };
  }
  return extras;
}

/**
 * Crew capsule (procedural): bell-shaped hull with panel rings, a framed side hatch
 * with a handle, recessed windows lit warm from inside (a pane in a groove above the hatch, one at
 * each side), and a docking hatch on top. Local −Z is the hatch side. The shape the inside view shares
 * is in capsuleSpec.ts.
 */
function buildCapsule(add: (o: THREE.Object3D) => THREE.Object3D, C: Capsule) {
  const m = mats();
  const {
    R,
    L,
    coneR,
    collarGeometry,
    glassGeometry,
    bezelGeometry,
    hullGeometry,
    revealGeometry,
    ribGeometry,
    rimGeometry,
  } = C;
  // Shield edge and a rounded shoulder; above them the notched cone and the docking ring's seat.
  const rAt = coneR;
  add(
    lathe(
      [
        [0.001, 0],
        [R * 0.98, 0],
        [R, 0.05 * L],
        [R * 0.985, 0.1 * L],
      ],
      m.capsule,
      64,
    ),
  );
  const { groove, reveal } = capsuleExtras();
  add(new THREE.Mesh(hullGeometry(), [m.capsule, groove]));
  add(new THREE.Mesh(ribGeometry(), m.dark));
  add(
    new THREE.Mesh(
      new THREE.CircleGeometry(C.nose, 32)
        .rotateX(-Math.PI / 2)
        .translate(0, L, 0),
      m.capsule,
    ),
  );
  // A bare bottom deck with its attach ring: the heat shield is a part of its own.
  {
    add(
      new THREE.Mesh(
        endFace(
          new THREE.CircleGeometry(R * 0.98, 64)
            .rotateX(Math.PI / 2)
            .translate(0, -0.004, 0), // below the shell's own floor, or they flicker
          "deck",
        ),
        m.dark,
      ),
    );
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(R * 0.98, 0.022, 8, 64).rotateX(Math.PI / 2),
      RCS_GREY(),
    );
    rim.position.y = 0.012;
    add(rim);
  }
  // A small whip antenna on a base, up by the docking ring (90° from the hatch).
  {
    const ay = 0.84 * L;
    const ar = rAt(ay);
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.04, 0.05, 10),
      m.dark,
    );
    base.position.set(ar + 0.01, ay, 0);
    add(base);
    const whip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.01, 0.7, 6),
      RCS_GREY(),
    );
    whip.position.set(ar + 0.05, ay + 0.33, 0);
    whip.rotation.z = -0.15;
    add(whip);
    const tip = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 8, 6),
      RCS_GREY(),
    );
    tip.position.set(ar + 0.1, ay + 0.68, 0);
    add(tip);
  }
  // Panel rings round the cone.
  for (const f of [0.32, 0.62]) {
    const y = f * L;
    // The upper ring stops at the groove's walls, the lower one at the hatch's frame: it would cross the open door.
    const { y: mid, hw, hh } = C.hatch;
    const open = Math.abs(y - mid) < hh ? hw : 0;
    const gap = Math.asin((y > C.notch.yRef ? C.notch.halfW : open) / rAt(y));
    const ring = new THREE.Mesh(
      painted(
        new THREE.TorusGeometry(
          rAt(y) + 0.004,
          0.008,
          6,
          64,
          2 * Math.PI - 2 * gap,
        )
          .rotateX(Math.PI / 2)
          .rotateY(Math.PI / 2 - gap),
      ),
      m.dark,
    );
    ring.position.y = y;
    add(ring);
  }
  // Docking ring and top hatch.
  add(new THREE.Mesh(collarGeometry(), m.dark));
  // Surface frame: placed on the cone at height y and angle a (0 = −Z), facing out along the cone normal.
  const tilt = Math.atan2(C.taper * R, 0.74 * L); // cone half-angle off vertical
  const onCone = (o: THREE.Object3D, y: number, a: number, lift = 0.006) => {
    const r = rAt(y) + lift;
    o.position.set(-Math.sin(a) * r, y, -Math.cos(a) * r);
    o.rotation.set(0, Math.PI + a, 0, "YXZ");
    o.rotateX(-tilt); // lean back with the wall
    add(o);
  };
  // Side hatch (crew access, toward the tower): a rounded door in a raised frame, with a handle.
  const hatchShape = new THREE.Shape();
  const { y: hatchY, hw, hh } = C.hatch;
  const cr = 0.12;
  hatchShape.moveTo(-hw + cr, -hh);
  hatchShape.lineTo(hw - cr, -hh);
  hatchShape.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  hatchShape.lineTo(hw, hh - cr);
  hatchShape.quadraticCurveTo(hw, hh, hw - cr, hh);
  hatchShape.lineTo(-hw + cr, hh);
  hatchShape.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  hatchShape.lineTo(-hw, -hh + cr);
  hatchShape.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  // The frame is a ring as deep as the hull is thick: the way in shows its sides.
  const doorway = new THREE.Path(
    hatchShape.getPoints().map((p) => new THREE.Vector2(p.x * 0.9, p.y * 0.92)),
  );
  const ring = hatchShape.clone();
  ring.holes.push(doorway);
  const frame = new THREE.Mesh(
    painted(
      new THREE.ExtrudeGeometry(ring, {
        depth: 0.11,
        bevelEnabled: true,
        bevelThickness: 0.01,
        bevelSize: 0.03,
        bevelSegments: 2,
      }).translate(0, 0, -0.09),
    ),
    m.dark,
  );
  onCone(frame, hatchY, 0, 0);
  const door = new THREE.Mesh(
    new THREE.ExtrudeGeometry(hatchShape, {
      depth: 0.025,
      bevelEnabled: false,
    }).scale(0.9, 0.92, 1),
    m.capsule,
  );
  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.035, 0.035),
    m.gold,
  );
  handle.name = "hatchLatch";
  handle.position.set(-0.12, hh * 0.55, 0.04); // high on the door: it is low from the walkway
  onCone(hatchDoor(hw * 0.9, door, handle), hatchY, 0, 0.035);
  add(podPeek(C));
  // Ladder below the hatch: two rails along the wall on stand-offs, with rungs.
  {
    const y0 = 0.13 * L;
    const y1 = hatchY - hh - 0.04;
    const slant = (y1 - y0) / Math.cos(tilt);
    for (const x of [-0.16, 0.16]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.025, slant, 0.025).translate(x, 0, 0),
        RCS_GREY(),
      );
      onCone(rail, (y0 + y1) / 2, 0, 0.06);
    }
    const n = Math.max(2, Math.round((y1 - y0) / 0.25));
    for (let i = 0; i <= n; i++) {
      const y = y0 + ((y1 - y0) * i) / n;
      onCone(
        new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.022, 0.022), RCS_GREY()),
        y,
        0,
        0.06,
      );
      if (i === 0 || i === n) {
        for (const x of [-0.16, 0.16]) {
          onCone(
            new THREE.Mesh(
              new THREE.BoxGeometry(0.02, 0.02, 0.06).translate(x, 0, -0.03),
              m.dark,
            ),
            y,
            0,
            0.06,
          );
        }
      }
    }
  }
  // Windows: dark glass with a warm cabin glow (the lights switch), in frames; the groove's rim.
  // Each window: glass set back in a dark-walled recess, with a rounded metal surround.
  add(new THREE.Mesh(glassGeometry(), cabinGlass()));
  add(new THREE.Mesh(revealGeometry(), reveal));
  add(new THREE.Mesh(bezelGeometry(), RCS_GREY()));
  add(new THREE.Mesh(rimGeometry(), m.dark));
}

/**
 * A capsule's paint: a broad band low on the cone, open on the hatch side, a thin dark bar over part of it, their ends cut
 * at 45 degrees. Angles are from the hatch round.
 */
function capsuleBand(add: (o: THREE.Object3D) => unknown, C: Capsule) {
  const m = mats();
  const piece = (
    mat: THREE.Material,
    [a, b]: [number, number],
    [y0, y1]: [number, number],
  ) => {
    const [lo, hi] = [y0 * C.L, y1 * C.L];
    const geo = new THREE.CylinderGeometry(1, 1, hi - lo, 48, 4, true);
    const at = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) {
      const y = at.getY(i) + (lo + hi) / 2;
      const r = C.coneR(y) + 0.008;
      const k = Math.atan2(at.getX(i), at.getZ(i)) / (2 * Math.PI) + 0.5; // 0..1 along the piece
      const phi = Math.PI + a + (b - a) * k + (y - (lo + hi) / 2) / r;
      at.setXYZ(i, r * Math.sin(phi), y, r * Math.cos(phi));
    }
    geo.computeVertexNormals();
    add(new THREE.Mesh(painted(geo), mat));
  };
  piece(m.accent, [0.55, 4.5], [0.125, 0.235]);
  piece(m.accent, [4.75, 5.55], [0.125, 0.235]);
  piece(m.second, [1, 3.1], [0.255, 0.285]);
}

/** Floodlight, docking spotlight and light strip. Hull at x = -srfR. */
function addLamp(
  g: THREE.Group,
  add: (o: THREE.Object3D) => THREE.Object3D,
  d: PartDef,
  m: ReturnType<typeof mats>,
) {
  const { type, color } = d.light!;
  const hull = -d.srfR;
  const y = d.h / 2;
  const box = (
    mat: THREE.Material,
    w: number,
    h: number,
    t: number,
    x: number,
    at = y,
    z = 0,
  ) =>
    add(
      new THREE.Mesh(new THREE.BoxGeometry(w, h, t).translate(x, at, z), mat),
    );
  const glass = (geo: THREE.BufferGeometry) => {
    const l = new THREE.Mesh(
      geo,
      strongly(new THREE.MeshBasicMaterial({ color })),
    );
    l.name = "lightLens";
    return l;
  };
  if (type === "strip") {
    painted(
      (box(m.dark, 0.03, d.h, 0.09, hull + 0.015) as THREE.Mesh).geometry,
    );
    for (const f of [0.02, 0.98])
      box(m.accent, 0.05, 0.05, 0.1, hull + 0.025, d.h * f);
    const lens = glass(
      new THREE.CylinderGeometry(0.025, 0.025, d.h * 0.9, 10, 1, false),
    );
    lens.position.set(hull + 0.04, y, 0);
    g.add(lens);
  } else if (type === "flood") {
    box(m.dark, 0.04, d.h * 0.5, 0.16, hull + 0.02);
    box(m.metal, 0.08, d.h, 0.48, hull + 0.08);
    for (let i = 0; i < 5; i++)
      box(m.dark, 0.03, d.h * 0.9, 0.02, hull + 0.03, y, -0.16 + i * 0.08);
    box(m.accent, 0.02, 0.025, 0.48, hull + 0.13, d.h - 0.012);
    const lens = glass(new THREE.PlaneGeometry(0.42, d.h * 0.76));
    lens.position.set(hull + 0.125, y, 0);
    lens.rotation.y = Math.PI / 2;
    g.add(lens);
  } else {
    const x = hull + 0.14;
    painted(
      (box(m.dark, 0.03, 0.14, 0.14, hull + 0.015) as THREE.Mesh).geometry,
    );
    box(m.metal, 0.12, 0.035, 0.035, hull + 0.08);
    // The head looks along +Y; in flight it turns to the nearest port's axis (render/rocket.ts).
    const head = new THREE.Group();
    head.name = "lampHead";
    head.position.set(x, y, 0);
    const piece = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const o = new THREE.Mesh(geo, mat);
      o.castShadow = o.receiveShadow = true;
      head.add(o);
    };
    piece(new THREE.CylinderGeometry(0.075, 0.05, 0.16, 20), m.dark);
    piece(
      new THREE.CylinderGeometry(0.088, 0.088, 0.07, 20, 1, true).translate(
        0,
        0.11,
        0,
      ),
      m.bell,
    );
    piece(
      new THREE.CylinderGeometry(0.078, 0.078, 0.025, 20).translate(0, 0.02, 0),
      m.accent,
    );
    g.add(head);
    const lens = glass(new THREE.CircleGeometry(0.066, 20));
    lens.position.set(x, y + 0.085, 0);
    lens.rotation.x = -Math.PI / 2;
    g.add(lens);
  }
}

/** +Y turned to +X. */
const LYING = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);
/** The docking guides' gold, seen from both sides (shared). */
let PETAL: THREE.Material | null = null;
/** A wing's edges and how thick it is, by how far out (x): straight lines by its figures, eased as real wings are. */
interface Lines {
  lead: (x: number) => number;
  rear: (x: number) => number;
  /** times the usual for its chord */ thick: (x: number) => number;
}
/**
 * Its leading edge bows a little and runs out ahead at the root, where it is thicker too, into the hull. round: its tip is
 * rounded off. plain: straight, as a flap in a wing is. Its trailing edge stays straight for its flaps.
 */
function linesOf(d: PartDef, how: { round?: boolean; plain?: boolean }): Lines {
  const f = d.fin!;
  const ease = (k: number, to: number) => Math.max(0, 1 - k / to) ** 2;
  /** How far round the tip: 0 where that begins, 1 at its end. */
  const past = (k: number) => {
    const t = how.round ? Math.min(1, Math.max(0, (k - TIP) / (1 - TIP))) : 0;
    return 1 - Math.sqrt(1 - t * t);
  };
  const line = (k: number) => d.h - f.sweep * k;
  return {
    lead: (x) => {
      const k = x / f.span;
      if (how.plain) return line(k);
      const bow = Math.min(0.03 * f.span, 0.1 * d.h) * 4 * k * (1 - k);
      return line(k) + bow + 0.07 * d.h * ease(k, 0.2) - 0.4 * f.tip * past(k);
    },
    rear: (x) => {
      const k = x / f.span;
      return line(k) - (d.h + (f.tip - d.h) * k) + 0.08 * f.tip * past(k);
    },
    thick: (x) => {
      const k = x / f.span;
      if (how.plain) return 1;
      return (1 + 0.35 * ease(k, 0.16)) * Math.max(0.1, 1 - past(k));
    },
  };
}
/** Where a wing's tip begins, as a share of its span. */
const TIP = 0.94;
/**
 * A piece of a wing from xa to xb out along the span, between the shares u0 and end of its chord (0: leading edge; by how far
 * out): a symmetric airfoil. paint: what it wears, and the span of the whole wing. It comes in pieces of one color each.
 */
function foil(
  l: Lines,
  xa: number,
  xb: number,
  u0: 0 | ((x: number) => number),
  end: 1 | ((x: number) => number),
  paint?: [Livery, number],
): Coat[] {
  const N = 16;
  /** Sections along it: closer together toward its far end, which may be a round tip. */
  const M = 12;
  const half = (u: number, c: number) =>
    5 *
    0.08 *
    c *
    (0.2969 * Math.sqrt(u) -
      0.126 * u -
      0.3516 * u * u +
      0.2843 * u ** 3 -
      0.1015 * u ** 4);
  const from = (x: number) => (u0 === 0 ? 0 : u0(x));
  const to = (x: number) => (end === 1 ? 1 : end(x));
  const at = (x: number, u: number, s: number) => {
    const lead = l.lead(x);
    const chord = lead - l.rear(x);
    return [x, lead - u * chord, s * half(u, chord) * l.thick(x)];
  };
  const P = (x: number, i: number, s: number) => {
    const k = (1 - Math.cos((Math.PI * i) / N)) / 2;
    return at(x, from(x) + (to(x) - from(x)) * k, s);
  };
  /** Lines of points, each joined to the next. */
  const sheet = (...lines: number[][][]) => {
    const pos = lines.flat(2);
    const idx: number[] = [];
    const n = lines[0].length;
    for (let k = 0; k < lines.length - 1; k++)
      for (let i = 0; i < n - 1; i++) {
        const a = k * n + i;
        idx.push(a, a + 1, a + n, a + n, a + 1, a + n + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(
        Float32Array.from({ length: (pos.length / 3) * 2 }, (_, i) =>
          i % 2 ? pos[(i >> 1) * 3] / 2 : pos[(i >> 1) * 3 + 1] / 3.8,
        ), // plates as big as on the hull, their long side along the span
        2,
      ),
    );
    return g;
  };
  const line = (x: number, s: number) =>
    Array.from({ length: N + 1 }, (_, i) => P(x, i, s));
  const xs = Array.from(
    { length: M + 1 },
    (_, k) => xa + (xb - xa) * Math.sin(((k / M) * Math.PI) / 2),
  );
  const out = paint
    ? []
    : [
        sheet(...xs.map((x) => line(x, 1))),
        sheet(...[...xs].reverse().map((x) => line(x, -1))),
      ];
  out.push(sheet(line(xa, -1), line(xa, 1)), sheet(line(xb, 1), line(xb, -1))); // the ends
  if (u0 !== 0) out.push(sheet(...xs.map((x) => [P(x, 0, -1), P(x, 0, 1)])));
  if (end !== 1) out.push(sheet(...xs.map((x) => [P(x, N, 1), P(x, N, -1)])));
  const coats: Coat[] = [["base", mergeGeometries(out)]];
  if (paint)
    for (const s of [1, -1])
      coats.push(
        ...paintSheet(
          paint[0],
          (x, u) => at(x, u, s),
          (p) => [p[1] / 3.8, p[0] / 2],
          s < 0,
          [xa, xb],
          paint[1],
          from,
          to,
        ),
      );
  return coats;
}
/**
 * A wing with its flap: a small share is an aileron on the outer half, short of a winglet; a big one runs the whole span (rudder,
 * elevator). up: which of its sides is up (upOf), for what its tip turns up into. pivot: what its flap's hinge is called.
 */
function buildWing(
  g: THREE.Group,
  add: (o: THREE.Object3D) => THREE.Object3D,
  d: PartDef,
  flap: number,
  m: ReturnType<typeof mats>,
  up: number,
  pivot = "finPivot",
  livery = liveryOf(d),
) {
  const f = d.fin!;
  // (whole in the color, if its pattern says so)
  const white = patternOf(d)?.skin ? m.accent : m.white;
  const by = { base: white, main: m.accent, second: m.second, body: m.white };
  const paint: [Livery, number] | undefined = livery && [livery, f.span];
  // (a flap that hangs on a wing is all plain; nothing is painted or rounded where the tip goes on into something)
  const plain = flap >= 0.9;
  const ends = !f.winglet && !f.ends && !plain;
  const cut = (f.slots?.at(-1)?.[1] ?? 0) > TIP * f.span;
  const l = linesOf(d, { plain, round: ends && !cut });
  const share = (y: (x: number) => number) => (x: number) =>
    (l.lead(x) - y(x)) / Math.max(1e-6, l.lead(x) - l.rear(x));
  const piece = (
    x0: number,
    x1: number,
    to: 1 | ((x: number) => number),
    mat = white,
  ) => {
    if (x1 - x0 < 0.01) return;
    for (const [role, geo] of foil(l, x0, x1, 0, to, paint)) {
      const o = new THREE.Mesh(geo, role === "base" && !paint ? mat : by[role]);
      o.position.x = -d.srfR;
      add(o);
    }
  };
  addWinglet(g, d, m.accent, up);
  if (f.ends) {
    const e = f.ends;
    const root = addBend(g, d, m.white, up);
    const fin = new THREE.Group();
    fin.position.set(...root.at);
    fin.rotation.y = root.turn;
    const put = (o: THREE.Object3D) => {
      o.castShadow = o.receiveShadow = true;
      return fin.add(o);
    };
    const of: PartDef = {
      ...d,
      h: f.tip,
      srfR: 0,
      fin: {
        shape: "plate",
        span: e.reach,
        tip: e.tip,
        sweep: e.sweep,
        area: (e.reach * (f.tip + e.tip)) / 2,
      },
    };
    const name = up > 0 ? "endPivotUp" : "endPivotDown";
    buildWing(fin, put, of, END_FLAP, m, 1, name, livery && tailOf(d));
    g.add(fin);
  }
  if (f.slots) {
    let end = 0;
    for (const [a, b, deep] of f.slots) {
      piece(end, a, 1);
      piece(
        a,
        b,
        share((x) => l.rear(x) + deep),
      );
      end = b;
    }
    const tip = Math.max(end, TIP * f.span);
    piece(end, tip, 1);
    piece(tip, f.span, 1, ends ? m.accent : white);
    return;
  }
  const from = f.span * (flap < 0.25 ? 0.5 : 0.04);
  const to = f.span * (f.winglet ? 0.86 : TIP);
  const cf = Math.min(
    0.45,
    (flap * f.area) /
      ((to - from) * (d.h + ((f.tip - d.h) * (from + to)) / (2 * f.span))),
  ); // its share of the whole wing's area
  const hinge = (x: number) =>
    l.rear(x) + cf * (d.h + ((f.tip - d.h) * x) / f.span);
  piece(0, from, 1);
  piece(from, to, share(hinge));
  piece(to, f.span, 1, ends ? m.accent : white);
  // The flap turns about its hinge line, which leans with the sweep.
  const lean = Math.atan2(hinge(to) - hinge(from), to - from);
  const axis = new THREE.Group();
  const turn = new THREE.Group();
  axis.position.set(-d.srfR + from, hinge(from), 0);
  axis.rotation.z = lean;
  turn.name = pivot;
  for (const [role, geo] of foil(
    l,
    from + 0.02,
    to - 0.02,
    (x) => share(hinge)(x) + 0.015,
    1,
    paint,
  )) {
    const own = new THREE.Mesh(
      // (its pieces share their points: each is moved on its own)
      geo.clone().translate(-from, -hinge(from), 0).rotateZ(-lean),
      by[role],
    );
    own.castShadow = own.receiveShadow = true;
    turn.add(own);
  }
  axis.add(turn);
  g.add(axis);
}
/** Landing gear under the belly of a ship that lies down: a strut out from the hull (+X) to a wheel, which folds back toward the tail (-Y). */
function buildGear(
  g: THREE.Group,
  d: PartDef,
  t: Tire,
  m: ReturnType<typeof mats>,
) {
  const [out, y] = t.hub;
  const R = t.radius;
  const w = t.width / 2;
  const root = -d.srfR;
  const grey = RCS_GREY();
  const r = R * 0.16;
  const put = (
    to: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    to.add(o);
  };
  const along = (x0: number, x1: number, radius: number, z = 0) =>
    new THREE.CylinderGeometry(radius, radius, x1 - x0, 16)
      .rotateZ(-Math.PI / 2)
      .translate((x0 + x1) / 2, 0, z);
  put(
    g,
    new THREE.BoxGeometry(0.05, R * 1.4, t.width * 2.2).translate(
      root + 0.025,
      y,
      0,
    ),
    m.dark,
  );
  const arm = new THREE.Group();
  const leg = new THREE.Group(); // the arm swings about its root
  arm.position.set(root, y, 0);
  g.add(arm);
  leg.position.set(out - root, 0, 0);
  arm.add(leg);
  put(
    arm,
    new THREE.CylinderGeometry(r * 1.4, r * 1.4, t.width * 2, 16).rotateX(
      Math.PI / 2,
    ),
    grey,
  );
  put(arm, along(0, (out - root) * 0.6, r * 1.25), m.white);
  put(
    arm,
    along((out - root) * 0.55, out - root - R - t.travel * 0.5, r * 0.8),
    m.steel,
  );
  // The wheel, stood so that it is turned about the way it gives (+Y here: toward the hull) and rolls toward the nose.
  const stand = new THREE.Group();
  const rise = new THREE.Group();
  const knee = new THREE.Group(); // from here down it hangs upright, however the leg leans
  const turn = new THREE.Group();
  const spin = new THREE.Group();
  const fork = w + 0.04;
  const top = t.knee ?? R + t.travel * 0.5;
  stand.rotation.z = Math.PI / 2;
  leg.add(stand);
  stand.add(rise);
  rise.add(knee);
  knee.position.y = top;
  knee.add(turn);
  turn.position.y = -top;
  turn.add(spin);
  put(knee, new THREE.SphereGeometry(r * 1.1, 16, 12), grey);
  put(
    turn,
    new THREE.BoxGeometry(fork * 2 + 0.04, r, r * 1.6).translate(0, top, 0),
    grey,
  );
  put(
    rise,
    new THREE.CylinderGeometry(r * 0.6, r * 0.6, t.travel + 0.1, 16).translate(
      0,
      top + t.travel * 0.5,
      0,
    ),
    m.steel,
  );
  for (const s of [-1, 1])
    put(
      turn,
      new THREE.BoxGeometry(0.035, top, r).translate(s * fork, top / 2, 0),
      grey,
    );
  put(
    turn,
    new THREE.CylinderGeometry(r * 0.35, r * 0.35, fork * 2 + 0.05, 12).rotateZ(
      Math.PI / 2,
    ),
    m.steel,
  );
  const lie = (o: THREE.BufferGeometry) => o.rotateZ(Math.PI / 2);
  const tyre = [
    [R * 0.55, -w],
    [R * 0.86, -w],
    [R * 0.97, -w * 0.7],
    [R, 0],
    [R * 0.97, w * 0.7],
    [R * 0.86, w],
    [R * 0.55, w],
  ].map(([a, b]) => new THREE.Vector2(a, b));
  put(spin, lie(new THREE.LatheGeometry(tyre, 40)), m.dark);
  put(
    spin,
    lie(new THREE.CylinderGeometry(R * 0.56, R * 0.56, w * 1.7, 28)),
    m.white,
  );
  put(spin, new THREE.BoxGeometry(w * 1.75, R * 0.8, R * 0.14), m.accent); // so that it is seen to turn
  const lean = new THREE.Quaternion();
  let open = 0;
  const bend = () => knee.quaternion.identity().slerp(lean, open); // folded, it lies along its leg
  setWheel(g, {
    turn,
    rise,
    spin,
    lean: ([x, y, z]) => {
      lean.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(y, -x, z), // the part's axes in `stand`
      );
      bend();
    },
  });
  setPoser(g, {
    deploy: (at) => {
      arm.rotation.z = -(1 - at) * 1.5;
      open = at;
      bend();
    },
  });
}
/** A wheel on an arm from the hull: the arm's head turns with the steering, and a post slides up into it (+X out, rolls along Z). */
function buildWheel(
  g: THREE.Group,
  add: (o: THREE.Object3D) => THREE.Object3D,
  t: Tire,
  y: number,
  m: ReturnType<typeof mats>,
) {
  const [hx, hy, hz] = t.hub;
  const R = t.radius;
  const top = hy + R + t.travel * 0.35;
  const w = t.width / 2;
  const grey = RCS_GREY();
  const k = R / 0.42; // the arm is made to the wheel's size
  const bar = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    r: number,
    mat: THREE.Material,
  ) => {
    const o = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, a.distanceTo(b), 12),
      mat,
    );
    o.position.copy(a).add(b).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      b.clone().sub(a).normalize(),
    );
    return o;
  };
  const V = (a: number, b: number, c = 0) => new THREE.Vector3(a, b, c);
  const head = top + 0.2 * k;
  add(
    new THREE.Mesh(
      new THREE.BoxGeometry(t.fold ? 0.03 : 0.05, 0.36, 0.3)
        .scale(k, k, k)
        .translate(t.fold ? -0.085 : 0.01, y, 0),
      m.dark,
    ),
  );
  // A folding one has its head and arm apart, to move them (below).
  const carry = new THREE.Group();
  const fixed = add;
  if (t.fold) {
    g.add(carry);
    add = (o) => {
      o.castShadow = o.receiveShadow = true;
      carry.add(o);
      return o;
    };
  }
  for (const z of t.fold ? [] : [-0.1 * k, 0.1 * k]) {
    add(
      bar(
        V(0.03, y - 0.1 * k, z),
        V(hx - 0.05 * k, head - 0.06 * k, hz + z * 0.4),
        0.032 * k,
        m.steel,
      ),
    );
    add(
      bar(
        V(0.03, y + 0.12 * k, z),
        V(hx - 0.05 * k, head + 0.06 * k, hz + z * 0.4),
        0.026 * k,
        m.steel,
      ),
    );
  }
  add(
    new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 0.26, 18)
        .scale(k, k, k)
        .translate(hx, head, hz),
      m.white,
    ),
  );
  add(
    new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.075, 0.05, 18)
        .scale(k, k, k)
        .translate(hx, head + 0.155 * k, hz),
      m.accent,
    ),
  );
  const turn = new THREE.Group();
  const rise = new THREE.Group();
  const spin = new THREE.Group();
  turn.position.set(hx, 0, hz);
  spin.position.set(0, hy, 0);
  turn.add(rise);
  rise.add(spin);
  (t.fold ? carry : g).add(turn);
  const put = (to: THREE.Group, o: THREE.Mesh) => {
    o.castShadow = o.receiveShadow = true;
    to.add(o);
  };
  const side = w + 0.07;
  put(rise, bar(V(0, top - 0.02), V(0, head + 0.05), 0.045, grey));
  put(
    rise,
    new THREE.Mesh(
      new THREE.BoxGeometry(side + 0.05, 0.05, 0.1).translate(
        -side / 2,
        top,
        0,
      ),
      m.steel,
    ),
  );
  put(
    rise,
    new THREE.Mesh(
      new THREE.BoxGeometry(0.05, top - hy + 0.06, 0.1).translate(
        -side,
        (top + hy) / 2,
        0,
      ),
      m.steel,
    ),
  );
  put(
    rise,
    new THREE.Mesh(
      new THREE.CylinderGeometry(R * 0.3, R * 0.3, 0.16, 20)
        .rotateZ(Math.PI / 2)
        .translate(-side + 0.07, hy, 0),
      m.dark,
    ),
  ); // the motor
  // The tire: a drum rounded at its edges, with cleats across it, on an open wheel (so that it is seen to turn).
  // A rubber one is thick and dark, its lugs deeper, round a smaller rim.
  const inner = t.rubber ? 0.58 : 0.8;
  const skin = t.rubber ? 0.93 : 0.97;
  const lie = (o: THREE.BufferGeometry) => o.rotateZ(Math.PI / 2);
  const ring = (points: [number, number][], mat: THREE.Material) =>
    put(
      spin,
      new THREE.Mesh(
        lie(
          new THREE.LatheGeometry(
            points.map(([a, b]) => new THREE.Vector2(R * a, w * b)),
            40,
          ),
        ),
        mat,
      ),
    );
  ring(
    t.rubber
      ? [
          [inner, -0.8],
          [0.74, -1],
          [0.86, -0.98],
          [skin, -0.72],
          [skin, 0.72],
          [0.86, 0.98],
          [0.74, 1],
          [inner, 0.8],
          [inner, -0.8],
        ]
      : [
          [inner, -1],
          [0.93, -1],
          [skin, -0.6],
          [skin, 0.6],
          [0.93, 1],
          [inner, 1],
          [inner, -1],
        ],
    t.rubber ? m.dark : grey,
  );
  if (t.rubber)
    ring(
      [
        [0.5, -0.85],
        [inner + 0.01, -0.85],
        [inner + 0.01, 0.85],
        [0.5, 0.85],
        [0.5, -0.85],
      ],
      m.steel,
    );
  const n = Math.max(12, Math.round((R * 2 * Math.PI) / 0.14));
  const cleats = Array.from({ length: n }, (_, i) =>
    new THREE.BoxGeometry(
      w * (t.rubber ? 1.85 : 1.7),
      R * (t.rubber ? 0.085 : 0.06),
      t.rubber ? 0.075 : 0.035,
    )
      .rotateY(i % 2 ? 0.35 : -0.35)
      .translate(0, R * (t.rubber ? 0.955 : 0.97), 0)
      .rotateX((i * 2 * Math.PI) / n),
  );
  put(spin, new THREE.Mesh(mergeGeometries(cleats), m.dark));
  const reach = t.rubber ? 0.52 : 0.75;
  const spokes = Array.from({ length: 5 }, (_, i) =>
    new THREE.BoxGeometry(w * 0.9, R * reach, R * 0.12)
      .translate(0, R * (reach / 2 + 0.075), 0)
      .rotateX((i * 2 * Math.PI) / 5),
  );
  put(spin, new THREE.Mesh(mergeGeometries(spokes), m.steel));
  put(
    spin,
    new THREE.Mesh(
      lie(new THREE.CylinderGeometry(R * 0.22, R * 0.22, w * 1.5, 20)),
      m.accent,
    ),
  );
  setWheel(g, { turn, rise, spin });
  if (t.fold) foldArm(g, fixed, t, carry, V(hx, head, hz), y, bar, m);
}
/** The arm of a folding wheel: two pairs of struts from a hinge on the hull to beside the wheel's head, which lie flat up the wall as it folds. */
function foldArm(
  g: THREE.Group,
  add: (o: THREE.Object3D) => THREE.Object3D,
  t: Tire,
  carry: THREE.Group,
  head: THREE.Vector3,
  y: number,
  bar: (
    a: THREE.Vector3,
    b: THREE.Vector3,
    r: number,
    mat: THREE.Material,
  ) => THREE.Mesh,
  m: ReturnType<typeof mats>,
) {
  const [hx, hy] = t.hub;
  /** The hinge, out from the wall behind the folded wheel. */
  const x0 = -0.06;
  const unit = (r: number) => {
    const o = bar(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), r, m.steel);
    o.name = "slides"; // (named, or it is merged with the rest and can't move: merge.ts)
    add(o);
    return o;
  };
  const struts = [-1, -1, 1, 1].map((side, i) => ({
    side,
    high: i % 2,
    o: unit(i % 2 ? 0.026 : 0.032),
  }));
  const stubs = [-1, 1].map((side) => ({ side, o: unit(0.03) }));
  const V = (a: number, b: number, c: number) => new THREE.Vector3(a, b, c);
  const lay = (o: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) => {
    const d = b.clone().sub(a);
    o.position.copy(a).addScaledVector(d, 0.5);
    o.scale.y = Math.max(1e-3, d.length()) / o.userData.long;
    o.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
  };
  for (const s of [...struts, ...stubs]) s.o.userData.long = 1;
  const pose = (open: number) => {
    const [x, hubY] = foldHub(t, open);
    carry.position.set(x - hx, hubY - hy, 0);
    const at = head.clone().add(carry.position);
    // From beside the head when folded, so that the struts stay behind the wheel.
    const knee = at.x - (1 - open) * (t.fold![0] - x0) - 0.05 * open;
    const wide = 0.04 + 0.13 * (1 - open);
    for (const s of struts) {
      const from = s.side * (0.1 + 0.07 * (1 - open));
      lay(
        s.o,
        V(x0, y + (s.high ? 0.12 : -0.1) * open, from),
        V(knee, at.y + (s.high ? 0.06 : -0.06), s.side * wide),
      );
    }
    for (const s of stubs)
      lay(s.o, V(knee, at.y, s.side * wide), V(at.x, at.y, s.side * 0.04));
  };
  pose(1);
  setPoser(g, { deploy: pose });
}
/** way: how it stands on its ship, for what shows otherwise on the other one of a mirror pair, and where it is fixed (node, or a compiled part's via). */
export function buildPart(
  d: PartDef,
  paint?: string,
  way?: {
    rot: number;
    pitch?: number;
    roll?: number;
    node?: string;
    via?: readonly string[];
  },
): THREE.Group {
  // Somebody on their own is a ship of this one part, and is drawn as the crew are (crewView.ts).
  if (d.id === SUIT) return new THREE.Group();
  if (d.stand) {
    // a part only its owner has, or one we have nothing for: a plain grey body its size, a block if it is flat-sided
    const g = new THREE.Group();
    const body = d.box
      ? new THREE.Mesh(
          new THREE.BoxGeometry(2 * d.box[0], d.h, 2 * d.box[1]).translate(
            0,
            d.h / 2,
            0,
          ),
          mats().metal,
        )
      : skinned(
          Math.max(d.rTop, 0.05),
          Math.max(d.rBot, 0.05),
          0,
          d.h,
          mats().metal,
          mats().metal,
        );
    body.castShadow = body.receiveShadow = true;
    return g.add(body);
  }
  const g =
    read("part_models")
      .reverse()
      .find((v) => v.models[d.id])
      ?.models[d.id].clone() ?? stockPart(inStyle(d, paint), upOf(way)); // (a value is one model: each part built gets its own copy)
  if (way) turnOver(g, d, way);
  // A wing whose tips are raised or lowered (fin.dihedral): all of it turns about its root, as the air has it (vessel/plane.ts leanOf).
  if (d.fin?.dihedral) {
    const lean = new THREE.Group();
    lean.rotation.y = (upOf(way) * d.fin.dihedral * Math.PI) / 180;
    lean.add(...g.children);
    g.add(lean);
  }
  // A port on its foot on a side: its base goes on down into the hull, so no gap shows where the hull falls away under its edge.
  if ((way?.node ?? way?.via?.[0]) === "surface" && onFoot(d))
    g.add(
      new THREE.Mesh(
        new THREE.CylinderGeometry(
          d.rBot,
          d.rBot,
          d.rBot,
          48,
          1,
          true,
        ).translate(0, -d.rBot / 2, 0),
        RCS_GREY(),
      ),
    );
  applyPaint(g, d, paint);
  decorate(g, d);
  mergeStill(g); // each mesh costs its draw (a capsule is made of 240)
  return g;
}
tellSurfaces((d) => {
  const names = new Set<string>();
  stockPart(d).traverse((o) => {
    const m = (o as THREE.Mesh).material;
    for (const x of m ? [m].flat() : []) names.add(x.name);
  });
  return names;
});
onModels(forgetSurfaces); // first of the listeners: the others build again
/** A mod's thing with no model of its own: a box or a can in its color. One material a color. */
const itemMats = new Map<string, THREE.MeshStandardMaterial>();
function itemShape(d: PartDef): THREE.Group {
  const { color, shape } = d.item!;
  let m = itemMats.get(color);
  if (!m)
    itemMats.set(
      color,
      (m = new THREE.MeshStandardMaterial({ color, roughness: 0.65 })),
    );
  const geo =
    shape === "can"
      ? new THREE.CylinderGeometry(d.rTop, d.rBot, d.h, 24)
      : new THREE.BoxGeometry(2 * d.rTop, d.h, 2 * d.rTop);
  const mesh = new THREE.Mesh(geo.translate(0, d.h / 2, 0), m);
  mesh.castShadow = mesh.receiveShadow = true;
  return new THREE.Group().add(mesh);
}
/** up: which side of a wing is up, where it is put (upOf). */
function stockPart(d: PartDef, up = 1): THREE.Group {
  const model = modelFor(d);
  if (model) {
    // A model's "accent" surfaces take the player's colour.
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && (mesh.material as THREE.Material).name === "accent")
        mesh.material = mats().accent;
    });
    if (CAPSULES[d.id] && patternOf(d)?.id === "core.flash")
      capsuleBand((o) => model.add(o), CAPSULES[d.id]);
    return model;
  }
  if (d.item) return itemShape(d);
  const m = matsFor(d);
  const g = new THREE.Group();
  const add = (o: THREE.Object3D) => {
    o.castShadow = o.receiveShadow = true;
    g.add(o);
    return o;
  };
  if (addPod(g, d) || addRaft(g, d) || addCarried(g, d, m) || addDuo(g, d, m))
    return g;
  if (addShape(g, d, m)) {
    if (d.shape === "propeller") g.add(bladesOf(d, m));
    return g;
  }
  switch (d.kind) {
    case "part":
      if (d.airbrake) {
        buildAirbrake(g, d, m);
        break;
      }
      if (d.tire?.up) {
        if (!buildBigGear(g, d, d.tire, m)) buildGear(g, d, d.tire, m);
        break;
      }
      if (d.tire) {
        buildWheel(g, add, d.tire, d.srfY ?? d.h / 2, m);
        break;
      }
      if (d.ladder && d.modules?.deploy) {
        addTelescopicLadder(g, d, { dark: m.dark, metal: RCS_GREY() });
        break;
      }
      if (d.ladder) {
        // two rails on stand-offs, with rungs
        for (const z of [-0.16, 0.16]) {
          add(
            new THREE.Mesh(
              new THREE.BoxGeometry(0.028, d.h, 0.028).translate(0, d.h / 2, z),
              RCS_GREY(),
            ),
          );
          for (const y of [0.12, d.h - 0.12]) {
            add(
              new THREE.Mesh(
                new THREE.BoxGeometry(d.srfR, 0.03, 0.03).translate(
                  -d.srfR / 2,
                  y,
                  z,
                ),
                m.dark,
              ),
            );
          }
        }
        for (let y = 0.125; y < d.h; y += 0.25) {
          add(
            new THREE.Mesh(
              new THREE.BoxGeometry(0.024, 0.024, 0.32).translate(0, y, 0),
              RCS_GREY(),
            ),
          );
        }
        break;
      }
      if (d.modules?.counter) {
        addCounterShape(add, d, { ...m, metal: RCS_GREY() });
        break;
      }
      if (d.modules?.sample) {
        addSampleShape(add, d, { ...m, metal: RCS_GREY() });
        break;
      }
      if (d.modules?.samples) {
        addSampleBox(g, d, { ...m, metal: RCS_GREY() });
        break;
      }
      if (addJoint(g, d, { ...m, metal: RCS_GREY() })) break;
      if (addInstrumentShape(g, d, { ...m, metal: RCS_GREY() })) break;
      if (d.power && addPowerShape(add, d, { ...m, metal: RCS_GREY() })) break;
      // its model is missing or didn't load: a plain shape its size
      add(skinned(d.rTop, d.rBot, 0, d.h, m.white, m.cap));
      break;
    case "pod":
      if (d.look === "gold") {
        add(skinned(d.rTop, d.rBot, 0, d.h * 0.7, m.gold, m.dark));
        add(
          skinned(d.rTop * 0.98, d.rTop * 0.98, d.h * 0.7, d.h, m.dark, m.dark),
        );
      } else {
        const C = CAPSULES[d.id] ?? CAPSULES["pod.capsule"];
        buildCapsule(add, C);
        if (patternOf(d)?.id === "core.flash") capsuleBand(add, C);
      }
      break;
    case "mono": {
      const side = !d.top;
      const R = d.rTop;
      if (side) {
        // A strap-on bottle: domed ends, two bands, gold foil.
        add(
          new THREE.Mesh(
            new THREE.CapsuleGeometry(R * 0.9, d.h - R * 1.8, 10, 28).translate(
              R * 0.1,
              d.h / 2,
              0,
            ),
            m.gold,
          ),
        );
        for (const f of [0.3, 0.7]) {
          add(
            new THREE.Mesh(
              new THREE.CylinderGeometry(
                R * 0.93,
                R * 0.93,
                0.05,
                28,
                1,
                true,
              ).translate(R * 0.1, d.h * f, 0),
              m.dark,
            ),
          );
          add(
            new THREE.Mesh(
              new THREE.BoxGeometry(R * 0.5, 0.05, 0.16).translate(
                -R * 0.75,
                d.h * f,
                0,
              ),
              m.dark,
            ),
          );
        }
      } else {
        // A short bay: rims top and bottom, and spherical tanks showing between the struts.
        add(skinned(R, R, 0, d.h * 0.14, m.white, m.cap));
        add(skinned(R, R, d.h * 0.86, d.h, m.white, m.cap));
        add(skinned(R * 0.4, R * 0.4, d.h * 0.14, d.h * 0.86, m.dark, m.dark));
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          add(
            new THREE.Mesh(
              new THREE.SphereGeometry(R * 0.33, 24, 16).translate(
                Math.cos(a) * R * 0.64,
                d.h / 2,
                Math.sin(a) * R * 0.64,
              ),
              m.gold,
            ),
          );
          const b = a + Math.PI / 6;
          add(
            new THREE.Mesh(
              new THREE.CylinderGeometry(0.03, 0.03, d.h * 0.74, 8).translate(
                Math.cos(b) * R * 0.94,
                d.h / 2,
                Math.sin(b) * R * 0.94,
              ),
              RCS_GREY(),
            ),
          );
        }
      }
      break;
    }
    case "rcs": {
      if (d.rcs!.dirs.length > 1) {
        const q = rcsQuad();
        q.scale.setScalar(1.7);
        q.position.set(0.102 - d.srfR, d.h / 2, 0);
        add(q);
      } else {
        const y = d.h / 2;
        const x = -d.srfR;
        add(
          new THREE.Mesh(
            new THREE.BoxGeometry(0.03, 0.2, 0.2).translate(x + 0.015, y, 0),
            m.dark,
          ),
        );
        add(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.06, 0.075, 0.08, 16)
              .rotateZ(-Math.PI / 2)
              .translate(x + 0.07, y, 0),
            RCS_GREY(),
          ),
        );
        add(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.07, 0.03, 0.13, 18, 1, true)
              .rotateZ(-Math.PI / 2)
              .translate(x + 0.17, y, 0),
            m.bell,
          ),
        );
      }
      break;
    }
    case "fin": {
      const f = d.fin!;
      const hull = -d.srfR;
      const root = d.h;
      if (f.flap || f.slots) {
        buildWing(g, add, d, f.flap ?? 0, m, up);
        break;
      }
      // What turns: the whole surface, about its spanwise axis at mid-chord.
      // (Of a fixed one nothing does: without a group it is drawn as one with the ship. rocket.ts alone)
      const piv = f.steer ? new THREE.Group() : g;
      if (piv !== g) {
        piv.name = "finPivot";
        piv.position.set(hull, root / 2, 0);
        g.add(piv);
      }
      const put = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
        const o = new THREE.Mesh(geo, mat);
        o.castShadow = o.receiveShadow = true;
        if (piv === g) o.position.set(hull, root / 2, 0);
        piv.add(o);
      };
      if (f.shape === "grid") {
        const x0 = 0.25;
        const w = f.tip;
        const t = 0.025;
        const n = 6;
        const H = d.h * 0.7;
        const bars: THREE.BufferGeometry[] = [];
        for (const z of [-w / 2, w / 2]) {
          bars.push(
            new THREE.BoxGeometry(f.span - x0, H, 0.05).translate(
              (x0 + f.span) / 2,
              0,
              z,
            ),
          );
        }
        for (const x of [x0, f.span])
          bars.push(new THREE.BoxGeometry(0.05, H, w).translate(x, 0, 0));
        // The lattice: diagonals both ways, clipped to the frame.
        const L = f.span - x0;
        for (const s of [1, -1]) {
          for (let i = 1; i < 2 * n; i++) {
            const c = (i / n) * ((L + w) / 2); // x' + z' = c, x' in 0..L, z' in 0..w
            const a = Math.max(0, c - w);
            const b = Math.min(L, c);
            const len = (b - a) * Math.SQRT2;
            if (len < 0.05) continue;
            const mx = (a + b) / 2;
            const mz = s * (c - mx - w / 2);
            bars.push(
              new THREE.BoxGeometry(len, H * 0.85, t)
                .rotateY(s * (Math.PI / 4))
                .translate(x0 + mx, 0, mz),
            );
          }
        }
        put(mergeGeometries(bars), RCS_GREY());
        put(
          new THREE.CylinderGeometry(0.07, 0.09, x0, 16)
            .rotateZ(-Math.PI / 2)
            .translate(x0 / 2, 0, 0),
          m.dark,
        );
      } else {
        const gap = f.steer ? 0.1 : 0;
        const th = Math.max(0.04, root * 0.035);
        const at = (x: number) => {
          const k = x / f.span;
          return [
            root / 2 - f.sweep * k,
            root / 2 - f.sweep * k - (root + (f.tip - root) * k),
          ] as const;
        }; // leading and trailing edge at x
        const panel = (a: number, b: number, t: number) => {
          const s = new THREE.Shape();
          const [l0, t0] = at(a);
          const [l1, t1] = at(b);
          s.moveTo(a, t0);
          s.lineTo(b, t1);
          s.lineTo(b, l1);
          s.lineTo(a, l0);
          s.closePath();
          return new THREE.ExtrudeGeometry(s, {
            depth: t * 0.4,
            bevelEnabled: true,
            bevelThickness: t * 0.3,
            bevelSize: t * 0.8,
            bevelOffset: -t * 0.8,
            bevelSegments: 2,
          }).translate(0, 0, -t * 0.2);
        };
        const livery = liveryOf(d);
        if (livery) {
          for (const [role, geo] of paintedPlate(livery, f.span, gap, th, at))
            put(
              geo,
              {
                base: m.white,
                main: m.accent,
                second: m.second,
                body: m.white,
              }[role],
            );
        } else {
          // (whole in the color, if its pattern says so)
          put(
            panel(gap, f.span * 0.8, th),
            patternOf(d)?.skin ? m.accent : f.steer ? RCS_GREY() : m.white,
          );
          put(panel(f.span * 0.8, f.span, th), m.accent);
        }
        if (f.steer) {
          put(
            new THREE.CylinderGeometry(0.06, 0.06, 0.2, 14)
              .rotateZ(Math.PI / 2)
              .translate(0.08, 0, 0),
            m.dark,
          );
        }
        add(
          new THREE.Mesh(
            new THREE.BoxGeometry(
              0.06,
              root * (f.steer ? 0.5 : 1),
              th * 3,
            ).translate(hull + 0.03, root / 2, 0),
            m.dark,
          ),
        );
      }
      break;
    }
    case "dock": {
      // A side port is the same thing lying down: hull at x = 0, its face at SIDE_PORT.
      const side = !d.top && !d.bottom;
      const R = d.rTop;
      const h = side ? SIDE_PORT : d.h;
      const fix = (o: THREE.Object3D) => {
        add(o);
        if (side) {
          o.applyMatrix4(LYING.setPosition(0, d.h / 2, 0));
        }
      };
      if (side)
        fix(
          new THREE.Mesh(
            new THREE.CylinderGeometry(R, R * 1.25, 0.24, 36).translate(
              0,
              0,
              0,
            ),
            m.metal,
          ),
        );
      fix(skinned(R, R, 0, h * PORT_RING, RCS_GREY(), m.dark));
      if (R > 0.5) {
        fix(
          new THREE.Mesh(
            painted(
              new THREE.CylinderGeometry(
                R + 0.008,
                R + 0.008,
                h * 0.2,
                48,
                1,
                true,
              ).translate(0, h * 0.28, 0),
            ),
            m.accent,
          ),
        );
      }
      fix(
        lathe(
          [
            [R * 0.98, h * PORT_RING],
            [R, h * 0.62],
            [R, h],
            [R * 0.78, h],
            [R * 0.74, h * 0.7],
            [0.001, h * 0.7],
          ],
          m.metal,
          48,
        ),
      );
      const petal = (PETAL ??= Object.assign(shineAs(m.gold.clone(), m.gold), {
        side: THREE.DoubleSide,
      }));
      // Three guide petals leaning in over the passage, latches between them, and a target on the hatch.
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        const p = new THREE.Mesh(
          new THREE.CylinderGeometry(
            R * 0.6,
            R * 0.76,
            0.1,
            10,
            1,
            true,
            -0.35,
            0.7,
          ),
          petal,
        );
        p.position.y = h + 0.04;
        p.rotation.y = a;
        fix(p);
        const b = a + Math.PI / 3;
        fix(
          new THREE.Mesh(
            new THREE.BoxGeometry(0.05, 0.05, 0.09)
              .rotateY(-b)
              .translate(
                Math.cos(b) * R * 0.89,
                h + 0.02,
                Math.sin(b) * R * 0.89,
              ),
            RCS_GREY(),
          ),
        );
      }
      fix(
        new THREE.Mesh(
          new THREE.CylinderGeometry(R * 0.5, R * 0.5, 0.02, 32).translate(
            0,
            h * 0.71,
            0,
          ),
          RCS_GREY(),
        ),
      );
      break;
    }
    case "chute":
      if (d.shape === "sidepack") {
        sidePack(add, d, m);
        break;
      }
      if (d.top) {
        // stackable: a ring with the canopy packed round a passage
        add(skinned(d.rTop, d.rBot, 0, d.h * 0.2, m.dark, m.dark));
        add(
          skinned(
            d.rTop * 0.97,
            d.rBot * 0.97,
            d.h * 0.2,
            d.h * 0.82,
            m.canopy,
            m.cap,
          ),
        );
        add(skinned(d.rTop, d.rBot, d.h * 0.82, d.h, RCS_GREY(), m.dark));
        break;
      }
      add(skinned(d.rTop, d.rBot, 0, d.h * 0.7, m.canopy, m.cap));
      add(
        lathe(
          [
            [d.rTop, d.h * 0.7],
            [d.rTop * 0.7, d.h * 0.95],
            [0.001, d.h],
          ],
          m.nose,
        ),
      );
      break;
    case "light": {
      const type = d.light!.type;
      if (type === "flood" || type === "dock" || type === "strip") {
        addLamp(g, add, d, m);
        break;
      }
      // Hull on the local −X side (x = −srfR); landing lights aim 20° below horizontal, away from it.
      const landing = d.light?.type === "landing";
      const lens = new THREE.Mesh(
        landing
          ? new THREE.CircleGeometry(0.075, 24)
          : new THREE.SphereGeometry(
              0.055,
              14,
              8,
              0,
              Math.PI * 2,
              0,
              Math.PI / 2,
            ),
        strongly(
          new THREE.MeshBasicMaterial({ color: d.light?.color ?? 0xf2f6ff }),
        ),
      );
      lens.name = "lightLens";
      if (landing) {
        // Floodlight: a mounting plate on the hull, a U-yoke, and a round lamp head on the yoke's
        // pivot: body with cooling fins at the back, a chrome bezel and the glass at the front.
        const yc = d.h * 0.5;
        const hullX = -d.srfR;
        const plate = new THREE.Mesh(
          new THREE.BoxGeometry(0.025, 0.2, 0.24),
          m.dark,
        );
        plate.position.set(hullX + 0.0125, yc, 0);
        add(plate);
        for (const z of [-0.1, 0.1]) {
          const arm = new THREE.Mesh(
            new THREE.BoxGeometry(0.11, 0.05, 0.02),
            RCS_GREY(),
          );
          arm.position.set(hullX + 0.075, yc, z);
          add(arm);
        }
        const head = new THREE.Group();
        head.position.set(hullX + 0.12, yc, 0);
        head.rotation.z = -0.35; // tip down
        g.add(head);
        const part = (o: THREE.Mesh) => {
          o.castShadow = o.receiveShadow = true;
          head.add(o);
          return o;
        };
        part(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.03, 0.03, 0.2, 10).rotateX(
              Math.PI / 2,
            ),
            m.dark,
          ),
        ); // pivot pin
        const body = part(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.085, 0.07, 0.12, 24).rotateZ(
              -Math.PI / 2,
            ),
            m.dark,
          ),
        );
        body.position.x = 0.02;
        for (let i = 0; i < 4; i++) {
          const fin = part(
            new THREE.Mesh(
              new THREE.CylinderGeometry(
                0.075 - i * 0.008,
                0.075 - i * 0.008,
                0.008,
                20,
              ).rotateZ(Math.PI / 2),
              RCS_GREY(),
            ),
          );
          fin.position.x = -0.045 - i * 0.016;
        }
        const bezel = part(
          new THREE.Mesh(
            new THREE.TorusGeometry(0.082, 0.012, 8, 28).rotateY(Math.PI / 2),
            RCS_GREY(),
          ),
        );
        bezel.position.x = 0.082;
        lens.position.set(0.078, 0, 0);
        lens.rotation.set(0, Math.PI / 2, 0); // circle normal (+Z) → +X, out of the head
        head.add(lens);
        // Keep the lens a direct child of the part (the lamp glare and beam read its transform).
        g.updateMatrixWorld(true);
        g.attach(lens);
      } else {
        // Strobe: a small round base with the dome lens on it.
        const base = new THREE.Mesh(
          new THREE.CylinderGeometry(0.07, 0.08, d.srfR * 1.2, 16).rotateZ(
            Math.PI / 2,
          ),
          m.dark,
        );
        base.position.set(d.srfR * 0.4, d.h / 2, 0);
        add(base);
        lens.position.set(d.srfR, d.h / 2, 0);
        lens.rotation.z = -Math.PI / 2;
        g.add(lens);
      }
      break;
    }
    case "radial": {
      // Hull rail and booster rail, with two striped pushers between them.
      const w = d.srfR * 2;
      const plate = w * 0.22;
      const k = Math.max(1, d.h / 1.2);
      for (const s of [-1, 1]) {
        add(
          new THREE.Mesh(
            new THREE.BoxGeometry(plate, d.h, 0.3 * k).translate(
              s * (d.srfR - plate / 2),
              d.h / 2,
              0,
            ),
            m.dark,
          ),
        );
      }
      for (const f of [0.22, 0.78]) {
        add(
          new THREE.Mesh(
            new THREE.BoxGeometry(w * 0.8, d.h * 0.28, 0.36 * k).translate(
              0,
              d.h * f,
              0,
            ),
            m.stripes,
          ),
        );
      }
      add(
        new THREE.Mesh(
          new THREE.CylinderGeometry(0.05 * k, 0.05 * k, w * 0.9, 12)
            .rotateZ(Math.PI / 2)
            .translate(0, d.h / 2, 0),
          RCS_GREY(),
        ),
      );
      break;
    }
    case "leg": {
      // Mount on the hull (local −X side at srfY), strut down and out to a foot pad at x = 1.1.
      const top = new THREE.Vector3(-0.02, d.srfY, 0);
      const foot = new THREE.Vector3(1.1, 0.12, 0);
      const strut = (
        a: THREE.Vector3,
        b: THREE.Vector3,
        r: number,
        mat: THREE.Material,
      ) => {
        const m = new THREE.Mesh(
          new THREE.CylinderGeometry(r, r, a.distanceTo(b), 12),
          mat,
        );
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          b.clone().sub(a).normalize(),
        );
        add(m);
      };
      // Hinge bracket: a plate on the hull with two lugs and the hinge pin through them.
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.42, 0.3),
        m.dark,
      );
      plate.position.set(-0.08, d.srfY!, 0);
      add(plate);
      for (const z of [-0.1, 0.1]) {
        const lug = new THREE.Mesh(
          new THREE.BoxGeometry(0.12, 0.16, 0.04),
          m.steel,
        );
        lug.position.set(-0.02, d.srfY!, z);
        add(lug);
      }
      const pin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 0.28, 10).rotateX(Math.PI / 2),
        RCS_GREY(),
      );
      pin.position.set(-0.02, d.srfY!, 0);
      add(pin);
      // Everything below the mount swings on a hinge there (folded up for launch: its deploy module).
      const before = g.children.length;
      // Telescopic main strut: an outer sleeve from the hinge, and an inner piston (with the foot)
      // that slides out of it as the leg unfolds and back in as it folds (see setLegFold).
      const Lr = top.distanceTo(foot);
      const dir = foot.clone().sub(top).normalize();
      strut(top, top.clone().addScaledVector(dir, 0.62 * Lr), 0.085, m.steel);
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.1, 0.08, 14),
        m.dark,
      );
      collar.position.copy(top).addScaledVector(dir, 0.6 * Lr);
      collar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      add(collar);
      const slide = new THREE.Group();
      slide.name = "legSlide";
      slide.userData.dir = dir.toArray();
      slide.userData.travel = 0.35 * Lr;
      const piston = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 0.5 * Lr, 12),
        RCS_GREY(),
      );
      piston.position.copy(top).addScaledVector(dir, 0.75 * Lr);
      piston.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      piston.castShadow = piston.receiveShadow = true;
      slide.add(piston);
      g.add(slide);
      // Brace: from a lug low on the hull to the sleeve. The lug is fixed and the sleeve swings, so
      // setLegFold re-aims and re-lengthens it each frame (a unit-length bar, scaled).
      const braceBar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 1, 10),
        m.steel,
      );
      braceBar.name = "legBrace";
      braceBar.castShadow = braceBar.receiveShadow = true;
      braceBar.userData.anchor = [
        -d.srfR - top.x + 0.03,
        d.srfY! + 0.85 - top.y,
        0,
      ]; // hull lug above the hinge, relative to it
      braceBar.userData.onSleeve = dir
        .clone()
        .multiplyScalar(0.5 * Lr)
        .toArray(); // on the sleeve, in the leg's frame
      g.add(braceBar);
      // The pad swivels on its own joint at the foot (see setLegFold).
      // Matte grey: the fully metallic gold rendered as black discs in space (nothing to reflect).
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.3, 0.08, 20),
        RCS_GREY(),
      );
      pad.position.set(0, -0.07, 0);
      pad.castShadow = pad.receiveShadow = true;
      const padJoint = new THREE.Group();
      padJoint.name = "legPad";
      padJoint.position.copy(foot);
      padJoint.add(pad);
      slide.add(padJoint);
      if (d.feet) {
        // The levelling leg: the pad goes down on a strut of its own (footMoves).
        const rise = new THREE.Group();
        rise.name = "footRise0";
        rise.add(pad);
        const post = new THREE.Mesh(
          new THREE.CylinderGeometry(0.045, 0.045, 1, 10),
          RCS_GREY(),
        );
        post.name = "footPost0";
        post.castShadow = post.receiveShadow = true;
        post.visible = false;
        padJoint.add(rise, post);
      }
      const pivot = new THREE.Group();
      pivot.name = "legPivot";
      pivot.position.copy(top);
      for (const c of g.children.slice(before)) {
        c.position.sub(top);
        pivot.add(c);
      }
      g.add(pivot);
      // On the tank wall above the hinge (below the tank there is nothing to hold it).
      const lug = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.14, 0.16),
        m.dark,
      );
      lug.position.set(-d.srfR + 0.03, d.srfY! + 0.85, 0);
      add(lug);
      setLegFold(pivot, 1);
      let out = 0;
      let press = 0;
      setPoser(g, {
        deploy: (at) => setLegFold(pivot, 1 - (out = at), press),
        press: (m) => setLegFold(pivot, 1 - out, (press = m)),
        ...footMoves(g, d),
      });
      break;
    }
  }
  return g;
}

/**
 * A lathe's skin from phi on round by `round`, and what is cut out of it: from height y0 to y1 (both among the points), a
 * piece from each of these angles to the next. A column of its corners is moved to each.
 */
export function cutLathe(
  pts: THREE.Vector2[],
  n: number,
  phi: number,
  round: number,
  hole: { at: number[]; y0: number; y1: number },
) {
  const skin = new THREE.LatheGeometry(pts, n, phi, round);
  const { position: p, normal: q, uv } = skin.attributes;
  const step = round / n;
  const v = new THREE.Vector3();
  const edges = hole.at.map((to) => {
    const i = Math.round((to - phi) / step);
    const by = to - (phi + i * step);
    for (let j = i * pts.length; j < (i + 1) * pts.length; j++) {
      for (const at of [p, q]) {
        v.fromBufferAttribute(at, j).applyAxisAngle(
          THREE.Object3D.DEFAULT_UP,
          by,
        );
        at.setXYZ(j, v.x, v.y, v.z);
      }
      uv.setX(j, (to - phi) / round);
    }
    return i;
  });
  const stays: number[] = [];
  const out: number[][] = edges.slice(1).map(() => []);
  const all = skin.index!;
  for (let k = 0; k < all.count; k += 6) {
    const i = Math.floor(k / 6 / (pts.length - 1));
    const j = (k / 6) % (pts.length - 1);
    const mid = (pts[j].y + pts[j + 1].y) / 2;
    const to =
      mid > hole.y0 && mid < hole.y1
        ? out.find((_, e) => i >= edges[e] && i < edges[e + 1])
        : null;
    for (let c = k; c < k + 6; c++) (to ?? stays).push(all.getX(c));
  }
  const pieces = out.map((index) => {
    const piece = skin.clone();
    piece.setIndex(index);
    return piece;
  });
  skin.setIndex(stays);
  return { skin, pieces };
}
/** Heights that a shell has to have corners at, put in among its points (on its straight side). */
export function cornersAt(pts: THREE.Vector2[], r: number, ys: number[]) {
  const all = [...pts, ...ys.map((y) => new THREE.Vector2(r, y))];
  return all.sort((a, b) => a.y - b.y);
}
/** How far the leaves of a fairing's door stand open, 0..1: they swing in. */
export function openFairing(shell: THREE.Object3D, open: number) {
  for (const leaf of (shell.userData.leaves as THREE.Object3D[] | undefined) ??
    [])
    leaf.rotation.y = (leaf.userData.swing as number) * open;
}
/** One half's leaf, in its opening, and the frame round that: a to b, its angles; edge: the one it is hinged at. */
function fairingLeaf(
  piece: THREE.BufferGeometry,
  rings: Ring[],
  opacity: number,
  r: number,
  [y0, y1]: [number, number],
  [a, b]: [number, number],
  edge: number,
) {
  const leaf = new THREE.Group();
  leaf.position.set(r * Math.sin(edge), 0, r * Math.cos(edge));
  leaf.userData.swing = (edge === a ? 1 : -1) * (Math.PI / 2 + (b - a) / 2);
  /** A strip of the round: from height y, h high, over these angles, d out from the skin. */
  const strip = (y: number, h: number, a: number, b: number, d: number) =>
    new THREE.CylinderGeometry(
      r + d,
      r + d,
      h,
      12,
      1,
      true,
      a,
      b - a,
    ).translate(0, y + h / 2, 0);
  const F = 0.07;
  const t = F / r;
  const atHinge = (geo: THREE.BufferGeometry) =>
    geo.translate(-leaf.position.x, 0, -leaf.position.z);
  leaf.add(...skinOf(atHinge(piece), rings, opacity));
  // Its ribs, inside.
  const ribs = [0.08, 0.5, 0.92].map((k) =>
    strip(y0 + (y1 - y0) * k - 0.03, 0.06, a + t / 2, b - t / 2, -0.02),
  );
  const inner = shellInside();
  const braced = new THREE.Mesh(atHinge(mergeGeometries(ribs)), inner);
  braced.castShadow = braced.receiveShadow = true;
  leaf.add(braced);
  const [e0, e1] = edge === a ? [a - t, a] : [b, b + t];
  const frame = new THREE.Mesh(
    painted(
      mergeGeometries([
        strip(y0 - F, y1 - y0 + 2 * F, e0, e1, 0.014),
        strip(y0 - F, F, a, b, 0.014),
        strip(y1, F, a, b, 0.014),
      ]),
    ),
    inner,
  );
  return { leaf, frame };
}

/**
 * The angles of the door's leaves in the half that begins at phi: two leaves, in one half, or one in each if the halves
 * meet in it (a sliver of it past that is left out).
 */
function doorIn([a, b]: [number, number], phi: number): number[] {
  const least = 0.15;
  for (const by of [-2 * Math.PI, 0, 2 * Math.PI]) {
    const from = Math.max(phi, a + by);
    const to = Math.min(phi + Math.PI, b + by);
    if (to - from < least) continue;
    const whole = b - a - (to - from) < least;
    return whole ? [from, (from + to) / 2, to] : [from, to];
  }
  return [];
}
/** A band round a fairing or shroud, from one height to another, in one of the agency's colors. */
type Ring = [number, number, "main" | "second"];
const skins = new Map<string, THREE.MeshStandardMaterial>();
/**
 * The materials of a shell's skin: its own, and, where it wears rings, the two colors, made to show as that does (shine
 * and strength of color: a copy has neither). One of each for all shells, so that what is drawn as one has them in one.
 */
function shellSkin(rings: Ring[], opacity: number) {
  const own = (of: THREE.MeshStandardMaterial) => {
    const key = `${of.uuid} ${opacity}`;
    let c = skins.get(key);
    if (!c) {
      c = shineAs(of.clone(), of);
      c.color = of.color; // (the same one: it follows when the agency's colors change)
      if (opacity < 1)
        Object.assign(c, { transparent: true, opacity, depthWrite: false });
      c.side = THREE.DoubleSide;
      if (isStrong(of)) strongly(c);
      skins.set(key, c);
      const made = c;
      onBody(() => {
        made.roughness = of.roughness; // (another finish of the body)
        made.metalness = of.metalness;
      });
    }
    return c;
  };
  const { white, accent, second } = mats();
  return rings.length ? [own(white), own(accent), own(second)] : [own(white)];
}
/** A shape of only these of another's triangles, with the points they have. */
function some(geo: THREE.BufferGeometry, tris: number[]) {
  const used = [...new Set(tris)];
  const to = new Map(used.map((v, i) => [v, i]));
  const g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(geo.attributes)) {
    const n = a.itemSize;
    const out = new Float32Array(used.length * n);
    used.forEach((v, i) =>
      out.set((a.array as Float32Array).subarray(v * n, (v + 1) * n), i * n),
    );
    g.setAttribute(k, new THREE.BufferAttribute(out, n));
  }
  return g.setIndex(tris.map((v) => to.get(v)!));
}
/**
 * A shell's skin: a mesh for each color it wears, by the ring each face is in. (One material a mesh: what is drawn as
 * one takes no other, merge.ts.)
 */
function skinOf(geo: THREE.BufferGeometry, rings: Ring[], opacity: number) {
  const skin = shellSkin(rings, opacity);
  const by: number[][] = skin.map(() => []);
  const at = geo.attributes.position;
  const all = geo.index!;
  for (let k = 0; rings.length && k < all.count; k += 3) {
    const tri = [all.getX(k), all.getX(k + 1), all.getX(k + 2)];
    const y = (at.getY(tri[0]) + at.getY(tri[1]) + at.getY(tri[2])) / 3;
    const ring = rings.find(([a, b]) => y > a && y < b);
    by[ring ? (ring[2] === "main" ? 1 : 2) : 0].push(...tri);
  }
  return (rings.length ? by : [null]).flatMap((tris, i) => {
    if (tris && !tris.length) return [];
    // (a shell can lie close over paint, so it is marked too: far off it moves with it)
    const m = new THREE.Mesh(painted(tris ? some(geo, tris) : geo), skin[i]);
    m.castShadow = m.receiveShadow = true;
    return [m];
  });
}
let inside: THREE.Material | null = null;
/** What the inside of a shell's door is made of. */
function shellInside() {
  if (!inside) {
    inside = mats().dark.clone();
    inside.side = THREE.DoubleSide;
  }
  return inside;
}
/** The agency's three colors as the hulls have them (each follows when it is changed), for what is painted elsewhere. */
export function liveryColors() {
  const m = mats();
  return { main: m.accent.color, second: m.second.color, body: m.white.color };
}
const flashed = (def: string, paint?: string) =>
  patternOf(inStyle(partDef(def), paint))?.id === "core.flash";

/** Fairing shell halves: a cylinder of radius r from y0 to y1, then an ogive nose. */
export function buildFairing(f: CFairing, opacity = 1) {
  // Base: a short cone from the ring it sits on out to the shell radius (no ledge on a wide fairing).
  const rb = Math.min(f.r, f.rb ?? f.r);
  const flare = Math.min((f.r - rb) * 1.6, (f.y1 - f.y0) * 0.3);
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rb * 0.98, 0),
    new THREE.Vector2(rb, 0.03),
  ];
  if (flare > 0.01) pts.push(new THREE.Vector2(f.r, flare));
  pts.push(new THREE.Vector2(f.r, f.y1 - f.y0));
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    pts.push(
      new THREE.Vector2(
        Math.max(0.001, f.r * Math.sqrt(1 - t * t)),
        f.y1 - f.y0 + f.nose * t,
      ),
    );
  }
  const side = f.y1 - f.y0;
  const rad = (y: number) =>
    y < flare
      ? rb + ((f.r - rb) * y) / flare
      : y <= side
        ? f.r
        : f.r * Math.sqrt(Math.max(0, 1 - ((y - side) / f.nose) ** 2));
  // Painted: the nose's tip in the color, a thin dark ring under it, and under the shoulder a broad ring and a thin one.
  const u = Math.min(f.r, side / 3);
  const rings: Ring[] = flashed(f.def, f.paint)
    ? [
        [side + 0.42 * f.nose, side + f.nose + 1, "main"],
        [side + 0.24 * f.nose, side + 0.31 * f.nose, "second"],
        [side - 1.25 * u, side - 0.4 * u, "main"],
        [side - 1.55 * u, side - 1.4 * u, "second"],
      ]
    : [];
  const edges = rings
    .flatMap(([a, b]) => [a, b])
    .filter((y) => y > flare && y < side + f.nose);
  const g = new THREE.Group();
  const { door } = f;
  const [d0, d1] = door ? [door.y0 - f.y0, door.y1 - f.y0] : [0, 0];
  const span = door && d0 > flare ? doorSpan(door, f.r) : null;
  const shape = rings.length
    ? [...pts, ...edges.map((y) => new THREE.Vector2(rad(y), y))].sort(
        (a, b) => a.y - b.y,
      )
    : pts;
  const all = span ? cornersAt(shape, f.r, [d0, d1]) : shape;
  const leaves: THREE.Object3D[] = [];
  /** The first mesh of each half: what its door and lamps hang on. */
  const halves: THREE.Object3D[] = [];
  for (const phi of [0, Math.PI]) {
    const at = span ? doorIn(span, phi) : [];
    const cut = at.length
      ? cutLathe(all, 32, phi, Math.PI, { at, y0: d0, y1: d1 })
      : null;
    const geo = cut?.skin ?? new THREE.LatheGeometry(shape, 32, phi, Math.PI);
    // Skin texture tiles every 2 m along the height, like the tanks.
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++)
      uv.setY(i, uv.getY(i) * ((f.y1 - f.y0 + f.nose) / 2));
    // (side by side, not one under another: the flown ship puts together only what hangs straight on a shell)
    const skin = skinOf(geo, rings, opacity);
    const [m] = skin;
    halves.push(m);
    g.add(...skin);
    cut?.pieces.forEach((piece, i) => {
      const [a, b] = [at[i], at[i + 1]];
      // Hinged at the outer edge: where the halves meet, or two leaves do, it opens.
      const alone = at.length === 2;
      const edge = i || (alone && a === phi) ? b : a;
      const { leaf, frame } = fairingLeaf(
        piece,
        rings,
        opacity,
        f.r,
        [d0, d1],
        [a, b],
        edge,
      );
      m.add(leaf, frame);
      leaves.push(leaf);
    });
  }
  g.userData.leaves = leaves;
  const d = partDef(f.def);
  applyPaint(g, d, f.paint, { h: side + f.nose, r: f.r });
  decorateShell(halves, d, side + f.nose, rad);
  g.position.set(f.x, f.y0, f.z);
  return g;
}

/** Interstage shroud: an open white skin cylinder of radius r from y0 to y1 (seen from inside too). */
export function buildShroud(s: CShroud, opacity = 1) {
  const h = s.y1 - s.y0;
  // Painted: a broad ring round its middle and a thin dark one over that.
  const rings: Ring[] = flashed(s.def, s.paint)
    ? [
        [0.24 * h, 0.66 * h, "main"],
        [0.74 * h, 0.82 * h, "second"],
      ]
    : [];
  const ys = [0, ...rings.flatMap(([a, b]) => [a, b]), h];
  const geo = rings.length
    ? new THREE.LatheGeometry(
        ys.map((y) => new THREE.Vector2(s.r, y)),
        32,
      )
    : new THREE.CylinderGeometry(s.r, s.r, h, 32, 1, true).translate(
        0,
        h / 2,
        0,
      );
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const at = geo.attributes.position;
  for (let i = 0; i < uv.count; i++)
    uv.setY(i, rings.length ? at.getY(i) / 2 : uv.getY(i) * (h / 2));
  const [m, ...others] = skinOf(geo, rings, opacity);
  if (others.length) m.add(...others);
  applyPaint(m, partDef(s.def), s.paint, { h, r: s.r });
  m.position.set(s.x, s.y0, s.z);
  return m;
}

/** The canopy cloth's material (gore stripes), shared by every chute. */
export const canopyMaterial = () => mats().canopy;
export { pieceGroups } from "./feedPipes";
/** How a part is turned in the ship. */
export const tiltOf = (p: { pitch: number; rot: number; roll: number }) =>
  new THREE.Quaternion().setFromEuler(
    new THREE.Euler(p.pitch, p.rot, p.roll, "YXZ"),
  );
