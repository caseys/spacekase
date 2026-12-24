import { inTip, whenBound } from "./bindings";
import { WARP_LEVELS } from "../config";
import type { AlarmBoard } from "../sim/alarm";
import { spotsFrom } from "./spots";
import { fmtDist, fmtTime, putU } from "./hud";
import { info } from "./info";

// The Environment card (top left): the ship, its clock and warp, and what matters where it is, on tabs:
// the orbit, the air (loads and heat), radiation, alarms. It picks the tab by itself; a tap on one keeps it.
// DOM is only touched when something changes.

export type EnvTab = "orbit" | "air" | "rad" | "alarms";
/** The crossed-out speaker (Lucide volume-x), for an alarm that is silenced. */
export const MUTE =
  "M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5zM22 9l-6 6M16 9l6 6";

/** A line about what comes next. about: what its "i" opens, a paragraph each. */
export interface OrbitEvent {
  kind: string;
  text: string;
  about?: string[];
}

export interface Radiation {
  /** A counter aboard, so what's outside is known. */
  counter: boolean;
  /** % a day, in the open. */
  open: number;
  belt: string | null;
  /** % a day the most exposed of the crew gets; null: nobody aboard. */
  crew: number | null;
  /** % of the limit the most dosed has taken. */
  dose: number;
}

export interface EnvData {
  name: string;
  body: string;
  /** The named place it is over, where the world has them and it is low; else "". */
  region: string;
  /** "In orbit", "Suborbital", "Landed"... */
  state: string;
  orbiting: boolean;
  /** Off the ground and in one piece. */
  flying: boolean;
  atmosphere: boolean;
  /** Under the top of the air. */
  inAir: boolean;
  /** The air gauges have something to show (see NavCluster). */
  aero: boolean;
  /** The worst of heat and stress, where it is worth a warning. */
  alert: { text: string; level: "warn" | "danger" } | null;
  rad: Radiation | null;
  alarms: AlarmBoard;
  /** Another number: another flight, so the pinned tab is let go. */
  flight: number;
  t: number;
  /** The ship's own clock: how fast it goes against home's, and s it is behind. */ clock: {
    rate: number;
    behind: number;
  };
  warp: number;
  effWarp: number;
  toTarget: number | null;
  ap: number | null;
  apIn: number | null;
  pe: number | null;
  peIn: number | null;
  inc: number | null;
  climbing: boolean;
  events: OrbitEvent[];
}

/** % a day from which radiation is worth showing by itself (the crew strip turns warm there too). */
const HOT = 5;

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const put = (e: HTMLElement, s: string) => {
  if (e.textContent !== s) e.textContent = s;
};
const show = (e: HTMLElement, on: boolean) => {
  if (e.hidden === on) e.hidden = !on;
};
const row = (cls: string, label: string, ...rest: HTMLElement[]) => {
  const r = el("div", `row ${cls}`);
  r.append(el("span", "lbl", label), ...rest);
  return r;
};
const pct = (x: number) =>
  x < 0.095 ? "0" : x < 10 ? x.toFixed(1) : String(Math.round(x));

export class EnvironmentPanel {
  readonly root = el("div", "pal");
  private clockRow = el("div", "env-ship");
  private clock = el("span", "num");
  private state = el("span", "env-state");
  private name = el("div", "pal-sub");
  private met = el("div", "num big");
  private region = el("span", "env-region");
  private rate = el("span", "num");
  private to = el("span", "warp-to");
  private chev: HTMLButtonElement[] = [];
  private warpKey = "";

  private tabs = new Map<EnvTab, HTMLButtonElement>();
  private auto = el("button", "env-auto", "Auto");
  private pinned: EnvTab | null = null;
  private flight = -1;
  private pages: Record<EnvTab, HTMLElement> = {
    orbit: el("div", "env-page"),
    air: el("div", "env-page"),
    rad: el("div", "env-page"),
    alarms: el("div", "env-page env-alarms"),
  };
  private lights: HTMLButtonElement[] = [];
  private board: AlarmBoard | null = null;
  private fresh = 0;
  private ap = el("span", "num");
  private apT = el("span", "eta");
  private pe = el("span", "num");
  private peT = el("span", "eta");
  private inc = el("span", "num");
  private noOrbit = el("div", "env-none", "Not flying");
  private orbitRows: HTMLElement[];
  private noAir = el("div", "env-none");
  private airAp = el("span", "num");
  private airApT = el("span", "eta");
  private airApRow = row("apsis ap", "AP", this.airAp, this.airApT);
  private noCounter = el("div", "env-none", "No radiation counter aboard");
  private out = el("span", "num");
  private belt = el("div", "env-none");
  private cabin = el("span", "num");
  private dose = el("span", "num");
  private outRow = row("env-rad", "Outside", this.out);
  private cabinInfo = info("cabin-radiation", "the cabin's radiation", [
    "What gets through the ship's walls to the crew, per day, as a share of what a person can take before going home to rest. Fuel, water and metal between them and the belt or the star keep much of it off.",
    "The ticking is that number: a click every so often when it is low, a rattle when it is high, nothing when there is next to none. Fly out of the belt, or put the tanks between the crew and the star, and it slows.",
  ]);
  private cabinRow = row("env-rad", "Cabin", this.cabin, this.cabinInfo.button);
  private doseRow = row("env-rad", "Crew", this.dose);
  /** Tabs and pages: nothing to show until the first update. */
  private below = el("div", "env-body");
  private events = el("div", "events");
  private evKinds = "";
  private about: HTMLElement | null = null;
  /** Trajectory toggle: lives in the button rail (main puts it there). */
  readonly trajBtn = el("button", "m-sbtn traj-btn");

  constructor(
    setWarp: (i: number) => void,
    onTrajectory: () => void,
    gauges: HTMLElement,
  ) {
    this.root.id = "environment";
    this.trajBtn.innerHTML =
      '<svg viewBox="0 0 20 12"><path d="M1 8c3-7 6-7 9-2s6 5 9-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    this.trajBtn.onclick = onTrajectory;
    whenBound(() => (this.trajBtn.title = `Trajectory line${inTip("path")}`));
    this.trajBtn.setAttribute("aria-label", "Trajectory line");

    const i = info("environment", "this card", [
      "It shows what matters where you are. Tap a tab to keep it there; Auto lets it choose again. ! on a tab or a number means it is near its limit, !! that it is past what is safe.",
      "Orbit: AP and PE are the highest and lowest points, INC the tilt from the equator.",
      "Air: Q is how hard the air pushes, Stress the side load on the rocket, Heat its skin. Full Stress or Heat breaks it.",
      "Radiation: percent of what somebody can take before going home to rest, per day.",
      "Alarms: a light flashes red for as long as its fault lasts. Tap it to silence it.",
    ]);
    const what = el("div", "env-now");
    what.append(this.state, this.name, i.button);
    spotsFrom(this.state);

    const w = el("div", "warp");
    const ch = el("div", "chevs");
    WARP_LEVELS.forEach((lv, i) => {
      const b = el("button", "chev");
      b.title = `${lv}× warp`;
      b.onclick = () => setWarp(i);
      ch.appendChild(b);
      this.chev.push(b);
    });
    this.slide(ch, setWarp);
    w.append(el("span", "lbl", "WARP"), ch, this.rate, this.to);

    const bar = el("div", "env-tabs");
    bar.setAttribute("role", "tablist");
    for (const [id, label] of [
      ["orbit", "Orbit"],
      ["air", "Air"],
      ["rad", "Radiation"],
      ["alarms", "Alarms"],
    ] as const) {
      const b = el("button", "env-tab", label);
      b.setAttribute("role", "tab");
      b.onclick = () => (this.pinned = id);
      bar.append(b);
      this.tabs.set(id, b);
    }
    this.auto.title = "Choose the tab by itself again";
    this.auto.onclick = () => (this.pinned = null);
    bar.append(this.auto);

    this.orbitRows = [
      row("apsis ap", "AP", this.ap, this.apT),
      row("apsis pe", "PE", this.pe, this.peT),
      row("apsis inc", "INC", this.inc),
    ];
    this.pages.orbit.append(this.noOrbit, ...this.orbitRows);
    gauges.classList.remove("nc-panel");
    this.pages.air.append(this.noAir, gauges, this.airApRow);
    this.pages.rad.append(
      this.noCounter,
      this.outRow,
      this.belt,
      this.cabinRow,
      this.cabinInfo.box,
      this.doseRow,
    );

    const slow = info("ship-clock", "the ship's clock", [
      "Time runs slower near a black hole. This is how fast the ship's own clock goes against one at home, and how far it is behind.",
      "The crew notice nothing, but they come home that much younger than those who stayed. Once the ship is out of its reach, both clocks go the same again.",
    ]);
    this.clockRow.append(
      row("env-clock", "SHIP", this.clock, slow.button),
      slow.box,
    );
    this.clockRow.hidden = true;
    this.below.hidden = true;
    this.below.append(bar, ...Object.values(this.pages), this.events);
    this.root.append(
      what,
      i.box,
      row("env-met", "MET", this.met, this.region),
      this.clockRow,
      w,
      this.below,
    );
  }

  /** The warp strip is a slider too: press anywhere on it and drag across; the level under the pointer is set. */
  private slide(ch: HTMLElement, setWarp: (i: number) => void) {
    let dragId = -1;
    let last = -1;
    const pick = (x: number) => {
      let best = 0;
      let bd = Infinity;
      this.chev.forEach((b, i) => {
        const r = b.getBoundingClientRect();
        const d = Math.abs(x - (r.left + r.width / 2));
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      if (best !== last) {
        last = best;
        setWarp(best);
      }
    };
    ch.addEventListener("pointerdown", (e) => {
      dragId = e.pointerId;
      last = -1;
      ch.setPointerCapture(e.pointerId);
      pick(e.clientX);
      e.preventDefault();
    });
    ch.addEventListener("pointermove", (e) => {
      if (e.pointerId === dragId) pick(e.clientX);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId === dragId) dragId = -1;
    };
    ch.addEventListener("pointerup", end);
    ch.addEventListener("pointercancel", end);
  }

  setTrajectory(on: boolean) {
    this.trajBtn.classList.toggle("on", on);
  }

  update(d: EnvData) {
    if (d.flight !== this.flight) {
      this.flight = d.flight;
      this.pinned = null;
    }
    show(this.below, true);
    put(this.state, d.state);
    this.state.classList.toggle("orbit", d.orbiting);
    put(this.name, `${d.name} · ${d.body}`);
    put(this.region, d.region);
    put(this.met, fmtTime(d.t));
    const { rate, behind } = d.clock;
    show(this.clockRow, rate < 1);
    if (rate < 1) put(this.clock, `${rate.toFixed(2)}× · −${fmtTime(behind)}`);
    this.warp(d);
    const rad = d.rad;
    const radHot =
      !!rad &&
      (Math.max(rad.crew ?? 0, rad.counter ? rad.open : 0) > HOT ||
        rad.dose >= 50);
    const alarmed = d.alarms.cells.some((c) => c.text);
    if (d.alarms.fresh !== this.fresh) {
      this.fresh = d.alarms.fresh;
      if (alarmed) this.pinned = null; // a new one is shown, whatever was kept
    }
    // What matters most first: an alarm, something close to breaking, then radiation, the air, the orbit.
    const tab: EnvTab =
      this.pinned ??
      (alarmed
        ? "alarms"
        : d.alert
          ? "air"
          : radHot
            ? "rad"
            : d.aero || (!d.flying && d.atmosphere)
              ? "air"
              : d.flying
                ? "orbit"
                : "rad");
    for (const [id, b] of this.tabs) {
      b.classList.toggle("on", id === tab);
      b.setAttribute("aria-selected", String(id === tab));
      b.classList.toggle("warn", id === "air" && d.alert?.level === "warn");
      b.classList.toggle("danger", id === "air" && d.alert?.level === "danger");
      if (id === "rad") b.classList.toggle("warn", radHot);
      if (id === "alarms") b.classList.toggle("danger", alarmed);
      show(this.pages[id], id === tab);
    }
    show(this.auto, this.pinned !== null);
    if (tab === "orbit") this.orbit(d);
    else if (tab === "air") this.air(d);
    else if (tab === "rad") this.radiation(rad);
    else this.alarms(d.alarms);
    this.tell(d.events);
  }

  private alarms(board: AlarmBoard) {
    this.board = board;
    board.cells.forEach((c, i) => {
      let b = this.lights[i];
      if (!b) {
        b = this.lights[i] = el("button", "env-alarm", c.label);
        b.onclick = () => {
          this.board!.silence(c.id);
          b.blur(); // (the next Space is for staging)
        };
        b.append(el("b"));
        b.insertAdjacentHTML(
          "beforeend",
          `<svg viewBox="0 0 24 24" aria-label="Silenced"><path d="${MUTE}"/></svg>`,
        );
        this.pages.alarms.append(b);
      }
      put(b.querySelector("b")!, c.text ?? "");
      b.classList.toggle("lit", !!c.text);
      b.classList.toggle("muted", c.muted);
      b.disabled = !c.text;
    });
  }

  private warp(d: EnvData) {
    const { warp, effWarp, toTarget } = d;
    put(this.rate, `${effWarp.toLocaleString("en")}×`);
    put(
      this.to,
      toTarget !== null
        ? `→ ${fmtTime(toTarget)}`
        : effWarp !== warp
          ? `capped (${warp.toLocaleString("en")}×)`
          : "",
    );
    const key = `${warp}|${effWarp}`;
    if (key === this.warpKey) return;
    this.warpKey = key;
    // Lit: running now. Outlined: requested but held back (physics warp limit).
    WARP_LEVELS.forEach((lv, i) => {
      this.chev[i].classList.toggle("on", lv <= effWarp && warp > 0);
      this.chev[i].classList.toggle("held", lv > effWarp && lv <= warp);
    });
  }

  private apsis(
    v: HTMLElement,
    t: HTMLElement,
    h: number | null,
    inS: number | null,
  ) {
    putU(v, h === null ? "—" : fmtDist(h));
    put(
      t,
      inS !== null && isFinite(inS) && inS > 0 ? `in ${fmtTime(inS)}` : "",
    );
  }

  private orbit(d: EnvData) {
    show(this.noOrbit, !d.flying);
    for (const r of this.orbitRows) show(r, d.flying);
    if (!d.flying) return;
    this.apsis(this.ap, this.apT, d.ap, d.apIn);
    this.apsis(this.pe, this.peT, d.pe, d.peIn);
    put(
      this.inc,
      d.inc === null ? "—" : `${((d.inc * 180) / Math.PI).toFixed(1)}°`,
    );
  }

  private air(d: EnvData) {
    show(this.noAir, !d.inAir);
    put(this.noAir, d.atmosphere ? "Above the air" : "No air here");
    // On the way up the apoapsis is what one flies by.
    const up = d.flying && d.climbing;
    show(this.airApRow, up);
    if (up) this.apsis(this.airAp, this.airApT, d.ap, d.apIn);
  }

  private radiation(rad: Radiation | null) {
    const counter = !!rad?.counter;
    show(this.noCounter, !counter);
    show(this.outRow, counter);
    show(this.belt, counter && !!rad.belt);
    const crew = rad?.crew ?? null;
    show(this.cabinRow, crew !== null);
    show(this.doseRow, crew !== null);
    if (counter) {
      put(this.out, `${pct(rad.open)}% a day`);
      this.outRow.classList.toggle("hot", rad.open > HOT);
      put(this.belt, rad.belt ?? "");
    }
    if (crew !== null) {
      put(this.cabin, `${pct(crew)}% a day`);
      this.cabinRow.classList.toggle("hot", crew > HOT);
      put(this.dose, `${Math.round(rad!.dose)}% of limit`);
      this.doseRow.classList.toggle("hot", rad!.dose >= 50);
    }
  }

  /** The lines are only made anew when there are others: their words change by the second, and the "i" is there to be pressed. */
  private tell(events: OrbitEvent[]) {
    const key = events
      .map((e) => `${e.kind} ${e.about?.length ?? 0}`)
      .join("|");
    if (key !== this.evKinds) {
      this.evKinds = key;
      this.about = null;
      this.events.replaceChildren(
        ...events.flatMap((e) => {
          const line = el("div", `ev ${e.kind}`);
          const words = el("span");
          line.append(words);
          if (!e.about) return [line];
          const i = info("landing", "the landing", e.about);
          line.append(i.button);
          this.about = i.box;
          return [line, i.box];
        }),
      );
    }
    const lines = this.events.querySelectorAll<HTMLElement>(".ev > span");
    events.forEach((e, i) => {
      put(lines[i], e.text);
      if (e.about && this.about)
        e.about.forEach((t, k) =>
          put(this.about!.children[k] as HTMLElement, t),
        );
    });
  }
}

/** Heat or side load near what breaks the ship: the worse of the two. */
export function worstLoad(heat: number, stress: number): EnvData["alert"] {
  const [name, frac, warn] =
    heat > stress ? ["Heat", heat, 0.85] : ["Stress", stress, 0.6];
  return frac > warn
    ? {
        text: `${name} ${Math.round(frac * 100)}%`,
        level: frac > (name === "Heat" ? 1 : 0.85) ? "danger" : "warn",
      }
    : null;
}
