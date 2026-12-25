import { audio } from "../audio/engine";
import { INK, LIT, MUTE, SMALL, type Glass } from "../render/vrGlass";
import { firstTo, type Can } from "../modules/acts";
import { BUTTONS, MOST_WAIT, actsOf } from "../modules/buttons";
import { placeText } from "../modules/joints";
import { inB } from "../modules/press";
import type { ActValue } from "../sim/buttonRuns";
import { partDef } from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";
import type { AutoRules, Line } from "./autoRules";
import type { Joint } from "./jointPanel";
import { DOTS, type Shell } from "./vrDrum";
import { VrScreen, type ScreenHost } from "./vrScreen";

/** Lines of a button to a page. */
const PER = 3;
/** The least height of a key whose word can be read (Glass.button), dots. */
const KEY = 110;
const n2 = (v: number) => `${Math.round(v * 100) / 100}`;

/** The palette for the action buttons: all of them, what is on the open one, and the joint that is picked. The rules are the page's (autoRules.ts). */
export class VrAuto extends VrScreen {
  private open: number | null = null;
  private marked: number | null = null;
  private page = 0;
  /** A part that can do several things: which of them goes on the button is asked. */
  private asks: number | null = null;
  private jointAt = 0;

  constructor(
    shell: Shell,
    host: ScreenHost,
    private readonly rules: AutoRules,
  ) {
    super(shell, "Auto", host);
  }
  /** A button pointed at shows what is on it; else all that can be on one. */
  lit() {
    const id = this.hot?.spot.id;
    if (id)
      return new Set(
        this.rules.lines(+id).flatMap((l) => l.parts.map((p) => p.id)),
      );
    return new Set(
      this.parts.filter((p) => this.rules.can(p).length).map((p) => p.id),
    );
  }
  private nameOf(n: number) {
    return this.host.bench.state().craft.labels?.[n] ?? `Button ${n}`;
  }
  /** The open button; there is one from now on, unless all are taken. */
  private button() {
    return (this.open ??= this.rules.numbers()[0] ?? this.rules.fresh());
  }
  touch(p: CraftPart) {
    this.marked = p.id;
    const n = this.button();
    if (n === null) return;
    const all = this.rules.can(p);
    if (!all.length)
      return this.say(`Nothing on ${partDef(p.part).name} can go on a button`);
    if (actsOf(p).some((a) => a.b === n)) {
      this.asks = null;
      return this.show(all.some((c) => c.rate) ? 2 : 1);
    }
    this.show(1);
    if (all.length > 1) this.asks = p.id;
    else this.put(p, all[0]);
  }
  private put(p: CraftPart, c: Can) {
    this.asks = null;
    const n = this.button();
    if (n === null) return;
    this.rules.put(p, n, c);
    audio.play("ed_attach", { bus: "ui" });
    this.say(`${partDef(p.part).short} is on ${this.nameOf(n).toLowerCase()}`);
  }
  leaf(way: number) {
    if (this.pane !== 1 || this.open === null) return;
    const all = Math.ceil(this.rules.lines(this.open).length / PER);
    this.page = (this.page + way + all) % Math.max(1, all);
  }
  protected takes() {
    return null;
  }

  update(dt: number) {
    this.spin(dt);
    const numbers = this.rules.numbers(this.open);
    this.drawButtons(numbers);
    this.drawOpen();
    this.drawJoint();
    this.strip.group.visible = this.saying();
  }
  private drawButtons(numbers: number[]) {
    const p = this.panes[0];
    const all = numbers.map((n) => {
      const lines = this.rules.lines(n);
      return {
        n,
        name: this.nameOf(n),
        on: this.rules.isOn(n),
        ab: lines.some((l) => l.can.kind !== "once"),
        b: inB(lines),
        count: lines.length,
      };
    });
    p.paint(JSON.stringify(["buttons", all, this.open]), () => {
      this.title(p, "Automation", `${numbers.length} of ${BUTTONS}`);
      const w = (DOTS - 56 - 18) / 2;
      const h = (p.H - 108 - 28 - 4 * 14) / 5;
      const at = (i: number) => ({
        x: 28 + (i % 2) * (w + 18),
        y: 108 + Math.floor(i / 2) * (h + 14),
      });
      all.forEach(({ n, name, on, ab, b, count }, i) => {
        const { x, y } = at(i);
        p.card(x, y, w, h, n === this.open);
        p.text(`${n % 10}`, x + 46, y + h / 2, 64, LIT, "center", true);
        p.text(name, x + 92, y + 32, SMALL, INK, "left", true, w - 104);
        const say = count ? `${count} thing${count > 1 ? "s" : ""}` : "Empty";
        const low = y + h - 6 - KEY;
        p.text(say, x + 92, low + KEY / 2, SMALL, MUTE);
        if (ab)
          for (const to of [false, true])
            p.button(
              {
                x: x + w - 236 + (to ? 116 : 0),
                y: low,
                w: 106,
                h: KEY,
                id: `${n}`,
                act: () => {
                  if (to !== on || (to && !b)) this.rules.press(n, to);
                },
              },
              to ? "B" : "A",
              "",
              to === on ? "on" : "plain",
            );
        p.spots.push({
          x,
          y,
          w,
          h,
          id: `${n}`,
          act: () => {
            this.open = n;
            this.page = 0;
            this.asks = null;
            this.show(1);
          },
        });
      });
      if (numbers.length < BUTTONS)
        p.button(
          {
            ...at(all.length),
            w,
            h,
            act: () => {
              this.open = this.rules.fresh(this.open);
              this.page = 0;
              this.show(1);
            },
          },
          "+ New button",
        );
    });
  }

  // ---- The open one ----------------------------------------------------------------------------------------------
  private drawOpen() {
    const p = this.panes[1];
    const n = this.open;
    const asked = this.part(this.asks);
    if (asked) return this.drawAsk(p, asked);
    const lines = n === null ? [] : this.rules.lines(n);
    const pages = Math.max(1, Math.ceil(lines.length / PER));
    const page = Math.min(this.page, pages - 1);
    const some = lines.slice(page * PER, (page + 1) * PER);
    const key = lines.map((l) => [l.act, l.parts.length, l.part, l.all.length]);
    p.paint(
      JSON.stringify(["open", n, n && this.nameOf(n), page, key, this.marked]),
      () => {
        if (n === null) {
          this.title(p, "No button is open");
          p.text(
            "Touch a part on the ship that is in color",
            DOTS / 2,
            p.H / 2,
            SMALL,
            MUTE,
            "center",
          );
          return;
        }
        this.title(
          p,
          this.nameOf(n),
          pages > 1 ? `${page + 1} of ${pages}` : "",
        );
        some.forEach((l, i) => this.line(p, l, 108 + i * 260));
        const hint = lines.length
          ? "Touch another part to add it"
          : "Touch a part on the ship that is in color";
        p.text(hint, 36, p.H - 28 - KEY / 2, SMALL, MUTE, "left", false, 930);
        p.button(
          {
            x: DOTS - 28 - 260,
            y: p.H - 28 - KEY,
            w: 260,
            h: KEY,
            act: () => {
              this.open = null;
              this.rules.remove(n);
              this.show(0);
              this.say(`Button ${n} is gone. A brings it back`);
            },
          },
          "Delete",
        );
      },
    );
  }
  private drawAsk(p: Glass, part: CraftPart) {
    const all = this.rules.can(part);
    p.paint(JSON.stringify(["ask", part.id, all.map((c) => c.label)]), () => {
      this.title(p, `What should ${partDef(part.part).short} do?`);
      const w = (DOTS - 56 - 18) / 2;
      const cells = [...all.slice(0, 9), null];
      const h = 150;
      cells.forEach((c, i) =>
        p.button(
          {
            x: 28 + (i % 2) * (w + 18),
            y: 108 + Math.floor(i / 2) * (h + 18),
            w,
            h,
            act: () => {
              if (c) this.put(part, c);
              else this.asks = null;
            },
          },
          c?.label ?? "Never mind",
        ),
      );
    });
  }
  /** One thing on the button: what does what, what it is in A and in B, and how long it waits. */
  private line(p: Glass, l: Line, y: number) {
    const [x, h] = [28, 248];
    const d = partDef(l.parts[0].part);
    const on = l.parts.some((q) => q.id === this.marked);
    p.card(x, y, DOTS - 56, h, on);
    const many = l.parts.length > 1 ? ` ×${l.parts.length}` : "";
    p.text(d.short + many, x + 22, y + 65, SMALL, INK, "left", true, 440);
    // Something else that it can do, in place of this.
    const free = l.all.filter(
      (c) =>
        c.k === l.act.k ||
        !actsOf(l.parts[0]).some((a) => a.b === l.act.b && a.k === c.k),
    );
    const next =
      free[(free.findIndex((c) => c.k === l.act.k) + 1) % free.length];
    const top = { y: y + 10, h: KEY };
    p.button(
      {
        ...top,
        x: 494,
        w: 508,
        act:
          free.length > 1
            ? () => {
                const to = firstTo(next);
                this.rules.set(l, (a) => ({
                  b: a.b,
                  k: next.k,
                  ...(to && { to }),
                  ...(a.wait && { wait: a.wait }),
                  ...(next.step && { label: next.step }),
                }));
              }
            : undefined,
      },
      l.can.label,
    );
    p.button(
      {
        ...top,
        x: 1016,
        w: 104,
        act: free.length > 1 ? () => void (this.asks = l.part) : undefined,
      },
      "+",
    );
    p.button(
      { ...top, x: 1134, w: 104, act: () => this.rules.set(l, null) },
      "×",
    );
    const low = y + h - 10 - KEY;
    const mid = low + KEY / 2;
    const to = l.act.to ?? firstTo(l.can);
    if (l.can.kind === "once" || !to)
      p.text(l.can.missing ? "Missing" : "Once", x + 22, mid, SMALL, MUTE);
    else {
      this.value(p, l, to, 0, 40, low);
      p.text("→", 390, mid, SMALL, MUTE, "center");
      this.value(p, l, to, 1, 420, low);
    }
    p.text("Wait", 760, mid, SMALL, MUTE);
    const wait = l.act.wait ?? 0;
    this.stepper(p, 872, low, 366, `${n2(wait)} s`, (way) => {
      const v = Math.max(0, Math.min(MOST_WAIT, wait + way * 0.5));
      this.rules.set(l, ({ wait: _, ...a }) => (v > 0 ? { ...a, wait: v } : a));
    });
  }
  private stepper(
    p: Glass,
    x: number,
    y: number,
    w: number,
    text: string,
    go: (way: number) => void,
  ) {
    const k = { y, w: 82, h: KEY };
    p.button({ ...k, x, act: () => go(-1) }, "−");
    p.text(text, x + w / 2, y + KEY / 2, SMALL, INK, "center", true, w - 172);
    p.button({ ...k, x: x + w - 82, act: () => go(1) }, "+");
  }
  private value(
    p: Glass,
    l: Line,
    to: [ActValue, ActValue],
    at: 0 | 1,
    x: number,
    y: number,
  ) {
    const { can } = l;
    const now = to[at];
    const set = (v: ActValue) =>
      this.rules.set(l, (a) => ({ ...a, to: at ? [to[0], v] : [v, to[1]] }));
    if (can.kind === "slider") {
      const { min, max, step, unit = "" } = can.slider!;
      const by = Math.max(step ?? 0, (max - min) / 20);
      return this.stepper(p, x, y, 320, `${n2(Number(now))}${unit}`, (way) =>
        set(Math.max(min, Math.min(max, Number(now) + way * by))),
      );
    }
    const spot = { x, y, w: 320, h: KEY };
    if (can.kind === "switch")
      return p.button({ ...spot, act: () => set(!now) }, can.names![+!!now]);
    const ids = Object.keys(can.options!);
    const next = ids[(ids.indexOf(String(now)) + 1) % ids.length];
    p.button({ ...spot, act: () => set(next) }, can.options![String(now)]);
  }

  // ---- The joint -------------------------------------------------------------------------------------------------
  private drawJoint() {
    const p = this.panes[2];
    const now = performance.now();
    if (this.pane !== 2 || now - this.jointAt < 80) return; // (it moves: not each frame)
    this.jointAt = now;
    const j = this.rules.jointOf(this.marked, this.open, () => this.button());
    if (!j) {
      p.paint("no joint", () => {
        this.title(p, "Joint");
        p.text(
          "Touch a hinge, a turntable or a piston on the ship",
          DOTS / 2,
          p.H / 2,
          SMALL,
          MUTE,
          "center",
        );
      });
      return;
    }
    const at = j.at();
    const key = [this.marked, n2(at), j.to.now, j.speed?.now, j.ab, this.open];
    p.paint(JSON.stringify(["joint", key]), () => this.paintJoint(p, j, at));
  }
  private paintJoint(p: Glass, j: Joint, at: number) {
    const { min, max, unit = "" } = j.to.slider!;
    this.title(p, j.name);
    const now = placeText(at, j.to.slider!.step);
    p.text(`${now}${unit}`, DOTS / 2, 210, 130, INK, "center", true);
    this.track(p, 350, j.to, at, (v) => j.go(j.to, v));
    for (const b of [0, 1] as const) {
      if (!j.ab) continue;
      const x = 70 + ((j.ab[b] - min) / (max - min)) * (DOTS - 140);
      p.text("AB"[b], x, 330, SMALL, LIT, "center", true);
    }
    const w = (DOTS - 74) / 2;
    for (const b of [0, 1] as const)
      p.button(
        { x: 28 + b * (w + 18), y: 510, w, h: 180, act: () => j.set(b) },
        `Set ${"AB"[b]}`,
        j.ab ? `${n2(j.ab[b])}${unit}` : "Not set",
      );
    const { speed } = j;
    if (!speed) return;
    const v = Number(speed.now);
    p.text("Speed", 40, 760, SMALL, MUTE);
    const per = `${n2(v)}${speed.slider!.unit ?? ""}`;
    p.text(per, DOTS - 40, 760, SMALL, INK, "right", true);
    this.track(p, 830, speed, v, (to) => j.go(speed, to));
  }
  /** Something to slide along. */
  private track(
    p: Glass,
    y: number,
    c: Can,
    now: number,
    go: (v: number) => void,
  ) {
    const { min, max, step } = c.slider!;
    const [x, w] = [70, DOTS - 140];
    const to = x + ((now - min) / (max - min)) * w;
    p.g.fillStyle = "rgba(255,255,255,.14)";
    p.g.fillRect(x, y + 44, w, 16);
    p.g.fillStyle = LIT;
    p.g.fillRect(x, y + 44, to - x, 16);
    p.g.beginPath();
    p.g.arc(to, y + 52, 34, 0, 7);
    p.g.fill();
    p.spots.push({
      x,
      y,
      w,
      h: 110,
      slide: (u) => {
        const v = min + u * (max - min);
        go(step ? min + Math.round((v - min) / step) * step : v);
      },
    });
  }
}
