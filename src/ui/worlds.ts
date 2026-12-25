import { online } from "../app/online";
import { LEVELS, type Level } from "../sim/bodies";
import { holdMenu } from "./holdMenu";
import { titled } from "./info";
import { PartMenu, type MenuRow } from "./partMenu";

// Dialogs about the world: a question, the list of ships, the list of worlds. Names come from players and from
// files, so everything is written as text, never as markup.

export const el = (tag: string, cls = "", text = "") => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};
/** What a button does; nobody waits for it. */
type Doing = () => void | Promise<void>;
export const button = (label: string, act: Doing, cls = "") => {
  const b = el("button", cls, label) as HTMLButtonElement;
  b.type = "button";
  b.onclick = () => void act();
  return b;
};

/** A list to skim, each with what it says first. */
export function pointsList(points: [string, string][]) {
  const list = el("ul", "wd-points");
  for (const [first, rest] of points) {
    const li = el("li", "", ` ${rest}`);
    li.prepend(el("b", "", first));
    list.append(li);
  }
  return list;
}

/** In place of Go to pad while there is no launch site to go to. */
export const FIRST_SITE = "Choose your launch site";

let shown: { root: HTMLElement; close: () => void } | null = null;
export const dialogOpen = () => !!shown;
// The game and the title screen behind it get no keys while one is open.
addEventListener(
  "keydown",
  (e: KeyboardEvent) => {
    if (!shown) return;
    e.stopImmediatePropagation();
    if (e.code === "Escape") {
      e.preventDefault();
      shown.close();
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      shown.root.querySelector<HTMLButtonElement>(".primary")?.click();
    }
  },
  true,
);

/** One at a time: a new one takes the place of the last, which counts as closed. */
export function dialog(
  title: string,
  onClose: () => void,
): { box: HTMLElement; close: () => void } {
  shown?.close();
  dispatchEvent(new CustomEvent("dialog", { detail: title })); // it can't be seen in VR
  const root = el("div", "wd");
  const box = el("div", "wd-box");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", title);
  box.append(el("div", "wd-title", title));
  root.append(box);
  for (const ev of ["pointerdown", "wheel"] as const)
    root.addEventListener(ev, (e) => e.stopPropagation());
  document.body.append(root);
  const me = {
    root,
    close: () => {
      if (shown !== me) return;
      shown = null;
      root.remove();
      onClose();
    },
  };
  shown = me;
  return { box, close: me.close };
}

/** What ask() is asking now, and the way to answer it without pressing a button. */
export let asked: {
  title: string;
  text: string;
  buttons: string[];
  /** A mod or an agent may answer it too (answer_question): it only goes on with what they asked for. */ anyone: boolean;
  pick(i: number): void;
} | null = null;
/** Ask something: which button was pressed, or -1 if it was closed. The first button is the main one. over: the box there is now waits, and comes back. points: a list over the text, each with what it says first. anyone: not only the player may answer it. */
export function ask(
  title: string,
  text: string,
  buttons: string[],
  { over = false, anyone = false, points = [] as [string, string][] } = {},
): Promise<number> {
  return new Promise((ok) => {
    let picked = -1;
    const under = over ? shown : null;
    if (under) {
      under.root.style.display = "none";
      shown = null;
    }
    const { box, close } = dialog(title, () => {
      if (under) {
        under.root.style.display = "";
        shown = under;
      }
      if (asked === mine) asked = null;
      ok(picked);
    });
    const acts = el("div", "wd-acts");
    const pick = (i: number) => {
      picked = i;
      close();
    };
    const said = [...points.map((p) => p.join(" ")), text].join("\n");
    const mine = { title, text: said, buttons, anyone, pick };
    asked = mine;
    buttons.forEach((b, i) =>
      acts.prepend(button(b, () => pick(i), i ? "" : "primary")),
    );
    if (points.length) {
      box.append(pointsList(points));
    }
    box.append(el("div", "wd-text", text), acts);
    acts.querySelector<HTMLButtonElement>(".primary")?.focus();
  });
}
/** most: letters. other: there is another way, and "" says that they took it. */
export function askName(
  title: string,
  value: string,
  go: string,
  { most = 40, other = "" } = {},
): Promise<string | null> {
  return new Promise((ok) => {
    let name: string | null = null;
    const { box, close } = dialog(title, () => ok(name));
    const inp = document.createElement("input");
    const acts = el("div", "wd-acts");
    const done = () => {
      if (!inp.value.trim()) return;
      name = inp.value.trim();
      close();
    };
    inp.type = "text";
    inp.value = value;
    inp.maxLength = most;
    acts.append(button("Cancel", close));
    if (other)
      acts.append(
        button(other, () => {
          name = "";
          close();
        }),
      );
    acts.append(button(go, done, "primary"));
    box.append(inp, acts);
    inp.focus();
    inp.select();
  });
}

export const LEVEL_NAME: Record<Level, string> = {
  easy: "Easy",
  standard: "Standard",
  hard: "Hard",
};
/** A name for a new world, and how its planets lie. */
export function askWorld(): Promise<{ name: string; level: Level } | null> {
  return new Promise((ok) => {
    let got: { name: string; level: Level } | null = null;
    let level: Level = "standard";
    const { box, close } = dialog("New sandbox world", () => ok(got));
    const inp = document.createElement("input");
    const pick = el("div", "wd-pick");
    const acts = el("div", "wd-acts");
    inp.type = "text";
    inp.value = "New world";
    inp.maxLength = 40;
    inp.setAttribute("aria-label", "Name");
    const all = LEVELS.map((l) =>
      button(LEVEL_NAME[l], () => {
        level = l;
        show();
      }),
    );
    const show = () =>
      all.forEach((b, i) =>
        b.setAttribute("aria-checked", String(LEVELS[i] === level)),
      );
    pick.setAttribute("role", "radiogroup");
    pick.setAttribute("aria-label", "Difficulty");
    for (const b of all) b.setAttribute("role", "radio");
    pick.append(...all);
    show();
    acts.append(
      button("Cancel", close),
      button(
        "Create",
        () => {
          if (!inp.value.trim()) return;
          got = { name: inp.value.trim(), level };
          close();
        },
        "primary",
      ),
    );
    box.append(
      inp,
      ...titled(el("b", "", "Difficulty"), "world level", "difficulty", [
        "Easy: every planet and moon goes round in a circle, all in one plane.",
        "Standard: so do home, Selene and Ochre, or nearly. A few others are well out of the plane.",
        "Hard: every orbit is stretched and tilted, and home leans: launching east doesn't line you up with anything.",
        "Rocket engines get 15% more out of their fuel on Easy and 5% on Standard. On Hard they are as real ones.",
        "On Hard, night sides are pitch black: nothing lights them but your own lamps.",
        "On Hard, cold fuels slowly boil away (hydrogen fastest), and engines light only so many times (an experienced engineer outside can reprime them).",
        `It can't be changed later.${online ? " The online world is Standard." : ""}`,
      ]),
      pick,
      acts,
    );
    inp.focus();
    inp.select();
  });
}

/** Ask for a name and a colour. */
export function askAgency(
  title: string,
  text: string,
  name: string,
  color: string,
  yes = "Save",
): Promise<{ name: string; color: string } | null> {
  return new Promise((ok) => {
    let got: { name: string; color: string } | null = null;
    const { box, close } = dialog(title, () => ok(got));
    const inp = document.createElement("input");
    const pick = document.createElement("input");
    const row = el("div", "wd-agency");
    const acts = el("div", "wd-acts");
    inp.type = "text";
    inp.value = name;
    inp.maxLength = 40;
    inp.setAttribute("aria-label", "Name");
    pick.type = "color";
    pick.value = color;
    pick.setAttribute("aria-label", "Colour");
    row.append(pick, inp);
    acts.append(
      button("Cancel", close),
      button(
        yes,
        () => {
          if (!inp.value.trim()) return;
          got = { name: inp.value.trim(), color: pick.value };
          close();
        },
        "primary",
      ),
    );
    box.append(el("div", "wd-text", text), row, acts);
    inp.focus();
    inp.select();
  });
}

interface Act {
  label: string;
  act: Doing;
  off?: string;
  /** A line before it in a menu: it isn't like the others. */
  apart?: boolean;
  /** It is about a file of the computer's: not for a headset. */
  file?: boolean;
}
export interface Foot {
  label: string;
  act: Doing;
  primary?: boolean;
  file?: boolean;
  /** Only said, in small print under the others; with act, a link there. */
  small?: boolean;
}
/** open: the main thing to do with it, if there is one. */
export interface Row {
  title: string;
  sub: string;
  /** Good to know about it: at the top of its menu, or in a dialog's list behind a small "!". */
  note?: string;
  /** What is out of the ordinary with it, in a word or two: in place of sub. */
  warn?: string;
  on?: boolean;
  /** Its color, as a dot before the title; and a green mark after it if it is there now. */
  color?: string;
  live?: boolean;
  open?: () => void;
  /** It can't be opened now, and why: gray, with this in red in place of sub. */
  shut?: string;
  /** What the button to open it says, where it has one. */
  go?: string;
  acts: Act[];
  /** Only on the page itself, as logging in is: what a headset says of it. */
  page?: string;
}
const noteButton = (note: string, sub: HTMLElement) => {
  const was = sub.textContent;
  const say = (on: boolean) => (sub.textContent = on ? note : was);
  const b = button("!", () => void say(true), "row-note");
  b.setAttribute("aria-label", note);
  b.onpointerenter = b.onfocus = () => say(true);
  b.onpointerleave = (e) => {
    if (e.pointerType === "mouse") say(false); // (a finger has left as soon as it has tapped)
  };
  b.onblur = () => say(false);
  return b;
};
const actButton = (a: Act, act = a.act) => {
  const b = button(a.label, act);
  if (a.file) b.dataset.page = "out";
  if (a.off) {
    b.disabled = true;
    b.title = a.off;
  }
  return b;
};
const nothing = () => {};
/** What else can be done to one, as a menu beside the button. Deleting comes last, apart from the rest. */
export function rowMenu(r: Row, x: number, y: number) {
  const menu = PartMenu.shared;
  menu.show(x, y, () => ({
    title: r.title,
    sub: r.note ?? "",
    rows: r.acts.flatMap((a): MenuRow[] => [
      ...(a.apart ? [{ kind: "heading", text: "" } as const] : []),
      a.off
        ? { kind: "info", text: `${a.label}: ${a.off.toLowerCase()}` }
        : {
            kind: "button",
            label: a.label,
            act: () => {
              menu.hide();
              void a.act();
            },
          },
    ]),
  }));
}
export function moreButton(r: Row) {
  const more = button("⋯", nothing, "sp-row-more");
  more.setAttribute("aria-label", `More for ${r.title}`);
  more.setAttribute("aria-haspopup", "menu");
  more.onclick = (e) => {
    const at = more.getBoundingClientRect();
    if (e.isTrusted) return rowMenu(r, at.right - 198, at.bottom - 4); // (their right edges in line)
    // Pressed in a headset (render/vrPage.ts), where a question shows and a menu doesn't.
    const can = r.acts.filter((a) => !a.off && !a.file);
    void ask(r.title, r.note ?? "", ["Close", ...can.map((a) => a.label)]).then(
      (n) => void can[n - 1]?.act(),
    );
  };
  return more;
}
/** What stands in a list of worlds with the ways to start (splash.ts): it goes into the row of the one that is on. */
export const STARTS = "sp-starts";
/** The worlds on the title screen and in the menu: press one to open it; ⋯, a right click or a held finger show what else can be done to it. */
export function inlineList(into: HTMLElement, all: Row[], foot: Foot[]) {
  const starts = into.querySelector<HTMLElement>(`.${STARTS}`);
  const had = starts?.contains(document.activeElement)
    ? (document.activeElement as HTMLElement)
    : null;
  const box = el("div", "sp-rows");
  for (const r of all) {
    const row = el("div", `sp-row${r.on ? " on" : ""}${r.shut ? " shut" : ""}`);
    const main = r.open
      ? button("", r.open, "sp-row-main")
      : el("div", "sp-row-main");
    main.append(
      el("b", "", r.title),
      el("span", r.warn ? "warn" : "", r.shut ?? r.warn ?? r.sub),
    );
    if (r.on) main.setAttribute("aria-current", "true");
    if (r.page) main.dataset.page = r.page;
    row.append(main);
    if (r.acts.length) {
      row.append(moreButton(r));
      holdMenu(main, (x, y) => rowMenu(r, x, y));
    }
    if (r.on && starts) {
      row.append(starts);
      // (the ways to start may be named after the world, as this row is)
      const name = starts.querySelector<HTMLElement>(".sp-from b");
      if (name) name.hidden = name.textContent === r.title;
    }
    box.append(row);
  }
  if (starts && !all.some((r) => r.on)) box.prepend(starts);
  const f = el("div", "sp-foot");
  f.append(...foot.filter((a) => !a.small).map((a) => actButton(a)));
  const small = el("div", "sp-kept");
  for (const a of foot.filter((x) => x.small))
    small.append(
      a.act === nothing ? el("span", "", a.label) : button(a.label, a.act),
    );
  into.replaceChildren(
    box,
    ...(f.childElementCount ? [f] : []),
    ...(small.childElementCount ? [small] : []),
  );
  had?.focus();
  // More than fit: the last one fades, till one has scrolled to it.
  const edge = () =>
    box.classList.toggle(
      "more",
      box.scrollHeight - box.scrollTop - box.clientHeight > 4,
    );
  box.onscroll = edge;
  new ResizeObserver(edge).observe(box);
}
/** Something only said under a list, with nothing to press. */
export const saying = (label: string): Foot => ({
  label,
  act: nothing,
  small: true,
});
/** A list in the menu's pane (rows null: only words). */
export function inPane(
  into: HTMLElement,
  rows: ((again: () => void) => Promise<[Row[], Foot[]]>) | null,
  say: string,
) {
  const again = () =>
    void rows?.(again).then(([all, foot]) => {
      inlineList(into, all, foot);
      if (!all.length) into.prepend(emptyNote(say));
    });
  if (rows) again();
  else into.replaceChildren(emptyNote(say));
}
const emptyNote = (say: string) => el("div", "menu-empty", say);
/** A list with things to do to each; foot: what applies to all. */
export function list(
  title: string,
  empty: string,
  all: Row[],
  foot: Foot[] = [],
) {
  const { box, close } = dialog(title, () => {});
  if (!all.length) box.append(el("div", "wd-text", empty));
  for (const r of all) {
    const row = el("div", `wd-row${r.on ? " on" : ""}${r.shut ? " shut" : ""}`);
    const acts = el("div");
    const name = el("b", "", r.title);
    if (r.color) {
      const dot = el("i", "wd-dot");
      dot.style.background = r.color;
      name.prepend(dot);
    }
    if (r.live) {
      const on = el("i", "wd-live");
      on.title = "Online";
      name.append(on);
    }
    for (const a of [
      ...(r.open ? [{ label: "Open", act: r.open }] : []),
      ...r.acts,
    ]) {
      acts.append(
        actButton(a, () => {
          close();
          void a.act();
        }),
      );
    }
    const sub = el("span", "", r.shut ?? r.sub);
    if (r.note) {
      const head = el("div", "wd-head");
      head.append(name, noteButton(r.note, sub));
      row.append(head, sub, acts);
    } else row.append(name, sub, acts);
    box.append(row);
  }
  const f = el("div", "wd-acts");
  f.append(
    ...foot.map((a) =>
      button(
        a.label,
        () => {
          close();
          void a.act();
        },
        a.primary ? "primary" : "",
      ),
    ),
    button("Close", close),
  );
  box.append(f);
}

export function download(name: string, text: string) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/json" }),
  );
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
