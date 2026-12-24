import { BODIES, TELLUS } from "../sim/bodies";
import { carryOn, lasting, type Track } from "../sim/idle";
import type { FlightSave, SimEvent } from "../sim/protocol";
import { isBeacon } from "../world/castaways";
import type { Vessel } from "../world/store";
import { compile, type Craft } from "../vessel/craft";
import type { Item } from "../vessel/items";
import { leftWith } from "../vessel/kit";
import { takeOutOf } from "../sim/lockerAt";
import { fmtTime } from "../ui/hud";
import { appMode, live, setSimGen, setSnap, simGen } from "./ctx";
import { online } from "./online";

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
  recover(v: Vessel, left?: boolean): Promise<boolean>;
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
    ? [button(`Recover it: ${safe.label}`, () => void backToSafe(), true)]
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
          label: "Home: start again at the base",
          ago: "",
          go: () => void home(),
        },
      ]
    : [];
export async function home() {
  const v = live.active;
  const c = v && live.craftOf(v);
  await h.toBuilder();
  // Waited for: the credits are back before the new one is paid for; a mod refused it: nothing goes up.
  if (v && live.all.includes(v) && !(await h.recover(v))) return;
  // Crew thrown clear are no design to fly again: the builder still holds the one they came in.
  if (c) h.launch(isBeacon(c) ? null : c);
}
/** Down on Tellus: recovered where it is (the mods are asked), and on to the builder. */
export async function recoverHere() {
  const v = live.active;
  await h.toBuilder();
  if (v && live.all.includes(v)) await h.recover(v);
}
/** Given up where it lies: nothing comes back for it. */
export async function leave() {
  const v = live.active;
  await h.toBuilder();
  if (v && live.all.includes(v)) await h.recover(v, true);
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
