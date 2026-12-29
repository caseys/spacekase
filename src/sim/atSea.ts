import type { Hull } from "./hull";
import type { MassProps } from "./massprops";
import type { Compiled } from "../vessel/craft";
import type { FlightSave, SimEvent } from "./protocol";
import { sampleTerrain } from "../terrain/height";
import { bagsOf, blownUp, FULL } from "./bags";
import { BODIES, type Body } from "./bodies";
import { partDef } from "../vessel/catalog";
import { stillOn } from "./knock";
import {
  adrift,
  ballast,
  bitsOf,
  floatOn,
  plunge,
  swayOf,
  wavesAt,
  type Bits,
  type Floating,
  type Waves,
} from "./float";
import {
  add,
  cross,
  dot,
  len,
  norm,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";

/** The ship on the water: Flight, by its public members. */
export interface Seagoing {
  readonly body: Body;
  readonly def: Compiled;
  readonly stageIdx: number;
  readonly lost: Set<number>;
  readonly hulls: Hull[];
  readonly effWarp: number;
  readonly t: number;
  readonly chutes: { readonly chuteT: number[] };
  pf: Vec3;
  qpf: Quat;
  afloat(): boolean;
  bottomAt(k: number): number;
  massProps(): MassProps;
  emit(e: SimEvent): void;
}
/** s after it came down that it still moves too much for time to jump ahead. */
const FRESH = 12;

/** m from the waterline where the waves begin to rise, and where they have their whole height (as nearOcean.ts draws them). */
const SHORE = [5, 160];
let asked: { b: number; at: Vec3; depth: number; calm: number }[] = [];
/** How deep the sea is at a place, m, and how much of the waves there is there, 0 to 1. The last few answers are kept for what hardly moves. */
export function shoreOf(B: Body, pf: Vec3) {
  const has = asked.find((x) => x.b === B.id && len(sub(x.at, pf)) < 3);
  if (has) return has;
  const h = (p: Vec3) => sampleTerrain(B.id, norm(p), B.radius).h;
  const d = norm(pf);
  const e = norm(cross(Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], d));
  const depth = -h(pf);
  const steep = Math.hypot(
    ...[e, cross(d, e)].map((a) => (h(add(pf, scale(a, 10))) + depth) / 10),
  );
  const out = depth / Math.max(steep, 1e-4);
  const x = Math.max(0, Math.min(1, (out - SHORE[0]) / (SHORE[1] - SHORE[0])));
  const it = {
    b: B.id,
    at: pf,
    depth,
    calm: 0.04 + 0.96 * x * x * (3 - 2 * x),
  };
  asked = [it, ...asked].slice(0, 8);
  return it;
}

/** A ship in the water: going under, coming up, riding the waves (float.ts), and the bags that turn it upright (bags.ts). */
export class AtSea {
  /** The waves of the sea the page draws. */
  waves: Waves | null = null;
  /** How it moves. Null: it lies still. */
  private moves: Floating | null = null;
  /** s it has been in the water, as far as its bags go by it; 0: it isn't in any. */
  private wet = 0;
  private bits: { hulls: Hull[]; stage: number; lost: number; b: Bits } | null =
    null;
  constructor(private readonly f: Seagoing) {}

  get fresh() {
    return !!this.moves && this.moves.age < FRESH;
  }
  plunge(v: Vec3, w: Vec3, up: Vec3) {
    this.moves = plunge(v, w, up);
  }
  rest() {
    this.moves = null;
  }
  /** Out of the water, or a fresh ship: the bags are cut loose. */
  leave() {
    this.moves = this.bits = null;
    this.wet = 0;
  }
  /** What the save says of it. It is saved as if the sea were flat: whoever draws it puts the waves of then under it. */
  saved(): Partial<Pick<FlightSave, "float" | "wet" | "pf">> {
    const { f } = this;
    const waves = this.moves && f.afloat() ? this.sea(f.body) : null;
    return {
      ...(this.moves && { float: structuredClone(this.moves) }),
      ...(this.wet && { wet: this.wet }),
      ...(waves && {
        pf: sub(f.pf, scale(norm(f.pf), this.lifted(waves, f.body, f.pf))),
      }),
    };
  }
  private lifted(waves: Waves, B: Body, pf: Vec3, size = this.hull().size) {
    const { calm } = shoreOf(B, pf);
    return wavesAt(waves, pf, B.radius, calm, this.f.t, size).h;
  }
  load(s: FlightSave) {
    this.moves = s.float ? structuredClone(s.float) : null;
    this.wet = s.wet ?? 0;
  }
  private get on() {
    return stillOn(this.f.def, this.f.stageIdx, this.f.lost);
  }
  private bags() {
    const { def } = this.f;
    const { chuteT } = this.f.chutes;
    const on = this.on;
    return bagsOf(
      def,
      (p) =>
        on(p) &&
        chuteT[def.chutes.findIndex((c) => c.part === p)] !== -Infinity,
    );
  }
  /** s in the water, for a ship that has bags. */
  bagged() {
    return this.wet && this.bags().length ? this.wet : undefined;
  }
  /** The hull as the water meets it, cut up again when some of it has gone. */
  private hull(): Bits {
    const { hulls, stageIdx: stage, def } = this.f;
    const lost = this.f.lost.size;
    const b = this.bits;
    if (b?.hulls === hulls && b.stage === stage && b.lost === lost) return b.b;
    const area = def.area[stage];
    const or = { bottom: this.f.bottomAt(stage), top: def.top[stage], area };
    this.bits = {
      hulls,
      stage,
      lost,
      b: bitsOf(
        hulls,
        this.on,
        or,
        (i) => partDef(def.parts[i].def).floats ?? 1,
      ),
    };
    return this.bits.b;
  }
  /** Its mass as it counts in the water. */
  private mass(): MassProps {
    const mp = this.f.massProps();
    const [x, y, z] = mp.com;
    const bags = this.bags();
    const blown =
      bags.reduce((s, b) => s + blownUp(b.n, this.wet), 0) /
      Math.max(1, bags.length);
    const low = ballast(this.f.def, this.on, mp.m, blown);
    return { ...mp, com: [x, y - low, z] };
  }
  /** How fast the bottom of the stack moves on the water, m/s in the planet's frame. */
  sway(): Vec3 {
    const { f, moves } = this;
    return moves
      ? swayOf(moves, f.qpf, this.mass().com, f.bottomAt(f.stageIdx))
      : [0, 0, 0];
  }
  private sea(B: Body) {
    return this.waves?.body === B.id && !(this.f.effWarp > 1)
      ? this.waves
      : null;
  }
  /** Where somebody is who is at `pf` when the sea is flat: up and down with it, if they swim. */
  ride(o: { body: number; mode: string; pf: Vec3 }): Vec3 {
    const B = BODIES[o.body];
    const waves = o.mode === "swim" ? this.sea(B) : null;
    if (!waves) return o.pf;
    return add(o.pf, scale(norm(o.pf), this.lifted(waves, B, o.pf, 1)));
  }
  step(dt: number) {
    const { f } = this;
    if (!f.afloat()) return this.rest(); // (none, or it has drifted ashore)
    this.wet = Math.min(FULL, this.wet + dt);
    const B = f.body;
    const flat = f.effWarp > 1;
    const waves = this.sea(B);
    if (!this.moves && !waves) return;
    this.moves ??= adrift();
    const { depth, calm } = shoreOf(B, f.pf);
    const at = {
      pf: f.pf,
      q: f.qpf,
      bottom: f.bottomAt(f.stageIdx),
      mp: this.mass(),
      bits: this.hull(),
      bags: this.bags().flatMap((b) => {
        const full = blownUp(b.n, this.wet);
        return full > 0 ? [{ c: b.c, r: b.r * Math.cbrt(full) }] : [];
      }),
      R: B.radius,
      g: B.mu / dot(f.pf, f.pf),
      depth,
      calm,
      density: B.sea?.density ?? 1,
      t: f.t - dt,
      waves,
    };
    const { up, still } = floatOn(this.moves, at, dt, flat);
    f.pf = at.pf;
    f.qpf = at.q;
    if (up) f.emit({ type: "surfaced" });
    if (still) this.moves = null;
  }
}
