import * as THREE from "three/webgpu";
import { freeObjects } from "../render/free";
import { buildPart } from "../render/partmesh";
import { INK, LIT, MUTE } from "../render/vrGlass";
import type { Aim } from "../render/vrPanel";
import {
  CATEGORIES,
  categoryOf,
  partDef,
  type PartDef,
} from "../vessel/catalog";
import { ispNow, type Craft } from "../vessel/craft";
import type { Bench, BenchState, Tool } from "./bench";
import { partPicture } from "./thumbs";
import { DOTS, RAIL, VrDrum, pictured, type Shell } from "./vrDrum";

/** Parts to a page, groups on the rail, ships in the list. */
const PER = 6;
const GROUPS = 6;
const ROWS = 7;
const n0 = (x: number) => Math.round(x).toLocaleString("en-US");
const tons = (kg: number) =>
  kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${n0(kg)} kg`;
/** A part's name as short as it goes. */
const nick = (d: PartDef) => {
  const s = d.short.replace(/\s*\(.*\)/, "").replace(/ engine$/, "");
  return s[0].toUpperCase() + s.slice(1);
};

export interface PaletteHost {
  /** A part is taken out, or let go of. */
  take(d: PartDef): void;
  release(): void;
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
  private cat = 0;
  private page = 0;
  /** Which of the groups are on the rail. */
  private set = 0;
  private opening = false;
  private parts: PartDef[] = [];
  /** The part pointed at, as it is, standing out from the glass. */
  private sample: { id: string; o: THREE.Group } | null = null;

  constructor(
    shell: Shell,
    private readonly bench: Bench,
    private readonly host: PaletteHost,
  ) {
    super(shell, "Build");
  }
  override sleep() {
    this.clear();
  }

  leaf(way: number) {
    if (this.pane === 2 && !this.opening) return;
    const last = this.opening
      ? Math.ceil(this.host.ships().length / ROWS)
      : Math.ceil(this.shown().length / PER);
    this.page = (this.page + way + last) % Math.max(1, last);
  }
  /** The groups that have parts, and the first of each. */
  private filled() {
    return CATEGORIES.flatMap((c, i) => {
      const first = this.parts.find((d) => categoryOf(d) === c.name);
      return first ? [{ i, first }] : [];
    });
  }
  private shown() {
    return this.parts.filter(
      (d) => categoryOf(d) === CATEGORIES[this.cat].name,
    );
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
    this.spin(dt);
    const s = this.bench.state();
    this.drawParts(s.version);
    this.drawTools(s);
    if (this.opening) this.drawShips();
    else this.drawShip(s);
    this.about(dt, s.holding);
  }

  private picture(d: PartDef) {
    return pictured(d.id, () => partPicture(d));
  }
  private listed = -1;
  private drawParts(version: number) {
    if (this.listed !== version) {
      this.listed = version;
      this.parts = this.bench.list();
    }
    const p = this.panes[0];
    const here = this.shown();
    const pages = Math.max(1, Math.ceil(here.length / PER));
    const page = Math.min(this.pane === 0 ? this.page : 0, pages - 1);
    const some = here.slice(page * PER, (page + 1) * PER);
    const groups = this.filled().slice(
      this.set * GROUPS,
      (this.set + 1) * GROUPS,
    );
    const need = [...some, ...groups.map((x) => x.first)];
    const got = need.filter((d) => this.picture(d)).length;
    const locks = some.map((d) => this.bench.lock(d));
    const key = [
      this.cat,
      this.set,
      page,
      got,
      locks.join(),
      some.map((d) => d.id),
    ];
    p.paint(key.join("|"), () => {
      const h = (p.H - 28) / (GROUPS + 1);
      this.rail(
        p,
        groups.map(({ i, first }) => ({
          name: CATEGORIES[i].name,
          img: this.picture(first),
          on: i === this.cat,
          act: () => {
            this.cat = i;
            this.page = 0;
          },
        })),
        h,
      );
      const more = () => {
        const all = Math.ceil(this.filled().length / GROUPS);
        this.set = (this.set + 1) % all;
      };
      p.button(
        { x: 12, y: 14 + GROUPS * h + 6, w: RAIL - 24, h: h - 18, act: more },
        "More",
      );
      const x0 = RAIL + 28;
      p.text(CATEGORIES[this.cat].name, x0 + 4, 58, 50, INK, "left", true);
      p.text(`${page + 1} of ${pages}`, DOTS - 34, 60, 32, MUTE, "right");
      this.tiles(
        p,
        some.map((d, i) => {
          const e = d.engine;
          const under = locks[i]
            ? "Locked"
            : e
              ? `${n0(e.thrustVac / 1000)} kN`
              : d.rTop + d.rBot > 0.5
                ? `${(2 * Math.max(d.rTop, d.rBot)).toFixed(1)} m`
                : tons(d.mass + d.prop);
          const img = this.picture(d);
          return { name: nick(d), under, img, dim: !!locks[i], id: d.id };
        }),
      );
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
    const key = JSON.stringify([cells, s.lying, this.host.real()]);
    p.paint(key, () => {
      p.text("Tools", 36, 58, 50, INK, "left", true);
      const w = (DOTS - 56 - 36) / 3;
      const h = (p.H - 108 - 28 - 54) / 4;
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
      p.button({ ...at(9), act: tools.undo }, "Undo", "A");
      p.button({ ...at(10), act: tools.redo }, "Redo");
    });
  }
  private drawShip(s: BenchState) {
    const p = this.panes[2];
    const f = s.facts;
    const key = JSON.stringify([f, s.craft.name, s.craft.parts.length, s.site]);
    p.paint(key, () => {
      const wide = DOTS - 56;
      p.text(s.craft.name, 36, 58, 50, INK, "left", true, 900);
      p.text(`${s.craft.parts.length} parts`, DOTS - 34, 60, 32, MUTE, "right");
      p.card(28, 108, wide, 250);
      p.text("Δv in vacuum", 62, 158, 34, MUTE);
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
        p.text(k, x + 32, 424, 32, MUTE);
        p.text(v, x + 30, 506, 76, INK, "left", true, w - 60);
      });
      const warn = f ? f.warn || "No warnings" : "Take a part to begin";
      p.card(28, 584, wide, 110);
      p.text(
        warn,
        62,
        640,
        38,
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
      p.button({ ...at(2), act: tools.save }, "Save");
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
    this.page = 0;
  }
  private drawShips() {
    const p = this.panes[2];
    const all = this.host.ships();
    const pages = Math.max(1, Math.ceil(all.length / ROWS));
    const page = Math.min(this.page, pages - 1);
    const some = all.slice(page * ROWS, (page + 1) * ROWS);
    p.paint(`open|${page}|${some.map((c) => c.name).join("|")}`, () => {
      p.text("Open", 36, 58, 50, INK, "left", true);
      p.text(`${page + 1} of ${pages}`, DOTS - 260, 60, 32, MUTE, "right");
      p.button(
        {
          x: DOTS - 228,
          y: 18,
          w: 200,
          h: 80,
          act: () => this.showShips(false),
        },
        "Back",
      );
      const h = (p.H - 118 - 28) / ROWS;
      some.forEach((c, i) => {
        const y = 118 + i * h;
        const act = () => {
          this.showShips(false);
          this.host.open(c);
        };
        p.card(28, y, DOTS - 56, h - 12);
        p.text(c.name, 64, y + h / 2 - 5, 42, INK, "left", true, 800);
        p.text(
          `${c.parts.length} parts`,
          DOTS - 64,
          y + h / 2 - 5,
          32,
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
    const says = this.saying();
    const { strip } = this;
    strip.group.visible = says || !!this.sample;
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
      const e = d.engine;
      const facts = [
        tons(d.mass + d.prop),
        ...(e
          ? [`${n0(e.thrustVac / 1000)} kN`, `Isp ${n0(ispNow(e).ispVac)} s`]
          : []),
        `${(2 * Math.max(d.rTop, d.rBot)).toFixed(2)} m wide`,
      ];
      this.words.until = 0;
      this.strip.paint(id + lock, () => {
        this.strip.text(d.name, 40, 46, 42, INK, "left", true, 944);
        const say = lock || facts.join("   ");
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
  private clear() {
    if (!this.sample) return;
    this.sample.o.removeFromParent();
    freeObjects(this.sample.o);
    this.sample = null;
  }
}
