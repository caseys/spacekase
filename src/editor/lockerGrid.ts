import { titled } from "../ui/info";
import { PARTS, type PartDef } from "../vessel/catalog";
import {
  add,
  defOf,
  fits,
  fullKg,
  room,
  take,
  usedOf,
  type Item,
  type Locker,
} from "../vessel/inventory";
import { partThumb } from "./thumbs";

/** What is picked in the open locker: the things of one entry, or an empty place (to put something in). */
let sel: number | "add" | null = null;
/** The list sel was picked from, or that its keys made: changed any other way (undo), its index may be another thing's. */
let selOf = "";
/** The pictures made so far, by part: made once, and used again each time the grid is drawn. */
const pics = new Map<string, string>();
const asked = new Set<string>();
/** Which control gets the keys' focus after the grid is made anew. */
let refocus: string | null = null;

const el = <K extends keyof HTMLElementTagNameMap>(
  t: K,
  cls = "",
  text = "",
) => {
  const e = document.createElement(t);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
};
export const num = (x: number) => `${+x.toFixed(x < 10 ? 2 : 1)}`;
/** All that can be packed into a locker, by name. */
export const packable = () =>
  PARTS.filter(
    (d) => d.packs && (!d.hidden || d.thing === "loose" || d.item),
  ).sort((a, b) => a.name.localeCompare(b.name));
/** The room a thing takes packed, and what it weighs there: full, as the locker counts it. */
export const packedSays = (d: PartDef) =>
  `${num(d.packs!.volume)} L · ${num(fullKg(d))} kg`;

/** Draws a picture into a square, now if it is made, else when it is. */
export function picture(box: HTMLElement, id: string) {
  const img = el("img");
  img.alt = "";
  img.dataset.id = id;
  img.draggable = false;
  box.append(img);
  const d = defOf(id);
  if (!d) {
    box.classList.add("none");
    box.append(el("span", "lk-q", "?"));
    return;
  }
  const url = pics.get(id);
  if (url) img.src = url;
  else if (!asked.has(id)) {
    asked.add(id);
    partThumb(d)
      .then((u) => {
        pics.set(id, u);
        for (const i of document.querySelectorAll<HTMLImageElement>(
          `:is(.lk-cell, .lk-pic) img[data-id="${CSS.escape(id)}"]`,
        ))
          i.src = u;
      })
      .catch(() => asked.delete(id));
  }
}

/** The places as they fill: an entry takes as many as its stacks. */
export function cells(items: readonly Item[], lock: Locker) {
  const out: { at: number; n: number }[] = [];
  items.forEach((it, at) => {
    const stack = Math.max(1, defOf(it.id)?.packs?.stack ?? 1);
    for (let left = it.n; left > 0; left -= stack)
      out.push({ at, n: Math.min(stack, left) });
  });
  return { full: out, empty: Math.max(0, lock.slots - out.length) };
}

/** The figures, quiet: liters, and kg, with a bar for each limit there is, and a warning if it holds more than it should. */
export function fill(lock: Locker, items: readonly Item[]): HTMLElement[] {
  const used = usedOf(items);
  const line = el("div", "lk-line");
  line.textContent = `${num(used.volume)} of ${num(lock.volume)} L · ${num(used.kg)}${lock.mass ? ` of ${num(lock.mass)}` : ""} kg`;
  const bar = (x: number, of: number, what: string) => {
    const b = el("div", "lk-bar");
    b.setAttribute("role", "img");
    b.setAttribute("aria-label", `${what}: ${Math.round((x / of) * 100)}%`);
    const i = el("i");
    i.style.setProperty("--to", String(Math.min(1, x / of)));
    if (x > of + 1e-9) i.classList.add("over");
    b.append(i);
    return b;
  };
  return [
    ...titled(line, "locker", "lockers", [
      "A locker holds things by liters and kg (in a few, by places too). Anything small enough to pack can go in. What is packed weighs with the part, and goes with it when it is let go.",
    ]),
    bar(used.volume, lock.volume, "Volume used"),
    ...(lock.mass ? [bar(used.kg, lock.mass, "Weight used")] : []),
    ...(fits(lock, items)
      ? []
      : [el("div", "lk-warn", "More than it holds now")]),
  ];
}
/** The things that still fit, one tile each: picture, name, liters and kg. Touching one calls pick with its id. */
export function pickers(
  lock: Locker,
  items: readonly Item[],
  pick: (id: string) => void,
): HTMLElement[] {
  const fit = packable().filter((d) => room(lock, items, d.id) > 0);
  if (!fit.length) return [el("div", "lk-none", "Nothing more fits")];
  return fit.map((d) => {
    const t = el("button", "lk-tile");
    t.type = "button";
    const text = `${d.name}, ${num(d.packs!.volume)} liters, ${num(fullKg(d))} kg`;
    t.setAttribute("aria-label", `Put in: ${text}`);
    const pic = el("span", "lk-pic");
    picture(pic, d.id);
    t.append(pic, el("b", "", d.name), el("small", "", packedSays(d)));
    t.onclick = () => pick(d.id);
    return t;
  });
}

/**
 * The locker as a grid of places, in the part's menu: a line of figures with thin bars, a square for each place with its
 * picture and a small count, and under it what the picked one can do. Nothing is drawn but this, and no picture is made, until
 * it is opened. set: the new list of things (the builder keeps it and draws the menu again).
 */
export function lockerGrid(
  lock: Locker,
  items: readonly Item[],
  set: (list: Item[]) => void,
): HTMLElement {
  if (typeof sel === "number" && JSON.stringify(items) !== selOf) sel = null;
  /** A change by its own keys: what is picked stays picked. */
  const change = (list: Item[]) => {
    selOf = JSON.stringify(list);
    set(list);
  };
  const root = el("div", "lk");
  root.append(...fill(lock, items));

  const { full, empty } = cells(items, lock);
  const grid = el("div", "lk-grid");
  grid.setAttribute("role", "group");
  grid.setAttribute(
    "aria-label",
    `${lock.slots} places, ${full.length} in use`,
  );
  const all: HTMLButtonElement[] = [];
  const tools = el("div", "lk-tools");
  const picks = el("div", "lk-picks");
  const draw = () => {
    for (const b of all) {
      const on =
        b.dataset.at === undefined
          ? sel === "add"
          : sel === Number(b.dataset.at);
      b.classList.toggle("on", on && b.dataset.at !== undefined);
      b.setAttribute("aria-pressed", String(on));
    }
    tools.replaceChildren();
    picks.replaceChildren();
    if (typeof sel === "number" && items[sel]) {
      const it = items[sel];
      const name = defOf(it.id)?.name ?? "Unknown thing";
      const btn = (
        label: string,
        say: string,
        act: () => void,
        off = false,
      ) => {
        const b = el("button", "lk-btn", label);
        b.type = "button";
        b.title = say;
        b.setAttribute("aria-label", say);
        b.disabled = off;
        b.onclick = act;
        return b;
      };
      tools.append(
        el("span", "lk-name", `${name} ×${it.n}`),
        btn("−", `One less ${name}`, () =>
          change(take(items, sel as number, 1)),
        ),
        btn(
          "+",
          `One more ${name}`,
          () => change(add(lock, items, it.id, 1).items),
          !!it.kept || room(lock, items, it.id) < 1,
        ),
        btn("Take out", `Take out all ${name}`, () => {
          const at = sel as number;
          sel = null;
          change(take(items, at, it.n));
        }),
      );
    } else if (sel === "add") {
      picks.append(
        ...pickers(lock, items, (id) => {
          refocus = "add";
          change(add(lock, items, id, 1).items);
        }),
      );
    }
  };
  const cell = (c?: { at: number; n: number }, i = 0) => {
    const b = el("button", c ? "lk-cell" : "lk-cell empty");
    b.type = "button";
    all.push(b);
    if (c) {
      const it = items[c.at];
      const d = defOf(it.id);
      b.dataset.at = String(c.at);
      b.setAttribute(
        "aria-label",
        `${d?.name ?? "Unknown thing"}, ${c.n} in this place`,
      );
      picture(b, it.id);
      if (c.n > 1) b.append(el("span", "lk-n", String(c.n)));
      b.onclick = () => {
        sel = sel === c.at ? null : c.at;
        selOf = JSON.stringify(items);
        draw();
      };
    } else {
      b.setAttribute("aria-label", "Empty place: put something in");
      b.onclick = () => {
        sel = sel === "add" ? null : "add";
        draw();
      };
    }
    b.tabIndex = i === 0 ? 0 : -1;
    // Arrow keys go from place to place: one stop for the keyboard, not one for each.
    b.onkeydown = (e) => {
      const to =
        e.key === "ArrowRight" || e.key === "ArrowDown"
          ? i + 1
          : e.key === "ArrowLeft" || e.key === "ArrowUp"
            ? i - 1
            : e.key === "Home"
              ? 0
              : e.key === "End"
                ? all.length - 1
                : -1;
      if (to < 0) return;
      e.preventDefault();
      const n = all[Math.max(0, Math.min(all.length - 1, to))];
      for (const x of all) x.tabIndex = x === n ? 0 : -1;
      n.focus();
    };
    return b;
  };
  full.forEach((c, i) => grid.append(cell(c, i)));
  for (let i = 0; i < empty; i++) grid.append(cell(undefined, full.length + i));
  if (!all.length) sel = null;
  if (typeof sel === "number" && !items[sel]) sel = null;
  draw();
  root.append(grid, tools, picks);
  if (refocus) {
    const want = refocus;
    refocus = null;
    requestAnimationFrame(() => {
      const b =
        want === "add"
          ? all.find((x) => x.dataset.at === undefined)
          : undefined;
      (b ?? all[0])?.focus();
    });
  }
  return root;
}
