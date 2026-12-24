import { button, el } from "./worlds";

/** On the map before a flight: which world this is, large, and an arrow at each side of the screen to the one before and the next. */
export class WorldArrows {
  private readonly name = el("div", "wa-name");
  private readonly back: HTMLButtonElement;
  private readonly on: HTMLButtonElement;
  private all: { i: string; name: string }[] = [];
  private at = 0;
  private shown = "";
  constructor(go: (i: string) => void) {
    const arrow = (way: -1 | 1) => {
      const b = button(way < 0 ? "\u2039" : "\u203a", () => {
        b.blur();
        const to = this.next(way);
        if (!to) return;
        go(to.i);
        this.update(this.all, to.i); // (at once, for quick clicks)
      });
      b.className = `wa-arrow ${way < 0 ? "wa-back" : "wa-on"}`;
      return b;
    };
    this.back = arrow(-1);
    this.on = arrow(1);
    document.body.append(this.back, this.name, this.on);
  }
  private next = (way: -1 | 1) =>
    this.all.at((this.at + way) % this.all.length);
  /** all: the worlds in order; at: the one looked at. */
  update(all: { i: string; name: string }[], at: string | null) {
    const key = `${at}|${all.length}`;
    if (key === this.shown) return;
    this.shown = key;
    this.all = all;
    this.at = Math.max(
      0,
      all.findIndex((w) => w.i === at),
    );
    this.back.hidden = this.on.hidden = all.length < 2; // (a new site is for one world)
    this.name.textContent = all[this.at]?.name ?? "";
    this.back.setAttribute("aria-label", this.next(-1)?.name ?? "");
    this.on.setAttribute("aria-label", this.next(1)?.name ?? "");
  }
}
