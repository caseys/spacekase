import { canBreak, isFlimsy } from "../vessel/breaking";
import { partDef } from "../vessel/catalog";
import { isAdrift, type Compiled } from "../vessel/craft";
import type { Body } from "./bodies";
import { Doses, hotter, partRate, thickness, thing } from "./hazard";
import type { Hull } from "./hull";
import { hanging } from "./knock";
import type { SimEvent } from "./protocol";
import { coverOf } from "./skin";
import { add, len, qRotate, sub, type Quat, type Vec3 } from "./vec";

/** Doses at which a part that can stop working does, and at which any part comes away. */
const BREAKS = 1;
const LINES = [BREAKS, 2];

/** The parts that came away, and with them how much of each has been eaten: both start again together. */
export class Gone extends Set<number> {
  readonly eaten = new Doses();
  /** Counts its changes: what is worked out from what is left is kept until this moves. */
  rev = 0;
  override add(i: number) {
    this.rev++;
    return super.add(i);
  }
  override delete(i: number) {
    this.rev++;
    return super.delete(i);
  }
  constructor(parts: number[] = [], eaten?: [number, number][]) {
    super(parts);
    this.eaten.load(eaten);
  }
  /** What the save keeps of the doses. */
  saved() {
    const eaten = this.eaten.list();
    return eaten ? { eaten } : {};
  }
  override clear() {
    this.rev++;
    super.clear();
    this.eaten.clear();
  }
}

/** What a ship that lies in a sea that does harm lets be done to it: Flight, by its public members. */
export interface Eater {
  readonly body: Body;
  readonly def: Compiled;
  readonly stageIdx: number;
  readonly altitude: number;
  hot: number;
  tTop: number;
  tBot: number;
  readonly worn: Record<number, number>;
  readonly lost: Gone;
  mode: string;
  pf: Vec3;
  qpf: Quat;
  readonly hulls: readonly Hull[];
  afloat(): boolean;
  bottomAt(k: number): number;
  fitted(i: number): boolean;
  inWind(i: number): boolean;
  readonly wear: {
    damage(parts: number[]): string;
    breakOff(parts: number[]): string[];
  };
  realTime(): void;
  say(m: string): void;
  emit(e: SimEvent): void;
}

/** The parts still on that some of is under water. */
function wetParts(f: Eater): number[] {
  const wet = new Set<number>();
  const base: Vec3 = [0, f.bottomAt(f.stageIdx), 0];
  for (const h of f.hulls) {
    if (wet.has(h.part) || h.part < 0 || !f.fitted(h.part)) continue;
    if (
      h.pts.some(
        (p) => len(add(f.pf, qRotate(f.qpf, sub(p, base)))) < f.body.radius,
      )
    )
      wet.add(h.part);
  }
  return [...wet];
}

/** What eats, and how: a sea that does harm for what lies in it, air that does for all that stands out in it. */
interface Bite {
  parts: number[];
  rate: number;
  what: string;
  where: "sea" | "air";
}
function bites(f: Eater): Bite[] {
  const B = f.body;
  const sea = B.sea?.hazard;
  const air = B.atmosphere?.hazard;
  const out: Bite[] = [];
  if (sea && f.afloat()) {
    out.push({
      parts: wetParts(f),
      rate: partRate(sea, true),
      what: thing(sea, "sea"),
      where: "sea",
    });
  }
  const k = air ? partRate(air, false) * thickness(B, f.altitude) : 0;
  if (air && k > 0)
    out.push({
      parts: f.def.parts.flatMap((_, i) => (f.inWind(i) ? [i] : [])),
      rate: k,
      what: thing(air, "air"),
      where: "air",
    });
  return out;
}

/**
 * Lying in a sea that does harm, or standing out in air that does, for dt: what is in it is eaten. A part that can stop working
 * does at one dose, any part comes away at two, and what opens out into it goes three times as fast. Nothing happens in a sea or
 * air that is not so; and in hot air a ship that lies still and gets hotter than its skin can stand burns up (in flight, heat() does that).
 */
export function eatParts(f: Eater, dt: number) {
  if (exempt(f)) return void (f.hot = 0);
  const hot = hotter(f);
  f.hot = hot && f.def.parts.some((_, i) => f.inWind(i)) ? hot : 0;
  if (!f.body.sea?.hazard && !f.body.atmosphere?.hazard) return;
  for (const b of bites(f)) eat(f, b, dt);
  if (
    f.mode === "landed" &&
    f.body.atmosphere?.hazard?.kind === "hot" &&
    !stands(f)
  ) {
    f.mode = "destroyed";
    f.say(
      "Vessel destroyed: burned up in the scalding air. Backspace to reset.",
    );
    f.emit({ type: "destroyed", reason: "burnup" });
  }
}
/** A survival pod, a raft, or people waiting by a beacon: what the sea and air do to ships is not done to them (as hit() leaves a pod). */
function exempt(f: Eater) {
  const first = f.def.parts[0]?.def;
  return (
    isAdrift(first) || (f.def.parts.length === 1 && !!partDef(first).survival)
  );
}
/** Its skin is still within what it stands. */
function stands(f: Eater) {
  const k = f.stageIdx;
  const tail = f.def.heatBot[k];
  const cover = coverOf(f.worn, tail, f.def.parts, (i) => f.fitted(i));
  const most = cover?.limit ?? 0;
  return (
    !(f.tTop > Math.max(f.def.heatTop[k].limit, most)) &&
    !(f.tBot > Math.max(tail.limit, most))
  );
}

function eat(f: Eater, { parts, rate, what, where }: Bite, dt: number) {
  if (!(rate > 0)) return;
  const weak: number[] = [];
  const gone: number[] = [];
  for (const i of parts) {
    const d = partDef(f.def.parts[i].def);
    for (const l of f.lost.eaten.add(
      i,
      rate * (isFlimsy(d) ? 3 : 1),
      dt,
      LINES,
    ))
      (l === BREAKS && canBreak(d) ? weak : l > BREAKS ? gone : []).push(i);
  }
  if (!weak.length && !gone.length) return;
  if (weak.length) f.say(`${f.wear.damage(weak)} eaten through by the ${what}`);
  if (gone.length) {
    f.realTime();
    const names = f.wear.breakOff(gone).join(", ");
    const along = [
      ...new Set(gone.flatMap((i) => [...hanging(f.def, i)])),
    ].filter((i) => f.fitted(i));
    const loose = f.wear.breakOff(along).length;
    f.emit({ type: "tornOff", parts: [...gone, ...along] });
    f.say(
      `${names} dissolved in the ${what}${loose ? `, and ${loose === 1 ? "a part" : `${loose} parts`} fixed to it fell away` : ""}`,
    );
  }
  f.emit({ type: "hazard", where, what: "part" });
  if (f.def.parts.every((_, i) => !f.fitted(i))) {
    f.mode = "destroyed";
    f.say(`Vessel destroyed: eaten away by the ${what}. Backspace to reset.`);
    f.emit({ type: "destroyed", reason: "hazard" });
  }
}
