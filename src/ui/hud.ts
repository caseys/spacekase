import { inTip, type ActionId } from "./bindings";
import type { System } from "../sim/faults";
import { padHeatNote } from "../sim/padMistakes";
import { modsCost, modsPanel } from "./mods";
import { losesWorld, panelRow } from "../app/applying";
import { fullscreenAllowed, toggleFullscreen } from "./splash";
import {
  allSettings,
  addSettings,
  GROUPS,
  choice,
  onOff,
  showsSettings,
  type Setting,
} from "./quickSettings";
import { controlsTab } from "./controlsTab";
import { settingsPage } from "./settingRows";
import { setScreenHz } from "./graphicsSettings";
import { pausesHidden, setPausesHidden } from "./background";
import { climbMark, setClimbMark } from "../render/navball";
import { setShaking, shaking, type Shaking } from "../render/tremor";
import type { Compiled, Phase } from "../vessel/craft";
import type { PadState } from "../sim/protocol";
import { audio } from "../audio/engine";
import type { StageItem } from "../vessel/staging";
import { online } from "../app/online";
import {
  StageDrag,
  stageCard,
  type StageCard,
  type StageDragHooks,
} from "./stageList";
import {
  StepButton,
  type Act,
  type Power,
  type Step,
  type StepActs,
} from "./nextStep";
import { readoutsKey, Supplies } from "./supplies";

// Flight palettes outside the navball cluster: staging and the Escape menu (the Environment card: environment.ts). Everything sits on a panel; DOM is only touched when text changes.

/** What a tab of the settings says, where the name is too long for it. */
const SHORT: Record<string, string> = {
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
/** The frame rate in the corner of the flat screen (a headset has it on the watch). "": none. */
let rateEl: HTMLElement | null = null;
let rateSaid = "";
export function showFrameRate(said: string) {
  if (said === rateSaid) return;
  rateSaid = said;
  if (!rateEl)
    document.body.append(
      (rateEl = Object.assign(document.createElement("div"), { id: "fps" })),
    );
  rateEl.textContent = said.replace("\n", " · ");
}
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
/** 42 s, 3:05, 1:02:03. */
export const fmtClock = (t: number) => {
  const s = Math.max(0, Math.round(t));
  const p = (n: number) => String(n).padStart(2, "0");
  return s < 60
    ? `${s} s`
    : s < 3600
      ? `${Math.floor(s / 60)}:${p(s % 60)}`
      : `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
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
 * collapsed to the stage burning now and the next one. On its other tab, the ship's supplies (supplies.ts).
 */
type StgTab = "staging" | "supplies";
/** ms a tab stays that came up by itself. */
const SHOWN = 8000;
/** s of burning left in a stage: the next is about to go. */
const SOON = 8;
/** The keys that do what the button does. */
const KEYS: Partial<Record<Act, ActionId>> = {
  stage: "stage",
  gear: "gear",
  brake: "brake",
  rcs: "rcs",
};
export class StagingPanel {
  readonly root = el("div", "pal");
  private list = el("div", "stg-list");
  private dvTot = el("span", "num");
  private twr = el("span", "num");
  private mass = el("span", "num");
  private cards: (StageCard & { label: string })[] = [];
  private key = "";
  private first = 0;
  /** A plane's engine, or a glider's cable: in place of stages. */
  private carries = el("div", "stg-power");
  private fuel = el("span", "num");
  private lasts = el("span", "num");
  private pull = el("span", "num");
  private next: StepButton;
  /** The same among the ship's controls, in the column (app/leftColumn.ts). */
  private near: StepButton;
  private collapsed =
    localStorage.getItem("spacerace.stagingCollapsed") === "1";
  private drag: StageDrag;

  constructor(acts: StepActs, hooks: StageDragHooks) {
    this.root.id = "stages";
    const hd = el("div", "pal-hd");
    const fold = el(
      "button",
      "stg-fold",
      '<svg viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    );
    fold.title = "Collapse / expand";
    fold.onclick = () => this.setCollapsed(!this.collapsed);
    const tabs = el("div", "stg-tabs");
    tabs.setAttribute("role", "tablist");
    for (const [id, b] of Object.entries(this.tabs) as [
      StgTab,
      HTMLElement,
    ][]) {
      b.setAttribute("role", "tab");
      b.onclick = () => {
        if (this.collapsed) this.setCollapsed(false);
        this.mine = id;
        this.stagingUntil = this.lowUntil = 0;
        localStorage.setItem("spacerace.stagingTab", id);
        this.pick();
      };
      tabs.append(b);
    }
    this.next = new StepButton(acts);
    this.near = new StepButton(acts);
    hd.append(fold, tabs);
    const ft = el("div", "stg-foot");
    const cell = (l: string, v: HTMLElement, of = "") => {
      const c = el("div", of);
      c.append(el("span", "lbl", l), v);
      return c;
    };
    ft.append(
      cell("Δv m/s", this.dvTot, "of-stages"),
      cell("TWR", this.twr, "of-stages"),
      cell("FUEL", this.fuel, "of-engine"),
      cell("TIME", this.lasts, "of-engine"),
      cell("PULL", this.pull, "of-winch"),
      cell("MASS t", this.mass),
      this.next.root,
    );
    const page = el("div", "stg-page");
    this.carries.append(el("span", "sl-name"), el("b", "num"));
    page.append(this.carries, this.list, ft, this.extra);
    this.root.append(hd, page, this.sup.root);
    this.setCollapsed(this.collapsed);
    this.drag = new StageDrag(this.list, hooks);
    this.pick();
  }

  // ---- Its two tabs. The player's choice holds; a stage about to go or just gone, and a supply running low, show their own for a while ----
  private tabs = {
    staging: el("button", "env-tab", "Staging"),
    supplies: el("button", "env-tab", "Supplies"),
  };
  private sup = new Supplies();
  private mine: StgTab =
    localStorage.getItem("spacerace.stagingTab") === "supplies"
      ? "supplies"
      : "staging";
  private stagingUntil = 0;
  private lowUntil = 0;
  private wasSoon = false;
  private wasStage = -1;
  private alone: StgTab | null = null;
  /** The one tab there is to show, whatever happens (the phone's sheet, dock.ts); null: as above. */
  set only(tab: StgTab | null) {
    this.alone = tab;
    this.pick();
  }
  private pick() {
    if (this.drag.active) return;
    const now = performance.now();
    const tab =
      this.alone ??
      (now < this.stagingUntil
        ? "staging"
        : now < this.lowUntil
          ? "supplies"
          : this.mine);
    this.root.classList.toggle("on-supplies", tab === "supplies");
    for (const [id, b] of Object.entries(this.tabs)) {
      b.classList.toggle("on", id === tab);
      const on = String(id === tab);
      if (b.getAttribute("aria-selected") !== on)
        b.setAttribute("aria-selected", on);
    }
    this.tabs.supplies.classList.toggle("danger", this.sup.low);
  }
  /** What the ship lives on. flight: another number, another flight. */
  supplies(rows: Readout[], flight: number) {
    if (flight !== this.flight) {
      this.flight = flight;
      this.sup.forget();
      this.wasStage = -1;
      this.stagingUntil = this.lowUntil = 0;
    }
    const now = performance.now();
    if (this.sup.update(rows))
      this.lowUntil = Math.max(now, this.stagingUntil) + SHOWN;
    this.pick();
  }
  /** What of it goes elsewhere in the column (app/leftColumn.ts). */
  get pieces() {
    return { supplies: this.sup.root, more: this.extra, step: this.near.root };
  }
  /** The palette in a few words. */
  get figure() {
    return this.root.dataset.by === "stages"
      ? `${Number(this.dvTot.textContent).toLocaleString("en")} m/s`
      : this.tabs.staging.textContent;
  }
  /** What runs low or, if nothing does, the first of the supplies. */
  get supply() {
    return this.sup.headline;
  }
  private flight = -1;
  /** k stages fired; soon: the next is about to be. */
  private staging(k: number, soon: boolean) {
    const fired = this.wasStage >= 0 && k !== this.wasStage;
    if (fired || (soon && !this.wasSoon))
      this.stagingUntil = performance.now() + SHOWN;
    this.wasStage = k;
    this.wasSoon = soon;
  }

  private extra = el("div");
  private extraKey = "";
  /** Rows under the stages: what is broken, what a jet gets of the air. */
  readouts(rows: Readout[]) {
    const key = readoutsKey(rows);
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

  /** What the button is for, and what carries it if that isn't stages. */
  goesBy(step: Step | null, power: Power | null) {
    this.next.show(step);
    this.near.show(step);
    const key = step && KEYS[step.act];
    const tip = step ? `${step.word}${key ? inTip(key) : ""}` : "";
    for (const { root } of [this.next, this.near])
      if (root.title !== tip) root.title = tip;
    const by = power?.title.toLowerCase() ?? "stages";
    if (this.root.dataset.by !== by) this.root.dataset.by = by;
    put(this.tabs.staging, power?.title ?? "Staging");
    if (!power) return;
    const [what, state] = [...this.carries.children] as HTMLElement[];
    put(what, power.what);
    put(state, power.state);
    this.carries.classList.toggle("on", power.on);
    put(
      this.fuel,
      power.fuel === null ? "—" : `${Math.round(power.fuel * 100)}%`,
    );
    put(this.lasts, power.time);
    put(this.pull, power.pull === null ? "—" : `${power.pull.toFixed(1)} g`);
  }

  private infraState = el("span", "sl-infra-st");
  /** items: per stage (staging.ts stageItems of the craft being flown); k: stages fired.
   *  pad: on the launch pad, shown as stage 0 (the launch infrastructure: tower arms and clamps). */
  update(
    c: Compiled,
    items: StageItem[][],
    k: number,
    ph: Phase[],
    /** The same with its engines as they stand: how long they burn. */
    now: Phase[],
    lit: boolean,
    twr: number,
    mass: number,
    pad: PadState | null = null,
    /** Another player flies it: its stages are theirs to set. */ theirs = false,
  ) {
    const first = Math.max(0, k - 1);
    const burning = ph.find((p) => p.k === k);
    this.staging(
      k,
      (pad?.seq ?? -1) >= 0 ||
        (lit && k < c.nStages && !!burning && burning.burn < SOON),
    );
    const key = `${theirs}|${!!pad}|${c.name}|${k}|${items.map((l) => l.map((it) => it.ids.join(",")).join(";")).join("/")}`;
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
        const card = stageCard(e, items[e] ?? [], theirs || e < k);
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
      const burn = now.find((x) => x.k === e + 1)?.burn;
      const tip = `Stage ${e + 1}: ${card.label}${hasFuel && p.mdot > 0 ? ` · ${p.dv.toFixed(0)} m/s${burn ? ` · burn ${fmtDur(burn)}` : ""}` : ""}`;
      if (card.root.title !== tip) card.root.title = tip;
      card.root.classList.toggle("lit", e === k - 1 && lit);
    });
    // Phases past the last event (the final stage burning out) still count toward Δv.
    for (const p of ph) if (p.k > c.nStages) total += p.dv;
    put(this.dvTot, total.toFixed(0));
    put(this.twr, twr.toFixed(2));
    put(this.mass, (mass / 1000).toFixed(mass < 1e5 ? 2 : 1));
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
  | {
      label: string;
      go: () => void;
      /** One of the two in the row under every tab, not a line of Go to. */
      kind?: "resume" | "exit";
    }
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
  /** Has any of the story been found, and the asking to find it again. */
  storyFound(): boolean;
  retellStory(): void;
  /** Mods the rocket in the builder has parts from. */
  modsInUse(): Set<string>;
  /** A ship is flown, and the page has its panels up. */
  flying(): boolean;
  hidePanels(): void;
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
    onOff("climb-mark", "Game", "Climb marker", climbMark, setClimbMark),
    choice<Shaking>(
      "shaking",
      "Game",
      "Vehicle shake",
      () => [
        [
          "off",
          "Off",
          "The ship never shakes, seen from outside or from its cabin",
        ],
        [
          "onset",
          "Onset",
          "It shakes as something changes, such as liftoff or a growing load, then settles",
        ],
        ["on", "On", "It shakes for as long as there is cause"],
      ],
      shaking,
      setShaking,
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
      about: [
        `Your own worlds wait while the game is in another tab or the screen is off.${online ? " The online world always goes on." : ""}`,
      ],
    },
    // (The way in without a keyboard. Opening the menu brings them back.)
    {
      id: "hide-panels",
      group: "Game",
      name: "Hide panels",
      value: () => "",
      step: () => a.hidePanels(),
      button: true,
      page: true,
      shown: () => a.flying(),
    },
    {
      id: "retell",
      group: "Game",
      name: "Reset the story",
      value: () => "Reset…",
      step: () => a.retellStory(),
      button: true,
      shown: () => a.storyFound(),
    },
  ];
  return () => list;
}
type Pane =
  | "goto"
  | "settings"
  | "controls"
  | "mods"
  | "ships"
  | "worlds"
  | "friends"
  | "log";
/** The story's log: where one is, and what has been done, the newest first. */
export interface StoryLog {
  now: { name: string; about: string } | null;
  done: { name: string; ago: string }[];
}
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
  private log = el("div", "menu-list menu-log");
  private logB!: HTMLButtonElement;
  private mods = modsPanel(
    () => this.a.modsInUse(),
    () => this.a.reload(),
  );
  /** Under every pane the same row: back to the game, out of it, and Apply when there is something to. */
  private row = el("div", "menu-row");
  private lines: MenuEntry[] = [];
  /** The tab of the settings that is open, and what Apply comes back to: that, or Mods. */
  private group = "";
  private tab = "";
  private syncRow() {
    const due = panelRow(
      this.lines,
      this.tab,
      // (another pane than the settings has no button of theirs)
      this.root.classList.contains("show-settings") ? allSettings() : [],
    );
    const say = due.some((b) => b.label === "Apply")
      ? [losesWorld(), modsCost()].filter(Boolean).join("\n")
      : "";
    const note = el("small", "set-note");
    note.textContent = say;
    this.row.replaceChildren(
      this.recall,
      note,
      ...due.map((r) => {
        const b = el("button", r.main ? "primary" : "", r.label);
        b.onclick = r.go;
        return b;
      }),
    );
  }
  private groups = new Map<string, () => void>();
  /** Opens the settings at one of their tabs, or Mods. */
  settings(tab: string) {
    this.groups.get(tab)?.();
    this.pane(tab === "Mods" ? "mods" : "settings");
  }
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
      "show-log",
      "show-friends",
    );
    if (which === "mods") this.mods.show();
    this.tab = which === "mods" ? "Mods" : this.group;
    this.controls.quiet();
    if (which === "ships" || which === "worlds")
      this.a[which](this.lists[which]);
    this.root.classList.add(`show-${which}`);
    for (const [k, b] of this.tabBs) b.classList.toggle("on", k === which);
    if (chosen) this.box.scrollTop = 0; // a phone: the pane from its top
    this.syncRow();
  }
  /** Open Mods, if it isn't, and have this zip fetched there. */
  showMods(zip?: { url: URL; name: string }) {
    if (!this.root.classList.contains("show-mods")) this.pane("mods");
    if (zip) this.mods.take(zip);
  }
  /** null: there is no story here, and no tab. */
  setLog(log: StoryLog | null) {
    this.logB.style.display = log ? "" : "none";
    if (!log) {
      if (this.root.classList.contains("show-log"))
        this.pane(this.first, false);
      return;
    }
    const text = (tag: "b" | "div" | "span", cls: string, words: string) => {
      const e = el(tag, cls);
      e.textContent = words;
      return e;
    };
    const all: HTMLElement[] = [];
    if (log.now)
      all.push(
        text("b", "", log.now.name),
        text("div", "menu-empty", log.now.about),
      );
    for (const d of log.done) {
      const row = el("div", "ct-row");
      row.append(text("span", "", d.name), text("span", "menu-empty", d.ago));
      all.push(row);
    }
    if (!all.length) all.push(text("div", "menu-empty", "Nothing yet"));
    this.log.replaceChildren(...all);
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
    this.lines = lines;
    this.syncRow();
    const all = lines.flatMap((l): HTMLElement[] => {
      if ("kind" in l && l.kind) return [];
      if ("returns" in l) return [this.checkpoints([...l.returns, ...l.more])];
      const b = el("button");
      b.textContent = l.label;
      b.onclick = l.go;
      return [b];
    });
    this.goto.replaceChildren(...all);
    // Nowhere to go from here, as for a guest, or on the title: no such tab, and the menu opens on the settings.
    this.gotoB.style.display = all.length ? "" : "none";
    this.first = all.length ? "goto" : "settings";
  }
  private checkpoints(to: ReturnLine[]) {
    const box = el("div", "menu-back");
    box.append(
      el("span", "lbl", "Go back to"),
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
  /** In flight: what leaving, for any place in Go to or by Exit, does to a ship that can't stay where it is ("": it stays). */
  setRecall(t: string) {
    put(this.recall, t);
    this.recall.hidden = !t;
  }
  /** What Go to says of recalling the ship flown ("": nothing). */
  get recallNote() {
    return this.recall.hidden ? "" : (this.recall.textContent ?? "");
  }
  /** Go to, as a card says it (ui/cards.ts), while the menu is open: all but the way out to the title. */
  asking() {
    if (!this.open) return null;
    const does = (label: string, act: () => void) => ({ label, act });
    return {
      title: this.title.textContent ?? "",
      text: this.recallNote,
      buttons: this.lines.flatMap((l) =>
        "returns" in l
          ? [
              ...l.returns.map((r) => does(`Go back to: ${r.label}`, r.go)),
              ...l.more.map((r) => does(r.label, r.go)),
            ]
          : l.kind === "exit"
            ? []
            : [does(l.label, l.go)],
      ),
    };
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
    this.logB = tabB("log", "Log");
    this.logB.style.display = "none";
    this.notTitle.push(shipsB, worldsB); // the title screen lists the worlds itself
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
      this.logB,
    );
    // Friends: who is here with you, and who may call. Its own line: a visitor has no Worlds to keep it under.
    const friends = el("div", "menu-settings menu-friends");
    if (online) {
      const world = el("div", "set-row");
      const page = el("div", "set-page");
      this.pageSyncs.push(
        () => {
          if (this.open) online!.friendsTab(world);
        },
        settingsPage("Friends", page, () => this.sync()),
      );
      friends.append(world, page, online.callSettings());
      main.append(tabB("friends", "Friends"));
    }
    const set = el("div", "menu-settings");
    this.account.hidden = true;
    // A tab for each kind of thing, with the headset's names: both draw one list (ui/quickSettings.ts).
    const tabs = el("div", "seg set-tabs");
    const pages = el("div", "set-pages");
    const more = online ? ["Character"] : [];
    for (const name of [...GROUPS, ...more]) {
      const page = el("div", "set-page");
      if (name === "Character")
        this.pageSyncs.push(() => {
          if (this.open) online!.characterTab(page);
        });
      else {
        const rows = settingsPage(name, page, () => this.sync());
        // (a tab with nothing in it isn't shown)
        this.pageSyncs.push(() => {
          rows();
          tab.style.display = page.childElementCount ? "" : "none";
        });
      }
      const open = () => {
        this.group = this.tab = name;
        for (const x of tabs.children) x.classList.toggle("on", x === tab);
        for (const x of pages.children) x.classList.toggle("off", x !== page);
        this.syncRow();
      };
      const tab = btn(SHORT[name] ?? name, open);
      this.groups.set(name, open);
      page.classList.add("off");
      tabs.append(tab);
      pages.append(page);
    }
    // (this menu is read without a headset: it opens on Sound, not on the first tab)
    this.groups.get("Sound")!();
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
    const side = el("div", "menu-side");
    side.append(
      this.goto,
      set,
      this.controls.root,
      this.mods.root,
      this.lists.ships,
      this.lists.worlds,
      this.log,
      friends,
      this.row,
    );
    this.box.append(back, main, side);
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
    this.syncRow();
  }
  /** Flight (paused) or hangar: which buttons, settings and controls it shows.
   *  ships: from the ship picker. title: opened from the splash's menu button, just settings and controls (nothing to resume or leave). */
  setContext(c: "flight" | "hangar" | "title" | "ships") {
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
    if (v) this.pane(this.first, false); // (a phone: on the menu)
    if (v) this.sync();
    audio.pause(v); // world sound fades with the menu; UI sounds keep playing
    this.root.classList.toggle("open", v);
    put(this.info, info);
  }
}
