import { cap, inTip, whenBound, type ActionId } from "./bindings";
import { outOfSight } from "./column";
import { fmtClock, fmtDist, putU } from "./hud";
import type { Navball } from "../render/navball";
import type { SasMode } from "../sim/protocol";
import type { WayIn } from "../terrain/sites";
import { CONDITIONS } from "../sim/weather";
import { DV_COLORS, DV_ICONS, ROCKET } from "./icons";

/** A plane low, slow and not climbing: how fast to come in, and how hard its wheels may meet the ground (m/s). */
export function landingAsks(
  d: Pick<NavData, "radar" | "verticalSpeed" | "surfaceSpeed"> & {
    plane: Pick<NonNullable<NavData["plane"]>, "rolls" | "land"> | null;
  },
) {
  const land =
    !d.plane || d.plane.rolls || d.radar === null || d.radar > 300
      ? null
      : d.plane.land;
  return land && d.verticalSpeed < 2 && d.surfaceSpeed < 2 * land.speed
    ? { speed: land.speed, sink: Math.floor(land.sink * 10) / 10 }
    : null;
}
/** The way in to the nearest runway in words: how far, which way to turn, how far to come down. "": there is none to tell of. */
export function runwaySays(d: NavData): string[] {
  const w = d.plane?.rolls || !d.plane ? null : d.plane.runway;
  if (!w) return [];
  if (w.away <= 0 && w.turn === null) return ["beside"];
  const far = w.away > 0 ? fmtDist(w.away) : "below";
  if (w.turn === null) return [far, "turn in later"];
  const deg = Math.round(Math.abs(w.turn));
  return [
    far,
    deg < 1 ? "ahead" : w.turn < 0 ? `◀ ${deg}°` : `${deg}° ▶`,
    ...(w.down === null
      ? []
      : [
          w.down
            ? `${w.down > 0 ? "▼" : "▲"}\u00a0${fmtDist(Math.abs(w.down)).replace(" ", "\u00a0")}`
            : "on\u00a0path",
        ]),
  ];
}
export interface NavData {
  speedMode: "surface" | "orbit" | "target";
  /** Speed against that of sound, where it is worth showing; else null. */
  mach: number | null;
  surfaceSpeed: number;
  orbitSpeed: number;
  /** A targeted ship near by: speed against it, how much higher it is than you, how far, and s until you are closest (null: moving apart). */
  aimed?: {
    speed: number;
    above: number;
    distance: number;
    closest: number | null;
  } | null;
  verticalSpeed: number;
  altitude: number;
  radar: number | null;
  throttle: number;
  q: number | null;
  heat: { frac: number; temp: number; limit: number };
  stress: number; // side load / limit
  rough: number; // m/s
  weather: 0 | 1 | 2 | null; // which of CONDITIONS; null: no air
  map: boolean; // the map is open
  sas: SasMode;
  noHolds?: readonly SasMode[]; // what the ship's computers can't hold
  hasNode: boolean;
  hasTarget: boolean; // SAS maneuver / target have something to point at
  hold: number | null; // altitude hold: climb rate asked for, null = off
  holdRate: number; // the rate in the box, used when it's switched on
  /** Where SAS is turning the nose: heading, pitch and how far off it is, degrees. */
  aim: { hdg: number; pit: number; off: number } | null;
  gear: boolean | null;
  /** Things that fold or open, of a sort: any of them open or none; null: the ship has none. */
  panels: boolean | null;
  antennas: boolean | null;
  doors: boolean | null;
  /** The ground map is open. */ ground: boolean;
  /** Parachutes: false while there is one to open; null: none. An open one can't be shut, so it is never on. */
  chutes: false | null;
  rcs: boolean | null;
  lights: boolean | null; // floodlights on/off; null = craft has none
  /** On wheels, with the controls driving it: how near it is to tipping over, 0..1, and backing up or parked. Null: not driving. */
  drive: {
    tip: number;
    reverse: boolean;
    parked: boolean;
    brake: boolean;
  } | null;
  /** A plane: on its wheels or not, its brake held, and how near to stalling, 0..1. Null: no wings. */
  plane: {
    rolls: boolean;
    brake: boolean;
    stall: number;
    land: { speed: number; sink: number } | null;
    runway: WayIn | null;
  } | null;
  /** Its airbrakes are told to be out. Null: it has none. */
  airbrake: boolean | null;
  gforce: number; // felt acceleration, g (thrust, drag, ground: not gravity)
}
/** What the SAS menu offers: the sim's modes, and altitude hold (nose up, throttle worked for you). */
export type SasPick = SasMode | "altitude";
/** What the ship menu switches. */
export type ShipPick =
  | "rcs"
  | "gear"
  | "lights"
  | "panels"
  | "antennas"
  | "doors"
  | "chutes"
  | "ground";
export interface NavActions {
  setThrottle(f: number): void;
  toggleThrottle(): void;
  /** The brake pedal, held or let go. */
  brake(on: boolean): void;
  setSas(m: SasPick): void;
  setHoldRate(v: number): void;
  toggleShip(what: ShipPick): void;
  toggleSpeedMode(): void;
}

const NS = "http://www.w3.org/2000/svg";
const Q_MAX = 40000;
// Throttle arc hugs the left of the ball; angles are clockwise from 12 o'clock.
const A0 = 236;
const A1 = 324;
const CX = 88;
const CY = 88;
const R = 84;

const nf = new Intl.NumberFormat("en-US");
const fmtSpeed = (v: number) =>
  Math.abs(v) < 0.05
    ? "0.0"
    : Math.abs(v) < 100
      ? v.toFixed(1)
      : nf.format(Math.round(v));
const fmtQ = (p: number) =>
  p < 10000 ? `${(p / 1000).toFixed(2)}` : `${(p / 1000).toFixed(1)}`;
const pt = (deg: number): [number, number] => {
  const r = (deg * Math.PI) / 180;
  return [CX + R * Math.sin(r), CY - R * Math.cos(r)];
};
/** Split "12.34 km" into number and unit so both readouts can share one big number style. */
const splitUnit = (s: string): [string, string] => {
  const i = s.lastIndexOf(" ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
};

// Icons: 24x24 grid, 1.8 round strokes, currentColor.
const ico = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  sas: ico(
    '<circle cx="12" cy="12" r="5.5"/><path d="M2 12h4.5M17.5 12H22M12 2v2.5"/><circle cx="12" cy="12" r=".6" fill="currentColor"/>',
  ),
  stability: ico(
    '<circle cx="12" cy="12" r="6"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>',
  ),
  node: ico(
    '<circle cx="6.5" cy="17.5" r="3"/><path d="M9 15L19 5M12.5 5H19v6.5"/>',
  ),
  body: ico(
    '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3"/>',
  ),
  // A ship level between two marks over the ground; and one with its sideways motion pushed back from both sides.
  hold: ico(
    '<path d="M12 4.5l3.6 8.5H8.4z" fill="currentColor"/><path d="M1.8 9.5h4M18.2 9.5h4M12 15.8v1.8M4 21h16"/>',
  ),
  orbit: ico(
    '<ellipse cx="12" cy="12" rx="10" ry="5.5" transform="rotate(-25 12 12)"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  ),
  // A wing from the side, its flap up in the wind.
  airbrake: ico('<path d="M2.5 17h19M8 17l7-9.5M2.5 12H8M2.5 7.5h7"/>'),
  // The way up to orbit: straight, then ever further over.
  climb: ico('<path d="M5 21C5 11 10 6 20 6"/><path d="M15.5 2 20 6l-4.5 4"/>'),
  brake: ico(
    '<path d="M12 4.5l3.6 8.5H8.4z" fill="currentColor"/><path d="M1.5 9.5H6M4 7.3l2.2 2.2L4 11.7M22.5 9.5H18M20 7.3l-2.2 2.2 2.2 2.2M12 15.8v1.8M4 21h16"/>',
  ),
  plane: ico(
    '<path d="M12 2.5l1.6 3v4.2l8.4 4.1v2.2l-8.4-2.1v4.2l2.6 1.8v1.6L12 20.4l-4.2 1.1v-1.6l2.6-1.8v-4.2L2 16v-2.2l8.4-4.1V5.5z" fill="currentColor"/>',
  ),
  rcs: ico(
    '<rect x="9" y="9" width="6" height="6" rx="1"/><path d="M12 7V2.5M10 4.5l2-2 2 2M12 17v4.5M10 19.5l2 2 2-2M7 12H2.5M4.5 10l-2 2 2 2M17 12h4.5M19.5 10l2 2-2 2"/>',
  ),
  gear: ico(
    '<path d="M12 3v10M12 7.5L6.5 13"/><circle cx="12" cy="17.5" r="3.5"/><circle cx="12" cy="17.5" r=".8" fill="currentColor"/>',
  ),
  chute: ico('<path d="M3 11a9 8 0 0 1 18 0zM3 11l9 10 9-10M9 11l3 10 3-10"/>'),
  panels: ico(
    '<path d="M2.5 7h7v10h-7zM14.5 7h7v10h-7zM9.5 12h5M6 7v10M2.5 12h7M18 7v10M14.5 12h7"/>',
  ),
  ship: ico(ROCKET),
  ground: ico('<path d="m8 3 4 8 5-5 5 15H2z"/>'),
  antennas: ico(
    '<path d="M4 8.5a8.13 8.13 0 0 0 11.5 11.5zM9.75 14.25 15 9M8 17.5 5.5 21.5h7L11 19.3"/><circle cx="16" cy="8" r="1.3" fill="currentColor"/><path d="M15 3a6 6 0 0 1 6 6"/>',
  ),
  doors: ico(
    '<path d="M4 12v6.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V12M4 12 2.5 4.5 9 7.5M20 12l1.5-7.5L15 7.5M9 16v-4.5h6V16z"/>',
  ),
  lights: ico(
    '<path d="M9 18h6M10 21h4M12 2.5a6 6 0 0 0-3.6 10.8c.4.3.6.7.6 1.2V15h6v-.5c0-.5.2-.9.6-1.2A6 6 0 0 0 12 2.5z"/>',
  ),
  aero: ico(
    '<path d="M3 8.5h10.5a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17.5h7"/>',
  ),
};

/** SAS modes in menu order (two columns): pairs share a row, ones that can be disabled come last, Fly level very last. 'target' (an attitude dragged by hand) isn't listed: it shows as Hold direction. */
const SAS_MODES: Partial<
  Record<SasPick, { icon: string; name: string; key?: ActionId; col?: string }>
> = {
  off: { icon: ICONS.sas, name: "SAS off", key: "sas" },
  stability: {
    icon: ICONS.stability,
    name: "Hold direction",
    key: "stability",
  },
  prograde: {
    icon: DV_ICONS.pg,
    name: "Prograde",
    key: "prograde",
    col: DV_COLORS.pg,
  },
  retrograde: {
    icon: DV_ICONS.rg,
    name: "Retrograde",
    key: "retrograde",
    col: DV_COLORS.pg,
  },
  radialout: {
    icon: DV_ICONS.ro,
    name: "Radial out (up)",
    key: "radialout",
    col: DV_COLORS.ro,
  },
  radialin: {
    icon: DV_ICONS.ri,
    name: "Radial in (down)",
    key: "radialin",
    col: DV_COLORS.ro,
  },
  normal: {
    icon: DV_ICONS.nm,
    name: "Normal",
    key: "normal",
    col: DV_COLORS.nm,
  },
  antinormal: {
    icon: DV_ICONS.an,
    name: "Anti-normal",
    key: "antinormal",
    col: DV_COLORS.nm,
  },
  altitude: {
    icon: ICONS.hold,
    name: "Hold altitude",
    key: "altitude",
    col: "var(--green)",
  },
  detranslate: {
    icon: ICONS.brake,
    name: "Detranslate",
    key: "detranslate",
    col: "var(--green)",
  },
  maneuver: { icon: ICONS.node, name: "Maneuver node", key: "maneuver" },
  body: { icon: ICONS.body, name: "Target", key: "body" },
  climb: { icon: ICONS.climb, name: "Climb", col: "var(--green)" },
  plane: { icon: ICONS.plane, name: "Fly level", key: "plane" },
};
const SAS_LIST = Object.keys(SAS_MODES) as SasPick[];

/** The key on a line of a menu. */
const showsKey = (line: HTMLElement, id?: ActionId) =>
  whenBound(() => {
    line.querySelector("kbd")!.textContent = id ? cap(id) : "";
  });

/** The ship menu, in its order (two columns). What is on also has a button outside the menu, in the same order. */
const SHIP_PARTS: Record<
  ShipPick,
  {
    icon: string;
    name: string;
    key?: ActionId;
    tip?: () => string;
    cls?: string;
  }
> = {
  rcs: {
    icon: ICONS.rcs,
    name: "RCS",
    key: "rcs",
    tip: () =>
      `RCS thrusters${inTip("rcs")} · move: ${cap("rcsForward")}/${cap("rcsBack")} forward-back, ${cap("rcsUp")}/${cap("rcsDown")} up-down, ${cap("rcsLeft")}/${cap("rcsRight")} sideways`,
  },
  gear: { icon: ICONS.gear, name: "Landing gear", key: "gear" },
  lights: { icon: ICONS.lights, name: "Lights", key: "lights", cls: "lamp" },
  panels: { icon: ICONS.panels, name: "Solar panels", key: "panels" },
  antennas: { icon: ICONS.antennas, name: "Antennas" },
  doors: { icon: ICONS.doors, name: "Cargo doors" },
  chutes: { icon: ICONS.chute, name: "Open parachutes" },
  ground: { icon: ICONS.ground, name: "Ground map", key: "ground" },
};
const SHIP_LIST = Object.keys(SHIP_PARTS) as ShipPick[];
/** How long a button switched off by touch stays where it was, ms. */
const LINGER = 1000;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  html?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}
/** Says that a button opens a list above it. */
const MENU_ARROW = `<svg class="nc-more" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6.5 5 3.5 8 6.5"/></svg>`;
function ibtn(icon: string, title: string, cls = ""): HTMLButtonElement {
  const b = el("button", `nc-btn ${cls}`.trim(), icon);
  b.dataset.tip = title;
  b.setAttribute("aria-label", title); // styled instant tooltip (CSS)
  return b;
}
export class NavCluster {
  readonly root: HTMLElement;
  private cache = new Map<string, string | number | boolean | null>();

  private speedHead: HTMLButtonElement;
  private speedLbl: HTMLElement;
  private speedVal: HTMLElement;
  private speedUnit: HTMLElement;
  private altUnit: HTMLElement;
  private vsVal: HTMLElement;
  private altVal: HTMLElement;
  private radarRow: HTMLElement;
  private landRow: HTMLElement;
  private landVal: HTMLElement;
  private wayRow: HTMLElement;
  private wayVal: HTMLElement;
  private radarVal: HTMLElement;
  private altLbl!: HTMLElement;
  private vsLbl!: HTMLElement;
  private radarLbl!: HTMLElement;

  private thrFill: SVGPathElement;
  private thrPct: HTMLElement;
  private gVal: HTMLElement;
  private gFill: SVGPathElement;
  private gLbl: SVGTextElement;
  readonly pedal: HTMLButtonElement;
  /** A plane's folding wheels: down or up, said, and a press folds them. */
  private gearTag: HTMLButtonElement;
  /** The airbrakes in the air, where the ball has no pedal. */
  private airBtn: HTMLButtonElement;
  /** Opens the orbit's other figures, in the column (app/leftColumn.ts). */
  readonly orbitBtn: HTMLButtonElement;
  /** Speed, height and what goes with them. */
  readonly readouts: HTMLElement;
  private stalls = false;
  private thrHit: SVGPathElement;
  /** Throttle handle: a knob on the arc at the current setting, with a big invisible grab circle. */
  private thrKnob!: SVGCircleElement;
  private thrKnobHit!: SVGCircleElement;
  private qBox: HTMLElement;
  private heatBox!: HTMLElement;
  private rightPanel!: HTMLElement;
  /** The Q / heat gauges, for a host panel to show; aeroActive: whether they're relevant now. */
  get aeroPanel() {
    return this.rightPanel;
  }
  aeroActive = false;
  heatFrac = 0;
  /** While the air matters (moving through it, heating), and a while after (ms timestamps): aeroActive. */
  private qUntil = 0;
  private heatUntil = 0;
  private stressUntil = 0;
  private stressBox!: HTMLElement;
  private stressVal!: HTMLElement;
  private stressBar!: HTMLElement;
  private stressFill!: HTMLElement;
  private gforceVal!: HTMLElement;
  private gforceBar!: HTMLElement;
  private gforceFill!: HTMLElement;
  private windVal!: HTMLElement;
  private windFill!: HTMLElement;
  private skyVal!: HTMLElement;
  private skyBar!: HTMLElement;
  private skyFill!: HTMLElement;
  private qVal: HTMLElement;
  private qBar: HTMLElement;
  private qFill: HTMLElement;
  private heatVal: HTMLElement;
  private heatBar: HTMLElement;
  private heatFill: HTMLElement;
  private sasBtn: HTMLButtonElement;
  private sasMenu: HTMLElement;
  private rateRow!: HTMLElement;
  private aimOut!: HTMLElement;
  private holdBox: HTMLInputElement;
  private modeBtns = new Map<SasPick, HTMLButtonElement>();
  /** The ship menu's entries, and the buttons beside it for what is on. */
  private shipItems = new Map<ShipPick, HTMLButtonElement>();
  private shipBtns = new Map<ShipPick, HTMLButtonElement>();
  /** Just switched off: its button stays, dimmed, so that the next one doesn't slide under the pointer. */
  private lingers = new Set<ShipPick>();
  /** Switched off with its own button: as that goes, the ship button flashes, to show where it went. */
  private clickedOff = new Set<ShipPick>();
  private shipBtn: HTMLButtonElement;
  private dragging = false;

  constructor(
    navball: Navball,
    readonly actions: NavActions,
  ) {
    const root = (this.root = el("div"));
    root.id = "navCluster";

    // ---- speed / altitude panel: two equal primaries, one slim secondary row
    const left = (this.readouts = el("div", "nc-panel nc-speed"));
    this.speedHead = el(
      "button",
      "nc-speedhead",
      '<span class="l"></span><svg viewBox="0 0 8 8"><path d="M1 3l3-2 3 2M1 5l3 2 3-2" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
    );
    this.speedHead.dataset.tip = "Switch surface / orbit speed";
    this.speedLbl = this.speedHead.querySelector<HTMLElement>(".l")!;
    this.speedHead.addEventListener("click", () =>
      this.actions.toggleSpeedMode(),
    );
    const bigCell = (
      lblNode: HTMLElement,
      val: HTMLElement,
      unit: HTMLElement,
    ) => {
      const c = el("div", "nc-cell");
      const v = el("div", "nc-big");
      v.append(val, unit);
      c.append(lblNode, v);
      return c;
    };
    this.speedVal = el("span");
    this.speedUnit = el("span", "nc-unit", "m/s");
    this.altVal = el("span");
    this.altUnit = el("span", "nc-unit", "m");
    const altHead = (this.altLbl = el("div", "nc-lbl nc-althead", "Altitude"));
    this.vsLbl = el("span", "nc-lbl", "Vert");
    this.radarLbl = el("span", "nc-lbl", "Radar");
    this.vsVal = el("span", "nc-num nc-vs");
    this.radarVal = el("span", "nc-num");
    const vsCell = el("div", "nc-sub");
    vsCell.append(this.vsLbl, this.vsVal);
    this.radarRow = el("div", "nc-sub nc-radar off");
    this.radarRow.append(this.radarLbl, this.radarVal);
    this.landVal = el("span", "nc-num");
    this.landRow = el("div", "nc-sub nc-land");
    this.landRow.hidden = true;
    this.landRow.append(el("span", "nc-lbl", "Land"), this.landVal);
    this.wayVal = el("span", "nc-num");
    this.wayRow = el("div", "nc-sub nc-land nc-way");
    this.wayRow.hidden = true;
    this.wayRow.title =
      "The nearest runway: how far its near end is, how far to turn to line up with it, and how far to come down (▼) or up (▲) for a gentle way in";
    this.wayRow.append(el("span", "nc-lbl", "Runway"), this.wayVal);
    left.append(
      bigCell(this.speedHead, this.speedVal, this.speedUnit),
      bigCell(altHead, this.altVal, this.altUnit),
      vsCell,
      this.radarRow,
      this.wayRow,
      this.landRow,
    );

    // ---- ball + throttle arc
    const ball = el("div", "nc-ball");
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 176 176");
    const [x0, y0] = pt(A0);
    const [x1, y1] = pt(A1);
    const d = `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    // The G meter's, on the other side: the same turned round.
    const [gx0, gy0] = pt(360 - A0);
    const [gx1, gy1] = pt(360 - A1);
    const dG = `M${gx0.toFixed(2)} ${gy0.toFixed(2)}A${R} ${R} 0 0 0 ${gx1.toFixed(2)} ${gy1.toFixed(2)}`;
    const mkPath = (
      cls: string,
      w: number,
      extra: Record<string, string> = {},
      line = d,
    ) => {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", line);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke-width", String(w));
      p.setAttribute("class", cls);
      p.setAttribute("pathLength", "100");
      for (const k in extra) p.setAttribute(k, extra[k]);
      svg.appendChild(p);
      return p;
    };
    mkPath("nc-thr-track nc-thr", 8, { "stroke-linecap": "round" });
    mkPath("nc-thr-track", 8, { "stroke-linecap": "round" }, dG);
    this.gFill = mkPath(
      "nc-g-fill",
      4.5,
      { "stroke-linecap": "round", "stroke-dasharray": "0 100" },
      dG,
    );
    this.gLbl = document.createElementNS(NS, "text");
    this.gLbl.setAttribute("class", "nc-tip-lbl");
    this.gLbl.setAttribute("x", "159");
    this.gLbl.setAttribute("y", "26");
    this.gLbl.textContent = "TIP";
    svg.appendChild(this.gLbl);
    this.thrFill = mkPath("nc-thr", 4.5, {
      stroke: "#ffb347",
      "stroke-linecap": "round",
      "stroke-dasharray": "0 100",
    });
    this.thrHit = mkPath("nc-thr-hit nc-thr", 24);
    const circ = (cls: string, r: number) => {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("class", cls);
      c.setAttribute("r", String(r));
      svg.appendChild(c);
      return c;
    };
    this.thrKnob = circ("nc-thr-knob nc-thr", 7.5);
    this.thrKnobHit = circ("nc-thr-knobhit nc-thr", 24);
    this.placeKnob(0);
    ball.appendChild(svg);
    this.thrPct = el("span", "nc-num", "0%");
    const pctBox = el("div", "nc-thr-pct");
    pctBox.append(el("span", "nc-lbl", "THR"), this.thrPct);
    // Tap it for full or zero throttle.
    pctBox.classList.add("tap");
    pctBox.setAttribute("role", "button");
    pctBox.setAttribute("aria-label", "Throttle: full or zero");
    pctBox.title = "Throttle: click for full or zero (Z / X)";
    pctBox.addEventListener("pointerdown", (e) => e.stopPropagation());
    pctBox.addEventListener("click", () => this.actions.toggleThrottle());
    ball.appendChild(pctBox);
    // G-force readout, bottom-right of the ball (mirrors THR on the left); just an indicator.
    this.gVal = el("span", "nc-num", "1.0");
    const gBox = el("div", "nc-thr-pct nc-g");
    gBox.title =
      "G-force felt aboard. The arc: 0 to 10 g, or on wheels, how near you are to tipping over";
    gBox.append(el("span", "nc-lbl", "G"), this.gVal);
    ball.appendChild(gBox);
    this.pedal = el("button", "nc-pedal", "Brake");
    whenBound(() => {
      this.pedal.title = `Brake, and airbrakes; on wheels, hold it once stopped to back up${inTip("brake")}`;
    });
    const press = (on: boolean) => (e: Event) => {
      e.stopPropagation();
      this.pedal.classList.toggle("down", on);
      this.actions.brake(on);
    };
    this.airBtn = ibtn(ICONS.airbrake, "Airbrakes", "nc-air");
    this.airBtn.hidden = true;
    this.airBtn.dataset.name = "Airbrake";
    for (const b of [this.pedal, this.airBtn])
      for (const ev of [
        "pointerup",
        "pointercancel",
        "lostpointercapture",
      ] as const)
        b.addEventListener(ev, press(false));
    for (const b of [this.pedal, this.airBtn])
      b.addEventListener("pointerdown", (e) => {
        try {
          b.setPointerCapture(e.pointerId);
        } catch {
          /* gone already */
        }
        press(true)(e);
        e.preventDefault();
      });
    ball.appendChild(this.pedal);
    this.gearTag = el("button", "nc-gear", "");
    this.gearTag.hidden = true;
    whenBound(() => {
      this.gearTag.title = `Landing gear${inTip("gear")}`;
    });
    this.gearTag.addEventListener("click", () => {
      this.gearTag.blur();
      this.actions.toggleShip("gear");
    });
    ball.appendChild(this.gearTag);
    this.ballHost = ball;
    navball.mountIn(ball);
    this.bindThrottle(svg);

    // ---- aero panel: two slim bars (auto-hide)
    const right = el("div", "nc-panel nc-aero");
    const gauge = (cls: string, name: string, title: string) => {
      const box = el("div", cls);
      box.title = title;
      const val = el("span", "nc-num");
      const bar = el("div", "nc-bar ok");
      const fill = el("i");
      bar.append(fill, el("div", "nc-ticks"));
      box.append(el("span", "nc-lbl", name), bar, val);
      return { box, val, bar, fill };
    };
    const qg = gauge("nc-gauge off", "Q", "Dynamic pressure (0 to 40 kPa)");
    const hg = gauge("nc-gauge", "Heat", "Skin temperature / limit");
    this.qBox = qg.box;
    this.qVal = qg.val;
    this.qBar = qg.bar;
    this.qFill = qg.fill;
    this.heatBox = hg.box;
    this.heatVal = hg.val;
    this.heatVal.classList.add("nc-heatval");
    this.heatBar = hg.bar;
    this.heatFill = hg.fill;
    const sg = gauge(
      "nc-gauge",
      "Stress",
      "Aerodynamic side load (turning off the airflow at speed) / airframe limit: full breaks the rocket",
    );
    this.stressBox = sg.box;
    this.stressVal = sg.val;
    this.stressBar = sg.bar;
    this.stressFill = sg.fill;
    const wg = gauge(
      "nc-gauge",
      "Gusts",
      "How rough the air is here. It is roughest near the ground on some days, and high up where the fast winds are",
    );
    this.windVal = wg.val;
    this.windFill = wg.fill;
    const sky = gauge(
      "nc-gauge",
      "Weather",
      "Rain and snow bring stronger gusts and wet ground, where wheels hold less: a little at advisory, more at poor",
    );
    this.skyVal = sky.val;
    this.skyBar = sky.bar;
    this.skyFill = sky.fill;
    const gg = gauge(
      "nc-gauge",
      "G",
      "The push felt aboard: thrust, drag, the ground (full at 10 g)",
    );
    this.gforceVal = gg.val;
    this.gforceBar = gg.bar;
    this.gforceFill = gg.fill;
    right.append(
      this.qBox,
      wg.box,
      sky.box,
      this.heatBox,
      this.stressBox,
      gg.box,
    );
    this.rightPanel = right;

    // The aero gauges live on the Air tab of the Environment card (main hands `aeroPanel` to it).
    const col = el("div", "nc-col");
    // ---- icon controls, above the speed panel: SAS with what its mode asks for, the ship, and what is on
    const ctl = (this.controls = el("div", "nc-ctl"));
    col.append(ctl, left);

    // SAS: one button showing the mode in use; it opens the list of modes above it.
    this.sasBtn = ibtn(ICONS.sas + MENU_ARROW, "SAS", "mode");
    whenBound(() => {
      this.sasBtn.title = `SAS: what the nose holds${inTip("sas")}`;
    });
    this.sasBtn.setAttribute("aria-haspopup", "menu");
    this.sasBtn.dataset.hint = "sas";
    this.sasBtn.dataset.name = "SAS"; // (a phone writes it on the button: dock.css)
    this.sasMenu = el("div", "nc-pop nc-sasmenu");
    this.sasMenu.setAttribute("role", "menu");
    for (const m of SAS_LIST) {
      const { icon, name, key, col } = SAS_MODES[m]!;
      const b = el(
        "button",
        "nc-item",
        `${icon}<span>${name}</span><kbd></kbd>`,
      );
      showsKey(b, key);
      b.setAttribute("role", "menuitemradio");
      b.dataset.hint = `sas-${m}`;
      if (col) b.style.setProperty("--ic", col);
      b.addEventListener("click", () => {
        this.actions.setSas(m);
        sas.open(false);
      });
      this.modeBtns.set(m, b);
      this.sasMenu.appendChild(b);
    }
    const sas = this.popUp(this.sasBtn, this.sasMenu);

    const shipBtn = (this.shipBtn = ibtn(
      ICONS.ship,
      "Ship: RCS, gear, lights, what opens",
    ));
    shipBtn.addEventListener("animationend", () =>
      shipBtn.classList.remove("flash"),
    );
    shipBtn.setAttribute("aria-haspopup", "menu");
    shipBtn.dataset.hint = "ship";
    shipBtn.dataset.name = "Ship";
    const shipMenu = (this.shipMenu = el("div", "nc-pop nc-shipmenu"));
    shipMenu.setAttribute("role", "menu");
    const ship = this.popUp(shipBtn, shipMenu);
    for (const p of SHIP_LIST) {
      const { icon, name, key, tip, cls = "" } = SHIP_PARTS[p];
      const item = el(
        "button",
        `nc-item ship ${cls}`.trim(),
        `${icon}<span>${name}</span><kbd></kbd>`,
      );
      showsKey(item, key);
      item.setAttribute("role", "menuitemcheckbox");
      item.dataset.hint = p;
      item.addEventListener("click", () => {
        this.actions.toggleShip(p);
        ship.open(false);
      });
      this.shipItems.set(p, item);
      shipMenu.append(item);

      const b = ibtn(icon, name, cls);
      whenBound(() => {
        b.title = tip?.() ?? name + (key ? inTip(key) : "");
      });
      b.hidden = true;
      const go = () => this.lingers.delete(p);
      b.addEventListener("click", (e) => {
        this.lingers.add(p);
        if (b.classList.contains("on")) this.clickedOff.add(p);
        else this.clickedOff.delete(p);
        if (e.pointerType !== "mouse") setTimeout(go, LINGER);
        this.actions.toggleShip(p);
      });
      b.addEventListener("pointerleave", (e) => {
        if (e.pointerType === "mouse") go();
      });
      this.shipBtns.set(p, b);
    }

    this.orbitBtn = ibtn(ICONS.orbit, "More of the orbit", "nc-orbit");
    // Beside the SAS button, what goes with the mode in use: altitude hold's climb rate, or the heading being turned to.
    this.holdBox = el("input", "nc-rate");
    Object.assign(this.holdBox, {
      type: "number",
      step: "1",
      min: "-100",
      max: "100",
      value: "0",
    });
    this.holdBox.setAttribute(
      "aria-label",
      "Climb rate to hold, metres per second",
    );
    const rate = () => {
      const v = Number(this.holdBox.value);
      return isFinite(v) ? v : 0;
    };
    const step = (d: number) => {
      this.holdBox.value = String(Math.round((rate() + d) * 10) / 10);
      this.actions.setHoldRate(rate());
    };
    this.holdBox.addEventListener("input", () => {
      if (this.holdBox.value !== "" && this.holdBox.value !== "-")
        this.actions.setHoldRate(rate());
    });
    this.holdBox.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "Escape") {
        e.stopPropagation();
        this.holdBox.blur();
      }
    });
    const pm = (txt: string, d: number, label: string) => {
      const b = el("button", "nc-step", txt);
      b.setAttribute("aria-label", label);
      let rep = 0;
      const stop = () => {
        clearTimeout(rep);
        clearInterval(rep);
      };
      // Held down, it keeps counting.
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        stop();
        step(d);
        rep = window.setTimeout(() => {
          rep = window.setInterval(() => step(d), 90);
        }, 400);
      });
      for (const ev of ["pointerup", "pointerleave", "pointercancel"] as const)
        b.addEventListener(ev, stop);
      b.addEventListener("keydown", (e) => {
        if (e.key === "Enter") step(d);
      });
      return b;
    };
    this.rateRow = el("div", "nc-input nc-raterow");
    this.rateRow.title = "Climb rate to hold";
    this.rateRow.append(
      el("span", "nc-lbl", "Climb"),
      pm("−", -1, "Down 1 m/s"),
      this.holdBox,
      pm("+", 1, "Up 1 m/s"),
      el("span", "nc-unit", "m/s"),
    );
    this.aimOut = el("div", "nc-input nc-aim");
    this.aimOut.title =
      "Where SAS is turning the nose: pulses until it gets there";
    ctl.append(
      sas.wrap,
      this.rateRow,
      this.aimOut,
      ship.wrap,
      ...this.shipBtns.values(),
      this.airBtn,
      this.orbitBtn,
    );

    root.append(ball, col);
    document.body.appendChild(root);
  }

  /** What the ship can switch; a pane of the column has it open (app/leftColumn.ts). */
  readonly shipMenu: HTMLElement;
  /** The row of SAS and the ship's switches. */
  readonly controls: HTMLElement;
  /** Every switch the ship has stands there, on or off; else only what is on. Not the parachutes: they can't be shut again. */
  allOut = false;
  /** Host element the Navball is re-parented into by the constructor. */
  readonly ballHost: HTMLElement;

  private placeKnob(t: number) {
    const [x, y] = pt(A0 + t * (A1 - A0));
    for (const c of [this.thrKnob, this.thrKnobHit]) {
      c.setAttribute("cx", x.toFixed(1));
      c.setAttribute("cy", y.toFixed(1));
    }
  }

  private bindThrottle(svg: SVGSVGElement) {
    /** Pointer's angle on the arc, degrees clockwise from 12 o'clock. */
    const angle = (e: PointerEvent) => {
      const r = svg.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const a = (Math.atan2(dx, -dy) * 180) / Math.PI;
      return a < 0 ? a + 360 : a;
    };
    let off = 0; // knob grabs keep the finger's offset from its centre, so taking hold of it doesn't jump
    const set = (e: PointerEvent) => {
      const a = angle(e) + off;
      const f = a < 180 ? 1 : Math.max(0, Math.min(1, (a - A0) / (A1 - A0)));
      this.actions.setThrottle(Math.round(f * 100) / 100);
    };
    // The arc (jump to where it's pressed) and the knob (drag from where it is).
    const bind = (el: SVGElement, relative: boolean) => {
      el.addEventListener("pointerdown", (e) => {
        this.dragging = true;
        (e.target as Element).setPointerCapture(e.pointerId);
        off = 0;
        if (relative) {
          const cur =
            A0 + (((this.cache.get("thr") as number) ?? 0) / 100) * (A1 - A0);
          off = cur - angle(e);
          if (Math.abs(off) > 40) off = 0; // pressed on the knob's grab circle across the 180° wrap: no offset
        }
        set(e);
        e.preventDefault();
        e.stopPropagation();
      });
      el.addEventListener("pointermove", (e) => {
        if (this.dragging) set(e);
      });
      const end = (e: PointerEvent) => {
        this.dragging = false;
        try {
          (e.target as Element).releasePointerCapture(e.pointerId);
        } catch {
          /* not captured */
        }
      };
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
    };
    bind(this.thrHit, false);
    bind(this.thrKnobHit, true);
  }

  /** When figures were last written, and whether this update writes them. */
  private saidAt = 0;
  private say = true;
  private txt(key: string, node: Element, s: string) {
    if (this.say && this.cache.get(key) !== s) {
      this.cache.set(key, s);
      node.textContent = s;
    }
  }
  /** As txt, with the trailing unit as a small label. */
  private txtU(key: string, node: HTMLElement, s: string) {
    if (this.say && this.cache.get(key) !== s) {
      this.cache.set(key, s);
      putU(node, s);
    }
  }
  private cls(key: string, node: HTMLElement, name: string, on: boolean) {
    if (this.cache.get(key) !== on) {
      this.cache.set(key, on);
      node.classList.toggle(name, on);
    }
  }
  private state(key: string, node: HTMLElement, base: string, s: string) {
    if (this.cache.get(key) !== s) {
      this.cache.set(key, s);
      node.className = `${base} ${s}`.trim();
    }
  }
  private scaleX(key: string, node: HTMLElement, f: number) {
    const q = Math.round(Math.max(0, Math.min(1, f)) * 400) / 400;
    if (this.cache.get(key) !== q) {
      this.cache.set(key, q);
      node.style.transform = `scaleX(${q})`;
    }
  }

  update(d: NavData) {
    // (figures to be read: twelve times a second will do. Arcs, bars and the knob move every frame)
    const at = performance.now();
    this.say = at - this.saidAt >= 1000 / 12;
    if (this.say) this.saidAt = at;
    const orbit = d.speedMode === "orbit";
    this.txt(
      "sl",
      this.speedLbl,
      d.speedMode === "target"
        ? "Target"
        : orbit
          ? "Orbit"
          : d.mach !== null
            ? `Mach ${d.mach.toFixed(d.mach < 9.95 ? 2 : 1)}`
            : "Surface",
    );
    this.txt(
      "sv",
      this.speedVal,
      fmtSpeed(
        d.speedMode === "target"
          ? (d.aimed?.speed ?? 0)
          : orbit
            ? d.orbitSpeed
            : d.surfaceSpeed,
      ),
    );
    const a = d.speedMode === "target" ? (d.aimed ?? null) : null;
    this.txt("altL", this.altLbl, a ? "Alt. diff." : "Altitude");
    this.txt("vsL", this.vsLbl, a ? "Closest" : "Vert");
    this.txt("radL", this.radarLbl, a ? "Dist" : "Radar");
    if (a) {
      this.txt(
        "vs",
        this.vsVal,
        a.closest === null ? "passed" : fmtClock(a.closest),
      );
      this.state("vsc", this.vsVal, "nc-num nc-vs", "");
      const [v, u] = splitUnit(fmtDist(Math.abs(a.above)));
      this.txt(
        "alt",
        this.altVal,
        `${Math.abs(a.above) < 0.5 ? "" : a.above > 0 ? "+" : "−"}${v}`,
      );
      this.txt("altu", this.altUnit, u);
      this.cls("radOff", this.radarRow, "off", false);
      this.txtU("rad", this.radarVal, fmtDist(a.distance));
    } else {
      const vs = d.verticalSpeed;
      this.txtU(
        "vs",
        this.vsVal,
        `${vs >= 0.05 ? "▲" : vs <= -0.05 ? "▼" : "•"} ${fmtSpeed(Math.abs(vs))} m/s`,
      );
      this.state(
        "vsc",
        this.vsVal,
        "nc-num nc-vs",
        vs >= 0.05 ? "up" : vs <= -0.05 ? "down" : "",
      );
      const [av, au] = splitUnit(fmtDist(d.altitude));
      this.txt("alt", this.altVal, av);
      this.txt("altu", this.altUnit, au);
      this.cls("radOff", this.radarRow, "off", d.radar === null);
      if (d.radar !== null) this.txtU("rad", this.radarVal, fmtDist(d.radar));
      else this.txtU("rad", this.radarVal, "—");
    }

    const land = a ? null : landingAsks(d);
    if (this.landRow.hidden === !!land) this.landRow.hidden = !land;
    if (land)
      this.txtU("land", this.landVal, `${land.speed} m/s · ▼ ≤${land.sink}`);

    const way = a ? "" : runwaySays(d).join(" · ");
    if (this.wayRow.hidden === !!way) this.wayRow.hidden = !way;
    if (way) this.txt("way", this.wayVal, way);

    // throttle
    const t = Math.max(0, Math.min(1, d.throttle));
    const g10 = Math.round(Math.min(99, d.gforce) * 10);
    if (this.say && this.cache.get("g") !== g10) {
      this.cache.set("g", g10);
      this.gVal.textContent = (g10 / 10).toFixed(1);
      this.gVal.parentElement!.classList.toggle("hi", g10 >= 40);
    }
    // Its arc: g, or while driving, how near to tipping over, or flying slowly, to stalling.
    const stall =
      !d.drive &&
      d.plane &&
      !d.plane.rolls &&
      d.plane.stall > (this.stalls ? 0.6 : 0.7)
        ? d.plane.stall
        : null;
    this.stalls = stall !== null;
    const tip = d.drive ? Math.max(0, Math.min(1, d.drive.tip)) : stall;
    const f = Math.round((tip ?? Math.min(1, d.gforce / 10)) * 100);
    // The pedal and the gear are on the ball on the ground only.
    const rolls = !!d.drive || !!d.plane?.rolls;
    this.cls("driving", this.ballHost, "driving", rolls);
    const air = !rolls && d.airbrake !== null;
    if (this.airBtn.hidden === air) this.airBtn.hidden = !air;
    this.cls("airOn", this.airBtn, "on", !!d.airbrake);
    if (tip !== null)
      this.txt("tipLbl", this.gLbl, stall !== null ? "STALL" : "TIP");
    this.cls("tips", this.ballHost, "tips", tip !== null);
    if (this.cache.get("garc") !== f) {
      this.cache.set("garc", f);
      this.gFill.setAttribute("stroke-dasharray", `${Math.max(0.01, f)} 100`);
      this.gFill.style.opacity = f > 0 ? "1" : "0";
    }
    const gs =
      tip !== null
        ? tip >= 0.85
          ? "danger"
          : tip >= 0.6
            ? "warn"
            : ""
        : d.gforce >= 7
          ? "danger"
          : d.gforce >= 4
            ? "warn"
            : "";
    if (this.cache.get("gst") !== gs) {
      this.cache.set("gst", gs);
      this.gFill.setAttribute("class", `nc-g-fill ${gs}`.trim());
      this.gLbl.setAttribute("class", `nc-tip-lbl ${gs}`.trim());
    }
    if (d.drive) {
      this.txt(
        "pedal",
        this.pedal,
        d.drive.reverse
          ? "Reverse"
          : d.drive.parked && !d.drive.brake
            ? "Parked"
            : "Brake",
      );
      this.cls(
        "pedalOn",
        this.pedal,
        "on",
        d.drive.reverse || d.drive.brake || d.drive.parked,
      );
    } else if (d.plane?.rolls) {
      this.txt("pedal", this.pedal, "Brake");
      this.cls("pedalOn", this.pedal, "on", d.plane.brake);
    } else if (d.airbrake !== null) {
      this.txt("pedal", this.pedal, "Airbrake");
      this.cls("pedalOn", this.pedal, "on", d.airbrake);
    }
    const wheels = d.plane?.rolls ? d.gear : null;
    if (this.gearTag.hidden !== (wheels === null))
      this.gearTag.hidden = wheels === null;
    if (wheels !== null) {
      this.txt("gearTag", this.gearTag, wheels ? "Gear down" : "Gear up");
      this.cls("gearUp", this.gearTag, "up", !wheels);
    }
    const tp = Math.round(t * 100);
    if (this.cache.get("thr") !== tp) {
      this.cache.set("thr", tp);
      this.thrFill.setAttribute(
        "stroke-dasharray",
        `${Math.max(0.01, t * 100).toFixed(1)} 100`,
      );
      this.thrFill.style.opacity = t > 0 ? "1" : "0";
      this.thrPct.textContent = `${tp}%`;
      this.placeKnob(t);
    }

    // Aero: Q while it's meaningful (flying through air), skin while heating; each lingers a few seconds after
    // (e.g. to read the peak after touchdown).
    const now = performance.now();
    if (d.q !== null && d.q > 150) this.qUntil = now + 4_000;
    if (d.heat.frac > 0.12) this.heatUntil = now + 8_000;
    if (d.stress > 0.15) this.stressUntil = now + 4_000;
    const showQ = now < this.qUntil;
    const showHeat = now < this.heatUntil;
    const showStress = now < this.stressUntil;
    this.heatFrac = d.heat.frac;
    this.aeroActive = showQ || showHeat || showStress;
    const unseen =
      !!this.rightPanel.closest("[hidden]") || outOfSight(this.rightPanel);
    if (!unseen) {
      const { say } = this;
      this.say ||= this.unseen; // (just opened: every figure at once)
      this.gauges(d);
      this.say = say;
    }
    this.unseen = unseen;
    this.switches(d);
  }
  /** The gauges are in a pane or on a page that is shut. */
  private unseen = false;
  private gauges(d: NavData) {
    this.txtU(
      "wv",
      this.windVal,
      d.q === null
        ? "—"
        : d.rough < 0.7
          ? "calm"
          : d.rough < 1.5
            ? "light"
            : d.rough < 2.8
              ? "choppy"
              : "rough",
    );
    this.scaleX("wf", this.windFill, Math.min(1, d.rough / 4));
    this.txtU(
      "kv",
      this.skyVal,
      d.weather === null ? "—" : CONDITIONS[d.weather],
    );
    this.scaleX("kf", this.skyFill, (d.weather ?? 0) / 2);
    this.state("kc", this.skyBar, "nc-bar", d.weather === 2 ? "warn" : "ok");
    // Stress
    const sf = Math.max(0, Math.min(1, d.stress));
    const ss = sf > 0.85 ? "danger" : sf > 0.6 ? "warn" : "ok";
    this.txtU("stv", this.stressVal, `${Math.round(sf * 100)} %`);
    this.scaleX("sf", this.stressFill, sf);
    this.state("sc", this.stressBar, "nc-bar", ss);
    this.state("svc", this.stressVal, "nc-num", ss === "ok" ? "" : ss);
    // G
    const gl = d.gforce >= 6 ? "danger" : d.gforce >= 4 ? "warn" : "ok";
    this.txtU("gv", this.gforceVal, `${d.gforce.toFixed(1)} g`);
    this.scaleX("gf", this.gforceFill, Math.min(1, d.gforce / 10));
    this.state("gc", this.gforceBar, "nc-bar", gl);
    this.state("gvc", this.gforceVal, "nc-num", gl === "ok" ? "" : gl);
    // Q
    const hasQ = d.q !== null;
    this.cls("qOff", this.qBox, "off", !hasQ);
    if (d.q !== null) {
      this.txtU("q", this.qVal, `${fmtQ(d.q)} kPa`);
      this.scaleX("qf", this.qFill, Math.sqrt(Math.min(1, d.q / Q_MAX))); // sqrt: resolves the low end
      this.state(
        "qc",
        this.qBar,
        "nc-bar",
        d.q > 0.85 * Q_MAX ? "danger" : d.q > 0.6 * Q_MAX ? "warn" : "ok",
      );
    } else {
      this.txtU("q", this.qVal, "—");
      this.scaleX("qf", this.qFill, 0);
    }

    // heat
    const hf = d.heat.frac;
    const hs = hf >= 1 ? "danger" : hf > 0.85 ? "warn" : "ok";
    this.txtU("hv", this.heatVal, `${nf.format(Math.round(d.heat.temp))} K`);
    this.scaleX("hf", this.heatFill, hf);
    this.state("hc", this.heatBar, "nc-bar", hs);
    this.state("hvc", this.heatVal, "nc-num nc-heatval", hs === "ok" ? "" : hs);
  }
  /** SAS, what goes with its mode, and what the ship can switch. */
  private switches(d: NavData) {
    const held = d.hold !== null;
    const shown: SasPick = held
      ? d.sas === "detranslate"
        ? "detranslate"
        : "altitude"
      : d.sas;
    this.cls("sasOn", this.sasBtn, "on", d.sas !== "off");
    if (this.cache.get("sasIcon") !== shown) {
      this.cache.set("sasIcon", shown);
      this.sasBtn.innerHTML = SAS_MODES[shown]!.icon + MENU_ARROW;
    }
    const lacks: Partial<Record<SasPick, boolean>> = {
      maneuver: !d.hasNode,
      plane: !d.plane,
      body: !d.hasTarget,
    };
    for (const [m, b] of this.modeBtns) {
      this.cls("m" + m, b, "on", shown === m);
      const cant = !!d.noHolds?.includes(m === "altitude" ? "radialout" : m); // (altitude hold keeps the nose up)
      this.cls("no" + m, b, "dis", cant || !!lacks[m]);
      const why = cant ? "Its computer can't hold this" : "";
      if (b.title !== why) b.title = why;
    }
    // Beside the button: the climb rate, or the heading (near straight up or down a compass heading means nothing).
    this.cls("rateOn", this.rateRow, "show", held);
    this.cls("aimOn", this.aimOut, "show", !held && !!d.aim);
    if (this.say && !held && d.aim) {
      const { hdg, pit, off } = d.aim;
      const steep = Math.abs(pit) > 80;
      const txt = steep
        ? pit > 0
          ? "UP"
          : "DOWN"
        : `HDG ${String(Math.round(hdg) % 360).padStart(3, "0")}°\nPIT ${Math.round(pit) || 0}°`;
      if (this.cache.get("aim") !== txt) {
        this.cache.set("aim", txt);
        this.aimOut.textContent = txt;
        this.aimOut.classList.toggle("word", steep);
      }
      this.cls(
        "aimTurn",
        this.aimOut,
        "turning",
        off > (this.cache.get("aimTurn") ? 2 : 4),
      ); // a little slack, so it doesn't flicker
    }
    if (this.cache.get("holdRate") !== d.holdRate) {
      this.cache.set("holdRate", d.holdRate);
      if (document.activeElement !== this.holdBox)
        this.holdBox.value = String(d.holdRate);
    }
    for (const p of SHIP_LIST) {
      const on = d[p] === true;
      const item = this.shipItems.get(p)!;
      const b = this.shipBtns.get(p)!;
      this.cls(`${p}Dis`, item, "dis", d[p] === null);
      this.cls(`${p}On`, item, "on", on);
      this.cls(`${p}Lit`, b, "on", on);
      const none = this.allOut
        ? d[p] === null || p === "chutes"
        : !on && !this.lingers.has(p);
      if (b.hidden !== none) {
        b.hidden = none;
        if (none && !this.allOut && this.clickedOff.delete(p))
          this.shipBtn.classList.add("flash");
      }
    }
  }

  /** A button with a list above it; a press elsewhere or Escape shuts it. */
  private popUp(btn: HTMLButtonElement, pop: HTMLElement) {
    const wrap = el("div", "nc-wrap");
    wrap.append(btn, pop);
    const open = (on: boolean) => {
      pop.classList.toggle("open", on);
      btn.classList.toggle("menu", on);
      btn.setAttribute("aria-expanded", String(on));
      // In the left column, which cuts off what is too big for it, the list lies over the whole page.
      if (on && btn.closest(".lc")) {
        const at = btn.getBoundingClientRect();
        pop.style.setProperty("--pop-x", `${at.left}px`);
        pop.style.setProperty("--pop-y", `${innerHeight - at.top + 8}px`);
        pop.popover = "manual";
        pop.showPopover();
      } else pop.removeAttribute("popover");
    };
    const isOpen = () => pop.classList.contains("open");
    btn.addEventListener("click", () => open(!isOpen()));
    addEventListener(
      "pointerdown",
      (e) => {
        if (!wrap.contains(e.target as Node)) open(false);
      },
      true,
    );
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (e.code === "Escape" && isOpen()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          open(false);
        }
      },
      true,
    );
    return { wrap, open };
  }

  setVisible(v: boolean) {
    this.root.classList.toggle("hidden", !v);
  }
}
