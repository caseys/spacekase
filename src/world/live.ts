import { reconcileLying, useLying } from "./lying";
import { cutTo, lengthOf } from "../progress/program";
import { sameSample, samplesOfPart } from "../science/samples";
import { apartTrips, together, type Trip } from "../progress/trip";
import {
  ableLevel,
  crewMember,
  doseBack,
  dosed,
  logged,
  logBack,
  setAway,
  useCrew,
} from "../crew/roster";
import { useFlags } from "../render/crewView";
import { carryOn, mended, poseAt, type Pose, type Track } from "../sim/idle";
import { isAway, sortFlight } from "./aside";
import { personId, personVessel, suitDesign } from "./persons";
import type { Auto, AutoPlan, Ferry, Rec } from "./routes";
import type { IdleDone, IdleRun } from "../sim/idleWorker";
import { atBody, atWorld } from "../sim/axis";
import { BODIES, surfaceVelocity } from "../sim/bodies";
import { HALF } from "../sim/evaPose";
import { type CrewSave, type Out } from "../sim/eva";
import type { FlightSave } from "../sim/protocol";
import { len, norm, scale, sub } from "../sim/vec";
import { siteAt } from "../terrain/sites";
import { groundUnder, onGround, surfaceHeight } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import { isStandId } from "../vessel/standIn";
import { baseId } from "../vessel/versions";
import {
  Compiled,
  Craft,
  compile,
  fitted,
  honest,
  isAdrift,
} from "../vessel/craft";
import { relaid } from "../vessel/pools";
import { flyable, renameMark, type Side } from "../vessel/dock";
import { isDebris, nearFlown, overCaps } from "./debrisCaps";
import type { Moored } from "../vessel/moor";
import {
  hashOf,
  marksOf,
  newId,
  type Before,
  type Change,
  type Contents,
  type Design,
  type End,
  type FlightRecord,
  type Vessel,
  type World,
  type WorldStore,
} from "./store";

/** Somebody on foot, out of the ground if it has risen over them, and down on it if it is far below: less than that may be a rock they stand on, and they can drop. */
function footing(o: CrewSave["out"][number]): CrewSave["out"][number] {
  if (o.mode !== "ground" || !BODIES[o.body] || !o.pf) return o;
  const d = norm(o.pf);
  const R = BODIES[o.body].radius;
  const at = R + groundUnder(o.body, o.pf) + HALF;
  const over = len(o.pf) - at;
  return over < -0.3 || (over > 4 && !siteAt(o.body, d, R, 3000))
    ? { ...o, pf: scale(d, at) }
    : o;
}

/** A ship nobody is flying. */
export interface Idle {
  v: Vessel;
  craft: Compiled | null; // null: it can't be put together. It is kept, but can't be flown, docked or worked on.
  track: Track | null; // its path, once worked out (null on the ground)
  warned: boolean;
  outcome: IdleDone | null; // flown on unattended: how that ends, and when
  failed?: boolean; // its path or its end couldn't be worked out: it is left as it is until the game is next opened
  plan?: AutoPlan;
  at?: number; // it flies by itself: all of its flight, and which stretch it is on
  held?: boolean; // the ship last flown, only looked at from the builder's map: still the player's
  awake?: boolean; // another ship has pushed it: the sim of the one flown moves it (world/solid.ts)
}
/** What the live world needs of the rest of the game. */
export interface Hooks {
  track(s: FlightSave): Promise<Track>;
  auto(a: Auto, v: Vessel): Promise<AutoPlan | string>;
  /** Where a ship that flies by itself is to land somebody stands by now, or something was built: another spot, if there is one. */
  elsewhere(v: Vessel): [number, number] | null;
  /** A ship that flies by itself is as far as it gets. */
  stranded(v: Vessel): void;
  run(r: Omit<IdleRun, "id" | "sites" | "level">): Promise<IdleDone>;
  limit(l: { at: number; stop: boolean } | null): void;
  /** It comes down at time `at`; someone may want to fly it. */
  soon(i: Idle, at: number): void;
  /** Debris near the ship being flown is about to be taken away, for the caps: show it go. */
  trimmed?(i: Idle): void;
  /** The ships the player is busy with, aimed at or docking to: the caps leave them. */
  inUse?(): (string | null)[];
  lost(
    v: Vessel,
    why: string,
    /** where and how it was moving as it went */ at: FlightSave,
  ): void;
  /** auto: the flight it made by itself, if it did. */
  landed(v: Vessel, auto?: Auto): void;
  /** The ships changed: redraw whatever lists them. */
  changed(): void;
  failed(e: unknown): void;
}
/** s of warning before an idle ship comes down. */
const NOTICE = 60;

/**
 * The world being played: its clock, the ship being flown, and all the others. The sim worker keeps the clock
 * while a ship is flown; look() tells it how far it may run before one of the others needs something.
 */
export class LiveWorld {
  readonly idle = new Map<string, Idle>();
  active: Vessel | null = null;
  /** World time the clock of the flight runs from: the ship's, and still that when it is destroyed with somebody outside. */
  get since() {
    return this.lately?.rolledOut ?? null;
  }
  /** The ship being flown, or that was until it was destroyed. */
  get lately() {
    return this.active ?? this.was;
  }
  private was: Vessel | null = null;
  /** Ships at worlds that aren't there (aside.ts): kept, and no part of the game. */
  private aside: Vessel[] = [];
  private readonly designs = new Map<string, Craft>();
  private readonly put = new Set<string>();
  private readonly gone = new Set<string>();
  private readonly ended = new Map<string, End>();
  private newDesigns: Design[] = [];

  constructor(
    readonly world: World,
    c: Pick<Contents, "vessels" | "designs" | "home">,
    private readonly store: WorldStore,
    private readonly hooks: Hooks,
    moved: string[] = [],
  ) {
    for (const id of moved) this.put.add(id); // to be saved as they are now
    // Taken out because their flight could not be carried (migrate.ts): recovered, so that they are not read again.
    for (const v of c.home ?? []) {
      this.gone.add(v.id);
      this.ended.set(v.id, { id: v.id, t: world.t, why: "Recovered" });
    }
    // Before any of it is put aside: what is out of sight needs its designs too.
    const back = [world.revert, world.away?.flight?.revert].flatMap((r) =>
      r
        ? [
            ...r.launch.vessels,
            ...marksOf(r).flatMap((m) => m.vessels),
            ...(r.marks ?? []).flatMap((m) => m.vessels),
          ]
        : [],
    );
    sortFlight(world, c.vessels);
    const used = new Set(
      [
        ...c.vessels,
        ...back,
        ...c.vessels.flatMap((v) => v.safe?.was ?? []),
        ...(world.fallen ? [world.fallen, world.fallen.safe!.was] : []),
      ].map((v) => v.design),
    );
    // Only those: the rest go from the store below, and one launched again has to be saved again.
    for (const d of c.designs)
      if (used.has(d.hash)) this.designs.set(d.hash, d.craft);
    if (world.routes) world.routes = world.routes.filter((r) => !("hop" in r)); // recorded, before they were planned: a ship on one is put back where it left
    this.fill(c.vessels.filter((v) => !v.guest));
    for (const [id, r] of Object.entries(world.runs ?? {}))
      if (r.ship && ![...c.vessels, ...back].some((v) => v.id === r.ship))
        delete world.runs![id]; // its ship is no more
    // (Kept by mistake, before 2026-12-21.)
    for (const v of c.vessels) if (v.guest) this.gone.add(v.id);
    // The ship last flown waits to be flown on; it isn't left to itself.
    this.active = this.idle.get(world.active ?? "")?.v ?? null;
    if (this.active) this.idle.delete(this.active.id);
    else world.active = null;
    useCrew(world.crew, () => this.keep());
    useLying(world.things ?? [], (l) => {
      world.things = l.length ? l : undefined;
      this.keep();
    });
    // The ground as each ship's own save has it.
    reconcileLying(new Map(this.every.map((v) => [v.id, v.state.t])));
    useFlags(world.flags, (f) => {
      world.flags = f;
      this.keep();
    });
    store.tidy(world.id, used).catch(() => {
      /* next time */
    });
  }
  private fill(vs: Vessel[]) {
    this.idle.clear();
    this.aside = vs.filter((v) => isAway(v, this.world));
    for (const v of vs) {
      if (this.aside.includes(v)) continue;
      const s = mended(v.state);
      if (s !== v.state) {
        v.state = s;
        this.put.add(v.id);
      }
      this.idle.set(v.id, this.resting(v));
    } // ruined ships are put right and saved so
    this.people();
  }
  private resting(v: Vessel): Idle {
    return {
      v,
      ...this.compiled(v),
      track: null,
      warned: false,
      outcome: null,
    };
  }
  /** Parts came in while it is open (plugins/live.ts): ships that had stand-ins get the real ones. */
  partsCame() {
    for (const [id, i] of this.idle)
      if (!i.craft || i.craft.parts.some((p) => isStandId(p.def)))
        this.idle.set(id, { ...i, ...this.compiled(i.v) });
  }
  private compiled(v: Vessel): Pick<Idle, "craft"> {
    const c = this.designs.get(v.design);
    if (!c) return { craft: null };
    try {
      const made = compile(fitted(c));
      v.state = relaid(made, v.state);
      // By a beacon no suit's air is used (sim/eva.ts), flown or not: said here of those saved before it was.
      if (isAdrift(made.parts[0]?.def))
        for (const o of v.state.crew?.out ?? []) o.cast = true;
      return { craft: crewed(made, v.state) };
    } catch (e) {
      console.error(`Ship "${v.name}" can't be built`, e);
      return { craft: null };
    }
  }
  private people() {
    const m = new Map<string, { ship: string; name: string; role: string }>();
    for (const v of this.every) {
      for (const c of [
        ...(v.state.crew?.aboard ?? []),
        ...(v.state.crew?.out ?? []),
      ]) {
        m.set(c.id, { ship: v.name, name: c.name, role: c.role });
      }
    }
    setAway(m);
    this.hooks.changed();
  }
  get all(): Vessel[] {
    return [
      ...(this.active ? [this.active] : []),
      ...[...this.idle.values()].map((i) => i.v),
    ];
  }
  /** Those set aside too: for all that is kept, and nothing that is played. */
  get every(): Vessel[] {
    return [...this.all, ...this.aside];
  }
  /** How many ships have parts from this mod. */
  usingMod(mod: string) {
    return this.all.filter((v) => {
      const c = this.designs.get(v.design);
      return (
        !!c &&
        [...c.parts, ...(c.loose ?? []).flatMap((l) => l.parts)].some(
          (p) => baseId(p.part).split(".", 1)[0] === mod,
        )
      );
    }).length;
  }
  craftOf(v: Vessel) {
    const c = this.designs.get(v.design);
    return c && fitted(c);
  }
  /** A name no other ship has. */
  freeName(want: string) {
    const has = new Set(this.every.map((v) => v.name));
    let n = want;
    let k = 1;
    while (has.has(n)) n = `${want} ${++k}`;
    return n;
  }

  // ---- Where they are ---------------------------------------------------------------------------------
  pose(i: Idle, t: number): Pose {
    const p = poseAt(i.v.state, i.track, t);
    if (i.v.person) return this.aground(i, p, t);
    if (!i.v.state.wet) return p;
    // (Asked for several times a frame.)
    if (this.rode.get(i)?.t !== t)
      this.rode.set(i, { t, p: this.onWaves(p, t) });
    return this.rode.get(i)!.p;
  }
  /**
   * The path of somebody on their own knows no air (idle.ts), and would take one who is falling through the ground before
   * they are down. From there on they rest where they come down, or on the ground under the path until that is worked out.
   */
  private aground(i: Idle, p: Pose, t: number): Pose {
    if (i.v.state.mode === "landed") return p;
    const B = BODIES[p.body];
    const pf = atBody(B, t, p.r);
    const d = norm(pf);
    const floor = B.radius + surfaceHeight(B.id, d, B.radius) + HALF;
    if (len(pf) >= floor) return p;
    const down = i.outcome?.save;
    if (down?.mode === "landed") return poseAt(down, null, t);
    const r = atWorld(B, t, scale(d, floor));
    return { ...p, r, v: surfaceVelocity(B, r) };
  }
  /** Puts what lies in the water on the waves that are drawn (app/seaWaves.ts). */
  onWaves: (p: Pose, t: number) => Pose = (p) => p;
  private readonly rode = new WeakMap<Idle, { t: number; p: Pose }>();
  /** It is in the air, on its way to whatever its outcome is: there is nothing to take over. */
  falling(i: Idle, t: number) {
    return (
      (!!i.track?.play && !i.track.play.free) ||
      (!!i.track && i.track.stop !== null && t >= i.track.stop)
    );
  }

  // ---- Ships come and go ------------------------------------------------------------------------------
  private design(c: Craft) {
    const craft = honest(c);
    const hash = hashOf(craft);
    if (!this.designs.has(hash)) {
      this.designs.set(hash, craft);
      this.newDesigns.push({ hash, craft });
    }
    return hash;
  }
  /** A new ship, being flown from now on. Its state comes with the first note(). */
  add(name: string, c: Craft, state: FlightSave, guest?: string): Vessel {
    const v: Vessel = {
      id: newId(),
      name: this.freeName(name),
      design: this.design(c),
      state,
      rolledOut: state.t,
      flown: false,
      ...(guest && { guest }),
    };
    this.begin(v);
    this.trim();
    return v;
  }
  /** v is the ship being flown now. */
  begin(v: Vessel) {
    delete v.auto;
    delete v.ferry;
    delete v.after;
    delete v.debris;
    delete this.world.fallen;
    this.ended.delete(v.id);
    this.idle.delete(v.id);
    if (v.rec) v.rec = structuredClone(v.rec); // it is written on from here (see copied)
    this.active = v;
    this.was = null;
    this.world.active = v.id;
    this.gone.delete(v.id);
    this.put.add(v.id);
    this.people();
  }
  /** How the ship being flown is now; its staging may have been rearranged since. */
  note(s: FlightSave, c?: Craft) {
    const v = this.active;
    if (!v) return;
    v.state = s;
    this.world.t = s.t;
    if (c) v.design = this.design(c);
    this.put.add(v.id);
  }
  /** Nobody is flying it any more: it carries on by itself. Call look() after. */
  leave() {
    const v = this.active;
    this.active = null;
    this.world.active = null;
    if (!v) return;
    delete v.safe; // what becomes of it from here on stands
    this.idle.set(v.id, this.resting(v));
  }
  /** While the builder looks at the map: the ship last flown is shown with the others, but nothing becomes of it. */
  async shelve() {
    const v = this.active;
    if (!v) return;
    this.active = null; // world.active stays: it is still the one to go on with
    const i: Idle = { ...this.resting(v), held: true };
    this.idle.set(v.id, i);
    if (v.state.mode === "rails") i.track = await this.hooks.track(v.state);
  }
  unshelve() {
    for (const i of this.idle.values()) {
      if (i.held) {
        this.begin(i.v);
        return;
      }
    }
  }
  /** The world's record, begun when first asked for. */
  record(): FlightRecord {
    return (this.world.record ??= {
      launches: 0,
      placements: 0,
      recoveries: 0,
      put_backs: 0,
      checkpoint_returns: 0,
      ships_lost: [],
      parts_broken: [],
      crew: [],
      fuel_used_kg: 0,
      most_g: 0,
      time_flown_s: 0,
    });
  }
  /** Once more, for good. */
  tally(
    what:
      | "launches"
      | "placements"
      | "recoveries"
      | "put_backs"
      | "checkpoint_returns",
  ) {
    this.record()[what]++;
    this.keep();
  }
  /** The ship has left the pad, or was begun away from it: a launch, counted once. A guest's isn't ours to count. */
  left(v: Vessel) {
    if (v.flown) return;
    v.flown = true;
    if (!v.guest) this.tally("launches");
  }
  /** A ship goes out of the world: recovered, or lost. Debris counts as neither, and nor does a ship welded or docked into another. */
  private recordEnd(id: string, why: string) {
    const v = this.active?.id === id ? this.active : this.idle.get(id)?.v;
    // (welded or docked, it goes on as part of another)
    if (!v || v.guest || isDebris(v) || /^(Welded|Docked with) /.test(why))
      return;
    if (["Recovered", "Removed", "Taken apart"].includes(why))
      return this.tally("recoveries");
    const { aboard = [], out = [] } = v.state.crew ?? {};
    this.record().ships_lost.push({
      ship: v.name,
      why,
      crew: [...aboard, ...out].map((c) => crewMember(c.id)?.name ?? c.id),
    });
    this.keep();
  }
  /** end: what happened to it, and when. Without, it is as if it had never been. */
  drop(id: string, end?: { t: number; why: string }) {
    if (end) {
      this.recordEnd(id, end.why);
      this.ended.set(id, { id, ...end });
      this.world.t = Math.max(this.world.t, end.t);
    }
    if (this.idle.get(id)?.held) this.world.active = null;
    if (this.active?.id === id) {
      this.was = this.active;
      this.active = null;
      this.world.active = null;
    }
    this.idle.delete(id);
    this.put.delete(id);
    this.gone.add(id);
    this.people();
  }
  /** The ship being flown and another have docked: from now on they are one, and the other is no more. */
  join(other: string, to: Side) {
    delete this.active!.rec; // another ship from now on
    delete this.active!.safe;
    const v = this.active!;
    const was = v.name;
    const trip = together(v.trip, this.idle.get(other)?.v.trip);
    if (trip) v.trip = trip;
    v.state = to.s;
    v.design = this.design(to.craft);
    this.put.add(v.id);
    v.name = "";
    this.drop(other, { t: to.s.t, why: `Docked with ${was}` });
    v.name = this.freeName(to.name);
    this.hooks.changed();
  }
  /** The ship being flown came apart: it goes on as `mine`, and `other` is a ship of its own. */
  part(mine: Side, other: Side): Vessel {
    delete this.active!.rec; // another ship from now on
    delete this.active!.safe;
    const v = this.active!;
    // What is in a lab counts for whoever brought it there.
    const theirs = Object.values(other.s.mods ?? {}).flatMap((m) =>
      samplesOfPart({ ...m, lab: {} }),
    );
    const trips = apartTrips(v.trip, (m) =>
      theirs.some((b) => sameSample(b, m)),
    );
    if (trips.mine) v.trip = trips.mine;
    v.state = mine.s;
    v.design = this.design(mine.craft);
    this.put.add(v.id);
    v.name = "";
    v.name = this.freeName(mine.name);
    const o: Vessel = {
      id: newId(),
      name: this.freeName(other.name),
      design: this.design(other.craft),
      state: other.s,
      rolledOut: v.rolledOut,
      flown: true,
      ...(trips.other && {
        trip: { ...trips.other, of: trips.other.of ?? v.id },
      }),
    };
    this.put.add(o.id);
    this.idle.set(o.id, this.born(o));
    this.people();
    this.trim();
    return o;
  }
  /** Somebody outside took parts off this ship or put some on: it is now like this. */
  refit(v: Vessel, to: Side) {
    delete v.rec;
    delete v.safe;
    v.state = to.s;
    v.design = this.design(to.craft);
    this.put.add(v.id);
    if (v.debris && flyable(to)) delete v.debris;
    if (this.idle.has(v.id)) this.idle.set(v.id, this.resting(v));
    this.people();
  }
  /** How far the trip of the ship being flown has got. */
  noted(v: Vessel, rec: Rec | undefined) {
    if (rec) v.rec = rec;
    else delete v.rec;
  }
  /** A ship that flies by itself sets off. */
  send(name: string, c: Craft, plan: AutoPlan, auto: Auto): Vessel {
    const v: Vessel = {
      id: newId(),
      name: this.freeName(name),
      design: this.design(c),
      state: structuredClone(plan.phases[0].state),
      rolledOut: auto.t0,
      flown: true,
      auto,
    };
    this.put.add(v.id);
    this.idle.set(v.id, { ...this.resting(v), plan });
    this.people();
    this.trim();
    return v;
  }
  /** A ship that stands there sets off on a hop. */
  hop(v: Vessel, plan: AutoPlan, auto: Auto, ferry?: Ferry) {
    v.state = structuredClone(plan.phases[0].state);
    v.auto = auto;
    v.flown = true;
    delete v.rec;
    delete v.after;
    if (ferry) v.ferry = ferry;
    else delete v.ferry;
    this.put.add(v.id);
    this.idle.set(v.id, { ...this.resting(v), plan });
    this.people();
  }
  /** It stays where it is. */
  stay(v: Vessel) {
    delete v.ferry;
    this.put.add(v.id);
  }
  /** It has landed by itself: what it does next (undefined: nothing more). */
  next(v: Vessel, after: Vessel["after"]) {
    if (after) v.after = after;
    else delete v.after;
    this.put.add(v.id);
  }
  /** A hose is run from this ship, or let go. */
  tied(v: Vessel, hose: Vessel["hose"]) {
    if (hose) v.hose = hose;
    else delete v.hose;
    this.put.add(v.id);
  }
  /** It isn't to dock with that one for now, or may again. */
  letsBe(v: Vessel, id: string, on: boolean) {
    const ids = (v.letBe ?? []).filter((x) => x !== id);
    if (on) ids.push(id);
    if (ids.length) v.letBe = ids;
    else delete v.letBe;
    this.put.add(v.id);
  }
  went(v: Vessel, trip: Trip) {
    v.trip = trip;
    this.put.add(v.id);
  }
  /** A piece that has just come off: marked as debris if nothing can fly it. */
  private born(v: Vessel, debris = true) {
    const i = this.resting(v);
    if (debris && i.craft && !flyable({ c: i.craft, s: v.state }))
      v.debris = true;
    return i;
  }
  /** Debris that is in use: moored, hosed, docked, awake, or the player is busy with it. */
  private inUse() {
    return new Set<string | null>([
      ...(this.hooks.inUse?.() ?? []),
      ...this.all.flatMap((v) => (v.hose ? [v.id, v.hose.with] : [])),
      ...[...this.idle.values()].flatMap((i) =>
        i.awake || i.v.state.dock ? [i.v.id] : [],
      ),
    ]);
  }
  /** Debris that may be taken out of the way without a word: not the one flown, and not in use. */
  clearable(v: Vessel) {
    const i = this.idle.get(v.id);
    return !!i && !i.held && !v.guest && isDebris(v) && !this.inUse().has(v.id);
  }
  /** How many ships of ours there are: debris is none. */
  ships() {
    return this.kept.filter((v) => !isDebris(v) && !v.person).length;
  }
  /** Over the caps, the oldest debris goes. */
  private trim() {
    const t = this.world.t;
    const flown = this.active && poseAt(this.active.state, null, t);
    const idle = [...this.idle.values()];
    for (const id of overCaps(
      idle.map((i) => i.v),
      t,
      flown,
      this.inUse(),
    )) {
      const i = this.idle.get(id)!;
      if (nearFlown(i.v, t, flown)) this.hooks.trimmed?.(i);
      this.drop(id);
    }
  }
  /** Something taken off a ship, left to itself. debris false: it is never counted as that. */
  loose(piece: Side, debris = true): Vessel {
    const v: Vessel = {
      id: newId(),
      name: this.freeName(piece.name.slice(0, 34)),
      design: this.design(piece.craft),
      state: piece.s,
      rolledOut: piece.s.t,
      flown: true,
    };
    this.put.add(v.id);
    this.idle.set(v.id, this.born(v, debris));
    this.people();
    this.trim();
    return v;
  }
  /** Somebody on their own from now on (persons.ts), as they are at t: always the same ship for the same person. */
  onOwn(o: Out, t: number): Vessel {
    const v = personVessel(o, t, personId(this.world.crew, o.id));
    this.idle.delete(v.id);
    this.gone.delete(v.id);
    this.ended.delete(v.id);
    v.name = this.freeName(v.name);
    if (!this.designs.has(v.design)) {
      const suit = suitDesign();
      this.designs.set(suit.hash, suit.craft);
      this.newDesigns.push(suit);
    }
    this.put.add(v.id);
    this.idle.set(v.id, this.resting(v));
    this.people();
    this.keep(); // (their ship's id is kept with the crew)
    return v;
  }
  /** What it uses and makes by itself has been worked out, if nothing has happened to it since. */
  settled(id: string, was: FlightSave, now: FlightSave) {
    const i = this.idle.get(id);
    if (i?.v.state === was) {
      i.v.state = now;
      this.put.add(id);
    }
  }
  rename(id: string, name: string) {
    const v = this.all.find((x) => x.id === id);
    const n = name.trim().slice(0, 40);
    if (!v || !n || n === v.name) return;
    const was = v.name;
    const c = this.craftOf(v);
    v.name = this.freeName(n);
    if (c?.ships) {
      renameMark(c, was, v.name);
      v.design = this.design(c);
    }
    this.put.add(id);
    this.people();
  }

  /** Every ship on the ground stands on it, and whoever is out on foot, though the terrain may have been another when it was saved. Once the launch sites are known. */
  settle() {
    for (const v of this.all) {
      const out = v.state.crew?.out.map(footing);
      if (out?.some((o, i) => o !== v.state.crew!.out[i])) {
        v.state = { ...v.state, crew: { ...v.state.crew!, out } };
        this.put.add(v.id);
      }
      const s = v.state;
      if (s.mode !== "landed" || !s.pf) continue;
      const pf = s.gh === undefined ? s.pf : onGround(s.body, s.pf, s.gh);
      if (pf === s.pf && s.gh !== undefined) continue;
      v.state = { ...s, pf, gh: groundUnder(s.body, pf) };
      this.put.add(v.id);
    }
  }

  // ---- Going back ---------------------------------------------------------------------------------------
  before(): Before {
    return {
      t: this.world.t,
      vessels: copied(this.every, this.active),
      dose: dosed(),
      log: logged(),
      earned: lengthOf(this.world),
    };
  }
  back(b: Before) {
    for (const v of this.every) this.gone.add(v.id);
    for (const v of b.vessels) {
      this.gone.delete(v.id);
      this.ended.delete(v.id);
      this.put.add(v.id);
    }
    this.active = null;
    this.world.active = null;
    this.world.t = b.t;
    this.turn++; // what is being worked out is about ships as they no longer are
    this.fill(copied(b.vessels));
    doseBack(b.dose);
    logBack(b.log);
    cutTo(this.world, b.earned);
    this.settle();
  }

  // ---- What the others need, and when -------------------------------------------------------------------
  private turn = 0;
  private looking = false;
  private again = false;
  /** A ship that stands at a base as it is at time t, for its power to be dealt out. */
  standing(i: Idle, t: number): FlightSave {
    const s = i.v.state;
    if (t > s.t) Object.assign(s, carryOn(s, null, t));
    return s;
  }
  /** It has another share of a base's power, or none any more. */
  dealt(i: Idle, power: FlightSave["power"]) {
    i.v.state.power = power;
    this.put.add(i.v.id);
  }
  /** A beam brings it so many W from world time t on (less than 0: it sends them), or none any more. */
  beamed(i: Idle, w: number, t: number) {
    const s = i.v.state;
    if (!s.power) return;
    if (t > s.t) Object.assign(s, carryOn(s, i.track, t));
    const { beam: _, ...own } = s.power;
    s.power = { ...own, ...(w && { beam: w }) };
    this.put.add(i.v.id);
  }
  /** What a ship nobody flies is docked to has changed. Nothing any more (undefined): it goes on by itself from here. */
  moored(i: Idle, dock: Moored | undefined) {
    const s = i.v.state;
    if (dock) s.dock = dock;
    else {
      Object.assign(s, carryOn(s, i.track, Math.max(s.t, this.world.t)));
      delete s.dock;
      i.track = null;
    }
    this.put.add(i.v.id);
  }
  /** The sim has moved a ship nobody flies. Unless it looks different, the same object is kept: what is drawn of it needn't be built again. */
  moved(i: Idle, s: FlightSave) {
    const was = i.v.state;
    const same =
      `${was.stageIdx}/${was.lost.join()}/${(was.broken ?? []).join()}` ===
      `${s.stageIdx}/${s.lost.join()}/${(s.broken ?? []).join()}`;
    if (same) {
      for (const k of ["pf", "qpf", "gh", "press", "broken"] as const)
        delete was[k];
      Object.assign(was, s, { mods: was.mods });
    } else {
      delete i.v.rec;
      i.v.state = s;
    }
    delete i.v.auto;
    i.plan = undefined;
    i.track = null;
    i.outcome = null;
    i.warned = false;
    this.put.add(i.v.id);
  }
  /** See to every idle ship that needs something by time now(), then let the clock run to the next one that will. */
  async look(now: () => number) {
    if (this.looking) {
      this.again = true;
      return;
    }
    this.looking = true;
    this.hooks.limit({ at: now(), stop: false }); // it waits meanwhile
    try {
      do {
        this.again = false;
        const turn = this.turn;
        for (const i of [...this.idle.values()]) {
          await this.see(i, now(), turn).catch((e) => {
            i.failed = true;
            console.error(`Ship "${i.v.name}" could not be seen to`, e);
          });
          if (turn !== this.turn) break;
        }
      } while (this.again);
    } finally {
      this.looking = false;
      this.hooks.limit(this.due());
    }
  }
  /** On with a ship that flies by itself, to the stretch it is on at time t. */
  private async fly(i: Idle, t: number, stale: () => boolean) {
    const v = i.v;
    let p = i.plan ?? (await this.hooks.auto(v.auto!, v));
    if (stale()) return;
    if (typeof p === "string") {
      // its trip is no longer known: one on a hop never left, another is left to itself
      if (v.auto!.own) {
        v.state = v.auto!.own;
        i.track = null;
      }
      delete v.auto;
      this.put.add(v.id);
      return;
    }
    i.plan = p;
    const on = (x: AutoPlan) => {
      let k = 0;
      while (k + 1 < x.phases.length && x.phases[k + 1].t <= t) k++;
      return k;
    };
    let k = on(p);
    if (i.at === k) return;
    const spot =
      p.phases[k].what === "landing" || p.phases[k].what === "down"
        ? this.hooks.elsewhere(v)
        : null;
    if (spot) {
      const auto = { ...v.auto!, spot };
      const q = await this.hooks.auto(auto, v);
      if (stale()) return;
      if (typeof q !== "string") {
        const was = poseAt(v.state, p.phases[k].track, t);
        v.auto = auto;
        i.plan = p = q;
        k = on(q);
        // Over to the new way little by little.
        const now = poseAt(q.phases[k].state, q.phases[k].track, t);
        const d = sub(was.r, now.r);
        if (was.body === now.body && len(d) < 5000) {
          for (const x of q.phases.slice(k)) {
            if (x.what !== "down")
              x.track.slip = { d, t0: t, T: Math.max(1, (q.arrive - t) * 0.7) };
          }
        }
      }
    }
    const { state, track, what } = p.phases[k];
    const last = k === p.phases.length - 1;
    i.at = k;
    v.state = structuredClone(i.craft ? relaid(i.craft, state) : state);
    i.track = track;
    this.put.add(v.id);
    if (!last) return;
    const auto = v.auto;
    delete v.auto;
    i.plan = undefined;
    if (what === "down") {
      i.track = null;
      this.hooks.landed(v, auto);
    } else this.hooks.stranded(v);
  }
  private async see(i: Idle, t: number, turn: number) {
    const stale = () => turn !== this.turn || this.idle.get(i.v.id) !== i;
    if (i.v.auto) {
      await this.fly(i, t, stale);
      if (i.v.auto) return;
    }
    while (
      !stale() &&
      !i.held &&
      !i.failed &&
      !i.awake &&
      i.v.state.mode !== "landed"
    ) {
      i.track ??= await this.hooks.track(i.v.state);
      if (stale()) return;
      const { stop, until } = i.track;
      if (stop === null) {
        if (until > t) return;
        this.set(i, carryOn(i.v.state, i.track, until)); // on to the next world, or another look round
        continue;
      }
      if (t < stop) {
        // (of somebody on their own nothing is asked: they come down by themself)
        if (t >= stop - NOTICE && !i.warned && !isDebris(i.v) && !i.v.person) {
          i.warned = true;
          this.hooks.soon(i, stop);
        }
        return;
      }
      if (!i.craft) return; // as it is until its parts are back
      i.outcome ??= await this.hooks.run({
        craft: i.craft,
        save: carryOn(i.v.state, i.track, stop),
      });
      if (stale() || i.outcome.t > t) return;
      const { save, why, t: when } = i.outcome;
      if (!save) {
        const last = carryOn(i.v.state, i.track, stop);
        this.drop(i.v.id, { t: when, why });
        if (isDebris(i.v)) this.keep();
        else this.hooks.lost(i.v, why, last);
        return;
      }
      this.set(i, save);
      if (save.mode !== "landed") continue;
      if (isDebris(i.v)) this.keep();
      else this.hooks.landed(i.v);
    }
  }
  private set(i: Idle, s: FlightSave) {
    i.v.state = s;
    i.track = null;
    i.outcome = null;
    i.warned = false;
    this.put.add(i.v.id);
  }
  /** The clock stands still at this time while flights by themselves are planned, for as many as have asked. null: one is done. */
  wait(at: number | null) {
    if (at === null) this.waiting--;
    else if (!this.waiting++) this.waitsAt = at;
  }
  private waiting = 0;
  private waitsAt = 0;
  /** runs: the supply runs that are due at a time count too: the clock waits there until they are sent. */
  private due(runs = true): { at: number; stop: boolean } | null {
    let best: { at: number; stop: boolean } | null = null;
    if (runs && this.waiting) best = { at: this.waitsAt, stop: false };
    if (runs)
      for (const { next, away } of Object.values(this.world.runs ?? {}))
        if (!away && next !== undefined && next < (best?.at ?? Infinity))
          best = { at: next, stop: false };
    for (const i of this.idle.values()) {
      const leaves = runs ? i.v.after?.next : undefined;
      if (!i.held && leaves !== undefined && leaves < (best?.at ?? Infinity))
        best = { at: leaves, stop: false };
      if (
        !i.track ||
        i.held ||
        i.failed ||
        i.awake ||
        (!i.craft && i.track.stop !== null)
      )
        continue;
      const { stop, until } = i.track;
      const n =
        stop === null
          ? { at: until, stop: false }
          : i.outcome
            ? { at: i.outcome.t, stop: false }
            : i.warned || isDebris(i.v) || i.v.person
              ? { at: stop, stop: false }
              : { at: stop - NOTICE, stop: true };
      if (n.at < (best?.at ?? Infinity)) best = n;
    }
    return best;
  }
  /** Nothing in the world needs anybody before time t. */
  quietUntil(t: number) {
    const n = this.due(false); // (a supply run needs nobody)
    return !n || n.at >= t;
  }

  // ---- Saving -----------------------------------------------------------------------------------------------
  private saving: Promise<boolean> = Promise.resolve(true);
  private soon = 0;
  /** Save within a second: several changes in a row make one save. */
  keep() {
    if (!this.soon) this.soon = window.setTimeout(() => void this.save(), 1000);
  }
  /** A new site is kept, wherever this world is: it may be refused there. */
  async keptSite(id: string): Promise<boolean> {
    await this.save();
    await this.store.flush?.(4);
    return this.world.sites.some((s) => s.id === id);
  }
  /** True: it is saved as it is now. (If not, hooks.failed has said so.) */
  save(): Promise<boolean> {
    clearTimeout(this.soon);
    this.soon = 0;
    // (Kept so, it would never open again: what was saved last stands.)
    if (!Number.isFinite(this.world.t)) {
      this.hooks.failed(new Error("The world's clock is no number"));
      return Promise.resolve(false);
    }
    this.world.saved = Date.now();
    const byId = new Map(this.kept.map((v) => [v.id, v]));
    // The ways back hold every ship as it was at each: hundreds of KB that nobody writes on, so they are handed over as they are.
    const { revert, ...world } = this.world;
    const guest = !!this.active?.guest;
    const c: Change = structuredClone({
      world: { ...world, revert: null, ...(guest && { active: null }) },
      put: [...this.put].flatMap((id) => byId.get(id) ?? []),
      gone: [...this.gone],
      ended: [...this.ended.values()],
      designs: this.newDesigns,
    });
    if (revert && !guest) c.world.revert = { ...revert };
    this.put.clear();
    this.gone.clear();
    this.ended.clear();
    this.newDesigns = [];
    return (this.saving = this.saving
      .then(async () => {
        await this.store.save(c);
        return true;
      })
      .catch((e) => {
        // Not lost: the next save tries again, unless it has been overtaken.
        for (const v of c.put!) if (!this.gone.has(v.id)) this.put.add(v.id);
        for (const id of c.gone!) if (!this.put.has(id)) this.gone.add(id);
        for (const e of c.ended!)
          if (this.gone.has(e.id)) this.ended.set(e.id, e);
        this.newDesigns.unshift(...c.designs!);
        this.hooks.failed(e);
        return false;
      }));
  }
  /** After save, where the page is about to go: what was saved is kept somewhere, waited for if need be. */
  async safe(): Promise<boolean> {
    return (await this.store.safe?.()) ?? true;
  }
  /** All that is ours to keep: a ship ridden in is another player's, and is in no save or copy of this world. */
  private get kept() {
    return this.every.filter((v) => !v.guest);
  }
  contents(): Contents {
    const vessels = this.kept.map((v) => ({ ...v, rec: undefined })); // (a file leaves them out: store.ts, fromFile)
    const used = new Set(vessels.map((v) => v.design));
    return structuredClone({
      world: { ...this.world, revert: null },
      vessels,
      designs: [...this.designs].flatMap(([hash, craft]) =>
        used.has(hash) ? [{ hash, craft }] : [],
      ),
    });
  }
}

/** A craft with the people it has on board now, not the ones it was launched with. */
/**
 * These ships as they are now. How each got where it is (rec, tens of KB) is the same object in all copies: only the one being flown
 * (flown) is still written on. So a save, which has every checkpoint in it, has each once.
 */
const copied = (all: readonly Vessel[], flown: Vessel | null = null) =>
  all.map((v): Vessel => {
    if (!v.rec || v === flown) return structuredClone(v);
    const { rec, ...rest } = v;
    return { ...structuredClone(rest), rec };
  });
/** Somebody aboard, or a seat or working probe core still on it (with power or not): it can be flown. Not debris. */
export function canTakeOver(i: Idle) {
  return !!i.craft && flyable({ c: i.craft, s: i.v.state });
}
export function crewed(c: Compiled, s: FlightSave): Compiled {
  if (
    !s.crew ||
    (!s.crew.out.length && !c.parts.some((p) => partDef(p.def).crew))
  )
    return c; // no seats: nobody is needed to fly it
  // What they have learned, and the job a cadet has picked, since this was saved.
  for (const x of [...s.crew.aboard, ...s.crew.out]) {
    const m = crewMember(x.id);
    if (m) {
      x.role = m.role;
      x.level = ableLevel(x.id);
    }
  }
  const out = s.crew.out.map((o) => ({
    id: o.id,
    name: o.name,
    role: o.role,
    level: o.level,
    part: o.from.part,
    seat: o.from.seat,
  }));
  return { ...c, crew: [...s.crew.aboard.map((x) => ({ ...x })), ...out] };
}
