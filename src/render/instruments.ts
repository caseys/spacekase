import * as THREE from "three/webgpu";
import {
  attribute,
  float,
  ivec2,
  mat3,
  mix,
  normalLocal,
  positionLocal,
  texture,
  textureLoad,
  uv,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { Act } from "./cockpitPages";
import { formula, num, type Formula, type Value } from "./formula";
import { GlassPage } from "./glass";
import { Glyphs } from "./glyphs";
import type { Clip, Label, Live, On, Press, Show } from "./instrumentSpec";
import { fill } from "./textFormat";

/**
 * Working instruments of a cabin that came with a part (instrumentSpec.ts). A cabin may have hundreds, and each may move or
 * light up by itself, so they aren't drawn one by one: all that share a surface are one mesh, and every corner of it knows its row in
 * a small table: how its piece stands now, what it glows like, and where its picture has moved to. Only the table changes.
 */
const WIDE = 5; // of a row: three for how it stands, one for its glow, one for its picture
const SLOW = 0.1; // s between looks at the numbers
type Mesh = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;

/** What the cabin's instruments are told, and what they do. */
export interface Told {
  look(name: string): Value;
  /** Paints one of the game's own pages. */
  page(id: string, g: CanvasRenderingContext2D, w: number, h: number): void;
}
interface Mover {
  o: THREE.Object3D;
  /** The model's axes, from this piece's as it was made. */
  back: THREE.Matrix4;
  row: number;
}
interface Going {
  show: Show;
  by: Formula;
  from: Formula;
  to: Formula;
  at: number;
  want: number;
  o?: THREE.Object3D;
  rest?: { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 };
  rows: number[];
  clip?: Playing;
}
interface Playing {
  seconds: number;
  pieces: { clip: Clip; o?: THREE.Object3D; rows: number[] }[];
}
interface Button {
  press: Press;
  is?: Formula;
  when?: Formula;
  clip?: Playing;
  at: number;
  want: number;
  /** Springs back when this has run out, s. */ held: number;
}
interface Written {
  label: Label;
  values: Formula[];
  by?: Formula;
  was: string;
  sign: number;
  from: number;
  room: number;
  row: number;
  /** From the piece's axes to the mesh's. */ stand: THREE.Matrix4;
}
interface Spot {
  /** To the box's own axes, in which it is 1 across. */ back: THREE.Matrix4;
  press?: Button;
  screen?: GlassPage;
  button?: string;
}
const linear = (v: number) => Math.pow(Math.max(0, v), 2.2);
const nameOf = (o: THREE.Object3D) => (o.userData.name as string) ?? o.name;

export class Instruments {
  /** Where switches were left, by name: for as long as the cabin is there. */
  readonly kept = new Map<string, number>();
  private readonly defs = new Map<string, Formula>();
  private readonly known = new Map<string, Value>();
  private readonly made = new Map<string, Formula>();
  private readonly byProp = new Map<number, Map<string, THREE.Object3D[]>>();
  private readonly movers = new Map<THREE.Object3D, Mover>();
  private readonly lamps = new Map<THREE.Object3D, number>();
  private readonly going: Going[] = [];
  private readonly buttons: Button[] = [];
  private readonly written: Written[] = [];
  private readonly glasses: GlassPage[] = [];
  private readonly spots: Spot[] = [];
  private readonly pictures = new Map<string, HTMLImageElement>();
  private readonly table: THREE.DataTexture;
  private readonly rows: Float32Array;
  private count = 1; // the first row: what stands still and glows as it is
  private readonly glyphs = new Glyphs();
  private words!: Mesh;
  private told: Told | null = null;
  private wait = 0;
  private clock = 0;
  private due = 0;
  readonly ready: Promise<unknown>;

  /** root: the cabin's model, with its nodes as they were in the file. stand: from its axes to the part's. */
  constructor(
    private readonly live: Live,
    private readonly root: THREE.Object3D,
    private readonly stand: THREE.Matrix4,
  ) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = /^prop (\d+)$/.exec(nameOf(o));
      if (!m) return;
      const all = this.byProp.get(+m[1]) ?? new Map<string, THREE.Object3D[]>();
      this.byProp.set(+m[1], all);
      o.traverse((c) => {
        const n = nameOf(c);
        all.set(n, [...(all.get(n) ?? []), c]);
      });
    });
    // The room itself is the first of them, and its model may have no number.
    if (!this.byProp.has(0)) {
      const all = new Map<string, THREE.Object3D[]>();
      root.traverse((o) => {
        if (nameOf(o) === "whole model")
          o.traverse((c) => all.set(nameOf(c), [c]));
      });
      this.byProp.set(0, all);
    }
    for (const [n, f] of Object.entries(live.defs))
      this.defs.set(n, formula(f));
    for (const s of live.shows) this.show(s);
    for (const p of live.presses) this.button(p);
    const most =
      2 + this.movers.size + this.lamps.size + live.labels.length * 2;
    this.rows = new Float32Array(most * WIDE * 4);
    this.table = new THREE.DataTexture(
      this.rows,
      WIDE,
      most,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    for (let i = 0; i < most; i++) this.puts(i, new THREE.Matrix4());
    this.ready = Promise.all(
      Object.entries(live.pictures).map(async ([k, url]) => {
        const im = new Image();
        im.src = url;
        await im.decode().catch(() => {});
        this.pictures.set(k, im);
      }),
    );
    for (const g of live.screens) this.screen(g);
    this.write();
  }

  // ---- Putting it together
  private find([prop, piece]: On, all = false): THREE.Object3D[] {
    const l = this.byProp.get(prop)?.get(piece) ?? [];
    return all ? l : l.slice(0, 1);
  }
  private mover(o: THREE.Object3D) {
    let m = this.movers.get(o);
    if (!m) {
      o.matrixAutoUpdate = false;
      m = { o, back: o.matrixWorld.clone().invert(), row: this.count++ };
      this.movers.set(o, m);
    }
    return m;
  }
  /** Rows for the glow and the picture of a piece's own surfaces. */
  private lampsOf(o: THREE.Object3D): number[] {
    const own: THREE.Object3D[] = [];
    if ((o as Mesh).isMesh) own.push(o);
    // One piece with several surfaces comes as that many meshes in a group.
    else
      for (const c of o.children)
        if ((c as Mesh).isMesh && !c.userData.name) own.push(c);
    return own.map((m) => {
      const had = this.lamps.get(m);
      if (had !== undefined) return had;
      const row = this.count++;
      this.lamps.set(m, row);
      return row;
    });
  }
  private playing(id: string | undefined, prop: number): Playing | undefined {
    const c = id && this.live.clips[id];
    if (!c) return undefined;
    return {
      seconds: c.seconds,
      pieces: c.pieces.map((clip) => {
        const [o] = this.find([prop, clip.piece]);
        const moves = clip.at ?? clip.turn ?? clip.size;
        if (o && moves) this.mover(o);
        return { clip, o, rows: o && clip.glow ? this.lampsOf(o) : [] };
      }),
    };
  }
  private show(show: Show) {
    const clip = this.playing(show.clip, show.on[0]);
    for (const o of clip ? [undefined] : this.find(show.on, true)) {
      const moves = show.move ?? show.turn ?? show.size;
      if (o && moves) this.mover(o);
      this.going.push({
        show,
        by: this.reads(show.by),
        from: this.reads(show.from),
        to: this.reads(show.to),
        at: NaN,
        want: 0,
        o,
        rest: o && {
          p: o.position.clone(),
          q: o.quaternion.clone(),
          s: o.scale.clone(),
        },
        rows: o && (show.glow || show.slide) ? this.lampsOf(o) : [],
        clip,
      });
    }
  }
  private button(press: Press) {
    const first = press.step ? press.step.first : press.first ? 1 : 0;
    if (press.keep && !this.kept.has(press.keep))
      this.kept.set(press.keep, first);
    const b: Button = {
      press,
      is: press.is ? this.reads(press.is) : undefined,
      when: press.when ? this.reads(press.when) : undefined,
      clip: this.playing(press.clip, press.on[0]?.[0] ?? 0),
      at: NaN,
      want: 0,
      held: 0,
    };
    this.buttons.push(b);
    for (const on of press.on) {
      const s = this.spot(on);
      if (s) this.spots.push({ ...s, press: b });
    }
  }
  /** The box round what can be touched of a piece. */
  private spot(on: On): Spot | undefined {
    const o = this.find(on, true).find((x) => x.userData.box);
    const at = o ?? this.find(on)[0];
    if (!at) return undefined;
    const box = new THREE.Box3();
    const b = at.userData.box as number[] | undefined;
    if (b)
      box.setFromCenterAndSize(
        new THREE.Vector3(b[0], b[1], b[2]),
        new THREE.Vector3(b[3], b[4], b[5]),
      );
    else {
      const g = (at as Mesh).isMesh
        ? (at as Mesh).geometry
        : (at.children.find((c) => (c as Mesh).isMesh) as Mesh | undefined)
            ?.geometry;
      if (!g) return undefined;
      g.computeBoundingBox();
      box.copy(g.boundingBox!);
    }
    const size = box
      .getSize(new THREE.Vector3())
      .max(new THREE.Vector3(1e-3, 1e-3, 1e-3));
    const m = this.stand
      .clone()
      .multiply(at.matrixWorld)
      .multiply(
        new THREE.Matrix4().compose(
          box.getCenter(new THREE.Vector3()),
          new THREE.Quaternion(),
          size,
        ),
      );
    return { back: m.invert() };
  }
  private readonly onGlass = new Map<THREE.Object3D, GlassPage>();
  private screen(g: Live["screens"][number]) {
    const page = new GlassPage(
      g,
      this.pictures,
      (f) => this.value(f),
      (id, c, w, h) => this.told?.page(id, c, w, h),
    );
    this.glasses.push(page);
    for (const o of this.find(g.on))
      o.traverse((c) => {
        if ((c as Mesh).isMesh) this.onGlass.set(c, page);
      });
    for (const button of new Set(g.pages.flatMap((p) => p.button ?? []))) {
      const s = this.spot([g.on[0], button]);
      if (s) this.spots.push({ ...s, screen: page, button });
    }
  }
  /** Its screens that show a camera now. */
  cameras() {
    return this.glasses.filter((g) => g.page.camera);
  }
  /** The screen that is on this mesh of the model. */
  glassOn(o: THREE.Object3D) {
    return this.onGlass.get(o);
  }
  /** Which rows a mesh goes by: how it stands, and its glow. */
  rowsOf(o: THREE.Object3D): [number, number] {
    let row = 0;
    for (let p: THREE.Object3D | null = o; p && !row; p = p.parent)
      row = this.movers.get(p)?.row ?? 0;
    return [row, this.lamps.get(o) ?? 0];
  }
  /** Has a mesh's shape in the part's axes go by the table. */
  dress(g: THREE.BufferGeometry, o: THREE.Object3D) {
    const [a, b] = this.rowsOf(o);
    const n = g.attributes.position.count;
    const rows = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) rows.set([a, b], i * 2);
    g.setAttribute("rows", new THREE.BufferAttribute(rows, 2));
    return a || b;
  }
  /** For a material: how a corner stands now, its light's side, its glow (a: how much of it is the table's) and its place on the picture. */
  nodes() {
    const rows = attribute("rows", "vec2") as any;
    const cell = (row: any, x: number) =>
      textureLoad(this.table, ivec2(x, row.add(0.5).toInt())) as any;
    const at = (x: number) => cell(rows.x, x);
    const p = vec4(positionLocal, 1);
    const [a, b, c] = [at(0), at(1), at(2)];
    const n = mat3(a.xyz, b.xyz, c.xyz).transpose().mul(normalLocal);
    return {
      position: vec3(a.dot(p), b.dot(p), c.dot(p)),
      normal: varying(n) as any,
      glow: varying(cell(rows.y, 3)) as any,
      uv: varying((uv() as any).add(cell(rows.y, 4).xy)) as any,
    };
  }

  // ---- Writing: a square for each letter
  private write() {
    let all = 0;
    const back = new THREE.Matrix4();
    for (const label of this.live.labels) {
      const [o] = this.find(label.on);
      if (!o) continue;
      const length = label.text.replace(/\[[^\]]*\]|\s/g, "").length;
      const room = length + (label.values?.length ?? 0) * 14;
      this.written.push({
        label,
        values: (label.values ?? []).map((v) => this.reads(v)),
        by: label.by ? this.reads(label.by) : undefined,
        was: "\0",
        sign: NaN,
        from: all,
        room,
        row: this.count++,
        stand: back.copy(this.stand).multiply(o.matrixWorld).clone(),
      });
      all += room;
    }
    const g = new THREE.BufferGeometry();
    const put = (name: string, n: number) =>
      g.setAttribute(
        name,
        new THREE.BufferAttribute(
          new Float32Array(Math.max(1, all) * 4 * n),
          n,
        ),
      );
    put("position", 3);
    put("uv", 2);
    put("ink", 4);
    put("rows", 2);
    const index = new Uint32Array(all * 6);
    for (let i = 0; i < all; i++)
      index.set(
        [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k),
        i * 6,
      );
    g.setIndex(new THREE.BufferAttribute(index, 1));
    for (const w of this.written) {
      const [row] = this.rowsOf(this.find(w.label.on)[0]);
      for (let i = w.from * 4; i < (w.from + w.room) * 4; i++)
        g.attributes.rows.setXY(i, row, w.row);
    }
    const n = this.nodes();
    const m = new THREE.MeshBasicNodeMaterial();
    const ink = attribute("ink", "vec4") as any;
    m.positionNode = n.position;
    m.colorNode = ink.rgb.mul(mix(vec3(1), n.glow.rgb, n.glow.a));
    m.opacityNode = (texture(this.glyphs.texture, uv()) as any).a
      .mul(ink.a)
      .mul(float(1));
    m.transparent = true;
    m.depthWrite = false;
    m.polygonOffset = true;
    m.polygonOffsetFactor = m.polygonOffsetUnits = -2;
    m.side = THREE.DoubleSide;
    this.words = new THREE.Mesh(g, m);
    this.words.renderOrder = 2;
    this.words.frustumCulled = false;
  }
  /** The writing, in the part's axes. */
  get writing(): THREE.Mesh {
    return this.words;
  }
  private set(w: Written, text: string) {
    const { label } = w;
    const { position, uv: uvs, ink } = this.words.geometry.attributes;
    const letters: {
      g: ReturnType<Glyphs["get"]>;
      x: number;
      c: number[];
    }[][] = [];
    const wide: number[] = [];
    let bold = false;
    let italic = false;
    let color = [1, 1, 1, 1];
    for (const l of text.split("\n")) {
      const out: (typeof letters)[number] = [];
      let x = 0;
      for (let i = 0; i < l.length; i++) {
        const m =
          l[i] === "[" &&
          /^\[(?:(\/?)([bi])|#([0-9a-f]{6})([0-9a-f]{2})?|\/?(?:sub|sup|hw|dw)|font\d|@[xy]-?[\d.]+)\]/i.exec(
            l.slice(i, i + 24),
          );
        if (m) {
          i += m[0].length - 1;
          if (m[2]?.toLowerCase() === "b") bold = !m[1];
          else if (m[2]) italic = !m[1];
          else if (m[3])
            color = [
              ...[0, 2, 4].map((k) =>
                linear(parseInt(m[3].slice(k, k + 2), 16) / 255),
              ),
              m[4] ? parseInt(m[4], 16) / 255 : 1,
            ];
          continue;
        }
        const g = this.glyphs.get(l[i], bold, italic);
        if (l[i] !== " ") out.push({ g, x, c: color });
        x += g.wide;
      }
      letters.push(out);
      wide.push(x);
    }
    const s = label.size;
    const step = 1.15 * (label.spacing ?? 1);
    const across = Math.max(...wide);
    const high = letters.length * step;
    const [ox, oy] = label.offset ?? [0, 0];
    const lean = { left: 0, center: 0.5, right: 1 }[label.align];
    const v = new THREE.Vector3();
    let n = w.from * 4;
    const end = (w.from + w.room) * 4;
    letters.forEach((l, k) => {
      const x0 = -label.anchor[0] * across + lean * (across - wide[k]);
      const y0 = label.anchor[1] * high - 0.92 - k * step;
      for (const { g, x, c } of l) {
        if (n >= end) return;
        const gw = g.du * Glyphs.SCALE;
        for (const [i, j] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          // (the model's x runs the other way than where it was made)
          v.set(
            -(ox + (x0 + x - Glyphs.LEFT + i * gw) * s),
            oy + (y0 - Glyphs.BELOW + j * Glyphs.HIGH) * s,
            0,
          ).applyMatrix4(w.stand);
          position.setXYZ(n, v.x, v.y, v.z);
          uvs.setXY(n, g.u + i * g.du, g.v + j * g.dv);
          ink.setXYZW(n, c[0], c[1], c[2], c[3]);
          n++;
        }
      }
    });
    for (; n < end; n++) position.setXYZ(n, 0, 0, 0);
    position.needsUpdate = uvs.needsUpdate = ink.needsUpdate = true;
  }

  // ---- Numbers
  private reads(f: string): Formula {
    let it = this.made.get(f);
    if (!it) this.made.set(f, (it = formula(f)));
    return it;
  }
  /** What a name stands for now: worked out once for each look at the numbers. */
  private readonly look = (name: string): Value => {
    let v = this.known.get(name);
    if (v !== undefined) return v;
    this.known.set(name, 0);
    const d = this.defs.get(name);
    v = d
      ? d(this.look)
      : name.startsWith("kept.")
        ? (this.kept.get(name.slice(5)) ?? 0)
        : (this.told?.look(name) ?? 0);
    this.known.set(name, v);
    return v;
  };
  private value(f: string): Value {
    return this.reads(f)(this.look);
  }

  // ---- The table
  private changed = false;
  private puts(row: number, m: THREE.Matrix4) {
    const e = m.elements;
    for (let r = 0; r < 3; r++)
      this.rows.set(
        [e[r], e[4 + r], e[8 + r], e[12 + r]],
        (row * WIDE + r) * 4,
      );
    this.changed = true;
  }
  private glows(row: number, c: readonly number[]) {
    this.rows.set(
      [linear(c[0]), linear(c[1]), linear(c[2]), 1],
      (row * WIDE + 3) * 4,
    );
    this.changed = true;
  }

  private readonly stirred = new Set<THREE.Object3D>();
  private pose(p: Playing, at: number) {
    for (const { clip, o, rows } of p.pieces) {
      const frames = (a: number[] | undefined, n: number) => {
        if (!a) return undefined;
        const last = a.length / n - 1;
        const x = at * last;
        const i = Math.min(last - 1, Math.floor(x));
        const u = x - i;
        return Array.from(
          { length: n },
          (_, k) => a[i * n + k] * (1 - u) + a[(i + 1) * n + k] * u,
        );
      };
      const glow = frames(clip.glow, 3);
      if (glow) for (const r of rows) this.glows(r, glow);
      if (!o) continue;
      const a = frames(clip.at, 3);
      const q = frames(clip.turn, 4);
      const s = frames(clip.size, 3);
      if (a) o.position.fromArray(a);
      if (q) o.quaternion.fromArray(q).normalize();
      if (s) o.scale.fromArray(s);
      if (a ?? q ?? s) this.stirred.add(o);
    }
  }
  private readonly e = new THREE.Euler();
  private apply(g: Going) {
    const { show, o, rest, at } = g;
    if (g.clip) return this.pose(g.clip, at);
    const mixed = (p: readonly (readonly number[])[]) =>
      p[0].map((v, i) => v + (p[1][i] - v) * at);
    if (show.glow) for (const r of g.rows) this.glows(r, mixed(show.glow));
    if (show.slide)
      for (const r of g.rows) {
        this.rows.set(mixed(show.slide), (r * WIDE + 4) * 4);
        this.changed = true;
      }
    if (!o || !rest) return;
    if (show.move) {
      const [x, y, z] = mixed(show.move);
      o.position.set(-x, y, z).add(rest.p);
    }
    if (show.turn) {
      const [x, y, z] = mixed(show.turn).map((d) => (d * Math.PI) / 180);
      const q = new THREE.Quaternion().setFromEuler(this.e.set(x, y, z, "YXZ"));
      o.quaternion.copy(rest.q).multiply(q.set(q.x, -q.y, -q.z, q.w));
    }
    if (show.size) {
      const [x, y, z] = mixed(show.size);
      o.scale.set(x, y, z).multiply(rest.s);
    }
    if (show.move ?? show.turn ?? show.size) this.stirred.add(o);
  }

  /** There is enough of it to fly by: a screen, or a good many switches that do something. */
  get complete() {
    const { screens, presses } = this.live;
    return screens.length > 0 || presses.filter((p) => p.act).length >= 8;
  }
  /** Once a frame, while somebody is in there to see it. */
  update(dt: number, told: Told) {
    this.told = told;
    this.clock += dt;
    this.wait -= dt;
    const look = this.wait <= 0;
    if (look) {
      this.wait = SLOW;
      this.known.clear();
      for (const g of this.going) {
        const from = num(g.from(this.look));
        const to = num(g.to(this.look));
        const v = num(g.by(this.look));
        let k = to === from ? (v >= to ? 1 : 0) : (v - from) / (to - from);
        const { step } = g.show;
        if (step) k = k >= step[0] && k <= step[1] ? 1 : 0;
        g.want = Math.max(0, Math.min(1, k));
      }
      for (const b of this.buttons)
        b.want = b.press.step
          ? ((this.kept.get(b.press.keep!) ?? 0) - b.press.step.min) /
            (b.press.step.max - b.press.step.min || 1)
          : b.press.springs
            ? 0
            : b.is
              ? Number(num(b.is(this.look)) > 0)
              : (this.kept.get(b.press.keep!) ?? 0);
      this.say();
      // One screen at a time: each is painted some three times a second.
      const n = this.glasses.length;
      if (n) this.glasses[this.due++ % n].update();
      if (n > 4) this.glasses[this.due++ % n].update();
    }
    for (const g of this.going) {
      const { flash, step } = g.show;
      let want = g.want;
      if (flash && want && Math.floor(this.clock * flash * 2) % 2) want = 0;
      if (g.at === want) continue;
      const near = !(Math.abs(want - g.at) >= 5e-4); // (or it has never stood anywhere)
      const jump = near || !!step || !!g.show.glow;
      g.at = jump ? want : g.at + (want - g.at) * Math.min(1, dt * 9);
      this.apply(g);
    }
    for (const b of this.buttons) {
      if (b.held > 0) {
        b.held -= dt;
        if (b.held <= 0 && b.press.springs && b.press.keep)
          this.kept.set(b.press.keep, 0);
      }
      if (!b.clip) continue;
      let want = b.held > 0 ? 1 : b.want;
      if (b.press.back) want = 1 - want;
      if (b.at === want) continue;
      const step = (dt * (b.press.speed ?? 1)) / b.clip.seconds;
      b.at = Number.isNaN(b.at)
        ? want
        : b.at + Math.max(-step, Math.min(step, want - b.at));
      this.pose(b.clip, b.at);
    }
    if (this.stirred.size) {
      for (const o of this.stirred) o.updateMatrix();
      this.stirred.clear();
      this.root.updateMatrixWorld(true);
      const m = new THREE.Matrix4();
      const back = this.stand.clone().invert();
      for (const { o, back: b, row } of this.movers.values())
        this.puts(
          row,
          m.copy(this.stand).multiply(o.matrixWorld).multiply(b).multiply(back),
        );
    }
    if (this.changed) this.table.needsUpdate = true;
    this.changed = false;
  }
  private say() {
    for (const w of this.written) {
      const { label } = w;
      const text = w.values.length
        ? fill(
            label.text,
            w.values.map((f) => f(this.look)),
          )
        : label.text;
      if (text !== w.was) {
        w.was = text;
        this.set(w, text);
      }
      if (!label.colors) continue;
      const v = w.by ? Math.sign(num(w.by(this.look))) : 0;
      const off =
        label.flash && v > 0 && Math.floor(this.clock * label.flash) % 2;
      const sign = off ? 0 : v;
      if (sign === w.sign) continue;
      w.sign = sign;
      this.glows(w.row, label.colors[1 - sign]);
    }
  }

  // ---- Pressing
  private readonly near = new THREE.Ray();
  private readonly met = new THREE.Vector3();
  private readonly unit = new THREE.Box3(
    new THREE.Vector3(-0.5, -0.5, -0.5),
    new THREE.Vector3(0.5, 0.5, 0.5),
  );
  /** What a ray in the part's axes meets first, and how far off. */
  private at(ray: THREE.Ray): { spot: Spot; far: number } | null {
    let best: { spot: Spot; far: number } | null = null;
    for (const spot of this.spots) {
      const { press } = spot;
      if (press?.when && !num(press.when(this.look))) continue;
      this.near.copy(ray).applyMatrix4(spot.back);
      const h = this.near.intersectBox(this.unit, this.met);
      if (!h) continue;
      const far = h
        .applyMatrix4(this.m.copy(spot.back).invert())
        .distanceTo(ray.origin);
      if (!best || far < best.far) best = { spot, far };
    }
    return best;
  }
  private readonly m = new THREE.Matrix4();
  private readonly inPart = new THREE.Ray();
  private cabin = new THREE.Object3D();
  private turn = new THREE.Matrix4();
  /** What it is in now: cabin has its axes, which turn leads from to the part's. */
  stands(cabin: THREE.Object3D, turn: THREE.Matrix4) {
    this.cabin = cabin;
    this.turn = turn;
  }
  /** What a ray in the world meets. */
  hit({ ray }: THREE.Raycaster) {
    this.inPart
      .copy(ray)
      .applyMatrix4(this.m.copy(this.cabin.matrixWorld).invert())
      .applyMatrix4(this.turn);
    const h = this.at(this.inPart);
    if (!h) return null;
    const press = (does: ((a: Act, lever?: boolean) => void) | null) => {
      const act = this.press(h.spot) as Act | undefined;
      if (act) does?.(act, true);
    };
    return { on: { on: "live" as const, press }, far: h.far };
  }
  /** Press it: what the game is to do about it, if anything. */
  private press({ press: b, screen, button }: Spot): string | undefined {
    this.wait = 0;
    if (screen) {
      screen.press(button!);
      screen.update();
      return undefined;
    }
    const p = b!.press;
    if (p.step && p.keep) {
      const { by, min, max, round } = p.step;
      let v = (this.kept.get(p.keep) ?? 0) + by;
      if (v > max) v = round ? min : max;
      if (v < min) v = round ? max : min;
      this.kept.set(p.keep, v);
      return undefined;
    }
    if (p.springs) {
      b!.held = 0.25; // long enough for what goes by it to see it
      if (p.keep) this.kept.set(p.keep, 1);
    }
    if (p.keep && !p.is && !p.springs) {
      const on = this.kept.get(p.keep) ? 0 : 1;
      if (p.group && on)
        for (const o of this.buttons)
          if (o.press.group === p.group && o.press.keep)
            this.kept.set(o.press.keep, 0);
      this.kept.set(p.keep, on);
    }
    return p.act;
  }
  dispose() {
    this.table.dispose();
    this.glyphs.texture.dispose();
    for (const g of this.glasses) g.texture.dispose();
    this.words.geometry.dispose();
    this.words.material.dispose();
  }
}
