/**
 * Jobs, what is put aboard for them, and what the crew learn. main.ts hands in what it takes (wireJobs).
 */
import { type Vessel } from "../world/store";
import { type Vec3, len, scale, norm, sub, add } from "../sim/vec";
import {
  msgEl,
  snap,
  appMode,
  changing,
  craft,
  earning,
  live,
  mapMode,
  simGen,
  browsing,
  news,
  BY_BASE,
} from "./ctx";
import { html } from "./ownShips";
import { evaSnap } from "./evaControls";
import { send, showMsg, post, unearned } from "./simLink";
import {
  crewMember,
  ableLevel,
  isGuest,
  learn,
  guestOfJob,
} from "../crew/roster";
import { TELLUS, BODIES, bodyPos } from "../sim/bodies";
import { onSimEvent } from "../sim/events";
import { CAPSULES } from "../render/capsuleSpec";
import { atBase, baseBy, balanceAt, settleAt } from "./othersView";
import { noteFlight } from "./openWorld";
import { flyAgain } from "./routes";
import { attachedAt } from "../vessel/craft";
import { packedUp, partDef } from "../vessel/catalog";
import { type MenuRow } from "../ui/partMenu";
import { HOME } from "../terrain/sites";
import { MATERIAL } from "../world/stock";
import { type Deed } from "../crew/skill";
import { surfaceHeight } from "../terrain/height";
import { atBody, atWorld } from "../sim/axis";
import { elements } from "../sim/kepler";
import { offers as jobsOffered } from "../progress/ledger";
import { type Job as Wanted } from "../progress/jobs";
import {
  type Place as Errand,
  placeOf,
  apart as errandApart,
  goodsRows,
  boardRows,
  settlerRows,
  type Boarder,
  type Seat,
} from "../world/errands";
import { play as jobSound } from "../audio/jobs";
import { GOODS } from "../vessel/resources";
import { type PartDef } from "../vessel/catalog";
import { regionOnGround } from "../world/regionNow";
import { isBehind } from "../render/bodyOrbits";
import { fmtDist } from "../ui/hud";
import { relW } from "./nodePanel";
import { marker } from "./frameHud";
import { stuckNow } from "./wrecks";
import { hurtNow } from "./landed";
import { worldTime, ownSites } from "./worldNow";

/** What it takes of main.ts. */
export interface JobsHooks {
  say: (text: string) => void;
}
let main: JobsHooks;

// ---- What the crew learn (src/crew/skill.ts) ----

/** Everybody in this flight, aboard or outside. */
export function everyone() {
  return snap
    ? [...snap.crew.aboard, ...snap.crew.out]
        .map((c) => c.id)
        .filter((id) => !isGuest(id))
    : [];
}
let lessons: string[] = [];
let lessonT = 0;

/** They did this on or round a world. Whoever hadn't before learns from it; that is said once the news of the thing itself has been read. */
export function taught(ids: string[], what: Deed, body: number) {
  const B = BODIES[body];
  const far = body === TELLUS.id ? 1 : B.parent === TELLUS.id ? 3 : 5;
  const got = learn(ids, what, body, far, everyone());
  if (!got.length) return;
  for (const x of got)
    if (x.up) send({ type: "train", id: x.id, level: ableLevel(x.id) });
  const names = (l: typeof got) =>
    l
      .map((x) => x.name)
      .join(", ")
      .replace(/, ([^,]*)$/, " and $1");
  const first = {
    orbit: "First orbit of",
    land: "First landing on",
    walk: "First steps on",
    space: "First spacewalk at",
    sample: "First sample from",
    report: "First report from",
    flag: "First flag on",
    mend: "First repair at",
    weld: "First welding at",
    belt: "First time through the belts of",
  }[what];
  const up = got.filter((x) => x.up);
  lessons.push(
    `${first} ${B.name}: ${names(got)} learned from it`,
    ...up.map(
      (x) =>
        `${x.name} is now level ${x.level}${crewMember(x.id)?.role === "cadet" && x.level === 2 ? " and can pick a job in the Crew tab" : ""}`,
    ),
  );
  if (!lessonT) lessonT = window.setTimeout(tellLesson, 3000);
}
function tellLesson() {
  // A level matters more than what it was for.
  const i = lessons.findIndex((x) => x.includes(" is now level "));
  const say =
    i < 0
      ? lessons.join(". ")
      : lessons.filter((x) => x.includes(" is now level ")).join(". ");
  lessons = [];
  lessonT = 0;
  if (appMode === "flight") showMsg(say);
}

/** Orbits, landings, spacewalks and first steps. high: it has been well off the ground since it last stood there; s in orbit. */
const lessonWatch = { gen: -1, high: false, still: 0, orbit: 0 };

let newsFor = 0;

// ---- Jobs: where they are, and what is put aboard for them (src/world/errands.ts) ----
const jobsOn = () =>
  earning.on ? jobsOffered(live.world.agency.id, earning.now) : [];

/** The player's own base on Tellus that jobs are counted from (the home site if there is none). */
export const errandHome = () => {
  const s = ownSites().find((o) => o.body === TELLUS.id) ?? HOME;
  return { body: s.body, dir: norm(s.dir) };
};
export const errandOf = (j: Wanted): Errand | null =>
  placeOf(j, errandHome(), ownSites());

/** Is this planet-fixed unit direction by a base of one's own? */
export const baseNear = (body: number, d: Vec3) =>
  ownSites().some(
    (o) =>
      o.body === body &&
      len(sub(norm(o.dir), d)) * BODIES[body].radius < BY_BASE,
  );

/** Standing at one of one's own pads on Tellus: where things are put aboard for jobs. */
const atOwnPad = () =>
  !!snap && snap.mode === "landed" && snap.body === TELLUS.id && !!atBase();

/** Within a place's reach already (then nothing is put aboard for it: that would be no trip). */
const atPlace = (p: Errand) =>
  !!snap &&
  snap.body === p.body &&
  errandApart(p.body, p.dir, norm(atBody(BODIES[snap.body], snap.t, snap.r))) <
    p.near * 2;
export function goodsMenu(free: number, material: number, have: number) {
  return goodsRows({
    jobs: jobsOn(),
    place: errandOf,
    atPad: atOwnPad(),
    near: atPlace,
    have,
    free,
    material,
    load: (kg) => {
      const b = atBase();
      if (!b) return;
      jobSound("load");
      send({
        type: "load",
        resource: GOODS,
        kg,
        from: { id: b.id, name: b.name },
      });
    },
    makeRoom: () => send({ type: "dump", resource: MATERIAL }),
  });
}
export function boardMenu(i: number, d: PartDef): MenuRow[] {
  const here = snap!.crew.aboard.filter((c) => c.part === i);
  const seats = d.crew!.seats;
  const elsewhere = (id: string) =>
    live.all.some(
      (v) => v !== live.active && v.state.crew?.aboard.some((c) => c.id === id),
    );
  const jobRows = boardRows({
    jobs: jobsOn(),
    place: errandOf,
    atPad: atOwnPad(),
    near: atPlace,
    seats,
    taken: here.map((c) => c.seat),
    first: CAPSULES[craft.parts[i].def] ? 1 : 0,
    aboard: snap!.crew.aboard,
    part: i,
    elsewhere,
    board: (people) => send({ type: "board", part: i, people }),
    putOff: (ids) => send({ type: "unboard", ids }),
  });
  return [...jobRows, ...settlerMenu(elsewhere)];
}
/** Passenger seats nobody has, in the cabins of the ship as it is now that a passenger can be put into. */
function freeSeats(): Seat[] {
  const s = snap!;
  return craft.parts.flatMap((p, part) => {
    const d = partDef(p.def);
    if (
      !d.crew ||
      d.crew.sit ||
      !attachedAt(craft, p.seg, s.stageIdx) ||
      packedUp(p.def, s.mods?.[part]?.deploy?.at ?? 0)
    )
      return [];
    const first = CAPSULES[p.def] ? 1 : 0;
    return Array.from({ length: d.crew.seats }, (_, seat) => ({ part, seat }))
      .filter(
        ({ seat }) =>
          seat >= first &&
          !s.crew.aboard.some((c) => c.part === part && c.seat === seat),
      )
      .reverse();
  });
}
function settlerMenu(elsewhere: (id: string) => boolean): MenuRow[] {
  const s = snap!;
  const v = live.active;
  if (!v || !flyAgain()) return [];
  const base =
    s.mode === "landed"
      ? baseBy(s.body, norm(atBody(BODIES[s.body], s.t, s.r)))
      : undefined;
  // The menu is drawn again at once, before the simulation has answered: so it is told here too, or the same people would be counted twice.
  const board = (people: Boarder[]) => {
    for (const part of new Set(people.map((p) => p.part)))
      send({
        type: "board",
        part,
        people: people.filter((p) => p.part === part),
      });
    s.crew.aboard = [
      ...s.crew.aboard,
      ...people.map((p) => ({ ...p, level: 1 })),
    ];
  };
  const putOff = (ids: string[]) => {
    takeOff(v, ids);
    s.crew.aboard = s.crew.aboard.filter((c) => !ids.includes(c.id));
  };
  return settlerRows({
    atPad: atOwnPad(),
    base: (base && balanceAt(base.id)) ?? undefined,
    free: freeSeats(),
    aboard: s.crew.aboard,
    elsewhere,
    board,
    putOff,
    moveIn: (ids) => {
      const n = settleAt(base!.id, ids.length);
      if (!n) return;
      putOff(ids.slice(0, n));
      showMsg(`${n} ${n === 1 ? "settler" : "settlers"} moved in`);
    },
    moveOut: (people) => {
      const n = -settleAt(base!.id, -people.length);
      board(people.slice(0, n));
      void noteFlight(); // the base is saved without them at once: so is the ship with them
    },
  });
}
const flownNow = (v: Vessel) =>
  v === live.active && appMode === "flight" && !!snap;

/** A job is done with, or turned down: its passengers get off, whatever ship they are on. Says whether there were any. */
export function guestsOff(job: string): boolean {
  let any = false;
  for (const v of live.all) {
    const aboard = flownNow(v)
      ? snap!.crew.aboard
      : (v.state.crew?.aboard ?? []);
    const ids = aboard.filter((c) => guestOfJob(c.id) === job).map((c) => c.id);
    if (!ids.length) continue;
    any = true;
    takeOff(v, ids);
  }
  return any;
}
/** These passengers are off this ship: in the simulation if it is flown, and in what is saved of it. */
function takeOff(v: Vessel, ids: string[]) {
  if (flownNow(v)) send({ type: "unboard", ids });
  if (!v.state.crew) return;
  v.state = {
    ...v.state,
    crew: {
      ...v.state.crew,
      aboard: v.state.crew.aboard.filter((c) => !ids.includes(c.id)),
    },
  };
  live.went(v, v.trip ?? { top: 0 });
}

/** A job was paid: its passengers get off and its goods are handed over where they were wanted. */
export function settleJob(v: Vessel, j: Wanted, at: Errand | null) {
  jobSound(guestsOff(j.id) ? "cheer" : "done");
  if (j.kind !== "haul" && j.kind !== "supply") return;
  if (flownNow(v)) {
    return send({
      type: "dump",
      resource: GOODS,
      to: { id: `job:${j.id}`, name: at?.name ?? "the place" },
      kg: j.kg,
    });
  }
  // A ship nobody flies: the same, in its save.
  const left = (v.state.stores?.[GOODS] ?? 0) - (j.kg ?? 0);
  if (v.state.stores) {
    v.state = {
      ...v.state,
      stores: { ...v.state.stores, [GOODS]: Math.max(0, left) },
    };
    live.went(v, v.trip ?? { top: 0 });
  }
}

/** Somebody on foot, within 100 m of their ship, takes a sample: it goes into the ship's trip. */
export function footSample(body: number, d: Vec3) {
  const v = live.active;
  const o = evaSnap();
  if (!v || !o || !snap?.crew.out.some((x) => x.id === o.id)) return;
  const R = BODIES[body].radius;
  const ship = norm(atBody(BODIES[body], snap.t, snap.r));
  if (snap.body !== body || errandApart(body, d, ship) > 100) return;
  jobSound("scoop");
  const h = surfaceHeight(body, d, R);
  const wet = !!BODIES[body].ocean && h < 4;
  const taken = {
    kind: wet ? ("sea" as const) : ("soil" as const),
    body,
    dir: d.map((q) => Math.round(q * 1e6) / 1e6) as Vec3,
    h: Math.round(h),
    t: worldTime(),
    region: regionOnGround(body, d, wet),
  };
  post({ type: "stow", sample: taken, id: o.id });
  if (!earning.on) return;
  const trip = v.trip ?? { top: 0 };
  live.went(v, {
    ...trip,
    samples: [...(trip.samples ?? []), taken].slice(-12),
  });
}

/** Jobs with a place are marked on the map and in the flight view while they are on offer, unless the player turned that off. */
export let unmarked!: Set<string>;
export const markKey = (j: Wanted) => `${live.world.id}/${j.id}`;
export function drawErrands(t: number, from: Vec3) {
  if (!earning.on) return;
  for (const j of jobsOn()) {
    const p = unmarked.has(markKey(j)) ? null : errandOf(j);
    if (!p) continue;
    const B = BODIES[p.body];
    const at = add(
      bodyPos(B, t),
      atWorld(
        B,
        t,
        scale(p.dir, B.radius + surfaceHeight(p.body, p.dir, B.radius)),
      ),
    );
    const far = len(sub(at, from));
    if (
      mapMode
        ? B.radius / Math.max(1, far) > 0.01
        : far < 150_000 && far > 300 && snap?.body === p.body
    ) {
      marker(
        `job${j.id}`,
        `site job${mapMode && isBehind(p.body, at, t, from) ? " behind" : ""}`,
        `<i style="--site:#8ee0a8"></i><span>${html(p.name)}<small>${mapMode ? html(j.say) : fmtDist(far)}</small></span>`,
        relW(at),
        true,
      );
    }
  }
}

/** Said once what is there has been read: a checkpoint, or the touchdown itself, comes at the same moment. */
export function tellNews() {
  if (
    !news.length ||
    browsing ||
    document.getElementById("splash") ||
    (msgEl.style.opacity === "1" && ++newsFor < 20)
  ) {
    return;
  }
  main.say(news.splice(0).join(". "));
  newsFor = 0;
}

export function wireJobs(hooks: JobsHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startJobs() {
  setInterval(() => {
    const s = snap;
    const w = lessonWatch;
    if (!s || changing || browsing || appMode !== "flight") return;
    if (w.gen !== simGen || unearned)
      Object.assign(w, { gen: simGen, high: false, still: 0, orbit: 0 });
    if (unearned) return;
    const B = BODIES[s.body];
    for (const o of s.crew.out) {
      const b = BODIES[o.body];
      if (o.mode === "ground") taught([o.id], "walk", o.body);
      else if (len(o.r) > b.radius + b.railsFloor)
        taught([o.id], "space", o.body);
    }
    if (s.mode === "destroyed") return;
    if (s.mode !== "landed") {
      w.still = 0;
      if (
        !w.high &&
        len(s.r) -
          B.radius -
          surfaceHeight(B.id, norm(atBody(B, s.t, s.r)), B.radius) >
          50
      ) {
        w.high = true;
      }
      const e = s.mode === "rails" ? elements(s.r, s.v, B.mu) : null;
      w.orbit =
        e && e.e < 1 && e.periapsis > B.radius + B.railsFloor ? w.orbit + 1 : 0;
      if (w.orbit === 3) taught(everyone(), "orbit", s.body);
    } else if (w.high && ++w.still === 3) {
      w.high = false;
      // A wreck is no lesson: the next landing that leaves the ship usable is.
      if (stuckNow() || hurtNow()?.bad) return;
      taught(
        s.crew.aboard.map((c) => c.id).filter((id) => !isGuest(id)),
        "land",
        s.body,
      );
    }
  }, 1000);
}

/** And what runs further on. */
export function startJobs2() {
  /** Goods are put aboard: noted in the ship's trip, and no more than that counts. */
  onSimEvent((e) => {
    const v = live.active;
    if (e.type === "loaded" && e.resource === GOODS && e.kg > 0 && v) {
      live.went(v, {
        ...(v.trip ?? { top: 0 }),
        goods: (v.trip?.goods ?? 0) + e.kg,
      });
    }
  });
  unmarked = new Set<string>(
    JSON.parse(localStorage.getItem("spacerace.unmarked") ?? "[]"),
  );
}
