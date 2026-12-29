/**
 * The builder cut down to one question: a ship with a gap in it, and a few parts to put there. Everything else on it is
 * fixed, and the rest of the builder is put away (gap.css). A part that isn't the one goes on, is spoken of, and comes
 * off again. Who asks (app/school.ts) knows the ships, the parts and the words; this shows them.
 */
import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { signal } from "../render/vivid";
import type { Craft } from "../vessel/craft";
import { button, el } from "../ui/worlds";

export interface Gap {
  title: string;
  /** The ship with nothing in the gap, or with that part in it. */
  ship(part?: string): Craft;
  /** Where the gap is, on the ship's axis, m: its lower end in the ship's own space, how high, how wide. */
  at(): { y: number; h: number; r: number };
  /** What there is to say before anything is chosen, and of each part. right: it stays, and she can fly. */
  says: string;
  parts: {
    id: string;
    says: string;
    right?: true;
  }[];
  fly(): void;
  back(): void;
}
interface Host {
  ui: () => HTMLElement;
  /** What stands in the hangar, and how high the ship is lifted there. */
  model: THREE.Group;
  lift: () => number;
  load: (c: Craft) => void;
  /** Only these are in the list (null: all). */
  offer: (parts: string[] | null) => void;
  /** The parts out of the column, which goes, or back in it. */
  alone: (on: boolean) => void;
  wake: () => void;
}

const AMBER = 0xffb347;
/** ms a part that isn't the one stays on, at least, and for each letter of what is said of it. */
const STAYS = 2500;
const READ = 55;

export class GapStep {
  private gap: Gap | null = null;
  private filled = false;
  private timer = 0;
  private readonly glow = new THREE.Group();
  private readonly panel = el("div", "ed-gap");
  private readonly title = el("b");
  private readonly words = el("p");
  private readonly go = button("Fly", () => this.fly());
  constructor(private readonly host: Host) {
    const tube = new THREE.CylinderGeometry(1, 1, 1, 40);
    const paint = { color: AMBER, transparent: true, depthWrite: false };
    this.glow.add(
      new THREE.Mesh(tube, signal(new THREE.MeshBasicMaterial(paint))),
      new THREE.LineSegments(
        new THREE.EdgesGeometry(tube, 30),
        signal(new THREE.LineBasicMaterial(paint)),
      ),
    );
    this.glow.visible = false;
    host.model.add(this.glow);
    this.go.className = "go";
    this.words.setAttribute("role", "status");
    const row = el("div", "ed-gap-row");
    row.append(
      button("Back", () => this.back()),
      this.go,
    );
    this.panel.append(this.title, this.words, row);
  }
  /** m, in the ship's own space: the ship stands so high that a gap under it is clear of the floor. */
  get low() {
    return this.gap && !this.filled ? this.gap.at().y : Infinity;
  }
  /** What is asked and what there is to answer it with, for a headset (null: nothing is). */
  get now() {
    const { gap } = this;
    return (
      gap && {
        of: gap,
        title: gap.title,
        words: this.words.textContent,
        parts: gap.parts.map((p) => p.id),
        filled: this.filled,
      }
    );
  }
  back() {
    this.gap?.back();
  }
  /** There is one: what is on the ship can't be touched. */
  get on() {
    return !!this.gap;
  }
  /**
   * What the parts and the words leave clear of the page (null: there is no gap). off: px by which its middle is over the
   * page's. far: how many times farther off the ship has to stand to fit in it.
   */
  get clear() {
    if (!this.gap) return null;
    const list = this.host.ui().querySelector(".ed-parts")!;
    const { bottom, width } = list.getBoundingClientRect();
    // (the parts are in a row above the ship where they are wider than half the page)
    const top = width > innerWidth / 2 ? bottom : 0;
    const low = this.panel.getBoundingClientRect();
    const under = low.right > innerWidth / 2 && low.left < innerWidth / 2;
    const end = under ? low.top : innerHeight;
    return {
      off: (innerHeight - top - end) / 2,
      far: innerHeight / Math.max(innerHeight / 3, end - top),
    };
  }
  /** Null: the builder is whole again. */
  ask(gap: Gap | null) {
    clearTimeout(this.timer);
    const ui = this.host.ui();
    if (!this.panel.isConnected) ui.append(this.panel);
    this.gap = gap;
    ui.classList.toggle("one-gap", !!gap);
    this.host.alone(!!gap);
    this.host.offer(gap?.parts.map((p) => p.id) ?? null);
    if (!gap) return void (this.glow.visible = false);
    this.title.textContent = gap.title;
    this.words.textContent = gap.says;
    this.open();
  }
  private open() {
    const at = this.gap!.at();
    this.fill(false);
    this.host.load(this.gap!.ship());
    this.glow.scale.set(at.r, at.h, at.r);
    this.glow.position.y = this.host.lift() + at.y + at.h / 2;
  }
  private fill(on: boolean) {
    this.filled = on;
    this.go.disabled = !on;
    this.glow.visible = !on;
  }
  /** That part goes into the gap, wherever it was let go. */
  put(id: string) {
    const part = this.gap?.parts.find((p) => p.id === id);
    if (!part) return;
    clearTimeout(this.timer);
    audio.play("ed_attach", { bus: "ui" });
    this.host.load(this.gap!.ship(id));
    this.fill(!!part.right);
    this.glow.visible = false;
    this.words.textContent = part.says;
    if (part.right) return this.go.focus({ preventScroll: true });
    this.timer = window.setTimeout(
      () => {
        audio.play("ed_drop", { bus: "ui" });
        this.open();
      },
      STAYS + READ * part.says.length,
    );
  }
  fly() {
    if (this.filled) this.gap?.fly();
  }
  /** Once a frame: the gap breathes, so the hangar is drawn as long as it is open. */
  tick() {
    if (!this.glow.visible) return;
    const a = 0.5 + 0.5 * Math.sin(performance.now() / 350);
    const [tube, rim] = this.glow.children as [THREE.Mesh, THREE.LineSegments];
    (tube.material as THREE.Material).opacity = 0.12 + 0.22 * a;
    (rim.material as THREE.Material).opacity = 0.55 + 0.45 * a;
    this.host.wake();
  }
}
