import type { Setting } from "../ui/quickSettings";
import { Board } from "./vrPanel";
import {
  HAND,
  VR_ACTS,
  VR_AXES,
  act,
  anyVrChanged,
  doesNow,
  drawController,
  drawHand,
  holdNote,
  inputName,
  invertVr,
  isWay,
  onlyMenu,
  pressedOn,
  resetAllVr,
  resetVr,
  setVr,
  sideOf,
  vrChanged,
  way,
  type Side,
  type VrInput,
} from "./vrButtons";

/** Something the menu does, with a word or two about it. */
export interface MenuLine {
  label: string;
  note?: string;
  go(): void;
}
/** What the game puts in the menu. It is the page's own menu that is open: the game waits while it is. */
export interface MenuHost {
  readonly open: boolean;
  toggle(on: boolean): void;
  /** While a world loads: asks whether to stop and go back to the title. */
  askStop(): void;
  /** The world is on show: that is asked no more. */
  loaded(): void;
  /** Where one can go from here. */
  lines(): MenuLine[];
  ships(): MenuLine[];
  /** Other agencies, to call: empty where there are none (not online). */
  agencies(): MenuLine[];
  settings(): Setting[];
  /** The buttons at the foot of every tab, and a word over them ("": none). tab: the one that is open. */
  warning(): string;
  row(tab: string): { label: string; go: () => void; main: boolean }[];
  /** The tab to open on, if not the first; asked once. */
  opensOn(): string | null;
}
const [W, H] = [1200, 860];
/** Rows that fit over the buttons at the foot. */
export const ROWS = 9;
const CONTROLS = "Controls";

/** The page's menu, for a headset: what there is to do, the ships to go to, and the settings a group at a time. */
export class VrMenu {
  readonly board = new Board(1.2, 0.86, W, H, true);
  private tab = "Go to";
  /** Which lot of a tab's settings, where they are more than fit. */
  private turn = 0;
  /** In Controls: the input being changed (null: the picture of them all). */
  private input: VrInput | null = null;
  /** Until when a second press on Defaults resets them all, performance.now(). */
  private armed = 0;
  constructor(
    readonly host: MenuHost,
    private readonly pad: (side: Side) => Gamepad | undefined,
  ) {}
  /** The controls are shown: a button pressed lights up, and does nothing else. */
  get trying() {
    return this.host.open && this.tab === CONTROLS;
  }

  /** Opened again, it begins at the beginning. */
  reset() {
    this.tab = this.host.opensOn() ?? "Go to";
    this.input = null;
    this.armed = 0;
    this.turn = 0;
  }
  draw() {
    const { board: b, host } = this;
    b.settle();
    if (this.tab === CONTROLS) return this.controls();
    const all = host.settings();
    const others = host.agencies();
    const tabs = [
      "Go to",
      "Ships",
      ...(others.length ? ["Agencies"] : []),
      ...new Set(all.map((s) => s.group)),
      CONTROLS,
    ];
    const step = Math.min(96, (H - 46) / tabs.length);
    if (!tabs.includes(this.tab)) this.reset();
    const { tab } = this;
    const lines =
      tab === "Go to"
        ? host.lines()
        : tab === "Ships"
          ? host.ships()
          : tab === "Agencies"
            ? others
            : null;
    const inTab = all.filter((s) => s.group === tab && !s.row);
    // Too many for the board: a row less of them, and the arrows in its place.
    const per = inTab.length > ROWS ? ROWS - 1 : ROWS;
    const turns = Math.max(1, Math.ceil(inTab.length / per));
    const turn = Math.min(this.turn, turns - 1);
    const set = inTab.slice(turn * per, (turn + 1) * per);
    const row = host.row(tab);
    const warning = host.warning();
    const says = lines
      ? lines.map((l) => l.label + (l.note ?? ""))
      : set.map((s) => s.name + s.value() + ((s.told && s.note?.()) || ""));
    b.draw(
      [
        tab,
        turn,
        turns,
        ...tabs,
        ...says,
        ...row.map((r) => r.label),
        warning,
      ].join("|"),
      () => {
        tabs.forEach((t, i) =>
          b.button(
            t === "Development" ? "Dev" : t,
            30,
            30 + i * step,
            260,
            step - 16,
            () => {
              this.tab = t;
              this.turn = 0;
            },
            t === tab ? "on" : "plain",
          ),
        );
        if (lines) this.lines(lines.slice(0, ROWS));
        else this.settings(set);
        if (!lines && turns > 1)
          ["‹", "›"].forEach((arrow, i) => {
            const to = turn + (i ? 1 : -1);
            b.button(
              arrow,
              330 + i * 425,
              30 + per * 80,
              415,
              68,
              to >= 0 && to < turns ? () => (this.turn = to) : null,
            );
          });
        b.text(warning, 340, H - 110, 20, "#ffb36b", 830);
        row.forEach((r, i) =>
          b.button(
            r.label,
            330 + i * 285,
            H - 98,
            270,
            68,
            () => r.go(),
            r.main ? "main" : "plain",
          ),
        );
      },
    );
  }
  /** The whole board: both controllers with what everything on them does, or the choices for one. */
  private controls() {
    const { board: b, input } = this;
    const down = { left: this.parts("left"), right: this.parts("right") };
    const armed = performance.now() < this.armed;
    const said = [CONTROLS, input, armed, down.left, down.right, this.set()];
    b.draw(said.join("|"), () => {
      if (input) return this.choose(input, down[sideOf(input)]);
      b.button("‹ Menu", 30, 26, 190, 72, () => this.reset());
      b.text(CONTROLS, W / 2, 62, 38, "#e6efff", Infinity, true, "center");
      b.button(
        armed ? "Press again" : "Defaults",
        930,
        26,
        240,
        72,
        anyVrChanged()
          ? () => {
              if (performance.now() < this.armed) {
                this.armed = 0;
                resetAllVr();
              } else this.armed = performance.now() + 4_000;
            }
          : null,
        armed ? "main" : "plain",
      );
      for (const side of ["left", "right"] as const) {
        const x0 = side === "left" ? 30 : W - 30 - HAND.w;
        const y0 = 130;
        b.g.save();
        b.g.translate(x0, y0);
        drawHand(b.g, side, null, down[side], (id, x, y, w, h) => {
          b.g.save();
          b.g.translate(-x0, -y0); // (the board's buttons are in its own measure)
          b.button("", x0 + x, y0 + y, w, h, () => (this.input = id));
          b.g.restore();
        });
        b.g.restore();
      }
    });
  }
  private parts(side: Side) {
    return pressedOn(this.pad(side));
  }
  /** All that is set, in short. */
  private set() {
    return (["left", "right"] as const)
      .flatMap((s) =>
        (["Y", "X"] as const)
          .map((a) => JSON.stringify(way(`${s}${a}`)))
          .concat(
            (["Upper", "Lower", "Stick"] as const).map((k) => act(`${s}${k}`)),
          ),
      )
      .join();
  }
  private choose(id: VrInput, down: ReturnType<typeof pressedOn>) {
    const { board: b } = this;
    const only = onlyMenu(id);
    const side = sideOf(id);
    b.button("‹ Back", 30, 26, 190, 72, () => (this.input = null));
    b.text(inputName(id), 420, 62, 40, "#e6efff", 490, true);
    b.button(
      "Default",
      930,
      26,
      240,
      72,
      vrChanged(id) && !only ? () => resetVr(id) : null,
    );
    drawController(b.g, side, 36, 170, 1.5, id, down);
    const hand = side === "left" ? "Left hand" : "Right hand";
    b.text(hand, 216, 730, 30, "#8a9bb5", Infinity, false, "center");
    const names = isWay(id) ? VR_AXES : VR_ACTS;
    Object.entries(names).forEach(([to, name], i) => {
      const [x, y] = [420 + (i % 3) * 254, 140 + Math.floor(i / 3) * 90];
      const can = !only || to === "menu";
      const pick = () => {
        setVr(id, to);
        this.input = null;
      };
      const look = name === doesNow(id) ? "on" : "plain";
      b.button(name, x, y, 242, 78, can ? pick : null, look, () => {
        const color = can ? "#e8eef6" : "#5d6b7d";
        b.text(name, x + 121, y + 41, 30, color, 226, true, "center");
      });
    });
    if (isWay(id) && way(id).does !== "roll") {
      const { inverted } = way(id);
      const look = inverted ? "on" : "plain";
      const name = inverted ? "Inverted" : "Invert";
      b.button(name, 420, 360, 242, 86, () => invertVr(id), look);
    } else if (only) {
      b.text("Only Menu button.", 420, 690, 30, "#ffd04a", 750, true);
      b.text("Put Menu on another first.", 420, 730, 30, "#ffd04a");
    } else b.text(holdNote(id), 420, 690, 28, "#8a9bb5");
  }
  private lines(all: MenuLine[]) {
    const { board: b } = this;
    if (!all.length) b.text("No other ships", 340, 70, 34, "#8fa3bb");
    all.forEach((l, i) => {
      const y = 30 + i * 80;
      b.button(
        l.label,
        330,
        y,
        840,
        68,
        () => l.go(),
        "plain",
        () => {
          const color = "#e8eef6";
          b.text(l.label, 356, y + 36, 32, color, l.note ? 540 : 780, true);
          const left = 760 - Math.min(540, b.g.measureText(l.label).width);
          if (l.note)
            b.text(l.note, 1146, y + 36, 26, "#8fa3bb", left, false, "right");
        },
      );
    });
  }
  private settings(all: Setting[]) {
    const { board: b } = this;
    all.forEach((s, i) => {
      const y = 30 + i * 80;
      const x = s.more ? 370 : 340;
      if (s.fold || s.button) {
        const open = s.fold ? (s.value() === "ON" ? "▾ " : "▸ ") : "";
        const wide = s.told ? 400 : 840;
        b.button(open + s.name, 330, y, wide, 68, () => s.step(1));
        const said = s.told && s.note?.();
        if (said) b.wrap(said, 750, y + 36, 20, "#8fa3bb", 420, 2, false, true);
        return;
      }
      const options = !s.long && s.options?.();
      if (options && options.length <= 5) return this.side(s, options, x, y);
      // A long list of long words (a ship's name, a place) takes room from the name.
      const wordy = s.long && s.options?.().some((o) => o.label.length > 7);
      // (the drawing row has the longest words, a short name and a note)
      const at = wordy ? (s.told ? 480 : 520) : 800;
      b.wrap(
        s.name,
        x,
        y + 36,
        32,
        "#e8eef6",
        at - (wordy && s.told ? 340 : 380),
        2,
        true,
        true,
      );
      b.button("−", at, y, 90, 68, () => s.step(-1));
      const mid = (at + 90 + 1080) / 2;
      const why = s.told && s.note?.();
      const wide = 1080 - at - 110;
      b.text(
        s.value(),
        mid,
        y + (why ? 24 : 36),
        wordy ? 24 : why ? 28 : 32,
        "#9fe0ff",
        wide,
        true,
        "center",
      );
      if (why) b.text(why, mid, y + 54, 20, "#8fa3bb", wide, false, "center");
      b.button("+", 1080, y, 90, 68, () => s.step(1));
    });
  }
  /** A few choices, side by side: the one in use is lit. */
  private side(
    s: Setting,
    options: NonNullable<ReturnType<NonNullable<Setting["options"]>>>,
    x: number,
    y: number,
  ) {
    const { board: b } = this;
    b.wrap(s.name, x, y + 36, 32, "#e8eef6", 490 - x, 2, true, true);
    const w = (670 - 6 * (options.length - 1)) / options.length;
    options.forEach((o, i) => {
      const left = 500 + i * (w + 6);
      const look = o.on ? "on" : "plain";
      b.button(
        o.label,
        left,
        y,
        w,
        68,
        () => o.pick(),
        look,
        () => {
          const size = w < 150 ? 24 : 30;
          const mid = left + w / 2;
          b.text(o.label, mid, y + 36, size, "#e8eef6", w - 6, true, "center");
        },
      );
    });
  }
}
