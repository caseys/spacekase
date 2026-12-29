import * as THREE from "three/webgpu";
import type { CrewMember } from "../crew/roster";
import {
  CALM,
  EYE,
  egg,
  type Expression,
  gauss,
  lidsOf,
  mouth,
  sheet,
  SPARKS,
  skinAt,
  skinOf,
  type Tints,
  tintsOf,
  toward,
} from "./crewSkin";
import { SKIN_CURVE, SkinMaterial } from "./sharedLights";

/**
 * A Nebulin's head up close: one sculpted skin with sockets, cheeks, nose and lips, real eyeballs under lids that
 * close over them, brows, teeth and a tongue. Working the skin out for an expression takes some ms, so each is kept.
 * Pictures (editor/thumbs.ts) go from one to the next with set(); in the cabin ease() moves a coarser head between
 * two or three of them. Its shape is in crewSkin.ts; from afar crewFaceLight.ts takes its place.
 */
const { abs, sin, cos, exp, max, min, PI, sqrt } = Math;

/** Looking straight down the pole of a ball whose pole is the pupil: round it u, outward v. */
function iris(color: string): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const cv = document.createElement("canvas");
  const g = cv.getContext("2d")!;
  const c = new THREE.Color(color);
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  const tone = (l: number, s = 0) =>
    `hsl(${hsl.h * 360} ${min(95, max(30, hsl.s * 100 + s))}% ${l}%)`;
  cv.width = w;
  cv.height = h;
  const at = (ang: number) => (ang / PI) * h;
  const pupil = 0.3;
  const edge = 0.62;
  const white = g.createLinearGradient(0, at(edge), 0, at(1.5));
  white.addColorStop(0, "#f3f1f4");
  white.addColorStop(0.4, "#fffdfb");
  white.addColorStop(1, "#f2c9c9");
  g.fillStyle = white;
  g.fillRect(0, 0, w, h);
  const ring = g.createLinearGradient(0, at(pupil), 0, at(edge));
  ring.addColorStop(0, tone(24));
  ring.addColorStop(0.35, tone(44, 12));
  ring.addColorStop(0.75, tone(50, 18));
  ring.addColorStop(0.9, tone(24));
  ring.addColorStop(1, tone(11));
  g.fillStyle = ring;
  g.fillRect(0, 0, w, at(edge));
  let n = 7;
  const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 190; i++) {
    // fibres
    const u = rnd() * w;
    const a0 = pupil + rnd() * 0.06;
    const a1 = pupil + 0.1 + rnd() * 0.17;
    g.strokeStyle = tone(rnd() < 0.65 ? 64 + rnd() * 14 : 20, 15);
    g.globalAlpha = 0.3 + rnd() * 0.35;
    g.lineWidth = 1 + rnd() * 2.5;
    g.beginPath();
    g.moveTo(u, at(a0));
    g.lineTo(u + (rnd() - 0.5) * 8, at(a1));
    g.stroke();
  }
  g.globalAlpha = 1;
  const soft = g.createLinearGradient(0, at(pupil - 0.02), 0, at(pupil + 0.05));
  soft.addColorStop(0, "#07060c");
  soft.addColorStop(1, "rgba(7,6,12,0)");
  g.fillStyle = soft;
  g.fillRect(0, 0, w, at(pupil + 0.05));
  const limb = g.createLinearGradient(0, at(edge - 0.02), 0, at(edge + 0.05));
  limb.addColorStop(0, tone(12));
  limb.addColorStop(1, "rgba(240,238,242,0)");
  g.fillStyle = limb;
  g.fillRect(0, at(edge - 0.02), w, at(0.07));
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** What the skin's shape depends on. */
const shapeKey = (x: Expression) =>
  [x.smile, x.open, x.smirk, x.brow, x.knit].map((n) => n.toFixed(3)).join();

/** What the eyes, brows and teeth depend on: all of it. */
const FEATURES = Object.keys(CALM) as (keyof Expression)[];

/** 1/m: how fast the normal turns where skin lets the light through least (the skull) and most (nose tip, lips). */
const FLAT = 7;
const TIGHT = 80;
/** How tightly each point of a skin N by M curves, 0..1: by how far its normal turns on the way to its neighbors. */
function curvatureOf(p: Float32Array, n: Float32Array, N: number, M: number) {
  const W = N + 1;
  const out = new Float32Array(W * (M + 1));
  const apart = (a: Float32Array, i: number, j: number) =>
    Math.hypot(a[i] - a[j], a[i + 1] - a[j + 1], a[i + 2] - a[j + 2]);
  for (let v = 0; v < out.length; v++) {
    const i = v % W;
    let sum = 0;
    let count = 0;
    for (const to of [i > 0 ? v - 1 : -1, i < N ? v + 1 : -1, v - W, v + W]) {
      if (to < 0 || to >= out.length) continue;
      const d = apart(p, v * 3, to * 3);
      if (d < 1e-5) continue; // (points that lie on each other, at the ends of the sheet)
      sum += apart(n, v * 3, to * 3) / d;
      count++;
    }
    out[v] = count ? min(1, max(0, (sum / count - FLAT) / (TIGHT - FLAT))) : 0;
  }
  return out;
}

export class SculptedFace {
  readonly group = new THREE.Group();
  private readonly n: number;
  private readonly m: number;
  private readonly skin: THREE.BufferGeometry;
  private readonly eyes: {
    ball: THREE.Object3D;
    upper: THREE.BufferGeometry;
    lower: THREE.BufferGeometry;
    lash: THREE.BufferGeometry;
    side: number;
  }[] = [];
  private readonly brows: THREE.BufferGeometry[] = [];
  private readonly teeth = sheet(28, 6);
  private readonly tongue: THREE.Mesh;
  private readonly used: { dispose(): void }[] = [];
  private readonly tints: Tints;
  /** Shapes the skin has had: [positions, normals, colors]. */
  private readonly had = new Map<
    string,
    [Float32Array, Float32Array, Float32Array]
  >();
  private now: Expression = { ...CALM };
  /** What the eyes, brows and teeth were last laid out for. */
  private laid: Expression | null = null;
  private shape = "";
  private left = 0;

  /** live: coarser, for ease(). */
  constructor(
    private readonly who: CrewMember,
    live = false,
  ) {
    [this.n, this.m] = live ? [124, 116] : [208, 190];
    this.skin = sheet(this.n, this.m, true);
    this.skin.setAttribute(
      "normal",
      new THREE.BufferAttribute(
        new Float32Array(this.skin.attributes.position.count * 3),
        3,
      ),
    );
    const tints = (this.tints = tintsOf(who));
    const { skin: base, at, l } = tints;
    const keep = <T extends { dispose(): void }>(x: T) => {
      this.used.push(x);
      return x;
    };
    const skinMat = keep(
      new SkinMaterial({ vertexColors: true, roughness: 0.52 }, base),
    );
    const plain = keep(
      new SkinMaterial(
        { color: base, roughness: 0.5, side: THREE.DoubleSide },
        base,
      ),
    );
    const lidMat = keep(plain.clone());
    lidMat.color.lerp(tints.deep, 0.22); // the upper lids, in the brow's shade
    const dark = keep(
      new THREE.MeshStandardMaterial({
        color: at(0, 1, l * 0.16),
        roughness: 0.7,
      }),
    );
    const hair = keep(
      new THREE.MeshStandardMaterial({
        color: at(0, 1.05, l * 0.3),
        roughness: 1,
      }),
    );
    const bone = keep(
      new THREE.MeshStandardMaterial({
        color: 0xfffaf0,
        emissive: 0x6a6660,
        roughness: 0.25,
        side: THREE.DoubleSide,
      }),
    );
    const wet = keep(
      new THREE.MeshStandardMaterial({ color: 0xe0607a, roughness: 0.35 }),
    );
    const map = keep(iris(who.eyes));
    const ballMat = keep(
      new THREE.MeshPhysicalMaterial({
        map,
        roughness: 0.22,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
      }),
    );
    const spark = keep(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
      }),
    );
    const face = new THREE.Mesh(this.skin, skinMat);
    face.frustumCulled = false;
    this.group.add(face, new THREE.Mesh(this.teeth, bone));
    this.tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), wet);
    this.group.add(this.tongue);
    const round = new THREE.SphereGeometry(EYE.r, 48, 32).rotateX(PI / 2); // its pole ahead, along +Z
    for (const side of [1, -1]) {
      const eye = new THREE.Group();
      const ball = new THREE.Group();
      const b = new THREE.Mesh(round, ballMat);
      toward(side * EYE.a, EYE.e, EYE.in, eye.position);
      eye.rotation.y = side * 0.2;
      eye.scale.set(1, 1.14, 1);
      ball.add(b);
      eye.add(ball);
      for (const [x, y, size] of SPARKS) {
        // the light in them, which stays put as they turn
        const s = new THREE.Mesh(
          new THREE.CircleGeometry(size * EYE.r, 20),
          spark,
        );
        toward(x - side * 0.2, y, EYE.r * 1.012, s.position);
        s.lookAt(s.position.clone().multiplyScalar(2));
        eye.add(s);
      }
      const upper = sheet(26, 10);
      const lower = sheet(26, 8);
      const lash = sheet(26, 8);
      eye.add(
        new THREE.Mesh(upper, lidMat),
        new THREE.Mesh(lower, plain),
        new THREE.Mesh(lash, dark),
      );
      this.eyes.push({ ball, upper, lower, lash, side });
      const brow = sheet(18, 8);
      this.brows.push(brow);
      this.group.add(eye, new THREE.Mesh(brow, hair));
    }
    this.set(CALM);
    // (from the calm shape, once: it hardly moves with what the face does)
    const [calm, facing] = this.skinFor(CALM);
    this.skin.setAttribute(
      "curvature",
      new THREE.BufferAttribute(curvatureOf(calm, facing, this.n, this.m), 1),
    );
    skinMat.curvature = SKIN_CURVE.sheet;
  }

  set(x: Expression) {
    this.skinAs(this.skinFor(x));
    this.features(x);
    this.now = { ...x };
    this.left = 0;
  }
  /** Some way toward an expression, as time passes. at: the one the skin goes to, of a few; the rest follows x closely. */
  ease(dt: number, at: Expression, x: Expression) {
    const key = shapeKey(at);
    const n = this.now;
    const k = 1 - exp(-dt * 13);
    for (const f of [
      "smile",
      "open",
      "squint",
      "brow",
      "knit",
      "smirk",
    ] as const)
      n[f] += (x[f] - n[f]) * k;
    n.x = x.x;
    n.y = x.y;
    n.lids = x.lids;
    if (key !== this.shape) {
      this.shape = key;
      this.left = 0.5;
    }
    if (this.left > 0) {
      const to = this.skinFor(at);
      this.left -= dt;
      if (this.left <= 0) this.skinAs(to);
      else {
        ["position", "normal", "color"].forEach((name, i) => {
          const b = this.skin.attributes[name] as THREE.BufferAttribute;
          const a = b.array;
          const t = to[i];
          for (let j = 0; j < a.length; j++) a[j] += (t[j] - a[j]) * k;
          b.needsUpdate = true;
        });
      }
    }
    this.features(n);
  }
  private skinAs(to: Float32Array[]) {
    ["position", "normal", "color"].forEach((name, i) => {
      const b = this.skin.attributes[name] as THREE.BufferAttribute;
      b.copyArray(to[i]);
      b.needsUpdate = true;
    });
  }

  /** The skin for an expression: where its points are, which way they face, their colors. */
  private skinFor(x: Expression) {
    const key = shapeKey(x);
    const was = this.had.get(key);
    const N = this.n;
    const M = this.m;
    if (was) return was;
    const all = skinOf(this.tints, x, N, M);
    this.had.set(key, all);
    return all;
  }

  /** Eyes, lids, brows, teeth and tongue. */
  private features(x: Expression) {
    // Laying them out takes a while, and a calm face keeps still. (Next to what is drawn, so that small steps add up.)
    const was = this.laid;
    if (was && FEATURES.every((f) => abs(x[f] - was[f]) < 1e-4)) return;
    this.laid = { ...x };
    const v = new THREE.Vector3();
    const { top, bottom, tilt, thick } = lidsOf(this.who, x);
    const R = EYE.r * 1.05;
    const lid = (u: number, w: number, r: number, to: THREE.Vector3) =>
      to.set(sin(u) * r, cos(u) * sin(w) * r, cos(u) * cos(w) * r);
    for (const { ball, upper, lower, lash, side } of this.eyes) {
      ball.rotation.set(-x.y * 0.3, x.x * 0.42 - side * 0.12, 0);
      const edge = (u: number) =>
        top - side * (tilt + x.knit * 0.16) * -sin(u) * min(1, x.lids);
      const lay = (
        g: THREE.BufferGeometry,
        n: number,
        m: number,
        f: (u: number, j: number) => void,
      ) => {
        const q = g.attributes.position as THREE.BufferAttribute;
        for (let j = 0, i = 0; j <= m; j++) {
          for (let t = 0; t <= n; t++, i++) {
            f(((t / n) * 2 - 1) * 1.54, j / m);
            q.setXYZ(i, v.x, v.y, v.z);
          }
        }
        q.needsUpdate = true;
        g.computeVertexNormals();
        g.computeBoundingSphere();
      };
      lay(upper, 26, 10, (u, j) =>
        lid(u, edge(u) + (2.2 - edge(u)) * j, R + 0.0016 * gauss(j, 0.12), v),
      );
      lay(lower, 26, 8, (u, j) =>
        lid(u, -2.2 + (bottom + 2.2) * j, R + 0.0014 * gauss(1 - j, 0.15), v),
      );
      lay(lash, 26, 8, (u, j) => {
        const b = j * 2 * PI;
        const r = thick * (0.35 + 0.65 * cos(u * 0.95));
        lid(u, edge(u) + (sin(b) * r) / R, R + 0.0012 + cos(b) * r, v);
      });
    }
    this.brows.forEach((g, n) => {
      const side = n ? -1 : 1;
      const q = g.attributes.position as THREE.BufferAttribute;
      const strong =
        this.who.role === "engineer" || this.who.role === "commander"
          ? 1.45
          : 1;
      const out = new THREE.Vector3();
      for (let j = 0, i = 0; j <= 8; j++) {
        for (let t = 0; t <= 18; t++, i++) {
          const f = t / 18;
          const s = 0.17 + 0.47 * f;
          const e =
            0.395 +
            0.09 * x.brow -
            0.26 * x.knit * (0.42 - s) +
            0.06 * sin(f * PI) -
            0.02 * f;
          const a = side * s;
          const b = (j / 8) * 2 * PI;
          const r =
            strong *
            0.0088 *
            sqrt(max(0, 1 - (2 * f - 1) ** 6)) *
            (1.1 - 0.5 * f);
          toward(
            a,
            e + (side * sin(b) * r * 1.15) / 0.17,
            skinAt(x, a, e).r + 0.002 + cos(b) * r * 0.75,
            out,
          );
          q.setXYZ(i, out.x, out.y, out.z);
        }
      }
      q.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    });

    // Teeth hang a little below the upper lip, and the tongue lies behind the lower one.
    const q = this.teeth.attributes.position as THREE.BufferAttribute;
    const mid = mouth(x, 0, 0);
    for (let j = 0, i = 0; j <= 6; j++) {
      for (let t = 0; t <= 28; t++, i++) {
        const a = ((t / 28) * 2 - 1) * mid.W * 0.95;
        const lipE = mouth(x, a, 0).up;
        const e = lipE + 0.05 - (j / 6) * (0.05 + min(0.12, 0.3 * x.open));
        toward(a, e, egg(a, e) + 0.004 - 0.004 * (j / 6) ** 4, v);
        q.setXYZ(i, v.x, v.y, v.z);
      }
    }
    q.needsUpdate = true;
    this.teeth.computeVertexNormals();
    this.tongue.visible = x.open > 0.25;
    toward(0, mid.down + 0.035, 0.134, this.tongue.position);
    this.tongue.scale.set(
      0.03 + 0.012 * max(0, x.smile),
      0.014 + 0.01 * x.open,
      0.03,
    );
  }

  dispose() {
    for (const u of this.used) u.dispose();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }
}
