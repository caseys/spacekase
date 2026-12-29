/**
 * Where the names stand on the map. Each has a box behind it, and no two boxes overlap: the ones that matter most take their
 * places first, close to what they name; the others go round them, further out if need be, with a thin line back to their spot.
 * What there is no room for at all isn't written, if it is of little weight. Nothing jumps: a name keeps its place until
 * another is clearly better, and slides there.
 */
import { columnWidth } from "../ui/column";
import { burnShape } from "./nodePanel";

/** A mark on the map with a name to it (frameHud.ts, marker). */
export interface Label {
  el: HTMLElement;
  cls: string;
  /** Its spot on the screen, px. */
  x: number;
  y: number;
  /** What it says and how it looks: its size is measured again when that changes. */
  is: string;
  /** The middle of the orbit it is on: its name stands on the outside. */
  around?: [number, number] | null;
}
/** Left, top, right, bottom, px. */
type Box = [number, number, number, number];

interface Known {
  is: string;
  /** Its name where the style puts it, and its mark, from its spot. */
  text: Box;
  pin: Box | null;
  /** The way and the distance it has now (see SLOTS). */
  slot: number;
  /** From where the style puts it: as it is drawn, and as last written. */
  x: number;
  y: number;
  put: string;
  crowded: boolean;
  fade: string;
  line: SVGLineElement | null;
  /** The last frame it was there. */
  frame: number;
}
const known = new WeakMap<HTMLElement, Known>();

/** What matters most, by its class: the first that fits. */
const WEIGHTS: [RegExp, number][] = [
  [/ hit/, 100],
  [/ tgt/, 95],
  [/ apsis (plan|torn)/, 90],
  [/ apsis enc/, 85],
  [/ ca ghost/, 65],
  [/ ca/, 75],
  [/ pnode/, 60],
  [/ apsis/, 80],
  [/ site on/, 56],
  [/ site city/, 15],
  [/ (ship|site) other/, 20],
  [/ ship/, 50],
  [/ job/, 48],
  [/ site/, 45],
  [/ body.* moon/, 40],
  [/ body/, 55],
];
/** From here on a name is always written, room or not. */
const MUST = 56;
function weightOf({ el, cls }: Label): number {
  const w = WEIGHTS.find(([of]) => of.test(cls))?.[1] ?? 0;
  if (cls.includes(" behind")) return w / 10;
  // (a world that is only just coming into view, or going)
  const shown = el.style.getPropertyValue("--shown");
  return shown && +shown < 0.4 && w < 90 ? 5 : w;
}

/** px from the spot to the box, and the ways round it, tried in the order of what they cost. */
const GAPS = [9, 22, 38, 58, 82, 110, 142];
const WAYS = 16;
/** From here on a line leads back to the spot. */
const LINE = 14;
interface Slot {
  gap: number;
  /** Off the way it would rather stand, radians. */
  turn: number;
  cost: number;
}
/** Slot 0: where the style puts it. */
const SLOTS: Slot[] = [{ gap: 0, turn: 0, cost: 0 }];
for (const gap of GAPS)
  for (let i = 0; i < WAYS; i++) {
    const k = i > WAYS / 2 ? i - WAYS : i;
    SLOTS.push({
      gap,
      turn: (k * 2 * Math.PI) / WAYS,
      cost: gap + 2.5 * Math.abs(k),
    });
  }
SLOTS.sort((a, b) => a.cost - b.cost);
/** How much better another place has to be than the one it has. */
const KEEP = 14;

function look({ el, x, y, is }: Label, frame: number): Known | null {
  const was = known.get(el);
  // (Figures are all as wide as each other: one that runs isn't measured each frame.)
  const size = is.replace(/\d/g, "0");
  if (was?.is === size) return was;
  const box = (e: Element, dx = 0, dy = 0): Box => {
    const r = e.getBoundingClientRect();
    return [
      r.left - x - dx,
      r.top - y - dy,
      r.right - x - dx,
      r.bottom - y - dy,
    ];
  };
  const words = el.querySelector("span");
  if (!words) return null;
  const [px, py] = was?.put ? was.put.split(" ").map(parseFloat) : [0, 0];
  const text = box(words, px, py);
  if (text[2] <= text[0]) return null; // (not shown)
  const i = el.querySelector("i, svg");
  const pin = i && box(i);
  const k: Known = {
    ...(was ?? {
      slot: 0,
      x: 0,
      y: 0,
      put: "",
      crowded: false,
      fade: "",
      line: null,
      frame: frame - 2,
    }),
    is: size,
    text,
    pin: pin && pin[2] > pin[0] ? pin : null,
  };
  known.set(el, k);
  return k;
}

const moved = (b: Box, x: number, y: number): Box => [
  b[0] + x,
  b[1] + y,
  b[2] + x,
  b[3] + y,
];
const meet = (a: Box, b: Box, room: number) =>
  a[0] < b[2] + room &&
  a[2] > b[0] - room &&
  a[1] < b[3] + room &&
  a[3] > b[1] - room;
const inBox = (x: number, y: number, b: Box) =>
  x > b[0] && x < b[2] && y > b[1] && y < b[3];

type Line = [x0: number, y0: number, x1: number, y1: number];
/** Whether a line passes through a box: what is left of it between the box's sides. */
function through([x0, y0, x1, y1]: Line, b: Box): boolean {
  let from = 0;
  let to = 1;
  for (const [p, d, lo, hi] of [
    [x0, x1 - x0, b[0], b[2]],
    [y0, y1 - y0, b[1], b[3]],
  ]) {
    if (Math.abs(d) < 1e-6) {
      if (p <= lo || p >= hi) return false;
      continue;
    }
    const [s, e] = [(lo - p) / d, (hi - p) / d];
    from = Math.max(from, Math.min(s, e));
    to = Math.min(to, Math.max(s, e));
  }
  return from < to;
}
function crossing(a: Line, b: Line): boolean {
  const side = (l: Line, x: number, y: number) =>
    (l[2] - l[0]) * (y - l[1]) - (l[3] - l[1]) * (x - l[0]);
  return (
    side(a, b[0], b[1]) * side(a, b[2], b[3]) < 0 &&
    side(b, a[0], a[1]) * side(b, a[2], a[3]) < 0
  );
}
/** From a spot to the nearest edge of a box. */
const lineTo = (x: number, y: number, b: Box): Line => [
  x,
  y,
  Math.max(b[0], Math.min(b[2], x)),
  Math.max(b[1], Math.min(b[3], y)),
];
const lengthOf = (l: Line) => Math.hypot(l[2] - l[0], l[3] - l[1]);

/** Which way from its spot a name would rather stand. */
function wayOf({ x, y, around }: Label, text: Box): number {
  if (around && Math.hypot(x - around[0], y - around[1]) > 1)
    return Math.atan2(y - around[1], x - around[0]);
  return text[1] + text[3] > 4 ? Math.PI / 2 : -Math.PI / 2;
}
function boxAt(l: Label, k: Known, way: number, slot: number): Box {
  if (!slot) return moved(k.text, l.x, l.y);
  const s = SLOTS[slot];
  const [cx, cy] = [Math.cos(way + s.turn), Math.sin(way + s.turn)];
  const w = (k.text[2] - k.text[0]) / 2;
  const h = (k.text[3] - k.text[1]) / 2;
  // (as far out as its box reaches that way)
  const d =
    s.gap +
    Math.min(
      w / Math.max(1e-6, Math.abs(cx)),
      h / Math.max(1e-6, Math.abs(cy)),
    );
  const [x, y] = [l.x + cx * d, l.y + cy * d];
  return [x - w, y - h, x + w, y + h];
}

/** What is taken so far this frame. */
let boxes: Box[] = [];
let lines: Line[] = [];
let pins: Box[] = [];
/** (A line may pass between a burn's handles, as a name can be of a spot among them.) */
let handles: Box[] = [];
/** What there is of the map beside the column. */
let view: Box = [0, 0, 0, 0];
function free(l: Label, b: Box, held: boolean): boolean {
  const room = held ? 0 : 3;
  // On the screen, if its spot is.
  if (
    inBox(l.x, l.y, view) &&
    (b[0] < view[0] || b[1] < 0 || b[2] > view[2] || b[3] > view[3])
  )
    return false;
  if (boxes.some((o) => meet(b, o, room))) return false;
  if (handles.some((o) => meet(b, o, room))) return false;
  if (pins.some((o) => meet(b, o, held ? -1 : 1))) return false;
  if (lines.some((o) => through(o, b))) return false;
  const line = lineTo(l.x, l.y, b);
  return (
    lengthOf(line) < LINE ||
    (!boxes.some((o) => !inBox(l.x, l.y, o) && through(line, o)) &&
      !lines.some((o) => crossing(line, o)) &&
      // (a mark on the same spot is in nobody's way)
      !pins.some((o) => !inBox(l.x, l.y, o) && through(line, o)))
  );
}
/** The best place there is: -1 if there is none. */
function pick(l: Label, k: Known, way: number, fresh: boolean): number {
  const first = l.around ? 1 : 0; // (the style knows nothing of the orbit)
  const has = !fresh && !k.crowded && k.slot >= first ? k.slot : -1;
  const keeps = has >= 0 && free(l, boxAt(l, k, way, has), true);
  for (let i = first; i < SLOTS.length; i++) {
    if (keeps && SLOTS[i].cost > SLOTS[has].cost - KEEP) return has;
    if (free(l, boxAt(l, k, way, i), false)) return i;
  }
  return -1;
}

/** 0..1, how much of a mark is left by a burn's handles. */
function clear(box: Box): number {
  let d = Infinity;
  for (const [x, y] of burnShape)
    d = Math.min(
      d,
      Math.hypot(
        Math.max(box[0] - x, 0, x - box[2]),
        Math.max(box[1] - y, 0, y - box[3]),
      ),
    );
  return Math.max(0.08, Math.min(1, (d - 10) / 24));
}

const SVG = "http://www.w3.org/2000/svg";
let linesEl: SVGSVGElement | null = null;
let drawn = new Set<SVGLineElement>();
let frame = 0;
let last = 0;

/** px round a point of a burn's handles that is theirs. */
const HANDLE = 14;
/** Half the size of the arrowhead that is the ship flown. */
const SHIP = 10;
/** ms: a name slides to a new place in about three of these. */
const SLIDE = 70;

/** Each frame of the map, once the marks and the burn's handles have their places. ship: where the one flown is; into: what the marks are in. */
export function placeLabels(
  marks: Label[],
  ship: [number, number] | null,
  into: HTMLElement,
  now: number,
) {
  frame++;
  const dt = now - last;
  last = now;
  if (!linesEl) {
    linesEl = document.createElementNS(SVG, "svg");
    linesEl.setAttribute("class", "leads");
    into.prepend(linesEl);
  }
  // All that is measured first, then all that is written.
  const all: { l: Label; k: Known; w: number }[] = [];
  for (const l of marks) {
    const k = look(l, frame);
    if (k) all.push({ l, k, w: weightOf(l) });
  }
  all.sort((a, b) => b.w - a.w); // (those alike stay in the order they came in)
  handles = burnShape.map(([x, y]) => [
    x - HANDLE,
    y - HANDLE,
    x + HANDLE,
    y + HANDLE,
  ]);
  boxes = [];
  lines = [];
  pins = [];
  view = [columnWidth(), 0, innerWidth, innerHeight];
  for (const { l, k } of all) if (k.pin) pins.push(moved(k.pin, l.x, l.y));
  if (ship) pins.push(moved([-SHIP, -SHIP, SHIP, SHIP], ship[0], ship[1]));
  const lit = new Set<SVGLineElement>();
  for (const { l, k, w } of all) {
    const fresh = k.frame !== frame - 1;
    k.frame = frame;
    const way = wayOf(l, k.text);
    const found = pick(l, k, way, fresh);
    const crowded = found < 0 && w < MUST;
    if (crowded !== k.crowded) {
      k.crowded = crowded;
      l.el.toggleAttribute("data-crowded", crowded);
    }
    if (found >= 0) k.slot = found;
    else if (!crowded) k.slot = l.around ? 1 : 0;
    const to = boxAt(l, k, way, k.slot);
    if (!crowded) {
      boxes.push(to);
      const line = lineTo(l.x, l.y, to);
      if (lengthOf(line) >= LINE) lines.push(line);
    }
    const [dx, dy] = [to[0] - l.x - k.text[0], to[1] - l.y - k.text[1]];
    const part = fresh ? 1 : 1 - Math.exp(-dt / SLIDE);
    k.x += (dx - k.x) * part;
    k.y += (dy - k.y) * part;
    write(l, k, crowded, lit);
  }
  for (const el of drawn) if (!lit.has(el)) el.style.display = "none";
  drawn = lit;
}

function write(l: Label, k: Known, crowded: boolean, lit: Set<SVGLineElement>) {
  // To half a pixel, and only what changed: every write is a layout.
  const [x, y] = [Math.round(k.x * 2) / 2, Math.round(k.y * 2) / 2];
  const put = `${x}px ${y}px`;
  if (put !== k.put) l.el.style.setProperty("--aside", (k.put = put));
  const left = k.pin ? clear(moved(k.pin, l.x, l.y)) : 1;
  const fade = left < 1 ? left.toFixed(2) : "";
  if (fade !== k.fade) l.el.style.setProperty("--pin", (k.fade = fade));
  const line = lineTo(l.x, l.y, moved(k.text, l.x + x, l.y + y));
  if (crowded || lengthOf(line) < LINE) return;
  if (!k.line) {
    k.line = document.createElementNS(SVG, "line");
    linesEl!.append(k.line);
  }
  lit.add(k.line);
  const { style } = k.line;
  style.display = "";
  style.stroke = getComputedStyle(l.el).color;
  style.opacity = l.cls.includes(" behind") ? "0.25" : "";
  ["x1", "y1", "x2", "y2"].forEach((a, i) =>
    k.line!.setAttribute(a, line[i].toFixed(1)),
  );
}
