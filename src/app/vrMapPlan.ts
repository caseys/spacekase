import { DOTS, VrDrum, type Shell } from "../editor/vrDrum";
import type { Aim } from "../render/vrPanel";
import { fmtTime } from "../ui/hud";
import { chartOf, days, ms, tripAt, tripWhy } from "../ui/transferTab";
import type { Offer } from "./transferTab";
import { beckons, blinks, elsewhere } from "../ui/voiceHints";
import type { Window, Windows } from "../sim/transfer";
import { INK, LIT, MUTE, type Glass } from "../render/vrGlass";

/** What the three panes of the planner say, beside the map (render/vrMap.ts). */
export interface PlanNow {
  burn: {
    /** Changes with the burn that is shown. */
    name: string;
    dv: number;
    starts: number;
    length: number;
    axes: { name: string; color: string; dv: number }[];
    /** What comes of it; bad: what is wrong with it. */
    after: string;
    bad: boolean;
    again: boolean;
    auto: boolean;
  } | null;
  /** What can be planned with one press, the one that fits best now, and why nothing can. */
  offers: Offer[];
  next: string | null;
  why: string;
  target: { name: string; rows: [string, string][]; ship: boolean } | null;
  trip: {
    to: string;
    w: Windows | null;
    now: number;
    /** Why it can't be planned from here. */
    why: string | null;
    busy: boolean;
    crew: boolean;
  } | null;
}
export interface PlanDo {
  push(axis: number, by: number): void;
  offer(act: string): void;
  warp(): void;
  auto(): void;
  drop(): void;
  again(): void;
  planTrip(w: Window): void;
  warpTrip(w: Window): void;
  leave(): void;
  /** All the stars on the table, or the map again. */
  stars(): void;
  starsOn(): boolean;
}
const M = 36;
/** Mission Control is talking about that key of the planner, and it is lit just now. */
const calls = (id: string) => beckons(`plan:${id}`);
function head(p: Glass, title: string, right: string, color = MUTE) {
  p.text(title, M, 62, 50, INK, "left", true, 760);
  p.text(right, DOTS - M, 64, 36, color, "right", true);
}
/** A figure with its name over it. */
function fact(p: Glass, x: number, y: number, name: string, value: string) {
  p.text(name, x, y, 28, MUTE, "left", true);
  p.text(value, x, y + 52, 54, INK, "left", true);
}

/** The palette beside the map: the burn in numbers, the target, and when to leave for another world. */
export class VrMapPlan extends VrDrum {
  private step = 10;
  private trip: { to: string; pick: Window; own: boolean } | null = null;
  private chart: { w: Windows; pic: HTMLCanvasElement } | null = null;

  constructor(
    shell: Shell,
    private readonly now: () => PlanNow,
    private readonly to: PlanDo,
  ) {
    super(shell, null);
  }
  protected override keys() {
    return [
      ...["Burn", "Target", "Transfer"].map((name, i) => ({
        name,
        on: this.pane === i,
        act: () => this.show(i),
      })),
      {
        name: "Stars",
        on: this.to.starsOn(),
        act: () => this.to.stars(),
      },
      {
        name: "Back to the ship",
        on: elsewhere() && blinks(),
        act: () => this.to.leave(),
      },
    ];
  }
  leaf() {}
  protected takes(): Aim | null {
    return null;
  }
  update(dt: number) {
    const n = this.now();
    this.paintRow();
    const [a, b, c] = this.panes;
    if (n.burn) this.burn(a, n.burn);
    else this.offers(a, n);
    this.target(b, n);
    this.transfer(c, n);
    this.spin(dt);
  }

  private burn(p: Glass, b: NonNullable<PlanNow["burn"]>) {
    const { step, to } = this;
    const told = ["+pg", "-pg", "warp", "auto", "del", "again"].filter(calls);
    p.paint(`burn ${JSON.stringify(b)} ${step} ${told.join()}`, () => {
      head(p, b.name, b.after, b.bad ? "#ff8a75" : LIT);
      fact(p, M, 140, "BURN", `${b.dv.toFixed(b.dv < 100 ? 1 : 0)} m/s`);
      fact(p, M + 440, 140, "LASTS", fmtTime(b.length));
      fact(p, M + 800, 140, "STARTS IN", fmtTime(Math.max(0, b.starts)));
      const h = 128;
      b.axes.forEach((a, i) => {
        const y = 262 + i * (h + 14);
        p.card(M, y, DOTS - 2 * M, h);
        p.g.fillStyle = a.color;
        p.g.beginPath();
        p.g.roundRect(M + 22, y + 26, 12, h - 52, 6);
        p.g.fill();
        p.text(a.name, M + 60, y + h / 2, 40, INK, "left", true, 330);
        const key = (x: number, s: string, way: number) => {
          const lit = !i && told.includes(way > 0 ? "+pg" : "-pg");
          p.button(
            {
              x,
              y: y + 12,
              w: 150,
              h: h - 24,
              act: () => to.push(i, way * this.step),
            },
            s,
            "",
            lit ? "on" : "plain",
          );
        };
        key(DOTS - M - 652, "−", -1);
        p.text(
          a.dv.toFixed(1),
          DOTS - M - 332,
          y + h / 2,
          52,
          a.color,
          "center",
          true,
        );
        key(DOTS - M - 162, "+", 1);
      });
      const y = 262 + 3 * (h + 14) + 16;
      type Look = "on" | "plain" | "main";
      const lit = (id: string, or: Look = "plain"): Look =>
        told.includes(id) ? "on" : or;
      // (what blinks is alone in its color)
      const main = told.length ? "plain" : "main";
      const foot: [string, () => void, Look][] = [
        [
          `Step ${step}`,
          () => (this.step = step === 100 ? 1 : step * 10),
          "plain",
        ],
        ["Delete", () => to.drop(), lit("del")],
      ];
      if (b.again)
        foot.push(["Plan again", () => to.again(), lit("again", main)]);
      else
        foot.push(
          ["» Warp", () => to.warp(), lit("warp")],
          ["Auto burn", () => to.auto(), b.auto ? "on" : lit("auto", main)],
        );
      const w = (DOTS - 2 * M - (foot.length - 1) * 16) / foot.length;
      foot.forEach(([s, act, look], i) =>
        p.button(
          { x: M + i * (w + 16), y, w, h: p.H - y - 30, act },
          s,
          "",
          look,
        ),
      );
    });
  }
  /** No burn yet: the ones that can be had at a press. */
  private offers(p: Glass, n: PlanNow) {
    const told = n.offers.find((o) => calls(o.act))?.act;
    const first = (o: Offer) => o.ready && o.act === n.next;
    const key = `${JSON.stringify(n.offers)} ${n.next} ${n.why} ${told}`;
    p.paint(`offers ${key}`, () => {
      head(p, "Plan a burn", "");
      const say = n.why || "Touch your path, or take one of these";
      const color = n.why ? LIT : MUTE;
      p.text(say, M, 140, 40, color, "left", false, DOTS - 2 * M);
      const w = (DOTS - 2 * M - 20) / 2;
      [...n.offers]
        .sort((a, b) => +first(b) - +first(a))
        .forEach((o, i) =>
          p.button(
            {
              x: M + (i % 2) * (w + 20),
              y: 200 + Math.floor(i / 2) * 190,
              w,
              h: 170,
              ...(o.ready && { act: () => this.to.offer(o.act) }),
            },
            o.label,
            o.note,
            o.act === told ? "on" : first(o) ? "main" : "plain",
          ),
        );
    });
  }
  private target(p: Glass, n: PlanNow) {
    const { target: t } = n;
    const all = n.offers.filter((o) =>
      ["planes", "intercept", "match"].includes(o.act),
    );
    p.paint(`target ${JSON.stringify([t, all, n.why])}`, () => {
      head(p, t ? t.name : "Target", t ? "TARGET" : "", "#8ff0b0");
      if (!t) {
        p.text(
          "Touch a world or a ship on the map",
          DOTS / 2,
          500,
          46,
          MUTE,
          "center",
        );
        return;
      }
      t.rows.slice(0, 5).forEach(([a, b], i) => {
        const y = 130 + i * 118;
        p.card(M, y, DOTS - 2 * M, 100);
        p.text(a, M + 34, y + 50, 38, MUTE, "left", false, 560);
        p.text(b, DOTS - M - 34, y + 50, 46, INK, "right", true, 560);
      });
      if (n.why)
        p.text(n.why, DOTS / 2, 725, 32, LIT, "center", false, DOTS - 2 * M);
      const w = (DOTS - 2 * M - (all.length - 1) * 16) / all.length;
      all.forEach((o, i) =>
        p.button(
          {
            x: M + i * (w + 16),
            y: 760,
            w,
            h: p.H - 790,
            ...(o.ready && {
              act: () => {
                this.to.offer(o.act);
                this.show(0);
              },
            }),
          },
          o.label,
          o.note,
        ),
      );
    });
  }

  /** The trip picked: the first good one, until another is. */
  private picked(t: NonNullable<PlanNow["trip"]>) {
    const { trip } = this;
    if (!t.w) return null;
    if (trip?.to === t.to && trip.own && trip.pick.td > t.now) return trip.pick;
    const pick = t.w.best.find((b) => b.td > t.now);
    this.trip = pick ? { to: t.to, pick, own: false } : null;
    return pick ?? null;
  }
  private choose(t: NonNullable<PlanNow["trip"]>, u: number, v: number) {
    const pick = tripAt(t.w!, u, v);
    if (pick) this.trip = { to: t.to, own: true, pick };
  }
  private transfer(p: Glass, n: PlanNow) {
    const { trip: t } = n;
    const pick = t && this.picked(t);
    const hour = t && Math.floor(t.now / 3600);
    p.paint(
      `trip ${t?.to} ${t?.w?.t0} ${pick?.td} ${pick?.tof} ${hour} ${t?.why} ${t?.busy} ${t?.crew}`,
      () => {
        head(p, t ? `To ${t.to}` : "Transfer", t ? "WHEN TO LEAVE" : "", LIT);
        if (!t?.w || !pick) {
          p.text(
            t
              ? `Looking for ways to ${t.to}…`
              : "Pick another planet as your target",
            DOTS / 2,
            500,
            46,
            MUTE,
            "center",
          );
          return;
        }
        const { w } = t;
        const [x, y, cw, ch] = [M + 60, 120, DOTS - 2 * M - 60, 480];
        const { g } = p;
        g.save();
        g.beginPath();
        g.roundRect(x, y, cw, ch, 22);
        g.clip();
        if (this.chart?.w !== w) this.chart = { w, pic: chartOf(w) };
        g.drawImage(this.chart.pic, x, y, cw, ch);
        const px = x + ((pick.td - w.t0) / (w.t1 - w.t0)) * cw;
        const py = y + (1 - (pick.tof - w.f0) / (w.f1 - w.f0)) * ch;
        g.strokeStyle = LIT;
        g.lineWidth = 8;
        g.beginPath();
        g.arc(px, py, 20, 0, 7);
        g.stroke();
        g.restore();
        p.spots.push({
          x,
          y,
          w: cw,
          h: ch,
          slide: (u, v) => this.choose(t, u, v),
        });
        g.save();
        g.translate(M + 18, y + ch / 2);
        g.rotate(-Math.PI / 2);
        p.text("LENGTH OF TRIP", 0, 0, 28, MUTE, "center", true);
        g.restore();
        const under = y + ch + 30;
        p.text("Now", x, under, 30, MUTE);
        p.text("LEAVE IN", x + cw / 2, under, 28, MUTE, "center", true);
        p.text(days(w.t1 - t.now), x + cw, under, 30, MUTE, "right");
        fact(p, M, 690, "LEAVE IN", days(pick.td - t.now));
        fact(p, M + 330, 690, "TRIP", days(pick.tof));
        fact(p, M + 600, 690, "BURNS", `${ms(pick.out + pick.in)} m/s`);
        const why = tripWhy(t.why, t.crew, pick.tof);
        if (why) p.text(why, M, 806, 32, "#ff8a75", "left", false, 1200);
        const wide = (DOTS - 2 * M - 16) / 2;
        const key = { y: 840, w: wide, h: p.H - 866 };
        p.button({ ...key, x: M, act: () => this.to.warpTrip(pick) }, "» Warp");
        p.button(
          {
            ...key,
            x: M + wide + 16,
            ...(!t.why &&
              !t.busy && {
                act: () => {
                  this.to.planTrip(pick);
                  this.show(0);
                },
              }),
          },
          t.busy ? "Planning…" : "Plan burn",
          "",
          "main",
        );
      },
    );
  }
}
