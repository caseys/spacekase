/**
 * How unwell somebody is, and what that does to them: one stage, 0 (well) to 3, the worst of radiation (the stages of
 * src/science/radiation.ts, told by the page), suit heat (suitHeat.ts) and illness (a fouled suit or its fumes, haze.ts; hard g, gLoad.ts;
 * other causes go here). The unwell walk, climb and fly their jetpacks more slowly, are worse at repairs, and a pilot at
 * stage 1 up answers the controls late and weakly. How much, and what else it costs, goes by the level (difficulty.ts).
 */
import { difficulty } from "./difficulty";
import { steers } from "./players";
import type { ControlInput } from "./protocol";
import type { Flight } from "./flight";

/** The stick and the thrusters' stick: what an unwell pilot is late with. */
const AXES = ["pitch", "yaw", "roll", "tx", "ty", "tz"] as const;
type Axes = Partial<Pick<ControlInput, (typeof AXES)[number]>>;

export interface Body {
  id: string;
  role: string;
  level?: number;
  heat?: number;
  cooked?: true;
  foul?: number;
  queasy?: number;
}

const heatStage = (o: Body) => {
  const far = Math.abs(o.heat ?? 0); // (hot or cold)
  return o.cooked ? 3 : far >= 75 ? 2 : far >= 50 ? 1 : 0;
};
const illStage = (o: Body) => {
  const ill = Math.max(o.foul ?? 0, o.queasy ?? 0);
  return ill >= 0.75 ? 2 : ill >= 0.5 ? 1 : 0;
};

/** What ails somebody, for whoever draws them (red, cyan, green, purple). */
export interface Sick {
  why: "hot" | "cold" | "nuked" | "ill";
  stage: number;
}

type Ship = Pick<Flight, "crew" | "fitted" | "haze" | "t">;

/** Who does a job, unwell to `stage`, of which `down` levels come off them (radiation is in the level already). Null: not fit to. */
export function asFit(
  o: { role: string; level?: number },
  stage: number,
  down: number,
): { role: string; level?: number } | null {
  if (!difficulty().costs) return o;
  if (stage >= 3) return null;
  return down ? { role: o.role, level: (o.level ?? 1) - down } : o;
}

export class Unwell {
  /** Radiation stage by id, as the page last said: not saved, it says it again. */
  private readonly rad = new Map<string, number>();
  /** Stick moves on their way to an unwell pilot. */
  private late: { at: number; axes: Axes }[] = [];
  constructor(private readonly ship: Ship) {}

  setRad(id: string, stage: number) {
    if (stage > 0) this.rad.set(id, stage);
    else this.rad.delete(id);
  }
  /** Snapshot.rad and Snapshot.sick: each absent with none. */
  view(): { rad?: Record<string, number>; sick?: Record<string, Sick> } {
    const sick: Record<string, Sick> = {};
    const { aboard, out } = this.ship.crew;
    for (const [list, inside] of [
      [aboard, true],
      [out, false],
    ] as const) {
      for (const o of list) {
        const got = this.why(o, inside);
        if (got) sick[o.id] = got;
      }
    }
    return {
      ...(this.rad.size && { rad: Object.fromEntries(this.rad) }),
      ...(Object.keys(sick).length && { sick }),
    };
  }
  /** What ails them most, and how badly: null if they are well. */
  private why(o: Body, aboard: boolean): Sick | null {
    const stage = this.stage(o, aboard);
    if (!stage) return null;
    const why =
      heatStage(o) === stage
        ? (o.heat ?? 0) < 0
          ? "cold"
          : "hot"
        : (this.rad.get(o.id) ?? 0) === stage
          ? "nuked"
          : "ill";
    return { why, stage };
  }

  /** Their stage. aboard: they breathe the cabin's air, fumes and all. */
  stage(o: Body, aboard = false) {
    const fumes = aboard && this.ship.haze.fumes > 0 ? 1 : 0;
    return Math.max(this.rad.get(o.id) ?? 0, heatStage(o), illStage(o), fumes);
  }

  /** Who does a repair, or flies: heat and illness put them that many levels down. */
  hands(o: Body) {
    return asFit(o, this.stage(o), Math.max(heatStage(o), illStage(o)));
  }

  /** The stage of the fittest at the controls (nobody there: 0). */
  private pilot() {
    const at = this.ship.crew.aboard.filter(
      (c) => c.seat === 0 && steers(c.id) && this.ship.fitted(c.part),
    );
    return at.length ? Math.min(...at.map((c) => this.stage(c, true))) : 0;
  }

  /** The player moved the controls: what of it takes hold now. The stick of an unwell pilot follows later (due). */
  answer(i: ControlInput, now: ControlInput): ControlInput {
    const s = this.pilot();
    if (!s) {
      this.late = [];
      return i;
    }
    const { lag, stick } = difficulty();
    const axes: Axes = {};
    const held: Axes = {};
    for (const a of AXES) {
      axes[a] = (i[a] ?? 0) * stick[s];
      held[a] = now[a] ?? 0;
    }
    this.late.push({ at: this.ship.t + lag[s], axes });
    return { ...i, ...held };
  }
  /** Stick moves that have arrived by now, to lay over the controls; null: none. */
  due(): Axes | null {
    let got: Axes | null = null;
    while (this.late.length && this.late[0].at <= this.ship.t)
      got = this.late.shift()!.axes;
    return got;
  }
  /** A new flight or a load. */
  reset() {
    this.late = [];
    this.rad.clear();
  }
}
