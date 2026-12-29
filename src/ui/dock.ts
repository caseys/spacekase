/**
 * The dock: flight on a phone. One bar at the bottom holds the throttle, the ball, four figures and the button for the
 * moment (app/dockNow.ts says which); over it the SAS and ship buttons, the map and the list. A line above says what
 * matters now, an alarm or a burn, and is gone otherwise. The list opens the other palettes one at a time, in a sheet.
 * On its side the bar is split over the two lower corners. The ball and its buttons are the nav cluster's own (dock.css).
 */
import type { CrewMember } from "../crew/roster";
import { MUTE, type EnvironmentPanel, type EnvTab } from "./environment";
import { Face } from "./face";
import type { StagingPanel } from "./hud";
import type { NavCluster } from "./navCluster";
import { StepButton, type Act, type Step } from "./nextStep";

export interface Figure {
  label: string;
  unit: string;
  value: string;
  tone?: "aim" | "warn" | "danger";
}
type Page =
  | "part"
  | "mission"
  | "burn"
  | "warp"
  | "stages"
  | "supplies"
  | "orbit"
  | "air"
  | "rad"
  | "alarms"
  | "crew"
  | "view"
  | "mods";
export interface DockData {
  figures: Figure[];
  /** What the button at the right is for. */
  step: Step | null;
  /** The stage burning, or the first to fire, and how much of its fuel is left, 0..1 (null: it has none). */
  stage: { n: number | null; fuel: number | null };
  /** What a plane has in place of stages: the name of that page. */
  goesBy: string | null;
  /** Null: no engine to throttle. */
  throttle: number | null;
  /** Who is aboard and can go out. */
  crew: CrewMember[];
  /** What sounds now, and how many more there are. */
  alarm: { text: string; more: number } | null;
  burn: string | null;
  /** The clock's speed; shown: worth a button of its own. */
  warp: { text: string; shown: boolean };
  state: string;
  met: string;
}
/** What the list says beside a page; null: the ship has nothing for it. */
export type PageNotes = Partial<Record<Page, string | null>>;
export interface DockActions {
  toggleMap(): void;
  stage(): void;
  goOut(id: string): void;
  /** Dock by itself with the port ahead, or stop that. */
  dock(): void;
  silence(): void;
  nextView(): void;
  resetView(): void;
  toggleInside(): void;
  /** Null: no cabin to sit in. */
  inside(): boolean | null;
  /** Null: there is no flight help here. */ voiceOn(): boolean | null;
  setVoice(on: boolean): void;
  notes(): PageNotes;
}

const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const DOTS =
  '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="2.1"/><circle cx="12" cy="12" r="2.1"/><circle cx="19" cy="12" r="2.1"/></g>';
const WARN = '<path d="M12 3.5 22 20.5H2z"/><path d="M12 10v5M12 17.6v.2"/>';
const FAST = '<path d="M4 5l8 7-8 7zM12 5l8 7-8 7z" fill="currentColor"/>';

const NAMES: Record<Page, string> = {
  part: "Part",
  mission: "Mission",
  alarms: "Alarms",
  burn: "Maneuver",
  stages: "Staging",
  supplies: "Supplies",
  crew: "Crew",
  orbit: "Orbit",
  air: "Air",
  rad: "Radiation",
  warp: "Warp",
  view: "View",
  mods: "Mods",
};
/** The list, in its order (a part's page opens by a tap on the part). */
const LISTED = (Object.keys(NAMES) as Page[]).filter((p) => p !== "part");
const ENV: Page[] = ["mission", "orbit", "air", "rad", "alarms"];

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  html = "",
) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const button = (cls: string, label: string, html: string, act: () => void) => {
  const b = el("button", cls, html);
  b.setAttribute("aria-label", label);
  b.onclick = act;
  return b;
};
const put = (e: Element, s: string) => {
  if (e.textContent !== s) e.textContent = s;
};
const show = (e: HTMLElement, on: boolean) => {
  if (e.hidden === on) e.hidden = !on;
};

export class Dock {
  /** The list's button and the clock's, for the rail. */
  readonly more = button("m-sbtn m-more", "More", svg(DOTS), () =>
    this.open(this.page ? null : "list"),
  );
  readonly clock = button("m-sbtn m-warp", "Warp", svg(FAST), () =>
    this.open(this.page === "warp" ? null : "warp"),
  );
  private readonly clockText = el("b");
  private readonly lever = el("div", "dk-lever", "<i></i><u></u>");
  private readonly figs = [0, 1, 2, 3].map(() => {
    const e = el(
      "div",
      "dk-fig",
      "<small><span></span><em></em></small><b></b>",
    );
    return e;
  });
  private readonly slot = el("div", "dk-slot");
  private readonly stageBox = el("div", "dk-stage");
  private readonly stageN = el("span", "num");
  private readonly fuel = el("div", "dk-fuel", "<i></i>");
  private readonly step: StepButton;
  private readonly out: HTMLButtonElement;
  private outWho = "";
  private act: Act | null | undefined;

  private readonly sheet = el("div", "pal");
  private readonly back: HTMLButtonElement;
  private readonly title = el("b");
  private readonly sub = el("span", "num");
  private readonly body = el("div", "dk-body");
  private readonly list = el("div", "dk-list");
  private readonly rows = new Map<Page, HTMLButtonElement>();
  private readonly views = el("div", "dk-list");
  private page: Page | "list" | null = null;
  /** The palette in the sheet, and where on the page it lives otherwise. */
  private lent: { e: HTMLElement; home: Comment } | null = null;
  private data: DockData | null = null;

  constructor(
    private readonly nav: NavCluster,
    private readonly environment: EnvironmentPanel,
    private readonly staging: StagingPanel,
    /** The line: also the folded burn card's pill in a cockpit on a computer. */
    private readonly line: HTMLElement,
    private readonly a: DockActions,
  ) {
    this.clock.append(this.clockText);
    this.more.dataset.name = "More";
    const acts = nav.actions;
    const crew = () => {
      const c = this.data?.crew ?? [];
      if (c.length === 1) a.goOut(c[0].id);
      else this.open("crew");
    };
    this.step = new StepButton({
      stage: () => a.stage(),
      gear: () => acts.toggleShip("gear"),
      rcs: () => acts.toggleShip("rcs"),
      chute: () => acts.toggleShip("chutes"),
      dock: () => a.dock(),
      brake: (on) => acts.brake(on),
      crew,
    });
    const top = el("div", "dk-top");
    top.append(this.stageN, this.fuel);
    this.stageBox.append(top);
    this.out = button("dk-out", "Go out", "", crew);
    this.lever.setAttribute("role", "slider");
    this.lever.setAttribute("aria-label", "Throttle");
    this.bindLever();
    const pair = (cls: string, n: number) => {
      const p = el("div", `dk-pair ${cls}`);
      p.append(...this.figs.slice(n, n + 2));
      return p;
    };
    nav.root.append(this.lever, pair("l", 0), pair("r", 2), this.slot);

    this.sheet.id = "dockSheet";
    this.sheet.hidden = true;
    const hd = el("div", "dk-head");
    this.back = button(
      "dk-back",
      "Back",
      svg('<path d="M15 5l-7 7 7 7"/>'),
      () => this.open("list"),
    );
    hd.append(
      this.back,
      this.title,
      this.sub,
      button("dk-x", "Close", svg('<path d="M6 6l12 12M18 6L6 18"/>'), () =>
        this.open(null),
      ),
    );
    this.sheet.append(hd, this.body);
    for (const p of LISTED) {
      const r = el(
        "button",
        "dk-row",
        `<span>${NAMES[p]}</span><b class="num"></b>`,
      );
      r.onclick = () => this.open(p);
      this.rows.set(p, r);
      this.list.append(r);
    }
    document.body.append(this.sheet);
    // Map drags and the wheel stay off it.
    this.sheet.addEventListener("wheel", (e) => e.stopPropagation(), {
      passive: true,
    });
    new ResizeObserver(() => this.layout()).observe(this.sheet);
    addEventListener("resize", () => this.layout());
    // The list goes with a tap elsewhere; a page stays, to fly by.
    document.addEventListener(
      "pointerdown",
      (e) => {
        const t = e.target as Node;
        if (
          this.page === "list" &&
          !this.sheet.contains(t) &&
          !this.nav.root.contains(t)
        )
          this.open(null);
      },
      true,
    );
    line.addEventListener("click", (e) => {
      if (!document.body.classList.contains("mobile")) return;
      if (!this.data?.alarm) this.open("burn");
      else if ((e.target as Element).closest(".dk-mute")) this.a.silence();
      else {
        // (the map has no page for them)
        if (document.body.classList.contains("columned")) this.a.toggleMap();
        this.open("alarms");
      }
    });
  }

  /** A drag moves the lever from where it is, so taking hold of it changes nothing; a tap sets it there. */
  private bindLever() {
    const L = this.lever;
    const grip = L.lastElementChild as HTMLElement;
    let from: { id: number; y: number; f: number; moved: boolean } | null =
      null;
    const set = (f: number) => {
      f = f < 0.02 ? 0 : f > 0.98 ? 1 : Math.round(f * 100) / 100;
      this.throttle(f);
      this.nav.actions.setThrottle(f);
    };
    const travel = () => L.clientHeight - grip.offsetHeight;
    L.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      L.setPointerCapture(e.pointerId);
      from = {
        id: e.pointerId,
        y: e.clientY,
        f: this.data?.throttle ?? 0,
        moved: false,
      };
      this.held = true;
    });
    L.addEventListener("pointermove", (e) => {
      if (e.pointerId !== from?.id) return;
      const dy = from.y - e.clientY;
      if (!from.moved && Math.abs(dy) < 4) return;
      from.moved = true;
      set(Math.max(0, Math.min(1, from.f + dy / travel())));
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== from?.id) return;
      if (!from.moved && e.type === "pointerup") {
        const b = L.getBoundingClientRect();
        const at = (b.bottom - grip.offsetHeight / 2 - e.clientY) / travel();
        // (near an end is the end: full and off are what is asked for most)
        set(at < 0.15 ? 0 : at > 0.85 ? 1 : at);
      }
      from = null;
      this.held = false;
    };
    L.addEventListener("pointerup", end);
    L.addEventListener("pointercancel", end);
  }
  private held = false;
  private thr = -1;
  private throttle(f: number) {
    const pc = Math.round(f * 100);
    if (pc === this.thr) return;
    this.thr = pc;
    if (this.data?.throttle != null) this.data.throttle = f;
    this.lever.style.setProperty("--f", String(f));
    this.lever.setAttribute("aria-valuenow", String(pc));
    put(this.lever.lastElementChild!, String(pc));
  }

  /** The brake is the ball's own pedal: it sits here while it is what comes next, else under the ball. */
  private place(act: Act | null) {
    if (act === this.act) return;
    const { pedal } = this.nav;
    if (this.act === "brake") {
      if (pedal.classList.contains("down")) return; // (not from under a finger)
      this.nav.ballHost.append(pedal);
    }
    this.act = act;
    if (act === "stage") this.stageBox.append(this.step.root);
    this.slot.replaceChildren(
      act === "stage"
        ? this.stageBox
        : act === "brake"
          ? pedal
          : act === "crew"
            ? this.out
            : this.step.root,
    );
    show(this.slot, !!act);
  }

  update(d: DockData) {
    this.data = d;
    if (this.page && document.body.matches(".eva, .floating")) this.open(null);
    d.figures.forEach((f, i) => {
      const e = this.figs[i];
      const [name, unit] = e.firstElementChild!.children;
      put(name, f.label);
      put(unit, f.unit);
      // (near its limit "!", past it "!!": not by the color alone)
      const mark = f.tone === "danger" ? "!!" : f.tone === "warn" ? "!" : "";
      put(e.lastElementChild!, mark + f.value);
      const cls = `dk-fig ${f.tone ?? ""}`.trim();
      if (e.className !== cls) e.className = cls;
    });
    show(this.lever, d.throttle !== null);
    if (d.throttle !== null && !this.held) this.throttle(d.throttle);
    this.place(d.step?.act ?? null);
    this.step.show(d.step);
    show(this.stageN, d.stage.n !== null);
    put(this.stageN, String(d.stage.n ?? ""));
    show(this.fuel, d.stage.fuel !== null);
    if (d.stage.fuel !== null) {
      const w = `${Math.round(d.stage.fuel * 100)}%`;
      const bar = this.fuel.firstElementChild as HTMLElement;
      if (bar.style.width !== w) bar.style.width = w;
      this.fuel.classList.toggle("low", d.stage.fuel < 0.15);
    }
    if (d.step?.act === "crew") this.face(d.crew);
    put(this.clockText, d.warp.text);
    show(this.clock, d.warp.shown || this.page === "warp");
    this.say(d);
    // A part tapped on the ship: its page.
    const parts = this.environment.root.classList.contains("parts-on");
    if (parts && this.page !== "part") this.open("part");
    else if (!parts && this.page === "part") this.open(null);
    if (this.page === "list") this.fillList(d);
    else if (this.page === "alarms" && !d.alarm && !this.a.notes().alarms)
      this.open(null);
  }

  private face(crew: CrewMember[]) {
    const who = crew[0];
    const key = `${who?.id} ${crew.length} ${this.out.isConnected}`;
    if (!who || key === this.outWho) return;
    this.outWho = key;
    this.out.replaceChildren(
      new Face(who).el,
      el("span", "", crew.length > 1 ? "CREW" : "GO OUT"),
    );
  }

  private said = "";
  private say(d: DockData) {
    const key = JSON.stringify([d.alarm, d.alarm ? "" : d.burn, this.page]);
    if (key === this.said) return;
    this.said = key;
    // (not over the page that says it)
    const alarm = this.page === "alarms" ? null : d.alarm;
    const burn = !d.alarm && this.page !== "burn" ? d.burn : null;
    const { line } = this;
    const on = !!(alarm ?? burn);
    line.classList.toggle("dk-on", on);
    line.classList.toggle("dk-alarm", !!alarm);
    if (alarm) {
      line.innerHTML = `${svg(WARN)}<b></b><em>${alarm.more ? `+${alarm.more}` : ""}</em><i class="dk-mute" title="Silence">${svg(`<path d="${MUTE}"/>`)}</i>`;
      put(line.querySelector("b")!, alarm.text);
    } else if (burn) {
      const [what, left = ""] = burn.split(" · ");
      line.replaceChildren(el("b"), el("em"));
      put(line.firstElementChild!, what);
      put(line.lastElementChild!, left);
    }
    document.body.classList.toggle("dk-line", on);
  }

  private name(p: Page) {
    return (p === "stages" && this.data?.goesBy) || NAMES[p];
  }
  private fillList(d: DockData) {
    put(this.title, d.state);
    put(this.sub, d.met);
    const notes = this.a.notes();
    for (const [p, r] of this.rows) {
      const n = p === "warp" ? d.warp.text : p === "burn" ? d.burn : notes[p];
      show(r, n !== undefined && n !== null);
      put(r.firstElementChild!, this.name(p));
      put(r.lastElementChild!, n ?? "");
      r.classList.toggle("hot", p === "alarms");
    }
  }

  private viewRows() {
    const inside = this.a.inside();
    const row = (label: string, value: string, act: () => void) => {
      const r = el("button", "dk-row", `<span>${label}</span><b>${value}</b>`);
      r.onclick = () => {
        act();
        this.viewRows();
      };
      return r;
    };
    const on = this.a.voiceOn();
    this.views.replaceChildren(
      row("Next view", "", () => this.a.nextView()),
      row("Default view", "", () => this.a.resetView()),
      ...(inside === null
        ? []
        : [
            row("Cockpit", inside ? "On" : "Off", () => {
              this.open(null);
              this.a.toggleInside();
            }),
          ]),
      ...(on === null
        ? []
        : [row("Voice hints", on ? "On" : "Off", () => this.a.setVoice(!on))]),
    );
  }

  /** What a page shows: one of the game's palettes, or a list of its own. */
  private content(p: Page | "list"): HTMLElement | null {
    if (p === "list") return this.list;
    if (p === "view") {
      this.viewRows();
      return this.views;
    }
    if (p === "burn") return document.getElementById("navpal");
    if (p === "crew") return document.getElementById("crewStrip");
    if (p === "stages" || p === "supplies" || p === "mods")
      return this.staging.root;
    return this.environment.root;
  }

  /** The mods' section was folded: it is unfolded only for its page, and left as it was (the builder has it too). */
  private unfolded = false;
  /** Whether there was anything to do. */
  private foldMods(open: boolean) {
    const which = open ? ".closed" : ":not(.closed)";
    const fold = this.staging.root.querySelector<HTMLElement>(
      `.mods-dock${which} .md-fold`,
    );
    fold?.click();
    return !!fold;
  }

  /** Open a page, or the list; null: shut. */
  open(p: Page | "list" | null) {
    if (p === this.page) return;
    if (this.page === "part" && p !== "part")
      this.environment.root.querySelector<HTMLElement>(".part-x")?.click();
    if (this.unfolded) this.unfolded = !this.foldMods(false);
    if (this.lent) {
      this.lent.home.replaceWith(this.lent.e);
      this.lent = null;
    }
    this.page = p;
    this.environment.only = ENV.includes(p as Page) ? (p as EnvTab) : null;
    this.staging.only =
      p === "supplies" ? "supplies" : p === "stages" ? "staging" : null;
    const e = p && this.content(p);
    show(this.sheet, !!e);
    document.body.classList.toggle("dk-open", !!e);
    this.more.classList.toggle("on", !!e);
    if (!p || !e) {
      this.page = null;
      return this.layout();
    }
    if (e.parentElement && e !== this.list && e !== this.views) {
      const home = document.createComment("in the dock's sheet");
      e.replaceWith(home);
      this.lent = { e, home };
    }
    this.sheet.dataset.page = p;
    show(this.back, p !== "list" && p !== "part");
    put(this.sub, "");
    if (p === "list") {
      if (this.data) this.fillList(this.data);
    } else put(this.title, this.name(p));
    this.body.replaceChildren(e);
    this.body.scrollTop = 0;
    if (p === "mods") this.unfolded = this.foldMods(true);
    this.layout();
  }

  /** Where the middle of the free part of the screen is from the screen's own, px (up, left), and how much smaller it has become. */
  readonly room = { up: 0, left: 0, less: 1 };
  /** px at the top that the corner buttons have. */
  private static readonly TOP = 58;
  /** Only when something has changed: it measures the page. */
  private layout() {
    if (!document.body.classList.contains("mobile")) return;
    if (document.body.classList.contains("columned"))
      return document.body.style.removeProperty("--dk-top");
    const W = innerWidth;
    const H = innerHeight;
    const s = this.sheet.hidden ? null : this.sheet.getBoundingClientRect();
    const nav = this.nav.root.getBoundingClientRect();
    if (H > W) {
      const foot = (nav.height ? nav.top : H - 124) - 54;
      const end = s?.height ? s.top : foot;
      this.room.up = H / 2 - (Dock.TOP + end) / 2;
      this.room.left = 0;
      this.room.less = Math.max(
        1,
        Math.min(1.7, (foot - Dock.TOP) / Math.max(1, end - Dock.TOP)),
      );
      document.body.style.setProperty(
        "--dk-top",
        `${Math.round(H - end + 8)}px`,
      );
    } else {
      this.room.up = s ? H * 0.12 : 0;
      this.room.left = s ? (W - s.left) / 2 : 0;
      this.room.less = s ? 1.25 : 1;
      document.body.style.removeProperty("--dk-top");
    }
  }

  /** The phone's layout begins or ends. */
  use(phone: boolean) {
    this.open(null);
    if (!phone) {
      this.place(null);
      this.act = undefined;
      this.said = "";
      this.line.replaceChildren();
      this.line.classList.remove("dk-on", "dk-alarm");
      document.body.classList.remove("dk-line");
    }
    this.layout();
  }
  /** The map or the builder has the screen, or the dock has it again. */
  aside() {
    this.open(null);
    this.layout();
  }
}
