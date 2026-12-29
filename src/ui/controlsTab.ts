import { VR } from "../render/vr";
import {
  HAND,
  VR_ACTS,
  VR_AXES,
  doesNow,
  drawHand,
  inputName,
  invertVr,
  isWay,
  onlyMenu,
  resetAllVr,
  resetVr,
  setVr,
  vrChanged,
  way,
  type VrInput,
} from "../render/vrButtons";
import { story } from "../app/story";
import {
  ACTIONS,
  SLOTS,
  assign,
  capOf,
  clearKey,
  isChanged,
  keysOf,
  plain,
  reserved,
  resetAllKeys,
  resetKeys,
  type ActionId,
} from "./bindings";
import { info } from "./info";
import { button, el } from "./worlds";
import {
  PAD_AXES,
  PAD_FIXED,
  axisOf,
  buttonName,
  buttonOf,
  deadZone,
  hearPad,
  padSeen,
  resetPad,
  setAxis,
  setButton,
  setDeadZone,
  type PadAxis,
} from "./gamepad";
import { look, setLook } from "./keys";

/** The menu's Controls: every key with what it does, to be changed by pressing it, and the same for the controllers in VR. */
type Tab =
  | "Flight"
  | "View & map"
  | "Outside"
  | "Builder"
  | "Controller"
  | "VR controllers";
const SETS: Record<string, Tab> = {
  flight: "Flight",
  rcs: "Flight",
  view: "View & map",
  look: "View & map",
  map: "View & map",
  out: "Outside",
  build: "Builder",
  base: "Builder",
};
const TABS: Tab[] = [
  "Flight",
  "View & map",
  "Outside",
  "Builder",
  "Controller",
  ...(VR ? ["VR controllers" as const] : []),
];
/** Said with them, but not to be changed. */
const FIXED: Partial<Record<Tab, [string, string][]>> = {
  Flight: [
    ["Action buttons", "Alt 1 … 0"],
    ["Menu", "Esc"],
  ],
  "View & map": [
    ["Turn view", "Drag"],
    ["Zoom", "Scroll · pinch"],
    ["Swing a side screen (3 seats)", "Alt drag"],
    ["Map: pick a planet, a moon", "0 … 9 · ⇧ 0 … 9"],
    ["Target a ship", "Right-click · hold"],
  ],
  Builder: [
    ["Undo", "⌘ Z"],
    ["Copy part", "⌘ D"],
    ["Let go of the part · menu", "Esc"],
    ["Lift a part off", "Hold and drag"],
    ["Raise the view", "⇧ drag · two fingers"],
  ],
};
const ABOUT = [
  "Press a key to change it: the next one you press takes its place. Each action can have two.",
  "A key that already does something else here moves to what you give it to.",
  "Esc keeps things as they were.",
];

export function controlsTab() {
  const root = el("div", "menu-controls");
  let tab: Tab = "Flight";
  /** The key being asked for. */
  let hears: { id: ActionId; slot: number } | null = null;
  /** Keys that went from one action to another, and the way back. */
  let moved: { text: string; undo: () => void } | null = null;
  let refused = "";
  /** The controller's axis being asked for. */
  let axisAsked: PadAxis | null = null;
  let picked: VrInput | null = null;
  let armed = 0;

  const btn = (label: string, cls: string, act: () => void) =>
    button(label, act, cls);
  const name = (id: ActionId) => ACTIONS.find((a) => a.id === id)!.name;
  /** After a change: what lost a key by it. */
  const changed = (r: { lost: ActionId[]; undo: () => void }) => {
    hears = null;
    refused = "";
    const words = r.lost.map((id) =>
      keysOf(id).length
        ? `${name(id)}: only ${keysOf(id).map(capOf).join(" ")} now`
        : `${name(id)} has no key`,
    );
    moved = words.length ? { text: words.join(" · "), undo: r.undo } : null;
    draw();
  };
  const quiet = () => {
    hearPad(null);
    if (axisAsked) {
      axisAsked = null;
      draw();
    }
    if (!hears) return;
    hears = null;
    refused = "";
    draw();
  };

  // Before anything else hears it: the menu's Escape, the game, a mod.
  let alone = ""; // Shift, Ctrl or Alt gone down: a key by itself if it comes up with none pressed meanwhile
  const take = (e: KeyboardEvent) => {
    if (!hears) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const code = plain(e.code);
    const modifier = /^(Shift|Control|Alt)$/.test(code);
    if (e.type === "keyup") {
      if (modifier && alone === code) give(code);
      return;
    }
    if (e.repeat) return;
    if (modifier) {
      alone = code;
      return;
    }
    alone = "";
    if (code === "Escape") return quiet();
    if (reserved(code) || e.metaKey || (e.altKey && code.startsWith("Digit"))) {
      refused = "That one is taken by the browser or the game";
      return draw();
    }
    give(e.shiftKey ? `Shift+${code}` : code);
  };
  const give = (key: string) => {
    alone = "";
    if (hears) changed(assign(hears.id, hears.slot, key));
  };
  addEventListener("keydown", take, true);
  addEventListener("keyup", take, true);
  addEventListener(
    "pointerdown",
    (e) => {
      if (!(e.target as Element | null)?.closest?.(".menu-controls")) quiet();
    },
    true,
  );

  const row = (id: ActionId) => {
    const r = el("div", "ct-row");
    r.append(el("span", "", name(id)));
    const keys = keysOf(id);
    const at = hears?.id === id ? hears.slot : -1;
    const listen = (slot: number) => () => {
      hears = { id, slot };
      refused = "";
      moved = null;
      draw();
    };
    r.classList.toggle("changed", isChanged(id));
    r.classList.toggle("hears", at >= 0);
    for (let i = 0; i < Math.min(SLOTS, keys.length + 1); i++) {
      if (i === at) r.append(btn("Press a key", "ct-hears", quiet));
      else if (i < keys.length)
        r.append(btn(capOf(keys[i]), "ct-cap", listen(i)));
      else if (!i) r.append(btn("None", "ct-none", listen(0)));
      else {
        const add = btn("+", "ct-add", listen(i));
        add.title = "Another key";
        r.append(add);
      }
    }
    const clears = at >= 0 && at < keys.length;
    const end = clears
      ? btn("✕", "ct-ic", () => changed(clearKey(id, at)))
      : btn("↺", "ct-ic", () => changed(resetKeys(id)));
    end.title = clears ? "Remove this key" : "Default";
    end.setAttribute("aria-label", `${end.title}: ${name(id)}`);
    end.classList.toggle("off", !clears && !isChanged(id));
    // The controller's button, once one has been seen.
    if (padSeen) r.append(padCap(id));
    r.append(end);
    return r;
  };
  let padFor: ActionId | null = null;
  const padCap = (id: ActionId) => {
    const i = buttonOf(id);
    const asking = padFor === id;
    const b = btn(
      asking ? "Press a button" : i === undefined ? "–" : buttonName(i),
      asking ? "ct-hears" : "ct-pad",
      () => {
        if (asking) {
          // Pressed again: no button.
          setButton(id, undefined);
          padFor = null;
          hearPad(null);
          return draw();
        }
        quiet();
        padFor = id;
        hearPad({
          button: (n) => {
            setButton(id, n);
            padFor = null;
            hearPad(null);
            draw();
          },
        });
        draw();
      },
    );
    b.title = "Controller button";
    b.setAttribute("aria-label", `Controller button: ${name(id)}`);
    return b;
  };
  const slider = (
    label: string,
    value: number,
    min: number,
    max: number,
    set: (v: number) => void,
  ) => {
    const r = el("label", "ct-row");
    const s = document.createElement("input");
    s.type = "range";
    s.min = String(min);
    s.max = String(max);
    s.step = String((max - min) / 40);
    s.value = String(value);
    s.oninput = () => set(+s.value);
    r.append(el("span", "", label), s);
    return r;
  };
  const toggle = (label: string, on: boolean, set: (v: boolean) => void) => {
    const r = el("div", "ct-row");
    const b = btn(on ? "On" : "Off", on ? "ct-cap" : "ct-none", () => {
      set(!on);
      draw();
    });
    b.setAttribute("aria-label", `${label}: ${on ? "on" : "off"}`);
    r.append(el("span", "", label), b);
    return r;
  };
  const mouse = () => [
    slider("Mouse sensitivity", look.mouse, 0.2, 3, (v) =>
      setLook({ mouse: v }),
    ),
    toggle("Invert mouse up / down", look.mouseInvert, (v) =>
      setLook({ mouseInvert: v }),
    ),
  ];
  const axisRow = (to: PadAxis) => {
    const r = el("div", "ct-row");
    const a = axisOf(to);
    const asking = axisAsked === to;
    r.append(
      el("span", "", PAD_AXES[to]),
      btn(
        asking ? "Move it" : a ? `Axis ${a.i + 1}` : "None",
        asking ? "ct-hears" : a ? "ct-cap" : "ct-none",
        () => {
          if (asking) {
            setAxis(to, undefined);
            return quiet();
          }
          quiet();
          axisAsked = to;
          hearPad({
            axis: (i) => {
              setAxis(to, { i, invert: a?.invert });
              axisAsked = null;
              hearPad(null);
              draw();
            },
          });
          draw();
        },
      ),
    );
    const inv = btn("Invert", a?.invert ? "ct-cap" : "ct-none", () => {
      if (a) setAxis(to, { i: a.i, invert: !a.invert });
      draw();
    });
    inv.disabled = !a;
    inv.setAttribute("aria-pressed", String(!!a?.invert));
    if (to === "roll") inv.style.visibility = "hidden"; // (its place is kept, to line the rows up)
    r.append(inv);
    return r;
  };
  const controller = () => [
    ...(padSeen
      ? []
      : [el("div", "ct-warn", "Press a button on the controller")]),
    slider("Stick sensitivity", look.stick, 0.2, 3, (v) =>
      setLook({ stick: v }),
    ),
    toggle("Invert view up / down", look.stickInvert, (v) =>
      setLook({ stickInvert: v }),
    ),
    slider("Dead zone", deadZone(), 0, 0.4, setDeadZone),
    ...(Object.keys(PAD_AXES) as PadAxis[]).map(axisRow),
    ...PAD_FIXED.map(fixed),
  ];
  const fixed = ([what, key]: [string, string]) => {
    const r = el("div", "ct-row");
    r.append(el("span", "", what), el("kbd", "", key));
    return r;
  };

  const hand = (side: "left" | "right") => {
    const c = document.createElement("canvas");
    const k = 2;
    c.width = HAND.w * k;
    c.height = HAND.h * k;
    const g = c.getContext("2d")!;
    g.scale(k, k);
    const spots: { id: VrInput; x: number; y: number; w: number; h: number }[] =
      [];
    drawHand(g, side, picked, [], (id, x, y, w, h) => {
      spots.push({ id, x, y, w, h });
      g.beginPath();
      g.roundRect(x, y, w, h, 14);
      g.fillStyle = id === picked ? "#27507e" : "#182334";
      g.fill();
    });
    c.onclick = (e) => {
      const s = HAND.w / c.clientWidth;
      const [x, y] = [e.offsetX * s, e.offsetY * s];
      const to = spots.find(
        (p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h,
      );
      if (!to) return;
      picked = to.id;
      draw();
    };
    return c;
  };
  const choices = (id: VrInput) => {
    const redraw = (f: () => void) => () => {
      f();
      draw();
    };
    const head = el("div", "ct-head");
    const only = onlyMenu(id);
    const back = btn(
      "Default",
      "",
      redraw(() => resetVr(id)),
    );
    back.disabled = !vrChanged(id) || only;
    head.append(el("span", "", inputName(id)), back);
    const grid = el("div", "ct-grid");
    for (const [to, label] of Object.entries(isWay(id) ? VR_AXES : VR_ACTS)) {
      const b = btn(
        label,
        label === doesNow(id) ? "on" : "",
        redraw(() => setVr(id, to)),
      );
      b.disabled = only && to !== "menu";
      grid.append(b);
    }
    if (isWay(id) && way(id).does !== "roll")
      grid.append(
        btn(
          "Invert",
          way(id).inverted ? "on" : "",
          redraw(() => invertVr(id)),
        ),
      );
    const warn = "Only Menu button. Put Menu on another first.";
    return [head, ...(only ? [el("div", "ct-warn", warn)] : []), grid];
  };

  const about = info("controls", "Controls", ABOUT);
  const foot = () => {
    const f = el("div", "ct-foot");
    const sure = performance.now() < armed;
    const all = btn(
      sure ? "Press again to reset" : "Reset all to defaults",
      sure ? "arm" : "",
      () => {
        if (performance.now() < armed) {
          armed = 0;
          hears = moved = picked = null;
          resetAllKeys();
          resetAllVr();
          resetPad();
          setLook({
            mouse: 1,
            mouseInvert: false,
            stick: 1,
            stickInvert: false,
          });
        } else {
          armed = performance.now() + 4_000;
          setTimeout(draw, 4_050);
        }
        draw();
      },
    );
    f.append(all, about.button);
    return f;
  };
  function draw() {
    const tabs = el("div", "seg ct-tabs");
    for (const t of TABS)
      tabs.append(
        btn(t, t === tab ? "on" : "", () => {
          tab = t;
          quiet();
          padFor = null;
          hears = moved = picked = null;
          draw();
        }),
      );
    const all: HTMLElement[] = [tabs];
    if (moved) {
      const { text, undo } = moved;
      const s = el("div", "ct-strip");
      s.append(
        el("span", "", text),
        btn("Undo", "", () => {
          undo();
          moved = null;
          draw();
        }),
      );
      all.push(s);
    }
    if (refused) all.push(el("div", "ct-warn", refused));
    if (tab === "Controller") all.push(...controller());
    else if (tab === "VR controllers") {
      const hands = el("div", "ct-hands");
      hands.append(hand("left"), hand("right"));
      all.push(hands, ...(picked ? choices(picked) : []));
    } else {
      const list = el("div");
      if (tab === "View & map") list.append(...mouse());
      for (const a of ACTIONS)
        if (SETS[a.set] === tab && (a.id !== "read" || story))
          list.append(row(a.id));
      list.append(...(FIXED[tab] ?? []).map(fixed));
      all.push(list);
    }
    root.replaceChildren(...all, foot());
  }
  return {
    root,
    /** Shown for another part of the game: its keys first. */
    open(first: Tab) {
      tab = first;
      hears = moved = picked = null;
      draw();
    },
    /** Hear no key any more: the menu has gone elsewhere. */
    quiet,
  };
}
