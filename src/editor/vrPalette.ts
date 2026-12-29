import { fullKg } from "../vessel/inventory";
import * as THREE from "three/webgpu";
import { freeObjects } from "../render/free";
import { buildPart } from "../render/partmesh";
import { INK, LIT, MUTE, SMALL, type Glass } from "../render/vrGlass";
import {
  canType,
  paintField,
  stopTyping,
  type,
  typing,
  Words,
} from "../render/vrType";
import type { Aim } from "../render/vrPanel";
import {
  CATEGORIES,
  categoryOf,
  partDef,
  type PartDef,
} from "../vessel/catalog";
import type { Craft } from "../vessel/craft";
import type { Bench, BenchState, Tool } from "./bench";
import type { GapStep } from "./gap";
import { partPicture } from "./thumbs";
import { VrPart } from "./vrPart";
import { SIGNS, signPath } from "./chrome";
import { isNamed, plainName, savedAs } from "./designs";
import { sourcesOf } from "./fromMods";
import { partFigures } from "./palette";
import { byKindAndSize } from "./partSize";
import {
  fits,
  inOrder,
  ORDERS,
  remembered,
  SIZE_CHOICES,
  sizeName,
  within,
  wordsIn,
  type Filter,
} from "./sortParts";
import { DOTS, VrDrum, pictured, type Shell } from "./vrDrum";

/** Parts to a page, keys of an opened filter to a page (in two columns), ships in the list, paints (in two columns). */
const PER = 6;
const KEYS = 20;
const ROWS = 7;
const PAINTS = 12;
/** The filter bar: how high, a key that says nothing, between keys. */
const BAR = 90;
const PLAIN = 132;
const GAP = 12;
/** Where the parts end and the bar that runs through their pages begins. */
const PAGES = DOTS - 96;
const n0 = (x: number) => Math.round(x).toLocaleString("en-US");
const tons = (kg: number) =>
  kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${n0(kg)} kg`;
/** A part's name as short as it goes. */
const nick = (d: PartDef) => {
  const s = d.short.replace(/\s*\(.*\)/, "").replace(/ engine$/, "");
  return s[0].toUpperCase() + s.slice(1);
};

/** The filters that open a list. */
type Menu = "cat" | "size" | "src" | "order";
/** A key of an opened list. */
interface Choice {
  name: string;
  /** Whose picture is beside it. */
  first?: PartDef;
  on: boolean;
  /** It has nothing in it. */
  none: boolean;
  act: () => void;
}
const SIGN = {
  cat: SIGNS.kind,
  size: SIGNS.size,
  src: SIGNS.source,
  order: SIGNS.sort,
  find: SIGNS.find,
  close: SIGNS.close,
};
const paths = new Map<keyof typeof SIGN, Path2D>();
/** One of the page's pictures, size dots across. */
function icon(
  p: Glass,
  name: keyof typeof SIGN,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  let path = paths.get(name);
  if (!path) paths.set(name, (path = signPath(SIGN[name])));
  const { g } = p;
  g.save();
  g.translate(x, y);
  g.scale(size / 24, size / 24);
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.lineCap = g.lineJoin = "round";
  g.stroke(path);
  g.restore();
}
/** The bar at the right of the parts or of a list: drag it to run through the pages. */
function pageBar(
  p: Glass,
  page: number,
  pages: number,
  to: (n: number) => void,
) {
  if (pages < 2) return;
  const y = 108;
  const h = p.H - y - 28;
  const own = Math.max(80, h / pages);
  const { g } = p;
  g.fillStyle = "rgba(255,255,255,.12)";
  g.beginPath();
  g.roundRect(PAGES + 30, y, 30, h, 15);
  g.fill();
  g.fillStyle = LIT;
  g.beginPath();
  g.roundRect(PAGES + 22, y + ((h - own) * page) / (pages - 1), 46, own, 23);
  g.fill();
  p.spots.push({
    x: PAGES + 10,
    y,
    w: DOTS - PAGES - 10,
    h,
    slide: (_, v) => to(Math.min(pages - 1, Math.floor(v * pages))),
  });
}

export interface PaletteHost {
  /** A part is taken out, or let go of. */
  take(d: PartDef): void;
  release(): void;
  /** A copy of that part into the hand: it stays there until the next pull. */
  copy(id: number): void;
  /** The ships there are to open. */
  ships(): Craft[];
  open(c: Craft): void;
  rollOut(): void;
  /** The ship is as large as it will be. */
  real(): boolean;
  size(): void;
}

/** The palette for a ship: parts, tools, and the ship as a whole. */
export class VrPalette extends VrDrum {
  /** The part a hand points at (its id), for what the thrusters' overlay says of it. */
  pointed: number | null = null;
  private opening = false;
  private shipPage = 0;
  /** The ship's paints are where the tools are. */
  private painting = false;
  private paintPage = 0;
  /** What of the parts is wanted, and in what order. */
  private readonly want: Filter = { cat: "", size: "", src: "", words: [] };
  private order = "type";
  private typed = "";
  private searching = false;
  /** The filter whose list is over the parts. "": none. */
  private menu: Menu | "" = "";
  private page = 0;
  private menuPage = 0;
  /** All the parts there are, as listed; where each stands in that list; those wanted, in order. */
  private parts: PartDef[] = [];
  private readonly rank = new Map<string, number>();
  private here: PartDef[] = [];
  private sources: ReturnType<typeof sourcesOf> = null;
  private priced = false;
  /** The wanted have to be worked out anew. */
  private stale = true;
  /** Counts up with each change of what the parts pane says. */
  private stamp = 0;
  /** The part pointed at, as it is, standing out from the glass. */
  private sample: { id: string; o: THREE.Group } | null = null;

  constructor(
    shell: Shell,
    private readonly bench: Bench,
    private readonly host: PaletteHost,
    /** While it asks for one part, there is nothing here but those it offers. */
    private readonly gap: GapStep,
  ) {
    super(shell, "Build");
    this.part = new VrPart({
      bench,
      copy: (id) => host.copy(id),
      say: (text) => this.say(text),
    });
  }
  /** The settings of one part, in place of the parts there are. */
  private readonly part: VrPart;
  /** What the ship is to be called, while that is asked. */
  private readonly naming = new Words();
  get setting() {
    return this.part.on;
  }
  /** Of that part (null: of none any more). */
  settings(id: number | null) {
    if (id === null) return this.part.close();
    this.shut();
    this.part.open(id);
    this.show(0);
  }
  override toBox() {
    return this.part.id === null ? [] : this.bench.part.twins(this.part.id);
  }
  override sleep() {
    this.naming.close();
    this.part.sleep();
    this.shut();
    this.clear();
  }
  /** No list open, and no keyboard. */
  private shut() {
    if (this.searching) stopTyping();
    if (!this.menu) return;
    this.menu = "";
    this.stamp++;
  }

  protected override keys() {
    const { gap } = this;
    if (!gap.on) return super.keys();
    const fly = gap.now!.filled ? () => gap.fly() : undefined;
    return [
      { name: "Back", on: false, act: () => gap.back() },
      { name: "Fly", on: !!fly, act: fly },
    ];
  }
  override turn(way: number) {
    if (!this.gap.on) super.turn(way);
  }
  private asked: string | null = null;
  /** The gap is another, or there is none any more: the parts are too. */
  private ask() {
    const { now } = this.gap;
    const key = now?.parts.join() ?? null;
    if (key !== this.asked) {
      this.asked = key;
      this.settings(null);
      this.shut();
      this.show(0);
      this.listed = -1;
    }
    this.paintRow();
  }

  leaf(way: number) {
    if (this.pane === 0 && this.part.on) return this.part.leaf(way);
    const turned = (at: number, n: number, per: number) => {
      const last = Math.max(1, Math.ceil(n / per));
      return (Math.min(at, last - 1) + way + last) % last;
    };
    if (this.pane === 1 && this.painting) {
      const n = this.bench.paint().options.length;
      this.paintPage = turned(this.paintPage, n, PAINTS);
    }
    if (this.pane === 2 && this.opening) {
      const n = this.host.ships().length;
      this.shipPage = turned(this.shipPage, n, ROWS);
    }
    if (this.pane !== 0) return;
    if (this.menu)
      this.menuPage = turned(this.menuPage, this.choices().length, KEYS);
    else this.page = turned(this.page, this.here.length, PER);
    this.stamp++;
  }
  protected takes(far: number, id: string): Aim | null {
    const d = partDef(id);
    return {
      far,
      press: () => this.host.take(d),
      drag: () => {},
      drop: () => this.host.release(),
    };
  }
  /** The part pointed at, near enough to take. */
  partAt(ray: THREE.Raycaster): PartDef | null {
    const id = this.idAt(ray);
    return id ? partDef(id) : null;
  }

  update(dt: number) {
    this.ask();
    this.spin(dt);
    const s = this.bench.state();
    // (a part in hand or another pane: the keyboard is in the way, the letters stay. A part's settings have shut it already)
    const away = this.pane !== 0;
    if (this.searching && !this.naming.on && typing() && (away || s.holding))
      stopTyping();
    if (away && this.menu) this.shut();
    if (this.part.on) this.part.draw(this.panes[0]);
    else this.drawParts(s.version);
    if (this.painting) this.drawPaints();
    else this.drawTools(s);
    if (this.opening) this.drawShips();
    else if (this.naming.on) this.naming.draw(this.panes[2]);
    else this.drawShip(s);
    this.about(dt, s.holding);
  }

  private picture(d: PartDef) {
    return pictured(d.id, () => partPicture(d));
  }
  private listed = -1;
  private recent = 0;
  /** The parts again, after a change of the ship's or the world's. */
  private relist(version: number) {
    if (this.listed !== version) {
      this.listed = version;
      const only = this.gap.now?.parts;
      const list = only ? only.map(partDef) : this.bench.list();
      // As the page lists them: by kind and size, what comes later at the end.
      const late = list.filter((d) => !this.rank.has(d.id));
      if (!this.rank.size) late.sort(byKindAndSize);
      for (const d of late) this.rank.set(d.id, this.rank.size);
      list.sort((a, b) => this.rank.get(a.id)! - this.rank.get(b.id)!);
      const priced = !!list[0] && this.bench.price(list[0]) !== null;
      const same =
        list.length === this.parts.length &&
        list.every((d, i) => d === this.parts[i]);
      if (!same || priced !== this.priced) {
        this.parts = list;
        this.priced = priced;
        this.sources = sourcesOf(list);
        if (!priced && this.order === "cost") this.order = "type";
        this.stale = true;
      }
      this.stamp++; // (what is locked may have changed)
    }
    if (this.order === "recent" && this.recent !== remembered)
      this.stale = true;
    if (!this.stale) return;
    this.stale = false;
    this.recent = remembered;
    this.here = inOrder(
      this.parts.filter((d) => this.gap.on || fits(d, this.want)),
      (d) => d,
      this.order,
      (d) => this.bench.price(d) ?? 0,
    );
    this.stamp++;
  }
  /** A filter or the order was changed. */
  private changed() {
    this.page = 0;
    this.stale = true;
    this.stamp++;
  }

  /** The keys of the list that is open. */
  private choices(): Choice[] {
    const { want, menu } = this;
    const choice = (
      name: string,
      on: boolean,
      set: () => void,
      none = false,
      first?: PartDef,
    ): Choice => ({
      name,
      first,
      on,
      none,
      act: () => {
        set();
        this.menu = "";
        this.changed();
      },
    });
    if (menu === "order")
      return ORDERS.filter(([k]) => k !== "cost" || this.priced).map(([k, n]) =>
        choice(n, this.order === k, () => (this.order = k)),
      );
    if (menu === "src") {
      const { top, groups } = this.sources!;
      return [...top, ...groups.flatMap((g) => g.mods)].map((x) =>
        choice(x.name, want.src === x.src, () => (want.src = x.src)),
      );
    }
    const has = within(this.parts, want.src);
    if (menu === "size")
      return SIZE_CHOICES.map((s) =>
        choice(
          sizeName(s),
          want.size === s,
          () => (want.size = s),
          !has.size(s),
        ),
      );
    return ["", ...CATEGORIES.map((c) => c.name)].map((c) => {
      const of = (d: PartDef) => categoryOf(d) === c;
      const first =
        this.parts.find(
          (d) => of(d) && fits(d, { ...want, cat: c, size: "", words: [] }),
        ) ?? this.parts.find(of);
      return choice(
        c || "All kinds",
        want.cat === c,
        () => (want.cat = c),
        !has.kind(c),
        first,
      );
    });
  }

  /** What is on the pane's page now: keys of a list, or parts; and whose pictures that takes. */
  private made = -1;
  private cut: Choice[] = [];
  private some: PartDef[] = [];
  private pics: PartDef[] = [];
  private pages = 1;
  private drawParts(version: number) {
    this.relist(version);
    if (this.made !== this.stamp) {
      this.made = this.stamp;
      const all = this.menu ? this.choices() : this.here;
      const per = this.menu ? KEYS : PER;
      this.pages = Math.max(1, Math.ceil(all.length / per));
      const at = Math.min(
        this.menu ? this.menuPage : this.page,
        this.pages - 1,
      );
      if (this.menu) this.menuPage = at;
      else this.page = at;
      const from = at * per;
      this.cut = this.menu ? (all as Choice[]).slice(from, from + per) : [];
      this.some = this.menu ? [] : this.here.slice(from, from + per);
      this.pics = this.menu
        ? this.cut.flatMap((c) => c.first ?? [])
        : this.some;
    }
    let got = 0;
    for (const d of this.pics) if (this.picture(d)) got++;
    const p = this.panes[0];
    const caret = typing() && !this.naming.on;
    p.paint(`parts|${this.stamp}|${got}|${caret}|${canType()}`, () => {
      const { now } = this.gap;
      if (now) this.title(p, now.title, "Take one");
      else if (this.searching) this.drawSearch(p);
      else this.drawBar(p);
      if (this.menu) this.drawMenu(p);
      else this.drawFound(p);
    });
  }
  /** An icon key each; one that is set lights up and says what it is set to. */
  private drawBar(p: Glass) {
    const { cat, size, src } = this.want;
    const order = ORDERS.find(([k]) => k === this.order)![1];
    const from = [
      ...(this.sources?.top ?? []),
      ...(this.sources?.groups.flatMap((g) => g.mods) ?? []),
    ].find((x) => x.src === src);
    const keys: { id: Menu | "find"; says: string }[] = [
      ...(canType() ? [{ id: "find" as const, says: "" }] : []),
      { id: "cat", says: cat },
      { id: "size", says: size && sizeName(size) },
      ...(this.sources
        ? [
            {
              id: "src" as const,
              says: src ? (from?.name.replace("All ", "") ?? "") : "",
            },
          ]
        : []),
      {
        id: "order",
        says:
          this.order === "type"
            ? ""
            : order.split(",")[0].replace("Recently used", "Recent"),
      },
    ];
    // Those that say something share the room, by how much they have to say.
    p.g.font = `700 ${SMALL}px ui-sans-serif, system-ui, sans-serif`;
    const need = keys.map((k) =>
      k.says ? p.g.measureText(k.says).width + 92 : 0,
    );
    const lit = need.filter((n) => n).length;
    const room = DOTS - 56 - GAP * (keys.length - 1);
    const free = room - PLAIN * (keys.length - lit);
    // (the longest give way first)
    let left = free;
    let most = Infinity;
    [...need]
      .filter((n) => n)
      .sort((a, b) => a - b)
      .every((n, i) => {
        if (n * (lit - i) > left) return ((most = left / (lit - i)), false);
        return ((left -= n), true);
      });
    const spare = most === Infinity && lit ? left / lit : 0;
    let x = 28;
    keys.forEach(({ id, says }, i) => {
      const w = says
        ? Math.min(need[i], most) + spare
        : lit
          ? PLAIN
          : room / keys.length;
      const on = !!says || this.menu === id;
      p.card(x, 12, w, BAR, on);
      const c = on ? LIT : INK;
      if (says) {
        const wide = Math.min(w - 92, need[i] - 92);
        const at = x + (w - wide - 60) / 2;
        icon(p, id, at, 33, 48, c);
        p.text(says, at + 60, 59, SMALL, c, "left", true, wide + 1);
      } else icon(p, id, x + w / 2 - 26, 31, 52, c);
      const act =
        id === "find"
          ? () => this.search()
          : () => {
              this.menu = this.menu === id ? "" : id;
              this.menuPage = 0;
              this.stamp++;
            };
      p.spots.push({ x, y: 12, w, h: BAR, act });
      x += w + GAP;
    });
  }
  /** The bar while words are looked for: what is typed, how many fit, and the way out. */
  private drawSearch(p: Glass) {
    const x = DOTS - 28 - PLAIN;
    paintField(
      p,
      { x: 28, y: 12, w: x - GAP - 28, h: BAR },
      this.typed,
      () => this.search(),
      `${this.here.length} found`,
    );
    p.card(x, 12, PLAIN, BAR);
    icon(p, "close", x + PLAIN / 2 - 26, 31, 52, INK);
    const act = () => {
      stopTyping();
      this.searching = false;
      this.find("");
    };
    p.spots.push({ x, y: 12, w: PLAIN, h: BAR, act });
  }
  private find(text: string) {
    this.typed = text;
    this.want.words = wordsIn(text);
    this.changed();
  }
  /** The keyboard comes up, for the first time or again. */
  private search() {
    this.searching = true;
    this.stamp++;
    type({ value: this.typed, max: 40, typed: (text) => this.find(text) });
  }
  private drawMenu(p: Glass) {
    const paged = this.pages > 1;
    const w = ((paged ? PAGES : DOTS - 28) - 28 - GAP) / 2;
    const rows = Math.ceil(Math.min(KEYS, this.choices().length) / 2);
    const h = Math.min(150, (p.H - 108 - 28 - GAP * (rows - 1)) / rows);
    this.cut.forEach(({ name, first, on, none, act }, i) => {
      const x = 28 + (i % 2) * (w + GAP);
      const y = 108 + Math.floor(i / 2) * (h + GAP);
      p.card(x, y, w, h, on);
      const img = first && this.picture(first);
      const k = h - 8;
      p.g.globalAlpha = none ? 0.35 : 1;
      if (img) p.g.drawImage(img, x + 10, y + 4, k, k);
      p.g.globalAlpha = 1;
      const at = this.menu === "cat" ? x + k + 28 : x + 34;
      const c = on ? LIT : none ? "#5d6b7d" : INK;
      p.text(name, at, y + h / 2, 48, c, "left", true, x + w - at - 14);
      p.spots.push({ x, y, w, h, act });
    });
    pageBar(p, this.menuPage, this.pages, (n) => {
      this.menuPage = n;
      this.stamp++;
    });
  }
  /** Six of the wanted parts, over the whole width. */
  private drawFound(p: Glass) {
    if (!this.here.length) {
      p.text("No parts match", DOTS / 2, 420, 64, INK, "center", true);
      const act = () => {
        stopTyping();
        this.searching = false;
        Object.assign(this.want, { cat: "", size: "", src: "" });
        this.order = "type";
        this.find("");
      };
      p.button({ x: 390, y: 520, w: 500, h: 150, act }, "Clear filters");
      return;
    }
    const w = (PAGES - 28 - 36) / 3;
    const h = (p.H - 108 - 28 - 18) / 2;
    this.some.forEach((d, i) => {
      const x = 28 + (i % 3) * (w + 18);
      const y = 108 + Math.floor(i / 3) * (h + 18);
      const lock = this.bench.lock(d);
      const e = d.engine;
      const under = lock
        ? "Locked"
        : e
          ? `${n0(e.thrustVac / 1000)} kN`
          : d.rTop + d.rBot > 0.5
            ? `${(2 * Math.max(d.rTop, d.rBot)).toFixed(1)} m`
            : tons(fullKg(d));
      p.card(x, y, w, h);
      p.g.globalAlpha = lock ? 0.35 : 1;
      const k = Math.min(w - 8, h - 124);
      const img = this.picture(d);
      if (img) p.g.drawImage(img, x + (w - k) / 2, y + 8, k, k);
      const mid = x + w / 2;
      p.text(nick(d), mid, y + h - 86, SMALL, INK, "center", true, w - 16);
      p.g.globalAlpha = lock ? 0.7 : 1;
      p.text(under, mid, y + h - 34, SMALL, MUTE, "center", false, w - 16);
      p.g.globalAlpha = 1;
      p.spots.push({ x, y, w, h, id: d.id });
    });
    pageBar(p, this.page, this.pages, (n) => {
      this.page = n;
      this.stamp++;
    });
  }
  private drawTools(s: BenchState) {
    const p = this.panes[1];
    const { tools } = this.bench;
    const mark = (on: boolean) => (on ? "Marker on" : "Marker off");
    const cells: [string, string, boolean, Tool][] = [
      ["Symmetry", s.sym, s.sym !== "Off", "sym"],
      ["Snap", s.snap ? "On" : "Off", s.snap, "snap"],
      ["Turn by", `${s.angle}°`, false, "angle"],
      ["Mass", mark(s.mass), s.mass, "mass"],
      ["Lift", mark(s.lift), s.lift, "lift"],
      ["Thrust", mark(s.thrust), s.thrust, "thrust"],
    ];
    // (the thrusters' overlay has its key's row under the tools, and under that what it says, wrapped across the pane)
    const said = s.rcs ? this.bench.balance(this.pointed) : [];
    const key = JSON.stringify([cells, s.rcs, said, s.lying, this.host.real()]);
    p.paint(key, () => {
      p.text("Tools", 36, 58, 50, INK, "left", true);
      const w = (DOTS - 56 - 36) / 3;
      const h = s.rcs ? 116 : (p.H - 108 - 28 - 54) / 4;
      const at = (i: number) => ({
        x: 28 + (i % 3) * (w + 18),
        y: 108 + Math.floor(i / 3) * (h + 18),
        w,
        h,
      });
      cells.forEach(([a, b, on, t], i) =>
        p.button({ ...at(i), act: tools[t] }, a, b, on ? "on" : "plain"),
      );
      p.button(
        { ...at(6), act: tools.lay },
        s.lying ? "Stand it up" : "Lay down",
      );
      p.button(
        { ...at(7), act: () => this.host.size() },
        this.host.real() ? "Toy size" : "Real size",
      );
      p.button({ ...at(8), act: () => this.showPaints(true) }, "Paint");
      p.button({ ...at(9), act: tools.undo }, "Undo", "A");
      p.button({ ...at(10), act: tools.redo }, "Redo");
      p.button(
        { ...at(11), act: tools.rcs },
        "RCS balance",
        mark(s.rcs),
        s.rcs ? "on" : "plain",
      );
      if (s.rcs)
        p.button({ ...at(12), act: tools.balance }, "Balance", "thrusters");
      said.reduce(
        (y, line) => this.wrap(p, line, 36, y, SMALL, 50),
        at(15).y + 26,
      );
    });
  }
  private showPaints(on: boolean) {
    this.painting = on;
    this.paintPage = 0;
  }
  /** The ship's paints by name, as the page lists them: the one it wears lit. */
  private drawPaints() {
    const p = this.panes[1];
    const { value, options, set } = this.bench.paint();
    const pages = Math.max(1, Math.ceil(options.length / PAINTS));
    const page = Math.min(this.paintPage, pages - 1);
    const some = options.slice(page * PAINTS, (page + 1) * PAINTS);
    const ids = some.map((o) => o.id).join();
    p.paint(`paint|${value}|${page}|${pages}|${ids}`, () => {
      p.text("Paint", 36, 58, 50, INK, "left", true);
      this.backKey(p, () => this.showPaints(false));
      const rows = PAINTS / 2;
      const w = (PAGES - 28 - 18) / 2;
      const h = (p.H - 108 - 28 - (rows - 1) * 18) / rows;
      some.forEach(({ id, name }, i) => {
        const x = 28 + (i % 2) * (w + 18);
        const y = 108 + Math.floor(i / 2) * (h + 18);
        const spot = { x, y, w, h, act: () => set(id) };
        p.button(spot, name, "", id === value ? "on" : "plain");
      });
      pageBar(p, page, pages, (n) => (this.paintPage = n));
    });
  }
  /** At the top right of a list that took a pane's place. */
  private backKey(p: Glass, act: () => void) {
    // (not p.button: its words are smaller on a key this low)
    const back = { x: DOTS - 228, y: 18, w: 200, h: 80 };
    p.card(back.x, back.y, back.w, back.h);
    p.text("Back", DOTS - 128, 58, SMALL, INK, "center", true);
    p.spots.push({ ...back, act });
  }
  private askName() {
    const { name } = this.bench.state().craft;
    this.naming.ask({
      title: "Name",
      right: "Saves the ship too",
      value: name === "Untitled" ? "" : name,
      max: 40,
      ok: "Save",
      note: (text) => {
        if (!text) return null;
        const as = savedAs(text);
        if (as.replaces) return { text: `Replaces ${text}`, good: false };
        return as.name === text
          ? { text: "A new name, so a new ship", good: true }
          : { text: `Saved as ${as.name}`, good: true };
      },
      done: (text) => {
        this.bench.name(text);
        this.bench.tools.save();
      },
    });
  }
  /** One that nobody has named yet asks for its name first; where nothing can be typed it gets one by itself. */
  private save() {
    const { craft } = this.bench.state();
    if (!isNamed(craft) && canType()) return this.askName();
    if (craft.name === "Untitled") this.bench.name(plainName());
    this.bench.tools.save();
  }
  private drawShip(s: BenchState) {
    const p = this.panes[2];
    const f = s.facts;
    const key = JSON.stringify([
      f,
      s.craft.name,
      s.craft.parts.length,
      s.site,
      canType(),
    ]);
    p.paint(key, () => {
      const wide = DOTS - 56;
      if (canType()) {
        const at = { x: 28, y: 14, w: 880, h: 82 };
        p.card(at.x, at.y, at.w, at.h);
        p.spots.push({ ...at, act: () => this.askName() });
      }
      p.text(s.craft.name, 54, 58, 50, INK, "left", true, 830);
      const n = s.craft.parts.length;
      p.text(`${n} parts`, DOTS - 34, 60, SMALL, MUTE, "right");
      p.card(28, 108, wide, 250);
      p.text("Δv in vacuum", 62, 158, SMALL, MUTE);
      p.text(f ? `${n0(f.dv)} m/s` : "—", 58, 268, 140, INK, "left", true);
      const w = (wide - 36) / 3;
      (
        [
          ["Thrust to weight", f?.twr ? f.twr.toFixed(2) : "—"],
          ["Mass", f ? tons(f.mass) : "—"],
          ["Height", f ? `${f.height.toFixed(1)} m` : "—"],
        ] as const
      ).forEach(([k, v], i) => {
        const x = 28 + i * (w + 18);
        p.card(x, 376, w, 190);
        p.text(k, x + 32, 424, SMALL, MUTE, "left", false, w - 48);
        p.text(v, x + 30, 506, 76, INK, "left", true, w - 60);
      });
      const warn = f ? f.warn || "No warnings" : "Take a part to begin";
      p.card(28, 584, wide, 110);
      p.text(
        warn,
        62,
        640,
        SMALL,
        f?.warn ? "#ff9a7a" : INK,
        "left",
        false,
        wide - 70,
      );
      const y = 712;
      const h = p.H - y - 28;
      const b = (wide - 54) / 5;
      const { tools } = this.bench;
      const at = (i: number) => ({ x: 28 + i * (b + 18), y, w: b, h });
      p.button({ ...at(0), act: tools.fresh }, "New");
      p.button({ ...at(1), act: () => this.showShips(true) }, "Open");
      p.button({ ...at(2), act: () => this.save() }, "Save");
      const x = at(3).x;
      p.button(
        { x, y, w: DOTS - 28 - x, h, act: () => this.host.rollOut() },
        "ROLL OUT",
        s.site ?? "",
        "main",
      );
    });
  }
  private showShips(on: boolean) {
    this.opening = on;
    this.shipPage = 0;
  }
  private drawShips() {
    const p = this.panes[2];
    const all = this.host.ships();
    const pages = Math.max(1, Math.ceil(all.length / ROWS));
    const page = Math.min(this.shipPage, pages - 1);
    const some = all.slice(page * ROWS, (page + 1) * ROWS);
    p.paint(`open|${page}|${some.map((c) => c.name).join("|")}`, () => {
      p.text("Open", 36, 58, 50, INK, "left", true);
      p.text(`${page + 1} of ${pages}`, DOTS - 260, 60, SMALL, MUTE, "right");
      this.backKey(p, () => this.showShips(false));
      const h = (p.H - 118 - 28) / ROWS;
      some.forEach((c, i) => {
        const y = 118 + i * h;
        const act = () => {
          this.showShips(false);
          this.settings(null);
          this.host.open(c);
        };
        p.card(28, y, DOTS - 56, h - 12);
        p.text(c.name, 64, y + h / 2 - 5, 48, INK, "left", true, 800);
        p.text(
          `${c.parts.length} parts`,
          DOTS - 64,
          y + h / 2 - 5,
          SMALL,
          MUTE,
          "right",
        );
        p.spots.push({ x: 28, y, w: DOTS - 56, h: h - 12, act });
      });
    });
  }

  /** The part pointed at for a moment: it stands out from its tile, and the strip says what it is. */
  private about(dt: number, holding: boolean) {
    const id = holding ? undefined : this.hot?.spot.id;
    const { strip } = this;
    strip.group.visible = !!this.sample;
    if (!id || this.hotFor < 0.12) {
      if (!id) this.clear();
      return;
    }
    const d = partDef(id);
    if (this.sample?.id !== id) {
      this.clear();
      const o = new THREE.Group();
      const m = buildPart(d);
      const box = new THREE.Box3().setFromObject(m);
      m.position.sub(box.getCenter(new THREE.Vector3()));
      o.add(m);
      o.scale.setScalar(0.075 / box.getSize(new THREE.Vector3()).length() || 1);
      o.position.copy(this.hot!.pane.middle(this.hot!.spot));
      o.position.y += 0.02;
      o.position.z = 0.045;
      this.hot!.pane.group.add(o);
      this.sample = { id, o };
      const lock = this.bench.lock(d);
      const { rows } = partFigures(d, this.bench.price(d));
      this.strip.paint(id + lock, () => {
        this.strip.text(d.name, 40, 46, 42, INK, "left", true, 944);
        const say = lock || this.fitting(rows);
        this.strip.text(
          say,
          40,
          104,
          34,
          lock ? LIT : MUTE,
          "left",
          false,
          944,
        );
      });
      this.strip.group.visible = true;
    }
    this.sample.o.rotation.y += dt * 0.9;
  }
  /** As many of the figures as the strip's line holds. */
  private fitting(rows: [string, string][]) {
    const { g } = this.strip;
    g.font = "400 34px ui-sans-serif, system-ui, sans-serif";
    let line = "";
    for (const [k, v] of rows) {
      const more = `${line}${line && "   "}${k} ${v}`;
      if (line && g.measureText(more).width > 944) break;
      line = more;
    }
    return line;
  }
  private clear() {
    if (!this.sample) return;
    this.sample.o.removeFromParent();
    freeObjects(this.sample.o);
    this.sample = null;
  }
}
