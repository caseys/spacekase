import * as THREE from "three/webgpu";
import {
  cameraPosition,
  dot,
  float,
  mix,
  normalWorld,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  vertexColor,
  vec3,
} from "three/tsl";
import { BODIES } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import voragoPicture from "../ui/vorago.webp";
import { surfaceHeight } from "../terrain/height";
import type { MapNow, Spot } from "./cockpitMap";
import { GroundMark } from "./groundMark";
import { paletteOf } from "./worldColors";
import { FONT } from "./vrPanel";

/** Light added to what is behind it: black is nothing. */
export const LIGHT = {
  transparent: true,
  depthWrite: false,
  toneMapped: false,
  blending: THREE.AdditiveBlending,
};
/** A black hole, one across from the middle to the edge of its light: a picture, to be turned to the eye. */
export function holePicture() {
  const map = new THREE.TextureLoader().load(voragoPicture);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.MeshBasicMaterial({ map, depthTest: false, ...LIGHT }),
  );
  mesh.renderOrder = 1;
  return mesh;
}
/** Half of it across, m. */
export const REACH = 0.55;
type Rgb = [number, number, number];
const rgb = (c: string): Rgb => new THREE.Color(c).toArray() as unknown as Rgb;
const LINES: Record<MapNow["lines"][number]["kind"], [Rgb, number]> = {
  way: [rgb("#6fd0ff"), 0.0018],
  plan: [rgb("#ffb03a"), 0.0025],
  aimed: [rgb("#8ff0b0"), 0.0015],
  orbit: [rgb("#5d7896"), 0.0011],
  auto: [rgb("#7f94a8"), 0.0009],
};

/** Every line of the map as thin tubes, in one drawing. Dots of a line past the map's edge are left out. */
class Tubes {
  readonly mesh: THREE.Mesh;
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];
  constructor(middle: ReturnType<typeof uniform>) {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true });
    m.toneMapped = false;
    m.colorNode = vertexColor();
    m.opacityNode = smoothstep(
      float(REACH * 0.8),
      float(REACH),
      positionWorld.sub(middle as never).length(),
    ).oneMinus();
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
    this.mesh.frustumCulled = false;
  }
  line(pts: THREE.Vector3[], c: Rgb, r: number) {
    const SIDES = 5;
    const near = pts.map((p) => p.length() < REACH * 2.2);
    const [a, u, w] = [0, 0, 0].map(() => new THREE.Vector3());
    let last = -1;
    pts.forEach((p, i) => {
      if (!near[i] && !near[i - 1] && !near[i + 1]) {
        last = -1;
        return;
      }
      a.subVectors(
        pts[Math.min(pts.length - 1, i + 1)],
        pts[Math.max(0, i - 1)],
      ).normalize();
      u.set(0, 1, 0);
      if (Math.abs(a.y) > 0.95) u.set(1, 0, 0);
      w.crossVectors(a, u).normalize();
      u.crossVectors(w, a);
      const at = this.pos.length / 3;
      for (let s = 0; s < SIDES; s++) {
        const g = (s / SIDES) * 2 * Math.PI;
        const [x, y] = [Math.cos(g) * r, Math.sin(g) * r];
        this.pos.push(
          p.x + w.x * x + u.x * y,
          p.y + w.y * x + u.y * y,
          p.z + w.z * x + u.z * y,
        );
        this.col.push(...c);
        if (last < 0) continue;
        const t = (s + 1) % SIDES;
        this.idx.push(last + s, at + s, last + t, last + t, at + s, at + t);
      }
      last = at;
    });
  }
  done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.pos.length = this.col.length = this.idx.length = 0;
  }
}

/** A world's ground from afar, north up, longitude 0 in the middle: worked out some rows at a time. */
export class Ground {
  static readonly W = 768;
  readonly tex: THREE.CanvasTexture;
  private row = 0;
  private readonly h: Float32Array;
  private readonly c = document.createElement("canvas");
  constructor(readonly body: number) {
    this.c.width = Ground.W;
    this.c.height = Ground.W / 2;
    this.h = new Float32Array(Ground.W * (Ground.W / 2));
    const g = this.c.getContext("2d")!;
    g.fillStyle = `#${new THREE.Color(paletteOf(BODIES[body]).light).getHexString()}`;
    g.fillRect(0, 0, Ground.W, Ground.W / 2);
    this.tex = new THREE.CanvasTexture(this.c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.wrapS = THREE.RepeatWrapping;
    this.tex.anisotropy = 4;
  }
  work(ms: number) {
    const { W } = Ground;
    const H = W / 2;
    const B = BODIES[this.body];
    if (this.row >= H || B.look === "gas" || B.look === "star") return;
    for (const t0 = performance.now(); performance.now() - t0 < ms;) {
      if (this.row >= H) break;
      const lat = (0.5 - (this.row + 0.5) / H) * Math.PI;
      for (let i = 0; i < W; i++) {
        const lon = ((i + 0.5) / W - 0.5) * 2 * Math.PI;
        const d: Vec3 = [
          Math.cos(lat) * Math.cos(lon),
          Math.sin(lat),
          -Math.cos(lat) * Math.sin(lon),
        ];
        this.h[this.row * W + i] = surfaceHeight(this.body, d, B.radius);
      }
      this.row++;
    }
    if (this.row >= H) this.paint();
  }
  private paint() {
    const { W } = Ground;
    const H = W / 2;
    const B = BODIES[this.body];
    const g = this.c.getContext("2d")!;
    const im = g.createImageData(W, H);
    const terra = B.look === "terra";
    const p = paletteOf(B);
    const hex = (n: number): Rgb => [n >> 16, (n >> 8) & 255, n & 255];
    const ramp: Rgb[] = terra
      ? [
          [52, 96, 58],
          [98, 116, 66],
          [146, 128, 92],
          [222, 226, 230],
        ]
      : [hex(p.dark), hex(p.dark), hex(p.light), hex(p.light)];
    const some = [...this.h].filter((h) => !B.ocean || h > 0);
    some.sort((a, b) => a - b);
    const lo = some[Math.floor(some.length * 0.02)] ?? 0;
    const hi = some[Math.floor(some.length * 0.985)] ?? 1;
    const step = (2 * Math.PI * B.radius) / W;
    for (let j = 0; j < H; j++) {
      const lat = Math.abs(0.5 - (j + 0.5) / H) * 180;
      for (let i = 0; i < W; i++) {
        const o = j * W + i;
        const h = this.h[o];
        let c: Rgb;
        if (B.ocean && h <= 0) {
          const f = Math.min(1, -h / 3500);
          c = [30 - 16 * f, 92 - 46 * f, 134 - 48 * f];
        } else {
          const f = Math.max(0, Math.min(2.999, ((h - lo) / (hi - lo)) * 3));
          const a = Math.floor(f);
          const west = this.h[j * W + ((i + W - 1) % W)];
          const north = this.h[Math.max(0, j - 1) * W + i];
          const l = 1 - ((h - west + (h - north)) / step) * 9;
          const lit = Math.max(0.6, Math.min(1.4, l));
          c = ramp[a].map(
            (v, q) => (v + (ramp[a + 1][q] - v) * (f - a)) * lit,
          ) as Rgb;
          if (terra && lat < 32 && lat > 14)
            c = c.map((v, q) => v + ([196, 164, 108][q] - v) * 0.45) as Rgb;
        }
        const ice = terra ? Math.max(0, Math.min(1, (lat - 66) / 7)) : 0;
        im.data.set(
          [...c.map((v, q) => v + ([236, 242, 247][q] - v) * ice), 255],
          o * 4,
        );
      }
    }
    g.putImageData(im, 0, 0);
    this.tex.needsUpdate = true;
  }
}

/** A few words that hang in the map, always turned to the eye. */
export class Tag {
  readonly mesh: THREE.Mesh;
  private readonly tex: THREE.CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private was = "";
  private static readonly facing = new THREE.Matrix4();
  constructor() {
    const c = document.createElement("canvas");
    c.width = 384;
    c.height = 72;
    this.g = c.getContext("2d")!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.224, 0.042).translate(0, 0.03, 0),
      new THREE.MeshBasicMaterial({
        map: this.tex,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      }),
    );
    this.mesh.renderOrder = 3;
  }
  say(text: string, color: string) {
    if (this.was === text + color) return;
    this.was = text + color;
    const { g } = this;
    g.clearRect(0, 0, 384, 72);
    g.font = `600 44px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineWidth = 9;
    g.lineJoin = "round";
    g.strokeStyle = "rgba(4,8,14,.85)";
    g.strokeText(text, 192, 36, 372);
    g.fillStyle = color;
    g.fillText(text, 192, 36, 372);
    this.tex.needsUpdate = true;
  }
  /** Over a place, upright and to the eye, however the table leans; as large to the eye wherever it is. */
  hang(
    p: THREE.Vector3,
    up: number,
    look: THREE.Vector3,
    upright: THREE.Vector3,
  ) {
    this.mesh.visible = true;
    this.mesh.position.copy(p).setY(p.y + up);
    this.mesh.scale.setScalar(Math.max(0.8, look.distanceTo(p) / 0.75));
    this.mesh.quaternion
      .setFromRotationMatrix(Tag.facing.lookAt(look, p, upright))
      .normalize();
  }
}
/** The eyes (head: world), and which way is up, in the axes of a table that leans. */
export function lookAt(table: THREE.Object3D, head: THREE.Vector3) {
  table.updateWorldMatrix(true, false);
  return {
    look: table.worldToLocal(head.clone()),
    upright: new THREE.Vector3(0, 1, 0).transformDirection(
      table.matrixWorld.clone().invert(),
    ),
  };
}

/** The burn that is shaped: where (m, from the middle world), and which way its three axes go. */
export interface MapBurn {
  at: Vec3;
  axes: { way: Vec3; color: string; dv: number }[];
}
/** What the map is looked at with: the middle, m from its middle world; how large, m a metre; and how it is turned. */
export interface MapEye {
  mid: Vec3;
  k: number;
  turn: THREE.Quaternion;
}
/** How a world is turned: from its own axes to the reference frame. */
export type Turned = (body: number) => THREE.Quaternion;
/** An arm of the burn's handles: which axis, and which way. */
export interface Arm {
  axis: number;
  sign: 1 | -1;
}
const COLORS: Record<Spot["kind"], string> = {
  me: "#ffffff",
  ship: "#c9d6e6",
  mark: "#8ff0b0",
  hit: "#ff6b55",
  site: "#c9d6e6",
  burn: "#ffb03a",
  body: "#c9d6e6",
};
/** Round a ship that flies by itself: open at one side. */
const loop = () =>
  new THREE.Mesh(
    new THREE.TorusGeometry(0.012, 0.0011, 6, 24, 5.2),
    new THREE.MeshBasicMaterial({ toneMapped: false }),
  );
/** The handles, m: how long they are when nothing pulls at them. */
const LONG = 0.075;
const SHORT = 0.05;

/**
 * The map in a headset: worlds and paths as a model over a round table of glass. What is on it is the cockpit's own chart
 * (MapNow, main.ts), with the third axis it hasn't got there. The lines are made anew now and then (build); in between, all
 * is only moved (place), so that turning and zooming cost next to nothing.
 */
export class VrMap {
  readonly group = new THREE.Group();
  /** What is over the table, without the table itself. */
  readonly inside = new THREE.Group();
  private readonly space = new THREE.Group();
  private readonly middle = uniform(new THREE.Vector3());
  private readonly sun = uniform(new THREE.Vector3(1, 0, 0));
  private readonly tubes = new Tubes(this.middle);
  private readonly globes = new Map<
    string,
    { mesh: THREE.Mesh; ground: Ground | null }
  >();
  private readonly tags: Tag[] = [];
  private readonly dots: THREE.Mesh[] = [];
  private readonly loops: ReturnType<typeof loop>[] = [];
  /** The light round a black hole. */
  private glow: THREE.Mesh | null = null;
  private readonly handles = new THREE.Group();
  private readonly hint: THREE.Mesh;
  private now: MapNow | null = null;
  /** The eyes, in the table's axes, and the world in the middle there: what is behind it can't be seen. */
  private readonly eyes = new THREE.Vector3();
  private readonly ball0 = { at: new THREE.Vector3(), r: 0 };
  private made: { mid: Vec3; k: number } = { mid: [0, 0, 0], k: 1 };
  /** The ring round the place on the ground aimed at. */
  private readonly ring: GroundMark;

  constructor(ringColor: string) {
    this.ring = new GroundMark(ringColor);
    (this.ring.mesh.material as THREE.Material).toneMapped = false; // (as the dots)
    const glass = new THREE.MeshBasicMaterial({
      color: 0x6fd0ff,
      transparent: true,
      opacity: 0.045,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const faint = glass.clone();
    faint.opacity = 0.14;
    const flat = (a: number, b: number, m: THREE.Material) =>
      new THREE.Mesh(new THREE.RingGeometry(a, b, 96).rotateX(-Math.PI / 2), m);
    const metal = new THREE.MeshStandardMaterial({
      color: 0x323a44,
      roughness: 0.4,
      metalness: 0.7,
    });
    this.hint = this.ball("#ffffff");
    this.hint.visible = false;
    this.group.add(
      new THREE.Mesh(
        new THREE.TorusGeometry(REACH + 0.008, 0.008, 10, 96).rotateX(
          Math.PI / 2,
        ),
        metal,
      ),
      this.inside,
      this.hint,
    );
    this.inside.add(
      flat(0.001, REACH, glass),
      ...[1, 2].map((i) =>
        flat((REACH * i) / 3 - 0.0006, (REACH * i) / 3, faint),
      ),
      this.space,
      this.handles,
      this.ring.mesh,
    );
    this.space.add(this.tubes.mesh);
  }
  private ball(color: string) {
    return new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({ color, toneMapped: false }),
    );
  }

  private globe(key: string, body: number | null, color: string) {
    let g = this.globes.get(key);
    if (g) return g;
    const m = new THREE.MeshBasicNodeMaterial();
    m.toneMapped = false;
    const ground = body === null ? null : new Ground(body);
    const base = ground
      ? texture(ground.tex).rgb
      : vec3(...new THREE.Color(color).toArray());
    const star = body !== null && BODIES[body].look === "star";
    const day = star
      ? float(1)
      : smoothstep(-0.12, 0.35, dot(normalWorld, this.sun));
    const air = body !== null && BODIES[body].atmosphere ? 1 : 0;
    const edge = float(1)
      .sub(
        dot(normalWorld, cameraPosition.sub(positionWorld).normalize()).abs(),
      )
      .pow(3);
    m.colorNode = mix(base.mul(0.16), base.mul(1.05), day).add(
      vec3(0.25, 0.55, 1)
        .mul(edge)
        .mul(air * 0.9)
        .mul(day.mul(0.85).add(0.15)),
    );
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), m);
    g = { mesh, ground };
    this.globes.set(key, g);
    this.inside.add(mesh);
    return g;
  }

  /** The lines, as things are now. */
  build(m: MapNow, eye: MapEye) {
    this.now = m;
    this.made = { mid: eye.mid, k: eye.k };
    const [a, b, c] = eye.mid;
    const at = ([x, y, z]: Vec3) =>
      new THREE.Vector3(x - a, y - b, z - c).multiplyScalar(eye.k);
    for (const l of m.lines) {
      const pts = l.pts.map(at);
      if (l.kind !== "auto") this.tubes.line(pts, ...LINES[l.kind]);
      else
        for (let k = 0; k < pts.length; k += 9)
          for (const [from, to] of [
            [k, k + 5],
            [k + 6, k + 8],
          ])
            this.tubes.line(pts.slice(from, to), ...LINES.auto); // a long dash, a short one
    }
    this.tubes.done();
  }
  /** The lines were made for a view too different from this one. */
  far(eye: MapEye) {
    const r = eye.k / this.made.k;
    return r < 0.75 || r > 1.35 || this.shift(eye).length() > REACH * 0.8;
  }
  private shift(eye: MapEye) {
    const { mid } = this.made;
    return new THREE.Vector3(
      ...(mid.map((x, i) => x - eye.mid[i]) as Vec3),
    ).multiplyScalar(eye.k);
  }
  /** Where a place of the map is over the table, in the table's axes. */
  at(v: Vec3, eye: MapEye) {
    return new THREE.Vector3(...(v.map((x, i) => x - eye.mid[i]) as Vec3))
      .multiplyScalar(eye.k)
      .applyQuaternion(eye.turn);
  }
  /** Launch sites are on the near side of their world only, and only where it is large enough for them. */
  shows(s: Pick<Spot, "kind">, p: THREE.Vector3) {
    if (p.length() > REACH) return false;
    if (s.kind !== "site") return true;
    const { at, r } = this.ball0;
    return r > 0.04 && p.clone().sub(at).dot(this.eyes.clone().sub(p)) > 0;
  }
  /** Something the beam or a hand is at, and would take (null: nothing). In the table's axes. */
  point(p: THREE.Vector3 | null, size = 0.012) {
    this.hint.visible = !!p;
    if (p) this.hint.position.copy(p);
    this.hint.scale.setScalar(size);
  }

  /** Each frame. head: the eyes, world. */
  place(
    eye: MapEye,
    central: { id: number; radius: number; color: string },
    burn: MapBurn | null,
    pulled: (Arm & { by: number }) | null,
    turned: Turned,
    head: THREE.Vector3,
    /** The place on the ground aimed at (planet-fixed, unit length), and how small its ring may be, m of the world. */
    aimed: { body: number; at: Vec3; least: number } | null,
  ) {
    const m = this.now;
    if (!m) return;
    const { look, upright } = lookAt(this.group, head);
    this.middle.value.setFromMatrixPosition(this.group.matrixWorld);
    this.space.quaternion.copy(eye.turn);
    this.space.scale.setScalar(eye.k / this.made.k);
    this.space.position.copy(this.shift(eye)).applyQuaternion(eye.turn);
    if (m.sun)
      this.sun.value
        .set(...m.sun)
        .applyQuaternion(eye.turn)
        .transformDirection(this.group.matrixWorld);
    for (const g of this.globes.values()) g.mesh.visible = false;
    if (this.glow) this.glow.visible = false;
    const globe = (id: number, p: THREE.Vector3, r: number, color: string) => {
      const size = Math.max(0.007, r * eye.k);
      if (BODIES[id].hole) {
        if (!this.glow) this.inside.add((this.glow = holePicture()));
        const { glow } = this;
        glow.visible = true;
        glow.position.copy(p);
        glow.scale.setScalar(size * 3.6);
        glow.quaternion.setFromRotationMatrix(
          new THREE.Matrix4().lookAt(look, p, upright),
        );
        color = "#000000";
      }
      const large = size > 0.02 && !BODIES[id].hole;
      const g = this.globe(`${id} ${large}`, large ? id : null, color);
      g.mesh.visible = true;
      g.mesh.position.copy(p);
      g.mesh.scale.setScalar(size);
      g.mesh.quaternion.copy(eye.turn).multiply(turned(id));
      g.ground?.work(3);
      return size;
    };
    const mid = this.at([0, 0, 0], eye);
    this.eyes.copy(look);
    this.ball0.at.copy(mid);
    this.ball0.r = central.radius * eye.k;
    this.ring.hide();
    const named: THREE.Vector3[] = [];
    if (mid.length() < REACH + central.radius * eye.k)
      globe(central.id, mid, central.radius, central.color);
    if (aimed?.body === central.id) {
      const turn = eye.turn.clone().multiply(turned(central.id));
      const p = new THREE.Vector3(...aimed.at)
        .applyQuaternion(turn)
        .multiplyScalar(this.ball0.r)
        .add(mid);
      if (this.shows({ kind: "site" }, p))
        this.ring.onBall(
          aimed.at,
          mid,
          this.ball0.r,
          turn,
          aimed.least * eye.k,
          look.distanceTo(p),
        );
    }

    let n = 0;
    let d = 0;
    let loops = 0;
    for (const s of m.spots) {
      const p = this.at(s.at, eye);
      if (!this.shows(s, p)) continue;
      const color = s.aimed ? "#8ff0b0" : s.color || COLORS[s.kind];
      let up = 0;
      if (s.body !== undefined) up = globe(s.body, p, s.radius ?? 0, s.color);
      else if (s.kind !== "burn" || !burn) {
        const o = (this.dots[d++] ??= this.ball("#ffffff"));
        if (!o.parent) this.inside.add(o);
        (o.material as THREE.MeshBasicMaterial).color.set(color);
        o.position.copy(p);
        o.scale.setScalar(s.kind === "me" ? 0.0095 : 0.006);
        o.visible = true;
        if (s.auto) {
          const l = (this.loops[loops++] ??= loop());
          if (!l.parent) this.inside.add(l);
          l.material.color.set(color);
          l.position.copy(p);
          l.quaternion.setFromRotationMatrix(
            new THREE.Matrix4().lookAt(look, p, upright),
          );
          l.visible = true;
        }
      }
      if (!s.name) continue;
      if (s.kind === "site") {
        // (there may be many close together: the mark is there, its name only where there is room)
        if (!s.aimed && named.some((q) => q.distanceTo(p) < 0.045)) continue;
        named.push(p);
      }
      const t = (this.tags[n++] ??= new Tag());
      if (!t.mesh.parent) this.inside.add(t.mesh);
      t.say(s.name, s.body === undefined ? color : COLORS.body);
      t.hang(p, up, look, upright);
    }
    for (const t of this.tags.slice(n)) t.mesh.visible = false;
    for (const o of this.dots.slice(d)) o.visible = false;
    for (const l of this.loops.slice(loops)) l.visible = false;
    this.shape(burn, eye, pulled);
  }
  /** The burn's handles: a ball on the path, and an arm to pull at for each way it can push. */
  private shape(
    burn: MapBurn | null,
    eye: MapEye,
    pulled: (Arm & { by: number }) | null,
  ) {
    const p = burn && this.at(burn.at, eye);
    this.handles.visible = !!p && p.length() < REACH;
    if (!burn || !p) return;
    if (!this.handles.children.length) {
      const knot = this.ball("#ffb03a");
      knot.scale.setScalar(0.013);
      this.handles.add(knot);
      for (const { color } of burn.axes)
        for (const s of [1, -1]) {
          const m = new THREE.MeshBasicMaterial({ color, toneMapped: false });
          const arm = new THREE.Object3D();
          arm.add(
            new THREE.Mesh(
              new THREE.CylinderGeometry(0.0022, 0.0022, 1, 8).translate(
                0,
                0.5,
                0,
              ),
              m,
            ),
            new THREE.Mesh(
              s > 0
                ? new THREE.ConeGeometry(0.012, 0.028, 18)
                : new THREE.SphereGeometry(0.0085, 14, 10),
              m,
            ),
          );
          this.handles.add(arm);
        }
    }
    this.handles.position.copy(p);
    const up = new THREE.Vector3(0, 1, 0);
    burn.axes.forEach((a, axis) =>
      ([1, -1] as const).forEach((sign, j) => {
        const arm = this.handles.children[1 + axis * 2 + j];
        const w = new THREE.Vector3(...a.way)
          .applyQuaternion(eye.turn)
          .multiplyScalar(sign);
        arm.quaternion.setFromUnitVectors(up, w.normalize());
        const by =
          pulled?.axis === axis && pulled.sign === sign ? pulled.by : 0;
        const long = Math.max(0.02, (sign > 0 ? LONG : SHORT) + by);
        arm.children[0].scale.y = long;
        arm.children[1].position.y = long;
      }),
    );
  }
  /** The handles, as places in the table's axes: null is the ball itself. */
  arms(): { arm: Arm | null; at: THREE.Vector3; way: THREE.Vector3 }[] {
    if (!this.handles.visible || !this.handles.children.length) return [];
    const [, ...arms] = this.handles.children;
    const { position } = this.handles;
    return [
      { arm: null, at: position.clone(), way: new THREE.Vector3() },
      ...arms.map((o, i) => {
        const way = new THREE.Vector3(0, 1, 0).applyQuaternion(o.quaternion);
        return {
          arm: { axis: i >> 1, sign: i % 2 ? (-1 as const) : (1 as const) },
          at: position.clone().addScaledVector(way, o.children[1].position.y),
          way,
        };
      }),
    ];
  }
}
