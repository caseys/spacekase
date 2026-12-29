import { WARP_LEVELS } from "../config";
import type { AlarmBoard } from "../sim/alarm";
import { spotsFrom } from "./spots";
import { fmtClock, fmtDist, fmtTime, putU } from "./hud";
import { info, titled } from "./info";
import type { DeedId } from "../progress/steps";
import type { Goal } from "../progress/watch";

// The Environment card (top left): the ship, its clock and warp, and what matters where it is, on tabs:
// the mission (where things have to be earned), the orbit, the air (loads and heat), radiation, alarms. It picks the tab by itself; a tap on one keeps it.
// DOM is only touched when something changes.

export type EnvTab = "mission" | "orbit" | "air" | "rad" | "alarms";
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

/** What the Mission tab shows. */
export interface Mission {
  /** A story is being told: the tab is open by itself. */
  story: boolean;
  /** Another name: another world, with goals of its own. */
  world: string;
  now: { title: string; text?: string } | null;
  next: Goal[];
  done: ReadonlySet<DeedId>;
}
/** ms a reached goal stays, ticked, once it has been seen. */
const TICKED = 8_000;

export interface EnvData {
  /** null: nothing is earned here, so there is no such tab. */
  mission: Mission | null;
  /** Somebody outside is being steered: only the mission stays up. */
  onFoot: boolean;
  name: string;
  body: string;
  /** The named place it is over, where the world has them and it is low; else "". */
  region: string;
  /** Latitude and longitude of where it is over, while low; else "". */
  where: string;
  /** m: the low point of an orbit has to be above this, the top of the air (0: no air). */
  line: number;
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
  /** What else there is to say of the orbit: s, m and rad (see orbitAngles). null: on the ground. */
  shape: {
    period: number;
    e: number;
    a: number;
    node: number | null;
    argPe: number | null;
    anomaly: number | null;
  } | null;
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
const deg = (x: number | null | undefined) =>
  x == null ? "—" : `${((x * 180) / Math.PI).toFixed(1)}°`;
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
  private place = el("span");
  private where = el("span", "num");
  private rate = el("span", "num");
  private to = el("span", "warp-to");
  private chev: HTMLButtonElement[] = [];
  private warpKey = "";

  private tabs = new Map<EnvTab, HTMLButtonElement>();
  private auto = el("button", "env-auto", "Auto");
  private pinned: EnvTab | null = null;
  /** The one page there is to show, whatever else is up (the phone's sheet, dock.ts); null: as above. */
  only: EnvTab | null = null;
  private flight = -1;
  /** The goals on the tab; till: when a reached one gives up its place (unset: not seen yet). */
  private goals: { goal: Goal; done: boolean; till?: number }[] = [];
  private world = "";
  private drawn = "";
  private last: Mission | null = null;
  private pages: Record<EnvTab, HTMLElement> = {
    mission: el("div", "env-page env-mission"),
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
  /** The orbit's other figures: only in the column, under a button (app/leftColumn.ts). */
  private figures = el("div", "env-figures");
  private figure = (
    ["Period", "Ecc", "Node", "Arg PE", "Semi-major", "Anomaly"] as const
  ).map((name) => {
    const v = el("span", "num");
    this.figures.append(row("", name, v));
    return v;
  });
  private noAir = el("div", "env-none");
  private airAp = el("span", "num");
  private airApT = el("span", "eta");
  private airApRow = row("apsis ap", "AP", this.airAp, this.airApT);
  private airPe = el("span", "num");
  private airPeT = el("span", "eta");
  private airPeRow = row("apsis pe", "PE", this.airPe, this.airPeT);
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
  private warpRow = el("div", "warp");
  /** Every page at once and no tabs: they are in panes of the column (app/leftColumn.ts). */
  apart = false;
  /** What of it goes elsewhere in the column. */
  get pieces() {
    return {
      state: this.state,
      met: this.met,
      region: this.region,
      warp: this.warpRow,
      mission: this.pages.mission,
      orbit: this.pages.orbit,
      figures: this.figures,
      alarms: this.pages.alarms,
      events: this.events,
    };
  }
  constructor(setWarp: (i: number) => void, gauges: HTMLElement) {
    this.root.id = "environment";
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

    const w = this.warpRow;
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
      ["mission", "Mission"],
      ["orbit", "Orbit"],
      ["air", "Air"],
      ["rad", "Radiation"],
      ["alarms", "Alarms"],
    ] as const) {
      const b = el("button", "env-tab", label);
      b.setAttribute("role", "tab");
      b.dataset.tab = id;
      b.onclick = () => (this.pinned = id);
      bar.append(b);
      this.tabs.set(id, b);
    }
    this.auto.title = "Choose the tab by itself again";
    this.auto.onclick = () => (this.pinned = null);
    bar.append(this.auto);

    this.pages.orbit.append(
      row("apsis ap", "AP", this.ap, this.apT),
      row("apsis pe", "PE", this.pe, this.peT),
      row("apsis inc", "INC", this.inc),
    );
    gauges.classList.remove("nc-panel");
    this.pages.air.append(this.noAir, gauges, this.airApRow, this.airPeRow);
    this.region.append(this.place, this.where);
    this.pages.rad.append(
      this.noCounter,
      this.outRow,
      this.belt,
      this.cabinRow,
      this.cabinInfo.box,
      this.doseRow,
    );

    // In a narrow window only NOW is shown until the page is tapped (hud.css).
    this.pages.mission.onclick = (e) => {
      if (!(e.target as Element).closest("button, .info-box"))
        this.pages.mission.classList.toggle("all");
    };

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

  update(d: EnvData) {
    if (d.flight !== this.flight) {
      this.flight = d.flight;
      this.pinned = null;
    }
    show(this.below, true);
    put(this.state, d.state);
    this.state.classList.toggle("orbit", d.orbiting);
    put(this.name, `${d.name} · ${d.body}`);
    put(this.place, d.region);
    put(this.where, d.where);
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
    if (this.apart) {
      if (d.mission) this.missionPage(d.mission);
      for (const p of Object.values(this.pages)) show(p, true);
      this.orbit(d);
      this.air(d);
      this.radiation(rad);
      this.alarms(d.alarms);
      return this.tell(d.events);
    }
    const alarmed = d.alarms.cells.some((c) => c.text);
    if (d.alarms.fresh !== this.fresh) {
      this.fresh = d.alarms.fresh;
      if (alarmed) this.pinned = null; // a new one is shown, whatever was kept
    }
    const { mission } = d;
    this.root.classList.toggle("missions", !!mission);
    show(this.tabs.get("mission")!, !!mission);
    if (!mission && this.pinned === "mission") this.pinned = null;
    // What matters most first: an alarm, something close to breaking, radiation; then the story, the air, the orbit.
    let tab: EnvTab =
      this.only ??
      this.pinned ??
      (alarmed
        ? "alarms"
        : d.alert
          ? "air"
          : radHot
            ? "rad"
            : mission?.story
              ? "mission"
              : d.aero || (!d.flying && d.atmosphere)
                ? "air"
                : d.flying
                  ? "orbit"
                  : "rad");
    if (mission && d.onFoot) tab = "mission";
    for (const [id, b] of this.tabs) {
      b.classList.toggle("on", id === tab);
      const on = String(id === tab);
      if (b.getAttribute("aria-selected") !== on)
        b.setAttribute("aria-selected", on);
      b.classList.toggle("warn", id === "air" && d.alert?.level === "warn");
      b.classList.toggle("danger", id === "air" && d.alert?.level === "danger");
      if (id === "rad") b.classList.toggle("warn", radHot);
      if (id === "alarms") b.classList.toggle("danger", alarmed);
      show(this.pages[id], id === tab);
    }
    if (mission) this.missionPage(mission);
    show(this.auto, this.pinned !== null);
    if (tab === "orbit") this.orbit(d);
    else if (tab === "air") this.air(d);
    else if (tab === "rad") this.radiation(rad);
    else if (tab === "alarms") this.alarms(d.alarms);
    this.tell(d.events);
  }

  private missionPage(m: Mission) {
    // (a new one a few times a second: the frames between have nothing to do here)
    if (m === this.last) return;
    this.last = m;
    const at = performance.now();
    const page = this.pages.mission;
    if (m.world !== this.world) {
      this.world = m.world;
      this.goals = [];
    }
    // A goal that was listed and is now reached keeps its place, ticked, until it has been seen for a while.
    // (asked only if there is one reached: it lays the page out)
    const seen =
      this.goals.some((g) => m.done.has(g.goal.id)) &&
      page.offsetParent !== null;
    const reached = this.goals.filter((g) => {
      g.done = m.done.has(g.goal.id);
      if (g.done && seen) g.till ??= at + TICKED;
      return g.done && !(g.till! < at);
    });
    this.goals = [
      ...reached,
      ...m.next.map((goal) => ({ goal, done: false })),
    ].slice(0, 3);
    this.tabs
      .get("mission")!
      .classList.toggle("ticked", reached.length > 0 && !seen);
    const key = JSON.stringify([
      m.now,
      this.goals.map((g) => [g.goal.id, g.goal.pays, g.done]),
    ]);
    if (key === this.drawn) return;
    this.drawn = key;
    const item = (cls: string, mark: string, ...words: HTMLElement[]) => {
      const r = el("div", `env-goal ${cls}`);
      const text = el("div");
      text.append(...words);
      r.append(el("i", "", mark), text);
      return r;
    };
    page.replaceChildren(
      ...(m.now
        ? [
            el("h4", "", "Now"),
            item(
              "now",
              "▶",
              el("b", "", m.now.title),
              el("span", "", m.now.text ?? ""),
            ),
          ]
        : []),
      ...(this.goals.length ? [el("h4", "next", "Next")] : []),
      ...this.goals.map(({ goal, done }) =>
        item(
          done ? "done" : "",
          done ? "✓" : "○",
          ...titled(
            el("b", "", goal.name),
            `goal:${goal.id}`,
            goal.name,
            [goal.counts].filter(Boolean),
          ),
          el("span", "", done ? `Done · ${goal.pays}` : goal.pays),
        ),
      ),
    );
  }

  private alarms(board: AlarmBoard) {
    this.board = board;
    board.cells.forEach((c, i) => {
      let b = this.lights[i];
      if (!b) {
        b = this.lights[i] = el("button", "env-alarm", c.label);
        b.dataset.alarm = c.id;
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
      if (b.disabled !== !c.text) b.disabled = !c.text;
    });
  }

  private warp(d: EnvData) {
    const { warp, effWarp, toTarget } = d;
    put(this.rate, `${effWarp.toLocaleString("en")}×`);
    put(this.to, toTarget !== null ? `→ ${fmtTime(toTarget)}` : "");
    const key = `${warp}|${effWarp}`;
    if (key === this.warpKey) return;
    this.warpKey = key;
    // Lit: running now. Dim: asked for but held back (sim/warp.ts, and what is flown in small steps).
    this.rate.title =
      effWarp < warp ? `${warp.toLocaleString("en")}× asked for` : "";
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
    const soon = inS !== null && isFinite(inS) && inS > 0;
    put(t, !soon ? "" : this.apart ? fmtClock(inS) : `in ${fmtTime(inS)}`);
  }

  /** The low point: until it is above the air, that is said in place of the time to it. */
  private low(v: HTMLElement, t: HTMLElement, d: EnvData) {
    this.apsis(v, t, d.pe, d.peIn);
    // (no air, no line; on the way out for good the low point is behind it)
    const under =
      d.line > 0 &&
      d.ap !== null &&
      !d.orbiting &&
      d.pe !== null &&
      d.pe < d.line;
    if (this.apart) {
      // (beside the ball there's no room for words: a mark on the figure says it)
      const low = under || (d.pe !== null && d.pe < 0);
      if (low) {
        putU(v, `▼ ${fmtDist(d.pe!)}`);
        put(t, "");
      }
      v.classList.toggle("short", low);
      return;
    }
    if (under) put(t, `▼ under ${Math.round(d.line / 1000)} km`);
    t.classList.toggle("short", under);
  }

  private orbit(d: EnvData) {
    // On the ground they stand empty: what is under them stays where it is as the ship takes off.
    this.apsis(this.ap, this.apT, d.flying ? d.ap : null, d.apIn);
    this.low(this.pe, this.peT, d.flying ? d : { ...d, pe: null });
    put(this.inc, deg(d.flying ? d.inc : null));
    if (!this.apart || this.figures.hidden) return;
    const s = d.shape;
    [
      s && isFinite(s.period) ? fmtClock(s.period) : "—",
      s ? s.e.toFixed(s.e < 1 ? 4 : 3) : "—",
      deg(s?.node),
      deg(s?.argPe),
      s ? fmtDist(s.a) : "—",
      deg(s?.anomaly),
    ].forEach((x, i) => putU(this.figure[i], x));
  }

  private air(d: EnvData) {
    show(this.noAir, !d.inAir);
    put(this.noAir, d.atmosphere ? "Above the air" : "No air here");
    // On the way up the apoapsis is what one flies by.
    const up = d.flying && d.climbing;
    show(this.airApRow, up);
    show(this.airPeRow, up);
    if (up) {
      this.apsis(this.airAp, this.airApT, d.ap, d.apIn);
      this.low(this.airPe, this.airPeT, d);
    }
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
