/** Its parachutes: opened, by themselves too, how far they are out, cut. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { attachedAt, chuteAt, type Compiled } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import { norm, dot, len } from "./vec";
import { groundAt } from "./groundAt";
import { faulted, numberOr } from "./values";
import { chuteOpen } from "./limits";
import { waveDrag } from "./aero";
import type { Flight } from "./flight";

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "def"
  | "stageIdx"
  | "say"
  | "t"
  | "mode"
  | "mods"
  | "fitted"
  | "breathing"
  | "r"
  | "airflow"
  | "body"
  | "mass"
>;

/** The parachutes: opened, torn and cut, and how much each holds. One piece of a `Flight` (`flight.chutes`). */
export class Chutes {
  constructor(private readonly ship: Ship) {}
  chuteT: number[] = []; // per chute: deploy time, NaN packed, -Infinity torn
  deployChute(part: number) {
    const i = this.ship.def.chutes.findIndex((c) => c.part === part);
    if (i < 0) return;
    const c = this.ship.def.chutes[i];
    if (!attachedAt(this.ship.def, c.seg, this.ship.stageIdx)) return;
    if (!isNaN(this.chuteT[i])) {
      return this.ship.say(
        this.chuteT[i] === -Infinity
          ? "Parachute is torn"
          : "Parachute already open",
      );
    }
    if (faulted(this.ship.def.parts, part, "chute"))
      return this.ship.say("Parachute not working");
    this.chuteT[i] = this.ship.t;
    this.ship.say("Parachute deployed");
  }
  /** Parachutes switched to open by themselves: on the way down, low enough, and when opening now wouldn't tear them. */
  autoChutes() {
    if (this.ship.mode !== "flight") return;
    const armed = this.ship.def.chutes.flatMap((c, i) => {
      const m = this.ship.mods.get(c.part)?.autoOpen;
      return m?.on &&
        isNaN(this.chuteT[i]) &&
        this.ship.fitted(c.part) &&
        !faulted(this.ship.def.parts, c.part, "chute")
        ? [
            {
              c,
              i,
              below: partDef(this.ship.def.parts[c.part].def).modules!.autoOpen
                .below as number,
            },
          ]
        : [];
    });
    if (!armed.length || this.ship.breathing.air() <= 0) return;
    const up = norm(this.ship.r);
    const vrel = this.ship.airflow.overAir();
    if (dot(vrel, up) > -5) return;
    const h =
      len(this.ship.r) -
      groundAt(this.ship.body, norm(this.ship.breathing.fixedOf())).R;
    const due = armed.filter((a) => h < a.below);
    if (!due.length) return;
    // Try it: the fall slowing as they open, against the load each can take (less a margin).
    const limit = Math.min(
      ...due.map(({ c }) =>
        numberOr("chuteLimit", c.maxQ, this.ship.def.parts[c.part].def),
      ),
    );
    const rho = this.ship.breathing.air();
    const m = this.ship.mass;
    const k = this.ship.stageIdx;
    const g = this.ship.body.mu / dot(this.ship.r, this.ship.r);
    const A = due.reduce((a, { c }) => a + c.cdA, 0);
    const bare =
      this.ship.def.cd[k] * this.ship.def.area[k] * this.ship.def.back[k]; // down, tail first
    const open = this.chuteArea();
    const sound = this.ship.airflow.sound();
    let v = len(vrel);
    for (let s = 0; s < 8; s += 0.05) {
      const q = 0.5 * rho * v * v;
      if (q * chuteOpen(s) > 0.8 * limit) return;
      v = Math.max(
        0,
        v +
          (g -
            (q *
              (bare * waveDrag(v / sound, this.ship.def.wave[k]) +
                open +
                A * chuteOpen(s))) /
              m) *
            0.05,
      );
    }
    for (const { i } of due) this.chuteT[i] = this.ship.t;
    this.ship.say(due.length > 1 ? "Parachutes opening" : "Parachute opening");
  }
  /** The canopy burned away (the renderer's cloth caught fire): no more drag from it. */
  cutChute(part: number) {
    const i = this.ship.def.chutes.findIndex((c) => c.part === part);
    if (i < 0 || !isFinite(this.chuteT[i])) return;
    this.chuteT[i] = -Infinity;
    this.ship.say("Parachute burned away");
  }

  /** How far parachute i is open, 0..1. 0: packed, torn, or gone with its stage. */
  chuteFrac(i: number) {
    const t0 = this.chuteT[i];
    if (
      !isFinite(t0) ||
      !attachedAt(
        this.ship.def,
        this.ship.def.chutes[i].seg,
        this.ship.stageIdx,
      )
    )
      return 0;
    return chuteOpen(this.ship.t - t0);
  }
  /** Open parachute drag area (Cd·A, m²) of attached chutes, along the air: a cluster's lean out of line loses a little. */
  chuteArea() {
    const open = this.ship.def.chutes.map((_, i) => this.chuteFrac(i));
    const pull =
      open.filter((f) => f > 0).length > 1
        ? clusterPull(this.ship.def, open)
        : null;
    let A = 0;
    this.ship.def.chutes.forEach(
      (c, i) => (A += c.cdA * open[i] * (pull?.[i] ?? 1)),
    );
    return A;
  }
}

/** A canopy in a cluster: how high it hangs along the air, where it hangs across it (from its lines' attach point), how wide it is open, and how far its middle is from that point (all m). */
export interface Hung {
  h: number;
  x: number;
  y: number;
  r: number;
  L: number;
}
/**
 * How far each canopy of a cluster leans out across the air, [x, y] each, so that they don't overlap: those that hang at about one
 * height, closer than their two radii, are pushed apart till they just touch. Pivoting on their lines, two spread like a V, three
 * like a trefoil. Alike ones that hang at one place go round evenly. No cloth meets cloth: only middles and radii.
 */
export function spread(c: Hung[]): [number, number][] {
  const o = c.map((): [number, number] => [0, 0]);
  for (let it = 0; it < 8; it++) {
    for (let i = 0; i < c.length; i++) {
      for (let j = i + 1; j < c.length; j++) {
        const a = c[i];
        const b = c[j];
        if (!(a.r > 0 && b.r > 0) || Math.abs(a.h - b.h) > 0.5 * (a.r + b.r))
          continue;
        let dx = a.x + o[i][0] - b.x - o[j][0];
        let dy = a.y + o[i][1] - b.y - o[j][1];
        let d = Math.hypot(dx, dy);
        const need = 1.02 * (a.r + b.r);
        if (d >= need) continue;
        if (d < 1e-3) {
          // in one place: round evenly, by their order
          const t = (2 * Math.PI * i) / c.length;
          dx = Math.cos(t);
          dy = Math.sin(t);
          d = 1;
        }
        const push = (need - Math.max(d, 1e-3)) / 2 / d;
        o[i][0] += dx * push;
        o[i][1] += dy * push;
        o[j][0] -= dx * push;
        o[j][1] -= dy * push;
      }
    }
  }
  // (a line can lean no further than flat)
  return o.map(([x, y], i) => {
    const l = Math.hypot(x, y);
    const most = 0.9 * c[i].L;
    return l > most ? [(x * most) / l, (y * most) / l] : [x, y];
  });
}
/** How far an open canopy's middle hangs from its lines' attach point, by its radius (the cloth's shape, render/chuteCloth). */
export const HANG = 1.85;
/** For each parachute, the share of its drag along the air as its cluster spreads (cos of its lean): 1 alone. open: how far each is open, 0..1. Air along the ship's nose. */
export function clusterPull(def: Compiled, open: number[]): number[] {
  const hung = def.chutes.map((c, i): Hung => {
    const p = def.parts[c.part];
    const at = chuteAt(p);
    const R = c.radius;
    return {
      h: p.pos[1] + at[1] + HANG * R,
      x: p.pos[0] + at[0],
      y: p.pos[2] + at[2],
      r: open[i] > 0 ? 0.98 * R * Math.sqrt(open[i]) : 0,
      L: HANG * R,
    };
  });
  return spread(hung).map(([x, y], i) => {
    const s = Math.hypot(x, y) / hung[i].L;
    return Math.sqrt(1 - Math.min(1, s * s));
  });
}
