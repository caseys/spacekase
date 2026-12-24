import type { Can } from "../modules/acts";
import { placeText } from "../modules/joints";
import { titled } from "../ui/info";

/** A joint, as the panel shows it. */
export interface Joint {
  name: string;
  /** Where it goes, and how fast. */ to: Can;
  speed?: Can;
  /** Where it is now. */ at(): number;
  /** What the open button has it do, if it does. */ ab?: [number, number];
  /** Moves it, or changes how fast. */
  go(c: Can, v: number): void;
  /** The open button is to put it where it is told to be now. */
  set(b: 0 | 1): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(t: K, cls = "") => {
  const e = document.createElement(t);
  if (cls) e.className = cls;
  return e;
};
const shown = (v: number, unit = "") => `${Math.round(v * 100) / 100}${unit}`;

/** The panel of the joint that is picked, at the bottom of the Auto tab: the same for all that move at a speed. */
export class JointPanel {
  readonly root = el("section", "jo");
  private readonly now = el("output", "jo-now");
  private bar: HTMLInputElement | null = null;
  private joint: Joint | null = null;

  /** Another joint, or this one changed (null: none is picked). */
  show(j: Joint | null) {
    this.joint = j;
    this.root.hidden = !j;
    if (!j) return this.root.replaceChildren();
    const { min, max, unit } = j.to.slider!;
    const name = el("b");
    name.textContent = j.name;
    const [head, about] = titled(name, "auto", "joint", [
      "Slide it to move the joint. What stands on its far end goes along.",
      "Set A and Set B keep where it stands for the button that is open: pressing the button then moves it between the two.",
      "Any capsule or probe core can run it. It takes electricity while it moves, and stays where it is without.",
    ]);
    head.append(this.now);
    const track = el("div", "jo-track");
    const marks = (j.ab ?? []).map((v, i) => {
      const m = el("i");
      m.textContent = "AB"[i];
      m.style.setProperty("--at", `${(v - min) / (max - min)}`);
      return m;
    });
    const same = j.ab && j.ab[0] === j.ab[1];
    if (same) {
      marks[0].textContent = "A B";
      marks.pop();
    }
    this.bar = this.range(j.to, "Where it goes");
    track.append(...marks, this.bar);
    const ends = el("div", "jo-ends");
    for (const v of [min, (min + max) / 2, max]) {
      const s = el("span");
      s.textContent = shown(v, unit);
      ends.append(s);
    }
    const sets = el("div", "jo-sets");
    for (const b of [0, 1] as const) {
      const k = el("button");
      k.type = "button";
      const v = el("small");
      v.textContent = j.ab ? shown(j.ab[b], unit) : "–";
      k.append(`Set ${"AB"[b]}`, v);
      k.title = `Keep where it is now as ${"AB"[b]}`;
      k.onclick = () => j.set(b);
      sets.append(k);
    }
    this.root.replaceChildren(head, about, track, ends, sets);
    if (j.speed) {
      const line = el("label", "jo-speed");
      const out = el("output");
      const per = j.speed.slider!.unit;
      out.textContent = shown(Number(j.speed.now), per);
      const r = this.range(j.speed, "Speed");
      r.addEventListener("input", () => {
        out.textContent = shown(r.valueAsNumber, per);
      });
      line.append("Speed", r, out);
      this.root.append(line);
    }
    this.step();
  }
  private range(c: Can, about: string) {
    const r = el("input");
    const { min, max, step } = c.slider!;
    r.type = "range";
    r.min = `${min}`;
    r.max = `${max}`;
    r.step = step ? `${step}` : "any";
    r.value = `${Number(c.now)}`;
    r.setAttribute("aria-label", about);
    r.oninput = () => this.joint?.go(c, r.valueAsNumber);
    return r;
  }
  /** Where it is now, as it moves; to: where it is told to go. */
  step(to?: number) {
    const { joint, bar } = this;
    if (!joint || !bar) return;
    const { min, max, step, unit } = joint.to.slider!;
    const at = joint.at();
    const text = `${placeText(at, step)}${unit ?? ""}`;
    if (this.now.textContent !== text) this.now.textContent = text;
    bar.style.setProperty("--at", `${((at - min) / (max - min)) * 100}%`);
    if (to !== undefined && !bar.matches(":active") && bar.valueAsNumber !== to)
      bar.value = `${to}`;
  }
}
