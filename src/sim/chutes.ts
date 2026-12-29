/** Its parachutes: opened, by themselves too, how far they are out, cut. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { attachedAt, chuteAt, orient, type Compiled } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import {
  add,
  cross,
  dot,
  len,
  norm,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";
import { seeded } from "./seeded";
import { groundAt } from "./groundAt";
import { faulted, numberOr } from "./values";
import {
  CHUTE_FULL,
  CHUTE_LEAST,
  CHUTE_REEFED,
  chuteAge,
  chuteLoad,
  chuteOpen,
} from "./limits";
import { dragOf } from "./aero";
import type { Flight } from "./flight";
import { G0 } from "../config";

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
  | "altitude"
  | "body"
  | "mass"
  | "q"
  | "thrustDv"
  | "meeting"
  | "crew"
  | "w"
  | "massProps"
  | "wear"
>;

/** Pa: air that pushes this hard holds a canopy wide open. Pushed less, it is only as far open as its share of this. (A light probe sinks under its own at 5 Pa.) */
const FILLS = 2;
/** How far open a canopy counts as that nothing fills: less than any that opens (CHUTE_LEAST), and not packed. */
const LOOSE = 0.001;
/** rad the ship may turn, all in all, under a loose canopy before it is wound up in the lines; and what each m/s of its engines past the canopy counts as. */
const WINDS_UP = 0.35;
const PER_MS = 0.07;
/** s from the opening until a loose canopy has run out and come back, so that it can be round the ship. */
const COMES_BACK = 8;
/** The charge that throws a pack out: its speed, m/s; how far off the pack's axis, rad; the turn that gives a capsule, rad/s. */
const MORTAR = { speed: 35, off: 0.12, usual: 0.1 };
/** When a thrown canopy turns the ship, s from the opening, and how much, of the first time: fired, at the end of its lines, and swinging back. */
const TUGS = [
  { at: 0, of: 1 },
  { at: 1, of: 0.8 },
  { at: 4, of: 0.8 },
  { at: 7, of: 0.6 },
  { at: 11, of: 0.4 },
];
/** rad/s the first gives a capsule in thick air, and without any (more than is real, to set it moving); and the Pa between. */
const LEAST_KICK = 0.05;
const MOST_KICK = 0.3;
const THIN = 100;
/** The share of its turning that a canopy out in space takes from the ship, 1/s. */
const TAKEN = 0.3;
/** s after the opening that SAS can't hold it well, and the share it loses at most: in no air. */
const SAS_LOST = { for: 14, most: 0.9 };
/** How a ship rocks as its canopy takes hold: rad at first, s for each swing, s to fade to a third. */
const ROCK = { lean: 0.1, period: 2.2, fades: 2 };
/** In chuteT: wound round the ship. A number, unlike the others, so that saves and what is sent to others keep it. */
export const TANGLED = -1e12;
/** Is it out, by its chuteT: neither packed nor torn, cut or tangled? */
export const isOut = (t: number) => Number.isFinite(t) && t !== TANGLED;
/** How far open air that pushes at q Pa can hold a canopy, 0..1. */
const holdsOpen = (q: number) => Math.min(1, q / FILLS);
/** How far one is open, 0..1, by its age (s, as its chuteT has it), in air that pushes at q Pa. */
export const openShare = (age: number, half: number | undefined, q: number) =>
  Math.min(chuteOpen(age, half), Math.max(LOOSE, holdsOpen(q)));
/** m over the ground: under this a parachute that opens by itself does so even if it tears, or breaks the ship. */
const LAST_CHANCE = 1000;
/** Of what tears a canopy, and of the g that breaks the ship (wear.ts takesG), the most at which one opens by itself. */
const SPARE = 0.8;
/** s after a canopy is thrown out that the g is its doing: it stays reefed for the first of them, and pulls hardest as it widens. */
const JUST_OPENED = CHUTE_REEFED + 2;

/** The parachutes: opened, torn and cut, and how much each holds. One piece of a `Flight` (`flight.chutes`). */
export class Chutes {
  constructor(private readonly ship: Ship) {}
  /** Per chute: when it was opened, or as long ago as it takes to fill as far as it has; NaN packed, -Infinity torn, Infinity cut loose once down, TANGLED. */
  chuteT: number[] = [];
  /** Per chute: how far the ship has turned under it while it was loose, rad. */
  wound: number[] = [];
  /** Per chute: when it was thrown out, t. */
  thrown: number[] = [];
  /** It has said that it holds one back that would tear. */
  private waits = false;
  deployChute(part: number) {
    const i = this.ship.def.chutes.findIndex((c) => c.part === part);
    if (i < 0) return;
    const c = this.ship.def.chutes[i];
    if (!attachedAt(this.ship.def, c.seg, this.ship.stageIdx)) return;
    if (!isNaN(this.chuteT[i])) {
      return this.ship.say(
        this.chuteT[i] === -Infinity
          ? "Parachute is torn"
          : this.chuteT[i] === Infinity
            ? "Parachute is cut: it needs repacking"
            : this.chuteT[i] === TANGLED
              ? "Parachute is tangled: only a spacewalk can free it"
              : "Parachute already open",
      );
    }
    if (faulted(this.ship.def.parts, part, "chute"))
      return this.ship.say("Parachute not working");
    this.open(i);
    this.ship.say("Parachute deployed");
    this.warn();
  }
  /** Was one still on the ship opened within the last JUST_OPENED s? */
  justOpened() {
    return this.thrown.some(
      (t0, i) => this.ship.t - t0 <= JUST_OPENED && this.on(i),
    );
  }
  /** heap: on the pad it can't fill. */
  open(i: number, heap = false) {
    this.chuteT[i] = heap ? -Infinity : this.ship.t;
    this.thrown[i] = this.ship.t;
    this.wound[i] = 0;
  }
  /** Say so if one was just opened and there is no air to fill it. */
  warn() {
    if (
      this.ship.mode !== "landed" &&
      this.chuteT.includes(this.ship.t) &&
      this.held() < CHUTE_LEAST
    )
      this.ship.say(
        "No air to fill the parachute: if the ship turns, it tangles",
      );
  }
  /** Repacked by hand. */
  pack(part: number) {
    const i = this.ship.def.chutes.findIndex((c) => c.part === part);
    this.chuteT[i] = NaN;
    this.wound[i] = 0;
  }
  /** How hard the air pushes at the ship, Pa. */
  private push() {
    const rho = this.ship.breathing.air();
    if (rho <= 0) return 0;
    const v = this.ship.airflow.overAir();
    return 0.5 * rho * dot(v, v);
  }
  /** m over the ground. */
  private height() {
    return (
      len(this.ship.r) -
      groundAt(this.ship.body, norm(this.ship.breathing.fixedOf())).R
    );
  }
  /** How far open the air can hold a canopy now, 0..1. */
  private held() {
    return holdsOpen(this.push());
  }
  /** After each step, from how the ship pointed and what its engines had done before it: what isn't held open falls in, and what is loose winds up as the ship turns. */
  drift(q: Quat, dv: Vec3) {
    const { ship } = this;
    // (on the ground there is another end to it: letGo)
    if (ship.mode === "landed" || ship.meeting.touched) return;
    if (ship.mode === "destroyed" || !this.chuteT.some(isOut)) return;
    const held = this.held();
    const same = q.reduce((a, x, i) => a + x * ship.q[i], 0);
    const turned =
      2 * Math.acos(Math.min(1, Math.abs(same))) +
      PER_MS * len(sub(ship.thrustDv, dv));
    let h: number | undefined;
    this.chuteT.forEach((t, i) => {
      if (!isOut(t) || !this.on(i)) return;
      const { half, fullAt } = ship.def.chutes[i];
      // One that opens all the way only lower down stays reefed till then.
      if (fullAt !== undefined && ship.t - t > CHUTE_REEFED) {
        h ??= this.height();
        if (h > fullAt) this.chuteT[i] = t = ship.t - CHUTE_REEFED;
      }
      if (held < chuteOpen(ship.t - t, half))
        this.chuteT[i] = ship.t - chuteAge(held, half);
      // (the air blows it out straight)
      if (held >= CHUTE_LEAST) return void (this.wound[i] = 0);
      this.wound[i] = (this.wound[i] ?? 0) + turned;
      if (this.wound[i] < WINDS_UP) return;
      // (not before the canopy has run out and come back round the ship)
      if (ship.t - (this.thrown[i] ?? 0) < COMES_BACK) return;
      this.chuteT[i] = TANGLED;
      this.wound[i] = 0;
      ship.say(
        `Parachute tangled: ${
          ship.crew.aboard.length + ship.crew.out.length
            ? "only a spacewalk can free it"
            : "nobody here can free it"
        }`,
      );
    });
  }
  /** The air at q Pa has torn it off. */
  tornOff(i: number, q: number) {
    this.ship.say(
      this.chuteT[i] === TANGLED
        ? "The air has torn off the tangled parachute"
        : `Parachute torn off: deployed too fast (${(q / 1000).toFixed(1)} kPa)`,
    );
    this.chuteT[i] = -Infinity;
  }
  saved() {
    if (!this.chuteT.some((t) => isOut(t) || t === TANGLED)) return {};
    const all = (x: number[]) => this.chuteT.map((_, i) => x[i] ?? 0);
    return { wound: all(this.wound), thrown: all(this.thrown) };
  }
  /**
   * What throwing them out does to the ship in the dt s to come. The charge that fires a pack turns the ship the other way,
   * and where no air carries the canopy off, that jerks at its lines as it reaches their end, and again as it comes back.
   */
  kick(dt: number) {
    const { ship } = this;
    if (ship.mode === "landed" || ship.mode === "destroyed") return;
    if (ship.meeting.touched) return;
    // Out in space the canopy takes up the turning it has caused, SAS or none.
    if (this.jerks)
      ship.w = scale(
        ship.w,
        Math.exp((-TAKEN * dt) / (1 + this.push() / THIN)),
      );
    this.chuteT.forEach((t, i) => {
      if (!isOut(t) || !this.on(i)) return;
      const t0 = this.thrown[i] ?? -Infinity;
      if (!(ship.t - t0 <= TUGS[TUGS.length - 1].at)) return;
      const q = this.push();
      TUGS.forEach(({ at, of }, n) => {
        if (t0 + at < ship.t || t0 + at >= ship.t + dt) return;
        const thin = 1 / (1 + q / THIN);
        if (n && thin < 0.5) return;
        const { com, I } = ship.massProps();
        const c = ship.def.chutes[i];
        const p = ship.def.parts[c.part];
        const arm = sub(add(p.pos, chuteAt(p)), com);
        // The way it is thrown: out of the pack, a little off its axis, another way each time.
        const roll = seeded(t0, i, n);
        const a = 2 * Math.PI * roll();
        const off = MORTAR.off * (0.8 + 0.4 * roll());
        const out = orient(p, [
          Math.sin(off) * Math.cos(a),
          Math.cos(off),
          Math.sin(off) * Math.sin(a),
        ]);
        const J = partDef(p.def).mass * MORTAR.speed;
        const turn = cross(arm, scale(out, -J));
        const real: Vec3 = [turn[0] / I[0], 0, turn[2] / I[2]];
        const rate = len(real);
        if (rate < 1e-9) return;
        // A light probe would spin and a heavy ship not stir: both are brought near to what a capsule does.
        const like = Math.min(
          1.5,
          Math.max(0.5, (rate / MORTAR.usual) ** 0.25),
        );
        const to = (LEAST_KICK + (MOST_KICK - LEAST_KICK) * thin) * of * like;
        ship.w = add(ship.w, scale(real, to / rate));
      });
    });
  }
  /** What SAS gets done of the turning it wants, right after an opening: where the canopy jerks at the ship, little. */
  damped(wants: Vec3): Vec3 {
    if (!this.jerks) return wants;
    const lost = SAS_LOST.most / (1 + this.push() / THIN);
    return add(scale(wants, 1 - lost), scale(this.ship.w, lost));
  }
  /** One was just thrown out, and pulls at the ship: tangled too. */
  private get jerks() {
    return this.chuteT.some(
      (t, i) =>
        (isOut(t) || t === TANGLED) &&
        this.on(i) &&
        this.ship.t - (this.thrown[i] ?? -Infinity) < SAS_LOST.for,
    );
  }
  /** Where the nose of a ship that hangs from its canopies points, up being the way the air pulls: just opened, it rocks. */
  rocked(up: Vec3): Vec3 {
    const { ship } = this;
    const i = this.chuteT.findIndex((t, k) => isOut(t) && this.on(k));
    if (i < 0) return up;
    const age = ship.t - this.chuteT[i];
    if (age > 5 * ROCK.fades) return up;
    const a = 2 * Math.PI * seeded(this.thrown[i] ?? 0, i)();
    const axis = qRotate(ship.q, [Math.cos(a), 0, Math.sin(a)]);
    const lean =
      ROCK.lean *
      Math.exp(-age / ROCK.fades) *
      Math.sin((2 * Math.PI * age) / ROCK.period);
    return norm(add(up, scale(cross(axis, up), lean)));
  }
  /** Still on the ship. */
  private on(i: number) {
    return attachedAt(
      this.ship.def,
      this.ship.def.chutes[i].seg,
      this.ship.stageIdx,
    );
  }
  /** Parachutes switched to open by themselves: on the way down, low enough, and when opening now would neither tear them nor break the ship. */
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
    if (!armed.length) this.waits = false;
    if (!armed.length || this.ship.breathing.air() <= 0) return;
    const up = norm(this.ship.r);
    const vrel = this.ship.airflow.overAir();
    if (dot(vrel, up) > -5) return;
    const h = this.height();
    const due = armed.filter((a) => h < a.below);
    if (!due.length) return;
    // (thin air or none: nothing to open it in)
    if (h > LAST_CHANCE && this.held() < 1) return;
    // Try it: the fall slowing as they open, against the load each can take and the g the ship can (less a margin).
    const limits = due.map(({ c }) =>
      numberOr("chuteLimit", c.maxQ, this.ship.def.parts[c.part].def),
    );
    // (how far each is open s after: one still above its fullAt stays reefed)
    const at = (c: (typeof due)[number]["c"], s: number) =>
      chuteOpen(c.fullAt !== undefined && h > c.fullAt ? 0 : s, c.half);
    const rho = this.ship.breathing.air();
    const m = this.ship.mass;
    const hull = this.ship.airflow.hull;
    const g = this.ship.body.mu / dot(this.ship.r, this.ship.r);
    const bare = hull.cd * hull.area * hull.back; // down, tail first
    const open = this.chuteArea();
    const { body, altitude } = this.ship;
    const air = { rho, sound: this.ship.airflow.sound() };
    let v = len(vrel);
    const wait = (why: string) => {
      if (!this.waits) this.ship.say(why);
      this.waits = true;
    };
    const most = SPARE * this.ship.wear.takesG() * G0;
    for (let s = h > LAST_CHANCE ? 0 : CHUTE_FULL; s < CHUTE_FULL; s += 0.05) {
      const q = 0.5 * rho * v * v;
      if (due.some(({ c }, n) => q * chuteLoad(at(c, s)) > SPARE * limits[n]))
        return wait("Too fast for the parachute: it waits to open");
      const silk = due.reduce((a, { c }) => a + c.cdA * at(c, s), open);
      const held =
        dragOf(body, altitude, v, bare, hull.wave, air) +
        dragOf(body, altitude, v, silk, null, air);
      if ((held * v) / m > most)
        return wait(
          "Too fast for the parachute: its pull would break the ship, so it waits",
        );
      v = Math.max(0, v + (g - (held * v) / m) * 0.05);
    }
    this.waits = false;
    for (const { i } of due) this.open(i);
    this.ship.say(due.length > 1 ? "Parachutes opening" : "Parachute opening");
  }
  /** The canopy burned away (the renderer's cloth caught fire): no more drag from it. */
  cutChute(part: number) {
    const i = this.ship.def.chutes.findIndex((c) => c.part === part);
    if (i < 0 || !isFinite(this.chuteT[i])) return;
    this.chuteT[i] = -Infinity;
    this.ship.say("Parachute burned away");
  }

  /** Down: the canopies opened before `before` are let go, so they don't come down on the ship. Were there any? */
  letGo(before = Infinity) {
    let any = false;
    this.chuteT.forEach((t, i) => {
      if (this.chuteFrac(i) > 0 && t < before) {
        this.chuteT[i] = Infinity;
        any = true;
      }
    });
    return any;
  }

  /** As the snapshot has it: how far it is open (under CHUTE_LEAST: loose, no air fills it); -1 torn, -2 cut loose, -3 tangled. */
  shown(i: number) {
    const t = this.chuteT[i];
    if (t === -Infinity) return -1;
    if (t === Infinity) return -2;
    return t === TANGLED ? -3 : this.chuteFrac(i);
  }

  /** The share of its area by which the air tears at it: 0 for none out. Tangled, as reefed. */
  load(i: number) {
    if (this.chuteT[i] === TANGLED && this.on(i)) return chuteLoad(0);
    const f = this.chuteFrac(i);
    return f > 0 ? chuteLoad(f) : 0;
  }

  /** How far parachute i is open, 0..1. 0: packed, torn, tangled, or gone with its stage. */
  chuteFrac(i: number) {
    const t0 = this.chuteT[i];
    if (!isOut(t0) || !this.on(i)) return 0;
    return openShare(
      this.ship.t - t0,
      this.ship.def.chutes[i].half,
      this.push(),
    );
  }
  /** Open parachute drag area (Cd·A, m²) of attached chutes, along the air: a cluster's lean out of line loses a little. */
  chuteArea() {
    return silkOf(
      this.ship.def,
      this.ship.def.chutes.map((_, i) => this.chuteFrac(i)),
    );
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
/** Cd·A along the air, m², of canopies so far open (0..1, by parachute): a cluster's lean out of line loses a little. */
export function silkOf(def: Compiled, open: number[]) {
  const pull =
    open.filter((f) => f > 0).length > 1 ? clusterPull(def, open) : null;
  return def.chutes.reduce(
    (A, c, i) => A + c.cdA * open[i] * (pull?.[i] ?? 1),
    0,
  );
}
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
