import type { Window, Windows } from "../sim/transfer";

/**
 * The maneuver palette's Transfer tab: when to leave for another planet. A chart of every leaving day (across) against
 * every length of trip (up), bright where it costs least; the best windows under it; and what the trip picked costs.
 * Built once into the palette; main.ts says what to show and does what the buttons ask.
 */
export interface TransferActions {
  plan(w: Window): void;
  warp(w: Window): void;
  remind(w: Window): void;
}
export interface TransferState {
  now: number;
  to: string;
  /** Null: being worked out. */
  w: Windows | null;
  /** Why the burn can't be planned from here (null: it can), and whether it is being worked out. */
  why: string | null;
  busy: boolean;
  /** People are aboard. */ crew: boolean;
}

/** s: longer than this on the way is more than people stand. */
const FAR = 5 * 365 * 86_400;
/** A length of time on a trip, as the palette and the headset's map both say it. */
export const days = (s: number) => {
  const d = s / 86_400;
  return s < 180
    ? "Now"
    : d >= 1000
      ? `${(d / 365).toFixed(d < 3650 ? 1 : 0)} yr`
      : d >= 10
        ? `${Math.round(d)} d`
        : d >= 1
          ? `${d.toFixed(1)} d`
          : `${(s / 3600).toFixed(1)} h`;
};
export const ms = (v: number) => `${Math.round(v).toLocaleString("en-US")}`;
/** Why the burn can't be planned, and what is to be known of a trip that long. */
export const tripWhy = (why: string | null, crew: boolean, tof: number) =>
  [
    why,
    crew &&
      tof > FAR &&
      "Too many years of radiation for a crew: a trip for a probe",
  ]
    .filter(Boolean)
    .join(". ");

/** The chart's picture. Colours: one hue, brightest where it is cheapest; past three times the best it is all the same to anyone. */
export function chartOf(W: Windows) {
  const c = document.createElement("canvas");
  c.width = W.nd;
  c.height = W.nf;
  const g = c.getContext("2d")!;
  const im = g.createImageData(W.nd, W.nf);
  let lo = Infinity;
  for (let k = 0; k < W.out.length; k++)
    lo = Math.min(lo, isFinite(W.out[k]) ? W.out[k] + W.in[k] : Infinity);
  for (let j = 0; j < W.nf; j++) {
    for (let i = 0; i < W.nd; i++) {
      const k = (W.nf - 1 - j) * W.nd + i;
      const s = W.out[k] + W.in[k];
      const f = isFinite(s)
        ? Math.max(0, 1 - Math.log(s / lo) / Math.log(3))
        : 0;
      const o = (j * W.nd + i) * 4;
      const t = Math.floor(f * 9) / 9; // in steps, so that the edges read as contours
      im.data.set([12 + t * t * 190, 24 + t * 212, 46 + t * 205, 255], o);
    }
  }
  g.putImageData(im, 0, 0);
  return c;
}
/** The trip at a place on the chart (u across, v down, 0 to 1), or null where there is none. */
export function tripAt(W: Windows, u: number, v: number): Window | null {
  const i = Math.round(Math.max(0, Math.min(1, u)) * (W.nd - 1));
  const j = Math.round(Math.max(0, Math.min(1, 1 - v)) * (W.nf - 1));
  const k = j * W.nd + i;
  return isFinite(W.out[k])
    ? {
        td: W.t0 + ((W.t1 - W.t0) * i) / (W.nd - 1),
        tof: W.f0 + ((W.f1 - W.f0) * j) / (W.nf - 1),
        out: W.out[k],
        in: W.in[k],
      }
    : null;
}

export class TransferTab {
  readonly root = document.createElement("div");
  private readonly cv = document.createElement("canvas");
  private readonly list: HTMLDivElement;
  private readonly out: HTMLDivElement;
  private readonly why: HTMLDivElement;
  private readonly planB: HTMLButtonElement;
  private readonly warpB: HTMLButtonElement;
  private w: Windows | null = null;
  private pick: Window | null = null;
  private drawn = "";
  /** The pick is one of the windows, not a place on the chart. */ private own = true;
  private img: HTMLCanvasElement | null = null;
  constructor(a: TransferActions) {
    this.root.className = "tr-tab";
    this.root.innerHTML =
      '<div class="tr-chart"><span class="tr-y lbl">TRIP</span><div class="tr-busy"></div></div><div class="tr-x lbl"><span></span><span>LEAVE IN</span><span></span></div>' +
      '<div class="tr-list"></div><div class="tr-out"></div><div class="nd-why"></div><div class="row nd-foot"></div>';
    const q = <T extends HTMLElement>(s: string) =>
      this.root.querySelector<T>(s)!;
    q(".tr-chart").prepend(this.cv);
    this.cv.title =
      "Bright: cheap. Pick a day to leave (across) and a length of trip (up)";
    this.list = q(".tr-list");
    this.out = q(".tr-out");
    this.why = q(".nd-why");
    const btn = (t: string, tip: string, f: (w: Window) => void) => {
      const b = document.createElement("button");
      b.textContent = t;
      b.title = tip;
      b.onclick = (e) => {
        e.stopPropagation();
        if (this.pick) f(this.pick);
      };
      q(".nd-foot").append(b);
      return b;
    };
    this.warpB = btn("» Warp", "Warp to just before it is time to leave", (w) =>
      a.warp(w),
    );
    btn("⏰", "Remind me when it is time to leave", (w) => a.remind(w));
    this.planB = btn(
      "Plan burn",
      "Work out the burn that leaves for it then",
      (w) => a.plan(w),
    );
    const at = (e: PointerEvent) => {
      const W = this.w;
      const r = this.cv.getBoundingClientRect();
      const pick =
        W &&
        tripAt(
          W,
          (e.clientX - r.left) / r.width,
          (e.clientY - r.top) / r.height,
        );
      if (pick) {
        this.pick = pick;
        this.own = false;
        this.drawn = "";
      }
    };
    this.cv.onpointerdown = (e) => {
      e.stopPropagation();
      this.cv.setPointerCapture(e.pointerId);
      at(e);
    };
    this.cv.onpointermove = (e) => {
      if (e.buttons) at(e);
    };
  }
  update(s: TransferState) {
    if (s.w !== this.w) {
      this.w = s.w;
      this.img = s.w && chartOf(s.w);
      // The window picked is still the one picked, though worked out anew.
      const was = this.pick;
      if (!s.w) this.pick = null;
      else if (was && this.own) {
        this.pick = s.w.best.reduce<Window | null>(
          (a, b) =>
            !a ||
            (was.name
              ? b.name === was.name
              : Math.abs(b.td - was.td) < Math.abs(a.td - was.td))
              ? b
              : a,
          null,
        );
      }
      this.drawn = "";
    }
    const W = this.w;
    if (W && (!this.pick || this.pick.td < s.now)) {
      this.pick = W.best.find((b) => b.td > s.now) ?? null;
      this.own = true;
      this.drawn = "";
    }
    const p = this.pick;
    const can = !!p && !s.why && !s.busy;
    this.root.classList.toggle("busy", !W);
    if (this.planB.disabled === can) this.planB.disabled = !can;
    if (this.warpB.disabled !== !p) this.warpB.disabled = !p;
    const why = tripWhy(s.why, s.crew, p?.tof ?? 0);
    const key = `${s.to}|${why}|${s.busy}|${W ? Math.floor(s.now / 3600) : ""}|${p?.td}|${p?.tof}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.planB.textContent = s.busy ? "Planning…" : "Plan burn";
    this.why.textContent = why;
    this.root.querySelector(".tr-busy")!.textContent = W
      ? ""
      : `Looking for ways to ${s.to}…`;
    const ends = this.root.querySelectorAll(".tr-x span");
    ends[0].textContent = W ? days(W.t0 - s.now) : "";
    ends[2].textContent = W ? days(W.t1 - s.now) : "";
    this.list.replaceChildren(
      ...(W?.best ?? [])
        .filter((b) => b.td > s.now)
        .slice(0, 3)
        .map((b, i) => {
          const e = document.createElement("button");
          e.className = "nd-item";
          e.classList.toggle("on", b === p);
          e.innerHTML = `<span class="nd-name">${b.name ?? ["Next", "Then", "Later"][i]}</span><span class="num">${days(b.name ? b.tof : b.td - s.now)}</span><span class="nd-val num">${ms(b.out + b.in)} m/s</span>`;
          e.title = b.name
            ? "How long it is on the way, and what it costs: leaving, and stopping in an orbit round the star"
            : "When to leave, and what it costs: leaving, and stopping where it comes by, above a low orbit";
          e.onclick = (ev) => {
            ev.stopPropagation();
            this.pick = b;
            this.own = true;
            this.drawn = "";
          };
          return e;
        }),
    );
    const tile = (k: string, v: string, u = "") =>
      `<div><span class="lbl">${k}</span><span class="num">${v}<span class="unit">${u}</span></span></div>`;
    this.out.innerHTML = p
      ? `<div class="nd-stats tr-4">${tile("LEAVE IN", days(p.td - s.now))}${tile("TRIP", days(p.tof))}${tile("TO LEAVE", ms(p.out), "m/s")}${tile("TO STOP", ms(p.in), "m/s")}</div>`
      : "";
    // The chart, sharp on any screen.
    const k = devicePixelRatio;
    const w = Math.round((this.cv.clientWidth || 220) * k);
    const h = Math.round((this.cv.clientHeight || 96) * k);
    if (this.cv.width !== w || this.cv.height !== h) {
      this.cv.width = w;
      this.cv.height = h;
    }
    const g = this.cv.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    if (!W || !this.img) return;
    g.drawImage(this.img, 0, 0, w, h);
    const X = (td: number) => ((td - W.t0) / (W.t1 - W.t0)) * w;
    const Y = (f: number) => (1 - (f - W.f0) / (W.f1 - W.f0)) * h;
    g.fillStyle = "rgba(0,0,0,.6)";
    g.fillRect(0, 0, Math.max(0, X(s.now)), h); // gone by
    if (!p) return;
    g.strokeStyle = "#ffb43c";
    g.lineWidth = k;
    g.beginPath();
    g.moveTo(X(p.td), 0);
    g.lineTo(X(p.td), h);
    g.moveTo(0, Y(p.tof));
    g.lineTo(w, Y(p.tof));
    g.globalAlpha = 0.45;
    g.stroke();
    g.globalAlpha = 1;
    g.lineWidth = 2 * k;
    g.beginPath();
    g.arc(X(p.td), Y(p.tof), 4.5 * k, 0, 7);
    g.stroke();
  }
}
