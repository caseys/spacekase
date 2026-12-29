import { partDef } from "../vessel/catalog";
import type { Craft } from "../vessel/craft";
import { heldBy, lockerOf, usedOf, type Item } from "../vessel/inventory";
import { lockerList } from "./lockerList";

/** What the Cargo tab needs of the builder. */
interface Host {
  craft(): Craft;
  /** Change the design (undoable) and redraw. */
  edit(f: (c: Craft) => void): void;
}
const el = (t: string, cls = "", text = "") => {
  const e = document.createElement(t);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const kg = (x: number) => `${+x.toFixed(x < 10 ? 1 : 0)} kg`;

/**
 * The palette's Cargo tab: each locker of the craft as a grid, with what it holds at launch, and the total that is carried. What
 * is packed here is what the ship lifts off with (a part's menu has the same locker).
 */
export class CargoTab {
  readonly root = el("div", "cg-pane");
  constructor(private readonly host: Host) {}

  draw() {
    if (!this.root.closest("#editor.cargo-tab")) return; // (only drawn when open)
    const lockers = this.host
      .craft()
      .parts.flatMap((p) => (lockerOf(p.part) ? [p] : []));
    const all = lockers.flatMap((p) => heldBy(p.part, p.inv) ?? []);
    const used = usedOf(all);
    const head = el("div", "cg-hd");
    head.append(
      el("b", "", "Cargo at launch"),
      el(
        "span",
        "",
        lockers.length
          ? `${things(all.reduce((n, i) => n + i.n, 0))} · ${kg(used.kg)}`
          : "",
      ),
    );
    const list = el("div", "cg-list");
    const seen = new Map<string, number>();
    for (const p of lockers) {
      const d = partDef(p.part);
      const k = (seen.get(d.id) ?? 0) + 1;
      seen.set(d.id, k);
      const twins = lockers.filter((q) => q.part === d.id).length;
      const sec = el("section", "cg-one");
      sec.append(el("div", "cg-name", twins > 1 ? `${d.short} ${k}` : d.short));
      const set = (items: Item[]) =>
        this.host.edit(() => {
          if (items.length) p.inv = structuredClone(items);
          else delete p.inv;
        });
      sec.append(
        lockerList(
          `${p.id}`,
          lockerOf(p.part)!,
          heldBy(p.part, p.inv) ?? [],
          set,
          () => this.draw(),
        ),
      );
      list.append(sec);
    }
    if (!lockers.length)
      list.append(
        el(
          "div",
          "cg-none",
          "No part of this ship has a locker. Capsules, cabins, the rover's bed and the side locker do.",
        ),
      );
    this.root.replaceChildren(head, list);
  }
}

const things = (n: number) => `${n} ${n === 1 ? "thing" : "things"}`;
