import { onSteps } from "../gate/auto";
import { firstTo, sameValue } from "../modules/acts";
import { MOST_WAIT, actsOf } from "../modules/buttons";
import { inB } from "../modules/press";
import type { ActValue } from "../sim/buttonRuns";
import { titled } from "../ui/info";
import { AutoRules, type AutoHost, type Line } from "./autoRules";
import { JointPanel } from "./jointPanel";
import { partDef } from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";

/** What the Auto tab needs of the builder. */
interface Host extends AutoHost {
  /** Mark this part on the ship (null: none). */
  mark(id: number | null): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(
  t: K,
  cls = "",
  text = "",
) => {
  const e = document.createElement(t);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const button = (cls: string, text: string, title: string, go: () => void) => {
  const b = el("button", cls, text);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.onclick = go;
  return b;
};
/** A list to pick from. */
function select(
  cls: string,
  about: string,
  options: [string, string][],
  now: string,
  set: (v: string) => void,
) {
  const s = el("select", cls);
  s.setAttribute("aria-label", about);
  for (const [value, name] of options) s.append(new Option(name, value));
  s.value = now;
  s.onchange = () => set(s.value);
  return s;
}
function number(
  cls: string,
  about: string,
  now: number,
  range: { min: number; max: number; step?: number },
  set: (v: number) => void,
) {
  const i = el("input", cls);
  i.type = "number";
  i.min = `${range.min}`;
  i.max = `${range.max}`;
  i.step = range.step ? `${range.step}` : "any";
  i.value = `${+now.toFixed(3)}`;
  i.title = about;
  i.setAttribute("aria-label", about);
  i.onchange = () => {
    const { min, step } = range;
    const typed = i.valueAsNumber;
    const v = step ? min + Math.round((typed - min) / step) * step : typed; // (as the module does it)
    set(Number.isFinite(v) ? Math.max(range.min, Math.min(range.max, v)) : now);
  };
  return i;
}

/**
 * The palette's Auto tab: the ship's action buttons, each with two states, A and B, and what every part on it does in either
 * of them. It is all kept on the parts (CraftPart.act), so it goes along when a part is copied or docked.
 */
export class AutoTab {
  readonly root = el("div", "au-pane");
  /** The button whose list is open. */
  private open: number | null = null;
  /** The part marked on the ship and in the list. */
  private marked: number | null = null;
  /** The joint that is marked: where it stands, and how fast it goes. */
  private readonly joint = new JointPanel();
  private shown = "";

  /** Pressed in here, or being typed in: drawn once that is over, or the click and the text would be lost. */
  private down = false;
  private late = false;
  private seenAt = 0;
  readonly rules: AutoRules;

  constructor(private readonly host: Host) {
    this.rules = new AutoRules(host);
    const over = () => {
      this.down = false;
      this.again();
    };
    this.root.addEventListener("pointerdown", () => (this.down = true));
    this.root.addEventListener("focusout", () => this.again());
    addEventListener("pointerup", over);
    addEventListener("pointercancel", over);
    onSteps(() => this.draw());
  }
  private again() {
    setTimeout(() => {
      if (this.late) this.draw();
    });
  }
  private get busy() {
    const at = document.activeElement;
    return (
      this.down ||
      (at instanceof HTMLInputElement &&
        at.type !== "range" &&
        this.root.contains(at))
    );
  }
  private get visible() {
    return !!this.root.closest("#editor.auto-tab");
  }

  /** A part of the ship has been clicked (null: beside it). True: it was for this tab. */
  pick(p: CraftPart | null): boolean {
    if (!this.visible) return false;
    this.marked = p?.id ?? null;
    if (p) this.add(p);
    this.host.mark(this.marked);
    this.draw();
    return true;
  }
  private jointOf() {
    return this.rules.jointOf(
      this.marked,
      this.open,
      () =>
        (this.open ??= this.rules.numbers()[0] ?? this.rules.fresh(this.open)),
    );
  }

  // ---- Changing it ------------------------------------------------------------------
  private add(p: CraftPart) {
    this.open ??=
      this.rules.numbers(this.open)[0] ?? this.rules.fresh(this.open);
    const n = this.open;
    if (n === null || actsOf(p).some((a) => a.b === n)) return;
    const c = this.rules.can(p)[0];
    if (!c) {
      this.host.toast(`Nothing on ${partDef(p.part).name} can go on a button`);
      return;
    }
    this.rules.put(p, n, c);
    if (this.root.closest(".p-closed"))
      this.host.toast(
        `${partDef(p.part).short} is on ${this.host.craft().labels?.[n] ?? `button ${n}`}`,
      );
  }
  // ---- Trying it --------------------------------------------------------------------
  private press(n: number, on: boolean) {
    this.rules.press(n, on);
    this.draw();
  }
  /** Time passes in the hangar. */
  step(dt: number) {
    this.rules.step(dt);
    const now = performance.now();
    if (!this.visible || now - this.seenAt < 100) return;
    this.seenAt = now;
    if (this.states() !== this.shown) this.draw();
    this.joint.step(this.jointOf()?.to.now as number | undefined);
  }
  /** Which way each button stands: drawn again when that changes. */
  private states() {
    return this.rules
      .numbers(this.open)
      .map((n) => `${n}${this.rules.isOn(n) ? "b" : "a"}`)
      .join();
  }
  // ---- Drawing it -------------------------------------------------------------------
  draw() {
    if (!this.visible) return; // (only drawn when open)
    this.late = this.busy;
    if (this.late) return;
    this.shown = this.states();
    const at = this.root.querySelector(".au-list")?.scrollTop ?? 0;
    const numbers = this.rules.numbers(this.open);
    if (this.open !== null && !numbers.includes(this.open)) this.open = null;
    const [head, about] = titled(el("b", "", "Automation"), "auto", "buttons", [
      "A button moves things between two states, A and B. Press it to go to B, and again to go back.",
      "Open a button and click parts on the ship to put them on it. A wait lets one thing start after another; going back runs it all in reverse.",
      "In flight they are in a row on the screen, and on Alt with the number.",
    ]);
    const list = el("div", "au-list");
    list.append(...numbers.map((n) => this.card(n)));
    list.append(
      button("au-new", "+ New button", "New button", () => {
        const n = this.rules.fresh(this.open);
        if (n === null) return;
        this.open = n;
        this.draw();
        this.root.querySelector<HTMLElement>(".open .au-name")?.focus();
      }),
    );
    const on = document.activeElement?.getAttribute("aria-label");
    const slid = this.joint.root.contains(document.activeElement);
    this.joint.show(this.jointOf());
    this.root.replaceChildren(head, about, list, this.joint.root);
    list.scrollTop = at;
    if (slid)
      this.joint.root
        .querySelector<HTMLElement>(`[aria-label="${on}"]`)
        ?.focus();
  }
  private card(n: number) {
    const lines = this.rules.lines(n);
    const open = this.open === n;
    const label = this.host.craft().labels?.[n] ?? "";
    const card = el("section", open ? "au-card open" : "au-card");
    const top = el("div", "au-top");
    const toggle = () => {
      this.open = open ? null : n;
      this.draw();
    };
    const badge = button(
      "au-n",
      `${n % 10}`,
      open ? "Close its list" : "Open its list",
      toggle,
    );
    badge.setAttribute("aria-expanded", String(open));
    top.append(badge);
    if (open) {
      const name = el("input", "au-name");
      name.value = label;
      name.placeholder = `Button ${n}`;
      name.maxLength = 12;
      name.setAttribute("aria-label", `Name of button ${n}`);
      name.onchange = () => this.rules.name(n, name.value);
      name.onkeydown = (e) => {
        if (e.key === "Enter") name.blur();
      };
      top.append(name);
    } else
      top.append(button("au-name", label || `Button ${n}`, "Open", toggle));
    if (lines.some((l) => l.can.kind !== "once")) top.append(this.ab(n));
    card.append(top);
    if (!open) return card;
    card.append(...lines.map((l) => this.line(l)));
    const foot = el("div", "au-foot");
    foot.append(
      el(
        "span",
        "",
        lines.length ? "Click a part to add it" : "Click a part on the ship",
      ),
      button("au-del", "Delete", `Delete button ${n}`, () => {
        this.open = null;
        this.rules.remove(n);
      }),
    );
    card.append(foot);
    return card;
  }
  private ab(n: number) {
    const box = el("div", "au-ab");
    const now = this.rules.isOn(n);
    for (const b of [false, true]) {
      const s = b ? "B" : "A";
      const k = button("", s, `Try it: ${s}`, () => {
        if (b !== now || (b && !inB(this.rules.lines(n)))) this.press(n, b);
      });
      k.classList.toggle("on", b === now);
      k.setAttribute("aria-pressed", String(b === now));
      box.append(k);
    }
    return box;
  }
  private line(l: Line) {
    const row = el("div", "au-row");
    row.classList.toggle(
      "on",
      l.parts.some((p) => p.id === this.marked),
    );
    const head = el("div", "au-r1");
    const d = partDef(l.parts[0].part);
    head.append(
      button(
        "au-part",
        `${d.short}${l.parts.length > 1 ? ` ×${l.parts.length}` : ""}`,
        `Show ${d.name} on the ship`,
        () => {
          this.marked = l.part;
          this.host.mark(l.part);
          this.draw();
        },
      ),
    );
    // Something else that it can do, in place of this or beside it.
    const free = l.all.filter(
      (c) =>
        c.k === l.act.k ||
        !actsOf(l.parts[0]).some((a) => a.b === l.act.b && a.k === c.k),
    );
    if (l.all.length > 1) {
      head.append(
        select(
          "au-what",
          "What it does",
          free.map((c) => [c.k, c.label]),
          l.act.k,
          (k) => {
            const c = free.find((x) => x.k === k)!;
            const to = firstTo(c);
            this.rules.set(l, (a) => ({
              b: a.b,
              k,
              ...(to && { to }),
              ...(a.wait && { wait: a.wait }),
              ...(c.step && { label: c.step }),
            }));
          },
        ),
      );
      if (free.some((c) => c.k !== l.act.k && !c.missing))
        head.append(
          button("au-x", "+", `Something else ${d.short} does`, () =>
            this.rules.put(
              l.parts[0],
              l.act.b,
              free.find((c) => c.k !== l.act.k && !c.missing)!,
            ),
          ),
        );
    }
    head.append(
      button("au-x", "×", `Take ${d.short} off this button`, () =>
        this.rules.set(l, null),
      ),
    );
    row.append(head, this.values(l));
    return row;
  }
  private values(l: Line) {
    const line = el("div", "au-r2");
    const wait = number(
      l.act.wait ? "au-w set" : "au-w",
      "Wait before it starts, s",
      l.act.wait ?? 0,
      { min: 0, max: MOST_WAIT },
      (v) =>
        this.rules.set(l, ({ wait: _, ...a }) =>
          v > 0 ? { ...a, wait: v } : a,
        ),
    );
    const waits = el("label", "au-wait", "wait");
    waits.append(wait, "s");
    const to = l.act.to ?? firstTo(l.can);
    if (l.can.missing)
      line.append(
        el(
          "span",
          "au-once",
          l.all.length > 1 ? "Missing" : `${l.can.label}, missing`,
        ),
      );
    else if (l.can.kind === "once" || !to)
      line.append(
        el(
          "span",
          "au-once",
          l.all.length > 1 ? "Once" : `${l.can.label}, once`,
        ),
      );
    else
      line.append(this.value(l, to, 0), el("i", "", "→"), this.value(l, to, 1));
    line.append(waits);
    return line;
  }
  /** What it is in one of the two states, to change. */
  private value(l: Line, to: [ActValue, ActValue], at: 0 | 1): HTMLElement {
    const { can } = l;
    const now = to[at];
    const set = (v: ActValue) =>
      this.rules.set(l, (a) => ({
        ...a,
        to: at ? [to[0], v] : [v, to[1]],
      }));
    const about = `${can.label}, in ${at ? "B" : "A"}`;
    if (can.kind === "switch") {
      const b = button("au-v", can.names![+!!now], about, () => set(!now));
      b.classList.toggle("same", sameValue(to[0], to[1]));
      return b;
    }
    if (can.kind === "choice")
      return select(
        "au-v",
        about,
        Object.entries(can.options!),
        String(now),
        set,
      );
    const { unit, ...range } = can.slider!;
    return number(
      "au-v",
      unit ? `${about}, ${unit}` : about,
      Number(now),
      range,
      set,
    );
  }
}
