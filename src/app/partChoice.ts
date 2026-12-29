import type * as THREE from "three/webgpu";
import { holdFolds, rowsKey, type MenuRow } from "../ui/partMenu";
import { DOTS, W } from "../editor/vrDrum";
import { VrPart } from "../editor/vrPart";
import { groupOf } from "../editor/partRows";
import { WATCH_FACE } from "../render/vrGadget";
import { Glass, type GlassSpot } from "../render/vrGlass";
import type { Target } from "../render/vrPanel";
import { craft, rocket } from "./ctx";
import { onShip, partMenuFor } from "./partMenus";
import { PartTab } from "../ui/partTab";

/** Parts chosen with a click on the ship: their panes on the card's Part tab (nothing is lit on the ship in flight: that is the builder's). */
export function partChoice(
  card: HTMLElement,
  ship: () => {
    craft: { parts: { def: string }[] };
    mesh: (i: number) => THREE.Object3D | undefined;
  },
  on: (i: number) => boolean,
  menu: (i: number) => { title: string; sub: string; rows: MenuRow[] },
) {
  const tab = new PartTab(
    card,
    (i) => (ship().craft.parts[i] && on(i) ? menu(i) : null),
    (i) => {
      const { parts } = ship().craft;
      return parts.flatMap((p, k) =>
        p.def === parts[i].def && on(k) ? [k] : [],
      );
    },
  );
  return {
    tab,
    /** Each frame. */
    tick() {
      tab.tick(ship().craft);
    },
  };
}

/** How much of the builder's pane it is on the wrist: its letters as large. There it is the watch's face, and as fine. */
const ON_WRIST = 0.7;
const SIDE = WATCH_FACE / ON_WRIST;

/** The same in a headset, seen from outside: one part at a time, its own menu on the builder's pane at the left wrist. */
export class VrChoice {
  private readonly glass = new Glass(SIDE, SIDE, Math.round((SIDE * DOTS) / W));
  private readonly part: VrPart;
  private rows: MenuRow[] = [];
  private version = 0;
  private said = "";
  private mass: string | undefined;
  private due = 0;
  /** The ship it was chosen on. */
  private of: object | null = null;
  /** What of the pane is pointed at; seen: it still is this frame. */
  private hot: GlassSpot | null = null;
  private seen = false;

  constructor() {
    this.part = new VrPart({
      flying: true,
      mass: () => this.mass,
      bench: {
        state: () => ({
          version: this.version,
          craft: {
            parts: craft.parts.flatMap((p, id) =>
              onShip(id) ? [{ id, part: p.def }] : [],
            ),
          },
        }),
        part: {
          // (grouped by section, as in the builder)
          rows: () =>
            this.rows.map((row) => ({
              group: row.more ? "more" : groupOf(row.section),
              row,
            })),
          twins: (id) => [id],
          remove: () => {},
        },
      },
      copy: () => {},
      say: () => {},
    });
  }

  private readonly pane: Target = (ray) => {
    const up = this.part.on && this.glass.group.parent;
    const h = up ? this.glass.hit(ray) : null;
    if (!h) return null;
    const { far, spot } = h;
    this.hot = spot;
    this.seen = true;
    if (!spot?.slide) return { far, press: () => spot?.act?.() };
    const part = (v: number) => Math.max(0, Math.min(1, v));
    const to = (x: number, y: number) =>
      spot.slide!(part((x - spot.x) / spot.w), part((y - spot.y) / spot.h));
    return {
      far,
      press: () => to(h.x, h.y),
      drag: (r) => {
        const at = this.glass.hit(r);
        if (at) to(at.x, at.y);
      },
      drop: () => spot.slid?.(),
    };
  };
  /** The beam stops at the box round a part; only a pull looks for the shape itself. */
  private readonly ship: Target = (ray) => {
    const near = rocket.boxHit(ray.ray, onShip);
    if (!near) return null;
    return {
      far: near.far,
      press: () => {
        const hit = rocket.pickAny(ray);
        if (hit && "part" in hit && onShip(hit.part)) this.open(hit.part);
      },
    };
  };
  readonly targets: Target[] = [this.pane, this.ship];

  private readonly held = new Map<string, boolean>();
  private open(i: number) {
    this.due = 0;
    this.said = "";
    this.held.clear();
    this.part.open(i);
    this.of = craft;
    this.ask(i);
  }
  /** The rows as they are now; the pane is painted anew only when what they say has changed. */
  private ask(i: number) {
    if (!onShip(i)) return;
    const { rows, mass } = partMenuFor(i);
    this.rows = holdFolds(rows, this.held);
    this.mass = mass;
    // (the mass goes down as it burns)
    const says = `${mass} ${rowsKey(this.rows)}`;
    if (says === this.said) return;
    this.said = says;
    this.version++;
  }
  close() {
    this.part.close();
  }
  /** Each frame that they are outside. Returns the pane, while there is one. */
  frame() {
    if (this.of !== craft) this.close();
    const { id } = this.part;
    if (id === null) return null;
    const now = performance.now();
    if (now - this.due > 150) {
      this.due = now;
      this.ask(id);
    }
    this.part.draw(this.glass);
    this.glass.point(this.seen ? this.hot : null);
    this.seen = false;
    return this.part.on ? { object: this.glass.group, scale: ON_WRIST } : null;
  }
}
