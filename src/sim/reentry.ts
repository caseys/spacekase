/**
 * Coming through the air: how hot the skin gets and what that burns, and the air's side load and what that tears off. One
 * piece of a `Flight` (`flight.reentry`); the skin's temperatures and the load stay the ship's, for those that read them.
 */
import { bears } from "./aero";
import { ablatorOf, partDef, tempLimit } from "../vessel/catalog";
import { attachedAt, type CHeat, type Compiled } from "../vessel/craft";
import { bitOf, enclosed } from "../vessel/shell";
import { numberOr, factor } from "./values";
import { difficulty } from "./difficulty";
import { damageOf } from "./damage";
import { ABLATOR_LOW, airHeat, T_AMBIENT } from "./limits";
import {
  ablatorLeft,
  coverOf,
  facing,
  faceLimit,
  heatSides,
  heatSkin,
  quarterOf,
  surround,
} from "./skin";
import {
  FinLoads,
  WingLoads,
  exposure,
  inWindAt,
  offAirflow,
  partLimit,
  sideLoads,
  whatBurns,
  whatBurnsAtSide,
  type AtSide,
} from "./tearing";
import { conj, dot, len, qRotate, sub, type Vec3 } from "./vec";
import type { Flight } from "./flight";
import type { Snapshot } from "./protocol";

/** Seconds over the limit before the airframe gives way: time to straighten up or throttle back. */
const STRESS_TIME = 1.0;
const BURN_GRACE = 8; // s over the heat limit, with nothing left to burn off, before the end itself goes
const TEAR_AFTER = 1; // s over the limit before the first thing gives way, and again after each
/** A side across the wind takes this share of what the stagnation point of a ball as wide takes: a cylinder's, about. */
const ACROSS = 0.7;
/** s between two steps of the skin at rest and on rails, where no air's heat comes in: heat is slow. */
const REST = 0.25;

type Ship = Pick<
  Flight,
  | "airflow"
  | "alarm"
  | "body"
  | "breathing"
  | "clearAlarm"
  | "crew"
  | "def"
  | "emit"
  | "fins"
  | "fitted"
  | "heatFlux"
  | "heatLead"
  | "hot"
  | "inWind"
  | "lost"
  | "massProps"
  | "mods"
  | "mode"
  | "nose"
  | "q"
  | "r"
  | "say"
  | "stageIdx"
  | "airTakes"
  | "stress"
  | "t"
  | "tBot"
  | "tTop"
  | "w"
  | "wear"
  | "worn"
>;

export class Reentry {
  private finLoads = new FinLoads();
  private wings = new WingLoads();
  private wingsWarned = false;
  private overHeat = 0; // s with an end past its limit
  private overStress = 0; // s spent over the limit (a brief wobble is survivable)
  private overHull = 0; // s with a length of the hull past its limit, side on
  private heatWarned = false;
  /** The quarter that meets the air while it is mostly side on; -1 otherwise. */
  private windward = -1;
  private rested = 0; // s of rest or coasting the skin has not been stepped over yet
  /** K, the skin of each quarter round the ship (skin.ts, heatSides). */
  private readonly sides = [T_AMBIENT, T_AMBIENT, T_AMBIENT, T_AMBIENT];
  /** The faces found for ends whose own are gone, for as long as nothing else is. */
  private found?: {
    def: Compiled;
    k: number;
    lost: Ship["lost"];
    rev: number;
    top?: CHeat;
    bottom?: CHeat;
  };
  private mounted?: {
    def: Compiled;
    k: number;
    parts: AtSide[];
    /** What a bay or fairing shuts in. */ out: (i: number) => boolean;
  };
  /**
   * K by part, of those an engine's flame or own running heats above the skin. engineHeat.ts keeps it, and has it up to
   * date before each step here; the warning and the cabin read it.
   */
  spots: ReadonlyMap<number, number> = new Map();
  constructor(private readonly ship: Ship) {}
  /** A new flight. */
  reset() {
    this.heatWarned = false;
    this.wingsWarned = false;
    this.wings.clear();
    this.sides.fill(T_AMBIENT);
    this.rested = 0;
  }
  /** What is mounted at the sides of the ship as it is staged now, out of bays and fairings. Capsules and shields aside. */
  private atSides() {
    const { def, stageIdx: k, fins } = this.ship;
    if (this.mounted?.def === def && this.mounted.k === k)
      return this.mounted.parts;
    const on = def.fairings.filter((f) => attachedAt(def, f.seg, k));
    const out = enclosed(def.parts, on);
    const wings = new Set(fins.map((f) => f.i));
    const parts = def.parts.flatMap((p, i) => {
      const d = partDef(p.def);
      // (where its middle is: a wheel's is its hub, out on an arm)
      const { x, y, z, r } = bitOf(p, 1);
      const off = Math.hypot(x, z);
      if (d.kind === "pod" || d.kind === "shield" || out(i)) return [];
      const hull = off <= 0.1;
      // (on the axis, what is built to lead the way is judged as the end it is)
      if (hull && (d.kind === "chute" || d.kind === "nose")) return [];
      const outer = off + r;
      const wing = wings.has(i);
      return [{ i, quarter: quarterOf(x, z), outer, y, wing, hull }];
    });
    this.mounted = { def, k, parts, out };
    return parts;
  }

  /** One tick of it: the skin, what burns off, what the air at the side tears, and what of that ends the ship. */
  step(h: number) {
    if (this.rested) this.settleSkin();
    const rho = this.ship.breathing.air();
    if (rho <= 0) {
      this.ship.heatFlux = 0;
      this.ship.stress = 0;
      this.overStress = 0;
      this.wings.clear();
      this.ship.clearAlarm("wings");
      this.warn(false);
      this.ship.clearAlarm("heat:ablator");
      return this.skin(h, 0);
    }
    const still = this.ship.airflow.overAir();
    const vrel = this.ship.airflow.gust
      ? sub(still, this.ship.airflow.gust.v)
      : still;
    const s = len(vrel);
    const c = s > 1 ? dot(this.ship.nose, vrel) / s : 1;
    this.ship.heatLead = c >= 0 ? 1 : -1;
    const k = this.ship.stageIdx;
    const cover = this.cover();
    const lead = this.face(c >= 0 ? "top" : "bottom");
    const rn = cover?.rn ?? lead.rn;
    const heats = this.ship.body.atmosphere?.heats;
    this.ship.heatFlux = airHeat(s, rho, rn, heats) * factor("heating");
    // With a shield on the tail, the hull behind it takes the flow as the ship turns side-on to it (past 60°).
    const spill =
      !cover && this.face("bottom").shield
        ? Math.min(1, Math.max(0, (0.5 - Math.abs(c)) * 2))
        : 0;
    const bot = this.face("bottom");
    const shield = cover ?? bot; // the face whose ablator is used up
    const had = ablatorLeft(this.ship.worn, shield);
    this.skin(
      h,
      this.ship.heatFlux,
      Math.abs(c),
      spill,
      s / this.ship.airflow.sound(),
    );
    if (this.ship.mode === "destroyed") return;
    // The sides: by how far off the axis the ship is, and which way round.
    const own = qRotate(conj(this.ship.q), vrel);
    const lat: [number, number] = s > 1 ? [own[0] / s, own[2] / s] : [0, 0];
    this.windward = Math.hypot(...lat) > 0.7 ? quarterOf(...lat) : -1;
    const radius = Math.max(
      0.25,
      Math.sqrt(this.ship.airflow.hull.area / Math.PI),
    );
    const across = ACROSS * airHeat(s, rho, radius, heats) * factor("heating");
    heatSides(
      this.ship,
      this.sides,
      h,
      cover ? 0 : across,
      cover ? 0 : this.ship.heatFlux * 0.05,
      lat,
      s / this.ship.airflow.sound(),
    );
    const lean = Math.hypot(...lat) / Math.max(Math.abs(c), 1e-3);
    const exposed = inWindAt(
      this.atSides(),
      c >= 0 ? this.ship.def.top[k] : this.ship.def.bottomStowed[k],
      lead.rn,
      lean,
    );
    const side = whatBurnsAtSide(this.ship.def, exposed, this.sides, (i) =>
      this.ship.fitted(i),
    );
    const top = this.face("top");
    // One warning as its ablator runs low, and one when it is gone.
    const has = ablatorLeft(this.ship.worn, shield);
    if (had > 0 && !has) {
      this.ship.say(`${shield.name}: ablator gone`);
    } else if (
      had >= ABLATOR_LOW * shield.ablator! &&
      has < ABLATOR_LOW * shield.ablator!
    ) {
      this.ship.say(`Warning: ${shield.name.toLowerCase()} ablator low`);
      this.ship.alarm("heat", "heat:ablator", "Ablator low");
    }
    if (this.ship.heatFlux < 10_000) this.ship.clearAlarm("heat:ablator");
    const topLimit = this.limit("top");
    const botLimit = this.limit("bottom");
    const past = (temp: number, limit: number) =>
      damageOf({ kind: "heat", temp, limit }).level === 3;
    const over = past(this.ship.tTop, topLimit)
      ? top
      : past(this.ship.tBot, botLimit)
        ? bot
        : null;
    this.overHeat = over ? this.overHeat + h : 0;
    // (covered, nothing that stands out burns off either)
    const burnAt = (end: "top" | "bottom", temp: number, limit: number) =>
      !cover &&
      this.ship.wear.burnOff(() =>
        whatBurns(this.ship.def, this.ship.fins, end, temp, limit, (i) =>
          this.ship.fitted(i),
        ),
      );
    const burnTop = burnAt("top", this.ship.tTop, topLimit);
    const burnt = burnAt("bottom", this.ship.tBot, botLimit) || burnTop;
    if (!cover) this.ship.wear.burnOff(() => side.part);
    this.overHull = side.through >= 0 ? this.overHull + h : 0;
    if (this.overHull > BURN_GRACE && !cover) {
      this.overHull = 0;
      if (!this.ship.wear.burnThrough(side.through)) {
        const d = partDef(this.ship.def.parts[side.through].def);
        this.ship.mode = "destroyed";
        this.ship.say(
          `Vessel destroyed: ${d.short} burned through, side on. Backspace to reset.`,
        );
        this.ship.emit({ type: "destroyed", reason: "burnup" });
        return;
      }
    }
    if (over && !burnt && this.overHeat > BURN_GRACE) {
      if (this.ship.wear.burnThrough(over.id)) {
        // What failed is gone: the next one has its own time.
        this.overHeat = 0;
        return;
      }
      this.ship.mode = "destroyed";
      this.ship.say(
        `Vessel destroyed: ${over.name} burned up (${Math.round(over === top ? this.ship.tTop : this.ship.tBot)} K, limit ${Math.round(over === top ? topLimit : botLimit)} K). Backspace to reset.`,
      );
      this.ship.emit({ type: "destroyed", reason: "burnup" });
      return;
    }
    this.underLift(h, own, rho, s);
    // Aerodynamic breakup: air hitting the side of a long vehicle bends it. The load scales with
    // dynamic pressure × sin(angle of attack); flying nose- or tail-first is safe at any speed,
    // a hard turn near max-Q snaps it. A capsule on its own is a blunt, stubby body: exempt.
    if (this.ship.def.tough[k] || s < 1) {
      this.ship.stress = 0;
      this.overStress = 0;
    } else {
      const q = 0.5 * rho * s * s;
      this.ship.stress =
        (q * Math.sqrt(Math.max(0, 1 - c * c))) / this.ship.airTakes;
      const wrecked =
        damageOf({ kind: "air", load: this.ship.stress }).level === 3;
      this.overStress = wrecked ? this.overStress + h : 0;
      const loose = this.finLoads.step(
        h,
        this.ship.t,
        this.ship.stress,
        this.ship.fins,
        (i) => this.ship.fitted(i),
        sideLoads(
          this.ship.def,
          exposed,
          this.ship.stress,
          (quarter) => facing(quarter, lat) > 0,
          (i) => (this.ship.mods.get(i)?.deploy?.at ?? 1) <= 0.2, // (as wear.ts has it)
        ),
      );
      if (loose >= 0)
        this.ship.wear.tearOff(
          loose,
          `too much air on it (${this.finLoads.load.toFixed(1)}x)`,
        );
      if (this.overStress > TEAR_AFTER && this.ship.wear.tearUnderLoad(q, c)) {
        // Something gave way and eased the load: the clock starts again.
        this.overStress = 0;
      } else if (this.overStress > STRESS_TIME) {
        this.ship.mode = "destroyed";
        this.ship.say(
          `Vessel destroyed: broke up turning ${offAirflow(q, c)}. Turn gently while the air is thick. Backspace to reset.`,
        );
        this.ship.emit({ type: "destroyed", reason: "aero" });
        return;
      }
    }
    this.warn(
      this.ship.tTop > 0.85 * topLimit ||
        this.ship.tBot > 0.85 * botLimit ||
        side.strain > 0.85,
    );
  }

  /**
   * A tick on the ground or on rails: the skin cools or warms toward what is round it, a few times a second. An engine's
   * flame there heats its own parts (engineHeat.ts), and flight steps the skin every time again.
   */
  rest(dt: number) {
    this.rested += dt;
    if (this.rested >= REST) this.settleSkin();
  }
  private settleSkin() {
    this.skin(this.rested, 0);
    this.rested = 0;
  }

  /** One warning for the skin (near: it is close to a limit) and for any part that an engine heats. */
  private warn(near: boolean) {
    let hot = -1;
    let most = 0.85;
    for (const [i, K] of this.spots) {
      if (!this.ship.fitted(i)) continue;
      const k = K / this.limitOf(i);
      if (k > most) [most, hot] = [k, i];
    }
    const on = near || hot >= 0;
    if (on && !this.heatWarned) {
      const what =
        near || hot < 0 ? "" : `${this.partOf(hot).short.toLowerCase()} `;
      this.ship.say(`Warning: ${what}overheating`);
      this.ship.emit({ type: "overheat" });
      this.ship.alarm("heat", "heat", "Overheating");
    }
    if (!on) this.ship.clearAlarm("heat");
    this.heatWarned = on;
  }

  private partOf(i: number) {
    return partDef(this.ship.def.parts[i].def);
  }
  private sideOf(i: number) {
    return this.atSides().find((p) => p.i === i);
  }

  /** K of the ship's skin where a part sits: what heat on it alone adds to, and what it cools back to. */
  skinAt(i: number) {
    if (this.face("top").id === i) return this.ship.tTop;
    if (this.face("bottom").id === i) return this.ship.tBot;
    const at = this.sideOf(i);
    if (at && !at.hull) return this.sides[at.quarter];
    // (a length of the hull, and a capsule's walls, take the hottest side; what is shut in, what is round the ship)
    return at || this.partOf(i).kind === "pod"
      ? Math.max(...this.sides)
      : surround(this.ship);
  }

  /** What a part takes where an engine heats it, K. */
  limitOf(i: number) {
    const d = this.partOf(i);
    const wing = this.ship.fins.some((f) => f.i === i);
    return numberOr(
      "heatLimit",
      partLimit(d, wing, this.sideOf(i)?.hull ?? false),
      d.short,
    );
  }

  /**
   * For a part that an engine has at or past limitOf, at K for `over` s by now. What stands out burns off; a length of the
   * ship burns through after BURN_GRACE, or that is the ship's end. Where the difficulty only warns, nothing. True: something
   * was done about it, and its time starts again.
   */
  /** burnUp would do something about part i now, past its limit for `over` s: for whoever has to ask first (engineHeat.ts). */
  burnsNow(i: number, over: number) {
    if (difficulty().engineHeat === "warns" || this.ship.mode === "destroyed")
      return false;
    if (!this.ship.fitted(i)) return false;
    const wing = this.ship.fins.some((f) => f.i === i);
    return (
      (!this.sideOf(i)?.hull && !!exposure(this.partOf(i), wing)) ||
      over > BURN_GRACE
    );
  }
  burnUp(i: number, K: number, over: number) {
    if (difficulty().engineHeat === "warns" || this.ship.mode === "destroyed")
      return false;
    if (!this.ship.fitted(i)) return false;
    const d = this.partOf(i);
    const wing = this.ship.fins.some((f) => f.i === i);
    if (
      !this.sideOf(i)?.hull &&
      exposure(d, wing) &&
      this.ship.wear.burnOff(() => i)
    )
      return true;
    if (over <= BURN_GRACE) return false;
    if (this.ship.wear.burnThrough(i)) return true;
    this.ship.mode = "destroyed";
    this.ship.say(
      `Vessel destroyed: ${d.short} burned up (${Math.round(K)} K, limit ${Math.round(this.limitOf(i))} K). Backspace to reset.`,
    );
    this.ship.emit({ type: "destroyed", reason: "burnup" });
    return true;
  }

  /** The wings' part in the rattle (Snapshot.stress). */
  get strain() {
    return this.wings.strain;
  }
  /** The wings: flown too fast, or pulled too hard, they shake and then tear off. v: through the air, its own axes; s: how fast. */
  private underLift(h: number, v: Vec3, rho: number, s: number) {
    const { ship, wings } = this;
    const { com } = ship.massProps();
    const mach = s / ship.airflow.sound();
    const go = wings.step(
      h,
      ship.t,
      0.5 * rho * s * s,
      ship.def,
      ship.fins,
      (f) => bears(f, v, ship.w, com, rho, mach),
      (i) => ship.fitted(i) && ship.inWind(i),
    );
    const { worst, strain } = wings;
    const what = worst?.fast ? "Too fast" : "Too hard a pull";
    if (strain > 0.5 && !this.wingsWarned)
      ship.say(`Warning: ${what.toLowerCase()} for the wings`);
    // (told once until it is well clear of it)
    this.wingsWarned = strain > (this.wingsWarned ? 0.2 : 0.5);
    if (strain >= 1) ship.alarm("damage", "wings", `${what} for the wings`);
    else if (!this.wingsWarned) ship.clearAlarm("wings");
    if (!go) return;
    const most = Math.sqrt((2 * go.limit) / rho);
    ship.wear.tearOff(
      go.i,
      go.fast
        ? `${Math.round(s)} m/s, it takes ${Math.round(most)} here`
        : `pulled too hard (${go.load.toFixed(1)}x)`,
    );
  }

  /** Lumped skin of both ends over dt: flux q on the leading end (scaled by how square it meets the flow). */
  private skin(dt: number, q: number, align = 1, spill = 0, mach = 9) {
    const tail = this.face("bottom");
    heatSkin(this.ship, dt, q, align, spill, mach, tail, this.cover());
    if (!q) heatSides(this.ship, this.sides, dt, 0, 0, [0, 0], mach);
  }

  /** The face at an end: the one it was built with or, once that part is gone, the outermost on the axis that is left. */
  private face(end: "top" | "bottom"): CHeat {
    const { def, stageIdx: k } = this.ship;
    const built = (end === "top" ? def.heatTop : def.heatBot)[k];
    if (built.id < 0 || this.ship.fitted(built.id)) return built;
    const { lost } = this.ship;
    let kept = this.found;
    if (
      kept?.def !== def ||
      kept.k !== k ||
      kept.lost !== lost ||
      kept.rev !== lost.rev
    )
      kept = this.found = { def, k, lost, rev: lost.rev };
    return (kept[end] ??= this.outermost(end) ?? built);
  }
  /** The face of the outermost part on the axis that is left at that end, if there is one. */
  private outermost(end: "top" | "bottom"): CHeat | undefined {
    const { def } = this.ship;
    let id = -1;
    let far = -Infinity;
    def.parts.forEach((p, i) => {
      if (!this.ship.fitted(i) || Math.hypot(p.pos[0], p.pos[2]) > 0.1) return;
      const at = end === "top" ? p.pos[1] + partDef(p.def).h : -p.pos[1];
      if (at > far) [far, id] = [at, i];
    });
    if (id < 0) return;
    const d = partDef(def.parts[id].def);
    const load = end === "bottom" ? ablatorOf(d) : 0;
    return {
      name: d.short,
      limit: tempLimit(d, end),
      rn: Math.max(0.25, end === "top" ? d.rTop : d.rBot),
      id,
      shield: d.kind === "shield",
      ...(load > 0 && { ablator: load, bare: tempLimit(d, end, true) }),
    };
  }

  /**
   * How hot the crew's part is against what it takes, and the side that is hottest (Snapshot.heat.cabin): its ends where
   * they are the ship's, and its walls. A heat shield with ablator left is hot because it works. Absent: cool.
   */
  cabin(): Snapshot["heat"]["cabin"] {
    const { def, crew } = this.ship;
    const i =
      crew.aboard[0]?.part ??
      def.parts.findIndex((p) => partDef(p.def).kind === "pod");
    if (i < 0 || !this.ship.fitted(i)) return;
    let k = 0;
    let from: NonNullable<Snapshot["heat"]["cabin"]>["from"] = "bottom";
    // (an engine's heat on it counts, whatever covers the ship from the air)
    const ends = this.cover() ? ([] as const) : (["top", "bottom"] as const);
    for (const end of ends) {
      const f = this.face(end);
      // What is right against it counts as its own end: a parachute or nose on top, a shield under it once bare.
      const against =
        f.id >= 0 &&
        (def.parts[f.id].on === i || def.parts[i].on === f.id) &&
        (f.shield ? !ablatorLeft(this.ship.worn, f) : end === "top");
      if (f.id !== i && !against) continue;
      const temp = end === "top" ? this.ship.tTop : this.ship.tBot;
      if (temp / this.limit(end) > k) [k, from] = [temp / this.limit(end), end];
    }
    this.atSides();
    if (ends.length && !this.mounted!.out(i)) {
      const limit = tempLimit(partDef(def.parts[i].def), "top");
      this.sides.forEach((T, q) => {
        if (T / limit > k) [k, from] = [T / limit, q as 0 | 1 | 2 | 3];
      });
    }
    // (side on, what the ends take comes in at the side that meets the air)
    if (typeof from === "string" && this.windward >= 0)
      from = this.windward as 0 | 1 | 2 | 3;
    // (spots are stepped only in flight: landed or on rails they stand as they were left)
    const spot = this.ship.mode === "flight" && this.spots.get(i);
    const flame = spot ? spot / this.limitOf(i) : 0;
    if (flame > k) [k, from] = [flame, "top"];
    return k < 0.5 ? undefined : { k, from };
  }

  /** What an end takes now, K. */
  limit(end: "top" | "bottom") {
    const h = this.face(end);
    const own = faceLimit(this.ship.worn, h);
    const limit = Math.max(own, this.cover()?.limit ?? 0);
    return numberOr("heatLimit", limit, h.name);
  }
  private cover() {
    const tail = this.face("bottom");
    return coverOf(this.ship.worn, tail, this.ship.def.parts, (i) =>
      this.ship.fitted(i),
    );
  }
}
