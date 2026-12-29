import type { Sample } from "../progress/jobs";
import { doneBy } from "./leftLabs";
import { doneIn } from "./samples";
import { noteWalks } from "./walks";
import {
  ableLevel,
  addDose,
  awayOn,
  crewMember,
  doseOf,
  healed,
} from "../crew/roster";
import { BODIES, DAY, TELLUS, bodyPos, spin, type Body } from "../sim/bodies";
import { propagate } from "../sim/kepler";
import { charged, type Pose } from "../sim/idle";
import type { Snapshot } from "../sim/protocol";
import { add, len, norm, qRotate, sub, type Quat, type Vec3 } from "../sim/vec";
import { groundHeight } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import { attachedAt, orient, type Compiled } from "../vessel/craft";
import { baseOf } from "../vessel/dock";
import type { Idle, LiveWorld } from "../world/live";
import { readsOf } from "../modules/instrument";
import type { Kind, Spot } from "./measures";
import { Notebook, type Soil } from "./notebook";
import { difficulty } from "../sim/difficulty";
import { STAGES, inTheOpen, ratesAt, stageOf, type Rates } from "./radiation";
import {
  SUIT,
  middle,
  reaching,
  shelterOf,
  shineAt,
  type Reactor,
  type Shelter,
} from "./shield";
import { atBody, turnedAbout } from "../sim/axis";

/**
 * Keeps count of the radiation everybody takes, on the ship being flown and all the others, and writes down what the
 * counters aboard pass through. Run a few times a second: whatever time has gone by since is looked at in steps along the orbit.
 */
export interface WatchHost {
  live(): LiveWorld;
  snap(): Snapshot | null;
  craft(): Compiled;
  /** No walk is noted: the player was put where they are (the settings' Development). */
  held(): boolean;
  say(text: string): void;
  /** Something the player should see: no time warp. */
  slow(): void;
  /** The master alarm, and its end (app/masterAlarm.ts). */
  alarm(key: string, text: string): void;
  alarmOver(key: string): void;
  train(id: string, level: number, rad: number): void;
  /** Somebody was in a belt for the first time. */
  belt(ids: string[], body: number): void;
  /** A counter is in a belt that has been measured. */
  measured(): void;
  /** A lab found out what a sample from there is: they learn from it. */
  studied(ids: string[], body: number): void;
  /** What samples of the ground are. */
  ground(
    b: Body,
    places: readonly (readonly [number, number, number])[],
  ): Soil | null;
}
/** Now, on the ship being flown: in the open, and what there is. counter: it carries one that works. */
export interface Reading {
  open: number;
  rates: Rates;
  counter: boolean;
  /** For each of the crew, % a day as they are now. */ each: Map<
    string,
    number
  >;
}
const hasCounter = (
  c: Compiled,
  stage: number,
  broken: readonly number[],
  mods: Record<number, any> | undefined,
  lost: readonly number[] = [],
) =>
  c.parts.some(
    (p, i) =>
      !!partDef(p.def).modules?.counter &&
      mods?.[i]?.counter?.on !== false &&
      !broken.includes(i) &&
      !lost.includes(i) &&
      attachedAt(c, p.seg, stage),
  );
/** A nuclear engine as it shines: % a day 10 m to its side, as it is now and on the average since last looked. */
interface Shining extends Reactor {
  now: number;
  avg: number;
  running: boolean;
}
/** A stopped reactor: the share of what it ran at that is left, and s of game time for that to fade to 1/e. */
const AFTER = 0.05;
const FADE = 600;
/** % a day from an engine that somebody is warned at. */
const TOO_CLOSE = 500;
const TOPIC: Record<Kind, string> = {
  temperature: "how warm it is",
  pressure: "how thick the air is",
  gravity: "how hard it pulls",
  quakes: "whether the ground is still",
  air: "what the air is made of",
  field: "its magnetic field",
  goo: "what became of the goo",
  materials: "what it does to materials",
};
const topics = (kinds: Iterable<Kind>) => {
  const all = [...kinds].map((k) => TOPIC[k]);
  return all.length > 1
    ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`
    : all[0];
};
/** Where a ship nobody flies is, as an instrument needs it. */
function spotAt(p: Pose, t: number, down: boolean): Spot {
  const b = BODIES[p.body];
  const place = atBody(b, t, norm(p.r));
  const altitude = len(p.r) - b.radius;
  const ground = b.star ? 0 : groundHeight(b.id, place, b.radius);
  return {
    body: b.id,
    place,
    altitude,
    height: down ? 0 : Math.max(0, altitude - ground),
    situation: !down ? "flying" : b.ocean && ground <= 0 ? "afloat" : "landed",
    time: t,
  };
}
const mean = (xs: Rates[]): Rates => {
  const n = xs.length;
  const s = (k: "belt" | "star" | "deep") =>
    xs.reduce((a, x) => a + x[k], 0) / n;
  return {
    belt: s("belt"),
    star: s("star"),
    deep: s("deep"),
    sun: xs[n - 1].sun,
    in: xs[n - 1].in,
  };
};

export class RadiationWatch {
  now: Reading | null = null;
  readonly book: Notebook;
  private gen = -1;
  private last = 0;
  private at: { body: number; r: Vec3 } | null = null;
  private readonly felt: string[] = [];
  private readonly idleAt = new Map<string, number>();
  private turn = 0;
  private walkAt = 0;
  private shelters = new Map<number, { until: number; s: Shelter }>();
  private entered = "";
  /** What is left in each stopped reactor, by part, as a share of full. */
  private readonly glow = new Map<number, number>();
  /** Who has been told they are too close to one. */
  private readonly warned = new Set<string>();
  /** Whose dose sounds the alarm, at which stage. */
  private readonly sick = new Map<string, number>();
  constructor(private readonly h: WatchHost) {
    this.book = new Notebook(
      () => (h.live().world.data ??= {}),
      () => h.live().keep(),
    );
  }

  tick() {
    const s = this.h.snap();
    const t = s?.t ?? this.h.live().world.t;
    if (s && s.mode !== "destroyed") this.flown(s);
    else {
      this.now = null;
      this.at = null;
    }
    if (s && performance.now() > this.walkAt) {
      this.walkAt = performance.now() + 1000;
      if (!this.h.held())
        noteWalks(
          this.book,
          s,
          crewMember,
          this.h.live().active?.name ?? "",
          (x) => this.h.say(x),
        );
    }
    this.left(t);
    if (this.felt.length) this.h.say(this.felt.splice(0).join(". ")); // a crew often gets there together
    healed(t, (id) => {
      const on = awayOn(id);
      return !on || this.atHome(id);
    });
    for (const [id, stage] of this.sick) {
      if (stageOf(doseOf(id)) >= stage) continue;
      this.sick.delete(id);
      this.h.alarmOver(`dose:${id}`);
    }
    if (s) this.tell(s);
  }
  /** The sim slows the unwell (sim/unwell.ts): told when its idea of somebody's radiation is out of date. */
  private tell(s: Snapshot) {
    for (const c of [...s.crew.aboard, ...s.crew.out]) {
      const now = stageOf(doseOf(c.id));
      if ((s.rad?.[c.id] ?? 0) !== now)
        this.h.train(c.id, ableLevel(c.id), now);
    }
  }
  /** On the ground of the home planet they get better too, if slower than in a bed: there is air overhead. */
  private atHome(id: string) {
    const v = this.h
      .live()
      .all.find((x) =>
        [...(x.state.crew?.aboard ?? []), ...(x.state.crew?.out ?? [])].some(
          (c) => c.id === id,
        ),
      );
    return (
      !!v &&
      v.state.mode === "landed" &&
      v.state.body === TELLUS.id &&
      (v !== this.h.live().active || this.h.snap()?.mode === "landed")
    );
  }
  private shelter(
    c: Compiled,
    cabin: number,
    stage: number,
    prop: number[],
  ): Shelter {
    const was = this.shelters.get(cabin);
    const now = performance.now();
    if (was && was.until > now) return was.s;
    const s = shelterOf(c, cabin, stage, prop);
    this.shelters.set(cabin, { until: now + 1500, s });
    return s;
  }
  /** The nuclear engines of the ship being flown that run or are still hot, dt s after the last look. */
  private reactors(s: Snapshot, c: Compiled, dt: number): Shining[] {
    const out: Shining[] = [];
    for (const [i, e] of c.engines.entries()) {
      const p = c.parts[e.part];
      if (!e.nuclear || !attachedAt(c, p.seg, s.stageIdx)) continue;
      const level = s.engLevel?.[i] ?? 0;
      let now = level;
      let avg = level;
      if (level > 0) this.glow.set(e.part, AFTER * level);
      else {
        const was = this.glow.get(e.part);
        if (was === undefined) continue;
        const left = Math.exp(-dt / FADE);
        now = was * left;
        avg = dt > 0 ? (was * FADE * (1 - left)) / dt : was;
        this.glow.set(e.part, now);
      }
      out.push({
        part: e.part,
        at: middle(p),
        up: orient(p, [0, 1, 0]),
        now: now * e.nuclear.shine,
        avg: avg * e.nuclear.shine,
        running: level > 0,
      });
    }
    return out;
  }
  /** What the engines give somebody, % a day; a warning the first time it is far too much. share: of each one, where they are. */
  private engines(
    id: string,
    all: readonly Shining[],
    share: (x: Shining) => number,
  ): { now: number; avg: number } {
    let now = 0;
    let avg = 0;
    let running = false;
    for (const x of all) {
      const k = share(x);
      now += x.now * k;
      avg += x.avg * k;
      running ||= x.running;
    }
    if (now <= TOO_CLOSE) this.h.alarmOver(`reactor:${id}`);
    if (now > TOO_CLOSE && !this.warned.has(id)) {
      this.warned.add(id);
      this.h.slow();
      this.h.alarm(`reactor:${id}`, "Reactor too close");
      this.felt.push(
        `${crewMember(id)?.name} is too close to the ${running ? "running nuclear engine" : "nuclear engine: it is still hot"}`,
      );
    }
    return { now, avg };
  }
  private flown(s: Snapshot) {
    if (s.gen !== this.gen || s.t < this.last) {
      this.gen = s.gen;
      this.last = s.t;
      this.at = null;
      this.shelters.clear();
      this.entered = "";
      this.glow.clear();
      this.warned.clear();
    }
    const c = this.h.craft();
    const dt = s.t - this.last;
    const B = BODIES[s.body];
    const from = this.last;
    this.last = s.t;
    const n =
      dt <= 0 || s.mode === "flight"
        ? 1
        : Math.max(1, Math.min(48, Math.ceil(dt / 45)));
    const place = (t: number): Vec3 =>
      t === s.t || s.mode === "flight"
        ? s.r
        : s.mode === "landed"
          ? turnedAbout(B, s.r, spin(B, t) - spin(B, s.t))
          : propagate(s.r, s.v, t - s.t, B.mu).r;
    const spots = Array.from({ length: n }, (_, k) => {
      const t = n === 1 ? s.t : from + ((k + 1) * dt) / n;
      return { t, r: place(t) };
    });
    const all = spots.map((x) => ratesAt(s.body, x.r, x.t));
    const avg = mean(all);
    const here = all[n - 1];
    const counter = hasCounter(
      c,
      s.stageIdx,
      s.power?.dead ? c.parts.map((_, i) => i) : s.broken,
      s.mods,
    );
    const name = this.h.live().active?.name ?? c.name;
    if (counter) {
      for (const x of spots) {
        this.measure(s.body, x.r, x.t, dt / n, name);
      }
    } else this.at = null;
    this.instruments(s, c, name);
    this.labs(
      Object.values(s.mods ?? {}).flatMap(doneIn),
      s.crew.aboard,
      name,
      false,
    );
    const each = new Map<string, number>();
    const days = Math.max(0, dt) / DAY;
    const hot = this.reactors(s, c, Math.max(0, dt));
    for (const a of s.crew.aboard) {
      const by = this.shelter(c, a.part, s.stageIdx, s.prop);
      const eng = this.engines(a.id, hot, (x) => by.reactor(x));
      each.set(a.id, reaching(here, by, s.q) + eng.now);
      this.dose(a.id, (reaching(avg, by, s.q) + eng.avg) * days, s.t);
    }
    for (const o of s.crew.out) {
      const x = o.body === s.body ? ratesAt(o.body, o.r, s.t) : here;
      const at = reaching(x, SUIT, s.q);
      let eng = { now: 0, avg: 0 };
      if (hot.length && o.body === s.body) {
        // where they are in the ship's own space, whose origin is below its bottom
        const [px, py, pz] = qRotate(
          [-s.q[0], -s.q[1], -s.q[2], s.q[3]],
          sub(o.r, s.r),
        );
        const p: Vec3 = [px, py + baseOf(c, s), pz];
        eng = this.engines(o.id, hot, (e) => shineAt(e, p));
      }
      each.set(o.id, at + eng.now);
      this.dose(o.id, (at + eng.avg) * days, s.t);
    }
    this.now = { open: inTheOpen(here), rates: here, counter, each };
    const key = here.in ? `${here.in.body} ${here.in.name}` : "";
    if (key && here.belt > 2 && key !== this.entered) {
      this.entered = key;
      const who = [...each.keys()];
      if (counter)
        this.h.say(
          `Radiation: ${BODIES[here.in!.body].name}'s ${here.in!.name}`,
        );
      if (who.length) this.h.belt(who, here.in!.body);
    } else if (!key) this.entered = "";
  }
  /** What the other instruments aboard find here. */
  private instruments(s: Snapshot, c: Compiled, ship: string) {
    if (s.mode === "destroyed") return;
    const b = BODIES[s.body];
    const found = new Set<Kind>();
    for (const [i, p] of c.parts.entries()) {
      const d = partDef(p.def).modules?.instrument;
      const on = s.mods?.[i]?.instrument;
      if (
        !d ||
        on?.at?.body !== s.body ||
        s.broken.includes(i) ||
        !attachedAt(c, p.seg, s.stageIdx)
      )
        continue;
      const who = s.crew.aboard[0]?.name ?? "";
      for (const k of readsOf(d as { reads: string }))
        if (this.book.noted(b, k, on.at as Spot, { who, ship })) found.add(k);
    }
    if (found.size) this.h.say(`In the notebook: ${b.name}, ${topics(found)}`);
    const by = { who: s.crew.aboard[0]?.name ?? "", ship };
    if (b.hole && s.behind && this.book.slowed(b, s.behind, s.t, by))
      this.h.say(
        `In the notebook: ${b.name}. The ship's clock runs slower than those at home`,
      );
  }
  /** done: samples that labs are done with. left: on a ship nobody flies. */
  private labs(
    done: readonly Sample[],
    aboard: readonly { id: string; name?: string }[],
    ship: string,
    left: boolean,
  ) {
    const of = new Set<number>();
    const by = { who: aboard[0]?.name ?? "", ship };
    for (const m of done) {
      const b = BODIES[m.body];
      if (b && this.book.studied(b, m, by, (x, l) => this.h.ground(x, l)))
        of.add(m.body);
    }
    for (const body of of) {
      this.h.say(
        `${left ? `${ship}'s` : "The"} lab knows what came from ${BODIES[body].name}: see the notebook`,
      );
      const able = aboard
        .map((a) => a.id)
        .filter((id) => crewMember(id)?.role === "scientist");
      if (able.length) this.h.studied(able, body);
    }
  }
  /** A counter at r: what it passes is written down, for the world here and the one it goes round. */
  private measure(body: number, r: Vec3, t: number, gap: number, ship: string) {
    const was = this.at?.body === body && gap < 900 ? this.at.r : null;
    const who =
      (this.h.live().active?.name === ship &&
        this.h.snap()?.crew.aboard[0]?.name) ||
      "";
    let b = BODIES[body];
    let a: Vec3 = r;
    let p = was;
    for (;;) {
      if (b.star) break;
      for (const f of this.book.carried(b, p, a, t, { who, ship }))
        this.h.say(`${b.name}'s ${f} is on the map now`);
      const at = ratesAt(b.id, a, t).in;
      if (at && this.book.page(b)?.found?.includes(at.name)) this.h.measured();
      if (b.parent === null || BODIES[b.parent].star) break;
      const up = BODIES[b.parent];
      const d = sub(bodyPos(b, t), bodyPos(up, t));
      a = add(a, d);
      p = p && add(p, d);
      b = up;
    }
    this.at = { body, r };
  }
  /** The ships nobody is flying, one at a time. */
  private left(t: number) {
    const list = [...this.h.live().idle.values()].filter(
      (i) => i.craft && !i.held,
    );
    if (!list.length) return;
    const i = list[this.turn++ % list.length];
    const id = i.v.id;
    const from = this.idleAt.get(id);
    if (from === undefined || from > t) {
      this.idleAt.set(id, t);
      return;
    }
    const dt = t - from;
    if (dt < 20) return;
    this.idleAt.set(id, t);
    const st = i.v.state;
    const crew = st.crew?.aboard ?? [];
    const c = i.craft!;
    const measures = c.parts.some((p) => {
      const m = partDef(p.def).modules;
      return !!m?.instrument || !!m?.counter || !!m?.lab;
    });
    // Its battery as it is by now, not as it was left.
    const dead =
      measures && !!(charged(st, i.track, t).power ?? st.power)?.dead;
    if (!dead) this.labs(doneBy(c, st, t, false), crew, i.v.name, true);
    const counter = hasCounter(
      c,
      st.stageIdx,
      dead ? c.parts.map((_, k) => k) : (st.broken ?? []),
      st.mods,
      st.lost,
    );
    if (!crew.length && !st.crew?.out.length && !measures) return;
    if (st.mode === "landed" && !measures && BODIES[st.body].id === TELLUS.id)
      return;
    const n = Math.max(1, Math.min(32, Math.ceil(dt / 120)));
    const live = this.h.live();
    const spots = Array.from({ length: n }, (_, k) => {
      const at = from + ((k + 1) * dt) / n;
      return { t: at, p: live.pose(i, at) };
    });
    // (come down by now: what follows isn't its path any more)
    if (measures && !i.failed && !live.falling(i, t))
      this.leftMeasuring(i, dead, spots);
    const avg = mean(spots.map((x) => ratesAt(x.p.body, x.p.r, x.t)));
    const q: Quat = spots[n - 1].p.q;
    const days = dt / DAY;
    if (counter) {
      const own = this.at;
      this.at = null;
      for (const x of spots)
        this.measure(x.p.body, x.p.r, x.t, dt / n, i.v.name);
      this.at = own;
    }
    for (const a of crew) {
      this.dose(
        a.id,
        reaching(avg, shelterOf(c, a.part, st.stageIdx, st.prop, st.lost), q) *
          days,
        t,
        i,
      );
    }
    for (const o of st.crew?.out ?? [])
      this.dose(o.id, reaching(avg, SUIT, q) * days, t, i);
  }
  /** What the instruments of a ship nobody flies found at these spots: its modules stand still, so it is worked out here. */
  private leftMeasuring(
    i: Idle,
    dead: boolean,
    spots: { t: number; p: Pose }[],
  ) {
    const st = i.v.state;
    const c = i.craft!;
    const reads = new Set<Kind>();
    for (const [k, p] of c.parts.entries()) {
      const d = partDef(p.def).modules?.instrument;
      const m = st.mods?.[k];
      if (
        d &&
        !(dead && d.watts > 0) &&
        (d.door ? (m?.deploy?.at ?? 0) >= 1 : m?.instrument?.on !== false) &&
        !st.broken?.includes(k) &&
        !st.lost?.includes(k) &&
        attachedAt(c, p.seg, st.stageIdx)
      )
        for (const x of readsOf(d as { reads: string })) reads.add(x);
    }
    if (!reads.size) return;
    const by = { who: "", ship: i.v.name };
    const found = new Map<number, Set<Kind>>();
    for (const { t, p } of spots) {
      const spot = spotAt(p, t, st.mode === "landed");
      for (const kind of reads)
        if (this.book.noted(BODIES[p.body], kind, spot, by))
          found.set(p.body, (found.get(p.body) ?? new Set()).add(kind));
    }
    for (const [body, kinds] of found)
      this.h.say(
        `${i.v.name}, for the notebook: ${BODIES[body].name}, ${topics(kinds)}`,
      );
  }
  private dose(id: string, more: number, t: number, on?: Idle) {
    const was = stageOf(doseOf(id));
    addDose(id, more, t);
    const now = stageOf(doseOf(id));
    if (now <= was) return;
    const who = crewMember(id);
    const where = on ? ` aboard ${on.v.name}` : "";
    this.h.slow();
    this.felt.push(
      now === 3 && difficulty().costs
        ? `${who?.name}${where} has taken too much radiation and has to go home to rest`
        : `${who?.name}${where} feels ${STAGES[now].toLowerCase()} from radiation`,
    );
    if (on) return; // the alarm is for those aboard or out from the ship being flown
    this.sick.set(id, now);
    this.h.alarmOver(`dose:${id}`); // (a worse stage sounds again)
    this.h.alarm(`dose:${id}`, "Radiation");
    this.h.train(id, ableLevel(id), now);
  }
}
