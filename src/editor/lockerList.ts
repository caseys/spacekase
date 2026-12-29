import {
  add,
  defOf,
  take,
  usedOf,
  type Item,
  type Locker,
} from "../vessel/inventory";
import { fill, picture, pickers } from "./lockerGrid";

/** Which lockers have their picker open (by key): it closes after a pick. */
const open = new Set<string>();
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
const num = (x: number) => `${+x.toFixed(x < 10 ? 2 : 1)}`;

/**
 * A locker as the Cargo tab shows it: how full it is, a short list of what is in it (picture, name, liters, kg, and a × to take
 * it out), and one Add button that opens the things that fit. Lockers are limited by liters and kg, not by places, so there are
 * no empty places to draw. key: this locker (the picker's state is kept by it). set: the new list of things. redraw: only the picker opened or closed.
 */
export function lockerList(
  key: string,
  lock: Locker,
  items: readonly Item[],
  set: (list: Item[]) => void,
  redraw: () => void,
): HTMLElement {
  const root = el("div", "lk lk-list");
  root.append(...fill(lock, items));
  const list = el("ul", "lk-items");
  if (!items.length) list.append(el("li", "lk-none", "Nothing yet"));
  items.forEach((it, at) => {
    const d = defOf(it.id);
    const name = d?.name ?? "Unknown thing";
    const u = usedOf([it]);
    const row = el("li", "lk-item");
    const pic = el("span", "lk-pic");
    picture(pic, it.id);
    const out = el("button", "lk-btn lk-x", "×");
    out.type = "button";
    out.title = `Take out ${it.n > 1 ? `all ${it.n} ` : ""}${name}`;
    out.setAttribute("aria-label", out.title);
    out.onclick = () => set(take(items, at, it.n));
    row.append(
      pic,
      el("span", "lk-iname", it.n > 1 ? `${name} ×${it.n}` : name),
      el("small", "lk-fig", `${num(u.volume)} L · ${num(u.kg)} kg`),
      out,
    );
    list.append(row);
  });
  const more = el("button", "lk-btn lk-add", open.has(key) ? "Close" : "Add");
  more.type = "button";
  more.setAttribute("aria-expanded", String(open.has(key)));
  more.onclick = () => {
    if (open.has(key)) open.delete(key);
    else open.add(key);
    redraw();
  };
  root.append(list, more);
  if (open.has(key)) {
    const picks = el("div", "lk-picks");
    picks.append(
      ...pickers(lock, items, (id) => {
        open.delete(key);
        set(add(lock, items, id, 1).items);
      }),
    );
    root.append(picks);
  }
  return root;
}
