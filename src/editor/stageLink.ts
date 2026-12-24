import type * as THREE from "three/webgpu";
import { rimmed } from "./heldGlow";

export interface StageLinkOps {
  sel(): ReadonlySet<number>;
  /** Replace the selection in the ship. */
  setSel(s: Set<number>): void;
  /** The parts in the ship with these ids (for the hover rim). */
  objects(ids: number[]): THREE.Object3D[];
  /** Fuel flow is on: a card click picks the stage there instead (drainShow.ts). */
  drainOn(): boolean;
  held(): boolean;
}

const idsOf = (el: HTMLElement) =>
  (el.dataset.ids ?? "").split(",").filter(Boolean).map(Number);

/**
 * The Staging panel and the selection in the ship, linked both ways: parts selected in the ship light their cards and rows;
 * pointing at a card or row puts the hover rim on its parts, a click selects them (Shift, Cmd or Ctrl add or take away).
 */
export class StageLink {
  private off: (() => void) | null = null;
  private down = [0, 0];

  constructor(
    private readonly box: HTMLElement,
    private readonly o: StageLinkOps,
  ) {
    box.addEventListener(
      "pointerdown",
      (e) => (this.down = [e.clientX, e.clientY]),
    );
    box.addEventListener("click", (e) => this.click(e));
    box.addEventListener("pointerover", (e) => this.over(e));
    box.addEventListener("pointerleave", () => this.rim([]));
  }

  /** The parts of what is under the pointer: an item row, else the whole card. */
  private under(t: HTMLElement): number[] {
    const row = t.closest<HTMLElement>(".sl-it[data-ids]");
    if (row) return idsOf(row);
    const card = t.closest<HTMLElement>(".sl-card[data-e]");
    return card
      ? [...card.querySelectorAll<HTMLElement>(".sl-it[data-ids]")].flatMap(
          idsOf,
        )
      : [];
  }

  private rim(ids: number[]) {
    this.off?.();
    this.off = null;
    if (!ids.length || this.o.held()) return;
    const offs = this.o.objects(ids).map((g) => rimmed(g, 0xe6f7ff));
    this.off = () => offs.forEach((f) => f());
  }

  private over(e: PointerEvent) {
    this.rim(this.under(e.target as HTMLElement));
  }

  private click(e: MouseEvent) {
    const t = e.target as HTMLElement;
    if (this.o.drainOn() || t.closest("button, input, [data-grip]")) return;
    if (Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]) > 4)
      return; // the end of a drag
    const ids = this.under(t);
    if (!ids.length) return;
    const s = new Set(this.o.sel());
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      if (ids.every((i) => s.has(i))) for (const i of ids) s.delete(i);
      else for (const i of ids) s.add(i);
    } else {
      s.clear();
      for (const i of ids) s.add(i);
    }
    this.rim([]);
    this.o.setSel(s);
  }

  /** Light the cards and rows that hold selected parts (call after the selection or the panel changes). */
  mark() {
    const s = this.o.sel();
    this.box
      .querySelectorAll<HTMLElement>(".sl-card[data-e]")
      .forEach((card) => {
        const rows = [
          ...card.querySelectorAll<HTMLElement>(".sl-it[data-ids]"),
        ];
        let all = rows.length > 0;
        let any = false;
        for (const r of rows) {
          const ids = idsOf(r);
          const full = ids.length > 0 && ids.every((i) => s.has(i));
          r.classList.toggle("picked", full);
          all &&= full;
          any ||= ids.some((i) => s.has(i));
        }
        card.classList.toggle("picked", all);
        card.classList.toggle("some", any && !all);
      });
  }
}
