import { inTip, whenBound } from "./bindings";
import type { System } from "../sim/faults";
import { padHeatNote } from "../sim/padMistakes";
import { modsPanel } from "./mods";
import { fullscreenAllowed, toggleFullscreen } from "./splash";
import { VR } from "../render/vr";
import {
  addSettings,
  GROUPS,
  onOff,
  showsSettings,
  type Setting,
} from "./quickSettings";
import { controlsTab } from "./controlsTab";
import { settingsPage } from "./settingRows";
import { setScreenHz } from "./graphicsSettings";
import { pausesHidden, setPausesHidden } from "./background";
import type { Compiled, Phase } from "../vessel/craft";
import type { PadState, Snapshot } from "../sim/protocol";
import { fmtLast, fmtW } from "../vessel/power";
import { audio } from "../audio/engine";
import type { StageItem } from "../vessel/staging";
import { online } from "../app/online";
import {
  StageDrag,
  stageCard,
  type StageCard,
  type StageDragHooks,
} from "./stageList";

// Flight palettes outside the navball cluster: staging and the Escape menu (the Environment card: environment.ts). Everything sits on a panel; DOM is only touched when text changes.

/** What a tab of the settings says, where the name is too long for it. */
const SHORT: Record<string, string> = {
  "VR comfort": "VR",
  Development: "Dev",
};
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  html = "",
) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
/** Set text only when it changed (no layout work for unchanged values). */
const put = (e: HTMLElement, s: string) => {
  if (e.textContent !== s) e.textContent = s;
};
/** Like put, but a trailing unit ("12.3 km", "980 m/s", "9.6 t") goes in a small, light label. */
const UNIT = /^(.*\d)\s(m\/s|km|m|t|kPa|K)$/;
export const putU = (e: HTMLElement, s: string) => {
  if (e.dataset.v === s) return;
  e.dataset.v = s;
  const m = UNIT.exec(s);
  if (!m) {
    e.textContent = s;
    return;
  }
  const u = document.createElement("span");
  u.className = "unit";
  u.textContent = m[2];
  e.replaceChildren(m[1], u);
};

/** Metres below 10 km, then km with fixed decimals: no unit flip-flop near a round altitude. */
export const fmtDist = (m: number) => {
  if (!isFinite(m)) return "—";
  const a = Math.abs(m);
  if (a < 10_000) return `${(Math.round(m) || 0).toLocaleString("en")} m`; // never "-0"
  // Between stars, in Tellus's distances from Helios (AU_M, which this doesn't load).
  if (a >= 1.2e12)
    return `${(m / 1.2287e10).toLocaleString("en", { maximumFractionDigits: 0 })} AU`;
  if (a >= 1e9)
    return `${(m / 1e9).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} M km`; // between planets
  const dp = a < 1e6 ? 2 : 1;
  return `${(m / 1000).toLocaleString("en", { minimumFractionDigits: dp, maximumFractionDigits: dp })} km`;
};
export const fmtTime = (s: number) => {
  if (!isFinite(s)) return "—";
  const neg = s < 0;
  s = Math.abs(s);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return `${neg ? "−" : ""}${d ? d + "d " : ""}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
};
const fmtDur = (s: number) =>
  !isFinite(s) || s <= 0
    ? ""
    : s < 60
      ? `${s.toFixed(0)} s`
      : `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`;

/** A row under the staging panel: a name, a figure, and if there's a level (0..1) a bar, then a few words. low: in red, and shown even when the panel is folded up. */
export interface Readout {
  label: string;
  value: string;
  level?: number;
  note?: string;
  low?: boolean;
  title?: string;
  /** The ship system it shows: when that fails, its figure glitches on the cockpit's screen (src/render/glitch.ts). */
  system?: System;
}

/** The action buttons that have something on them (src/modules/buttons.ts): a small row; each is pressed like Alt with its number. */
export class ActionBar {
  readonly root = el("div", "pal");
  private key = "";
  constructor(private readonly press: (n: number) => void) {
    this.root.id = "actions";
    this.root.hidden = true;
  }
  update(list: { n: number; label: string; on: boolean }[]) {
    const key = JSON.stringify(list);
    if (key === this.key) return;
    this.key = key;
    this.root.hidden = !list.length;
    this.root.replaceChildren(
      ...list.map(({ n, label, on }) => {
        const b = el("button", on ? "act on" : "act");
        b.setAttribute("aria-pressed", String(on));
        const k = el("b", "", String(n % 10));
        const t = el("span", "");
        t.textContent = label;
        b.append(k, t);
        b.title = `${label || `Button ${n}`} (Alt+${n % 10})`;
        b.onclick = () => {
          b.blur();
          this.press(n);
          b.classList.add("hit");
          setTimeout(() => b.classList.remove("hit"), 160);
        };
        return b;
      }),
    );
  }
}

/**
 * Staging: one card per remaining stage (stageList.ts), fuel and Δv on it. Drag to reorder or
 * group, right-click / long-press for "Execute this stage now". Two sizes: the full list, or
 * collapsed to the stage burning now and the next one.
 */
export class StagingPanel {
  readonly root = el("div", "pal");
  private list = el("div", "stg-list");
  private dvTot = el("span", "num");
  private dvHd = el("span", "num stg-hd-dv");
  private twr = el("span", "num");
  private mass = el("span", "num");
  private cards: (StageCard & { label: string })[] = [];
  private key = "";
  private first = 0;
  private collapsed =
    localStorage.getItem("spacerace.stagingCollapsed") === "1";
  private drag: StageDrag;

  constructor(stageNext: () => void, hooks: StageDragHooks) {
    this.root.id = "stages";
    const hd = el("div", "pal-hd");
    const fold = el(
      "button",
      "stg-fold",
      '<svg viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    );
    fold.title = "Collapse / expand";
    fold.onclick = () => this.setCollapsed(!this.collapsed);
    const title = el("div", "pal-title", "Staging");
    title.onclick = () => this.setCollapsed(!this.collapsed);
    const go = el(
      "button",
      "stage-btn",
      '<svg viewBox="0 0 12 12"><path d="M6 2.2l3.6 4H7.3v3.6H4.7V6.2H2.4z" fill="currentColor"/></svg>',
    );
    whenBound(() => (go.title = `Stage${inTip("stage")}`));
    go.onclick = stageNext;
    hd.append(fold, title, this.dvHd, go);
    const ft = el("div", "stg-foot");
    const cell = (l: string, v: HTMLElement) => {
      const c = el("div");
      c.append(el("span", "lbl", l), v);
      return c;
    };
    ft.append(
      cell("Δv", this.dvTot),
      cell("TWR", this.twr),
      cell("MASS", this.mass),
    );
    this.bat.append(
      el("span", "lbl", "BATTERY"),
      this.batPct,
      this.batBar,
      this.batNote,
    );
    this.batBar.append(this.batFill);
    this.root.append(hd, this.list, ft, this.bat, this.extra);
    this.setCollapsed(this.collapsed);
    this.drag = new StageDrag(this.list, hooks);
  }

  private bat = el("div", "stg-bat");
  private batPct = el("span", "num");
  private batBar = el("span", "bar");
  private batFill = el("i");
  private batNote = el("span", "note");
  /** The battery: how full, and how long it lasts as things are now. */
  power(p: Snapshot["power"]) {
    this.bat.style.display = p ? "" : "none";
    if (!p) return;
    const part = p.charge / p.cap;
    const net = p.make - p.use;
    put(this.batPct, `${Math.round(part * 100)}%`);
    const w = `${(part * 100).toFixed(1)}%`;
    if (this.batFill.style.width !== w) this.batFill.style.width = w;
    this.bat.classList.toggle("low", (p.level ?? 0) >= 2 || part < 0.1);
    put(
      this.batNote,
      p.dead
        ? "flat"
        : p.level === 2
          ? "critical"
          : p.level === 1
            ? "saving power"
            : net < -0.5
              ? `${fmtLast(p.charge / -net)} left`
              : net > 0.5 && part < 0.999
                ? `+${fmtW(net)}`
                : "steady",
    );
    const tip = `Makes ${fmtW(p.make)}, uses ${fmtW(p.use)}`;
    if (this.bat.title !== tip) this.bat.title = tip;
  }

  private extra = el("div");
  private extraKey = "";
  /** Plugins' rows. */
  readouts(rows: Readout[]) {
    const key = JSON.stringify(rows);
    if (key === this.extraKey) return;
    this.extraKey = key;
    this.extra.replaceChildren(
      ...rows.map((r) => {
        const row = el("div", `stg-bat${r.low ? " low" : ""}`);
        const note = el("span", "note");
        const lbl = el("span", "lbl");
        const num = el("span", "num");
        const bar = el("span", "bar");
        const fill = el("i");
        lbl.textContent = r.label;
        num.textContent = r.value;
        note.textContent = r.note ?? "";
        row.title = r.title ?? "";
        fill.style.width = `${Math.max(0, Math.min(1, r.level ?? 0)) * 100}%`;
        bar.append(fill);
        if (r.level === undefined) bar.style.visibility = "hidden";
        row.append(lbl, num, bar, note);
        return row;
      }),
    );
  }

  private setCollapsed(c: boolean) {
    this.collapsed = c;
    this.root.classList.toggle("collapsed", c);
    localStorage.setItem("spacerace.stagingCollapsed", c ? "1" : "0");
  }

  private infraState = el("span", "sl-infra-st");
  /** items: per stage (staging.ts stageItems of the craft being flown); k: stages fired.
   *  pad: on the launch pad, shown as stage 0 (the launch infrastructure: tower arms and clamps). */
  update(
    c: Compiled,
    items: StageItem[][],
    k: number,
    ph: Phase[],
    lit: boolean,
    twr: number,
    mass: number,
    pad: PadState | null = null,
  ) {
    const first = Math.max(0, k - 1);
    const key = `${!!pad}|${c.name}|${k}|${items.map((l) => l.map((it) => it.ids.join(",")).join(";")).join("/")}`;
    if (key !== this.key && !this.drag.active) {
      this.key = key;
      this.first = first;
      this.cards = [];
      const nodes: HTMLElement[] = [];
      if (pad) {
        const card = el("div", "sl-card infra cur");
        card.dataset.e = "-1";
        const hd = el("div", "sl-hd");
        hd.append(
          el("span", "sl-n", "0"),
          el("span", "sl-name", "Infrastructure"),
          this.infraState,
        );
        card.append(hd);
        card.title =
          "Stage 0: tower arms and hold-down clamps. Space runs the launch sequence; right-click for controls";
        nodes.push(card);
      }
      for (let e = first; e < c.nStages; e++) {
        // The active card: the stage burning now, or on the pad the first one to fire; then the next.
        const card = stageCard(e, items[e] ?? [], e < k);
        card.root.classList.toggle("cur", e === first && !pad);
        card.root.classList.toggle("nx", e === first + 1);
        nodes.push(card.root);
        this.cards.push({ ...card, label: c.labels[e] });
      }
      if (!nodes.length) nodes.push(el("div", "stg-empty", "No stages left"));
      this.list.replaceChildren(...nodes);
    }
    if (pad) {
      put(
        this.infraState,
        !pad.held
          ? "released"
          : pad.seq >= 0
            ? pad.seq < 6
              ? `T−${Math.ceil(6 - pad.seq)}`
              : "ignition"
            : pad.armsAway
              ? "ready"
              : "arms on",
      );
      const hot = padHeatNote(pad.heat ?? 0);
      if (hot) put(this.infraState, `${hot.text} ⓘ`);
      if (this.infraState.title !== (hot?.why ?? ""))
        this.infraState.title = hot?.why ?? "";
    }
    let total = 0;
    this.cards.forEach((card, i) => {
      const e = this.first + i;
      const p = ph.find((x) => x.k === e + 1);
      total += p?.dv ?? 0;
      const hasFuel = !!p && p.fed;
      const vis = hasFuel ? "" : "none";
      if (card.fuel.style.display !== vis) card.fuel.style.display = vis;
      if (hasFuel) {
        const w = `${(p.propFrac * 100).toFixed(1)}%`;
        if (card.fuelBar.style.width !== w) {
          card.fuelBar.style.width = w;
          card.oxBar.style.width = w;
        }
      }
      card.fuel.classList.toggle("low", hasFuel && p.propFrac < 0.15);
      put(card.dv, p && p.dv > 0.5 ? `${p.dv.toFixed(0)}` : "");
      const tip = `Stage ${e + 1}: ${card.label}${hasFuel && p.mdot > 0 ? ` · ${p.dv.toFixed(0)} m/s · burn ${fmtDur(p.burn)}` : ""}`;
      if (card.root.title !== tip) card.root.title = tip;
      card.root.classList.toggle("lit", e === k - 1 && lit);
    });
    // Phases past the last event (the final stage burning out) still count toward Δv.
    for (const p of ph) if (p.k > c.nStages) total += p.dv;
    putU(this.dvTot, `${total.toFixed(0)} m/s`);
    put(this.dvHd, `Δv ${total.toFixed(0)}`);
    put(this.twr, twr.toFixed(2));
    putU(this.mass, `${(mass / 1000).toFixed(2)} t`);
  }
}

// ---- Escape menu --------------------------------------------------------------------
/** A place this flight can go back to. ago: how long since. */
export interface ReturnLine {
  label: string;
  ago: string;
  go: () => void;
}
/** One of Go to's lines (app/gameMenu.ts says which): a button, or the checkpoints and, after them, what else starts again. */
export type MenuEntry =
  | { label: string; go: () => void; kind?: "resume" | "recover" | "about" }
  | { returns: ReturnLine[]; more: ReturnLine[] };
export interface MenuActions {
  resume(): void;
  hangar(): void;
  /** Hangar: fly the craft being built (from the pad). */
  launchPad(): void;
  /** Back to the title screen. */
  home(): void;
  /** The ships in this world; the worlds there are: drawn into the menu's pane. */
  ships(into: HTMLElement): void;
  worlds(into: HTMLElement): void;
  /** Development: a ship put straight into orbit, where the world allows it. */
  canPlace(): boolean;
  place(): void;
  /** Hangar: back to the ship being flown. */
  back(): void;
  trajectory(): boolean;
  setTrajectory(on: boolean): void;
  /** Mods the rocket in the builder has parts from. */
  modsInUse(): Set<string>;
  about(): void;
  /** In flight, down on Tellus: the ship is recovered where it is. */
  recover(): void;
  /** Load the game again, to use a new choice of mods. */
  reload(): void;
}
/** The Game tab's settings. */
function gameSettings(a: MenuActions): () => Setting[] {
  const list: Setting[] = [
    onOff(
      "trajectory",
      "Game",
      "Trajectory line",
      () => a.trajectory(),
      (on) => a.setTrajectory(on),
    ),
    {
      ...onOff(
        "fullscreen",
        "Game",
        "Fullscreen",
        () => !!document.fullscreenElement,
        () => void toggleFullscreen(),
      ),
      page: true,
      shown: () => fullscreenAllowed,
    },
    {
      ...onOff(
        "pause-hidden",
        "Game",
        "Pause in background",
        pausesHidden,
        setPausesHidden,
      ),
      page: true,
      about: [
        `Your own worlds wait while the game is in another tab or the screen is off.${online ? " The online world always goes on." : ""}`,
      ],
    },
  ];
  return () => list;
}
type Pane = "goto" | "settings" | "controls" | "mods" | "ships" | "worlds";
export class Menu {
  readonly root = el("div", "");
  private box = el("div", "menu-box");
  private controls = controlsTab();
  /** Go to: Resume, and every way out of here. */
  private goto = el("div", "menu-goto");
  private recall = el("div", "menu-recall");
  /** Ships and Worlds: lists drawn when their tab is chosen. */
  private lists = {
    ships: el("div", "menu-list menu-ships sp-worlds"),
    worlds: el("div", "menu-list menu-worlds sp-worlds"),
  };
  private mods = modsPanel(
    () => this.a.modsInUse(),
    () => this.a.reload(),
  );
  private inFlight = false;
  /** The buttons that are tabs: each shows its own pane beside the menu, one at a time. */
  private tabBs = new Map<Pane, HTMLButtonElement>();
  /** chosen: tapped just now. On a phone the menu is a list: a pane chosen from it takes the screen, with Back. */
  private pane(which: Pane, chosen = true) {
    this.root.classList.toggle("in-pane", chosen);
    this.root.classList.remove(
      "show-goto",
      "show-settings",
      "show-controls",
      "show-mods",
      "show-ships",
      "show-worlds",
    );
    if (which === "mods") this.mods.show(this.inFlight);
    this.controls.quiet();
    if (which === "ships" || which === "worlds")
      this.a[which](this.lists[which]);
    this.root.classList.add(`show-${which}`);
    for (const [k, b] of this.tabBs) b.classList.toggle("on", k === which);
    if (chosen) this.box.scrollTop = 0; // a phone: the pane from its top
  }
  /** Open Mods, if it isn't, and have this zip fetched there. */
  showMods(zip?: { url: URL; name: string }) {
    if (!this.root.classList.contains("show-mods")) this.pane("mods");
    if (zip) this.mods.take(zip);
  }
  private info = el("div", "menu-info");
  private account = el("div", "set-row");
  /** Who is logged in, as it is now. */
  showAccount() {
    online?.accountRow(this.account);
  }
  private title = el("div", "menu-title", "Paused");
  /** Go to, drawn from the list. */
  setLines(lines: MenuEntry[]) {
    const all = lines.flatMap((l): HTMLElement[] => {
      if ("returns" in l) return [this.checkpoints([...l.returns, ...l.more])];
      const b = el("button");
      b.textContent = l.label;
      b.className =
        l.kind === "resume"
          ? "primary"
          : l.kind === "about"
            ? "menu-about"
            : "";
      b.onclick = l.go;
      return [b];
    });
    // The word on recalling goes under the first lines, over the ways out.
    const top = lines.filter(
      (l) => "kind" in l && (l.kind === "resume" || l.kind === "recover"),
    ).length;
    all.splice(top, 0, this.recall);
    this.goto.replaceChildren(...all);
  }
  private checkpoints(to: ReturnLine[]) {
    const box = el("div", "menu-back");
    box.append(
      el("span", "lbl", to.length ? "Checkpoints" : "No checkpoints"),
      ...to.map((m) => {
        const b = el("button");
        b.append(m.label); // (a ship's name is in it: text, not HTML)
        if (m.ago) {
          const s = el("small");
          s.textContent = `${m.ago} ago`;
          b.append(s);
        }
        b.onclick = m.go;
        return b;
      }),
    );
    return box;
  }
  /** In flight: what leaving for any place in Go to does to a ship that can't stay where it is ("": it stays). */
  setRecall(t: string) {
    put(this.recall, t);
    this.recall.hidden = !t;
  }
  /** What Go to says of recalling the ship flown ("": nothing). */
  get recallNote() {
    return this.recall.hidden ? "" : (this.recall.textContent ?? "");
  }
  /** Not for a guest in somebody else's ship. */
  private ownOnly: HTMLElement[] = [];
  private notTitle: HTMLElement[] = [];
  private titleOnly: HTMLElement[] = [];
  private gotoB!: HTMLButtonElement;
  /** The pane the menu opens on. */
  private first: Pane = "goto";
  open = false;
  /** What the lines do. */
  get acts() {
    return this.a;
  }

  constructor(private a: MenuActions) {
    this.root.id = "menu";
    addSettings(gameSettings(a));
    const btn = (label: string, fn: () => void, cls = "") => {
      const b = el("button", cls, label);
      b.onclick = fn;
      return b;
    };
    const main = el("div", "menu-main");
    const tabB = (k: Pane, label: string) => {
      const b = btn(label, () => this.pane(k), "menu-tab");
      this.tabBs.set(k, b);
      return b;
    };
    const shipsB = tabB("ships", "Ships");
    const worldsB = tabB("worlds", "Worlds");
    this.ownOnly.push(shipsB, worldsB);
    const closeB = btn("Close", () => a.resume(), "primary");
    this.gotoB = tabB("goto", "Go to");
    this.notTitle.push(this.gotoB, shipsB, worldsB); // the title screen lists the worlds itself
    this.recall.hidden = true;
    this.titleOnly.push(closeB);
    main.append(
      this.title,
      closeB,
      this.gotoB,
      tabB("settings", "Settings"),
      tabB("controls", "Controls"),
      this.mods.mark(tabB("mods", "Mods")),
      shipsB,
      worldsB,
    );
    const set = el("div", "menu-settings");
    this.account.hidden = true;
    // A tab for each kind of thing, with the headset's names: both draw one list (ui/quickSettings.ts).
    const tabs = el("div", "seg set-tabs");
    const pages = el("div", "set-pages");
    const calls = online?.callSettings();
    calls?.querySelector(":scope > .lbl")?.remove(); // the tab says it
    const more = online ? ["Character", "Friends", "Calls"] : [];
    for (const name of [...GROUPS, ...more]) {
      if (name === "VR comfort" && !VR) continue;
      const page = el("div", "set-page");
      if (name === "Calls") page.append(calls!);
      else if (name === "Character")
        this.pageSyncs.push(() => {
          if (this.open) online!.characterTab(page);
        });
      else this.pageSyncs.push(settingsPage(name, page, () => this.sync()));
      const tab = btn(SHORT[name] ?? name, () => {
        for (const x of tabs.children) x.classList.toggle("on", x === tab);
        for (const x of pages.children) x.classList.toggle("off", x !== page);
      });
      tab.classList.toggle("on", !tabs.childElementCount);
      page.classList.toggle("off", !!pages.childElementCount);
      if (name === "Friends")
        this.pageSyncs.push(() => {
          tab.style.display = page.childElementCount ? "" : "none";
        });
      tabs.append(tab);
      pages.append(page);
    }
    document.addEventListener("fullscreenchange", () => this.sync());
    showsSettings(() => this.sync());
    set.append(this.account, tabs, pages, this.info);
    // On a phone, over a pane: back to the menu.
    const back = btn(
      "‹ Menu",
      () => {
        this.root.classList.remove("in-pane");
        this.box.scrollTop = 0;
      },
      "menu-backbar",
    );
    this.box.append(
      back,
      main,
      this.goto,
      set,
      this.controls.root,
      this.mods.root,
      this.lists.ships,
      this.lists.worlds,
    );
    this.root.appendChild(this.box);
    this.pane(this.first, false);
    this.root.onclick = (e) => {
      if (e.target === this.root) a.resume();
    };
    this.sync();
  }

  setInfo(t: string) {
    this.info.textContent = t;
  }
  private pageSyncs: (() => void)[] = [];
  /** Bring the settings shown up to date: they can be changed elsewhere. */
  sync() {
    for (const f of this.pageSyncs) f();
  }
  /** Flight (paused) or hangar: which buttons, settings and controls it shows.
   *  ships: from the ship picker. title: opened from the splash's gear, just settings and controls (nothing to resume or leave). */
  setContext(c: "flight" | "hangar" | "title" | "ships") {
    this.inFlight = c === "flight";
    // The title has nowhere to go: its menu opens on the settings.
    this.first = c === "title" ? "settings" : "goto";
    if (c === "title" && this.root.classList.contains("show-goto"))
      this.pane("settings", false);
    this.title.textContent =
      c === "flight"
        ? "Paused"
        : c === "hangar"
          ? "Builder"
          : c === "ships"
            ? "Menu"
            : "Settings";
    for (const e of this.notTitle)
      e.style.display = c === "title" ? "none" : "";
    for (const e of this.titleOnly)
      e.style.display = c === "title" ? "" : "none";
    const guest = !!online?.leaves() && c !== "title";
    if (guest) for (const e of this.ownOnly) e.style.display = "none";
    this.controls.open(c === "hangar" ? "Builder" : "Flight");
  }
  /** The screen's refresh rate, Hz: the frame limits offered go by it. */
  private hz = 0;
  showRate(hz: number) {
    if (hz === this.hz) return;
    this.hz = hz;
    setScreenHz(hz);
    this.sync();
  }
  show(v: boolean, info = "") {
    this.open = v;
    if (v) this.sync();
    audio.pause(v); // world sound fades with the menu; UI sounds keep playing
    this.root.classList.toggle("open", v);
    if (!v) this.pane(this.first, false); // the next time it opens on Go to (a phone: on the menu)
    put(this.info, info);
  }
}
