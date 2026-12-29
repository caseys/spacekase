import { FONT } from "./vrPanel";
import { keepVr, vrPrefs } from "./vrPrefs";

/**
 * What the buttons and sticks of the controllers do, as the player has set them (kept in this browser), and the picture of
 * a pair of them that shows it, on the page and in the headset alike. The trigger and the grip are always what they are:
 * without them the menu that changes the rest could not be worked. In the builder and the map the controllers have jobs of
 * those rooms' own.
 */
export type Side = "left" | "right";
/** What a button can do, with its name. */
export const VR_ACTS = {
  menu: "Menu",
  inOut: "Cockpit in/out",
  action: "Action",
  run: "Run",
  recenter: "Recenter",
  map: "Map",
  sas: "SAS",
  rcs: "RCS",
  shift: "RCS moves / jetpack",
  gear: "Landing gear",
  lights: "Lights",
  brake: "Brake",
  full: "Full throttle",
  cut: "Cut throttle",
  none: "Nothing",
} as const;
export type VrAct = keyof typeof VR_ACTS;
/** What a way of a stick can do. On foot, throttle and yaw walk, and roll turns. */
export const VR_AXES = {
  throttle: "Throttle",
  yaw: "Yaw",
  pitch: "Pitch",
  roll: "Roll",
} as const;
export type VrAxis = keyof typeof VR_AXES;
export type Part = "trigger" | "grip" | "stick" | "lower" | "upper";

const BUTTONS = {
  leftUpper: ["Y", "Y button", "menu"],
  leftLower: ["X", "X button", "shift"],
  leftStick: ["Press", "Left stick press", "run"],
  rightUpper: ["B", "B button", "inOut"],
  rightLower: ["A", "A button", "action"],
  rightStick: ["Press", "Right stick press", "none"],
} as const satisfies Record<string, readonly [string, string, VrAct]>;
const WAYS = {
  leftY: ["↕", "Left stick ↕", "throttle"],
  leftX: ["↔", "Left stick ↔", "yaw"],
  rightY: ["↕", "Right stick ↕", "pitch"],
  rightX: ["↔", "Right stick ↔", "roll"],
} as const satisfies Record<string, readonly [string, string, VrAxis]>;
export type VrButton = keyof typeof BUTTONS;
type VrWay = keyof typeof WAYS;
export type VrInput = VrButton | VrWay;
const buttons = Object.keys(BUTTONS) as VrButton[];
const ways = Object.keys(WAYS) as VrWay[];
export const isWay = (id: VrInput): id is VrWay => id in WAYS;
export const inputName = (id: VrInput) =>
  isWay(id) ? WAYS[id][1] : BUTTONS[id][1];
export const sideOf = (id: VrInput): Side =>
  id.startsWith("left") ? "left" : "right";
const partOf = (id: VrInput): Part =>
  id.endsWith("Upper") ? "upper" : id.endsWith("Lower") ? "lower" : "stick";

// ---- What is set ----

const STORE = "spacecase.vrButtons";
/** To be raised whenever what the controllers do from the start changes: what was set for an older layout is thrown away. */
const LAYOUT = 4;
type Own = Partial<Record<VrInput, string>>;
let own: Own | null = null;
function mine(): Own {
  if (own) return own;
  own = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Own & {
      layout?: number;
    };
    if (saved.layout !== LAYOUT) {
      if (vrPrefs.swap) keepVr({ swap: false });
      keep({});
      return own;
    }
    for (const id of buttons)
      if (saved[id] && saved[id] in VR_ACTS) own[id] = saved[id];
    // The sticks only all together: each has its own, or some would be lost.
    const all = ways.map((id) => saved[id] ?? "");
    const of = new Set(all.map((v) => v.replace("-", "")));
    if (of.size === ways.length && [...of].every((v) => v in VR_AXES))
      // (roll is never turned round: what was kept of that is dropped)
      ways.forEach(
        (id, i) => (own![id] = all[i] === "-roll" ? "roll" : all[i]),
      );
  } catch {
    /* as from the start */
  }
  if (!buttons.some((id) => act(id) === "menu")) delete own.leftUpper;
  return own;
}
function keep(next: Own) {
  for (const id of buttons) if (next[id] === BUTTONS[id][2]) delete next[id];
  if (ways.every((id) => (next[id] ?? WAYS[id][2]) === WAYS[id][2]))
    for (const id of ways) delete next[id];
  own = next;
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...next, layout: LAYOUT }));
  } catch {
    /* private mode */
  }
}
/** What this button does. */
export const act = (id: VrButton) => (mine()[id] ?? BUTTONS[id][2]) as VrAct;
/** The sticks as they are set, the other way about for "Swap sticks". */
const mirrored = (id: VrWay) =>
  (vrPrefs.swap
    ? id.replace(/^left|^right/, (s) => (s === "left" ? "right" : "left"))
    : id) as VrWay;
const wayNow = (id: VrWay) => mine()[mirrored(id)] ?? WAYS[mirrored(id)][2];
/** What this way of a stick does, and whether turned round. */
export const way = (id: VrWay) => {
  const v = wayNow(id);
  return { does: v.replace("-", "") as VrAxis, inverted: v.startsWith("-") };
};
export const vrChanged = (id: VrInput) =>
  isWay(id) ? wayNow(id) !== WAYS[id][2] : id in mine();
export const anyVrChanged = () =>
  vrPrefs.swap || Object.keys(mine()).length > 0;
export const doesNow = (id: VrInput) =>
  isWay(id)
    ? VR_AXES[way(id).does]
    : pullsCord(id)
      ? `${VR_ACTS.sas} / parachute` // (on foot and over an open menu it is still the menu's)
      : VR_ACTS[act(id)];
/** Y, left as it comes ("menu"), is SAS in a ship and the parachute's while they are outside one. */
export const pullsCord = (id: VrButton) =>
  id === "leftUpper" && act(id) === "menu";
/** The one button that opens the menu has to stay that. */
export const onlyMenu = (id: VrInput) =>
  !isWay(id) &&
  act(id) === "menu" &&
  buttons.filter((b) => act(b) === "menu").length === 1;

const putWay = (id: VrWay, v: string) => {
  const next: Own = { ...mine() };
  for (const w of ways) next[w] = mine()[w] ?? WAYS[w][2];
  next[mirrored(id)] = v;
  return next;
};
/** Give a button or a stick's way something to do; ways change places, so that none is lost. */
export function setVr(id: VrInput, to: string) {
  if (!isWay(id)) {
    if (!onlyMenu(id) || to === "menu") keep({ ...mine(), [id]: to });
    return;
  }
  const was = wayNow(id);
  const now = ways.find((w) => way(w).does === to)!;
  if (now === id) return;
  const next = putWay(id, wayNow(now));
  next[mirrored(now)] = was;
  keep(next);
}
export function invertVr(id: VrWay) {
  const { does, inverted } = way(id);
  keep(putWay(id, inverted ? does : `-${does}`));
}
export function resetVr(id: VrInput) {
  if (!isWay(id)) return setVr(id, BUTTONS[id][2]);
  setVr(id, WAYS[id][2]);
  if (way(id).inverted) invertVr(id);
}
export function resetAllVr() {
  if (vrPrefs.swap) keepVr({ swap: false });
  keep({});
}
/** The button that does this, as it is called in a hint ("": none does). */
export function buttonFor(a: VrAct): string {
  const id = buttons.find((b) => act(b) === a);
  if (!id) return "";
  return id.endsWith("Stick")
    ? `${sideOf(id) === "left" ? "Left" : "Right"} stick in`
    : BUTTONS[id][0];
}
export interface Sticks {
  pitch: number;
  yaw: number;
  roll: number;
  throttle: number;
  side: number;
  turn: number;
  brake: number;
  lift: number;
  run: number;
  jump: number;
}
/** What a stick held at x (right), y (down) asks for, into `out`: as the keys do. */
export function steers(out: Sticks, side: Side, x: number, y: number) {
  for (const [id, v] of [
    [`${side}X`, x],
    [`${side}Y`, -y],
  ] as [VrWay, number][]) {
    const { does, inverted } = way(id);
    const p = inverted ? -v : v;
    if (does === "throttle" || does === "pitch") out[does] = p;
    else {
      out[does] = -p;
      if (does === "yaw") out.side = p;
      else out.turn = -p;
    }
  }
}

// ---- The picture ----

/** The right hand's, in 240 × 340; the left is its mirror image. In the order they are painted. */
const SHAPE: [Part | "body" | "face" | "cap" | "system", string][] = [
  [
    "trigger",
    "M84 100C56 96 30 108 24 130C20 144 26 157 38 162C46 165 52 160 52 152C52 140 61 134 76 138L104 148L106 112Z",
  ],
  [
    "body",
    "M46 98C42 62 80 30 132 27C180 25 213 46 213 76C213 102 199 118 183 130C172 140 170 154 176 172L213 286C221 309 210 326 189 331C168 336 151 326 144 307L103 196C96 178 88 164 74 148C58 132 48 118 46 98Z",
  ],
  ["face", "M51 88.5A80 48 -9 1 0 209 63.5A80 48 -9 1 0 51 88.5Z"],
  ["grip", "M117 202.8A17 37 -20 1 0 149 191.2A17 37 -20 1 0 117 202.8Z"],
  [
    "stick",
    "M135.4 77.8A31 20 -9 1 0 196.6 68.2A31 20 -9 1 0 135.4 77.8ZM156 58L158 72C162 76 170 76 174 71L173 56Z",
  ],
  [
    "cap",
    "M140.3 57.8A24 15 -9 1 0 187.7 50.2A24 15 -9 1 0 140.3 57.8ZM149.2 55.3A15 9 -9 1 0 178.8 50.7A15 9 -9 1 0 149.2 55.3Z",
  ],
  ["lower", "M93.2 97.3A15 11 -9 1 0 122.8 92.7A15 11 -9 1 0 93.2 97.3Z"],
  ["upper", "M69.2 72.3A15 11 -9 1 0 98.8 67.7A15 11 -9 1 0 69.2 72.3Z"],
  ["system", "M135.1 110.6A10 7 -9 1 0 154.9 107.4A10 7 -9 1 0 135.1 110.6Z"],
];
const FILL: Record<(typeof SHAPE)[number][0], string> = {
  body: "#2b3f5c",
  face: "#3b547a",
  trigger: "#58749e",
  grip: "#58749e",
  stick: "#121c2b",
  cap: "#1b2940",
  lower: "#121c2b",
  upper: "#121c2b",
  system: "#2f4463",
};
/** Where the line to its label begins, and where the letters stand. */
const ANCHOR: Record<Part, [number, number]> = {
  trigger: [34, 143],
  grip: [133, 197],
  stick: [188, 54],
  upper: [83, 60],
  lower: [118, 100],
};
const LETTER = { upper: [84, 70], lower: [108, 95] } as const;
/** Where a line to a part's name begins, on a controller drawn there as drawController draws it. */
export function partAt(
  side: Side,
  part: Part,
  x: number,
  y: number,
  size: number,
): [number, number] {
  const [ax, ay] = ANCHOR[part];
  return [x + (side === "left" ? 240 - ax : ax) * size, y + ay * size];
}
/** Which of a controller's parts are pressed just now. */
export function pressedOn(pad?: Gamepad | null): Part[] {
  const at: [Part, number][] = [
    ["trigger", 0],
    ["grip", 1],
    ["stick", 3],
    ["lower", 4],
    ["upper", 5],
  ];
  const bent = Math.hypot(...(pad?.axes ?? []).slice(0, 4)) > 0.3;
  return at
    .filter(([p, i]) => pad?.buttons[i]?.pressed || (p === "stick" && bent))
    .map(([p]) => p);
}

type G = CanvasRenderingContext2D;
function words(
  g: G,
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  bold = false,
  align: CanvasTextAlign = "left",
  wide = Infinity,
) {
  const font = (z: number) => `${bold ? 700 : 400} ${z}px ${FONT}`;
  g.font = font(size);
  const w = g.measureText(s).width;
  if (w > wide) g.font = font((size * wide) / w);
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillText(s, x, y);
}
/** One controller, its corner at x, y. on: the input being changed. pressed: parts lit green, as many as there are. */
export function drawController(
  g: G,
  side: Side,
  x: number,
  y: number,
  size: number,
  on: VrInput | null,
  pressed: Part[] = [],
) {
  const left = side === "left";
  const chosen = on && sideOf(on) === side ? partOf(on) : null;
  g.save();
  g.translate(x + (left ? 240 * size : 0), y);
  g.scale(left ? -size : size, size);
  g.lineJoin = "round";
  for (const [id, d] of SHAPE) {
    const p = id === "cap" ? "stick" : id;
    const path = new Path2D(d);
    const down = (pressed as string[]).includes(p);
    const lit = p === chosen;
    g.fillStyle = down ? "#6be38f" : lit ? "#59d2ff" : FILL[id];
    g.strokeStyle =
      down || lit
        ? "#ffffff"
        : id === "system"
          ? "#5d6f8c"
          : id === "body"
            ? "#8a9bb5"
            : "#a9bcda";
    g.lineWidth = id === "system" ? 1.5 : lit ? 3 : 2.2;
    g.fill(path);
    g.stroke(path);
  }
  g.restore();
  for (const p of ["upper", "lower"] as const) {
    const [ax, ay] = LETTER[p];
    const lit = p === chosen || pressed.includes(p);
    words(
      g,
      BUTTONS[`${side}${p === "upper" ? "Upper" : "Lower"}`][0],
      x + (left ? 240 - ax : ax) * size,
      y + (ay + 1) * size,
      15 * size,
      lit ? "#05080b" : "#e6efff",
      true,
      "center",
    );
  }
}
function lock(g: G, x: number, y: number) {
  g.strokeStyle = "#8a9bb5";
  g.lineWidth = 3;
  g.beginPath();
  g.rect(x, y - 2, 20, 16);
  g.moveTo(x + 4, y - 2);
  g.lineTo(x + 4, y - 8);
  g.arc(x + 10, y - 8, 6, Math.PI, 0);
  g.lineTo(x + 16, y - 2);
  g.stroke();
}
/** Said of what does nothing just now. */
export const NONE = "—";
/** How big one hand with its labels is. */
export const HAND = { w: 570, h: 592 };
const ROW = 84;
/**
 * One hand with a label for everything on it, its corner at the origin. label: draws the plate of one that can be changed
 * and makes it a button.
 */
export function drawHand(
  g: G,
  side: Side,
  on: VrInput | null,
  pressed: Part[],
  label: (id: VrInput, x: number, y: number, w: number, h: number) => void,
  /** What each does just now, where that is known (vrGuide.ts): then nothing tells what can be changed. */
  says?: (id: VrInput | "trigger" | "grip") => string,
) {
  const left = side === "left";
  const x0 = left ? 0 : 270;
  const cx = left ? 330 : 0;
  const cy = 130;
  const at = ([x, y]: readonly [number, number]): [number, number] => [
    cx + (left ? 240 - x : x),
    cy + y,
  ];
  drawController(g, side, cx, cy, 1, on, pressed);
  const edge = left ? 300 : 270;
  const bend = left ? 318 : 252;
  const line = (points: [number, number][], lit: boolean) => {
    g.beginPath();
    for (const p of points) g.lineTo(...p);
    g.strokeStyle = lit ? "#59d2ff" : "#56708f";
    g.lineWidth = lit ? 4 : 2.5;
    g.stroke();
  };
  const dot = (x: number, y: number, r: number, color: string) => {
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fillStyle = color;
    g.fill();
  };
  const rows: [Part, VrInput | null][] = [
    ["trigger", null],
    ["upper", `${side}Upper`],
    ["stick", `${side}Y`],
    ["stick", `${side}X`],
    ["stick", `${side}Stick`],
    ["lower", `${side}Lower`],
    ["grip", null],
  ];
  rows.forEach(([part, id], i) => {
    const y = i * ROW + 4;
    const mid = y + 36;
    const lit = !!on && sideOf(on) === side && partOf(on) === part;
    const from = at(ANCHOR[part]);
    if (part !== "stick") {
      const via: [number, number][] =
        part === "trigger"
          ? [[from[0], mid]]
          : part === "upper"
            ? [[at([106, 0])[0], mid]]
            : part === "lower"
              ? [[at([228, 0])[0], cy + 200]]
              : [];
      line([from, ...via, [bend, mid], [edge, mid]], lit);
      dot(...from, lit ? 7 : 4, lit ? "#59d2ff" : "#56708f");
    } else if (i === 3) {
      line([from, [bend, mid]], lit);
      const [top, foot] = [2 * ROW + 14, 4 * ROW + 66];
      line(
        [
          [edge, top],
          [bend, top],
          [bend, foot],
          [edge, foot],
        ],
        lit,
      );
      dot(...from, 4, lit ? "#59d2ff" : "#56708f");
    }
    if (!id) {
      g.beginPath();
      g.roundRect(x0, y, 300, 72, 14);
      if (says) {
        g.fillStyle = "rgba(14,24,38,0.6)";
        g.fill();
      }
      g.strokeStyle = "#2a3b52";
      g.lineWidth = 2;
      g.stroke();
      const [name, usual] =
        part === "trigger"
          ? ["Trigger", "Point · press"]
          : ["Grip", "Take hold"];
      const does = says?.(part === "trigger" ? part : "grip") ?? usual;
      if (!says) lock(g, x0 + 262, mid);
      words(g, name, x0 + 18, y + 25, 24, "#8a9bb5");
      const ink = says && does !== NONE ? "#e6efff" : "#8a9bb5";
      words(g, does, x0 + 18, y + 52, 28, ink, !!says, "left", 270);
      return;
    }
    label(id, x0, y, 300, 72);
    const [mark] = isWay(id) ? WAYS[id] : BUTTONS[id];
    const wide = mark === "Press" ? 80 : 42;
    g.beginPath();
    g.roundRect(x0 + 12, mid - 21, wide, 42, 21);
    g.fillStyle = "#31476a";
    g.fill();
    words(
      g,
      mark,
      x0 + 12 + wide / 2,
      mid + 2,
      wide > 42 ? 22 : 28,
      "#e6efff",
      true,
      "center",
    );
    const tx = x0 + wide + 24;
    const does = says?.(id) ?? doesNow(id);
    // (on foot and outside, the button that jumps is held for the jump, not to recenter)
    const jumps = !!says && does === "Jump";
    const small =
      (!jumps && holdNote(id)) ||
      (!says && isWay(id) && way(id).inverted && "inverted");
    const changed = !says && vrChanged(id);
    words(
      g,
      does,
      tx,
      y + (small ? 27 : 37),
      30,
      does === VR_ACTS.none || does === NONE ? "#56657c" : "#e6efff",
      true,
      "left",
      x0 + (changed ? 266 : 288) - tx,
    );
    if (small)
      words(g, small, tx, y + 55, 20, isWay(id) ? "#ffd04a" : "#8a9bb5");
    if (changed) dot(x0 + 282, y + 18, 8, "#ffb347");
  });
}
/** X or A held puts them in the middle, unless it is held for something else. */
export const holds = (id: VrButton) => act(id) !== "brake";
export const holdNote = (id: VrInput) =>
  !isWay(id) && id.endsWith("Lower") && holds(id) ? "hold: recenter" : "";
