/** Ships that can't go anywhere any more, and planes left behind: they don't pile up. */
import { BODIES, TELLUS } from "../sim/bodies";
import type { FlightSave } from "../sim/protocol";
import { dot, len, norm, qRotate, sub, type Vec3 } from "../sim/vec";
import { standsOn, wheelsOf } from "../sim/wheels";
import type { Placed } from "../terrain/sites";
import { hideCard, showCard } from "../ui/cards";
import { ask } from "../ui/worlds";
import { partDef } from "../vessel/catalog";
import { compile, type Compiled } from "../vessel/craft";
import { isDebris } from "../world/debrisCaps";
import { debrisOf } from "../world/others";
import { ROOM } from "../world/sites";
import type { Vessel } from "../world/store";
import { appMode, browsing, craft, earning, live, snap, others } from "./ctx";
import { onPad, standsAt } from "./launching";
import { hurtOf } from "./padRepair";
import { span } from "./solid";
import {
  baseNow,
  inStory,
  leave,
  leaveThere,
  recover,
  removeLost,
  undoOf,
} from "./safe";
import { again } from "./landed";
import { giveBack } from "./switching";
import { wingsOf } from "./vrSeat";

/**
 * What keeps a ship built to stand on its wheels from ever leaving the ground by itself again (null: nothing does).
 * Empty tanks don't count, and of a ship that stands on its tail nothing is said: it may be a base.
 */
export function stuck(
  c: Compiled,
  s: Pick<FlightSave, "q" | "r" | "lost">,
): string | null {
  const W = wheelsOf(c.parts);
  if (!W || !standsOn(W, c.parts, () => true)) return null;
  if (dot(qRotate(s.q, W.up), norm(s.r)) < 0.5) return "It has turned over.";
  const lost = new Set(s.lost);
  if (W.list.filter((w) => !lost.has(w.part)).length < 3)
    return "It has lost its wheels.";
  if (wingsOf(c) && s.lost.some((i) => partDef(c.parts[i].def).fin))
    return "It has lost part of its wings.";
  return null;
}

/** The same of the ship being flown, once it lies still. */
export function stuckNow(): string | null {
  const s = snap;
  return s?.mode === "landed" && live.active
    ? stuck(craft, { q: s.q, r: s.r, lost: live.active.state.lost })
    : null;
}

/** Nobody is in it or by it, nothing lies in it, and it isn't doing anything: it can go without asking. */
const abandoned = ({ state: s, auto, ferry, hose }: Vessel) =>
  !s.crew?.aboard.length &&
  !s.crew?.out.length &&
  !Object.values(s.inv ?? {}).some((x) => x.length) &&
  !Object.values(s.stores ?? {}).some((kg) => kg > 0) &&
  ![s.dock, auto, ferry, hose].some(Boolean);
const down = (v: Vessel) =>
  v.state.mode === "landed" &&
  v.state.body === TELLUS.id &&
  !v.state.dock &&
  !v.guest;

/** Taken home: what it is worth comes back. */
function fetchHome(v: Vessel): number {
  const back = earning.home(v);
  live.drop(v.id, { t: live.world.t, why: "Recovered" });
  return back;
}

/** Debris in the way, as far as it is free to go: taken home, and nothing is said of it. */
export function clearDebris(inTheWay: (v: Vessel) => boolean) {
  for (const { v } of [...live.idle.values()])
    if (live.clearable(v) && inTheWay(v)) fetchHome(v);
}

/**
 * Debris on a launch pad that goes to make way. A whole pad is cleared of it even in use, unless somebody outside is on
 * it or has hold of it (aboard, it is no debris).
 */
export function freeOnPad(v: Vessel, at: Placed) {
  if (hurtOf(at)) return live.clearable(v);
  const i = live.idle.get(v.id);
  const { state: s } = v;
  if (!i || i.held || v.guest || !isDebris(v) || !s.pf) return false;
  const reach = i.craft ? span(i.craft, s) + 1 : ROOM;
  return !live.all.some((x) =>
    x.state.crew?.out.some(
      (o) =>
        o.body === s.body &&
        len(sub(norm(o.pf), norm(s.pf!))) * BODIES[s.body].radius < reach,
    ),
  );
}
export function clearPad(at: Placed) {
  for (const { v } of [...live.idle.values()]) {
    if (!standsAt(v, at, 60) || !freeOnPad(v, at)) continue;
    for (const x of live.all) if (x.hose?.with === v.id) delete x.hose;
    fetchHome(v);
  }
}

/** The same of what lies on a world's ground, `near` m about a spot (unit, planet-fixed). */
export const clearDebrisAt = (body: number, spot: Vec3, near = ROOM) =>
  clearDebris(
    ({ state: s }) =>
      s.mode === "landed" &&
      s.body === body &&
      !!s.pf &&
      len(sub(norm(s.pf), spot)) * BODIES[body].radius < near,
  );

/** Does that ship, one's own or another's, take up room? Debris doesn't, one's own as long as it is free to go. */
export function takesRoom(id: string) {
  const mine = live.idle.get(id)?.v;
  if (mine) return !live.clearable(mine);
  const theirs = others.idle.get(id);
  return !theirs || !debrisOf(theirs);
}

/**
 * Before a launch: the pad is cleared, and where things are earned the plane of the same design that was left somewhere
 * on Tellus comes home, as do wrecks nobody is with. False: called off.
 */
export async function clearFor(
  c: { name: string },
  site: Placed,
  say: (text: string) => void,
): Promise<boolean> {
  clearPad(site);
  const there = onPad(site);
  const other = there?.held ? undefined : there?.v; // (held: the new one takes its place)
  if (other) {
    const n = await ask(
      `${other.name} is on the pad at ${site.name}`,
      "The pad has to be clear to launch. Recovering a ship takes it out of the world and brings its crew home.",
      ["Recover it and launch", "Cancel"],
    );
    if (n !== 0) return false;
    giveBack(other);
    fetchHome(other);
  }
  if (!earning.on) return true;
  const old: Vessel[] = [];
  const wrecks: Vessel[] = [];
  for (const { v, held } of live.idle.values()) {
    const made = !held && down(v) && live.craftOf(v);
    if (!made) continue;
    const it = compile(made);
    if (
      made.name === c.name &&
      wingsOf(it) &&
      !v.auto &&
      !v.ferry &&
      !isDebris(v)
    )
      old.push(v);
    else if (
      abandoned(v) &&
      stuck(it, v.state) &&
      (!isDebris(v) || live.clearable(v))
    )
      wrecks.push(v);
  }
  const busy = old.filter((v) => !abandoned(v));
  if (busy.length) {
    const n = await ask(
      `${busy.map((v) => v.name).join(", ")}: still out there`,
      "You fly one plane of each design at a time. The old one comes home first, with its crew and all it carries, and what it is worth comes back.",
      ["Bring it home and launch", "Cancel"],
    );
    if (n !== 0) return false;
  }
  const gone = [...old, ...wrecks].filter((v) => live.idle.has(v.id));
  const back = gone.reduce((m, v) => m + fetchHome(v), 0);
  const named = gone.filter((v) => !isDebris(v));
  if (named.length)
    say(
      `${named.map((v) => v.name).join(", ")}: brought home${back ? `, ${back.toLocaleString("en")} credits back` : ""}`,
    );
  return true;
}

/** s it has lain there; the ship that was asked about. */
const LIES = 2;
let since = NaN;
let asked = "";
let shown = false;
/** A few times a second: the ship being flown has come to rest and can't go on. Whoever is there decides what becomes of it. */
export function lookAtWreck() {
  const s = snap;
  const v = live?.active;
  const why =
    s && v && !v.guest && appMode === "flight" && !browsing ? stuckNow() : null;
  if (!why) {
    if (shown) hideCard("wreck");
    shown = false;
    since = NaN;
    asked = "";
    return;
  }
  if (Number.isNaN(since)) since = s!.t;
  if (asked === v!.id || s!.t - since < LIES) return;
  asked = v!.id;
  shown = true;
  const retry = again(v!.id);
  const done = (go: () => void) => () => {
    shown = false;
    go();
  };
  const home = s!.body === TELLUS.id;
  const near = home || !!baseNow();
  const undo = home || retry ? null : undoOf(v!);
  showCard("wreck", {
    title: `${v!.name} can't go on`,
    text: !near
      ? `${why} No base of yours is near enough to recover it.`
      : home && inStory()
        ? `${why} Recovering it costs nothing.`
        : why,
    buttons: [
      ...(retry ? [{ label: retry.label, act: done(() => retry.act()) }] : []),
      ...(undo ? [{ label: "Undo the flight", act: done(undo) }] : []),
      ...(near
        ? [{ label: "Recover it", act: done(() => void recover()) }]
        : []),
      ...(home
        ? [{ label: "Leave it for good", act: done(() => void leave()) }]
        : [
            { label: "Leave it there", act: done(() => void leaveThere()) },
            {
              label: "Remove it",
              act: done(() => void removeLost(v!)),
            },
          ]),
      { label: "Not now", act: done(() => {}) },
    ],
  });
}
