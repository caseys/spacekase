import { SELENE, TELLUS, toOrbit } from "../sim/bodies";
import { FOR_PLANETS, tripCost } from "../sim/transfer";
import { register } from "../app/presence";
import { appMode } from "../app/ctx";
import { CrewTab } from "../editor/crewTab";
import { crewMember, seating } from "../crew/roster";
import {
  getAccent,
  getBody,
  getSecond,
  onAccent,
  onBody,
  onSecond,
  setAccent,
  setBody,
  setSecond,
} from "../render/partmesh";
import { packs, partDef } from "../vessel/catalog";
import {
  built,
  cantFly,
  cloneCraft,
  compile,
  unshielded,
  type Craft,
} from "../vessel/craft";
import { goneIn } from "../vessel/replace";
import { aboutStock, GROUPS, stockFor, type StockShip } from "../vessel/stock";
import { FIRST_SITE, ask, dialogOpen } from "./worlds";
import { liveryMark, liveryRows, type Livery } from "./livery";
import {
  openShipFile,
  saveShipFile,
  tellOpened,
  type Opened,
} from "./shipFiles";
import { openShips } from "./shipFolder";
import { PAGE, pager, pagesOf } from "./pages";
import { ShipPreviews } from "./shipPreview";
import { launchFace, launchTap, type SpotsNow } from "./spots";
import { holdMenu } from "./holdMenu";
import { PartMenu, type MenuRow } from "./partMenu";

/**
 * Every ship there is, the player's own first, with who flies it: the way to the pad when nothing stands on it, and
 * the builder's Open.
 * Names come from players, so everything is written as text.
 */
interface Host {
  saved(): Craft[];
  /** Is progress earned here? It decides which of the game's ships are offered. */
  earns(): boolean;
  /** One of the game's ships is for this agency to have. False: it isn't shown. */
  theirs(c: Craft): boolean;
  /** What a ship costs, and why it can't be launched yet, where that has to be earned (null: it hasn't). */
  needs: (c: Craft) => { price: number; say: string[] } | null;
  launch(c: Craft): void;
  /** The pads and runways of the launch site, with the one this ship would start from (null: there is only one). */
  spots(c: Craft): SpotsNow | null;
  /** Put it somewhere as it is: in orbit, on the ground or at a base. */
  canPlace(): boolean;
  place(c: Craft): void;
  build(c: Craft): void;
  /** A copy to work on, under a name of its own: the game's own ships are never saved over. */
  copy(c: Craft): Craft;
  /** Give up one of the player's own. */
  remove(name: string): void;
  /** One of the player's own has parts that aren't here: its mods, or other parts for it (app/missingParts.ts). Then the list is to be read again. */
  fix(c: Craft): Promise<unknown>;
  /** Keep ships that came from files among the player's own, each under a name no other has; gives them back as kept. Throws if there is no room. */
  keep(cs: Craft[]): Promise<Craft[]>;
  menu(): void;
  /** Choose where to launch from. */
  sites(): void;
  firstSite(): void;
  /** A new main color was chosen. */
  painted(hex: string): void;
}
/** gone: it has parts this game lacks, so it can't even be shown. off: why it can't fly. */
export interface Ship {
  craft: Craft;
  own: boolean;
  /** What it is for, said on its card (the player's own have none). */
  group?: StockShip["group"];
  about: string;
  dv: number;
  gone: boolean;
  off: string | null;
}

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
) => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};
const button = (label: string, act: (e: MouseEvent) => void, cls = "") => {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = act;
  return b;
};

const deltaV = (c: Craft) => built(compile(c)).reduce((a, p) => a + p.dv, 0);
/** m/s from the pad to a low orbit; and on from there past Selene and home. */
const orbit = () => toOrbit(TELLUS);
const selene = () => orbit() + tripCost(TELLUS, SELENE).leave;
/** What one of the player's own ships looks good for. */
function aboutOwn(c: Craft, dv: number): string {
  const ds = c.parts.map((p) => partDef(p.part));
  const seats = ds.reduce(
    (n, d) => n + (packs(d) ? 0 : (d.crew?.seats ?? 0)),
    0,
  );
  const has = [
    seats ? `${seats} seat${seats > 1 ? "s" : ""}` : "No crew",
    ...(ds.some((d) => d.kind === "leg") ? ["landing legs"] : []),
    ...(ds.some((d) => d.chute) ? ["a parachute"] : []),
  ];
  const far =
    dv < orbit()
      ? "Up and back down: not enough for orbit."
      : dv < orbit() + 200
        ? "Barely enough for orbit: it takes a near-perfect flight."
        : dv < selene()
          ? "Enough to reach orbit."
          : dv < FOR_PLANETS
            ? "Enough for orbit and a trip around Selene."
            : "Enough to go well beyond orbit.";
  return `${has.join(", ")}. ${far}${unshielded(c) ? " No heat shield: the capsule burns up coming home." : ""}`;
}
export function ships(
  saved: Craft[],
  needs: Host["needs"],
  earns: boolean,
): Ship[] {
  const ship = (craft: Craft, about?: string): Ship => {
    if (goneIn(craft).length) {
      return {
        craft,
        own: !about,
        about: about
          ? "Uses parts of a mod that isn't on"
          : "Has parts that aren't here: choose it to put that right",
        dv: 0,
        gone: true,
        off: "",
      };
    }
    const dv = deltaV(craft);
    const bill = needs(craft);
    const off =
      cantFly(craft) ?? (bill?.say.length ? bill.say.join(". ") : null);
    const says = bill
      ? `${bill.price.toLocaleString("en")} credits. ${bill.say.length ? `${bill.say.join(". ")}.` : (about ?? aboutOwn(craft, dv))}`
      : (about ?? off ?? aboutOwn(craft, dv));
    return {
      craft: cloneCraft(craft),
      own: !about,
      about: says,
      dv,
      gone: false,
      off,
    };
  };
  return [
    ...saved.map((c) => ship(c)),
    ...stockFor(earns)
      .map((s) => ({ ...ship(s.craft, aboutStock(s)), group: s.group }))
      .sort(
        (a, b) =>
          GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) ||
          +!!a.off - +!!b.off ||
          (a.dv || Infinity) - (b.dv || Infinity),
      ),
  ]; // by group; in each, first what can be launched, then by Δv, with rovers and planes, which have none, last
}

const WHICH = ["All", "Yours", "Presets"] as const;

export class ShipPicker {
  open = false;
  private readonly root = el("div");
  private readonly grid = el("div", "pk-grid");
  private readonly info = el("div", "pk-info");
  private readonly who = el("div", "pk-who");
  /** The swatches, above the foot while the Colors button is pressed. */
  private readonly colors: ReturnType<typeof liveryRows>;
  private readonly mark: HTMLButtonElement;
  private readonly site = el("b");
  private readonly from: HTMLButtonElement;
  private readonly go: HTMLButtonElement;
  /** Place, beside the rocket. */
  private readonly put: HTMLButtonElement;
  private readonly build: HTMLButtonElement;
  private readonly tabs: HTMLButtonElement[];
  /** Which ships are shown: all, the player's own, or the game's. Only there while the player has some. */
  private readonly which = el("div", "pk-tabs pk-which");
  private only: (typeof WHICH)[number] = "All";
  private readonly crew: CrewTab;
  private readonly save: HTMLButtonElement;
  private all: Ship[] = [];
  /** Of the page that is shown, by the number of the ship. */
  private cards = new Map<number, HTMLButtonElement>();
  private page = 0;
  private previews: ShipPreviews | null = null;
  /** Card number to preview number: a ship with missing parts has no preview. */
  private slot = new Map<number, number>();
  private at = 0;
  private hover = -1;
  private said = 0;
  /** Opened from the builder, to work on a ship rather than launch one. */
  private building = false;

  constructor(private readonly host: Host) {
    register({
      name: "ships",
      is: () => appMode === "editor" && this.open,
      leave: () => this.close(),
    });
    this.root.id = "picker";
    this.root.hidden = true;
    this.crew = new CrewTab({
      craft: () => this.all[this.at].craft,
      edit: (f) => {
        f(this.all[this.at].craft);
        this.crew.draw();
        this.foot();
      },
      info: (html) => {
        if (!this.said) this.info.innerHTML = html ?? "";
      }, // made by the crew tab, names escaped there
      toast: (m) => {
        clearTimeout(this.said);
        this.info.textContent = m;
        this.said = window.setTimeout(() => {
          this.said = 0;
          this.info.textContent = "";
        }, 3000);
      },
    });
    const head = el("div", "pk-head");
    const tabs = el("div", "pk-tabs");
    const foot = el("div", "pk-foot");
    const acts = el("div", "pk-acts");
    this.tabs = [
      button("Ships", () => this.tab(false)),
      button("Crew", () => this.tab(true)),
    ];
    tabs.setAttribute("role", "tablist");
    for (const t of this.tabs) t.setAttribute("role", "tab");
    tabs.append(...this.tabs);
    const gear = button("", () => host.menu(), "sp-gear");
    gear.title = "Menu";
    gear.setAttribute("aria-label", "Menu");
    gear.append(
      document.querySelector(".sp-gear svg")?.cloneNode(true) ?? "☰",
    );
    const back = button("‹", () => this.close(), "pk-back");
    back.title = "Builder";
    back.setAttribute("aria-label", "Builder");
    this.which.append(
      ...WHICH.map((w) =>
        button(w, () => {
          this.only = w;
          this.turnToShip();
        }),
      ),
    );
    head.append(back, el("h2", "", "Choose a ship"), tabs, this.which);
    this.build = button("Builder", () => this.work(this.at));
    this.go = button("", (e) => {
      const { craft } = this.all[this.at];
      const more = host.spots(craft);
      if (this.placing) host.place(craft);
      else if (this.homeless) host.firstSite();
      else launchTap(e, this.go, more, true, () => host.launch(craft));
    });
    const from = (this.from = button("", () => host.sites(), "pk-site"));
    from.title = "Choose where to launch from";
    from.append(el("span", "", "Launch site"), this.site);
    this.put = button(
      "Place",
      () => host.place(this.all[this.at].craft),
      "pk-place",
    );
    acts.append(this.build, from, this.put, this.go);
    // The livery: three colors for every ship and the launch tower, kept with the world.
    const worn = (): Livery => ({
      color: getAccent(),
      second: getSecond(),
      body: getBody(),
    });
    this.colors = liveryRows(worn, (take) => {
      if (take.color) setAccent(take.color);
      if (take.second) setSecond(take.second);
      if (take.body) setBody(take.body);
      if (take.color) host.painted(take.color);
    });
    this.colors.root.hidden = true;
    this.mark = button(
      "Colors",
      () => {
        const hide = !this.colors.root.hidden;
        this.colors.root.hidden = hide;
        this.mark.setAttribute("aria-expanded", String(!hide));
      },
      "pk-color",
    );
    this.mark.title =
      "Stripes, nose cones, tank bands, parachutes and the launch tower";
    this.mark.setAttribute("aria-expanded", "false");
    this.mark.append(el("i"));
    const repaint = () => {
      liveryMark(this.mark, worn());
      this.colors.draw();
      this.previews?.repaint();
    };
    for (const on of [onAccent, onSecond, onBody]) on(repaint);
    liveryMark(this.mark, worn());
    const files = el("div", "pk-files");
    this.save = button("Save", () => saveShipFile(this.all[this.at].craft));
    this.save.title = "Keep the chosen ship as a file, to share or back up";
    const load = button("Open", () => void this.take(openShips(openShipFile)));
    load.title = "Add ships from a file, or from a KSP saved game";
    files.append(this.save, load);
    foot.append(this.who, files, this.mark, acts);
    const crew = el("div", "pk-crew");
    crew.append(this.crew.root, this.info);
    this.root.append(head, gear, this.grid, crew, this.colors.root, foot);
    for (const ev of ["pointerdown", "wheel"] as const)
      this.root.addEventListener(ev, (e) => e.stopPropagation());
    // The builder behind it gets no keys. Escape goes back there, or on to the menu.
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (!this.open || dialogOpen() || PartMenu.shared.isOpen) return;
        const back = this.building && !document.querySelector("#menu.open");
        if (e.code === "Escape" && !back) return;
        e.stopImmediatePropagation();
        if (e.code === "Escape") {
          e.preventDefault();
          this.close();
        }
      },
      true,
    );
    document.body.append(this.root);
  }

  /** The player's own, and of the game's those for this agency. */
  private offered(): Ship[] {
    return ships(this.host.saved(), this.host.needs, this.host.earns()).filter(
      (s) => s.own || this.host.theirs(s.craft),
    );
  }

  /** Where Go to pad goes (null: there is no launch site yet, and choosing one comes first). */
  showSite(name: string | null, choice = true) {
    this.homeless = name === null;
    this.site.textContent = name ?? "";
    this.from.hidden = this.homeless || !choice;
    this.goes();
  }
  /** To open one in the builder, not to launch it. */
  get opening() {
    return this.building;
  }
  private homeless = false;
  /** The one chosen has nothing to launch with, but can be placed. */
  private get placing() {
    const s = this.all[this.at];
    return !!s?.off && !s.gone && this.host.canPlace();
  }
  private goes() {
    const placing = this.placing;
    const launching = !placing && !this.homeless;
    const s = this.all[this.at];
    // In a world of one's own, a second way to begin, unless the rocket button is that already.
    this.put.hidden = !(
      s &&
      !s.gone &&
      !placing &&
      !this.building &&
      !this.host.earns() &&
      this.host.canPlace()
    );
    const more = launching && !!s && !s.gone && !!this.host.spots(s.craft);
    launchFace(
      this.go,
      launching ? null : placing ? "Place" : FIRST_SITE,
      more,
    );
    this.go.disabled = !placing && !this.homeless && !!this.all[this.at]?.off;
  }
  /** To launch a ship; or, with the name of the one in the builder, to open one there. */
  show(building?: string) {
    if (this.open) return;
    this.building = building !== undefined;
    this.all = this.offered();
    const same = this.all.findIndex(
      (s) => !s.gone && s.craft.name === building,
    );
    this.at =
      same >= 0
        ? same
        : Math.max(
            0,
            this.all.findIndex((s) => !s.off && !s.gone),
          );
    this.draw();
  }
  /** Back from a look elsewhere, with the same ship and crew chosen. */
  again() {
    if (this.open) return;
    // Judged anew: there may be a launch site now that there wasn't, or the first credits.
    const was = this.all[this.at];
    this.all = this.offered();
    this.at = Math.max(
      0,
      this.all.findIndex(
        (s) => s.own === was?.own && s.craft.name === was.craft.name,
      ),
    );
    this.draw();
  }
  private draw() {
    this.open = true;
    this.root.classList.toggle("building", this.building);
    this.build.classList.toggle("primary", this.building);
    this.go.classList.toggle("primary", !this.building);
    this.colors.draw();
    liveryMark(this.mark, {
      color: getAccent(),
      second: getSecond(),
      body: getBody(),
    });
    this.root.hidden = false;
    this.tab(false);
    this.turnToShip();
  }
  /** The numbers of the ships that are shown. */
  private get shown() {
    const all = this.all.map((_, i) => i);
    return this.only === "All"
      ? all
      : all.filter((i) => this.all[i].own === (this.only === "Yours"));
  }
  /** Show the page with this ship on it, chosen; if the filter leaves it out, the first that it shows. */
  private turnToShip(i = this.at) {
    const own = this.all.some((s) => s.own);
    this.which.hidden = !own;
    if (!own) this.only = "All";
    this.which.childNodes.forEach((b, k) => {
      const on = WHICH[k] === this.only;
      (b as HTMLElement).classList.toggle("on", on);
      (b as HTMLElement).setAttribute("aria-pressed", String(on));
    });
    const { shown } = this;
    const at = shown.includes(i)
      ? i
      : (shown.find((k) => !this.all[k].off && !this.all[k].gone) ?? shown[0]);
    this.turnTo(Math.floor(shown.indexOf(at) / PAGE), at);
  }
  /** Into the builder with it: the player's own as it is, one of the game's as a copy. */
  private work(i: number) {
    const { craft, own } = this.all[i];
    this.host.build(own ? craft : this.host.copy(craft));
  }
  /** What can be done with a ship, from its card. */
  private menu(i: number, x: number, y: number) {
    const { craft, own, gone } = this.all[i];
    const row = (label: string, act: () => void): MenuRow => ({
      kind: "button",
      label,
      act: () => {
        PartMenu.shared.hide();
        act();
      },
    });
    PartMenu.shared.show(x, y, () => ({
      title: craft.name,
      sub: own ? "Yours" : "Preset",
      rows: [
        ...(gone
          ? []
          : [
              row(own ? "Edit" : "Edit a copy", () => this.work(i)),
              row(
                own ? "Duplicate" : "Save a copy",
                () =>
                  void this.take(
                    Promise.resolve([{ craft: cloneCraft(craft) }]),
                  ),
              ),
            ]),
        ...(own ? [row("Delete", () => void this.remove(craft.name))] : []),
      ],
    }));
  }
  /** Show that page of ships. to: the one to choose, if another than now. */
  private turnTo(page: number, to = this.at) {
    this.page = page;
    this.hover = -1;
    this.previews?.dispose();
    const pics = new Map<number, HTMLCanvasElement>();
    const here = this.shown
      .slice(page * PAGE, (page + 1) * PAGE)
      .map((i) => [this.all[i], i] as const);
    this.cards.clear();
    for (const [s, i] of here) {
      const b = button("", () => this.pick(i), "pk-card");
      const pic = el("canvas");
      pics.set(i, pic);
      b.append(
        pic,
        el("b", "", s.craft.name),
        el(
          "span",
          "pk-dv",
          s.gone || !s.dv
            ? ""
            : `Δv ${Math.round(s.dv).toLocaleString("en")} m/s`,
        ),
        el("span", "pk-about", s.about),
      );
      if (s.group) b.append(el("span", "pk-group", s.group));
      b.disabled = s.gone && !s.own;
      b.onpointerenter = (e) => {
        if (e.pointerType === "mouse") {
          this.hover = i;
          this.spin();
        }
      };
      b.onpointerleave = () => {
        if (this.hover === i) {
          this.hover = -1;
          this.spin();
        }
      };
      holdMenu(b, (x, y) => this.menu(i, x, y));
      this.cards.set(i, b);
    }
    this.grid.replaceChildren(
      ...here.map(([s, i]) => {
        const b = this.cards.get(i)!;
        const cell = el("div", "pk-cell");
        cell.append(b);
        const more = button(
          "⋯",
          () => {
            const { left, bottom } = more.getBoundingClientRect();
            this.menu(i, left, bottom);
          },
          "pk-more",
        );
        more.title = "Edit, copy";
        more.setAttribute("aria-label", `Menu of ${s.craft.name}`);
        cell.append(more);
        return cell;
      }),
      ...pager(page, pagesOf(this.shown.length), (p) => this.turnTo(p)),
    );
    const can = here.flatMap(([s, i]) =>
      s.gone || !s.craft.parts.length ? [] : [i],
    );
    this.previews = new ShipPreviews(
      can.map((i) => ({ craft: this.all[i].craft, canvas: pics.get(i)! })),
    );
    this.slot = new Map(can.map((i, k) => [i, k]));
    this.grid.scrollTop = 0;
    this.pick(to);
    this.cards.get(to)?.scrollIntoView({ block: "nearest" });
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.hover = -1;
    this.root.hidden = true;
    this.previews?.dispose();
    this.previews = null;
    this.grid.replaceChildren();
    this.cards.clear();
  }
  /** Import ship: from files, as Open does. */
  openFiles() {
    void this.take(openShips(openShipFile));
  }
  /** Ships from files join the player's own, and the last of them is the one chosen. */
  private async take(from: Promise<Opened[] | null>) {
    const got = await from;
    if (!got?.length) return;
    let kept: Craft[];
    try {
      kept = await this.host.keep(got.map((g) => g.craft));
    } catch {
      await ask(
        "Not saved",
        "This browser is full. Delete a design you don't need, then open them again, or fewer of them",
        ["OK"],
      );
      return;
    }
    const { name } = kept.at(-1)!;
    const was = this.building;
    this.close();
    this.show(was ? name : undefined);
    const at = this.all.findIndex((s) => s.own && s.craft.name === name);
    if (at >= 0) {
      if (this.only === "Presets") this.only = "All";
      this.turnToShip(at);
    }
    tellOpened(
      got.map((g, i) => ({
        ...g,
        craft: kept[i],
        ...(g.ksp ? { ksp: { ...g.ksp, craft: kept[i] } } : {}),
      })),
    );
  }
  private async remove(name: string) {
    if (
      (await ask(
        `Delete ${name}?`,
        "The saved design is gone for good. Ships already launched from it stay.",
        ["Delete", "Cancel"],
        { player: true },
      )) !== 0
    ) {
      return;
    }
    this.host.remove(name);
    const top = this.grid.scrollTop;
    const { page } = this;
    const was = this.building ? this.all[this.at].craft.name : undefined;
    this.close();
    this.show(was);
    this.turnTo(Math.min(page, pagesOf(this.shown.length) - 1));
    this.grid.scrollTop = top;
  }
  /** The one chosen turns, and the one under the mouse. */
  private spin() {
    this.previews?.turn(
      [...new Set([this.at, this.hover])].flatMap(
        (i) => this.slot.get(i) ?? [],
      ),
    );
  }
  private pick(i: number) {
    const s = this.all[i];
    if (s.gone) {
      const was = this.building ? this.all[this.at]?.craft.name : undefined;
      this.close();
      void this.host.fix(s.craft).then(() => this.show(was));
      return;
    }
    this.at = i;
    this.cards.forEach((c, k) => {
      c.classList.toggle("on", k === i);
      c.setAttribute("aria-pressed", String(k === i));
    });
    this.spin();
    this.foot();
  }
  private tab(crew: boolean) {
    this.root.classList.toggle("crew", crew);
    this.tabs.forEach((t, i) => {
      const on = !!i === crew;
      t.classList.toggle("on", on);
      t.setAttribute("aria-selected", String(on));
    });
    if (crew) {
      this.crew.draw();
      this.previews?.turn([]);
    } else this.spin();
  }
  private foot() {
    this.goes();
    this.build.textContent = !this.building
      ? "Builder"
      : this.all[this.at].own
        ? "Edit"
        : "Edit a copy";
    this.save.disabled = this.all[this.at]?.gone ?? true;
    const { craft: c, off } = this.all[this.at];
    const pods = seating(c);
    const names = pods
      .flatMap((p) => p.seats)
      .flatMap((id) => (id ? (crewMember(id)?.name ?? []) : []));
    this.who.replaceChildren(
      el("b", "", c.name),
      el(
        "span",
        off && !this.building && !this.placing ? "pk-off" : "",
        off && !this.building && !this.placing
          ? `Can't launch: ${off}`
          : !pods.length
            ? "Flies without a crew"
            : names.length
              ? `Crew: ${names.join(", ")}`
              : "Nobody aboard",
      ),
    );
  }
}
