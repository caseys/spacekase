/**
 * The builder in the column at the left (ui/column.ts): its bar, its palettes and its tools (chrome.ts), each in a pane.
 * They stay inside the builder's page, which finds and draws them as ever. On a phone held upright the column is a sheet.
 */
import type { Craft } from "../vessel/craft";
import { lockerOf } from "../vessel/inventory";
import {
  Column,
  COLUMN_ICONS as I,
  FootButton,
  type ColumnTab,
  type PaneSpec,
} from "../ui/column";
import { startTray, type StartNow } from "../ui/spots";
import { modPanels } from "../ui/modPanels";

const PANES = [
  { id: "tools", title: "Tools", icon: I.build, group: 0 },
  { id: "parts", title: "Parts", icon: I.parts, group: 0 },
  { id: "picked", title: "Picked", icon: I.picked, group: 1 },
  { id: "staging", title: "Staging", icon: I.staging, group: 1 },
  { id: "ship", title: "Ship", icon: I.ship, group: 1 },
  { id: "supplies", title: "Supplies", icon: I.supplies, group: 1 },
  { id: "crew", title: "Crew", icon: I.crew, group: 1 },
  { id: "buttons", title: "Buttons", icon: I.buttons, group: 1 },
  { id: "infra", title: "Infra", icon: I.infra, group: 2 },
  { id: "view", title: "View", icon: I.view, group: 2 },
  { id: "mods", title: "Mods", icon: I.mods, group: 2 },
  { id: "start", title: "Start from", icon: I.ship, group: 3, docked: true },
] satisfies PaneSpec[];
// (Start from folded: open, it takes the room of the parts. So do the tools where the titles are as tall as a finger.)
const OPEN = matchMedia("(pointer: coarse)").matches
  ? ["parts", "picked"]
  : ["tools", "parts", "picked"];
const ALL = PANES.map((p) => p.id);
/** The pane of each of the palette's tabs, as other code calls them. */
const PANE_OF: Record<string, string> = {
  parts: "parts",
  crew: "crew",
  cargo: "supplies",
  auto: "buttons",
  infra: "infra",
};

/** What the screens around the builder are to it; main.ts fills it in. */
export interface Around {
  tabs(): ColumnTab[];
  tab(id: string): void;
  start(c: Craft): StartNow;
  mods(): HTMLElement;
  buildings(): number;
}
interface Builder {
  ui: HTMLElement;
  craft(): Craft;
  menu(): void;
  launch(): void;
  /** No launch site yet: what the button says then. */
  homeless(): string | null;
  /** Out to the launch site (the Infra pane), or back in. */
  outside(on: boolean): void;
  /** The palettes that are drawn only while they are open. */
  opened(): void;
  figures(): {
    tools: string;
    picked: string | null;
    mass: string;
    dv: string;
    warn: string;
    marks: string;
  };
}

export class EdColumn {
  private readonly column: Column;
  /** The ship's parts, to pick one from while none is. */
  readonly components = document.createElement("div");
  private readonly crewNote = document.createElement("div");
  private readonly go = new FootButton("first");
  private around: Around | null = null;
  private wasPicked = false;
  /** On a sheet, with a part in hand: symmetry stays in reach. */
  private readonly inHand = document.createElement("div");
  private sheet = false;
  /** Outside at the launch site: only the Infra pane is open, and another one leads back in. */
  private get infra() {
    return this.b.ui.classList.contains("infra-tab");
  }

  constructor(
    private readonly b: Builder,
    private readonly own: {
      crew: HTMLElement;
      cargo: HTMLElement;
      auto: HTMLElement;
    },
  ) {
    this.column = new Column(PANES, {
      menu: () => b.menu(),
      tab: (id) => this.around?.tab(id),
      flip: (id, open) => {
        if (id === "start") return false;
        if (id === "infra") b.outside(open);
        else if (this.infra) {
          b.outside(false);
          this.column.reveal(id);
        } else return false;
        return true;
      },
      changed: () => {
        this.draw(); // (Start from is drawn only while it is open)
        if (this.infra) return;
        for (const [tab, pane] of Object.entries(PANE_OF))
          if (tab !== "parts" && tab !== "infra")
            b.ui.classList.toggle(`${tab}-tab`, this.column.isOpen(pane));
        b.opened();
      },
      formed: (sheet) => {
        this.sheet = sheet;
        this.files();
        this.hold(false);
      },
    });
    this.column.root.id = "builderColumn";
    this.components.className = "pt-info ed-components";
    this.crewNote.className = "ed-crewnote";
    this.column.foot.append(this.go.root);
    this.inHand.className = "lc-hand";
    b.ui.append(this.column.root, this.inHand);
  }
  /** What is round the builder is there now. */
  begin(around: Around) {
    this.around = around;
    this.column.body("mods").append(around.mods());
    this.draw();
  }

  private readonly q = <T extends HTMLElement>(s: string) =>
    this.b.ui.querySelector<T>(s)!;
  /** The phone is held another way. */
  form() {
    this.column.form();
  }
  /** New, Open and Save: under the name, or with the ship where there is no room there. */
  private files() {
    const { column, q, sheet } = this;
    const bs = ["new", "open", "save"].map((a) => q(`[data-act=${a}]`));
    if (sheet) {
      const row = document.createElement("div");
      row.className = "lc-line lc-files";
      row.append(...bs);
      column.body("ship").prepend(row);
    } else {
      column.head.lastElementChild!.prepend(...bs);
      q(".lc-files")?.remove();
    }
  }
  /** A part is in hand, or no longer. */
  hold(on: boolean) {
    const sym = this.q(".tg-sym");
    const to = on && this.sheet ? this.inHand : this.column.body("tools");
    if (sym.parentElement !== to) to.prepend(sym);
  }
  /** Only the parts, out of it, for as long as one gap is asked about (gap.ts hides the rest). */
  alone(on: boolean) {
    const to = on ? this.b.ui : this.column.body("parts");
    to.append(this.q(".ed-parts"));
  }
  /** The palettes into it, once. */
  fill() {
    const { column, q, own } = this;
    const line = () => {
      const e = document.createElement("div");
      e.className = "lc-line";
      return e;
    };
    column.head.replaceChildren(line(), line());
    const [first, second] = column.head.children as unknown as HTMLElement[];
    column.takeTo(first, [q(".ed-name"), q(".in-title")]);
    column.takeTo(
      second,
      ["new", "open", "save", "undo", "redo"].map((a) =>
        q(`.ed-top [data-act=${a}]`),
      ),
    );
    column.take("tools", [q(".tg-sym"), q(".tg-hand"), q(".tg-ang")]);
    column.take(
      "tools",
      ["snap", "multi", "lay"].map((a) => q(`.ed-tools [data-act=${a}]`)),
    );
    column.take(
      "view",
      ["com", "rcs", "balance", "col", "cot", "fuel", "gear"].map((a) =>
        q(`.ed-tools [data-act=${a}]`),
      ),
    );
    column.take("picked", [q(".pt-info")]);
    column.take("crew", [own.crew]);
    column.take("supplies", [own.cargo]);
    column.take("buttons", [own.auto]);
    column.take("parts", [q(".ed-parts")]);
    column.take("staging", [q(".ed-stages")]);
    column.take("ship", [q(".ed-ship")]);
    column.body("ship").append(this.components);
    column.body("crew").prepend(this.crewNote);
    column.use("build", ALL, OPEN, "parts");
    column.form();
    this.draw();
  }
  /** What there is to pay with goes beside the ship's name. */
  addToHead(e: HTMLElement) {
    this.column.takeTo(this.column.head.firstElementChild as HTMLElement, [e]);
  }

  /** The Infra pane, with the launch site in the view. */
  goOut(pane: HTMLElement) {
    if (!pane.isConnected || !this.column.root.contains(pane))
      this.column.body("infra").append(pane);
    this.column.use("infra", ALL, ["infra"], "infra");
    this.draw();
  }
  /** One of the palette's tabs is asked for by its name. */
  show(tab: string) {
    this.column.use("build", ALL, OPEN, "parts");
    if (tab !== "parts") this.column.reveal(PANE_OF[tab] ?? tab);
    this.draw();
  }
  crewSays(html: string) {
    this.crewNote.innerHTML = html;
  }

  /** The figures on the titles, the tabs and the foot: the ship or something round it is another. */
  draw() {
    if (!this.around) return;
    const { column, b, around } = this;
    const craft = b.craft();
    const f = b.figures();
    const fig = (id: string, text: string) => column.figure(id, { text });
    column.tabs(around.tabs(), "build");
    fig("tools", f.tools);
    fig("parts", String(craft.parts.length || ""));
    column.has("picked", f.picked !== null);
    fig("picked", f.picked ?? "");
    if (f.picked !== null && !this.wasPicked && !this.infra)
      column.peek("picked");
    else if (f.picked === null && this.wasPicked) column.letGo();
    this.wasPicked = f.picked !== null;
    fig("staging", f.dv);
    column.figure("ship", {
      text: f.warn || f.mass,
      alarm: f.warn ? "warn" : undefined,
    });
    const lockers = craft.parts.filter((p) => lockerOf(p.part)).length;
    column.has("supplies", lockers > 0);
    fig("supplies", `${lockers} locker${lockers === 1 ? "" : "s"}`);
    const n = Object.keys(craft.labels ?? {}).length;
    fig("buttons", n ? `${n} named` : "");
    const built = around.buildings();
    fig("infra", `${built} building${built === 1 ? "" : "s"}`);
    fig("view", f.marks);
    fig("mods", modPanels.count ? `${modPanels.count} here` : "");
    this.drawFoot(craft);
  }
  private drawFoot(craft: Craft) {
    const now = this.around!.start(craft);
    const first = this.b.homeless();
    const { column } = this;
    column.has("start", !first);
    column.figure("start", {
      text: now.inOrbit
        ? `round ${now.orbit!.name}`
        : `${now.base.name}, ${now.spotName.toLowerCase()}`,
    });
    this.go.show({
      over: first ? undefined : craft.name,
      word:
        first ??
        (now.inOrbit ? "Place it" : now.onPad ? "Go to pad" : "Go to runway"),
      act: () => this.b.launch(),
    });
    if (column.isOpen("start"))
      column
        .body("start")
        .replaceChildren(...startTray(now, () => this.draw()));
  }
}
