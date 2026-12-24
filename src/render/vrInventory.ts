import * as THREE from "three/webgpu";
import { partThumb } from "../editor/thumbs";
import { PACK_DV } from "../sim/eva";
import {
  nearOf,
  order,
  places,
  type InvCtx,
  type Near,
  type Pick,
} from "../ui/invData";
import { defOf, kgOf } from "../vessel/inventory";
import type { Item } from "../vessel/items";
import type { Lying } from "../world/lying";
import {
  MOST_FREE,
  POCKETS,
  WORN,
  kitOf,
  shift,
  type Kit,
  type Place,
  type Worn,
} from "../vessel/kit";
import { Board, type Target } from "./vrPanel";
import { palmOf, type Hold } from "./vrHold";

/**
 * The inventory of the one outside, in a headset: the same things by the same rules as the page's (src/ui/inventory.ts, and
 * src/sim/kitCrew.ts which does them), drawn as one board of big tiles, the suit on the left and what is in reach on the right.
 * Touch a thing, then the place it goes: every place it can go is lit, the others dim.
 */
const W = 1000;
const TILE = 140;
const GAP = 12;
const COLS = 3;
const LEFT = 24;
const RIGHT = 520;
/** m wide on the board. */
const WIDE = 0.45;
/** Places drawn of one locker. */
const MOST_SHOWN = 12;
const WORNS: Worn[] = ["chute", "jet", "radio"];
const NAME: Record<Worn, string> = {
  chute: "Parachute",
  jet: "Jetpack",
  radio: "Radio",
};

interface Tile {
  x: number;
  y: number;
  id: string | null;
  n: number;
  label: string;
  /** Touching a thing picks it. */
  pick?: Pick;
  /** Touching the place puts what is picked there (part: the locker). */
  drop?: { to: Place; part?: number };
}
interface Source {
  item: Item;
  from: Place;
  part?: number;
  ref?: string;
}

/** What it asks of the headset's view. */
export interface HangsBoards {
  hangBoard(o: THREE.Object3D, far: number, up: number): void;
  readonly on: boolean;
}
const pics = new Map<string, HTMLImageElement>();

export class VrInventory {
  /** Drawn at a distance of an arm, where it was opened; the board's mesh is its child. */
  readonly group = new THREE.Group();
  private board: Board | null = null;
  private who: string | null = null;
  private focus: number | null = null;
  private picked: Pick | null = null;
  private since: string | null | undefined;
  private loaded = 0;
  /** What was drawn last: where the tiles are, for a hand that takes hold of one. */
  private cur: {
    tiles: Tile[];
    ctx: InvCtx;
    k: Kit;
    near: Near[];
    lying: Lying[];
  } | null = null;
  constructor(private readonly view: () => HangsBoards | null) {}

  get on() {
    return !!this.who;
  }
  /** In a headset the page's panel stays shut: the board is there instead. */
  active() {
    return !!this.view()?.on;
  }
  /** Opens it for this person, or shuts it if it is open for them. */
  toggle(id: string, part: number | null) {
    if (this.who === id && part === null) return this.close();
    this.who = id;
    this.focus = part;
    this.picked = null;
    this.since = undefined;
    this.group.removeFromParent();
    this.view()?.hangBoard(this.group, 0.55, -0.1);
  }
  close() {
    this.who = null;
    this.picked = null;
    this.group.removeFromParent();
  }
  /** Where the controllers may point. */
  readonly target: Target = (ray) =>
    this.who ? (this.board?.aim(ray) ?? null) : null;

  /** The tile under a point of the board's own plane (m, from its middle), if any. */
  private tileAt(x: number, y: number): Tile | null {
    const b = this.board;
    if (!b || !this.cur) return null;
    const px = (x / WIDE + 0.5) * W;
    const py = (0.5 - y / ((WIDE * b.H) / W)) * b.H;
    return (
      this.cur.tiles.find(
        (t) => px >= t.x && px <= t.x + TILE && py >= t.y && py <= t.y + TILE,
      ) ?? null
    );
  }
  /**
   * A hand that closes at the board: on a tile it takes the thing there, and letting go over a place puts it there (over nothing:
   * on the ground, where that can be); at the edge it takes the board, which then goes where the hand does.
   */
  grab(hand: THREE.Matrix4): Hold | null {
    const b = this.board;
    const c = this.cur;
    if (!this.who || !b || !c || !b.mesh.parent) return null;
    b.mesh.updateWorldMatrix(true, false);
    const local = (m: THREE.Matrix4) => b.mesh.worldToLocal(palmOf(m));
    const p = local(hand);
    const w = WIDE / 2;
    const h = (WIDE * b.H) / W / 2;
    const EDGE = 0.04;
    if (
      Math.abs(p.z) > 0.12 ||
      Math.abs(p.x) > w + EDGE ||
      Math.abs(p.y) > h + EDGE
    )
      return null;
    if (Math.abs(p.x) > w - EDGE || Math.abs(p.y) > h - EDGE) {
      const g = this.group;
      const from = palmOf(hand);
      const was = g.position.clone();
      return {
        move: (m) => {
          const d = palmOf(m).sub(from);
          if (g.parent)
            g.parent.worldToLocal(
              d.add(g.parent.getWorldPosition(new THREE.Vector3())),
            );
          g.position.copy(was).add(d);
        },
        drop() {},
      };
    }
    const t = this.tileAt(p.x, p.y);
    if (!t?.pick) return null;
    this.picked = t.pick;
    this.lastHand = hand.clone();
    return {
      move: (m) => {
        this.lastHand = m.clone();
      },
      drop: () => {
        const cur = this.cur;
        const hand2 = this.lastHand;
        if (!cur || !hand2) return;
        const q = local(hand2);
        const on = this.tileAt(q.x, q.y);
        const src = this.source(cur.k, cur.near, cur.lying);
        const to: Tile | null = on?.drop
          ? on
          : {
              x: 0,
              y: 0,
              id: null,
              n: 0,
              label: "",
              drop: { to: { at: "ground" } },
            };
        if (src && to.drop && this.fits(src, to, cur.ctx, cur.k, cur.near)) {
          const m = order(
            cur.ctx,
            this.who!,
            src.from,
            to.drop.to,
            this.count(src),
            to.drop.part ?? src.part,
            src.ref,
          );
          if (m) cur.ctx.send(m);
        }
        this.picked = null;
      },
    };
  }
  private lastHand: THREE.Matrix4 | null = null;
  private pic(id: string) {
    const have = pics.get(id);
    if (have) return have.complete ? have : null;
    const d = defOf(id);
    const img = new Image();
    pics.set(id, img);
    if (d)
      void partThumb(d).then((u) => {
        img.onload = () => this.loaded++;
        img.src = u;
      });
    return null;
  }

  /** Each frame. */
  tick(ctx: InvCtx) {
    const id = this.who;
    if (!id) return;
    this.board?.settle();
    this.since ??= ctx.view;
    const me =
      ctx.snap.crew.out.find((o) => o.id === id) ??
      ctx.snap.crew.aboard.find((c) => c.id === id);
    if (ctx.view === "map" || ctx.view !== this.since || !me)
      return this.close();
    const near = nearOf(ctx, id, this.focus);
    const lying = ctx.ground(id);
    const k = kitOf({ kit: me.kit });
    const tiles: Tile[] = [];
    let yl = 70;
    let yr = 70;
    const at = (i: number, x0: number, y0: number) => ({
      x: x0 + (i % COLS) * (TILE + GAP),
      y: y0 + Math.floor(i / COLS) * (TILE + GAP),
    });
    // The suit: what is worn, each in a place of its own; then the free places and both hands.
    WORNS.forEach((w, i) => {
      const here = k.worn.includes(w);
      tiles.push({
        ...at(i, LEFT, yl),
        id: here ? WORN[w] : null,
        n: 1,
        label: NAME[w],
        ...(here && { pick: { at: "worn", w } }),
        drop: { to: { at: "worn", w } },
      });
    });
    yl += TILE + GAP + 40;
    const free = places(k.items);
    for (let i = 0; i < POCKETS.slots + 1; i++) {
      const hands = i === POCKETS.slots;
      const c = hands ? null : free[i];
      const item = hands ? k.hands : c && k.items[c.at];
      tiles.push({
        ...at(i, LEFT, yl),
        id: item?.id ?? null,
        n: hands ? (k.hands?.n ?? 0) : (c?.n ?? 0),
        label: hands ? "Both hands" : "Free place",
        ...(item && {
          pick: hands ? { at: "hands" } : { at: "free", i: c!.at },
        }),
        drop: { to: hands ? { at: "hands" } : { at: "pocket", i: 0 } },
      });
    }
    yl += TILE + GAP;
    // What is in reach: each locker as a grid, then what lies on the ground.
    for (const n of near) {
      const lit = places(n.items);
      const shown = Math.min(n.lock.slots, MOST_SHOWN);
      for (let i = 0; i < shown; i++) {
        const c = lit[i];
        tiles.push({
          ...at(i, RIGHT, yr + 44),
          id: c ? n.items[c.at].id : null,
          n: c?.n ?? 0,
          label: n.name,
          ...(c && { pick: { at: "part", part: n.part, i: c.at } }),
          drop: { to: { at: "part", i: 0 }, part: n.part },
        });
      }
      yr += 44 + Math.ceil(shown / COLS) * (TILE + GAP) + 20;
    }
    lying.forEach((l, i) =>
      tiles.push({
        ...at(i, RIGHT, yr + 44),
        id: l.thing,
        n: l.n,
        label: "On the ground",
        pick: { at: "ground", ref: l.id },
        drop: { to: { at: "ground" } },
      }),
    );
    if (lying.length) yr += 44 + Math.ceil(lying.length / COLS) * (TILE + GAP);
    const H = Math.max(yl, yr) + 90;
    if (this.board?.H !== H) {
      this.board?.dispose();
      this.board = new Board(WIDE, (WIDE * H) / W, W, H);
      this.group.add(this.board.mesh);
    }
    const board = this.board;
    this.cur = { tiles, ctx, k, near, lying };
    const src = this.source(k, near, lying);
    const key = JSON.stringify([
      id,
      me.kit,
      near,
      lying,
      ctx.putOk(),
      this.picked,
      this.loaded,
    ]);
    board.draw(key, () => {
      board.text(
        `Suit · ${ctx.nameOf(id)}`,
        LEFT,
        36,
        34,
        "#e8eef6",
        440,
        true,
      );
      if (near.length || lying.length)
        board.text("In reach", RIGHT, 36, 34, "#e8eef6", 440, true);
      else board.text("Nothing in reach", RIGHT, 36, 30, "#8fa3bb");
      let ny = 70 + TILE + GAP + 22;
      board.text("Free places and hands", LEFT, ny, 26, "#8fa3bb", 440);
      let ly = 70;
      for (const n of near) {
        board.text(n.name, RIGHT, ly + 22, 28, "#8fa3bb", 440);
        ly +=
          44 +
          Math.ceil(Math.min(n.lock.slots, MOST_SHOWN) / COLS) * (TILE + GAP) +
          20;
      }
      if (lying.length)
        board.text("On the ground", RIGHT, ly + 22, 28, "#8fa3bb", 440);
      ny = H - 44;
      board.text(
        src
          ? `${defOf(src.item.id)?.name ?? "Unknown thing"} ×${src.item.n}, ${Math.round(kgOf([src.item]))} kg: touch where it goes`
          : "Touch a thing, then the place it goes",
        LEFT,
        ny,
        30,
        src ? "#ffb45c" : "#8fa3bb",
        W - 48,
        !!src,
      );
      for (const t of tiles) this.paint(board, t, ctx, k, near, src);
    });
  }

  /** What is picked, if it is still tthis. */
  private source(
    k: Kit,
    near: Near[],
    lying: { id: string; thing: string; n: number; kept?: Item["kept"] }[],
  ): Source | null {
    const p = this.picked;
    if (!p) return null;
    if (p.at === "worn")
      return k.worn.includes(p.w)
        ? { item: { id: WORN[p.w], n: 1 }, from: { at: "worn", w: p.w } }
        : null;
    if (p.at === "hands")
      return k.hands ? { item: k.hands, from: { at: "hands" } } : null;
    if (p.at === "free") {
      const item = k.items[p.i];
      return item ? { item, from: { at: "pocket", i: p.i } } : null;
    }
    if (p.at === "ground") {
      const l = lying.find((x) => x.id === p.ref);
      if (!l) return null;
      const item = { id: l.thing, n: l.n, ...(l.kept && { kept: l.kept }) };
      return { item, from: { at: "ground", item }, ref: p.ref };
    }
    const item = near.find((n) => n.part === p.part)?.items[p.i];
    return item ? { item, from: { at: "part", i: p.i }, part: p.part } : null;
  }

  /** Could what is picked go to this place? */
  private fits(
    src: Source,
    t: Tile,
    ctx: InvCtx,
    k: Kit,
    near: Near[],
  ): boolean {
    const d = t.drop;
    if (
      !d ||
      (src.from.at === d.to.at && src.part === d.part && src.from.at !== "worn")
    )
      return false;
    if (d.to.at === "ground")
      return ctx.putOk() && (!ctx.shared || src.from.at === "hands");
    const side =
      d.part === undefined ? null : near.find((n) => n.part === d.part);
    if (d.part !== undefined && !side) return false;
    if (src.from.at === "part" && d.to.at === "part") return false;
    const big = (defOf(src.item.id)?.packs?.volume ?? 99) > MOST_FREE;
    if (d.to.at === "pocket" && big) return false;
    const r = shift(
      { kit: structuredClone(k) },
      side ? { lock: side.lock, items: side.items } : null,
      src.from,
      d.to,
      this.count(src),
      PACK_DV,
      Infinity,
    );
    return r.ok;
  }
  /** One place's worth of a heap at a time. */
  private count(src: Source) {
    const stack = Math.max(1, defOf(src.item.id)?.packs?.stack ?? 1);
    return src.from.at === "part" || src.from.at === "pocket"
      ? Math.min(src.item.n, stack)
      : src.item.n;
  }

  private paint(
    board: Board,
    t: Tile,
    ctx: InvCtx,
    k: Kit,
    near: Near[],
    src: Source | null,
  ) {
    const me = this.who!;
    const mine =
      !!t.pick && JSON.stringify(t.pick) === JSON.stringify(this.picked);
    const to = src && t.drop && !mine && this.fits(src, t, ctx, k, near);
    const act = () => {
      if (to && src) {
        const m = order(
          ctx,
          me,
          src.from,
          t.drop!.to,
          this.count(src),
          t.drop!.part ?? src.part,
          src.ref,
        );
        this.picked = null;
        if (m) ctx.send(m);
      } else if (t.pick) this.picked = mine ? null : t.pick;
    };
    const live = to || t.pick;
    board.button(
      t.label,
      t.x,
      t.y,
      TILE,
      TILE,
      live ? act : null,
      mine ? "on" : to ? "main" : "plain",
      () => {
        const { g } = board;
        g.save();
        g.globalAlpha = src && !to && !mine ? 0.35 : 1;
        if (t.id) {
          const img = this.pic(t.id);
          if (img) g.drawImage(img, t.x + 10, t.y + 10, TILE - 20, TILE - 20);
          else
            board.text(
              (defOf(t.id)?.short ?? "?").slice(0, 6),
              t.x + TILE / 2,
              t.y + TILE / 2,
              26,
              "#e8eef6",
              TILE - 12,
              true,
              "center",
            );
          if (t.n > 1)
            board.text(
              `×${t.n}`,
              t.x + TILE - 10,
              t.y + TILE - 20,
              30,
              "#fff",
              TILE,
              true,
              "right",
            );
        } else if (!to)
          board.text(
            t.label.slice(0, 11),
            t.x + TILE / 2,
            t.y + TILE / 2,
            22,
            "#5d6b7d",
            TILE - 12,
            false,
            "center",
          );
        g.restore();
      },
    );
  }
}
