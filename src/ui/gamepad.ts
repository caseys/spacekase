/**
 * A game controller outside VR (the browser's Gamepad API): what its buttons and sticks do, as the player has set them
 * (kept in this browser), and reading it each frame. A button asks for an action as a key does (bindings.ts). With a menu,
 * the builder or a card up, the left stick moves a pointer that A presses; R3 has that in flight too.
 *
 * A controller the browser knows ("standard") starts with all of it set; any other (a flight stick, a throttle) with its
 * stick only, and the rest is assigned in the menu's Controls.
 */
import {
  ACTIONS,
  padHeld,
  setOf,
  together,
  type ActionId,
  type KeySet,
} from "./bindings";
import { look, viewStick } from "./keys";

export const PAD_AXES = {
  pitch: "Pitch",
  yaw: "Yaw",
  roll: "Roll",
  lever: "Throttle lever",
  viewX: "View ↔",
  viewY: "View ↕",
} as const;
export type PadAxis = keyof typeof PAD_AXES;
type Layout = "standard" | "other";
interface Axis {
  i: number;
  invert?: boolean;
}
interface Layer {
  buttons: Partial<Record<ActionId, number>>;
  axes: Partial<Record<PadAxis, Axis>>;
}

// ---- What is set ----

// The W3C standard layout: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 L3, 11 R3, 12-15 the cross.
const NAMES = "A B X Y LB RB LT RT Back Start L3 R3 ↑ ↓ ← →".split(" ");
const MENU = 9;
const BACK = 8;
const POINTER = 11;
const ZOOM = [12, 13];
/** Held this long, Back puts the panels away instead. */
const LONG = 600;

const FROM_START: Record<Layout, Layer> = {
  standard: {
    buttons: {
      stage: 0,
      brake: 1,
      sas: 2,
      camera: 3,
      rollLeft: 4,
      rollRight: 5,
      throttleDown: 6,
      throttleUp: 7,
      map: BACK,
      gear: 10,
      warpDown: 14,
      warpUp: 15,
      nextBody: 5,
      target: 3,
      jump: 0,
      pack: 1,
      grab: 2,
      board: 3,
      leanLeft: 4,
      leanRight: 5,
      down: 6,
      up: 7,
      lamp: 10,
      buildMap: BACK,
      gizmo: 2,
      symmetry: 3,
      turnLeft: 4,
      turnRight: 5,
      focus: 10,
      siteTurnBack: 4,
      siteTurn: 5,
      siteDoors: 3,
      siteRemove: BACK,
    },
    axes: {
      yaw: { i: 0 },
      pitch: { i: 1 },
      viewX: { i: 2 },
      viewY: { i: 3 },
    },
  },
  other: { buttons: {}, axes: { roll: { i: 0 }, pitch: { i: 1 } } },
};

const STORE = "spacecase.pad";
interface Own {
  dead: number;
  layouts: Partial<Record<Layout, Layer>>;
}
const own: Own = { dead: 0.12, layouts: {} };
try {
  Object.assign(own, JSON.parse(localStorage.getItem(STORE) ?? "{}"));
  // (roll is never turned round: what was kept of that is dropped)
  for (const layer of Object.values(own.layouts))
    delete layer.axes.roll?.invert;
} catch {
  /* as from the start */
}
function keep() {
  try {
    localStorage.setItem(STORE, JSON.stringify(own));
  } catch {
    /* private mode */
  }
}
/** The layout of the controller last touched: the one the menu shows and changes. */
let layout: Layout = "standard";
/** One has been seen this visit. */
export let padSeen = false;
const setFor = (l: Layout) => own.layouts[l] ?? FROM_START[l];
function mine(): Layer {
  return (own.layouts[layout] ??= structuredClone(FROM_START[layout]));
}

export const buttonName = (i: number) =>
  layout === "standard" ? (NAMES[i] ?? `B${i}`) : `B${i + 1}`;
export const buttonOf = (id: ActionId): number | undefined =>
  setFor(layout).buttons[id];
/** A button for it, taken from whatever it would clash with; undefined: none. */
export function setButton(id: ActionId, i: number | undefined) {
  const { buttons } = mine();
  if (i === undefined) delete buttons[id];
  else {
    for (const a of ACTIONS)
      if (a.id !== id && buttons[a.id] === i && together(a.id, id))
        delete buttons[a.id];
    buttons[id] = i;
  }
  keep();
}
/** The buttons that are always this, whatever is set. */
export const PAD_FIXED: [string, string][] = [
  ["Menu · back out", "Start · B in menus"],
  ["Pointer on / off", "R3"],
  ["Zoom", "↑ ↓"],
  ["Hide panels", "Hold Back"],
];
export const axisOf = (name: PadAxis): Axis | undefined =>
  setFor(layout).axes[name];
export function setAxis(name: PadAxis, to: Axis | undefined) {
  const { axes } = mine();
  if (to) axes[name] = to;
  else delete axes[name];
  keep();
}
export const deadZone = () => own.dead;
export function setDeadZone(v: number) {
  own.dead = v;
  keep();
}
export function resetPad() {
  own.layouts = {};
  own.dead = 0.12;
  keep();
}

/** The next button pressed, or the next axis moved, goes to this (the menu, asking for one). */
let hears: { button?: (i: number) => void; axis?: (i: number) => void } | null =
  null;
export const hearPad = (to: typeof hears) => (hears = to);

// ---- Reading it ----

/** As the sticks are held, -1..1, signed as the keys are (pitch: forward is 1). lever: 0..1, null when there is none or it hasn't moved. */
export const padSticks = {
  pitch: 0,
  yaw: 0,
  roll: 0,
  moveX: 0,
  moveY: 0,
  lever: null as number | null,
  standard: true,
};

export interface PadHost {
  /** Whose actions count just now, the first having the last word. */
  sets(): KeySet[];
  /** A menu, the builder or a card is up: the stick is a pointer. */
  pointing(): boolean;
  hidePanels(): void;
}
let host: PadHost;
let wasDown: boolean[] = [];
let restAxes: number[] = [];
let leverAt: number | null = null;
let backAt = 0;
let toggled = false;
/** What each button held down asked for, to let go of it. */
const asked = new Map<number, ActionId>();

const dead = (v: number) =>
  Math.abs(v) < own.dead
    ? 0
    : (Math.sign(v) * (Math.abs(v) - own.dead)) / (1 - own.dead);

function key(type: "keydown" | "keyup", code: string) {
  return new KeyboardEvent(type, {
    code,
    key: code,
    bubbles: true,
    cancelable: true,
  });
}
const send = (e: KeyboardEvent) => document.body.dispatchEvent(e);

function actionFor(i: number): ActionId | null {
  const { buttons } = setFor(layout);
  for (const s of host.sets())
    for (const a of ACTIONS)
      if (buttons[a.id] === i && setOf(a.id) === s) return a.id;
  return null;
}
function press(i: number) {
  const id = actionFor(i);
  if (!id) return;
  asked.set(i, id);
  if (ACTIONS.find((a) => a.id === id)!.held) padHeld.set(id, 1);
  send(Object.assign(key("keydown", ""), { pad: id }));
}
function release(i: number) {
  const id = asked.get(i);
  if (!id) return;
  asked.delete(i);
  padHeld.delete(id);
  send(Object.assign(key("keyup", ""), { pad: id }));
}

// ---- The pointer ----

let ring: HTMLElement | null = null;
const at = { x: 0, y: 0 };
let pressed: Element | null = null;
let shown = false;

function showRing(on: boolean) {
  if (on === shown) return;
  shown = on;
  if (!ring) {
    ring = document.createElement("div");
    ring.id = "pad-pointer";
    ring.dataset.shot = ""; // (not slid away with the panels)
    ring.style.cssText =
      "position:fixed;width:22px;height:22px;margin:-11px 0 0 -11px;border:2px solid #fff;border-radius:50%;" +
      "box-shadow:0 0 0 2px rgba(0,0,0,.6),inset 0 0 0 2px rgba(0,0,0,.6);pointer-events:none;z-index:2147483647";
    at.x = innerWidth / 2;
    at.y = innerHeight / 2;
    document.body.append(ring);
  }
  ring.hidden = !on;
}
const under = () => document.elementFromPoint(at.x, at.y) ?? document.body;
function pointer(type: string, to: Element, buttons: number, button = 0) {
  to.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      clientX: at.x,
      clientY: at.y,
      button,
      buttons,
    }),
  );
}
function movePointer(dx: number, dy: number, dt: number) {
  if (dx || dy) {
    const speed = 900 * look.stick * dt;
    at.x = Math.max(0, Math.min(innerWidth - 1, at.x + dx * speed));
    at.y = Math.max(0, Math.min(innerHeight - 1, at.y + dy * speed));
    pointer("pointermove", pressed ?? under(), pressed ? 1 : 0, -1);
    if (pressed instanceof HTMLInputElement && pressed.type === "range")
      slide(pressed);
  }
  ring!.style.left = `${at.x}px`;
  ring!.style.top = `${at.y}px`;
}
/** A slider and a list don't answer to made-up events: they are set. */
function slide(el: HTMLInputElement) {
  const b = el.getBoundingClientRect();
  const min = +(el.min || 0);
  const max = +(el.max || 100);
  const share = Math.max(0, Math.min(1, (at.x - b.left) / b.width));
  el.value = String(min + share * (max - min));
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
function click(on: boolean) {
  if (on) {
    pressed = under();
    pointer("pointerdown", pressed, 1);
    if (pressed instanceof HTMLInputElement) {
      if (pressed.type === "range") slide(pressed);
      else pressed.focus();
    }
    return;
  }
  if (!pressed) return;
  const from = pressed;
  pressed = null;
  const to = under();
  pointer("pointerup", to, 0);
  if (from instanceof HTMLInputElement && from.type === "range")
    from.dispatchEvent(new Event("change", { bubbles: true }));
  if (from instanceof HTMLSelectElement) {
    from.selectedIndex = (from.selectedIndex + 1) % from.options.length;
    from.dispatchEvent(new Event("input", { bubbles: true }));
    from.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (from === to || from.contains(to)) (from as HTMLElement).click?.();
}
/** ↑ ↓ : the list under the pointer scrolls; over the view, it zooms. */
function zoom(dir: number, dt: number) {
  const el = shown ? under() : document.querySelector("canvas")!;
  for (let p: Element | null = el; p; p = p.parentElement)
    if (
      p.scrollHeight > p.clientHeight + 1 &&
      /auto|scroll/.test(getComputedStyle(p).overflowY)
    )
      return p.scrollBy(0, dir * 700 * dt);
  el.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      clientX: at.x,
      clientY: at.y,
      deltaY: dir * 800 * dt,
    }),
  );
}

// ---- Each frame ----

function frame(dt: number) {
  const pads = navigator.getGamepads().filter((p) => !!p);
  const buttons: boolean[] = [];
  const values: number[] = [];
  for (const p of pads) {
    p.buttons.forEach((b, i) => {
      buttons[i] ||= b.pressed || b.value > 0.15;
      values[i] = Math.max(values[i] ?? 0, b.value);
    });
    if (
      p.buttons.some((b) => b.pressed) ||
      p.axes.some((a) => Math.abs(a) > 0.5)
    )
      layout = p.mapping === "standard" ? "standard" : "other";
  }
  padSeen ||= !!pads.length;
  // The sticks: the furthest pushed of the controllers of the layout in use.
  const axes: number[] = [];
  for (const p of pads)
    if ((p.mapping === "standard") === (layout === "standard"))
      p.axes.forEach((v, i) => {
        if (Math.abs(v) > Math.abs(axes[i] ?? 0)) axes[i] = v;
        else axes[i] ??= v;
      });
  if (hears) return listen(buttons, axes);
  restAxes = [];
  const pointing = host.pointing() || toggled;
  showRing(pointing && !!pads.length);
  const set = setFor(layout);
  const read = (name: PadAxis) => {
    const a = set.axes[name];
    return a ? dead(axes[a.i] ?? 0) * (a.invert ? -1 : 1) : 0;
  };
  // A stick pushed forward or left reads -1: forward and left are the keys that count as 1.
  const x = read("yaw");
  const y = read("pitch");
  const rocket = { pitch: -y, yaw: -x, roll: read("roll") };
  padSticks.standard = layout === "standard";
  Object.assign(
    padSticks,
    pointing
      ? { pitch: 0, yaw: 0, roll: 0, moveX: 0, moveY: 0 }
      : { ...rocket, moveX: x, moveY: -y },
  );
  viewStick.x = read("viewX");
  viewStick.y = read("viewY");
  const lever = set.axes.lever;
  const raw =
    lever && axes[lever.i] !== undefined
      ? (1 - axes[lever.i] * (lever.invert ? -1 : 1)) / 2
      : null;
  padSticks.lever =
    raw !== null && leverAt !== null && Math.abs(raw - leverAt) > 0.004
      ? raw
      : null;
  if (raw === null || leverAt === null || padSticks.lever !== null)
    leverAt = raw;

  for (let i = 0; i < buttons.length; i++) {
    const down = !!buttons[i];
    const changed = down !== !!wasDown[i];
    if (ZOOM.includes(i) && down && layout === "standard") {
      zoom(i === ZOOM[0] ? -1 : 1, dt);
      continue;
    }
    if (changed) button(i, down, pointing);
    else if (down) {
      const id = asked.get(i);
      if (id && padHeld.has(id)) padHeld.set(id, values[i]);
      if (i === BACK && backAt && performance.now() - backAt > LONG) {
        backAt = 0;
        host.hidePanels();
      }
    }
  }
  wasDown = buttons;
  if (pointing && shown) movePointer(x, y, dt);
}
function button(i: number, down: boolean, pointing: boolean) {
  const std = layout === "standard";
  if (std && i === MENU) {
    if (down) send(key("keydown", "Escape"));
  } else if (std && i === POINTER) {
    if (down) toggled = !toggled;
  } else if (std && pointing && i === 0) click(down);
  else if (std && pointing && i === 1) {
    if (down) send(key("keydown", "Escape"));
  } else if (std && pointing && toggled && i === 2) {
    if (down) pointer("contextmenu", under(), 0, 2);
  } else if (std && i === BACK) {
    // Short: what it is set to, as it is let go. Long: the panels.
    if (down) backAt = performance.now();
    else if (backAt) {
      backAt = 0;
      press(i);
      release(i);
    }
  } else if (down) press(i);
  else release(i);
}
/** The menu is asking for a button or an axis. */
function listen(buttons: boolean[], axes: number[]) {
  const i = buttons.findIndex((b, k) => b && !wasDown[k]);
  wasDown = buttons;
  if (!restAxes.length) restAxes = [...axes];
  const moved = axes.findIndex(
    (v, k) => Math.abs(v - (restAxes[k] ?? v)) > 0.6,
  );
  if (i >= 0 && hears?.button) hears.button(i);
  else if (moved >= 0 && hears?.axis) hears.axis(moved);
}

/** Read it each frame, from when one is first pressed. */
export function startPad(h: PadHost) {
  host = h;
  if (!navigator.getGamepads) return;
  let running = false;
  let last = 0;
  const run = (now: number) => {
    frame(Math.min(0.05, (now - last) / 1000));
    last = now;
    running = navigator.getGamepads().some((p) => !!p);
    if (running) requestAnimationFrame(run);
    else {
      frame(0); // lets go of everything
      wasDown = [];
    }
  };
  addEventListener("gamepadconnected", () => {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(run);
  });
}
