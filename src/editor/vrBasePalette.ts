import type * as THREE from "three/webgpu";
import type { Work } from "../progress/steps";
import { buildBuilding, nameOf } from "../render/base";
import { INK, LIT, MUTE, SMALL, type Glass } from "../render/vrGlass";
import type { Aim } from "../render/vrPanel";
import { Words, canType } from "../render/vrType";
import { BODIES } from "../sim/bodies";
import {
  KINDS,
  MOST,
  buildingOf,
  isRunway,
  type Built,
  type BuildingKind,
} from "../terrain/base";
import { fmtKg } from "../vessel/resources";
import { latLon } from "../world/sites";
import { weighs } from "../world/stock";
import type { Balance } from "../world/colony";
import {
  balanceLines,
  holding,
  materialSays,
  repairSays,
  type BaseHost,
  type BaseRules,
} from "./baseRules";
import { picture } from "./thumbs";
import { WORKS, limit } from "./upgrades";
import { DOTS, RAIL, VrDrum, pictured, type Shell } from "./vrDrum";
import { BAD, GOOD, RIDGE, type VrGlobe } from "./vrGlobe";
import { BASES } from "../progress/steps";

const GROUPS: { name: string; of: (k: BuildingKind) => boolean }[] = [
  { name: "Assembly", of: (k) => buildingOf(k).work === "assembly" },
  { name: "Hangars", of: (k) => buildingOf(k).work === "hangar" },
  { name: "Garages", of: (k) => buildingOf(k).work === "garage" },
  { name: "Runways", of: (kind) => isRunway({ kind }) },
  {
    name: "Services",
    of: (k) => !buildingOf(k).work && !isRunway({ kind: k }),
  },
];

export interface BasePaletteHost extends BaseHost {
  site(): { name: string } | null;
  take(kind: BuildingKind): void;
  release(): void;
  /** The one that is picked, and what can be done to it. */
  picked(): Built | null;
  turn(): void;
  remove(): void;
  doors(): void;
  undo(): void;
  /** All of the base on the table again. */
  whole(): void;
  upgrade(work: Work): void;
  /** Back to the ship. */
  ship(): void;
  /** Up while a site is being chosen. */
  globe(): VrGlobe | null;
  /** Make the site that is picked on it. */
  build(): void;
  /** There is any choosing of a site. */
  choice(): boolean;
  /** To the globe, for another site, and from it back to this one. */
  change(): void;
  back(): void;
}
/** Names that don't fit a tile, as it says them. */
const SHORT: Partial<Record<BuildingKind, string>> = {
  assembly: "Vehicle assembly",
  comms: "Comms center",
};
/** Worlds to a page of them. */
const PAGE = 8;

/** The palette for a base: buildings, the one that is picked, and the base as a whole. */
export class VrBasePalette extends VrDrum {
  private set = 1;
  /** How the base stands, asked once a second. */
  private books: Balance | null = null;
  private asked = 0;
  private askedOf: Built[] | null = null;
  private readonly asking = new Words();
  constructor(
    shell: Shell,
    private readonly host: BasePaletteHost,
    private readonly rules: BaseRules,
  ) {
    super(shell, "Base");
  }
  sleep() {
    this.asking.close();
  }
  leaf(way: number) {
    const g = this.host.globe();
    if (g && g.worlds !== null) {
      const pages = Math.ceil(g.choices.length / PAGE);
      g.openWorlds((g.worlds + way + pages) % pages);
    } else if (this.pane === 0)
      this.set = (this.set + way + GROUPS.length) % GROUPS.length;
  }
  protected takes(far: number, id: string): Aim {
    return {
      far,
      press: () => this.host.take(id as BuildingKind),
      drag: () => {},
      drop: () => this.host.release(),
    };
  }
  kindAt(ray: THREE.Raycaster) {
    return this.idAt(ray) as BuildingKind | null;
  }
  update(dt: number) {
    this.spin(dt);
    const g = this.host.globe();
    // (whichever pane faces the player says it)
    if (g) for (const p of this.panes) this.drawChoosing(p, g);
    else {
      this.asking.close();
      this.drawKinds();
      this.ask(dt);
      this.drawPicked();
      this.drawSite();
    }
    const id = this.hot?.spot.id as BuildingKind | undefined;
    const about = !g && id && this.hotFor > 0.12;
    if (about)
      this.strip.paint(id, () => {
        const { strip } = this;
        strip.text(nameOf(id), 40, 26, SMALL, INK, "left", true, 944);
        // (as many of its sentences as two lines hold)
        const [first, ...more] = buildingOf(id).about.split(/(?<=\.) /);
        let about = first;
        for (const s of more)
          if (`${about} ${s}`.length <= 76) about = `${about} ${s}`;
          else break;
        this.wrap(strip, about, 40, 76, SMALL, 40, MUTE);
      });
    this.strip.group.visible = !!about;
  }

  private img(k: BuildingKind) {
    return pictured(`base:${k}`, () =>
      picture(() => buildBuilding(k, false, 1)),
    );
  }
  private drawKinds() {
    const p = this.panes[0];
    const kinds = KINDS.filter((k) => !buildingOf(k).core);
    const groups = GROUPS.map((x) => kinds.filter(x.of));
    const here = groups[this.set];
    const need = [...here, ...groups.map((x) => x[0])];
    const got = need.filter((k) => this.img(k)).length;
    const mat = this.host.material();
    const whys = here.map((k) => this.rules.early(k));
    const count = this.host.built().length;
    const key = [this.set, got, whys.join(), !!mat, count];
    p.paint(key.join("|"), () => {
      this.rail(
        p,
        GROUPS.map(({ name }, i) => ({
          name,
          img: this.img(groups[i][0]),
          on: i === this.set,
          act: () => {
            this.set = i;
          },
        })),
        (p.H - 28) / GROUPS.length,
      );
      p.text(GROUPS[this.set].name, RAIL + 28, 58, 50, INK, "left", true);
      const all = `${count} of ${MOST} built`;
      p.text(all, DOTS - 34, 60, SMALL, MUTE, "right");
      this.buildingTiles(
        p,
        here.map((k, i) => ({
          k,
          under: whys[i] ?? (mat ? fmtKg(weighs(k)) : ""),
          dim: !!whys[i],
        })),
      );
    });
  }
  /** As tiles() has them, with room for names and reasons of two lines. */
  private buildingTiles(
    p: Glass,
    some: { k: BuildingKind; under: string; dim: boolean }[],
  ) {
    const x0 = RAIL + 28;
    const w = (DOTS - x0 - 28 - 36) / 3;
    const h = (p.H - 108 - 28 - 18) / 2;
    some.forEach(({ k, under, dim }, i) => {
      const x = x0 + (i % 3) * (w + 18);
      const y = 108 + Math.floor(i / 3) * (h + 18);
      const mid = x + w / 2;
      p.card(x, y, w, h);
      p.g.globalAlpha = dim ? 0.35 : 1;
      const img = this.img(k);
      if (img) p.g.drawImage(img, mid - 105, y + 8, 210, 210);
      const name = this.lines(p, SHORT[k] ?? nameOf(k), w - 16);
      name.forEach((s, j) =>
        p.text(s, mid, y + 248 + j * 50, SMALL, INK, "center", true, w - 12),
      );
      p.g.globalAlpha = dim ? 0.7 : 1;
      const low = this.lines(p, under, w - 16);
      low.forEach((s, j) =>
        p.text(
          s,
          mid,
          y + h - 34 - (low.length - 1 - j) * 50,
          SMALL,
          MUTE,
          "center",
          false,
          w - 12,
        ),
      );
      p.g.globalAlpha = 1;
      p.spots.push({ x, y, w, h, id: k });
    });
  }
  /** In two lines, if it is wider than most. */
  private lines(p: Glass, text: string, most: number) {
    p.g.font = `700 ${SMALL}px ui-sans-serif, system-ui, sans-serif`;
    const words = text.split(" ");
    let n = words.length;
    while (n > 1 && p.g.measureText(words.slice(0, n).join(" ")).width > most)
      n--;
    const rest = words.slice(n).join(" ");
    return rest ? [words.slice(0, n).join(" "), rest] : [text];
  }

  // ---- A new site, while the globe is up -----------------------------------------------------------------------
  private drawChoosing(p: Glass, g: VrGlobe) {
    if (this.asking.on) return this.asking.draw(p);
    if (g.worlds !== null) return this.drawWorlds(p, g, g.worlds);
    p.paint(`globe|${g.version}|${canType()}`, () => {
      const why = g.why;
      const wide = DOTS - 56;
      const { body, dir } = g.picked;
      const B = BODIES[body];
      const title = g.first ? "Your first launch site" : "New launch site";
      p.text(title, 36, 66, 60, INK, "left", true);
      p.card(28, 124, wide, 200);
      p.text(g.name, 62, 190, 80, INK, "left", true, wide - 60);
      const where = body ? `${B.name} · ${latLon(dir)}` : latLon(dir);
      p.text(where, 62, 272, SMALL, MUTE);
      if (why) this.wrap(p, why, 62, 392, 54, 42, BAD);
      else
        [
          "Level ground",
          ...(B.ocean ? ["Dry land"] : []),
          ...(body === 0 ? ["No town near"] : []),
        ].forEach((check, i) => {
          p.text("✓", 62, 390 + i * 82, 60, GOOD, "left", true);
          p.text(check, 140, 390 + i * 82, 52, INK);
        });
      if (g.ridge) p.text(RIDGE, 640, 390, SMALL, LIT, "left", false, 580);
      const keys: [string, () => void][] = [];
      if (canType())
        keys.push([
          "Rename",
          () =>
            this.asking.ask({
              title: "Name of the site",
              value: g.name,
              max: 40,
              ok: "OK",
              done: (name) => g.rename(name),
            }),
        ]);
      if (g.first) keys.push(["Next good spot", () => g.next()]);
      else
        keys.push(
          ["Other worlds", () => g.openWorlds(0)],
          ["Back", () => this.host.back()],
        );
      const w = (wide - (keys.length - 1) * 18) / keys.length;
      keys.forEach(([label, act], i) =>
        p.button({ x: 28 + i * (w + 18), y: 650, w, h: 150, act }, label),
      );
      p.button(
        {
          x: 28,
          y: 822,
          w: wide,
          h: p.H - 850,
          act: why ? undefined : () => this.host.build(),
        },
        "BUILD HERE",
        "",
        why ? "plain" : "main",
      );
    });
  }
  private drawWorlds(p: Glass, g: VrGlobe, page: number) {
    p.paint(`worlds|${g.version}`, () => {
      const all = g.choices;
      const w = (DOTS - 56 - 18) / 2;
      p.text("Other worlds", 36, 66, 60, INK, "left", true);
      all.slice(page * PAGE, (page + 1) * PAGE).forEach((b, i) => {
        const barred = g.host.barred(b.id);
        p.button(
          {
            x: 28 + (i % 2) * (w + 18),
            y: 124 + Math.floor(i / 2) * 184,
            w,
            h: 166,
            act: () => g.world(b.id),
          },
          b.name,
          barred ? "Not from here" : "",
          b.id === g.picked.body ? "on" : "plain",
        );
      });
      const low = { y: 870, h: p.H - 898 };
      p.button({ x: 28, ...low, w, act: () => g.openWorlds(null) }, "Back");
      if (all.length > PAGE)
        p.button(
          { x: 28 + w + 18, ...low, w, act: () => this.leaf(1) },
          "More",
        );
    });
  }
  /** Asked again after a second, and at once when something was built or repaired. */
  private ask(dt: number) {
    const built = this.host.built();
    if ((this.asked -= dt) > 0 && built === this.askedOf) return;
    this.asked = 1;
    this.askedOf = built;
    this.books = this.host.balance();
  }
  private repair(id: string) {
    if (this.host.repair(id) === null) this.asked = 0;
  }
  private drawPicked() {
    const p = this.panes[1];
    const b = this.host.picked();
    const { steps } = this.rules;
    const pic = b && this.img(b.kind);
    const lines = balanceLines(this.books, this.host.built());
    const hurt = b ? this.books?.hurt?.[b.id] : undefined;
    const held =
      b && this.books ? holding(this.books, buildingOf(b.kind), b.id) : "";
    const key = JSON.stringify([b, steps > 0, !!pic, b ? held : lines, hurt]);
    p.paint(key, () => {
      const wide = DOTS - 56;
      const w = (wide - 36) / 3;
      const at = (i: number, y: number) => ({
        x: 28 + i * (w + 18),
        y,
        w,
        h: 150,
      });
      p.text(
        b ? nameOf(b.kind) : "Nothing picked",
        36,
        58,
        50,
        INK,
        "left",
        true,
      );
      p.card(28, 108, wide, 560);
      if (b) {
        const { about, doors, core } = buildingOf(b.kind);
        if (pic) p.g.drawImage(pic, 60, 128, 420, 420);
        this.wrap(p, about, 520, 190, SMALL, 31);
        const act = (f: () => void) => () => f();
        const y1 = 500;
        p.button({ ...at(1, y1), act: act(() => this.host.turn()) }, "Turn");
        if (doors)
          p.button(
            { ...at(2, y1), act: act(() => this.host.doors()) },
            b.open ? "Shut doors" : "Open doors",
          );
        if (!core)
          p.button(
            { ...at(2, 690), act: act(() => this.host.remove()) },
            "Remove",
          );
      } else {
        lines.forEach(({ name, say, short }, i) => {
          const y = 164 + i * 62;
          p.text(name, 62, y, SMALL, short ? BAD : INK, "left", true);
          const c = short ? BAD : MUTE;
          p.text(say, DOTS - 62, y, SMALL, c, "right", false, 920);
        });
        p.text(
          "Pull the trigger at a building on the table",
          DOTS / 2,
          lines.length ? 624 : 388,
          SMALL,
          MUTE,
          "center",
        );
      }
      // Under the keys: what holds the picked one back, and its repair.
      const low = { y: 860, h: p.H - 888 };
      const key = at(2, low.y).x;
      if (held)
        p.text(
          held,
          36,
          low.y + low.h / 2,
          SMALL,
          hurt ? BAD : MUTE,
          "left",
          false,
          hurt ? key - 56 : wide,
        );
      if (b && hurt)
        p.button(
          { x: key, w, ...low, act: () => this.repair(b.id) },
          repairSays(hurt),
        );
      p.button(
        { ...at(0, 690), act: steps ? () => this.host.undo() : undefined },
        "Undo",
        "A",
      );
      p.button(
        { ...at(1, 690), act: () => this.host.whole() },
        "Whole base",
        "X",
      );
    });
  }
  private drawSite() {
    const p = this.panes[2];
    const at = this.host.base();
    const mat = this.host.material();
    const next = at ? WORKS.map((work) => ({ work, to: at.next(work) })) : [];
    const name = this.host.site()?.name ?? "";
    const choice = this.host.choice();
    const key = JSON.stringify([name, at?.works, next, mat, choice]);
    p.paint(key, () => {
      const wide = DOTS - 56;
      p.text(name, 36, 58, 50, INK, "left", true, 1100);
      const base = at && BASES[at.works.assembly];
      p.card(28, 108, wide, 150);
      p.text(
        base ? base.name : "Everything can be built here",
        62,
        base || mat ? 156 : 183,
        44,
        INK,
        "left",
        true,
      );
      const under = [
        base && `Ships up to ${limit(base)}`,
        mat && `Material ${materialSays(mat)}`,
      ].filter(Boolean);
      if (under.length)
        p.text(under.join(" · "), 62, 216, SMALL, MUTE, "left", false, 1160);
      let y = 276;
      for (const { work, to } of next) {
        if (!to) continue;
        const act = to.why ? undefined : () => this.host.upgrade(work);
        const verb =
          work === "assembly"
            ? "Raise to"
            : at!.works[work]
              ? "Upgrade to"
              : "Build";
        p.button(
          { x: 28, y, w: wide, h: 128, act },
          `${verb} ${to.name.toLowerCase()}`,
          `${to.need ? "For your goal · " : ""}${to.why ?? `${to.money.toLocaleString("en")} credits`}`,
        );
        y += 146;
      }
      if (choice)
        p.button(
          { x: 28, y: 714, w: wide, h: 128, act: () => this.host.change() },
          "Change site",
        );
      p.button(
        { x: 28, y: 860, w: wide, h: p.H - 888, act: () => this.host.ship() },
        "BACK TO THE SHIP",
        "",
        "main",
      );
    });
  }
}
