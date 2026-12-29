import { SICK, flushOf, illOf, sickOf, unwellOf } from "../crew/warmth";
import { freeObjects } from "./free";
import { SuitTint, UNCANNY } from "./suitTint";
import * as THREE from "three/webgpu";
import { heldAt } from "./stick";
import { PackArms, PackJets, type PackPush } from "./packArms";
import { outOfCabin } from "./fx";
import { SculptedFace } from "./crewFace";
import { LightFace } from "./crewFaceLight";
import type { Speech } from "./speech";
import type { Curl } from "./vr";
import { VrBody } from "./vrBody";
import { suitCloth } from "./grain";
import { FILM, filmed } from "./crewFilm";
import {
  frame,
  lining,
  seal,
  shell,
  strap,
  streak,
  stripe,
  plaster,
  visor,
} from "./crewHelmet";
import { counted, roundBox } from "./merge";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { doseOf, type CrewMember, type Role } from "../crew/roster";
import { glowOf } from "../science/radiation";
import { GEAR, OUTFITS } from "../crew/outfits";
import { modelOf } from "./models";
import { glossy, shineAs } from "./shine";

/**
 * A Nebulin: the body (vrBody.ts, the same one a player has in VR), and on it a head with its antennae and helmet, a
 * backpack and a tail, built from simple solids with a colour per vertex. Origin at the soles, +Y up, +Z ahead. The
 * face is sculpted close by (crewFace.ts), and a light likeness of that elsewhere (crewFaceLight.ts). pose() moves the bones; nothing here knows about physics or where the body is.
 */
export type Mood =
  | "calm"
  | "happy"
  | "panic"
  | "focus"
  | "wow"
  // what the body is going through: unwell (sim/unwell.ts), or pressed by hard g
  | "hot"
  | "cold"
  | "nuked"
  | "ill"
  | "strain";
export type Move =
  | "stand"
  | "walk"
  | "bound"
  | "air"
  | "fly"
  | "ladder"
  | "swim"
  | "tumble"
  | "sit"
  | "rise"
  | "crawl"
  | "chute";
export type Gesture = "wave" | "plant" | "kneel" | "thumb" | "work";
export interface PoseIn {
  move: Move;
  speed: number;
  mood: Mood;
  /** Which way somebody near by is, whom they look at now and then: yaw from straight ahead toward +X. */
  facing?: number;
  /** Their head is held as it is: only their eyes go there. */
  still?: boolean;
  /** What they are saying, for a sculpted face. */
  speech?: Speech;
  /** Jetpack push, body axes; metres climbed; stick (pitch, yaw, roll) and throttle for someone flying the ship. */
  jet?: readonly number[];
  /** The jetpack is on, with their hands on its controls. */ steers?: boolean;
  /** bound: how far through it, 0..1, and 1 more with the other foot ahead. */ hop?: number;
  /** air: there is little weight. */ floats?: boolean;
  /** 0..1: how near the ground is that they come down on. */ lands?: number;
  climb?: number;
  /** rise: how far they have got from lying on their back (0) to standing (1). crawl: from holding a hatch's frame (0) to their hands on the ground before it (1). */ up?: number;
  stick?: readonly [number, number, number];
  throttle?: number;
  /** Sitting: how far their thighs are up and their knees bent, where there is little room (seatLegs.ts). */
  legs?: readonly [number, number];
  /** There is no room over their head: the antennae lie back. */
  low?: boolean;
  /** Where the tool in the right hand points, body axes. */
  aim?: readonly number[];
}

const { SIZE } = VrBody;
/** What is worn was made for a body this much smaller; and how many steps they take for one of that one's. */
const GROWN = 1.25;
const STRIDE = 0.65;
/** How big a head is against the measures it is made with, and its middle over the bottom of its neck there, m. */
const HEAD = 1.14 * SIZE.all;
const SKULL = 0.185;
type Looks = Pick<PoseIn, "mood" | "facing" | "still" | "speech">;
const easeTo = (
  o: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  k: number,
) => {
  const r = o.rotation;
  r.x += (x - r.x) * k;
  r.y += (y - r.y) * k;
  r.z += (z - r.z) * k;
};

/** Something loose: it comes after what pushes them, and swings past it. */
class Loose {
  readonly at = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  constructor(
    private readonly stiff: number,
    private readonly damp: number,
  ) {}
  step(dt: number, to: readonly number[]) {
    const n = Math.min(10, Math.ceil(dt / 0.02));
    const h = Math.min(0.02, dt / n);
    for (let i = 0; i < n; i++) {
      for (const [k, a] of (["x", "y", "z"] as const).entries())
        this.v[a] += (to[k] - this.at[a]) * this.stiff ** 2 * h;
      this.v.multiplyScalar(Math.exp(-2 * this.damp * this.stiff * h));
      this.at.addScaledVector(this.v, h);
    }
  }
}
/** The arm (x, z, elbow) that has its hand round a grip of the jetpack's controls. */
const GRIP = [-0.53, 0.578, -1.345];

/** Heights of the parts of the body, m (size 1). front: how far the eyes are ahead of its middle. */
export const BODY = {
  hip: SIZE.hip,
  neck: SIZE.eye - SKULL * HEAD,
  eye: SIZE.eye,
  front: SIZE.front,
  seat: SIZE.seat,
  /** What a length on the head is here. */
  head: HEAD,
};

interface Suit {
  main: string;
  limb: string;
  trim: string;
  boot: string;
  glove: string | null;
  helmet: string;
  rim: string;
  pack: string;
  belt: string;
}
const SUITS: Record<Role, Suit> = {
  pilot: {
    main: "#ebe7de",
    limb: "#3b6fb0",
    trim: "#e8743a",
    boot: "#3b5f94",
    glove: "#3b6fb0",
    helmet: "#e4e8ee",
    rim: "#b4bcc8",
    pack: "#d9dce0",
    belt: "#6b4a34",
  },
  engineer: {
    main: "#dea82e",
    limb: "#dea82e",
    trim: "#6d6f72",
    boot: "#6a4426",
    glove: "#8a5a30",
    helmet: "#dea82e",
    rim: "#75777a",
    pack: "#d8642e",
    belt: "#4c4238",
  },
  scientist: {
    main: "#eef1f3",
    limb: "#2f9590",
    trim: "#2f9590",
    boot: "#e6e3f4",
    glove: null,
    helmet: "#e9ebf4",
    rim: "#2f9590",
    pack: "#dfe4ee",
    belt: "#4a5058",
  },
  commander: {
    main: "#a82e36",
    limb: "#a82e36",
    trim: "#d9a53c",
    boot: "#54382a",
    glove: null,
    helmet: "#ece3cf",
    rim: "#d9a53c",
    pack: "#e9dfc6",
    belt: "#5e3a28",
  },
  cadet: {
    main: "#eceae4",
    limb: "#eceae4",
    trim: "#9aa2ac",
    boot: "#dcdad4",
    glove: null,
    helmet: "#e6e8ea",
    rim: "#a7afb9",
    pack: "#d5d8dc",
    belt: "#8b929c",
  },
};
export function suitOf(c: CrewMember): Suit {
  const s = { ...SUITS[c.role] };
  if (c.suit) {
    s.limb = c.suit;
    if (c.role === "engineer" || c.role === "commander") s.main = c.suit;
    if (c.role === "pilot" || c.role === "engineer") s.glove = c.suit;
    if (c.role === "engineer") s.helmet = c.suit;
  }
  if (c.trim) {
    s.trim = c.trim;
    if (c.role !== "pilot") s.rim = c.trim;
  }
  // A mod's suit: what it names, over what they have.
  const o = (c.outfit && OUTFITS.get(c.outfit)?.colors) || {};
  for (const [k, to] of [
    ["main", "main"],
    ["limbs", "limb"],
    ["trim", "trim"],
    ["boots", "boot"],
    ["gloves", "glove"],
    ["helmet", "helmet"],
    ["rim", "rim"],
    ["pack", "pack"],
    ["belt", "belt"],
  ] as const) {
    if (o[k]) s[to] = o[k];
  }
  return s;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Collects solids into one mesh, each keeping its own smooth normals. */
class Bake {
  private parts: THREE.BufferGeometry[] = [];
  private cut: THREE.BufferGeometry[] = [];
  /** Solids of these colors are cut from a patterned cloth instead. */
  constructor(private readonly cloth: Cloth | null = null) {}
  add(
    g: THREE.BufferGeometry,
    color: string,
    p: [number, number, number] = [0, 0, 0],
    r: [number, number, number] = [0, 0, 0],
    s: [number, number, number] = [1, 1, 1],
  ) {
    const patterned = this.cloth?.of.has(color);
    // (the cloth is laid on triangle by triangle)
    const f = patterned && g.index ? g.toNonIndexed() : g.clone();
    if (!patterned) counted(f);
    g.dispose();
    f.applyMatrix4(
      new THREE.Matrix4().compose(
        V(...p),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)),
        V(...s),
      ),
    );
    if (patterned) wrapCloth(f, this.cloth!);
    else f.deleteAttribute("uv");
    const n = f.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    f.setAttribute("color", new THREE.BufferAttribute(col, 3));
    (patterned ? this.cut : this.parts).push(f);
    return this;
  }
  box(
    w: number,
    h: number,
    d: number,
    color: string,
    p: [number, number, number],
    r?: [number, number, number],
  ) {
    return this.add(new THREE.BoxGeometry(w, h, d), color, p, r);
  }
  /** A box with its edges rounded off. */
  soft(
    w: number,
    h: number,
    d: number,
    color: string,
    p: [number, number, number],
    round = 0.35,
  ) {
    return this.add(roundBox(w, h, d, 1, Math.min(w, h, d) * round), color, p);
  }
  /** One smooth turned shape through (radius, height) points, squashed front to back by flat. */
  turned(pts: [number, number][], color: string, flat: number) {
    return this.add(
      new THREE.LatheGeometry(
        pts.map(([x, v]) => new THREE.Vector2(x, v)),
        18,
      ),
      color,
      [0, 0, 0],
      [0, 0, 0],
      [1, 1, flat],
    );
  }
  /** A tapered prism from y0 (radius r0) to y1 (r1), squashed front to back by flat. */
  limb(
    r0: number,
    r1: number,
    y0: number,
    y1: number,
    color: string,
    sides = 12,
    flat = 1,
    x = 0,
    z = 0,
  ) {
    return this.add(
      new THREE.CylinderGeometry(r1, r0, y1 - y0, sides, 1),
      color,
      [x, (y0 + y1) / 2, z],
      [0, Math.PI / sides, 0],
      [1, 1, flat],
    );
  }
  mesh(mat: THREE.Material) {
    const of = (parts: THREE.BufferGeometry[], by: THREE.Material) => {
      const m = new THREE.Mesh(mergeGeometries(parts), by);
      for (const p of parts) p.dispose();
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    if (!this.cut.length) {
      const m = of(this.parts, mat);
      this.parts = [];
      return m;
    }
    const m = of(this.cut, this.cloth!.mat);
    if (this.parts.length) m.add(of(this.parts, mat));
    this.parts = [];
    this.cut = [];
    return m;
  }
}

/** An image some of the suit is made of: the colors it goes over, and how big it is. */
interface Cloth {
  of: Set<string>;
  mat: THREE.Material;
  aspect: number;
  size: number;
}
/** Lay the image round a solid's own upright axis, its middle in front, a whole number of times. */
function wrapCloth(g: THREE.BufferGeometry, c: Cloth) {
  g.computeBoundingBox();
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  const b = g.boundingBox!;
  const mx = (b.min.x + b.max.x) / 2;
  const mz = (b.min.z + b.max.z) / 2;
  const times = Math.max(
    1,
    Math.round((Math.PI * (b.max.x - b.min.x)) / (c.size * c.aspect)),
  );
  for (let i = 0; i < p.count; i += 3) {
    const u = [0, 1, 2].map(
      (j) =>
        0.5 +
        Math.atan2(p.getX(i + j) - mx, p.getZ(i + j) - mz) / (2 * Math.PI),
    );
    if (Math.max(...u) - Math.min(...u) > 0.5)
      for (const j of [0, 1, 2]) if (u[j] < 0.5) u[j] += 1; // across the back, where the edges meet
    for (const j of [0, 1, 2]) {
      uv[(i + j) * 2] = 0.5 + (u[j] - 0.5) * times;
      uv[(i + j) * 2 + 1] = p.getY(i + j) / c.size;
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

let haloMap: THREE.CanvasTexture | null = null;
const haloTexture = () => {
  if (haloMap) return haloMap;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,0.55)");
  r.addColorStop(0.5, "rgba(255,255,255,0.18)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return (haloMap = new THREE.CanvasTexture(c));
};
let cloth: THREE.MeshStandardMaterial | null = null;
let glass: THREE.MeshStandardMaterial | null = null;
let glow: THREE.MeshBasicMaterial | null = null;
let shine: THREE.MeshBasicMaterial | null = null;
export const clothMat = () =>
  (cloth ??= new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.04,
  }));
/** Helmets and packs: hard shells, glossy as the ship's paint. */
let hard: THREE.MeshStandardMaterial | null = null;
const hardMat = () => {
  if (!hard) {
    hard = new THREE.MeshStandardMaterial({ vertexColors: true });
    glossy(hard, 0.2, 0.3, false);
  }
  return hard;
};
const glassMat = () =>
  (glass ??= new THREE.MeshStandardMaterial({
    color: 0xbfe4ff,
    transparent: true,
    opacity: 0.05,
    roughness: 0.08,
    metalness: 0,
    depthWrite: false,
  }));
const shineMat = () =>
  (shine ??= new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
const lampMat = () =>
  (glow ??= new THREE.MeshBasicMaterial({ color: 0xfff4d0 }));

const shade = (c: string, k: number) =>
  `#${new THREE.Color(c).multiplyScalar(k).getHexString()}`;

// ---- Hands -----------------------------------------------------------------------------------------
const OPEN = { grip: 0.25, point: 0, thumb: 0.3 };
const FIST = { grip: 0.85, point: 0, thumb: 0.8 };
const BAR: Curl = { grip: 1, point: 0, thumb: 2 };
const HANDLE = Math.PI / 2;
const HOLDS: Partial<Record<Move, Curl>> = {
  sit: FIST,
  ladder: FIST,
  chute: FIST,
};

/** From flat on their back to their feet: hip: its height as a share of standing; the angles as in pose(). */
const RISE = [
  {
    at: 0,
    pitch: -1.5,
    lean: 0,
    hip: 0.26,
    head: 0.1,
    arm: [0.1, 1.1, -0.2],
    leg: [0, 0.2, 0.1],
  },
  {
    at: 0.34,
    pitch: -1.5,
    lean: 0.05,
    hip: 0.26,
    head: 0.35,
    arm: [0.1, 0.9, -0.3],
    leg: [-0.1, 0.15, 0.3],
  },
  {
    at: 0.55,
    pitch: -0.35,
    lean: 0.3,
    hip: 0.28,
    head: 0.1,
    arm: [0.75, 0.35, -0.1],
    leg: [-1.2, 0.2, 0.35],
  },
  {
    at: 0.78,
    pitch: 0.1,
    lean: 0.65,
    hip: 0.5,
    head: -0.25,
    arm: [-0.7, 0.15, -0.3],
    leg: [-1.45, 0.15, 1.9],
  },
  {
    at: 1,
    pitch: 0,
    lean: 0,
    hip: 1,
    head: 0,
    arm: [0.05, 0.26, -0.25],
    leg: [0, 0.04, 0.03],
  },
];
export class CrewModel {
  private was: Move = "stand";
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group(); // turns about the hips
  private readonly reel = new THREE.Group(); // sways from the feet when unwell
  readonly suit: VrBody;
  readonly torso: THREE.Object3D;
  readonly head = new THREE.Group();
  private readonly helmet = new THREE.Group();
  private readonly pack = new THREE.Group();
  /** The jetpack in it: its tanks, nozzles and controls. */
  private readonly jet = new THREE.Group();
  /** The jetpack's hand controllers. */
  readonly controls = new PackArms(0.27);
  private readonly tail: THREE.Group[] = [];
  private readonly antennae: THREE.Group[] = [];
  /** Its flames, once it has been on. */
  jets: PackJets | null = null;
  /** The pack's push as their limbs feel it: some follow at once, some swing after. */
  private readonly quick = new Loose(9, 0.55);
  private readonly slow = new Loose(5, 0.4);
  private readonly lens: THREE.Mesh;
  private readonly mats: THREE.Material[] = [];
  private readonly q = new Map<THREE.Object3D, THREE.Euler>();
  private t = Math.random() * 100;
  private gait = 0;
  private through = 0;
  private bob = 0;
  private nextBlink = 2;
  private glance = 0;
  private tool: THREE.Group | null = null;
  private readonly muzzle = new THREE.Object3D();
  private gesture: { what: Gesture; t: number; len: number } | null = null;

  /** The face for close by, and the one for elsewhere: each made when first asked for (fine). */
  sculpted: SculptedFace | null = null;
  private light: LightFace | null = null;

  /** Its own copies of the materials the crew share (apart). */
  private readonly copies = new Map<THREE.Material, THREE.Material>();
  /** What lights a cabin is set on materials: one seated in it has its own, so those outside stay as they are. */
  apart() {
    for (const x of [clothMat(), hardMat(), glassMat()]) this.copy(x);
    this.group.traverse((o) => {
      // (and a mod's gear, whose materials every copy of it has)
      const { material } = o as THREE.Mesh;
      if (o.userData.shared && material) [material].flat().forEach(this.copy);
      this.mine(o);
    });
  }
  private copy = (x: THREE.Material) => {
    if (!this.copies.has(x)) this.copies.set(x, shineAs(x.clone(), x));
  };
  private mine<T extends THREE.Object3D>(o: T) {
    const m = o as unknown as THREE.Mesh;
    const own = (x: THREE.Material) => this.copies.get(x) ?? x;
    if (m.isMesh)
      m.material = Array.isArray(m.material)
        ? m.material.map(own)
        : own(m.material);
    return o;
  }

  /** closeUp: for a picture; 'live': seen without a helmet, in the cabin. Else seen from outside, with the light face. */
  constructor(
    readonly who: CrewMember,
    private readonly closeUp: boolean | "live" = false,
  ) {
    const suit = suitOf(who);
    const skin = who.skin;
    const glove = suit.glove ?? skin;
    const mat = clothMat();
    const role = who.role;
    const outfit = who.outfit ? OUTFITS.get(who.outfit) : undefined;
    const cloth = outfit?.cloth && {
      mat: suitCloth({
        vertexColors: true,
        map: outfit.cloth.map as THREE.Texture,
        roughness: 0.72,
        metalness: 0.04,
      }),
      aspect: outfit.cloth.aspect,
      size: outfit.cloth.size * GROWN,
    };
    this.group.scale.setScalar(who.size);
    this.body.position.y = BODY.hip;
    this.reel.add(this.body);
    this.group.add(this.reel);
    this.suit = new VrBody(role, { ...suit, glove, bare: !suit.glove }, cloth);
    for (const x of [this.suit.mesh, ...this.suit.hands]) x.castShadow = true;
    this.suit.group.position.y = -BODY.hip;
    this.body.add(this.suit.group);
    this.torso = this.suit.bones.torso;
    /** What is worn on the chest and the back is in the measures it is made with, from the hip up. */
    const y = (v: number) => v - 0.29;

    // Backpack: life support and the jetpack's nozzles.
    const p = new Bake();
    p.soft(0.23, 0.25, 0.1, suit.pack, [0, y(0.455), -0.17]);
    p.soft(0.17, 0.04, 0.085, suit.rim, [0, y(0.595), -0.168]);
    p.box(0.1, 0.09, 0.02, suit.trim, [0, y(0.47), -0.226]);
    // The jetpack's own parts, apart from the life support: its tanks, nozzles and hand controls.
    const q = new Bake();
    for (const s of [-1, 1]) {
      q.limb(
        0.026,
        0.026,
        y(0.35),
        y(0.55),
        suit.rim,
        10,
        1,
        s * 0.125,
        -0.175,
      );
      q.box(0.03, 0.03, 0.03, "#3a3d42", [s * 0.135, y(0.565), -0.175]);
      q.box(0.03, 0.03, 0.03, "#3a3d42", [s * 0.135, y(0.335), -0.175]);
    }
    this.controls.group.position.set(0, 0.24 * SIZE.all, -0.1 * SIZE.all);
    this.controls.group.scale.setScalar(SIZE.all);
    this.torso.add(this.controls.group);
    this.jet.add(q.mesh(hardMat()));
    this.pack.add(p.mesh(hardMat()), this.jet);
    this.pack.scale.setScalar(GROWN);
    this.pack.position.set(0, 0.04, 0.04);
    this.torso.add(this.pack);
    // Head, antennae and face.
    this.head.position.set(0, BODY.neck - SIZE.waist, -0.005 * SIZE.all);
    this.head.scale.setScalar(HEAD);
    const hy = SKULL;
    const h = new Bake();
    h.limb(0.07, 0.08, -0.03, hy - 0.12, skin, 12);
    this.head.add(h.mesh(mat));
    this.fine = !!closeUp;
    const reach = {
      curl: [0.5, 0.75],
      bulb: [0.12, 0.1],
      tall: [0.25, 0.55],
      droop: [0.95, 0.9],
    }[who.antenna];
    const tall = who.antenna === "tall" ? 0.085 : 0.068;
    for (const s of [-1, 1]) {
      let at: THREE.Object3D = this.head;
      for (let i = 0; i < 3; i++) {
        const j = new THREE.Group();
        const b = new Bake();
        if (i < 2)
          b.limb(
            0.017 - i * 0.003,
            0.014 - i * 0.003,
            0,
            tall,
            skin,
            closeUp ? 20 : 8,
          );
        else {
          b.add(
            new THREE.SphereGeometry(
              who.antenna === "bulb" ? 0.03 : 0.025,
              closeUp ? 24 : 10,
              closeUp ? 16 : 7,
            ),
            shade(skin, 1.5),
            [0, 0.012, 0],
          );
        }
        j.add(b.mesh(mat));
        if (i === 0) {
          j.position.set(s * 0.085, hy + 0.195, 0.02);
          j.rotation.z = -s * 0.22;
        } else {
          j.position.y = tall - 0.004;
          j.rotation.z = -s * reach[i - 1];
        }
        this.q.set(j, j.rotation.clone());
        at.add(j);
        at = j;
        this.antennae.push(j);
      }
    }

    // Helmet: a shaped shell with a frame round the face, hinges at the ears and the role's kit; its glass.
    const b = new Bake();
    const fine = closeUp === true ? 3 : 1;
    const mid: [number, number, number] = [0, hy, 0];
    b.add(shell(fine), suit.helmet, mid)
      .add(lining(), "#2a2f37", mid)
      .add(frame(fine), suit.rim, mid)
      .add(seal(fine), "#1d2127", mid);
    if (role === "engineer") b.add(stripe(fine, 0.03, 0.016), suit.rim, mid);
    else if (role !== "scientist")
      b.add(
        stripe(fine, role === "commander" ? 0.034 : 0.026, 0.0035),
        suit.trim,
        mid,
      );
    for (const s of [-1, 1]) {
      // the visor turns on these
      const ear = (
        r0: number,
        r1: number,
        h: number,
        x: number,
        color: string,
      ) =>
        b.add(
          new THREE.CylinderGeometry(r1, r0, h, 16 * fine),
          color,
          [s * x, hy - 0.015, 0.012],
          [0, 0, (-s * Math.PI) / 2],
        );
      ear(0.052, 0.046, 0.02, 0.23, suit.rim);
      ear(0.04, 0.036, 0.012, 0.243, "#1d2127");
      ear(0.032, 0.026, 0.014, 0.252, suit.trim);
    }
    if (role === "pilot") {
      // goggles, pushed up
      for (const s of [-1, 1]) {
        b.add(
          new THREE.CylinderGeometry(0.044, 0.05, 0.03, 16 * fine),
          suit.belt,
          [s * 0.058, hy + 0.186, 0.152],
          [0.86, 0, -s * 0.2],
        ).add(
          new THREE.CylinderGeometry(0.036, 0.036, 0.006, 16 * fine),
          "#7fe0d0",
          [s * 0.0605, hy + 0.197, 0.1625],
          [0.86, 0, -s * 0.2],
        );
      }
      b.add(strap(fine, 0.86, 0.015, 0.005), suit.belt, mid);
    }
    if (role === "scientist") {
      for (const [x, v] of [
        [-0.185, 0.155],
        [-0.215, 0.1],
      ]) {
        b.add(
          new THREE.CylinderGeometry(0.028, 0.028, 0.016, 8 * fine),
          "#8f98a6",
          [x, hy + v, 0.115],
          [Math.PI / 2, 0, 0.2],
        ).add(
          new THREE.CylinderGeometry(0.02, 0.02, 0.02, 8 * fine),
          "#bfe6f5",
          [x, hy + v, 0.117],
          [Math.PI / 2, 0, 0.2],
        );
      }
    }
    if (role === "commander") {
      b.limb(0.006, 0.004, hy, hy + 0.27, suit.rim, 4, 1, -0.262, -0.02);
      b.add(new THREE.IcosahedronGeometry(0.011, 0), suit.trim, [
        -0.262,
        hy + 0.275,
        -0.02,
      ]);
    }
    // A lamp on the side of every helmet (the engineer's is a big one).
    const big = role === "engineer" ? 1.5 : 1;
    b.add(
      new THREE.CylinderGeometry(0.026 * big, 0.03 * big, 0.05, 12 * fine),
      "#5a5d62",
      [0.195, hy + 0.13, 0.06],
      [Math.PI / 2, 0, 0],
    );
    this.lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.023 * big, 12),
      lampMat(),
    );
    this.lens.position.set(0.195, hy + 0.13, 0.0865);
    this.lens.visible = false;
    const dome = new THREE.Mesh(
      closeUp === true ? streak() : visor(fine),
      closeUp === true ? shineMat() : glassMat(),
    ); // in a picture whole glass would only be a glint over an eye
    dome.position.y = hy;
    dome.renderOrder = 2;
    this.helmet.add(b.mesh(hardMat()), this.lens, dome);
    this.head.add(this.helmet);
    this.torso.add(this.head);

    // Tail, out of the back of the suit.
    let at: THREE.Object3D = this.body;
    for (let i = 0; i < 3; i++) {
      const j = new THREE.Group();
      const r = [0.055, 0.04, 0.025, 0.004];
      j.add(new Bake().limb(r[i], r[i + 1], 0, 0.1, skin, 10).mesh(mat));
      if (i === 0) {
        j.position.set(0, 0.02, -0.1);
        j.rotation.x = -2.05;
        j.scale.setScalar(GROWN);
      } else {
        j.position.y = 0.094;
        j.rotation.x = 0.42;
      }
      this.q.set(j, j.rotation.clone());
      at.add(j);
      at = j;
      this.tail.push(j);
    }

    if (outfit?.badge) {
      const { map, aspect } = outfit.badge;
      const m = new THREE.MeshStandardMaterial({
        map: map as THREE.Texture,
        transparent: true,
        roughness: 0.7,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        depthWrite: false,
      });
      this.mats.push(m);
      const patch = (
        h: number,
        to: THREE.Object3D,
        p: [number, number, number],
        rx: number,
        ry: number,
      ) => {
        const k = new THREE.Mesh(
          new THREE.PlaneGeometry(h * Math.min(1.4, aspect), h),
          m,
        );
        k.position.set(...p);
        k.rotation.set(rx, ry, 0, "YXZ");
        to.add(k);
      };
      patch(0.07, this.torso, [0.07, 0.25, 0.122], -0.12, 0.35);
      patch(0.1, this.pack, [0, y(0.47), -0.2375], 0, Math.PI);
    }
    for (const id of who.gear ?? []) {
      const g = GEAR.get(id);
      const o = g && modelOf(g.plugin, g.model);
      if (!g || !o) continue;
      const hold = new THREE.Group();
      o.traverse((x) => {
        x.userData.shared = true;
        x.castShadow = x.receiveShadow = true;
      }); // its shapes are everybody's
      hold.add(o);
      hold.scale.setScalar(g.size);
      hold.rotation.y = g.turn;
      if (g.at === "head") {
        this.head.add(hold);
        this.hats.push({ o: hold, lift: g.lift, size: g.size });
      } else if (g.at === "chest") {
        hold.scale.multiplyScalar(GROWN);
        hold.position.set(0, 0.2, 0.135 + g.lift * GROWN);
        this.torso.add(hold);
      } else {
        hold.position.set(0, y(0.455), -0.222 - g.lift);
        hold.rotation.y += Math.PI;
        this.pack.add(hold);
      }
    }
    this.helmetOn = true;
  }
  /** Worn on the head: on the helmet, or without it on the head itself. */
  private readonly hats: { o: THREE.Group; lift: number; size: number }[] = [];

  /** How high what they wear on the head reaches, standing, at size 1 (0: nothing). */
  get hatTop() {
    let top = 0;
    this.group.updateWorldMatrix(true, true);
    for (const { o } of this.hats) {
      top = Math.max(
        top,
        (new THREE.Box3().setFromObject(o, true).max.y -
          this.group.position.y) /
          this.group.scale.y,
      );
    }
    return top;
  }

  /** Off, the antennae sit down on the head itself. */
  private stuck: THREE.Group | null = null;
  /** Two strips of sticking plaster, crossed, on the brow of the helmet. */
  set plaster(on: boolean) {
    if (!on === !this.stuck) return;
    if (this.stuck) {
      this.stuck.removeFromParent();
      freeObjects(this.stuck);
      this.stuck = null;
      return;
    }
    const b = new Bake();
    b.add(plaster(0.65, 0.17, 0.048, 0.005), "#d8955f");
    b.add(plaster(-0.65, 0.17, 0.048, 0.007), "#d8955f");
    b.add(plaster(-0.65, 0.06, 0.04, 0.009), "#f6e3cb");
    this.stuck = new THREE.Group();
    this.stuck.add(this.mine(b.mesh(hardMat())));
    this.stuck.position.y = SKULL;
    this.helmet.add(this.stuck);
  }
  set helmetOn(on: boolean) {
    this.helmet.visible = on;
    for (const n of [0, 3]) {
      this.antennae[n].position.y = SKULL + (on ? 0.195 : 0.14);
      this.antennae[n].visible = !this.hats.length;
    }
    for (const h of this.hats) {
      const k = on ? 1 : 0.76;
      h.o.scale.setScalar(h.size * k);
      h.o.position.y = SKULL + (0.228 + h.lift) * k;
    }
  } // made to fit the helmet: smaller on a bare head
  /** Where a hand is (0: left, 1: right), in the model's parent's axes. */
  handAt(s: 0 | 1) {
    this.group.updateWorldMatrix(true, true);
    const p = this.suit.bones.arms[s].hand.getWorldPosition(
      new THREE.Vector3(),
    );
    return this.group.parent ? this.group.parent.worldToLocal(p) : p;
  }
  /** The middle of what their right hand holds. */
  heldAt() {
    this.group.updateWorldMatrix(true, true);
    const p = heldAt(this.suit.bones.arms[1].hand);
    return this.group.parent ? this.group.parent.worldToLocal(p) : p;
  }
  /** Seen through their own eyes: no head. */
  set self(on: boolean) {
    this.head.visible = !on;
  }
  get self() {
    return !this.head.visible;
  }
  /** Somebody without a jetpack has the life support on their back and no more. */
  set jetOn(on: boolean) {
    this.jet.visible = on;
  }
  /** Its flames are made, ahead of the first push. */
  readyJets() {
    if (!this.jets) this.jet.add((this.jets = new PackJets()).group);
  }
  /** Each frame, for whoever has the pack on: its jets as it pushes. null: it is off. */
  fire(dt: number, does: PackPush | null) {
    if (!does && !this.jets) return;
    this.readyJets();
    this.group.updateWorldMatrix(true, true);
    this.jets!.update(dt, does);
  }
  set packOn(on: boolean) {
    this.pack.visible = on;
  }
  set lampOn(on: boolean) {
    this.lens.visible = on;
  }
  /** Where the lamp is and which way it shines, world. */
  lamp(pos: THREE.Vector3, dir: THREE.Vector3) {
    this.lens.getWorldPosition(pos);
    dir.set(0, -0.1, 1).transformDirection(this.head.matrixWorld);
  }
  /** The welding tool in the right hand. */
  set toolOn(on: boolean) {
    if (on && !this.tool) {
      this.tool = new THREE.Group();
      this.tool.add(
        new Bake()
          .limb(0.026, 0.034, -0.15, 0.0, "#e9e4d8", 10)
          .limb(0.036, 0.036, -0.06, -0.035, "#f08a24", 10)
          .limb(0.012, 0.022, -0.2, -0.15, "#3a414c", 8)
          .limb(0.02, 0.02, -0.215, -0.2, "#59d2ff", 8)
          .box(0.03, 0.05, 0.055, "#3a414c", [0, -0.02, 0.045])
          .mesh(clothMat()),
      );
      this.tool.children.forEach((o) => this.mine(o));
      this.muzzle.position.y = -0.22;
      this.tool.add(this.muzzle);
      this.tool.position.y = -0.05;
      this.tool.scale.setScalar(GROWN);
      this.suit.bones.arms[1].hand.add(this.tool);
    }
    if (this.tool) this.tool.visible = on;
  }
  get toolOn() {
    return !!this.tool?.visible;
  }
  /** It points where the hand of a player in a headset does (−Z of that, world), however the drawn hand lies round it. */
  aimTool(hand: THREE.Matrix4 | null) {
    if (!hand || !this.tool) return;
    const to = new THREE.Vector3(0, 0, -1)
      .transformDirection(hand)
      .applyQuaternion(
        this.tool.parent!.getWorldQuaternion(new THREE.Quaternion()).invert(),
      );
    this.tool.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to);
  }
  /** Where the tool's beam comes out, world. */
  muzzleAt(to: THREE.Vector3) {
    return this.muzzle.getWorldPosition(to);
  }
  /** Where a strap goes over the left (0) or right (1) shoulder, scene axes. */
  shoulder(side: 0 | 1, to: THREE.Vector3) {
    const p = this.suit.bones.arms[side].top.position;
    return this.torso.localToWorld(to.set(p.x * 0.75, p.y + 0.05, p.z));
  }
  play(what: Gesture) {
    this.gesture = {
      what,
      t: 0,
      len: { wave: 2, plant: 1.8, kneel: 2.6, thumb: 1.8, work: 2.6 }[what],
    };
  }
  /** Footfalls so far: odd ones are the left (+X) boot's. */
  get steps() {
    return Math.floor(this.gait / Math.PI + 0.5);
  }
  get busy() {
    return !!this.gesture;
  }
  /** For test scripts (window.game). */
  get triangles() {
    let n = 0;
    this.group.traverseVisible((o) => {
      const g = (o as THREE.Mesh).geometry;
      if (g) n += (g.index?.count ?? g.attributes.position.count) / 3;
    });
    return n;
  }

  /** Which of the two faces is seen: the sculpted one, or the light one. */
  set fine(on: boolean) {
    let face = on ? this.sculpted : this.light;
    if (!face) {
      if (on) {
        this.sculpted = new SculptedFace(this.who, this.closeUp !== true);
        this.sculpted.group.scale.setScalar(this.closeUp === true ? 1.1 : 1); // (a helmet is roomy)
        face = this.sculpted;
      } else face = this.light = new LightFace(this.who);
      face.group.position.y = SKULL - 0.004;
      this.head.add(face.group);
    }
    if (this.sculpted) this.sculpted.group.visible = on;
    if (this.light) this.light.group.visible = !on;
  }
  get fine() {
    return !!this.sculpted?.group.visible;
  }

  /** Ease the bones toward what they're doing. dt 0: straight there. */
  /** Their color from what they have taken: a soft halo too, for radiation and suit heat. */
  private halo: THREE.Sprite | null = null;
  /** Unwell, they walk funny: swaying from side to side and hunched, worse with the stage. */
  private stagger(t: number) {
    const u = this.closeUp === true ? 0 : unwellOf(this.who.id);
    this.reel.rotation.set(
      u * (0.05 + 0.02 * Math.sin(t * 1.3)),
      0,
      u * 0.07 * Math.sin(t * 2.3),
    );
  }
  private readonly tint = new SuitTint();
  /**
   * The color of what ails them, at least this strong; on one's own body an unnatural glow. False: they are well,
   * and it is left as it was. A headset's body, which isn't posed, is given this alone.
   */
  ail(atLeast = 0) {
    const s = sickOf(this.who.id);
    if (!s) return false;
    this.tint.apply(
      this.group,
      SICK[s.why].hex,
      Math.max(atLeast, s.stage / 3),
      this.mats,
      this.self ? UNCANNY : undefined,
    );
    return true;
  }
  /** Back in their own colors. */
  well() {
    this.tint.apply(this.group, 0, 0, this.mats);
  }
  private aura() {
    const rad = glowOf(doseOf(this.who.id));
    const hot = flushOf(this.who.id);
    const ill = illOf(this.who.id);
    const g = this.closeUp === true ? 0 : Math.max(rad, hot);
    // Their surfaces take the color of what has made them unwell, else of the worst of it.
    const worst = this.closeUp === true ? 0 : Math.max(g, ill);
    if (this.closeUp === true || !this.ail(worst)) {
      const { hot: red, nuked, ill: purple } = SICK;
      const by = worst === hot ? red : worst === rad ? nuked : purple;
      this.tint.apply(this.group, by.hex, worst, this.mats);
    }
    if (!g && !this.halo) return;
    if (!this.halo) {
      this.halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: haloTexture(),
          color: 0x6dff8c,
          blending: THREE.AdditiveBlending,
          transparent: true,
          depthWrite: false,
        }),
      );
      this.halo.position.y = 0.9;
      this.halo.renderOrder = 5;
      this.mats.push(this.halo.material);
      this.group.add(this.halo);
    }
    this.halo.material.color.setHex(hot > rad ? 0xff5236 : 0x6dff8c);
    this.halo.visible = g > 0;
    this.halo.material.opacity = 0.3 * g;
    this.halo.scale.setScalar(1.2 + 1.3 * g);
  }
  pose(dt: number, i: PoseIn) {
    this.aura();
    this.t += dt;
    const t = this.t;
    this.stagger(t);
    const k = dt > 0 ? 1 - Math.exp(-dt * 11) : 1;
    const { sin, cos, PI, max, min } = Math;
    // Where each joint wants to be: arm (x, z, elbow), leg (x, z, knee), by side; left first.
    const A = [
      [0.05, 0.26, -0.25],
      [0.05, 0.26, -0.25],
    ];
    const L = [
      [0, 0.04, 0.03],
      [0, 0.04, 0.03],
    ];
    let lean = 0;
    let pitch = 0;
    let roll = 0;
    let bob = 0;
    let hx = 0;
    const hy = this.glance * 0.35;
    let sway = 1;
    const breathe = sin(t * 1.7) * 0.02;
    for (const l of [this.quick, this.slow]) l.step(dt, i.jet ?? [0, 0, 0]);
    switch (i.move) {
      case "stand":
        A[0][1] += breathe;
        A[1][1] += breathe;
        hx = breathe;
        break;
      case "walk": {
        const run = min(1, max(0, (i.speed - 2.6) / 1.6)); // (a brisk walk is still a walk)
        const amp = min(1, i.speed / 1.4) * (0.55 + 0.6 * run);
        // Faster, the strides get longer more than quicker: the legs don't blur.
        this.gait +=
          min(i.speed * (6.4 - 2.6 * run), 13 + 5 * run) * dt * STRIDE;
        const g = this.gait;
        for (const s of [0, 1]) {
          const w = g + s * PI;
          L[s] = [
            -sin(w) * amp,
            0.02,
            max(0, cos(w)) * (0.8 + 0.7 * run) * amp + 0.08,
          ];
          A[s] = [sin(w) * amp * 1.05, 0.2 + 0.1 * run, -0.3 - 1.1 * run];
        }
        lean = 0.05 + 0.2 * run;
        bob = Math.abs(sin(g)) * 0.025 * amp;
        roll = sin(g) * 0.05;
        sway = 2;
        break;
      }
      case "bound": {
        // Off one foot, a long float, and down on the other.
        const at = i.hop ?? 0;
        const u = at % 1;
        const ahead = at >= 1 ? 1 : 0;
        if (u < this.through) this.gait = (Math.floor(this.gait / PI) + 1) * PI;
        this.through = u;
        const open = sin(u * PI);
        for (const s of [0, 1]) {
          const front = s === ahead;
          L[s] = front
            ? [-0.25 - 0.7 * open, 0.06, 0.25 + 0.75 * open * (1 - u)]
            : [0.45 - 0.75 * u, 0.06, 0.2 + 0.75 * u];
          A[s] = [front ? 0.55 * open : -0.75 * open, 0.4 + 0.25 * open, -0.7];
        }
        lean = 0.24;
        bob = -0.05 * (1 - open);
        roll = (ahead ? -1 : 1) * 0.06 * open;
        sway = 1.5;
        break;
      }
      case "air":
        if (i.floats) {
          // Little weight: they come down slowly, arms out and rowing for balance, and reach for the ground.
          const down = i.lands ?? 0;
          for (const s of [0, 1]) {
            const w = sin(t * 2.2 + s * PI);
            A[s] = [-0.35 + w * 0.35, 1.05 + 0.15 * w, -0.45];
            L[s] = [
              -0.35 + (s ? 0.35 : -0.15) * (1 - down) + w * 0.12 * (1 - down),
              0.14,
              0.55 - 0.2 * down,
            ];
          }
          lean = 0.1;
          hx = 0.25 * down;
          sway = 1.3;
          break;
        }
        A[0] = [-0.3, 1.15, -0.4];
        A[1] = [-0.3, 1.15, -0.4];
        L[0] = [-0.55, 0.1, 0.8];
        L[1] = [0.1, 0.1, 0.5];
        break;
      case "chute":
        A[0] = [-2.75, 0.3, -0.3];
        A[1] = [-2.75, 0.3, -0.3];
        L[0] = [-0.15 + sin(t) * 0.1, 0.06, 0.2];
        L[1] = [-0.15 - sin(t) * 0.1, 0.06, 0.2];
        hx = -0.15;
        break;
      case "fly": {
        const j = i.jet ?? [0, 0, 0];
        if (i.steers) {
          // Leaning into it, legs trailing; to stop, feet first; to land, feet down.
          const f = this.slow.at;
          const q = this.quick.at;
          const down = i.lands ?? 0;
          for (const s of [0, 1]) {
            const m = s ? -1 : 1;
            A[s] = [
              GRIP[0] - q.z * 0.07,
              GRIP[1] + m * q.x * 0.05,
              GRIP[2] + q.y * 0.08,
            ];
            const top =
              -0.42 +
              f.z * 0.75 +
              max(0, f.y) * 0.32 +
              sin(t * 0.7 + s * 2.4) * 0.05 +
              s * 0.1;
            const knee =
              0.85 -
              max(0, f.y) * 0.6 +
              max(0, -f.y) * 0.5 -
              max(0, -f.z) * 0.45 +
              s * 0.18;
            L[s] = [
              top + (-0.3 - top) * down,
              0.07 - m * f.x * 0.28 + 0.06 * down,
              knee + (0.42 - knee) * down,
            ];
          }
          lean = f.z * 0.2;
          pitch = f.z * 0.16;
          roll = -f.x * 0.2;
          hx = 0.2 * down - (lean + pitch) * 0.8;
          sway = 1.5;
          break;
        }
        for (const s of [0, 1]) {
          A[s] = [
            -0.35 + sin(t * 0.8 + s * 2) * 0.12 - j[2] * 0.3,
            0.55 + sin(t * 0.6 + s) * 0.08,
            -0.75,
          ];
          L[s] = [
            -0.25 + sin(t * 0.7 + s * 2.4) * 0.12 + j[2] * 0.45,
            0.1,
            0.5 + sin(t * 0.5 + s) * 0.1,
          ];
        }
        lean = j[2] * 0.22;
        roll = -j[0] * 0.15;
        break;
      }
      case "ladder": {
        const c = (i.climb ?? 0) * 9;
        for (const s of [0, 1]) {
          const w = sin(c + s * PI);
          A[s] = [-2.2 - w * 0.4, 0.06, -0.5 + w * 0.35];
          L[s] = [-0.75 - w * 0.45, 0.1, 1.0 + w * 0.45];
        }
        lean = 0.06;
        hx = -0.12;
        break;
      }
      case "swim": {
        const f = i.speed > 0.2 ? 4 : 1.6;
        for (const s of [0, 1]) {
          A[s] = [-1.2 + sin(t * f + s * PI) * 0.6, 0.9, -0.5];
          L[s] = [sin(t * f * 1.4 + s * PI) * 0.4, 0.12, 0.35];
        }
        lean = i.speed > 0.2 ? 0.75 : 0.1;
        bob = sin(t * 1.3) * 0.03;
        hx = -lean * 0.7;
        break;
      }
      case "tumble":
        for (const s of [0, 1]) {
          A[s] = [-1.6 + sin(t * 9 + s * 2) * 1, 1.2, -0.6];
          L[s] = [-0.6 + sin(t * 8 + s * 3) * 0.7, 0.3, 0.9];
        }
        sway = 4;
        break;
      case "rise": {
        const u = i.up ?? 0;
        const n = RISE.findIndex((x) => x.at >= u);
        const b = RISE[max(1, n)];
        const a = RISE[max(1, n) - 1];
        const f = min(1, max(0, (u - a.at) / (b.at - a.at)));
        const e = f * f * (3 - 2 * f);
        const m = (x: number, y: number) => x + (y - x) * e;
        pitch = m(a.pitch, b.pitch);
        lean = m(a.lean, b.lean);
        bob = (m(a.hip, b.hip) - 1) * (BODY.hip / GROWN);
        hx = m(a.head, b.head);
        for (const s of [0, 1]) {
          A[s] = a.arm.map((x, j) => m(x, b.arm[j]));
          L[s] = a.leg.map((x, j) => m(x, b.leg[j]));
        }
        // One hand and one foot first.
        const odd = sin(min(1, max(0, (u - 0.45) / 0.55)) * PI) * 0.35;
        A[0][0] -= odd;
        L[1][0] += odd * 0.8;
        sway = 2;
        break;
      }
      case "crawl": {
        const u = i.up ?? 0;
        const w = sin(t * 7) * 0.18;
        for (const s of [0, 1]) {
          const d = s ? w : -w;
          A[s] = [-2.5 + 0.75 * u + d, 0.35 - 0.1 * u, -0.5 + 0.4 * u];
          L[s] = [-0.2 - d, 0.05, 0.4 + d];
        }
        hx = -1;
        break;
      }
      case "sit": {
        const st = i.stick ?? [0, 0, 0];
        const [top, knee] = i.legs ?? [-1.5, 1.45];
        for (const s of [0, 1]) {
          A[s] = [-0.25, 0.1, -1.15];
          L[s] = [top, 0.1, knee];
        }
        A[1] = [-0.25 - st[0] * 0.14, 0.1 - st[1] * 0.12, -1.15 - st[0] * 0.1]; // the right hand on the stick
        A[0] = [-0.15 - (i.throttle ?? 0) * 0.3, 0.12, -1.15]; // the left on the throttle
        break;
      }
    }
    if (this.gesture) {
      const g = this.gesture;
      const u = (g.t += dt) / g.len;
      const e = min(1, min(u, 1 - u) * 5);
      const set = (a: number[], to: number[]) => {
        for (let n = 0; n < 3; n++) a[n] += (to[n] - a[n]) * e;
      };
      if (g.what === "wave") set(A[1], [-2.6, 0.5 + sin(g.t * 11) * 0.3, -0.5]);
      if (g.what === "thumb") set(A[0], [-1.25, 0.15, -1.1]);
      if (g.what === "plant") {
        const d = sin(min(1, u * 1.6) * PI) * 0.5;
        set(A[0], [-1.5 + d, -0.15, -0.3]);
        set(A[1], [-1.5 + d, -0.15, -0.3]);
        lean += 0.22 * e;
      }
      if (g.what === "kneel") {
        set(L[0], [-1.45, 0.1, 1.5]);
        set(L[1], [0.05, 0.05, 1.6]);
        bob -= 0.125 * e;
        lean += 0.45 * e;
        set(A[1], [-0.75 + sin(g.t * 6) * 0.15, 0, -0.35]);
        hx += 0.2 * e;
      }
      if (g.what === "work") {
        set(A[0], [-1.4 + sin(g.t * 9) * 0.12, 0, -0.6]);
        set(A[1], [-1.5 - sin(g.t * 9) * 0.12, 0, -0.5]);
      }
      if (u >= 1) this.gesture = null;
    }
    if (i.aim) {
      // straight at what it is pointed at, in the body's own axes
      const [x, y, z] = i.aim;
      const side = Math.atan2(x, Math.max(0.15, Math.hypot(y, z)));
      A[1] = [-Math.atan2(z, -y), Math.max(-0.5, Math.min(1.4, -side)), 0];
    }
    const ease = (o: THREE.Object3D, x: number, y: number, z: number) =>
      easeTo(o, x, y, z, k);
    const flies = i.move === "sit" && !!i.stick;
    const steers = i.move === "fly" && !!i.steers;
    const holds = (s: number) =>
      s
        ? flies || (steers && !i.aim && !this.gesture)
        : steers && !this.gesture;
    this.suit.bones.arms.forEach((a, s) => {
      const side = s ? -1 : 1;
      ease(a.top, A[s][0], 0, side * A[s][1]);
      ease(a.fore, A[s][2], 0, 0);
      ease(a.hand, 0, holds(s) ? (s ? HANDLE : -HANDLE) : 0, 0); // (thumb up, round the stick)
    });
    this.suit.bones.legs.forEach((l, s) => {
      ease(l.top, L[s][0], 0, (s ? -1 : 1) * L[s][1]);
      ease(l.shin, L[s][2], 0, 0);
    });
    for (const s of [0, 1] as const)
      this.suit.hand(
        s,
        holds(s) ? BAR : (HOLDS[i.move] ?? OPEN),
        dt || undefined,
      );
    ease(this.torso, lean, 0, 0);
    // (thrown down, they lie there at once)
    if (i.move === "rise" && this.was !== "rise") {
      this.bob = bob;
      this.body.rotation.x = pitch;
    }
    this.was = i.move;
    ease(this.body, pitch, 0, roll);
    if (this.closeUp !== "live") ease(this.head, hx, hy, 0);
    this.bob += (bob - this.bob) * k;
    this.body.position.y = BODY.hip + this.bob * GROWN;
    this.antennae.forEach((a, n) => {
      const r = this.q.get(a)!;
      a.rotation.x =
        sin(t * 2.3 * sway + n) * 0.05 * sway -
        lean * 0.4 -
        (i.low && n % 3 === 0 ? 1.25 : 0);
      a.rotation.z = r.z + sin(t * 1.9 * sway + n * 1.7) * 0.04 * sway;
    });
    this.tail.forEach((a, n) => {
      const r = this.q.get(a)!;
      a.rotation.x = r.x + sin(t * 1.5 - n) * 0.05;
      a.rotation.z = sin(t * 2.1 * sway - n * 0.8) * 0.13;
    });
    this.look(dt, i, hx);
  }
  /** Only their face goes on: somebody else moves the body. */
  watch(dt: number, i: Looks) {
    this.t += dt;
    this.look(dt, i);
  }
  /** The face, and how the head is held. hx: nodded so far. */
  private look(dt: number, i: Looks, hx = 0) {
    const { t } = this;
    const { max, min } = Math;
    if (t > this.nextBlink + 0.13) {
      this.nextBlink = t + 1.5 + Math.random() * 4;
      this.glance = Math.random() < 0.5 ? 0 : Math.random() < 0.5 ? -1 : 1;
    }
    if (!this.fine) this.light?.show(i.mood, t > this.nextBlink, this.glance);
    else if (this.sculpted && this.closeUp !== true && this.head.visible) {
      const u = (t / (FILM.frames / FILM.rate) / 1.6) % 1;
      const { face, head, smile } = filmed(this.who, i.mood, u, 1);
      // When something comes over them they share it: a look at whoever is watching.
      const meet =
        i.facing !== undefined && i.mood !== "panic" && i.mood !== "focus"
          ? max(smile, i.speech?.talking ?? 0)
          : 0;
      const turn = i.facing ?? 0;
      const said = i.speech?.of(this.who);
      const far = i.still ? 0 : max(-1.2, min(1.2, turn));
      face.x += (max(-1.5, min(1.5, (turn - far) * 2.4)) - face.x) * meet;
      face.y *= 1 - meet;
      if (said) Object.assign(face, said);
      this.sculpted.ease(dt, face, face);
      if (!i.still && this.closeUp)
        easeTo(
          this.head,
          hx + head[0] * (1 - meet),
          head[1] + (far - head[1]) * meet,
          head[2],
          dt > 0 ? 1 - Math.exp(-dt * 11) : 1,
        );
    }
  }

  /** For a film that goes round (u: 0..1): standing, the head turned so, everything back where it was at the end. */
  filmPose(u: number, head: [number, number, number]) {
    const t = u * Math.PI * 2;
    this.pose(0, { move: "stand", speed: 0, mood: "calm" });
    this.head.rotation.set(...head);
    this.torso.rotation.x = Math.sin(t) * 0.012;
    this.antennae.forEach((a, n) => {
      const r = this.q.get(a)!;
      a.rotation.x = Math.sin(t * 2 + n) * 0.06 - head[0] * 0.5;
      a.rotation.z = r.z + Math.sin(t * 2 + n * 1.7) * 0.05 - head[1] * 0.25;
    });
  }

  dispose() {
    for (const x of this.copies.values()) x.dispose();
    this.group.removeFromParent();
    this.jets?.dispose();
    this.group.traverse((o) => {
      if (!o.userData.shared) (o as THREE.Mesh).geometry?.dispose();
    });
    for (const m of this.mats) m.dispose();
    this.light?.dispose();
    this.suit.dispose();
    this.sculpted?.dispose();
  }
}

/**
 * The personal parachute, above the shoulders: a canopy and its lines. Scales with how far it is open. (Neither shows
 * inside the cabin one sits in, as a ship's own: one who comes down by it onto a hull lays it through the wall.)
 */
export function crewCanopy(color: string): THREE.Group {
  const g = new THREE.Group();
  const n = 10;
  const geo = new THREE.SphereGeometry(
    1.7,
    n,
    3,
    0,
    Math.PI * 2,
    0,
    1.15,
  ).toNonIndexed();
  const cnt = geo.attributes.position.count;
  const col = new Float32Array(cnt * 3);
  const pos = geo.attributes.position;
  const c = new THREE.Color();
  for (let i = 0; i < cnt; i += 3) {
    let x = 0;
    let z = 0;
    for (let j = 0; j < 3; j++) {
      x += pos.getX(i + j);
      z += pos.getZ(i + j);
    }
    c.set(
      Math.floor(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * n) % 2
        ? color
        : "#f4f1ea",
    );
    for (let j = 0; j < 3; j++) col.set([c.r, c.g, c.b], (i + j) * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const top = new THREE.Mesh(
    geo,
    outOfCabin(
      new THREE.MeshStandardNodeMaterial({
        vertexColors: true,
        roughness: 0.8,
        side: THREE.DoubleSide,
      }),
    ),
  );
  top.position.y = 1.2;
  top.castShadow = true;
  const pts: THREE.Vector3[] = [];
  const r = 1.7 * Math.sin(1.15);
  const y = 1.2 + 1.7 * Math.cos(1.15);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push(
      V(Math.cos(a) * r, y, Math.sin(a) * r),
      V(Math.sign(Math.cos(a)) * 0.1, 0, 0), // (hangFrom puts it where the shoulder is)
    );
  }
  g.add(
    top,
    new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      outOfCabin(new THREE.LineBasicNodeMaterial({ color: 0xe8e4da })),
    ),
  );
  for (const o of g.children) o.userData.own = true; // materials of its own
  return g;
}

/** Half of a canopy's lines to each shoulder (scene axes). The canopy stands where it is drawn, turned as they are. */
export function hangFrom(
  canopy: THREE.Group,
  left: THREE.Vector3,
  right: THREE.Vector3,
) {
  canopy.updateMatrixWorld(true);
  const [l, r] = [left, right].map((p) => canopy.worldToLocal(p.clone()));
  const lines = canopy.children[1] as THREE.LineSegments;
  const pos = lines.geometry.attributes.position;
  for (let i = 0; i < pos.count; i += 2) {
    const p = pos.getX(i) > 0 ? l : r;
    pos.setXYZ(i + 1, p.x, p.y, p.z);
  }
  pos.needsUpdate = true;
}

/** s a canopy is still to be seen once it is down: it falls in behind them, lies there, then goes. */
export const CANOPY_DOWN = 3.5;
/**
 * The canopy t s after it came down (0: still flying): over and down behind them, flat on the ground, and at the end
 * drawn in to nothing. Call after hangFrom, which sets the lines' other ends; shoulders: how high over the ground
 * those are, m.
 */
export function layCanopy(canopy: THREE.Group, t: number, shoulders: number) {
  const k = Math.min(1, t / 1.6) ** 1.5; // slowly at first, as air leaves it
  const left = Math.min(1, (CANOPY_DOWN - t) / 0.5);
  const [top, lines] = canopy.children as [THREE.Mesh, THREE.LineSegments];
  const flat = 1 - 0.9 * k;
  const skirt = 1.7 * Math.cos(1.15); // over the dome's own middle
  top.scale.set((1 + 0.15 * k) * left, flat, (1 + 0.15 * k) * left);
  top.position.set(
    0,
    1.2 + skirt + (0.08 - shoulders - 1.2 - skirt) * k - skirt * flat,
    -2.4 * Math.sin((k * Math.PI) / 2),
  );
  top.rotation.x = -1.1 * Math.sin(k * Math.PI); // one side goes over first
  top.updateMatrix();
  const pos = lines.geometry.attributes.position;
  const p = new THREE.Vector3();
  const r = 1.7 * Math.sin(1.15);
  for (let i = 0; i < pos.count; i += 2) {
    const a = (i / pos.count) * Math.PI * 2;
    p.set(Math.cos(a) * r, skirt, Math.sin(a) * r).applyMatrix4(top.matrix);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  pos.needsUpdate = true;
}

/** A planted flag, 1.2 m: base at the origin, flying along +X. */
export function buildFlag(color: string): THREE.Group {
  const c = document.createElement("canvas");
  c.width = 192;
  c.height = 128;
  const x = c.getContext("2d")!;
  x.fillStyle = "#f4f1ea";
  x.fillRect(0, 0, 192, 128);
  x.fillStyle = color;
  x.fillRect(0, 0, 192, 26);
  x.fillRect(0, 102, 192, 26);
  x.fillStyle = "#1d2a44";
  x.beginPath();
  x.arc(96, 64, 27, 0, 7);
  x.fill();
  x.strokeStyle = color;
  x.lineWidth = 6;
  x.beginPath();
  x.ellipse(96, 64, 43, 12, -0.35, 0, 7);
  x.stroke();
  x.fillStyle = "#fff";
  x.beginPath();
  x.moveTo(96, 44);
  x.lineTo(105, 78);
  x.lineTo(96, 72);
  x.lineTo(87, 78);
  x.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const cloth = new THREE.PlaneGeometry(0.54, 0.36, 8, 1);
  const p = cloth.attributes.position;
  for (let i = 0; i < p.count; i++)
    p.setZ(i, Math.sin((p.getX(i) + 0.27) * 13) * 0.03);
  cloth.computeVertexNormals();
  const g = new THREE.Group();
  const f = new THREE.Mesh(
    cloth,
    new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.85,
      side: THREE.DoubleSide,
    }),
  );
  f.position.set(0.28, 1.0, 0);
  f.castShadow = true;
  f.userData.own = true; // its material; the pole's is everyone's
  const pole = new Bake()
    .limb(0.011, 0.011, -0.3, 1.2, "#c9ced6", 6)
    .limb(0.03, 0.012, -0.05, 0.05, "#8a9099", 6)
    .box(0.56, 0.012, 0.012, "#c9ced6", [0.28, 1.185, 0])
    .mesh(clothMat());
  g.add(f, pole);
  return g;
}

/** The plaque a base is founded with: a tilted plate with its name, and a mast with a beacon that blinks (userData.lamp). Base at the origin, read from +Z. */
export function buildPlaque(color: string, text: string): THREE.Group {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 320;
  const x = c.getContext("2d")!;
  const lines = text.split("\n");
  x.fillStyle = "#c9a767";
  x.fillRect(0, 0, 512, 320);
  x.strokeStyle = "#5b4522";
  x.lineWidth = 8;
  x.strokeRect(18, 18, 476, 284);
  x.fillStyle = "#3a2b14";
  x.textAlign = "center";
  x.textBaseline = "middle";
  lines.forEach((l, i) => {
    const big = i === 0;
    x.font = `${big ? 700 : 500} ${big ? 58 : 34}px system-ui, sans-serif`;
    x.fillText(l, 256, 84 + i * 57 - (big ? 4 : 0), 440);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const g = new THREE.Group();
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(0.56, 0.35),
    new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.45,
      metalness: 0.35,
    }),
  );
  plate.position.set(0, 0.62, 0.062);
  plate.rotation.x = -0.62;
  plate.userData.own = true;
  const body = new Bake()
    .box(0.6, 0.39, 0.03, "#6d5a36", [0, 0.605, 0.04], [-0.62, 0, 0])
    .box(0.16, 0.6, 0.12, "#8a9099", [0, 0.28, -0.02])
    .box(0.5, 0.06, 0.4, "#5f666f", [0, 0.02, 0])
    .limb(0.014, 0.014, 0, 1.7, "#c9ced6", 6, 1, 0.22, -0.14)
    .limb(0.045, 0.045, 1.55, 1.62, color, 10, 1, 0.22, -0.14)
    .mesh(clothMat());
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xffc46b }),
  );
  lamp.position.set(0.22, 1.74, -0.14);
  lamp.userData.own = true;
  lamp.material.color.multiplyScalar(4);
  body.castShadow = true;
  g.add(plate, body, lamp);
  g.userData.lamp = lamp;
  return g;
}
