import { online } from "../app/online";
import { LEVELS, type Level } from "../sim/bodies";
import { titled } from "./info";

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
  pick(i: number): void;
} | null = null;
/** Ask something: which button was pressed, or -1 if it was closed. The first button is the main one. over: the box there is now waits, and comes back. */
export function ask(
  title: string,
  text: string,
  buttons: string[],
  over = false,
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
    const mine = { title, text, buttons, pick };
    asked = mine;
    buttons.forEach((b, i) =>
      acts.prepend(button(b, () => pick(i), i ? "" : "primary")),
    );
    box.append(el("div", "wd-text", text), acts);
    acts.querySelector<HTMLButtonElement>(".primary")?.focus();
  });
}
export function askName(
  title: string,
  value: string,
  go: string,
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
    inp.maxLength = 40;
    acts.append(button("Cancel", close), button(go, done, "primary"));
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
    const { box, close } = dialog("New world", () => ok(got));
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
  /** It is about a file of the computer's: not for a headset. */
  file?: boolean;
}
export interface Foot {
  label: string;
  act: Doing;
  primary?: boolean;
  file?: boolean;
}
/** open: the main thing to do with it, if there is one. */
export interface Row {
  title: string;
  sub: string;
  /** Good to know about it: a small "!", which says it in place of sub while pointed at, or when tapped. */
  note?: string;
  on?: boolean;
  /** Its color, as a dot before the title; and a green mark after it if it is there now. */
  color?: string;
  live?: boolean;
  open?: () => void;
  /** It can't be opened now, and why: gray, with this in red in place of sub. */
  shut?: string;
  acts: Act[];
  /** How many mods it has on; with open, a link to where they are switched (the open world's). */
  mods?: { text: string; open?: () => void };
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
const modsLink = ({ text, open }: NonNullable<Row["mods"]>) =>
  open ? button(text, open, "sp-row-mods") : el("span", "sp-row-mods", text);
/** The worlds on the title screen: press one to open it; ⋯ shows what else can be done to it. */
export function inlineList(into: HTMLElement, all: Row[], foot: Foot[]) {
  const rows = all.map((r) => {
    const row = el("div", `sp-row${r.on ? " on" : ""}${r.shut ? " shut" : ""}`);
    const main = r.open
      ? button("", r.open, "sp-row-main")
      : el("div", "sp-row-main");
    const sub = el("span", "", r.shut ?? r.sub);
    main.append(el("b", "", r.title), sub);
    if (r.on) main.setAttribute("aria-current", "true");
    if (r.page) main.dataset.page = r.page;
    row.append(main);
    if (r.mods) {
      row.append(modsLink(r.mods));
    }
    if (r.note) row.append(noteButton(r.note, sub));
    if (r.acts.length) {
      const acts = el("div", "sp-row-acts");
      acts.hidden = true;
      acts.append(...r.acts.map((a) => actButton(a)));
      const more = button(
        "⋯",
        () => {
          acts.hidden = !acts.hidden;
          more.setAttribute("aria-expanded", String(!acts.hidden));
          if (!acts.hidden) acts.scrollIntoView({ block: "nearest" });
        },
        "sp-row-more",
      );
      more.setAttribute("aria-label", `More for ${r.title}`);
      more.setAttribute("aria-expanded", "false");
      row.append(more, acts);
    }
    return row;
  });
  const box = el("div", "sp-rows");
  const f = el("div", "sp-foot");
  box.append(...rows);
  f.append(...foot.map((a) => actButton(a)));
  into.replaceChildren(box, ...(foot.length ? [f] : []));
}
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
    const mods = r.mods && modsLink(r.mods);
    if (r.note) {
      const head = el("div", "wd-head");
      head.append(name, noteButton(r.note, sub));
      row.append(head, sub, ...(mods ? [mods] : []), acts);
    } else row.append(name, sub, ...(mods ? [mods] : []), acts);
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
