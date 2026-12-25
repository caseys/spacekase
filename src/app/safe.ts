import { BODIES, TELLUS } from "../sim/bodies";
import { siteById, spotsOf } from "../terrain/sites";
import { labelOf } from "../ui/spots";
import { ask } from "../ui/worlds";
import { carryOn, lasting, type Track } from "../sim/idle";
import type { FlightSave, SimEvent } from "../sim/protocol";
import { isBeacon } from "../world/castaways";
import type { Vessel } from "../world/store";
import { compile, type Craft } from "../vessel/craft";
import type { Item } from "../vessel/items";
import { leftWith } from "../vessel/kit";
import { takeOutOf } from "../sim/lockerAt";
import { fmtTime } from "../ui/hud";
import {
  appMode,
  earning,
  live,
  opening,
  setSimGen,
  setSnap,
  simGen,
  snap,
} from "./ctx";
import { chooseSpot } from "./launchSpot";
import { online } from "./online";
import { story } from "./story";

/**
 * In the shared world nothing that happened is undone. But every ship keeps how it was when it last stood still, or
 * was last in an orbit that lasts, with everybody aboard: after a crash that one ship is put back there. The clock,
 * what was earned and all other ships stay as they are.
 *
 * Whatever leaves or joins a ship for good ends its way back (LiveWorld.part, join and refit; cargo), or it would be there twice.
 */
let h: {
  path(s: FlightSave): Promise<Track>;
  alone(f: () => Promise<void>): Promise<void>;
  pauseWorld(): Promise<void>;
  ready(c: Craft): Promise<unknown>;
  resume(v: Vessel, say: string): void;
  /** Out of the flight, to the builder. */
  toBuilder(): Promise<void>;
  /** Taken out of the world: recovered, which pays, where that can be, unless it is just left there. */
  recover(v: Vessel, left?: boolean, ending?: boolean): Promise<boolean>;
  /** The game's menu shut, where it was asked from. */
  shutMenu(): void;
  /** The whole flight taken back, to before its launch. */
  undo(): void;
  /** A new one of these at the launch site, as from the builder (null: the design in the builder). */
  launch(c: Craft | null): void;
};
export const wireSafe = (hooks: typeof h) => {
  h = hooks;
};

const pathOf = async (s: FlightSave) =>
  s.mode === "landed" ? null : h.path(s);

/** The ship is known to be like this now: if it can stay so, this is where it can be put back to. */
export async function keepSafe(v: Vessel | null) {
  const s = v?.state;
  if (
    !s ||
    !online?.playing() ||
    (s.mode !== "landed" && s.mode !== "rails") ||
    s.dock ||
    s.crew?.out.length ||
    (s.pad && s.pad.seq >= 0)
  )
    return;
  if (!lasting(s, await pathOf(s)) || v.state !== s) return;
  const { safe: _, ...was } = v;
  const name = BODIES[s.body].name;
  v.safe = {
    label: !v.flown
      ? "Launch pad"
      : s.mode === "landed"
        ? `Last stop on ${name}`
        : `Orbit around ${name}`,
    was: structuredClone(was),
  };
}
/** The ship that can be put back: the one being flown, or the one just lost. */
export const safeShip = (): Vessel | null => {
  const v = live.active ?? live.world.fallen ?? null;
  return v?.safe && !v.guest && online?.playing() ? v : null;
};
/** The ship as it was there, at the world's present time, in place of what has become of it. Nobody flies it yet. */
export async function putBack(v: Vessel): Promise<Vessel> {
  const { was, pieces } = v.safe!;
  const back: Vessel = { ...structuredClone(was), flown: true, safe: v.safe };
  delete back.plan;
  const t = live.world.t;
  back.state = carryOn(back.state, await pathOf(back.state), t);
  online?.wentBack();
  setSimGen(simGen + 1);
  setSnap(null);
  for (const id of pieces ?? []) if (live.idle.has(id)) live.drop(id);
  // Whoever was thrown clear is aboard again; whoever has gone over to another ship since stays there.
  const crew = back.state.crew;
  const ids = new Set(crew?.aboard.map((c) => c.id));
  const gone = new Set<string>();
  const taken: Item[] = [];
  for (const o of live.all) {
    if (o.id === v.id) continue;
    const here = [
      ...(o.state.crew?.aboard ?? []),
      ...(o.state.crew?.out ?? []),
    ].filter((c) => ids.has(c.id));
    const craft = here.length ? live.craftOf(o) : null;
    if (craft && isBeacon(craft)) live.drop(o.id);
    else
      for (const c of here) {
        gone.add(c.id);
        // What they took out of this ship since it was safe, and have not put back in it, is not in it again.
        const then = [...(crew?.aboard ?? []), ...(crew?.out ?? [])].find(
          (x) => x.id === c.id,
        );
        taken.push(...leftWith(c, then, v.id));
      }
  }
  if (taken.length) {
    const held = back.state.inv ?? {};
    takeOutOf(compile(live.craftOf(back)!), held, taken);
    if (Object.keys(held).length) back.state.inv = held;
    else delete back.state.inv;
  }
  if (crew && gone.size)
    back.state.crew = {
      ...crew,
      aboard: crew.aboard.filter((c) => !gone.has(c.id)),
    };
  return back;
}
/** The ship flown or just lost, back where it was safe last. */
export const backToSafe = () =>
  h.alone(async () => {
    if (appMode === "flight") await h.pauseWorld();
    const v = safeShip();
    if (!v) return;
    const back = await putBack(v);
    await h.ready(live.craftOf(back)!);
    h.resume(back, `Back to: ${v.safe!.label}`);
    void live.save();
  });
/** For the menu. */
export function safeReturn(now: number) {
  const safe = safeShip()?.safe;
  return (
    safe && {
      label: safe.label,
      ago: fmtTime(Math.max(0, now - safe.was.state.t)),
    }
  );
}
/** For the title: the game was left with a ship just lost. */
export function lostShip() {
  const v = safeShip();
  return (
    v && {
      say: [v.name, `Lost. Continue puts it back: ${v.safe!.label}`],
      back: () => void backToSafe(),
    }
  );
}
export const noWayBack = () =>
  live.active?.guest
    ? "Only its pilot can take this ship back"
    : online?.playing()
      ? "Nothing to go back to: this ship hasn't stood still or been in a lasting orbit yet"
      : "Nothing to go back to: you have flown another ship since the last launch";
/** What the whole world could go back to: nothing, in the shared one. */
export const unlessShared = <T>(x: T): T | null =>
  online?.playing() ? null : x;
/** It has just come to rest, or got somewhere. */
export function safeSoon(note: () => Promise<void>) {
  if (online?.playing()) void note();
}
export const restartLabel = () =>
  online?.playing()
    ? "Leave it and launch a new one"
    : "Restart at the launch pad";
/** For the crash prompt. */
export function safeWays<B>(
  button: (label: string, go: () => void, primary: boolean) => B,
): B[] {
  const safe = safeShip()?.safe;
  return safe
    ? [button(`Undo: ${safe.label}`, () => void backToSafe(), true)]
    : [];
}
/**
 * For the menu, at any time in flight, wherever the ship is and whatever became of it: it is taken home (recovered on
 * the ground of Tellus, else gone), and the same design goes up again from the launch site, paid for as any launch.
 */
export const homeWay = () =>
  live.active && !live.active.guest && appMode === "flight"
    ? [
        {
          label: inStory()
            ? "Back to the Radio Shack"
            : "Home: start again at the base",
          ago: "",
          go: () => void home(),
        },
      ]
    : [];
export async function home() {
  const v = live.active;
  const c = v && live.craftOf(v);
  if (inStory()) {
    // One that flies on with nobody aboard is left to it: it may be meant to stay up there.
    const alone =
      v?.state.mode !== "landed" && !snap?.crew.aboard.length && !!v;
    if (!v || alone || (await take(v, true))) await toShack();
    return;
  }
  await h.toBuilder();
  // Waited for: the credits are back before the new one is paid for; a mod refused it: nothing goes up.
  if (v && live.all.includes(v) && !(await h.recover(v))) return;
  // Crew thrown clear are no design to fly again: the builder still holds the one they came in.
  if (c) h.launch(isBeacon(c) ? null : c);
}
/** The story is being played: the shared world, where things are earned. */
export const inStory = () => !!story && !!online?.playing() && earning.on;
/** One's own and lying on Tellus: it can be recovered. */
export const lies = (v: Vessel) =>
  v.state.mode === "landed" &&
  v.state.body === TELLUS.id &&
  !v.state.dock &&
  !v.guest;
/** The same of the ship being flown, whether or not it has left where it started. */
export const canRecover = () =>
  !!snap &&
  appMode === "flight" &&
  snap.mode === "landed" &&
  snap.body === TELLUS.id &&
  !!live?.active &&
  !live.active.guest;
/** In the story: back at the radio by the strip, with the club's glider outside. Every way out of a flight there ends in this. */
export async function toShack() {
  h.shutMenu();
  if (story?.home.on()) return story.home.go();
  if (appMode === "flight") await h.toBuilder();
  await opening?.fly(true);
}
/** Out of the flight if it is in one, and out of the world, which pays. False: a mod refused, and it stays. */
async function take(v: Vessel, out: boolean) {
  const flown = v === live.active;
  if (out && appMode === "flight") await h.toBuilder();
  // One that never left is rolled back in by then, and there is nothing more to recover.
  return !live.all.includes(v) || h.recover(v, false, flown);
}
let asking = false;
/**
 * Recover, from wherever it is asked for: the ship being flown, or another of one's own lying on Tellus. In the story
 * it ends at the radio. Elsewhere one is asked: recover it or take the flight back, and where to go after.
 */
export async function recover(v: Vessel | null = live.active) {
  if (!v || v.guest || asking) return;
  asking = true;
  try {
    const flying = appMode === "flight" && v === live.active;
    const here = () =>
      flying
        ? v === live.active &&
          snap?.mode === "landed" &&
          snap.body === TELLUS.id
        : live.all.includes(v) && lies(v);
    if (!here()) return;
    if (inStory()) {
      if (await take(v, flying)) await toShack();
      return;
    }
    const c = live.craftOf(v);
    const site = siteById(live.world.site);
    const revert = live.world.revert?.vessel === v.id;
    const undo = !flying
      ? null
      : safeShip() === v
        ? () => void backToSafe()
        : revert
          ? () => h.undo()
          : null;
    const ways: { label: string; stays?: boolean; go(): unknown }[] = [];
    if (!flying)
      ways.push({
        label: "Recover, stay here",
        stays: true,
        go: () => take(v, false),
      });
    if (appMode !== "editor")
      ways.push({ label: "Recover: to the builder", go: () => take(v, true) });
    if (c && !isBeacon(c))
      for (const p of spotsOf(site))
        ways.push({
          label: `Recover: to the ${labelOf(site, p).toLowerCase()}`,
          go: async () => {
            if (!(await take(v, true))) return;
            chooseSpot(site, c, p);
            h.launch(c);
          },
        });
    if (undo) ways.push({ label: "Undo the flight", go: undo });
    const n = await ask(
      `Recover ${v.name}?`,
      `Recovering brings it home${earning.on ? " and pays what it is worth" : ""}. A pad or runway launches it again.${undo ? " Undo takes the flight back instead, and pays nothing." : ""}`,
      [...ways.map((w) => w.label), "Cancel"],
    );
    // It may have left the ground, or the world, while the question stood.
    if (!ways[n] || !here()) return;
    if (ways[n].stays !== true) h.shutMenu();
    await ways[n].go();
  } finally {
    asking = false;
  }
}
/** Given up where it lies: nothing comes back for it. */
export async function leave() {
  const v = live.active;
  await h.toBuilder();
  if (v && live.all.includes(v)) await h.recover(v, true);
  if (inStory()) await toShack();
}
/** The ship being flown is lost. */
export function fell(v: Vessel) {
  if (v.safe) live.world.fallen = v;
}
/** Between the ship and a base: put back, the ship would have it again. */
export function cargoMoved(e: SimEvent) {
  if (e.type === "unloaded" || e.type === "loaded") delete live.active?.safe;
}
/** What taking a ship out of the world is called, for the list of ships. */
export const removeLabel = (v: Vessel) => {
  const craft = live.craftOf(v);
  if (craft && isBeacon(craft)) return "Send for them";
  return v.state.mode === "landed" && v.state.body === TELLUS.id
    ? "Recover"
    : "Remove";
};
