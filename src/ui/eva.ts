import { alike } from "../sim/vec";
import { wears, type Kit } from "../vessel/kit";
import { Face } from "./face";
import { SICK, sickOf } from "../crew/warmth";
import { el } from "./worlds";
import { holdMenu } from "./holdMenu";
import type { MenuRow } from "./partMenu";
import { GAUGE_ICONS, KEYCAP, STEADY } from "./evaIcons";
import { whenBound } from "./bindings";
import { STAGES, perDay, stageOf } from "../science/radiation";
import type { Mood } from "../render/crewModel";
import { ROLES, crewLevel, doseOf, type CrewMember } from "../crew/roster";

const keycap = (mark: string) => {
  const k = el("kbd");
  whenBound(() => (k.textContent = KEYCAP(mark)));
  return k;
};

/**
 * The crew on screen in flight: a strip of faces (click one inside to send them out, one outside to take
 * them over), and for whoever is being controlled outside a panel with their numbers and what they can do,
 * each with its key. On touch screens there is a stick as well.
 */
export interface EvaButton {
  key: string;
  label: string;
  act: () => void;
  on?: boolean;
  hot?: boolean;
  /** Stays in the bar where it is narrow, with the lit ones. */
  keep?: boolean;
}
/** A button in the middle of the screen. key: said on it too. */
interface Prompt {
  label: string;
  act: () => void;
  key?: string;
}
export interface EvaPanelData {
  who: CrewMember;
  state: string;
  fuel: number;
  /** What they wear and carry: without a jetpack there is no figure for it and no switch, and with both hands full no tool. */
  kit?: Kit;
  /** Share of the oxygen left, 0..1; null: breathing the air. */ o2:
    number | null;
  o2Left: string;
  pack: boolean;
  speed: string;
  speedOf: string;
  alt: string;
  apart: string | null;
  buttons: EvaButton[];
  /** A ladder in reach, on one, or flying the jetpack: the ▲ ▼ buttons show. */
  climb: boolean;
}

const put = (e: Element, s: string) => {
  if (e.textContent !== s) e.textContent = s;
};

const show = (e: HTMLElement, on: boolean) => {
  if (e.hidden === on) e.hidden = !on;
};
const tip = (e: HTMLElement, s: string) => {
  if (e.title !== s) e.title = s;
};
/** How full a bar is, 0..1: to the half percent, which is finer than it shows. */
const fill = (bar: Element, f: number) => {
  const { style } = bar.firstElementChild as HTMLElement;
  const w = `${Math.round(f * 200) / 2}%`;
  if (style.width !== w) style.width = w;
};

/** The touch stick, and the buttons for up and down beside it: what they say goes into `to`, −1..1 (right, forward, up).
 * A quick flick up and let go counts in `jump`. */
export function touchStick(to: {
  x: number;
  y: number;
  up: number;
  jump?: number;
}): [HTMLElement, HTMLElement] {
  const st = el("div", "evp-stick");
  const knob = el("i");
  const ud = el("div", "evp-ud");
  st.append(knob);
  let downT = 0;
  let topY = 0;
  const move = (e: PointerEvent) => {
    const r = st.getBoundingClientRect();
    const x = (e.clientX - r.left - r.width / 2) / 44;
    const y = (e.clientY - r.top - r.height / 2) / 44;
    const l = Math.max(1, Math.hypot(x, y));
    to.x = x / l;
    to.y = -y / l;
    knob.style.transform = `translate(${to.x * 40}px, ${-to.y * 40}px)`;
    topY = Math.max(topY, to.y);
  };
  st.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    st.setPointerCapture(e.pointerId);
    downT = performance.now();
    topY = 0;
    move(e);
  });
  st.addEventListener("pointermove", (e) => {
    if (st.hasPointerCapture(e.pointerId)) move(e);
  });
  for (const ev of ["pointerup", "pointercancel"]) {
    st.addEventListener(ev, () => {
      if (
        ev === "pointerup" &&
        topY > 0.8 &&
        performance.now() - downT < 280 &&
        to.jump !== undefined
      )
        to.jump++;
      to.x = to.y = 0;
      knob.style.transform = "";
    });
  }
  for (const [t, v, l] of [
    ["▲", 1, "Up"],
    ["▼", -1, "Down"],
  ] as const) {
    const b = el("button", "", t);
    b.setAttribute("aria-label", l);
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      to.up = v;
    });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) {
      b.addEventListener(ev, () => {
        to.up = 0;
      });
    }
    ud.append(b);
  }
  return [st, ud];
}

export class EvaUI {
  private readonly strip = el("div");
  private readonly panel = el("div", "pal");
  private readonly pad = el("div");
  /** By a seat: how to get in, where it can't be missed. Aboard and standing still: how to get out. */
  private readonly seat = el("button") as HTMLButtonElement;
  private readonly seatKey = el("kbd");
  private readonly seatText = el("span");
  private seatAct = () => {};
  /** Something else to do there, above the seat's prompt: up onto an edge being faced, or to build round the ship. */
  private readonly edge = el("button") as HTMLButtonElement;
  private readonly edgeKey = el("kbd");
  private readonly edgeText = el("span");
  private edgeAct = () => {};
  private stripKey: unknown = false;
  private readonly faces = new Map<string, Face>();
  private readonly ones = new Map<string, HTMLElement>();
  private readonly doses = new Map<string, HTMLElement>();
  private readonly rad = el("button", "cs-rad") as HTMLButtonElement;
  private readonly ctx = el("div", "ep-ctx");
  private readonly acts = el("div", "ep-acts");
  private readonly rare = el("div", "ep-rare");
  private readonly gauges = new Map<
    string,
    { g: HTMLElement; bar: HTMLElement; text: HTMLElement }
  >();
  /** Phones: the panel shows the core tools; this opens the rest. */
  private readonly more = el("button", "ep-more") as HTMLButtonElement;
  private readonly btns = new Map<
    string,
    { b: HTMLButtonElement; act: () => void; label: Element }
  >();
  /** The touch stick, −1..1 (right, forward), and up / down. */
  readonly stick = { x: 0, y: 0, up: 0, jump: 0 };
  /** The palette is a pane of the column (app/leftColumn.ts): nothing opens or closes it but that. */
  inPane = false;
  /** What there is to do now, as the middle of the screen has it. */
  get offers() {
    return {
      seat: this.seat.hidden
        ? null
        : { label: this.seatText.textContent, act: this.seatAct },
      edge: this.edge.hidden
        ? null
        : { label: this.edgeText.textContent, act: this.edgeAct },
    };
  }
  /** Who is outside and steered, and how they are. */
  get now() {
    return this.data;
  }
  get pieces() {
    return { palette: this.panel, faces: this.strip };
  }
  private readonly facts = el("div", "ep-facts");
  /** Opened from their face or their menu; closed again each time somebody goes out. */
  private shown = false;
  private data: EvaPanelData | null = null;
  private active: string | null = null;

  constructor(
    private readonly onPick: (id: string) => void,
    notebook: () => void,
    private readonly onMenu: (id: string, x: number, y: number) => void,
  ) {
    this.rad.title = "What the counter says. Click for the notebook";
    this.rad.onclick = () => {
      this.rad.blur();
      notebook();
    };
    this.strip.id = "crewStrip";
    this.panel.id = "evaPanel";
    this.pad.id = "evaPad";
    this.panel.setAttribute("role", "group");
    const head = el("div", "ep-head");
    const gauge = (k: "fuel" | "o2", name: string) => {
      const g = el("div", "ep-g");
      const bar = el("div", "ep-fuel");
      const text = el("span", "num");
      bar.append(el("i"));
      g.title = name;
      g.append(icon("ep-gi", GAUGE_ICONS[k]), bar, text);
      this.gauges.set(k, { g, bar, text });
      return g;
    };
    const x = el("button", "ep-x", "✕") as HTMLButtonElement;
    x.title = "Close (their face opens it again)";
    x.setAttribute("aria-label", "Close the character palette");
    x.onclick = () => this.setShown(false);
    head.append(gauge("fuel", "Jetpack fuel"), gauge("o2", "Oxygen"), x);
    for (const s of STEADY) {
      const b = el("button", s.core ? "core" : "rest") as HTMLButtonElement;
      b.append(icon("ep-ic", s.icon), keycap(s.key));
      this.hook(b, s.key);
      this.acts.append(b);
      this.btns.set(s.key, { b, act: () => {}, label: b });
    }
    this.more.append(icon("ep-ic", GAUGE_ICONS.more));
    this.more.title = "More";
    this.more.setAttribute("aria-label", "More");
    this.more.onclick = () => {
      this.more.blur();
      const o = this.panel.classList.toggle("open");
      this.more.setAttribute("aria-expanded", String(o));
    };
    this.acts.append(this.more);
    this.panel.append(this.ctx, this.acts, this.rare, head, this.facts);
    this.panel.hidden = true;
    this.pad.hidden = true;
    this.pad.append(...touchStick(this.stick));
    this.seat.id = "evaSeat";
    this.seat.hidden = true;
    this.edge.id = "evaEdge";
    this.edge.hidden = true;
    this.seat.className = this.edge.className = "eva-say";
    this.edge.append(this.edgeKey, this.edgeText);
    this.edge.onclick = () => {
      this.edge.blur();
      this.edgeAct();
    };
    this.seat.append(this.seatKey, this.seatText);
    this.seat.onclick = () => {
      this.seat.blur();
      this.seatAct();
    };
    document.body.append(
      this.strip,
      this.panel,
      this.pad,
      this.edge,
      this.seat,
    );
    new ResizeObserver(() => {
      for (const [k, n] of [
        ["h", this.strip.offsetHeight],
        ["w", this.strip.offsetWidth],
      ] as const) {
        document.body.style.setProperty(`--crew-${k}`, `${n}px`);
      }
    }).observe(this.strip);
    new ResizeObserver(() =>
      document.body.style.setProperty(
        "--eva-h",
        `${this.panel.offsetHeight}px`,
      ),
    ).observe(this.panel);
  }

  private jumps = 0;
  private grabT = 0;
  /** Touch: a flick up on the stick jumps; ▲ by a ladder takes hold of it. */
  touchActs(
    o: { mode: string; hull?: unknown; grab?: unknown; puff?: true },
    act: (a: "jump" | "grab") => void,
  ) {
    if (this.stick.jump !== this.jumps) {
      this.jumps = this.stick.jump;
      if (o.mode === "ground" || o.hull || o.mode === "ladder" || o.puff)
        act("jump");
    }
    if (
      this.stick.up > 0 &&
      o.grab &&
      o.mode !== "ladder" &&
      performance.now() > this.grabT
    ) {
      this.grabT = performance.now() + 600;
      act("grab");
    }
  }

  /** A button's click: whatever the key does now. */
  private hook(b: HTMLButtonElement, key: string) {
    b.onclick = () => {
      b.blur();
      this.btns.get(key)?.act();
    };
  }

  isShown() {
    return this.shown;
  }
  setShown(on: boolean) {
    this.shown = on;
    (document.activeElement as HTMLElement | null)?.blur();
    this.update(this.data);
  }
  /** The person's menu: "More" opens the palette. */
  paletteRow(): MenuRow {
    return {
      kind: "button",
      label: "More",
      act: () => this.setShown(true),
    };
  }

  /** Who is in this flight. Rebuilt only when something about it changed. */
  crew(
    list: { who: CrewMember; out: boolean }[],
    active: string | null,
    show: boolean,
  ) {
    const key = show && [list.map((c) => [c.who.id, c.out]), active];
    if (alike(key, this.stripKey)) return;
    this.stripKey = key;
    if (active !== this.active) this.shown = false;
    this.active = active;
    document.body.classList.toggle("crewed", show && list.length > 0);
    if (!show) {
      this.strip.replaceChildren();
      return;
    } // (their faces are kept for when it is back)
    const had = new Map(this.faces);
    this.faces.clear();
    this.doses.clear();
    this.ones.clear();
    this.strip.replaceChildren(
      ...list.map(({ who, out }) => {
        const b = el(
          "button",
          `cs-one${out ? " out" : ""}${who.id === active ? " on" : ""}`,
        ) as HTMLButtonElement;
        const look = `${who.id} ${who.role} ${who.outfit ?? ""} ${(who.gear ?? []).join()}`;
        let face = had.get(look);
        face ??= new Face(who);
        this.faces.set(look, face);
        this.ones.set(who.id, b);
        const does = who.id === active ? "TOOLS" : out ? "OUTSIDE" : "GO OUT";
        b.title = `${who.name}, ${ROLES[who.role].name.toLowerCase()}: ${who.id === active ? "tools (right-click for more)" : out ? "take over" : "go outside (EVA)"}`;
        b.dataset.t = b.title;
        const dose = el("div", "cs-dose");
        dose.append(el("i"));
        dose.hidden = true;
        this.doses.set(who.id, dose);
        b.dataset.does = does;
        b.append(face.el, dose, el("b", "", who.name), el("i", "", does));
        if (who.id === active) {
          const bars = el("div", "cs-bars");
          bars.append(el("i"), el("i"));
          for (const x of bars.children) x.append(el("b"));
          b.append(bars);
        }
        b.onclick = () => {
          b.blur();
          if (who.id === active) this.setShown(!this.shown);
          else this.onPick(who.id);
        };
        holdMenu(b, (x, y) => this.onMenu(who.id, x, y));
        return b;
      }),
    );
  }

  /** The radiation they have taken, under their faces, and what a counter says. now: % a day each gets. open: in the open (null: no counter). */
  radiation(now: Map<string, number>, open: number | null) {
    for (const [id, e] of this.doses) {
      const d = doseOf(id);
      const k = now.get(id) ?? 0;
      const s = stageOf(d);
      show(e, d >= 1);
      fill(e, Math.min(1, d / 100));
      if (e.dataset.s !== String(s)) e.dataset.s = String(s);
      tip(
        e,
        `Radiation: ${Math.round(d)}% of the limit, ${perDay(k)}% more a day${s ? `. ${STAGES[s]}` : ""}`,
      );
    }
    const told = open !== null && this.strip.children.length > 0;
    if (told !== this.rad.isConnected) {
      if (told) this.strip.append(this.rad);
      else this.rad.remove();
    }
    if (told) {
      put(this.rad, `☢ ${perDay(open)}% a day outside`);
      this.rad.classList.toggle("hot", open > 5);
    }
  }
  /** How somebody in the strip feels: their face shows it. */
  feel(id: string, mood: Mood) {
    for (const [k, f] of this.faces) if (k.startsWith(`${id} `)) f.feel(mood);
  }

  update(d: EvaPanelData | null) {
    this.data = d;
    show(this.pad, !!d);
    this.pad.classList.toggle("climb", !!d?.climb);
    show(this.panel, !!d && (this.shown || this.inPane));
    for (const [id, one] of this.ones) {
      // Unwell: their card takes the color, and says so where it says what a click does.
      const sick = sickOf(id);
      if (one.dataset.sick !== sick?.why) {
        if (sick) one.dataset.sick = sick.why;
        else delete one.dataset.sick;
      }
      put(
        one.querySelector(":scope > i")!,
        // (how bad, without telling colors apart: "!" bad, "!!" as bad as it gets)
        sick
          ? SICK[sick.why].word + ["", "", "!", "!!"][sick.stage]
          : one.dataset.does!,
      );
      const low = !!d && id === d.who.id && lowAir(d);
      one.classList.toggle("low", low);
      tip(
        one,
        low ? `Running out of oxygen: ${d.o2Left} left` : (one.dataset.t ?? ""),
      );
    }
    const climb = d?.buttons.find((x) => x.key === "B");
    const build = d?.buttons.find((x) => x.key === "build");
    this.prompt(
      climb,
      d?.buttons.find((x) => x.label === "Climb up") ??
        (build && { label: build.label, act: build.act }),
    );
    if (!d) return;
    if (this.inPane)
      [
        ["To ship", d.apart ?? "–"],
        [d.speedOf === "SPEED" ? "Speed" : "Rel. speed", d.speed],
        ["Altitude", d.alt],
      ].forEach(([k, v], i) => {
        let t = this.facts.children.item(i);
        if (!t) {
          t = el("div");
          t.append(el("span", "lbl"), el("span", "num"));
          this.facts.append(t);
        }
        put(t.children[0], k);
        put(t.children[1], v);
      });
    const nojet = !!d.kit && !wears(d, "jet");
    const f = this.gauges.get("fuel")!;
    show(f.g, !nojet);
    put(f.text, `${Math.round(d.fuel * 100)}%`);
    fill(f.bar, d.fuel);
    f.bar.classList.toggle("low", lowFuel(d));
    const o = this.gauges.get("o2")!;
    put(o.text, d.o2Left);
    fill(o.bar, d.o2 ?? 1);
    o.g.classList.toggle("air", d.o2 === null);
    o.g.classList.toggle("low", lowAir(d));
    o.bar.classList.toggle("low", lowAir(d));
    const mini = this.ones.get(d.who.id)?.querySelector(".cs-bars");
    if (mini) {
      const [ob, fb] = mini.children as unknown as HTMLElement[];
      fill(ob, d.o2 ?? 1);
      ob.classList.toggle("air", d.o2 === null);
      ob.classList.toggle("low", lowAir(d));
      fill(fb, d.fuel);
      show(fb, !nojet);
      fb.classList.toggle("low", lowFuel(d));
    }
    const who = `${d.who.name}, ${ROLES[d.who.role].name.toLowerCase()}, level ${crewLevel(d.who.id)}`;
    if (this.panel.getAttribute("aria-label") !== who)
      this.panel.setAttribute("aria-label", who);
    this.buttons(d, nojet);
  }

  /** The one thing to do about a seat now, or nothing. keyed: B does it. */
  prompt(x?: Prompt, above?: Prompt) {
    show(this.seat, !!x);
    show(this.edge, !!above);
    if (x) {
      put(this.seatText, x.label);
      put(this.seatKey, KEYCAP(x.key ?? ""));
      show(this.seatKey, !!x.key);
      this.seatAct = x.act;
    }
    if (above) {
      put(this.edgeText, above.label);
      put(this.edgeKey, KEYCAP(above.key ?? ""));
      show(this.edgeKey, !!above.key);
      this.edgeAct = above.act;
    }
  }

  /** The buttons: steady tools keep their places (dim when not to be had); lit ones with words come up above. */
  private buttons(d: EvaPanelData, nojet: boolean) {
    const seen = new Set<string>();
    let rare = false;
    let hot = false;
    for (const x of d.buttons) {
      if (MENU_ONLY.has(x.key)) continue; // climbing in, the ladder, building: in the middle of the screen, and in the person's menu
      seen.add(x.key);
      let r = this.btns.get(x.key);
      const steady = STEADY.some((s) => s.key === x.key);
      if (!r) {
        const b = el("button") as HTMLButtonElement;
        const label = el("span");
        b.append(keycap(x.key), label);
        r = { b, act: x.act, label };
        this.btns.set(x.key, r);
        this.hook(b, x.key);
        (HOLDING.has(x.key) ? this.ctx : this.rare).append(b);
      }
      r.act = x.act;
      if (steady) {
        const off =
          (nojet && x.key === "R") || (!!d.kit?.hands && x.key === "U");
        const says = `${x.label} (${KEYCAP(x.key)})`;
        if (r.b.title !== says) {
          r.b.title = says;
          r.b.setAttribute("aria-label", x.label);
        }
        r.b.classList.toggle("on", !!x.on && !off);
        r.b.classList.toggle("off", off);
        if (r.b.disabled !== off) r.b.disabled = off;
        const on = String(!!x.on);
        if (r.b.getAttribute("aria-pressed") !== on)
          r.b.setAttribute("aria-pressed", on);
        continue;
      }
      put(r.label, x.label);
      const cls = `${x.on ? "on" : ""}${x.hot ? " hot" : ""}`;
      if (r.b.className !== cls) r.b.className = cls;
      show(r.b, true);
      if (!HOLDING.has(x.key)) {
        rare = true;
        hot ||= !!x.hot;
      }
    }
    for (const [k, r] of this.btns) {
      if (seen.has(k)) continue;
      if (STEADY.some((s) => s.key === k)) {
        r.b.classList.add("off");
        r.b.classList.remove("on");
        if (!r.b.disabled) r.b.disabled = true;
      } else show(r.b, false);
    }
    this.panel.classList.toggle("has-rare", rare);
    this.more.classList.toggle("hot", hot);
    show(this.ctx, !!this.ctx.querySelector("button:not([hidden])"));
  }
}

/** A ladder in reach, on one, holding a hull, or the jetpack on: ▲ ▼ by the stick. */
export const climbs = (o: {
  mode: string;
  grab?: unknown;
  pack: boolean;
  hull?: unknown;
}) => o.mode === "ladder" || !!o.grab || !!o.hull || o.pack;

/** Not in the palette: from the person's menu (or the key). */
const MENU_ONLY = new Set(["B", "F", "build"]);
/** With something in the welding beam: its own words, in a row above the tools. */
const HOLDING = new Set(["Enter", "Q", "E", "V", "H"]);

/** Shares of a full suit and a full jetpack under which they are running low. */
const LOW_AIR = 0.125;
const LOW_FUEL = 0.2;
/** Running low: the panel, the face, the wrist and the column say so. */
export const lowAir = (d: EvaPanelData) => d.o2 !== null && d.o2 < LOW_AIR;
export const lowFuel = (d: EvaPanelData) => d.fuel < LOW_FUEL;

const icon = (cls: string, svg: string) => {
  const s = el("span", cls);
  s.innerHTML = svg;
  return s;
};
