/**
 * The part menu: right-click (two-finger click) a part of the vessel in flight for its name and
 * whatever it can do (legs, propellant, engine on/off and thrust limit, lights, parachute...).
 * main.ts fills it; this only shows it at the pointer and closes it on outside clicks or Escape.
 */
import { titled } from "./info";
/** Which action button (1..10, null: none) an action is on, and a way to move it (src/modules/buttons.ts). */
export interface Bind {
  on: number | null;
  set: (button: number | null) => void;
}
/** Green, yellow or red: fine, look out, trouble. */
export type Tone = "good" | "warn" | "bad";
/** section: the group the row belongs to; a heading with `fold` hides the rest of its group. */
/** more: of Resources, but no fuel or propellant row: the headset lists it under More. */
export type MenuRow = Widget & { section?: string; more?: true };
type Widget =
  | { kind: "info"; text: string; tone?: Tone }
  /** Something drawn by its own code. key: what it shows now, so that the same is not drawn again. */
  | { kind: "node"; key: string; make: () => HTMLElement }
  /** A title over the rows that follow. fold (needs section): pressing it shows and hides them, and this is whether it starts folded. summary: said beside the title while folded. of: whose fold is remembered (the part kind). */
  | {
      kind: "heading";
      text: string;
      fold?: boolean;
      summary?: string;
      of?: string;
    }
  /** A name at the left and what it is at the right. level: a bar under it, 0 to 1. */
  | {
      kind: "value";
      label: string;
      value: string;
      tone?: Tone;
      level?: number;
      /** What it means, a paragraph each: behind a small "i". */
      about?: string[];
    }
  /** Several side by side: actions, or one of a few (on: the one chosen). */
  | {
      kind: "buttons";
      items: { label: string; on?: boolean; act: () => void }[];
    }
  | {
      kind: "button";
      label: string;
      on?: boolean;
      act: () => void;
      bind?: Bind;
      /** Only the player presses it. */
      player?: boolean;
    }
  /** An on/off switch. disabled: it says how it stands and takes no press. */
  | {
      kind: "toggle";
      label: string;
      on: boolean;
      disabled?: boolean;
      act: () => void;
      bind?: Bind;
    }
  /** Something to tick off. note: a few dim words under it. remove: with a small ✕ that does this. */
  | {
      kind: "check";
      label: string;
      on: boolean;
      act: () => void;
      note?: string;
      remove?: () => void;
    }
  /** Only the choice of action button, for an action the part has no row for. */
  | { kind: "bind"; label: string; bind: Bind }
  /** A short text, set when it is entered. hint: shown while it is empty. clear: it is empty again after that, to add one thing after another. */
  | {
      kind: "text";
      label: string;
      value: string;
      /** The name of an action button: there while buttons are being given out. */
      names?: boolean;
      hint?: string;
      clear?: boolean;
      max: number;
      set: (text: string) => void;
    }
  /** A colour picker. set runs as it's picked. */
  | { kind: "color"; label: string; value: string; set: (hex: string) => void }
  /** One of a list. */
  | {
      kind: "choice";
      label: string;
      value: string;
      options: { id: string; name: string }[];
      set: (id: string) => void;
      bind?: Bind;
      /** Side by side in place of a list: only up to three short names. */
      segmented?: boolean;
      /** What the options mean, a paragraph each: behind a small "i". */
      about?: string[];
    }
  /** 0 to 1, shown as a percentage; or with min and max, a number in that range (step, and unit written after it). show: its value in words. done: it was let go there. */
  | {
      kind: "slider";
      label: string;
      value: number;
      set: (v: number) => void;
      min?: number;
      max?: number;
      step?: number;
      unit?: string;
      show?: (v: number) => string;
      done?: (v: number) => void;
      bind?: Bind;
      /** − value + in place of a bar, a step at a press: for a few whole steps. It stops at the ends. */
      stepper?: boolean;
      /** Whose stepper it is (the part), where two panels may show the same label. */
      of?: string;
      /** A limiter: drawn as the bar with two ends, its middle marked. value is the upper end; low, where a lower one means something. Neither passes the other, nor 0 on a bar that goes below it. mirrored: the two are one number, either way about 0. */
      limit?: {
        low?: { value: number; set: (v: number) => void };
        mirrored?: boolean;
        /** There is no upper end: nothing works that way. */ lowOnly?: boolean;
        /** What the lower and the upper end are called, in words. */
        names?: [string, string];
      };
    };

/** An engine's thrust limit, 0 to 1. least: a solid motor's lowest (it has no lower end). low: what a throttleable one never goes under while it is lit. */
export const limitRow = (
  value: number,
  set: (v: number) => void,
  least?: number,
  low?: { value: number; set: (v: number) => void },
): MenuRow => ({
  kind: "slider",
  label: "Thrust limit",
  ...(least === undefined
    ? { value, set, limit: { low } }
    : {
        value: Math.round(Math.max(value, least) * 100),
        min: Math.round(least * 100),
        max: 100,
        step: 1,
        unit: "%",
        set: (v: number) => set(v / 100),
        limit: {},
      }),
});

/** A thruster block's limits, one bar for each way of the ship it can push: to the right of the middle that way (+), to the left the other. nozzle: one that pushes along an axis that way, if it has one (handed in: this file is loaded before the worlds are, and brings no sim with it). of: a nozzle's limit, percent. */
export function jetRows(
  nozzle: (axis: number, sign: 1 | -1) => number | undefined,
  of: (nozzle: number) => number,
  set: (axis: number, sign: 1 | -1, percent: number) => void,
): MenuRow[] {
  return (
    [
      ["Left-right", 0, "left", "right"],
      ["Up-down", 2, "down", "up"],
      ["Forward-back", 1, "back", "forward"],
    ] as const
  ).flatMap(([name, a, under, over]): MenuRow[] => {
    const up = nozzle(a, 1);
    const down = nozzle(a, -1);
    if (up === undefined && down === undefined) return [];
    return [
      {
        kind: "slider",
        label: `${name} limit`,
        value: up === undefined ? 0 : of(up),
        min: -100,
        max: 100,
        step: 1,
        unit: "%",
        set: (v) => set(a, 1, v),
        limit: {
          low:
            down === undefined
              ? undefined
              : { value: -of(down), set: (v) => set(a, -1, -v) },
          lowOnly: up === undefined,
          names: [under, over],
        },
      },
    ];
  });
}

const h = (t: string, cls: string, txt = "") => {
  const e = document.createElement(t);
  e.className = cls;
  e.textContent = txt;
  return e;
};
/** A slider's name at the left and what it is at the right, on a line of its own where the two don't fit on one. */
function sliderLabel(name: string) {
  const row = h("span", "pm-lab");
  const value = h("b", "");
  // (the space keeps the text "name value"; the line takes no room for it)
  row.append(h("span", "", name), " ", value);
  return { row, say: (text: string) => (value.textContent = text) };
}
/** A title's text, with a metre after a figure kept out of its capitals: "M" is another unit. */
const titleText = (text: string) =>
  text
    .split(/(?<=\d )(m)\b/)
    .map((part, i) => (i % 2 ? h("span", "pm-unit", part) : part));
/** What rows look like now: the same text, nothing to draw anew. */
export const rowsKey = (rows: MenuRow[]) =>
  JSON.stringify(
    rows.map((r) => [
      r.kind === "node"
        ? [r.key]
        : r.kind === "info" || r.kind === "heading"
          ? [
              r.kind,
              r.text,
              "tone" in r ? r.tone : 0,
              ...(r.kind === "heading" ? [r.summary, isFolded(r)] : []),
            ]
          : r.kind === "value"
            ? [r.label, r.value, r.tone, r.level?.toFixed(2), r.about]
            : r.kind === "buttons"
              ? r.items.map((x) => [x.label, x.on])
              : r.kind === "check"
                ? [r.label, r.note, r.on]
                : r.kind === "button" || r.kind === "toggle"
                  ? [r.kind, r.label, r.on, "disabled" in r && r.disabled]
                  : r.kind === "color" || r.kind === "bind"
                    ? [r.label]
                    : r.kind === "choice" || r.kind === "text"
                      ? [r.label, r.value]
                      : [
                          r.label,
                          (r.stepper ? stepped(r) : r.value).toFixed(2),
                          r.limit?.low?.value,
                        ],
      "bind" in r ? r.bind?.on : 0,
      binding,
      r.section,
    ]),
  );
type Heading = Extract<MenuRow, { kind: "heading" }>;
/** The sections opened or folded by hand, until the page is left. */
const folds = new Map<string, boolean>();
const foldId = (r: Heading) => `${r.of ?? ""}/${r.section}`;
/** Whether a heading's section is folded away; undefined: it is a plain title. While buttons are given out every section is open (giving: false in the headset, where the page's giving them out is nothing). */
export const isFolded = (r: Heading, giving = binding) =>
  r.fold === undefined || r.section === undefined
    ? undefined
    : !giving && (folds.get(foldId(r)) ?? r.fold);
/** Folds or opens a heading's section; not while buttons are given out, when all are open. */
export function setFold(r: Heading, folded: boolean, giving = binding) {
  if (!giving) folds.set(foldId(r), folded);
}
/** The title of a part's Details, folded to begin with on a phone. of: the part kind. */
export const detailsHead = (of: string): MenuRow => ({
  kind: "heading",
  text: "Details",
  section: "details",
  fold: document.body.classList.contains("mobile"),
  of,
});
/** The title of a part's Crew, folded to begin with where there are more than three people. of: the part kind. */
export const crewHead = (of: string, people: number): MenuRow => ({
  kind: "heading",
  text: "Crew",
  section: "crew",
  fold: people > 3,
  of,
});
/** Rows with each fold's default held at what it first was in `held` (a menu's own, emptied when it is opened anew): boarding mustn't fold Crew under the hand. */
export const holdFolds = (rows: MenuRow[], held: Map<string, boolean>) =>
  rows.map((r): MenuRow => {
    if (r.kind !== "heading" || r.fold === undefined) return r;
    const fold = held.get(r.section!) ?? r.fold;
    held.set(r.section!, fold);
    return { ...r, fold };
  });
/** Steps pressed that the rows don't show yet (in flight a press goes by message). seen: the values they may still say meanwhile. */
const steps = new Map<string, { to: number; seen: number[]; till: number }>();
const stepId = (r: Extract<MenuRow, { kind: "slider" }>) =>
  `${r.of ?? ""}/${r.label}`;
/** What a stepper shows: what was last pressed, until the row says it, says something else or a moment has passed. */
export function stepped(r: Extract<MenuRow, { kind: "slider" }>) {
  const p = steps.get(stepId(r));
  if (!p) return r.value;
  if (performance.now() < p.till && p.seen.includes(r.value)) return p.to;
  steps.delete(stepId(r));
  return r.value;
}
/** A step was pressed, from what was shown: shown as `to` until the row catches up. */
export function pressStep(
  r: Extract<MenuRow, { kind: "slider" }>,
  from: number,
  to: number,
) {
  steps.set(stepId(r), {
    to,
    seen: [...(steps.get(stepId(r))?.seen ?? [r.value]), from],
    till: performance.now() + 1500,
  });
}
/** Buttons are being given out: each action shows the one it is on. Off, the menus say nothing of them. */
let binding = false;
const KEYS =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="12" height="12" rx="3"/><circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none"/></svg>';
/** The icon at the top of a part's menu that shows and hides the action buttons (none: nothing there can go on one). */
export function bindIcon(rows: MenuRow[], redraw: () => void) {
  if (!rows.some((r) => "bind" in r && r.bind)) return [];
  const b = document.createElement("button");
  b.type = "button";
  b.className = `pm-keys${binding ? " on" : ""}`;
  b.innerHTML = KEYS;
  b.title = "Action buttons";
  b.setAttribute("aria-label", b.title);
  b.setAttribute("aria-pressed", String(binding));
  b.onclick = (e) => {
    e.stopPropagation();
    binding = !binding;
    redraw();
  };
  return [b];
}
/** The controls for some rows (also used by the builder's part panel). redraw: one was used; sliding: a slider is held. */
export function menuRows(
  rows: MenuRow[],
  redraw: () => void,
  sliding: (on: boolean) => void = () => {},
): HTMLElement[] {
  const away = new Set(
    rows.flatMap((r) =>
      r.kind === "heading" && isFolded(r) ? [r.section] : [],
    ),
  );
  const shown = binding
    ? rows
    : rows.filter(
        (r) =>
          r.kind !== "bind" &&
          !(r.kind === "text" && r.names) &&
          (!away.has(r.section) ||
            r.section === undefined ||
            (r.kind === "heading" && r.fold !== undefined)),
      );
  return shown.map((r) => {
    const row = menuRow(r, redraw, sliding);
    if (!binding || !("bind" in r) || !r.bind || r.kind === "bind") return row;
    const box = h("div", "pm-bound");
    box.append(row, binder(r.bind, redraw));
    return box;
  });
}
/** The small square beside an action: the number of its button, or nothing. */
function binder(b: Bind, redraw: () => void) {
  const s = document.createElement("select");
  s.className = `pm-bind${b.on === null ? "" : " on"}`;
  s.title = "Action button (Alt+number in flight)";
  s.setAttribute("aria-label", "Action button");
  s.append(
    new Option("", ""),
    ...Array.from(
      { length: 10 },
      (_, i) => new Option(String(i + 1), String(i + 1)),
    ),
  );
  s.value = b.on === null ? "" : String(b.on);
  s.onchange = () => {
    b.set(s.value ? +s.value : null);
    redraw();
  };
  return s;
}
/** A slider's ends and how one of its values reads: with no range of its own it goes from 0 to 1, in percent. */
export function sliderScale(r: Extract<MenuRow, { kind: "slider" }>) {
  const ranged = r.min !== undefined && r.max !== undefined;
  const min = ranged ? r.min! : 0;
  const max = ranged ? r.max! : 1;
  const unit = r.unit ?? "";
  return {
    min,
    max,
    step: r.step ?? (max - min) / 100,
    show: (v: number) =>
      r.show
        ? r.show(v)
        : ranged
          ? `${Math.abs(v) < 1000 ? +v.toPrecision(6) : (+v.toPrecision(6)).toLocaleString("en")}${unit}`
          : `${Math.round(v * 100)}%`,
  };
}
/** What a limiter reads: both ends by name where they are two things, never as a minus figure; else the one number. */
export function limitSays(
  show: (v: number) => string,
  r: Extract<MenuRow, { kind: "slider" }>,
  value: number,
  low: number | undefined,
) {
  const min = r.min ?? 0;
  const { mirrored, lowOnly, names = ["min", "max"] } = r.limit ?? {};
  const [under, over] = names;
  const said = (name: string, v: number) =>
    `${name[0].toUpperCase()}${name.slice(1)} ${show(v)}`;
  if (mirrored) return show(value);
  // (below the middle, an end is how far the other way)
  if (lowOnly) return said(under, -(low ?? 0));
  if (min < 0)
    return low === undefined
      ? said(over, value)
      : `${said(under, -low)} · ${over} ${show(value)}`;
  return low === undefined || low <= min
    ? show(value)
    : `${said(under, low)} · ${over} ${show(value)}`;
}
/** Where an end of a limiter may go: not past the other, nor past 0 on a bar that goes below it. */
export function limitHeld(
  min: number,
  to: number,
  lower: boolean,
  other: number,
) {
  const stop = min < 0 ? 0 : other;
  return lower ? Math.min(to, stop) : Math.max(to, stop);
}

/** A limiter: one bar with a handle for each end, over two range inputs (for the keys and screen readers). A press moves the nearer one. */
function limitBar(
  r: Extract<MenuRow, { kind: "slider" }>,
  redraw: () => void,
  sliding: (on: boolean) => void,
) {
  const { min, max, step, show } = sliderScale(r);
  const { low, mirrored, lowOnly, names = ["min", "max"] } = r.limit!;
  const row = h("div", "pm-slider");
  const lab = sliderLabel(r.label);
  const bar = h("div", "pm-limit");
  const input = (value: number, name: string) => {
    const i = document.createElement("input");
    i.type = "range";
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    i.value = String(value);
    i.setAttribute("aria-label", name);
    return i;
  };
  const hi = input(r.value, low ? `${r.label}, ${names[1]}` : r.label);
  const lo = low && input(low.value, `${r.label}, ${names[0]}`);
  const paint = () => {
    const at = (v: number) => `${((v - min) / (max - min || 1)) * 100}%`;
    // (lit from where nothing is, where an end is missing)
    bar.style.setProperty("--lo", at(lo ? +lo.value : Math.max(min, 0)));
    bar.style.setProperty("--hi", at(lowOnly ? 0 : +hi.value));
    lab.say(limitSays(show, r, +hi.value, lo ? +lo.value : undefined));
  };
  const moved = (i: HTMLInputElement) => {
    const lower = i === lo;
    const other = lower ? hi : lo;
    i.value = String(
      limitHeld(min, +i.value, lower, other ? +other.value : lower ? max : min),
    );
    if (mirrored && other) other.value = String(-Number(i.value));
    (lower ? low! : r).set(+i.value);
    paint();
  };
  const done = () => {
    sliding(false);
    if (!r.done) return;
    r.done(+hi.value);
    redraw();
  };
  const ends = lowOnly ? [lo!] : lo ? [lo, hi] : [hi];
  for (const i of ends) {
    i.oninput = () => moved(i);
    i.onchange = done;
    bar.append(i);
  }
  let held: HTMLInputElement | null = null;
  /** How far along the track x is, 0 to 1: it stops half a handle short of the bar's own ends (hud.css). */
  const along = (x: number) => {
    const box = bar.getBoundingClientRect();
    const thumb = parseFloat(
      getComputedStyle(bar).getPropertyValue("--pm-thumb"),
    );
    return (x - box.left - thumb / 2) / (box.width - thumb || 1);
  };
  const slide = (e: PointerEvent) => {
    if (!held) return;
    const u = along(e.clientX);
    held.value = String(min + Math.max(0, Math.min(1, u)) * (max - min));
    moved(held);
  };
  bar.onpointerdown = (e) => {
    if (e.button) return;
    sliding(true);
    const v = min + along(e.clientX) * (max - min);
    // (two on one spot: the side of it that is pressed says which)
    held =
      lo &&
      (lowOnly ||
        Math.abs(v - +lo.value) < Math.abs(v - +hi.value) ||
        (lo.value === hi.value && v < +lo.value))
        ? lo
        : hi;
    bar.setPointerCapture(e.pointerId);
    e.preventDefault();
    slide(e);
  };
  bar.onpointermove = slide;
  bar.onpointerup = bar.onpointercancel = () => {
    if (!held) return;
    held = null;
    done();
  };
  paint();
  row.append(lab.row, bar);
  return row;
}

/** A choice side by side, the chosen one lit. */
function segments(r: Extract<MenuRow, { kind: "choice" }>, redraw: () => void) {
  const box = h("div", "pm-segs");
  box.setAttribute("role", "radiogroup");
  box.setAttribute("aria-label", r.label);
  for (const o of r.options) {
    const b = h("button", "", o.name) as HTMLButtonElement;
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(o.id === r.value));
    b.onclick = () => {
      if (o.id === r.value) return;
      r.set(o.id);
      redraw();
    };
    box.append(b);
  }
  return box;
}

/** A slider as − value +. */
function stepper(r: Extract<MenuRow, { kind: "slider" }>, redraw: () => void) {
  const { min, max, step, show } = sliderScale(r);
  const row = h("div", "pm-stepper");
  const box = h("div", "pm-step");
  const key = (sign: -1 | 1, text: string) => {
    const b = h("button", "", text) as HTMLButtonElement;
    b.type = "button";
    b.setAttribute("aria-label", `${r.label} ${text}`);
    b.disabled = sign < 0 ? stepped(r) <= min : stepped(r) >= max;
    b.onclick = () => {
      const from = stepped(r);
      const to = +Math.max(min, Math.min(max, from + sign * step)).toFixed(6);
      pressStep(r, from, to);
      r.set(to);
      r.done?.(to);
      redraw();
    };
    return b;
  };
  box.append(key(-1, "−"), h("b", "", show(stepped(r))), key(1, "+"));
  row.append(h("span", "", r.label), box);
  return row;
}

/** A row with its "i" beside it, and what that opens under it. */
function withAbout(
  row: HTMLElement,
  key: string,
  name: string,
  about?: string[],
) {
  if (!about) return row;
  const box = h("div", "pm-about");
  box.append(...titled(row, key, name, about));
  return box;
}

function menuRow(
  r: MenuRow,
  redraw: () => void,
  sliding: (on: boolean) => void,
): HTMLElement {
  if (r.kind === "bind") {
    const box = h("div", "pm-bound");
    box.append(h("span", "", r.label), binder(r.bind, redraw));
    return box;
  }
  if (r.kind === "text") {
    const row = h("label", "pm-choice");
    const t = document.createElement("input");
    t.type = "text";
    t.maxLength = r.max;
    t.value = r.value;
    t.className = "pm-text";
    t.placeholder = r.hint ?? "";
    t.onchange = () => {
      const { value } = t;
      if (r.clear) {
        if (!value.trim()) return;
        t.value = "";
      }
      r.set(value);
      redraw();
    };
    // Entered, the keys are the game's again, unless there is more to add.
    t.onkeydown = (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      if (r.clear) t.dispatchEvent(new Event("change"));
      else t.blur();
    };
    row.append(h("span", "", r.label), t);
    return row;
  }
  if (r.kind === "node") return r.make();
  const tone = "tone" in r && r.tone ? ` tone-${r.tone}` : "";
  if (r.kind === "info") return h("div", `pm-info${tone}`, r.text);
  if (r.kind === "heading") {
    const folded = isFolded(r);
    if (folded === undefined) {
      const title = h("div", "pm-heading");
      title.append(...titleText(r.text.trim()));
      return title;
    }
    const b = h("button", "pm-heading pm-fold") as HTMLButtonElement;
    b.type = "button";
    b.setAttribute("aria-expanded", String(!folded));
    const name = h("span", "");
    name.append(...titleText(r.text));
    b.append(name);
    if (folded && r.summary) b.append(h("small", "", r.summary));
    b.onclick = () => {
      setFold(r, !folded);
      redraw();
    };
    return b;
  }
  if (r.kind === "value") {
    const row = h("div", `pm-value${tone}`);
    row.append(h("span", "", r.label), h("b", "", r.value));
    if (r.level !== undefined) {
      const bar = h("i", "pm-level");
      bar.style.setProperty(
        "--level",
        String(Math.max(0, Math.min(1, r.level || 0))),
      );
      row.append(bar);
    }
    return withAbout(row, `value ${r.label}`, r.label, r.about);
  }
  if (r.kind === "buttons") {
    const row = h("div", "pm-buttons");
    row.append(
      ...r.items.map((x) => menuRow({ kind: "button", ...x }, redraw, sliding)),
    );
    return row;
  }
  if (r.kind === "button") {
    const b = h(
      "button",
      `pm-btn${r.on ? " on" : ""}`,
      r.label,
    ) as HTMLButtonElement;
    if (r.on !== undefined) b.setAttribute("aria-pressed", String(r.on));
    b.onclick = () => {
      r.act();
      redraw();
    };
    return b;
  }
  if (r.kind === "toggle") {
    const b = h("button", `pm-tog${r.on ? " on" : ""}`) as HTMLButtonElement;
    b.setAttribute("role", "switch");
    b.setAttribute("aria-checked", String(r.on));
    b.append(h("span", "", r.label), h("i", "pm-sw"));
    b.disabled = !!r.disabled;
    b.onclick = () => {
      r.act();
      redraw();
    };
    return b;
  }
  if (r.kind === "check") {
    const row = h("div", `pm-check${r.on ? " on" : ""}`);
    const b = h("button", "pm-tick") as HTMLButtonElement;
    b.setAttribute("role", "checkbox");
    b.setAttribute("aria-checked", String(r.on));
    b.append(h("i", "pm-box"), h("span", "", r.label));
    if (r.note) b.append(h("small", "", r.note));
    b.onclick = () => {
      r.act();
      redraw();
    };
    row.append(b);
    const { remove } = r;
    if (remove) {
      const x = h("button", "pm-x", "✕") as HTMLButtonElement;
      x.title = "Remove";
      x.setAttribute("aria-label", `Remove ${r.label}`);
      x.onclick = () => {
        remove();
        redraw();
      };
      row.append(x);
    }
    return row;
  }
  if (r.kind === "choice") {
    const side =
      r.segmented &&
      r.options.length <= 3 &&
      r.options.every((o) => o.name.length <= 12);
    // (no label element round buttons: a press on the name would press the first)
    const row = h(
      side ? "div" : "label",
      `pm-choice${side ? " pm-sided" : ""}`,
    );
    if (side) row.append(h("span", "", r.label), segments(r, redraw));
    else {
      const s = document.createElement("select");
      s.append(...r.options.map((o) => new Option(o.name, o.id)));
      s.value = r.value;
      s.onchange = () => {
        r.set(s.value);
        redraw();
      };
      row.append(h("span", "", r.label), s);
    }
    return withAbout(row, `choice ${r.label}`, r.label, r.about);
  }
  const inp = document.createElement("input");
  if (r.kind === "color") {
    const row = h("label", "pm-color");
    inp.type = "color";
    inp.value = r.value;
    inp.oninput = () => r.set(inp.value);
    inp.onchange = redraw;
    row.append(h("span", "", r.label), inp);
    return row;
  }
  if (r.stepper) return stepper(r, redraw);
  if (r.limit) return limitBar(r, redraw, sliding);
  const row = h("label", "pm-slider");
  const ranged = r.min !== undefined && r.max !== undefined;
  const unit = r.unit ?? "";
  const show = (v: number) =>
    r.show
      ? r.show(v)
      : ranged
        ? `${Math.abs(v) < 1000 ? +v.toPrecision(6) : (+v.toPrecision(6)).toLocaleString("en")}${unit}`
        : `${Math.round(v * 100)}%`;
  const lab = sliderLabel(r.label);
  lab.say(show(r.value));
  inp.type = "range";
  if (ranged) {
    inp.min = String(r.min);
    inp.max = String(r.max);
    inp.step = String(r.step ?? (r.max! - r.min!) / 100);
    inp.value = String(r.value);
  } else {
    inp.min = "0";
    inp.max = "100";
    inp.value = String(Math.round(r.value * 100));
  }
  inp.onpointerdown = () => sliding(true);
  inp.oninput = () => {
    const v = ranged ? Number(inp.value) : Number(inp.value) / 100;
    r.set(v);
    lab.say(show(v));
  };
  inp.onchange = () => {
    sliding(false);
    if (!r.done) return;
    r.done(ranged ? Number(inp.value) : Number(inp.value) / 100);
    redraw();
  };
  row.append(lab.row, inp);
  return row;
}

/** What a panel's header and rows say. mass: of the part, in words, at the right of its name. */
export interface Menu {
  title: string;
  sub: string;
  mass?: string;
  rows: MenuRow[];
  /** A mod or an agent may press its buttons too (ui/cards.ts), but not a player's row. A list: and these, which stand beside it on the screen or the watch. */
  asks?: true | { label: string; on?: boolean; act: () => void }[];
}
/** What a menu shows now; null: what it is about is gone, and so is the menu. */
type Build = () => Menu | null;
export class PartMenu {
  private static one: PartMenu | null = null;
  /** The one menu, shared by the part menu (flight) and the staging palette (flight and hangar). */
  static get shared() {
    return (PartMenu.one ??= new PartMenu());
  }
  readonly root = document.createElement("div");
  private open = false;
  /** Re-run while open so readouts stay live (propellant, state). */
  private refresh: Build | null = null;
  private sliding = false;
  private pressed = false;

  /** kept: it stays open, beside others, until it is closed; its title moves it. */
  constructor(private readonly kept = false) {
    this.root.className = `part-menu${kept ? " kept" : ""}`;
    if (!kept) this.root.id = "partMenu";
    document.body.appendChild(this.root);
    if (kept) this.movable();
    // Nor while a button is held down: replacing it would lose the click. A slider let go of where it was says nothing itself.
    this.root.addEventListener("pointerdown", () => {
      this.pressed = true;
    });
    for (const ev of ["pointerup", "pointercancel"]) {
      addEventListener(
        ev,
        () =>
          setTimeout(() => {
            this.pressed = false;
            if (this.sliding) {
              this.sliding = false;
              this.last = "";
            }
          }),
        { signal: this.gone.signal },
      );
    }
    addEventListener(
      "pointerdown",
      (e) => {
        if (this.open && !this.kept && !this.root.contains(e.target as Node))
          this.hide();
      },
      { capture: true, signal: this.gone.signal },
    );
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (this.open && e.code === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.hide();
        }
      },
      { capture: true, signal: this.gone.signal },
    );
  }
  private readonly gone = new AbortController();
  get isOpen() {
    return this.open;
  }
  /** The shared menu as a card says it (ui/cards.ts), while it is open and shows what asks. */
  static asking() {
    const m = PartMenu.one;
    const now = m?.open ? m.refresh?.() : null;
    if (!m || !now?.asks) return null;
    const own = now.rows.flatMap((r) =>
      r.kind === "button" && !r.player ? [r] : [],
    );
    const beside = now.asks === true ? [] : now.asks;
    const all = [
      ...own,
      ...beside.filter((b) => !own.some((x) => x.label === b.label)),
    ];
    const on = all.flatMap((b) => (b.on ? b.label : []));
    return {
      title: now.title,
      text: [
        now.sub,
        ...now.rows.flatMap((r) => (r.kind === "info" ? r.text : [])),
        on.length ? `On: ${on.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join(". "),
      buttons: [
        ...all.map((b) => ({
          label: b.label,
          act: () => {
            b.act();
            m.last = "";
            m.render();
          },
        })),
        { label: "Close", act: () => m.hide() },
      ],
    };
  }
  private movable() {
    this.root.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest(".pm-title") || t.closest(".pm-x")) return;
      const at = this.root.getBoundingClientRect();
      const dx = at.left - e.clientX;
      const dy = at.top - e.clientY;
      const stop = new AbortController();
      addEventListener(
        "pointermove",
        (m: PointerEvent) => this.put(m.clientX + dx, m.clientY + dy),
        {
          signal: stop.signal,
        },
      );
      for (const ev of ["pointerup", "pointercancel"]) {
        addEventListener(ev, () => stop.abort(), { signal: stop.signal });
      }
    });
  }
  private put(x: number, y: number) {
    const r = this.root.getBoundingClientRect();
    this.root.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    this.root.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  }

  show(x: number, y: number, build: Build) {
    this.refresh = build;
    this.open = true;
    this.held.clear();
    this.last = ""; // a fresh menu, even if it reads the same as the last one
    this.root.classList.add("open");
    this.render();
    this.put(x + 8, y + 8);
  }
  /** When a click outside last closed it, so that same click needn't open another. */
  closedAt = -Infinity;
  hide() {
    if (this.open) this.closedAt = performance.now();
    this.open = false;
    this.refresh = null;
    this.root.classList.remove("open");
    if (this.kept) {
      this.gone.abort();
      this.root.remove();
    }
  }
  /** A name being typed, or a list being chosen from: a redraw would throw it away. */
  private get busy() {
    const a = document.activeElement;
    return (
      (a instanceof HTMLSelectElement ||
        (a instanceof HTMLInputElement && a.type === "text")) &&
      this.root.contains(a)
    );
  }
  private at = 0;
  /** Called each frame by main: refreshes the readouts, ten times a second (not while a control is in use). */
  tick() {
    if (!this.open || this.sliding || this.pressed || this.busy) return;
    const now = performance.now();
    if (this.last && now - this.at < 100) return;
    this.at = now;
    this.render();
  }

  private last = "";
  private render() {
    if (!this.refresh) return;
    const now = this.refresh();
    if (!now) return this.hide();
    const { title, sub, mass } = now;
    const rows = holdFolds(now.rows, this.held);
    const key = [title, sub, mass, rowsKey(rows)].join("\n");
    if (key === this.last) return;
    this.last = key;
    const again = () => {
      this.last = "";
      this.render();
    };
    const kids: HTMLElement[] = [h("div", "pm-title")];
    kids[0].append(h("span", "pm-name", title));
    if (mass) kids[0].append(h("span", "pm-mass", mass));
    kids[0].append(...bindIcon(rows, again));
    if (this.kept) {
      const x = h("button", "pm-x", "✕") as HTMLButtonElement;
      x.title = "Close";
      x.onclick = () => this.hide();
      kids[0].append(x);
    }
    if (sub) kids.push(h("div", "pm-sub", sub));
    kids.push(
      ...menuRows(rows, again, (on) => {
        this.sliding = on;
        if (!on) this.last = "";
      }),
    );
    this.root.replaceChildren(...kids);
    // More rows than before: it may not reach past the edge of the window.
    if (kids.length !== this.rows) {
      this.rows = kids.length;
      const at = this.root.getBoundingClientRect();
      this.put(at.left, at.top);
    }
  }
  private rows = 0;
  private readonly held = new Map<string, boolean>();
}
