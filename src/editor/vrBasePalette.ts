import type * as THREE from "three/webgpu";
import type { Work } from "../progress/steps";
import { buildBuilding, nameOf } from "../render/base";
import { INK, MUTE } from "../render/vrGlass";
import type { Aim } from "../render/vrPanel";
import {
  KINDS,
  MOST,
  buildingOf,
  isRunway,
  type Built,
  type BuildingKind,
} from "../terrain/base";
import { fmtKg } from "../vessel/resources";
import { weighs } from "../world/stock";
import type { BaseHost, BaseRules } from "./baseRules";
import { picture } from "./thumbs";
import { WORKS, limit } from "./upgrades";
import { DOTS, VrDrum, pictured, type Shell } from "./vrDrum";
import { BASES } from "../progress/steps";

const GROUPS: { name: string; of: (k: BuildingKind) => boolean }[] = [
  { name: "Assembly", of: (k) => buildingOf(k).work === "assembly" },
  { name: "Hangars", of: (k) => buildingOf(k).work === "hangar" },
  { name: "Workshops", of: (k) => buildingOf(k).work === "garage" },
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
}

/** The palette for a base: buildings, the one that is picked, and the base as a whole. */
export class VrBasePalette extends VrDrum {
  private set = 1;
  constructor(
    shell: Shell,
    private readonly host: BasePaletteHost,
    private readonly rules: BaseRules,
  ) {
    super(shell, "Base");
  }
  leaf(way: number) {
    if (this.pane === 0)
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
    this.drawKinds();
    this.drawPicked();
    this.drawSite();
    const id = this.hot?.spot.id as BuildingKind | undefined;
    const says = this.saying();
    const about = !says && id && this.hotFor > 0.12;
    if (about)
      this.strip.paint(id, () => {
        const { strip } = this;
        strip.text(nameOf(id), 40, 46, 42, INK, "left", true, 944);
        const { about } = buildingOf(id);
        strip.text(about, 40, 104, 30, MUTE, "left", false, 944);
      });
    this.strip.group.visible = says || !!about;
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
      p.text(GROUPS[this.set].name, 216, 58, 50, INK, "left", true);
      const all = `${count} of ${MOST} built`;
      p.text(all, DOTS - 34, 60, 32, MUTE, "right");
      this.tiles(
        p,
        here.map((k, i) => ({
          name: nameOf(k),
          under: whys[i] ?? (mat ? fmtKg(weighs(k)) : ""),
          img: this.img(k),
          dim: !!whys[i],
          id: k,
        })),
      );
    });
  }
  private drawPicked() {
    const p = this.panes[1];
    const b = this.host.picked();
    const { steps } = this.rules;
    const pic = b && this.img(b.kind);
    const key = JSON.stringify([b, steps > 0, !!pic]);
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
        this.wrap(p, about, 520, 190, 40, 34);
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
      } else
        p.text(
          "Pull the trigger at a building on the table",
          DOTS / 2,
          388,
          40,
          MUTE,
          "center",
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
    const key = JSON.stringify([name, at?.works, next, mat]);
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
        mat && `${fmtKg(mat.left)} of material`,
      ].filter(Boolean);
      if (under.length) p.text(under.join(" · "), 62, 216, 34, MUTE);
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
          to.why ?? `${to.money.toLocaleString("en")} credits`,
        );
        y += 146;
      }
      p.button(
        { x: 28, y: 860, w: wide, h: p.H - 888, act: () => this.host.ship() },
        "BACK TO THE SHIP",
        "",
        "main",
      );
    });
  }
}
