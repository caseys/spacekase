import { StageLink } from "./stageLink";
import { engineIn, fliesAlone, partDef } from "../vessel/catalog";
import { fmtLast, fmtW, fmtWh, shipPower } from "../vessel/power";
import { misroutes } from "../vessel/feed";
import { cantLand, starved } from "../vessel/fuelCheck";
import {
  Craft,
  Place,
  cloneCraft,
  built,
  burns,
  compile,
  orient,
} from "../vessel/craft";
import { preflight } from "../vessel/preflight";
import { steadiness, type PlaneFacts } from "../vessel/plane";
import { airShare, facing, intakeAir } from "../vessel/engineAir";
import { moveStage, splitItem, stageItems } from "../vessel/staging";
import { stageCard, type DragSrc } from "../ui/stageList";
import { PartMenu, menuRows, type MenuRow } from "../ui/partMenu";
import { getAccent, setAccent } from "../render/partmesh";
import { paintRow } from "./paintRow";
import { clearThumbs } from "./thumbs";
import { seating } from "../crew/roster";
import { info } from "../ui/info";
import type { Earning } from "../world/earning";
import { HOME_AIR } from "../vessel/curve";
import { BODIES, TELLUS, burnsLike, density, atmospheres } from "../sim/bodies";
import { worldRows } from "./whereWorlds";
import { asBuilt, lumpsOf } from "../sim/massItems";
import { massProps, thrustLoads } from "../sim/massprops";
import { airWords, dvText, figure, fmtN, fmtT, twrText } from "./figures";
import { loadWhere } from "./where";
import { CHEVRON } from "./chrome";
import { thrustDir } from "./turns";
import { DrainShow } from "./drainShow";
import { offPoint } from "./pointSym";
import { holdsOn } from "../vessel/joins";
import type { Facts } from "./bench";

interface Host {
  craft: () => Craft;
  ui: () => HTMLDivElement;
  earning: () => Earning | null;
  lying: () => boolean;
  plane: () => PlaneFacts | null;
  drain: DrainShow;
  pushUndo: () => void;
  rebuild: () => void;
  setTheme: (id: string) => void;
  /** The parts in the list are to be drawn again, in the new colours. */
  repaint: () => void;
}

/** The stage list, and the ship's figures and warnings. */
export class ShipPanel {
  constructor(private readonly host: Host) {}
  private get craft() {
    return this.host.craft();
  }
  private get ui() {
    return this.host.ui();
  }
  private get earning() {
    return this.host.earning();
  }
  private get lying() {
    return this.host.lying();
  }
  private get plane() {
    return this.host.plane();
  }
  private get drain() {
    return this.host.drain;
  }
  private get pushUndo() {
    return this.host.pushUndo;
  }
  private get rebuild() {
    return this.host.rebuild;
  }
  private q = <T extends Element>(s: string) => this.ui.querySelector<T>(s)!;

  /** Decouplers that can carry an interstage shroud. */
  shroudable = new Set<number>();
  facts: Facts | null = null;
  link!: StageLink;
  /** The ship's paint and highlight colour, on one line under its figures. */
  private looks() {
    const repaint = () => {
      clearThumbs();
      this.host.repaint();
    };
    const row = document.createElement("div");
    const color = document.createElement("input");
    row.className = "ed-look";
    color.type = "color";
    color.value = getAccent();
    color.title = "Highlight color";
    color.setAttribute("aria-label", color.title);
    color.oninput = () => setAccent(color.value);
    color.onchange = repaint;
    row.append(
      ...menuRows(paintRow(this.craft.theme, this.host.setTheme), repaint),
      color,
    );
    return row;
  }
  /** Under the ship's figures: what stands in its way, and the goal. */
  private goalRows(e: Earning, say: string[]): HTMLElement[] {
    const line = (cls: string, text: string) => {
      const d = document.createElement("div");
      d.className = cls;
      d.textContent = text;
      return d;
    };
    const act = (a: string, text: string) => {
      const b = document.createElement("button");
      b.dataset.act = a;
      b.textContent = text;
      return b;
    };
    const is = e.isGoal(this.craft);
    const goal = is ? null : e.goalNeeds;
    const row = line("ed-goal", "");
    const set = act("goal", is ? "Your goal" : "Set as goal");
    const i = info("builder-goal", "prices and the goal", [
      "A ship is paid for when it goes to the pad. Starting the flight over costs nothing more, and a ship taken back from the pad unflown gives its whole price back.",
      "Parts you haven't learned yet can be used in a design, but not launched. Set such a design as your goal, and it shows here what it still needs.",
      "If you can't afford a small ship, a sponsor pays for it.",
    ]);
    set.classList.toggle("on", is);
    set.setAttribute("aria-pressed", String(is));
    row.append(set, i.button);
    const out = [...say.map((s) => line("warn", s)), row, i.box];
    if (goal) {
      const g = line("ed-goal", "");
      const b = document.createElement("b");
      b.textContent = `Goal: ${goal.name}`;
      g.append(b, act("goal-open", "Open"));
      out.push(
        g,
        ...(goal.say.length
          ? goal.say.map((s) => line("dim", s))
          : [line("dim", "Can be launched")]),
      );
    }
    return out;
  }

  /** What each stage gives where the figures are for, and all of them together. */
  figures(c = compile(this.craft)) {
    const at = this.placeAt();
    const here = built(c, at);
    const first = here.find((x) => x.mdot > 0 || x.twrSL > 0);
    return {
      /** The stages that light an engine on the wrong fuel: with no push from another, they give 0. */
      wrong: new Set(misroutes(c).map((x) => x.stage)),
      at,
      here,
      twr: first?.twrSL ?? null,
      dv: here.reduce((a, x) => a + x.dvSL, 0),
    };
  }
  drawStages() {
    const name = this.q<HTMLInputElement>(".ed-name");
    if (document.activeElement !== name) name.value = this.craft.name;
    const c = compile(this.craft);
    const ph = built(c);
    const mass = ph[0]?.m0 ?? 0;
    const dv = ph.reduce((a, p) => a + p.dv, 0);
    const lift = ph.find((p) => p.mdot > 0 || p.twrSL > 0);
    this.drawShip({
      mass,
      dv,
      twr: lift?.twrSL ?? null,
      flies: !!lift && !lift.mdot,
      height: c.top[0] - c.bottom[0],
    });

    // Decouplers that can carry an interstage shroud (an engine on top, a stage below), on or off.
    const all = cloneCraft(this.craft);
    for (const p of all.parts) delete p.shroud;
    this.shroudable = new Set(
      compile(all)
        .shrouds.filter((s) => !s.skirt)
        .map((s) => this.craft.parts[s.dec].id),
    );
    const box = this.q<HTMLDivElement>(".ed-stages");
    const hd = document.createElement("div");
    hd.className = "hd";
    const world = BODIES[this.where.body];
    const { at, here, wrong } = this.figures(c);
    hd.innerHTML = `<button data-act="where" title="The world these figures are for" aria-haspopup="true">${world.name} · ${at.air > 0 ? "Sea level" : "Vacuum"}${CHEVRON}</button>`;
    const nodes: HTMLElement[] = [hd];
    this.total = here.reduce((a, x) => a + x.dvSL, 0);
    const items = stageItems(this.craft);
    for (let e = 0; e < c.nStages; e++) {
      const p = here.find((x) => x.k === e + 1);
      const list = items[e] ?? [];
      const card = stageCard(e, list, false);
      card.root.classList.toggle("cur", e === 0);
      if (p && (p.mdot || p.twrSL > 0)) {
        card.dv.innerHTML = figure(
          p.dvSL,
          p.twrSL,
          e === 0 && !!p.mdot && p.twrSL < 1,
          this.asTwr,
        );
      } else if (wrong.has(e)) card.dv.innerHTML = dvText(0);
      // Of several things, each engine has its own share.
      if (p?.each && list.length > 1) {
        card.root
          .querySelectorAll<HTMLElement>(".sl-items .sl-it")
          .forEach((row, i) => {
            if (list[i].kind !== "ign") return;
            const own = list[i].ids.map((id) =>
              p.each!.get(this.craft.parts.findIndex((q) => q.id === id)),
            );
            const sum = (k: "dv" | "F") =>
              own.reduce((a, x) => a + (x?.[k] ?? 0), 0);
            const v = document.createElement("span");
            v.className = "sl-dv num";
            v.innerHTML = figure(
              sum("dv"),
              sum("F") / (p.m0 * at.g),
              false,
              this.asTwr,
            );
            row.append(v);
          });
      }
      nodes.push(card.root);
    }
    if (!c.nStages) {
      const d = document.createElement("div");
      d.className = "dim";
      d.textContent = "Add an engine to get stages.";
      nodes.push(d);
    } else {
      const first = here.find((x) => x.mdot > 0 || x.twrSL > 0);
      const t = document.createElement("div");
      t.className = "sl-total";
      t.innerHTML =
        '<button data-act="restage" title="Put the stages back in the usual order">Auto-stage</button>' +
        `<span class="sl-dv num">${first ? twrText(first.twrSL, !!first.mdot && first.twrSL < 1) : ""}${dvText(this.total)}</span>`;
      nodes.push(t);
    }
    box.replaceChildren(
      ...nodes,
      ...box.querySelectorAll(":scope > .mods-dock"),
    );
    this.drain.mark(box);
    this.link.mark();
  }
  /** m/s of all the stages, in the world and the air the figures are for. */
  total = 0;
  drawStageMark() {
    this.drain.mark(this.q<HTMLDivElement>(".ed-stages"));
  }

  /** The stages show thrust to weight, not Δv. */
  asTwr = false;
  /** The world the stages' figures are for, and whether in its air or out of it. */
  readonly where = loadWhere();
  private placeAt(): Place {
    const b = BODIES[this.where.body];
    const rho = this.where.vacuum ? 0 : density(b, 0);
    return {
      g: b.mu / b.radius ** 2,
      air: rho / HOME_AIR,
      pressure: atmospheres(b, 0, rho),
      burns: burnsLike(b, rho) / HOME_AIR,
    };
  }
  whereMenu(on: boolean, by?: HTMLElement) {
    const m = this.q<HTMLElement>(".ed-where");
    if (m.hidden === !on) return;
    m.hidden = !on;
    if (!on || !by) return;
    this.drawWhere();
    const r = by.getBoundingClientRect();
    const h = m.offsetHeight;
    m.style.left = `${Math.max(8, Math.min(r.right, innerWidth - 8) - m.offsetWidth)}px`;
    m.style.top = `${Math.max(8, Math.min(r.bottom + 6, innerHeight - h - 8))}px`;
  }
  /** Planets with their moons set in under them; then sea level or vacuum, where there is air to choose. */
  drawWhere() {
    const m = this.q<HTMLElement>(".ed-where");
    const top = m.firstElementChild?.scrollTop ?? 0;
    const row = (set: string, name: string, on: boolean, moon = false) =>
      `<button data-act="where-set" ${set} role="menuitemradio" aria-checked="${on}" class="${on ? "on" : ""}${moon ? " moon" : ""}">${name}</button>`;
    const worlds = worldRows((b, moon) =>
      row(`data-world="${b.id}"`, b.name, b.id === this.where.body, moon),
    );
    const vacuum = this.where.vacuum || !BODIES[this.where.body].atmosphere;
    const air = [
      ...(BODIES[this.where.body].atmosphere
        ? [row('data-air="sea"', "Sea level", !vacuum)]
        : []),
      row('data-air="vacuum"', "Vacuum", vacuum),
    ];
    m.innerHTML = `<div class="wh-worlds">${worlds.join("")}</div><div class="wh-air">${air.join("")}</div>`;
    m.firstElementChild!.scrollTop = top;
  }

  /** The ship as a whole: at the bottom right, or on a phone behind a button with the two figures that matter most. */
  private drawShip(s: {
    mass: number;
    dv: number;
    twr: number | null;
    /** on wings: it needn't push more than it weighs */ flies: boolean;
    height: number;
  }) {
    const box = this.q<HTMLDivElement>(".ed-ship");
    const n = this.craft.parts.length;
    const loose = this.craft.loose?.length;
    box.hidden = !n;
    this.facts = null;
    if (!n) return;
    const pw = shipPower(this.craft.parts.map((p) => partDef(p.part)));
    const { thrust, warn: first } = this.balance();
    const wings = this.plane;
    const steady = s.flies || wings ? null : steadiness(compile(this.craft));
    const now = first || wings?.warn || "";
    // What it will die of in flight: each on a line of its own.
    const later = preflight(this.craft);
    const warn = now || later[0] || "";
    const warns = [now, ...later]
      .filter(Boolean)
      .map((w) => `<div class="warn">⚠ ${w}</div>`)
      .join("");
    this.facts = { dv: s.dv, twr: s.twr, mass: s.mass, height: s.height, warn };
    const low = !s.flies && s.twr !== null && s.twr < 1;
    const earning = this.earning?.on ? this.earning : null;
    const needs = earning?.needs(this.craft);
    const short = this.shortOfAir();
    const inTheAir = (
      loose: PlaneFacts["loose"],
    ): [string, string, string?] => [
      "In the air",
      !short ? airWords(loose) : loose ? `${airWords(loose)}. ${short}` : short,
      short ? "warn" : "",
    ];
    const rows: [string, string, string?][] = [
      ["Δv", `${fmtN(s.dv)} m/s`],
      [
        s.flies ? "Thrust to weight" : "TWR at liftoff",
        s.twr === null ? "—" : s.twr.toFixed(2),
        low ? "warn" : "",
      ],
      ["Mass", fmtT(s.mass)],
      [wings?.wheels ? "Length" : "Height", `${s.height.toFixed(1)} m`],
      ...(pw.store
        ? ([
            [
              "Battery",
              `${fmtWh(pw.store)}${pw.use ? `, lasts ${fmtLast(pw.store / pw.use)}` : ""}`,
              // shorter than a round of a low orbit of Tellus (about 41 min, 16 of them dark) and the panels can't keep up: it goes flat
              pw.use > pw.make && (pw.store / pw.use) * 60 < 45 ? "warn" : "",
            ],
          ] as [string, string, string?][])
        : []),
      ...(pw.use ? ([["Power used", fmtW(pw.use)]] as [string, string][]) : []),
      ...(pw.make
        ? ([["Power made", `up to ${fmtW(pw.make)}`]] as [string, string][])
        : []),
      ...(thrust ? ([["Thrust", thrust]] as [string, string][]) : []),
      ...(wings
        ? ([
            [
              "Stall speed",
              isFinite(wings.stall)
                ? `${wings.stall.toFixed(0)} m/s${isFinite(wings.stallDry) && Math.abs(wings.stall - wings.stallDry) >= 1 ? `, ${wings.stallDry.toFixed(0)} empty` : ""}`
                : "—",
            ],
            inTheAir(wings.loose),
          ] as [string, string, string?][])
        : steady
          ? [inTheAir(steady.loose)]
          : []),
      ...(needs
        ? ([
            [
              "Price",
              `${fmtN(needs.price)}${needs.sponsor ? ", a sponsor pays" : ""}`,
            ],
            ["Credits", fmtN(earning!.now.money)],
          ] as [string, string][])
        : []),
    ];
    box.innerHTML =
      `<div class="hd"><span>${n} part${n === 1 ? "" : "s"}${loose ? ` (+${loose} set aside)` : ""}</span></div>` +
      `<dl>${rows.map(([k, v, cls]) => `<dt>${k}</dt><dd${cls ? ` class="${cls}"` : ""}>${v}</dd>`).join("")}</dl>${warns}${wings && !this.lying ? '<button data-act="lay" class="ed-lay" title="As a plane stands; side parts go on in left and right pairs (L)">Lay it on its belly</button>' : ""}`;
    box.querySelector("dl")!.after(this.looks());
    if (needs) box.append(...this.goalRows(earning!, needs.say));
  }
  /** Thrust balance of the full stack: how far thrust misses the centre of mass, and the angular acceleration that would cause. */
  private balance(): { thrust: string; warn: string } {
    const ts = this.craft.parts.flatMap((p) => {
      const e = partDef(p.part).engine;
      return e
        ? [
            {
              pos: p.pos,
              dir: thrustDir(p),
              thrust: engineIn(e, p.mode).thrustVac,
            },
          ]
        : [];
    });
    if (!ts.length) return { thrust: "", warn: "" };
    // Steering: gimbal engines, a pod's reaction wheels or fins that turn; otherwise the craft can't turn at all.
    const steer = this.craft.parts.some((p) => {
      const d = partDef(p.part);
      const e = d.engine && engineIn(d.engine, p.mode);
      return (
        d.kind === "pod" ||
        d.fin?.steer ||
        (d.fin?.flap ?? 0) > 0 ||
        (e && (e.gimbal ?? (e.throttleable ? 5 : 0)) > 0)
      );
    });
    const pods = seating(this.craft);
    const flown =
      !pods.length ||
      pods.some((p) => {
        // (as many in one as it needs before it can be flown from: crew.needs)
        const part = this.craft.parts.find((x) => x.id === p.part);
        const needs = (part && partDef(part.part).crew?.needs) ?? 1;
        return p.seats.filter(Boolean).length >= Math.max(1, needs);
      }) ||
      this.craft.parts.some((p) => fliesAlone(partDef(p.part)));
    const warn = !steer
      ? "No steering: add a pod or a gimbal engine"
      : !flown
        ? "Too few aboard to fly it: see the Crew tab"
        : this.airless()
          ? "No intake: its jets get no air"
          : offPoint(this.craft.parts) ||
            holdsOn(compile(this.craft)) ||
            this.dry() ||
            starved(compile(this.craft)) ||
            cantLand(compile(this.craft)) ||
            this.hungry();
    const made = compile(this.craft);
    const mp = massProps(lumpsOf(made, asBuilt(made)));
    const { F, tau } = thrustLoads(ts, mp.com);
    const fm = Math.hypot(F[0], F[1], F[2]) || 1;
    // Lever arm of the net thrust about the CoM, and the spin it would give without steering.
    const off = Math.hypot(tau[0], tau[1], tau[2]) / fm;
    const alpha = Math.max(
      Math.abs(tau[0]) / mp.I[0],
      Math.abs(tau[2]) / mp.I[2],
    );
    return {
      thrust:
        off < 0.02
          ? "balanced"
          : `${off.toFixed(2)} m off center, ${(alpha * 57.3).toFixed(1)}°/s²`,
      warn,
    };
  }

  /** What its intakes give its jets standing at home, if that is less than they need; else "". */
  private shortOfAir() {
    // (of ordinary air: what a jet gets out of home's)
    const air = burnsLike(TELLUS, density(TELLUS, 0));
    let got = 0;
    let need = 0;
    let intakes = false;
    for (const p of this.craft.parts) {
      const d = partDef(p.part);
      const a = d.engine && p.stage >= 0 && engineIn(d.engine, p.mode).air;
      if (a && a.flow) need += a.flow * airShare(a, 0, air / HOME_AIR);
      if (!d.intake) continue;
      if (typeof d.intake !== "object") return "";
      intakes = true;
      const way = orient(
        { rot: p.rot, pitch: p.pitch ?? 0, roll: p.roll ?? 0 },
        [0, 1, 0],
      );
      // (as under way: a mouth that looks back or aside gets none)
      got += intakeAir(d.intake.area, air, 0, 0) * Math.max(0, facing(way[1]));
    }
    return intakes && need && got < 0.995 * need
      ? `Intakes feed ${Math.floor((100 * got) / need)}% at takeoff`
      : "";
  }

  /** It has an engine that needs an intake, and none. */
  private airless() {
    return (
      this.craft.parts.some((p) => {
        const e = partDef(p.part).engine;
        return (
          e && (e.air?.oxygen || e.modes?.some((m) => m.air && m.air.oxygen))
        );
      }) && !this.craft.parts.some((p) => partDef(p.part).intake)
    );
  }

  /** A jet or propeller that burns propellant, with no tank in its part of the ship. */
  private dry() {
    const c = compile(this.craft);
    // (nothing is said of one on the wrong fuel: feed.ts misroutes)
    const wrong = new Set(misroutes(c).map((x) => x.part));
    return c.engines.some(
      (e) =>
        e.stage >= 0 &&
        e.air &&
        burns(e) &&
        c.pools[e.pool].cap <= 0 &&
        !wrong.has(e.part),
    )
      ? "A jet or propeller has no propellant in its stage"
      : "";
  }

  /** Electric engines that take more than the ship makes: how long the battery lasts them. */
  private hungry(): string {
    const ds = this.craft.parts.map((p) => partDef(p.part));
    const pw = shipPower(ds);
    const want = this.craft.parts.reduce((w, p) => {
      const e = partDef(p.part).engine;
      return (
        w +
        (p.stage >= 0 && e
          ? ((p.mode
              ? e.modes?.find((m) => m.id === p.mode)?.watts
              : undefined) ??
              e.watts ??
              0) * (p.limit ?? 1)
          : 0)
      );
    }, 0);
    if (!want) return "";
    const made =
      pw.make +
      ds.reduce(
        (w, d) =>
          w +
          Math.max(
            0,
            ...(d.modules?.converter?.recipes ?? []).map(
              (r: { power?: number }) => -(r.power ?? 0),
            ),
          ),
        0,
      );
    return made >= want + pw.use
      ? ""
      : `Electric engines need ${fmtW(want)}: the battery lasts ${fmtLast(pw.store / (want + pw.use - made))}`;
  }
  stageMenu(src: DragSrc) {
    const e = src.e;
    const rows: MenuRow[] = [];
    const items = stageItems(this.craft);
    const edit = (f: () => void) => () => {
      PartMenu.shared.hide();
      this.pushUndo();
      f();
      this.rebuild();
    };
    if (e > 0) {
      rows.push({
        kind: "button",
        label: "Execute this stage first",
        act: edit(() => moveStage(this.craft, e, 0)),
      });
    }
    if (src.ids && (items[e]?.length ?? 0) > 1) {
      rows.push({
        kind: "button",
        label: "Ungroup: its own stage",
        act: edit(() => splitItem(this.craft, src.ids!, e + 1)),
      });
    }
    if (!rows.length) rows.push({ kind: "info", text: "Fires first" });
    return {
      title: `Stage ${e + 1}`,
      sub: compile(this.craft).labels[e] ?? "",
      rows,
    };
  }
}
