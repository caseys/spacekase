import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { Glass, INK, LIT, MUTE, SMALL } from "../render/vrGlass";
import { palmOf } from "../render/vrHold";
import type { Target } from "../render/vrPanel";
import type { CraftPart } from "../vessel/craft";
import type { ItemKind, StageItem } from "../vessel/staging";
import type { StageFrom, StagesNow, StageTo } from "./bench";
import { DOTS, type Shell } from "./vrDrum";
import { VrScreen, type ScreenHost } from "./vrScreen";

/** A tag, m and dots across; a line of it, and what it has round its lines, m. */
const WIDE = 0.42;
const ACROSS = 1180;
const LINE = 0.066;
const ROUND = 0.026;
const GAP = 0.024;
/** So many lines to a tag, so many tags at a time, and no higher than this, m. */
const LINES = 4;
const MOST = 7;
const TALL = 1.15;
/** On a tag, dots: up to where its number is, and how much its figure takes at the right. */
const NUMBER = 160;
const FIGURE = 270;
const TEXT = 74;
/** The tags hang this far from the eyes at most, and this far clear of the ship, m. */
const REACH = 1.1;
const CLEAR = 0.1;
/** Eyes that move this far have them hung anew, m. */
const MOVED = 0.12;
/** A pull shorter than this with the hand still takes nothing: ms, m. */
const SHORT = 250;
const STILL = 0.02;
/** Held past the end of the column so long, it moves on, ms. */
const ONWARD = 700;
/** How thick the lines to the parts are, m. */
const THIN = 0.0016;
const PLAIN = new THREE.Color(0x5d7896);
const AMBER = new THREE.Color(0xffb44d);
const SIGN: Record<ItemKind, string> = {
  ign: "▲",
  sep: "✕",
  fair: "◇",
  chu: "☂",
};
/** In the list and among the worlds: so many to a page. */
const ROWS = 7;
const WORLDS = 12;
const n0 = (x: number) => Math.round(x).toLocaleString("en-US");
const called = (i: StageItem) => {
  const s = i.name.replace(/\s*\(.*\)/, "").replace(/ engine$/, "");
  return `${s[0].toUpperCase()}${s.slice(1)}${i.n > 1 ? ` ×${i.n}` : ""}`;
};
const tall = (items: StageItem[]) =>
  LINE * Math.max(1, Math.min(LINES, items.length)) + ROUND;

interface Tag {
  e: number;
  glass: Glass;
  /** How high its middle hangs, and half of it, m. */
  y: number;
  half: number;
}
/** A stage, or one line of it (null: all). */
interface What {
  e: number;
  line: number | null;
}

/**
 * The staging: a tag for each stage beside the ship, first to fire at the bottom, with lines to what it fires. A tag is
 * taken and put where it is to fire, onto another to fire with it, and a line pulled out of one is a stage of its own. The
 * rules are the page's (vessel/staging.ts).
 */
export class VrStages extends VrScreen {
  override readonly out = new THREE.Group();
  private now: StagesNow = { list: [], dv: 0, twr: null, where: "" };
  private version = -1;
  private ids = new Set<number>();
  /** The tags that hang there, lowest first, and those made that don't, by how many lines they have. */
  private tags: Tag[] = [];
  private readonly spare = new Map<number, Glass[]>();
  /** The first stage of those shown. */
  private first = 0;
  private readonly more = [
    new Glass(WIDE, 0.062, 700),
    new Glass(WIDE, 0.062, 700),
  ];
  /** The middle of the column (its floor), which way it is wide, and what it was hung for. */
  private readonly foot = new THREE.Vector3();
  private readonly beside = new THREE.Vector3(1, 0, 0);
  private readonly hungFor = {
    eyes: new THREE.Vector3(),
    ship: new THREE.Matrix4(),
  };
  private readonly threads: THREE.InstancedMesh;
  /** Whose stage each piece of a thread is. */
  private readonly whose: number[] = [];
  /** What each line fires, in the model's own axes: its middle, and half of it across. */
  private readonly places = new Map<
    StageItem,
    { at: THREE.Vector3; half: number }
  >();
  /** The middle of the ship and half of it across, in the model's own axes, m: read when it changes, as it takes a while. */
  private readonly middle = new THREE.Vector3();
  private wide = 0;
  /** Where what is held would go: between two. */
  private readonly bar = new THREE.Mesh(
    new THREE.BoxGeometry(WIDE, 0.006, 0.006),
    new THREE.MeshBasicMaterial({ color: AMBER, toneMapped: false }),
  );
  /** The trigger is pulled at one, and it isn't taken yet. */
  private pull: {
    what: What;
    far: number;
    /** The hand as it was then. */
    hand: THREE.Matrix4;
    since: number;
  } | null = null;
  private held: {
    what: What;
    from: StageFrom;
    glass: Glass;
    far: number;
    /** Its middle, from where the hand has it. */
    grip: THREE.Vector3;
    to: StageTo | null;
    key: string;
    past: number;
  } | null = null;
  /** What the beam is at, this frame and as it was last painted. */
  private at: What | null = null;
  private aimedAt = false;
  private litNow = -1;
  /** What a box goes round. */
  private boxes: number[] = [];
  private page = 0;

  constructor(shell: Shell, host: ScreenHost) {
    super(shell, "Stages", host);
    this.threads = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ toneMapped: false }),
      MOST * LINES * 3,
    );
    this.threads.frustumCulled = false;
    this.threads.count = 0;
    // (there from the start: what it is drawn with is made for it)
    this.threads.setColorAt(0, PLAIN);
    this.bar.visible = false;
    this.out.add(this.threads, this.bar, ...this.more.map((g) => g.group));
  }
  lit() {
    return this.ids;
  }
  override get holding() {
    return !!this.held;
  }
  override toBox() {
    return this.boxes;
  }
  override wake() {
    super.wake();
    this.version = -1;
  }
  override sleep() {
    this.pull = null;
    this.putBack();
  }
  /** A part of the ship: its stage is brought into view. */
  touch(p: CraftPart) {
    if (p.stage >= 0) this.reveal(p.stage);
  }
  private reveal(e: number) {
    const shown = this.tags.some((t) => t.e === e);
    if (!shown)
      this.onward(e < this.first ? e - this.first : e - this.first - 2);
  }
  leaf(way: number) {
    this.page = Math.max(0, this.page + way);
  }
  override turn(way: number) {
    super.turn(way);
    this.page = 0;
  }
  protected takes() {
    return null;
  }

  // ---- The column ------------------------------------------------------------------------------------------------
  /** So many stages further up. */
  private onward(by: number) {
    const to = Math.max(0, Math.min(this.now.list.length - 1, this.first + by));
    if (to === this.first) return false;
    this.first = to;
    this.hang();
    return true;
  }
  /** The stick: 1 up. */
  override push(way: number) {
    const above = this.first + this.tags.length < this.now.list.length;
    if (way < 0 ? this.first : above) this.onward(way);
    return this.now.list.length > this.tags.length;
  }
  private glass(lines: number) {
    const got = this.spare.get(lines)?.pop();
    const g = got ?? new Glass(WIDE, LINE * lines + ROUND, ACROSS);
    g.point(null);
    this.out.add(g.group);
    return g;
  }
  private put(g: Glass) {
    g.group.removeFromParent();
    const lines = Math.round((g.h - ROUND) / LINE);
    const all = this.spare.get(lines) ?? [];
    all.push(g);
    this.spare.set(lines, all);
  }
  /** Everything as the staging is now. */
  private read() {
    const { bench } = this.host;
    this.now = bench.stages.now();
    this.ids = new Set(this.parts.map((p) => p.id));
    this.places.clear();
    this.at = null;
    this.aimedAt = false;
    const all = new THREE.Box3().setFromObject(bench.parts);
    const empty = all.isEmpty();
    const big = all.getSize(new THREE.Vector3());
    const scale = bench.model.matrixWorld.getMaxScaleOnAxis();
    this.wide = empty ? 0 : Math.hypot(big.x, big.z) / 2 / scale;
    all.getCenter(this.middle);
    this.middle.applyMatrix4(bench.model.matrixWorld.clone().invert());
    if (empty) this.middle.set(0, 0, 0);
    const to = bench.model.matrixWorld.clone().invert();
    const objects = new Map(
      bench.parts.children.map((o) => [
        (o.userData as { pid?: number }).pid,
        o,
      ]),
    );
    for (const { items } of this.now.list)
      for (const i of items) {
        const box = new THREE.Box3();
        for (const id of i.ids) {
          const o = objects.get(id);
          if (o) box.expandByObject(o);
        }
        if (box.isEmpty()) continue;
        const size = box.getSize(new THREE.Vector3());
        this.places.set(i, {
          at: box.getCenter(new THREE.Vector3()).applyMatrix4(to),
          half:
            Math.min(size.x, size.z) /
            2 /
            bench.model.matrixWorld.getMaxScaleOnAxis(),
        });
      }
    this.first = Math.min(this.first, Math.max(0, this.now.list.length - 1));
  }
  /** The tags beside the ship, turned to the eyes, as many as there is room for, and the lines. */
  private hang() {
    const { model } = this.host.bench;
    const eyes = this.host.eyes();
    this.hungFor.eyes.copy(eyes);
    this.hungFor.ship.copy(model.matrixWorld);
    // (the last first: each stage gets its own glass again, with what it says on it)
    for (const t of this.tags.reverse()) this.put(t.glass);
    this.tags = [];
    const { list } = this.now;
    // Those shown, from the first on: at the end of a long list, as many as fit there.
    const room = (from: number) => {
      let high = 0;
      let n = 0;
      for (; from + n < list.length && n < MOST; n++) {
        const h = tall(list[from + n].items) + GAP;
        if (high + h > TALL && n) break;
        high += h;
      }
      return { n, high };
    };
    while (this.first && this.first - 1 + room(this.first - 1).n >= list.length)
      this.first--;
    const { n, high } = room(this.first);
    // Where: at arm's length or as far as the ship, clear of it on the side of the hand that works.
    const mid = this.middle.clone().applyMatrix4(model.matrixWorld);
    const way = mid.clone().sub(eyes).setY(0);
    const far = Math.max(0.3, way.length());
    way.normalize();
    const right = new THREE.Vector3(-way.z, 0, way.x);
    const hand = this.host.right ? 1 : -1;
    const half = this.wide * model.matrixWorld.getMaxScaleOnAxis();
    const off = Math.min(Math.PI / 5, Math.atan2(half + CLEAR + WIDE / 2, far));
    const dist = Math.min(REACH, far / Math.cos(off));
    this.foot
      .copy(eyes)
      .addScaledVector(way, Math.cos(off) * dist)
      .addScaledVector(right, Math.sin(off) * dist * hand);
    this.beside.copy(right).multiplyScalar(hand);
    const top = eyes.y + 0.12;
    const low = Math.max(0.6, Math.min(mid.y - high / 2, top - high));
    let y = low;
    for (let e = this.first; e < this.first + n; e++) {
      const { items } = list[e];
      const h = tall(items);
      const glass = this.glass(Math.max(1, Math.min(LINES, items.length)));
      this.tags.push({ e, glass, y: y + h / 2, half: h / 2 });
      this.face(glass.group, y + h / 2, eyes);
      y += h + GAP;
    }
    const ends = [this.first, list.length - this.first - n];
    this.more.forEach((g, i) => {
      g.group.visible = ends[i] > 0;
      if (!ends[i]) return;
      this.face(g.group, i ? y + 0.03 : low - GAP - 0.03, eyes);
      g.paint(`${ends[i]}`, () => {
        const spot = {
          x: 0,
          y: 0,
          w: g.W,
          h: g.H,
          act: () => void this.onward(i ? 2 : -2),
        };
        g.text(
          `${i ? "▲" : "▼"} ${ends[i]} more`,
          g.W / 2,
          g.H / 2,
          54,
          INK,
          "center",
          true,
        );
        g.spots.push(spot);
      });
    });
    this.litNow = -2;
    this.thread();
    this.out.updateMatrixWorld(true);
  }
  private face(o: THREE.Object3D, y: number, eyes: THREE.Vector3) {
    o.visible = true;
    o.position.copy(this.foot).setY(y);
    o.scale.setScalar(1);
    o.lookAt(eyes);
  }
  /** A thin line from each line of a tag to what it fires, with a bend each way so that they can be told apart. */
  private thread() {
    const { model } = this.host.bench;
    const size = model.matrixWorld.getMaxScaleOnAxis();
    const inner = this.beside.clone().multiplyScalar(-1);
    const m = new THREE.Matrix4();
    let n = 0;
    let lane = 0;
    const piece = (a: THREE.Vector3, b: THREE.Vector3, e: number) => {
      const long = a.distanceTo(b);
      if (long < 1e-4) return;
      const up = Math.abs(b.y - a.y) > long * 0.9 ? this.beside : UP;
      m.lookAt(a, b, up)
        .scale(new THREE.Vector3(THIN, THIN, long + THIN))
        .setPosition(a.clone().lerp(b, 0.5));
      this.whose[n] = e;
      this.threads.setMatrixAt(n++, m);
    };
    for (const { e, glass, y, half } of this.tags) {
      if (this.held?.what.e === e && this.held.what.line === null) continue;
      const { items } = this.now.list[e];
      const rows = Math.min(LINES, items.length);
      items.slice(0, rows).forEach((i, r) => {
        const p = this.places.get(i);
        if (!p) return;
        const high = y + half - (2 * half * (r + 0.5)) / rows;
        const from = glass.group.position
          .clone()
          .setY(high)
          .addScaledVector(inner, WIDE / 2 + 0.004);
        const to = p.at
          .clone()
          .applyMatrix4(model.matrixWorld)
          .addScaledVector(this.beside, p.half * size);
        const bend = from.clone().lerp(to, 0.2 + 0.07 * (lane++ % 8));
        const [b1, b2] = [bend.clone().setY(from.y), bend.clone().setY(to.y)];
        piece(from, b1, e);
        piece(b1, b2, e);
        piece(b2, to, e);
      });
    }
    this.threads.count = n;
    this.threads.instanceMatrix.needsUpdate = true;
  }

  // ---- A tag, painted --------------------------------------------------------------------------------------------
  private paintTag(g: Glass, what: What, on: boolean) {
    const stage = this.now.list[what.e];
    if (!stage) return;
    const { items, dv } = stage;
    const some = what.line === null ? items : [items[what.line]];
    const key = [what.e, what.line, on, dv, ...some.map(called)];
    g.paint(key.join("|"), () => {
      const { g: q, W, H } = g;
      if (on) {
        q.fillStyle = "rgba(255,180,77,.17)";
        q.fillRect(0, 0, W, H);
      }
      q.beginPath();
      q.arc(84, H / 2, 54, 0, 7);
      q.fillStyle = on ? LIT : "#31476a";
      q.fill();
      const color = on ? "#1a1206" : INK;
      g.text(`${what.e + 1}`, 84, H / 2 + 3, TEXT, color, "center", true);
      const figure = what.line === null && dv !== null;
      const free = W - NUMBER - 100 - (figure ? FIGURE : 30);
      const rows = Math.min(LINES, some.length);
      some.slice(0, rows).forEach((i, r) => {
        const y = (H / rows) * (r + 0.5) * 0.94 + H * 0.03;
        const rest = some.length - rows;
        const last = rest > 0 && r === rows - 1;
        g.text(
          SIGN[i.kind],
          200,
          y,
          62,
          i.kind === "ign" ? LIT : MUTE,
          "center",
        );
        const say = last ? `and ${rest + 1} more` : called(i);
        g.text(say, NUMBER + 90, y, TEXT, INK, "left", true, free, TEXT - 8);
      });
      if (figure)
        g.text(n0(dv), W - 36, H / 2 + 2, TEXT, on ? LIT : INK, "right", true);
    });
  }
  /** Which stages are lit up, and what a box goes round. */
  private light(e: number) {
    if (e === this.litNow) return;
    this.litNow = e;
    for (const t of this.tags)
      this.paintTag(t.glass, { e: t.e, line: null }, t.e === e);
    for (let i = 0; i < this.threads.count; i++)
      this.threads.setColorAt(i, this.whose[i] === e ? AMBER : PLAIN);
    if (this.threads.instanceColor)
      this.threads.instanceColor.needsUpdate = true;
  }

  // ---- In hand ---------------------------------------------------------------------------------------------------
  /** What a ray is at: the whole of a tag by its number or its figure, else one line, where it has several. */
  private hit(ray: THREE.Raycaster) {
    let best: { tag: Tag; far: number; line: number | null; y: number } | null =
      null;
    for (const tag of this.tags) {
      const h = tag.glass.hit(ray);
      if (!h || h.far >= (best?.far ?? Infinity)) continue;
      const { items, dv } = this.now.list[tag.e];
      const end = ACROSS - (dv === null ? 0 : FIGURE);
      const rows = Math.min(LINES, items.length);
      const inLine = items.length > 1 && h.x > NUMBER && h.x < end;
      const line = Math.min(rows - 1, Math.floor((h.y / tag.glass.H) * rows));
      best = { tag, far: h.far, line: inLine ? line : null, y: h.y };
    }
    return best;
  }
  override readonly outAim: Target = (ray) => {
    if (this.held) return { far: this.held.far + 0.1, press: () => {} };
    const hit = this.hit(ray);
    if (!hit) {
      for (const g of this.more) {
        const h = g.group.visible ? g.hit(ray) : null;
        if (h) return { far: h.far, press: () => h.spot?.act?.() };
      }
      return null;
    }
    const { tag, line, far } = hit;
    const what = { e: tag.e, line };
    this.at = what;
    this.aimedAt = true;
    return {
      far,
      press: () => {
        const hand = this.host.hand();
        if (!hand) return;
        const from = P.setFromMatrixPosition(hand);
        const near = far - from.distanceTo(ray.ray.origin);
        const since = performance.now();
        this.pull = { what, far: near, hand: hand.clone(), since };
      },
      drag: () => this.settle(),
      drop: () => {
        this.pull = null;
        this.release();
      },
    };
  };
  /** The trigger stays pulled, or the hand moves: it is taken. */
  private settle() {
    const { pull } = this;
    const hand = pull && this.host.hand();
    if (!hand) return;
    const still = palmOf(hand).distanceTo(palmOf(pull.hand)) < STILL;
    if (still && performance.now() - pull.since < SHORT) return;
    this.pull = null;
    this.hold(pull.what, pull.far, pull.hand);
  }
  override grasp(ray: THREE.Raycaster) {
    const hit = this.hit(ray);
    const hand = this.host.hand();
    if (hit && hand) this.hold({ e: hit.tag.e, line: hit.line }, hit.far, hand);
    return !!hit;
  }
  private hold(what: What, far: number, hand: THREE.Matrix4) {
    const stage = this.now.list[what.e] as
      StagesNow["list"][number] | undefined;
    if (!stage) return;
    const { items } = stage;
    // (the last line of a long tag stands for all the rest)
    const rest = what.line === LINES - 1 ? items.slice(what.line) : [];
    const some =
      what.line === null ? items : [items[what.line], ...rest.slice(1)];
    const lines =
      what.line === null ? Math.max(1, Math.min(LINES, items.length)) : 1;
    const glass = this.glass(lines);
    const ids = what.line === null ? null : some.flatMap((i) => i.ids);
    const tag = this.tags.find((t) => t.e === what.e);
    if (!tag) return this.put(glass);
    // It stays where it was under the hand, and doesn't jump to it.
    const grip = tag.glass.group.position.clone();
    if (what.line !== null)
      grip.y +=
        tag.half * (1 - (2 * what.line + 1) / Math.min(LINES, items.length));
    grip.sub(P.set(0, 0, -far).applyMatrix4(hand));
    this.held = {
      what,
      from: { e: what.e, ids },
      glass,
      far,
      grip,
      to: null,
      key: "",
      past: 0,
    };
    this.paintTag(glass, what, true);
    this.boxes = some.flatMap((i) => i.ids);
    if (tag && what.line === null) tag.glass.group.visible = false;
    this.thread();
    this.litNow = -2;
    audio.play("ed_pick", { bus: "ui" });
    this.host.buzz(0.4, 25);
  }
  private putBack() {
    const { held } = this;
    if (!held) return null;
    this.held = null;
    this.bar.visible = false;
    this.put(held.glass);
    this.hang();
    return held;
  }
  override release() {
    const held = this.putBack();
    if (!held) return;
    audio.play(held.to ? "ed_attach" : "ed_drop", { bus: "ui" });
    if (held.to) this.host.bench.stages.move(held.from, held.to);
  }
  /** What is held goes along with the hand, and shows where it would land. */
  private carry() {
    const { held } = this;
    const hand = held && this.host.hand();
    if (!hand) return;
    const eyes = this.host.eyes();
    const { group } = held.glass;
    group.position.set(0, 0, -held.far).applyMatrix4(hand).add(held.grip);
    const { y } = group.position;
    group.lookAt(eyes);
    // (nearer than the others, so that it isn't behind one)
    group.position.lerp(eyes, 0.1);
    group.updateMatrixWorld(true);
    const aside = P.copy(group.position).sub(this.foot).dot(this.beside);
    const to = Math.abs(aside) < WIDE * 0.7 ? this.landing(held.from, y) : null;
    held.to = to?.to ?? null;
    const key = JSON.stringify(held.to);
    if (key !== held.key) {
      held.key = key;
      if (held.to) this.host.buzz(0.35, 18);
    }
    const into = held.to && "into" in held.to ? held.to.into : -1;
    this.light(into);
    this.bar.visible = !!held.to && into < 0;
    if (this.bar.visible) this.face(this.bar, to!.y, eyes);
    this.scroll(y);
  }
  /** Where something held that high goes, and how high that is (null: nowhere new). */
  private landing(
    { e, ids }: StageFrom,
    y: number,
  ): { to: StageTo; y: number } | null {
    const { tags } = this;
    if (!tags.length) return null;
    const alone =
      !ids ||
      ids.length === this.now.list[e].items.flatMap((i) => i.ids).length;
    for (const t of tags)
      if (Math.abs(y - t.y) < t.half * 0.7)
        return t.e === e ? null : { to: { into: t.e }, y: t.y };
    const above = tags.find((t) => t.y > y);
    const last = tags[tags.length - 1];
    const before = above ? above.e : last.e + 1;
    const edge = above
      ? above.y - above.half - GAP / 2
      : last.y + last.half + GAP / 2;
    if (Math.abs(y - edge) > 0.16) return null;
    return alone && (before === e || before === e + 1)
      ? null
      : { to: { before }, y: edge };
  }
  /** Held past an end of the column with more stages there, it moves on. */
  private scroll(y: number) {
    const held = this.held!;
    const { tags, now } = this;
    const last = tags[tags.length - 1];
    const up = y > last.y + last.half && last.e < now.list.length - 1;
    const down = y < tags[0].y - tags[0].half && this.first > 0;
    if (!up && !down) return void (held.past = 0);
    const t = performance.now();
    held.past ||= t;
    if (t - held.past < ONWARD) return;
    held.past = t;
    this.onward(up ? 1 : -1);
    const tag = this.tags.find((x) => x.e === held.what.e);
    if (tag && held.what.line === null) tag.glass.group.visible = false;
  }

  // ---- Each frame ------------------------------------------------------------------------------------------------
  update(dt: number) {
    this.spin(dt);
    const s = this.host.bench.state();
    const { eyes, ship } = this.hungFor;
    if (this.version !== s.version) {
      this.version = s.version;
      this.host.bench.model.updateMatrixWorld(true);
      if (this.held) this.putBack();
      this.read();
      this.hang();
    } else if (
      !this.held &&
      !this.pull &&
      (!ship.equals(this.host.bench.model.matrixWorld) ||
        eyes.distanceTo(this.host.eyes()) > MOVED)
    )
      this.hang();
    if (this.held) this.carry();
    else this.look();
    this.drawSum(s.craft.name);
    this.drawWorlds(s.version);
    this.drawList();
    this.strip.group.visible = this.saying();
  }
  /** The tag the beam is at, or that of the part it is at. */
  private look() {
    if (!this.aimedAt) this.at = null;
    this.aimedAt = false;
    const { at, now, tags } = this;
    const part = at ? null : this.host.at();
    this.light(at?.e ?? part?.stage ?? -1);
    this.boxes = [];
    for (const { glass, e } of tags) {
      const line = at?.e === e ? at.line : null;
      if (at?.e !== e) {
        glass.point(null);
        continue;
      }
      const { items } = now.list[e];
      const some = line === null ? items : [items[line]];
      for (const i of some) this.boxes.push(...i.ids);
      const h = glass.H / Math.min(LINES, items.length);
      glass.point(
        line === null
          ? { x: 0, y: 0, w: glass.W, h: glass.H }
          : { x: NUMBER, y: line * h + 6, w: ACROSS - NUMBER - 20, h: h - 12 },
      );
    }
  }

  // ---- The panes -------------------------------------------------------------------------------------------------
  private drawSum(name: string) {
    const p = this.panes[0];
    const { list, dv, twr, where } = this.now;
    const n = (list[0]?.items ?? []).reduce(
      (a, i) => a + (i.kind === "ign" ? i.n : 0),
      0,
    );
    p.paint(
      JSON.stringify(["sum", name, list.length, dv, twr, where, n]),
      () => {
        const { tools, stages } = this.host.bench;
        const many = `${list.length} stage${list.length === 1 ? "" : "s"}`;
        p.text(name, 36, 58, 50, INK, "left", true, 880);
        p.text(many, DOTS - 34, 60, SMALL, MUTE, "right");
        const wide = DOTS - 56;
        p.card(28, 108, wide, 280);
        p.text(`Δv, ${where}`, 62, 162, SMALL, MUTE, "left", false, wide - 260);
        p.text("Change", DOTS - 62, 162, SMALL, LIT, "right", true);
        p.text(`${n0(dv)} m/s`, 58, 288, 136, INK, "left", true);
        p.spots.push({
          x: 28,
          y: 108,
          w: wide,
          h: 280,
          act: () => this.show(1),
        });
        const w = (wide - 18) / 2;
        const x2 = 28 + w + 18;
        p.card(28, 406, w, 220);
        p.text("Thrust to weight", 62, 462, SMALL, MUTE);
        p.text(twr ? twr.toFixed(2) : "—", 62, 560, 88, INK, "left", true);
        p.card(x2, 406, w, 220);
        p.text("Fires first", x2 + 34, 462, SMALL, MUTE);
        const what = n ? `${n} engine${n > 1 ? "s" : ""}` : "No engine";
        p.text(what, x2 + 34, 560, 72, INK, "left", true, w - 60);
        const h = 170;
        const y = p.H - 28 - h;
        p.button({ x: 28, y: y - h - 18, w, h, act: tools.undo }, "Undo", "A");
        p.button({ x: x2, y: y - h - 18, w, h, act: tools.redo }, "Redo");
        p.button(
          { x: 28, y, w: wide, h, act: () => stages.auto() },
          "Auto-stage",
        );
      },
    );
  }
  /** What the figures are for. */
  private drawWorlds(version: number) {
    const p = this.panes[1];
    const page = this.pane === 1 ? this.page : 0;
    p.paint(`worlds|${version}|${page}`, () => {
      const { stages } = this.host.bench;
      const all = stages.worlds();
      const pages = Math.ceil(all.length / WORLDS);
      const air = stages.vacuum();
      this.title(p, "Figures for", `${(page % pages) + 1} of ${pages}`);
      const w = (DOTS - 56 - 36) / 3;
      const h = 142;
      const from = (page % pages) * WORLDS;
      all.slice(from, from + WORLDS).forEach(({ id, name, moon, on }, i) =>
        p.button(
          {
            x: 28 + (i % 3) * (w + 18),
            y: 108 + Math.floor(i / 3) * (h + 16),
            w,
            h,
            act: () => stages.where({ body: id }),
          },
          name,
          moon ? "Moon" : "",
          on ? "on" : "plain",
        ),
      );
      const y = p.H - 28 - h;
      const at = (i: number) => ({ x: 28 + i * (w + 18), y, w, h });
      if (air !== null)
        [false, true].forEach((to, i) =>
          p.button(
            { ...at(i), act: () => stages.where({ vacuum: to }) },
            to ? "Vacuum" : "Sea level",
            "",
            to === air ? "on" : "plain",
          ),
        );
      if (pages > 1) p.button({ ...at(2), act: () => this.leaf(1) }, "More");
    });
  }
  /** All of them to read, the first at the bottom: one that is pressed is brought into view. */
  private drawList() {
    const p = this.panes[2];
    const { list, dv } = this.now;
    const pages = Math.max(1, Math.ceil(list.length / ROWS));
    const page = (this.pane === 2 ? this.page : 0) % pages;
    p.paint(`list|${this.version}|${page}`, () => {
      this.title(p, "Stages", `${n0(dv)} m/s`);
      if (!list.length)
        p.text("No engine yet", DOTS / 2, p.H / 2, SMALL, MUTE, "center");
      const more = pages > 1 ? 116 : 0;
      const h = (p.H - 108 - 28 - more) / ROWS;
      const some = list.slice(page * ROWS, (page + 1) * ROWS);
      some.forEach(({ items, dv }, i) => {
        const e = page * ROWS + i;
        const y = 108 + (ROWS - 1 - i) * h;
        const at = { x: 28, y, w: DOTS - 56, h: h - 12 };
        const mid = y + (h - 12) / 2 + 2;
        p.card(at.x, at.y, at.w, at.h);
        p.text(`${e + 1}`, 84, mid, 58, LIT, "center", true);
        const say = items.map((x) => `${SIGN[x.kind]} ${called(x)}`).join("  ");
        p.text(say, 142, mid, 50, INK, "left", true, dv === null ? 1070 : 860);
        if (dv !== null) p.text(n0(dv), DOTS - 62, mid, 50, INK, "right", true);
        p.spots.push({ ...at, act: () => this.reveal(e) });
      });
      if (more)
        p.button(
          {
            x: 28,
            y: p.H - 28 - 104,
            w: DOTS - 56,
            h: 104,
            act: () => this.leaf(1),
          },
          `More, ${page + 1} of ${pages}`,
        );
    });
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const P = new THREE.Vector3();
