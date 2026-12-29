/**
 * The world, once open: its sites told to the sim, one thing at a time (alone), saving, checkpoints. main.ts hands in what it takes (wireOpenWorld).
 */
import { type FlightSave, type Snapshot, type ToSim } from "../sim/protocol";
import {
  snap,
  appMode,
  changing,
  craft,
  earning,
  padSite,
  live,
  flown,
  terrains,
  setPadSite,
  crewView,
  hopping,
  others,
  simGen,
  browsing,
  setSnapAt,
  started,
  queue,
  infraOn,
  targetShip,
  setStarted,
  setChanging,
  target,
  markWatch,
  vr,
} from "./ctx";
import {
  send,
  showMsg,
  waitedFor,
  postHere,
  lastCut,
  whenLoaded,
} from "./simLink";
import { online, LS_DROPPED } from "./online";
import { AWAY } from "../world/course";
import { showLoading, releasePicture } from "./inOut";
import { asked } from "../ui/worlds";
import { crewMember } from "../crew/roster";
import {
  siteById,
  sites,
  HOME,
  type Placed,
  reachOf,
  LEVEL,
  setSites,
} from "../terrain/sites";
import { BODIES, stepsInto, surfaceVelocity } from "../sim/bodies";
import { APPROACH, DESCENT, highAbove, isRetry, runwayNow } from "./landed";
import { onSimEvent } from "../sim/events";
import { whyDestroyed } from "../gate/look";
import { uiHooks } from "../plugins/ui";
import { dot, len, norm, sub } from "../sim/vec";
import { askPredictor } from "./targeting";
import { worksOf } from "../progress/ledger";
import { voice } from "../audio/voice";
import { marksOf } from "../world/store";
import { strand } from "./solid";
import { hasRaft } from "../world/castaways";
import { atLevel } from "../world/sites";
import {
  setAccent,
  getAccent,
  onAccent,
  setSecond,
  getSecond,
  onSecond,
  setBody,
  getBody,
  onBody,
} from "../render/partmesh";
import { PLAIN } from "../ui/livery";
import { keepSafe, fell, safeSoon } from "./safe";
import { holdStill } from "./commands";
import { saveOf, worldTime, keepSite } from "./worldNow";
import { tellCraters } from "./craters";

/** What it takes of main.ts. */
export interface OpenWorldHooks {
  leftOff: () => Promise<
    | { say: string[]; later: string[]; back: () => void }
    | { say: string[]; back: () => void; later?: undefined }
    | { say: string[]; back: null; later?: undefined }
  >;
}
let main: OpenWorldHooks;
const rebuilt = new Map<string, number>(); // how far out, m
export function clearGround() {
  for (const s of sites())
    if (rebuilt.has(s.id))
      terrains.get(s.body)?.redo(s.dir, rebuilt.get(s.id)!);
  rebuilt.clear();
}

/** The launch sites as they are now: every thread that asks for the ground's height is told, and tiles that change are built again. */
export function tellSites() {
  if (earning.on) {
    for (const s of live.world.sites) {
      const b = atLevel(s, worksOf(earning.program.now, s.id));
      if (b !== s.built) {
        s.built = b;
        if (started) live.keep();
      }
    }
  }
  const plots = (s: Placed) =>
    JSON.stringify(s.built ?? [], ["id", "kind", "n", "e", "turn"]); // doors don't count: nothing grows or stops growing
  // What stands far out, and a runway, levels the ground it is on (at home it is level already). redo: how far out the tiles change.
  const reach = (s: Placed) =>
    s.strips.length || s.lots.length ? reachOf(s) : LEVEL;
  const was = sites();
  const key = (s: Placed) =>
    `${s.body}:${s.dir.join()}:${s.height}:${s.id === HOME.id ? "" : JSON.stringify([s.strips, s.yard, s.lots])}`;
  const base = new Map(
    was.map((s) => [s.id, { plots: plots(s), reach: reach(s) }]),
  );
  const old = new Set(was.map(key));
  const all = [...live.world.sites, ...others.sites.values()];
  setSites(all);
  const now = new Set(sites().map(key));
  send({ type: "sites", sites: all });
  void askPredictor({ kind: "sites", sites: all });
  for (const s of [
    ...was.filter((s) => !now.has(key(s))),
    ...sites().filter((s) => !old.has(key(s))),
  ]) {
    terrains.get(s.body)?.redo(s.dir, reachOf(s));
  }
  // Nothing grows under a building or a road. While the player builds it waits: the ground would heave as it is made again.
  for (const s of sites()) {
    const b = base.get(s.id);
    if (b && old.has(key(s)) && b.plots !== plots(s)) {
      rebuilt.set(s.id, Math.max(b.reach, reach(s), rebuilt.get(s.id) ?? 0));
    }
  }
  tellCraters();
  if (!infraOn) clearGround();
  setPadSite(siteById(padSite.id));
  crewView.settleFlags();
}
export function look() {
  return live.look(() => worldTime() + 1e-3);
} // the clock stops at a limit to within rounding
/** s that something may take before it is said to take long; and how often after that. Not while a question is open, nor while the page sleeps. */
const LONG = 15;
/** Counts while something is under way. Nothing is saved meanwhile, so it is never left unsaid. */
function watchLong() {
  let s = 0;
  return setInterval(() => {
    if (asked) return void (s = 0);
    if (++s % LONG) return;
    const what = waitedFor();
    const said = `${what ? `Still waiting: ${what}` : "Still busy"}. Nothing is saved meanwhile`;
    console.warn(`${said} (${s} s)`);
    if (s === LONG || s % (4 * LONG) === 0)
      if (vr?.on) vr.waitsFor(said);
      else showMsg(said);
  }, 1000);
}
export function didntWork(e: unknown) {
  showMsg(
    `That didn't work: ${String((e as Error)?.message ?? e).slice(0, 160)}`,
  );
}
export async function alone(f: () => Promise<void>) {
  if (changing) return;
  setChanging(true);
  const long = watchLong();
  try {
    await f();
  } catch (e) {
    console.error(e);
    showLoading(false);
    releasePicture();
    didntWork(e);
  } finally {
    clearInterval(long);
    setChanging(false);
  }
}

/** What the pilot meant to do next is kept with the ship, if it is ours. Of a burn already begun, the orbit it leads to: what is left is worked out from that. */
function keepPlan() {
  const v = live.active;
  if (v && !v.guest && snap && appMode === "flight" && !browsing) {
    v.plan = {
      target,
      ship: targetShip,
      trip: voice.tripOf(v.id),
      ...(hopping?.on && hopping.f
        ? {
            hop: {
              from: hopping.from,
              name: hopping.name,
              to: hopping.to,
              f: hopping.f,
              again: hopping.again,
            },
          }
        : {}),
      nodes: queue.map((n) => ({
        t: n.t,
        pg: n.pg,
        nm: n.nm,
        rd: n.rd,
        kind: n.kind,
        recipe: n.recipe,
        hand: n.hand,
        ...(n.begun && n.post
          ? { post: { body: n.post.body, r: n.post.r, v: n.post.v, dv: n.D } }
          : {}),
      })),
    };
  }
}

/** The clock stands still from here, and the world knows the flight as it is now. */
export async function pauseWorld() {
  if (!snap) return;
  send({ type: "setWarp", rate: 0 });
  keepPlan();
  // (a blow just struck with another player's ship is told now: after a change of ship nothing would)
  const s = await saveOf(true);
  if (s) live.note(s, flown);
  else live.world.t = worldTime();
}
/** The flight whose state couldn't be had, once that is said. */
let unsaid = -1;
/** True: the flight and the world are saved as they are now. */
export async function noteFlight(): Promise<boolean> {
  if (appMode !== "flight" || changing || browsing || !snap) return false;
  const gen = simGen;
  const v = live.active;
  const s = await saveOf().catch((e: unknown) => {
    console.error("Not noted", e);
    if (unsaid !== gen) showMsg(String((e as Error)?.message ?? e));
    unsaid = gen;
    return undefined;
  });
  if (s === undefined) return false;
  if (gen !== simGen || changing || v !== live.active) return false;
  keepPlan();
  if (s) live.note(s, flown);
  else live.world.t = worldTime();
  await keepSafe(v);
  const saved = await live.save();
  noteDropped(v, s);
  await main.leftOff(); // (its lines, for the title before this world is next opened)
  return saved;
}

/** Online, under way: the ship flown as it is, kept on this computer, and when. (The server hears of it less often.) */
async function noteUnderWay() {
  if (appMode !== "flight" || changing || browsing || snap?.mode !== "flight")
    return;
  const gen = simGen;
  const v = live.active;
  if (v?.guest) return;
  const s = await saveOf().catch(() => null); // (noteFlight says what is wrong)
  if (!s || gen !== simGen || changing || v !== live.active) return;
  live.note(s, flown);
  await live.save();
  noteDropped(v, s);
}
/** Which save that was, when it was taken and the order to cut that stood: what a reload needs to go on from it. */
function noteDropped(v: typeof live.active, s: FlightSave | null) {
  if (!online?.playing() || !v || v.guest || !s) return;
  const note = { ship: v.id, t: s.t, at: Date.now(), cut: lastCut };
  localStorage.setItem(LS_DROPPED, JSON.stringify(note));
}
let looked = false;
/** The first flight loaded since the page was: the ship last flown goes on by the time the page was gone, AWAY at most. */
function missedSince(s: FlightSave): ToSim | null {
  if (looked || !online?.playing()) return null;
  looked = true;
  try {
    const note = JSON.parse(localStorage.getItem(LS_DROPPED) ?? "null");
    localStorage.removeItem(LS_DROPPED);
    if (note?.ship !== live.active?.id || note.t !== s.t) return null;
    const away = (Date.now() - note.at) / 1000;
    if (!(away > 0) || s.mode === "landed") return null;
    const c = note.cut;
    const sound =
      Number.isInteger(c?.n) &&
      Array.isArray(c.from) &&
      c.from.length === 3 &&
      [...c.from, c.dv].every(Number.isFinite);
    return {
      type: "missed",
      s: Math.min(away, AWAY),
      cut: sound ? { n: c.n, from: c.from, dv: c.dv } : null,
    };
  } catch (e) {
    console.warn("What was missed isn't known", e);
    return null;
  }
}
/** Checkpoints kept of one flight: the newest. */
const MARKS = 5;
function addMark(label: string, save: FlightSave) {
  const r = live.world.revert;
  if (!r || r.vessel !== live.active?.id || save.crew?.out.length) return; // whoever is outside would be left there
  r.marks = [
    ...marksOf(r).filter((m) => m.label !== label),
    { ...live.before(), label, save },
  ].slice(-MARKS);
  delete r.orbit;
  showMsg(`Checkpoint saved: ${label}`);
}
/** Is it where a try at coming down starts: a plane in line with a runway, anything else part of the way down? */
function comingDown(s: Snapshot, peak: number) {
  if (s.ground || s.mode !== "flight") return false;
  const high = highAbove(s);
  if (s.plane) {
    const r = runwayNow();
    return (
      !!r &&
      r.vDown > 0.5 &&
      r.off < 0.35 &&
      r.short > 150 &&
      r.short < 1500 &&
      Math.abs(r.right) < 120 + 0.15 * r.short &&
      high > 25 &&
      high < 350
    );
  }
  const up = norm(s.r);
  const vDown = -dot(sub(s.v, surfaceVelocity(BODIES[s.body], s.r)), up);
  // Low enough, or so fast that the ground is under a minute off: whichever comes first.
  const from = Math.max(BODIES[s.body].atmosphere ? 3000 : 5000, 50 * vDown);
  return vDown > 10 && high < from && peak > 1.2 * from;
}
/** Down, or flown away from the runway: the next way in is a new try. */
function leftApproach(s: Snapshot) {
  if (s.mode === "landed" || highAbove(s) > 400) return true;
  const r = runwayNow();
  return !r || r.off > 1 || r.short > 1700;
}
/**
 * Off the ground for real: its engines (or the winch) pushing it up, well clear. A bounce, however long, a tumble
 * down a slope and a plane that balloons with its engine idle are not that.
 */
function tookOff(s: Snapshot) {
  if (!(s.thrust > 0 || (s.cable && s.cable !== "ready"))) return false;
  const over = sub(s.v, surfaceVelocity(BODIES[s.body], s.r));
  return dot(over, norm(s.r)) > 1 && highAbove(s) > 15;
}
function forgetTries() {
  const r = live.world.revert;
  if (r?.vessel !== live.active?.id || !r?.marks?.some((m) => isRetry(m.label)))
    return;
  r.marks = r.marks.filter((m) => !isRetry(m.label));
  live.keep();
}
function watchMarks(dt: number) {
  const s = snap;
  const w = markWatch;
  const v = live.active;
  if (
    !s ||
    !v ||
    changing ||
    browsing ||
    appMode !== "flight" ||
    s.mode === "destroyed"
  )
    return;
  const fresh = w.gen !== simGen; // just launched, or gone back: where it is now is nothing new
  if (fresh)
    Object.assign(w, {
      gen: simGen,
      flew: false,
      still: 0,
      body: s.body,
      near: new Set<string>(),
      armed: !comingDown(s, 0), // (just gone back to one: it isn't marked again)
      peak: 0,
      down: false,
    });
  let label = "";
  if (s.mode !== "landed") {
    w.flew ||= v.flown || s.mode === "rails";
    w.still = 0;
  } // settling on its wheels at the start is no landing
  else if (w.flew && (w.still += dt) >= 1) {
    w.flew = false;
    label = `Landing on ${BODIES[s.body].name}`;
  }
  // Ships within the 2.5 km they are drawn at, and not just flashing past.
  const air = BODIES[s.body].atmosphere?.top ?? 0;
  const up = s.mode !== "landed" && len(s.r) - BODIES[s.body].radius > air;
  for (const i of live.idle.values()) {
    const o = live.pose(i, s.t);
    const d = o.body === s.body ? len(sub(o.r, s.r)) : Infinity;
    if (d > 10_000) w.near.delete(i.v.id);
    else if (
      d < 2500 &&
      !w.near.has(i.v.id) &&
      (fresh || (up && len(sub(o.v, s.v)) < 200))
    ) {
      w.near.add(i.v.id);
      if (!fresh) label = `Meeting ${i.v.name}`;
    }
  }
  if (s.body !== w.body) {
    label = stepsInto(BODIES[s.body], w.body)
      ? `Arrival at ${BODIES[s.body].name}`
      : `Departure from ${BODIES[w.body].name}`;
    w.body = s.body;
  }
  // Off again after a landing, on its wheels or its engines: the tries at that one are over.
  if (s.ground || s.mode === "landed") w.down = true;
  else if (w.down && tookOff(s)) {
    forgetTries();
    w.down = false;
  }
  const again = comingDown(s, w.peak);
  if (s.plane) {
    if (again && w.armed) {
      label = APPROACH;
      w.armed = false;
    } else if (!again && leftApproach(s)) w.armed = true;
  } else {
    w.peak = s.mode === "landed" ? 0 : Math.max(w.peak, highAbove(s));
    if (again) {
      label = DESCENT;
      w.peak = 0;
    }
  }
  if (label) safeSoon(noteFlight);
  if (!label || live.world.revert?.vessel !== v.id) return;
  const gen = simGen;
  const none = () => null; // (noteFlight says so)
  void saveOf()
    .catch(none)
    .then((save) => {
      if (!save || gen !== simGen || changing || v !== live.active) return;
      live.note(save, flown);
      addMark(label, save);
      void live.save();
    });
}

export function wireOpenWorld(hooks: OpenWorldHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startOpenWorld() {
  keepSite();
  tellSites();
  live.settle();
  setStarted(true);
  others.sitesChanged = tellSites;

  // The livery is the agency's three colors: they come with the world, wherever they are changed.
  if (live.world.agency.color) setAccent(live.world.agency.color);
  else live.world.agency.color = getAccent();
  // A world from before there were three has the plain two, whatever this device wore last.
  setSecond((live.world.agency.second ??= PLAIN.second));
  setBody((live.world.agency.body ??= PLAIN.body));
  const keepColor =
    (key: "color" | "second" | "body", get: () => string) => () => {
      live.world.agency[key] = get();
      live.keep();
    };
  onAccent(keepColor("color", getAccent));
  onSecond(keepColor("second", getSecond));
  onBody(keepColor("body", getBody));
  setInterval(() => void noteFlight(), 10_000);
  whenLoaded(missedSince);
  setInterval(() => {
    if (online?.playing()) void noteUnderWay();
  }, 1000);
  // Online, the sim takes it that nobody is at the controls while the page says nothing (a question of the browser's holds it).
  setInterval(() => {
    if (online?.playing()) postHere({ type: "here" });
  }, 500);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) void noteFlight();
    holdStill();
    setSnapAt(performance.now()); // what was missed isn't drawn as if it had been flown
  });
  onSimEvent((e) => {
    const v = live.active;
    if (e.type === "limit") void look();
    else if (e.type === "liftoff" && v) live.left(v);
    else if (e.type === "destroyed" && v) {
      const why = whyDestroyed(e.reason);
      uiHooks.emit("flight_ended", {
        ship: v.name,
        how: "destroyed",
        ...(why && { why }),
      });
      live.drop(v.id, { t: worldTime(), why: e.reason });
      fell(v);
      // (somebody on their own who is lost leaves nobody to find)
      if (snap && !v.person) {
        const out = snap.crew.out.flatMap((o) => {
          const m = crewMember(o.id);
          return m ? [{ ...m, kit: o.kit }] : [];
        });
        strand(
          v.name,
          [...snap.crew.aboard, ...out],
          snap,
          hasRaft(craft, snap.stageIdx),
        );
      }
      live.keep();
    } else if (e.type === "checkpoint" && v) {
      live.note(e.save, flown);
      addMark(`Orbit around ${BODIES[e.save.body].name}`, e.save);
    }
    if (
      e.type === "liftoff" ||
      e.type === "touchdown" ||
      e.type === "stage" ||
      e.type === "checkpoint"
    ) {
      void noteFlight();
    }
  });
  setInterval(() => watchMarks(0.5), 500);
}
