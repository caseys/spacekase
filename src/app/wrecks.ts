/** Ships that can't go anywhere any more, and planes left behind: they don't pile up. */
import { TELLUS } from "../sim/bodies";
import type { FlightSave } from "../sim/protocol";
import { dot, norm, qRotate } from "../sim/vec";
import { standsOn, wheelsOf } from "../sim/wheels";
import type { Placed } from "../terrain/sites";
import { hideCard, showCard } from "../ui/cards";
import { ask } from "../ui/worlds";
import { partDef } from "../vessel/catalog";
import { compile, type Compiled } from "../vessel/craft";
import type { Vessel } from "../world/store";
import { appMode, browsing, craft, earning, live, snap } from "./ctx";
import { onPad } from "./launching";
import { inStory, leave, recover } from "./safe";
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

/**
 * Before a launch: the pad is cleared, and where things are earned the plane of the same design that was left somewhere
 * on Tellus comes home, as do wrecks nobody is with. False: called off.
 */
export async function clearFor(
  c: { name: string },
  site: Placed,
  say: (text: string) => void,
): Promise<boolean> {
  const there = onPad(site);
  const other = there?.held ? undefined : there?.v; // (held: the new one takes its place)
  if (other) {
    const n = await ask(
      `${other.name} is on the pad at ${site.name}`,
      "The pad has to be clear to launch. Recovering a ship takes it out of the world and brings its crew home.",
      ["Recover it and launch", "Cancel"],
      { anyone: true },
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
    if (made.name === c.name && wingsOf(it) && !v.auto && !v.ferry) old.push(v);
    else if (abandoned(v) && stuck(it, v.state)) wrecks.push(v);
  }
  const busy = old.filter((v) => !abandoned(v));
  if (busy.length) {
    const n = await ask(
      `${busy.map((v) => v.name).join(", ")}: still out there`,
      "You fly one plane of each design at a time. The old one comes home first, with its crew and all it carries, and what it is worth comes back.",
      ["Bring it home and launch", "Cancel"],
      { anyone: true },
    );
    if (n !== 0) return false;
  }
  const gone = [...old, ...wrecks].filter((v) => live.idle.has(v.id));
  const back = gone.reduce((m, v) => m + fetchHome(v), 0);
  if (gone.length)
    say(
      `${gone.map((v) => v.name).join(", ")}: brought home${back ? `, ${back.toLocaleString("en")} credits back` : ""}`,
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
    s && v && !v.guest && appMode === "flight" && !browsing
      ? s.body === TELLUS.id && stuckNow()
      : null;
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
  showCard("wreck", {
    title: `${v!.name} can't go on`,
    text: inStory() ? `${why} Recovering it costs nothing.` : why,
    buttons: [
      ...(retry ? [{ label: retry.label, act: done(() => retry.act()) }] : []),
      { label: "Recover it", act: done(() => void recover()) },
      { label: "Leave it for good", act: done(() => void leave()) },
      { label: "Not now", act: done(() => {}) },
    ],
  });
}
