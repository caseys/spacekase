import { BODIES, TELLUS } from "../sim/bodies";
import { siteById, spotsOf } from "../terrain/sites";
import { labelOf } from "../ui/spots";
import { ask } from "../ui/worlds";
import { carryOn, lasting, type Track } from "../sim/idle";
import type { EvaSnap, FlightSave, SimEvent } from "../sim/protocol";
import { isBeacon } from "../world/castaways";
import type { Vessel } from "../world/store";
import { compile, type Craft } from "../vessel/craft";
import type { Item } from "../vessel/items";
import { leftWith } from "../vessel/kit";
import { takeOutOf } from "../sim/lockerAt";
import { fmtTime } from "../ui/hud";
import {
  appMode,
  craft,
  earning,
  evaId,
  live,
  news,
  opening,
  setSimGen,
  setSnap,
  simGen,
  snap,
} from "./ctx";
import { atBody } from "../sim/axis";
import { norm } from "../sim/vec";
import { crewMember, isGuest, isSettler } from "../crew/roster";
import { fmtKg } from "../vessel/resources";
import { MATERIAL } from "../world/stock";
import { givenBack } from "../world/yard";
import type { WorldSite } from "../world/store";
import { chooseSpot, towed } from "./launchSpot";
import { online } from "./online";
import { school } from "./school";
import { fetched } from "./shots/recovery";
import { story } from "./story";
import {
  balanceAt,
  baseBy,
  bookDepot,
  bringTo,
  colonyOn,
  engineerAt,
  meltsAt,
  homesAboard,
  settleAt,
  unloadsAt,
} from "./othersView";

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
  /** Taken out of the world: recovered, which pays, where that can be, unless it is just left there. down: it is seen to be down, whatever was saved of it. */
  recover(
    v: Vessel,
    left?: boolean,
    ending?: boolean,
    down?: boolean,
  ): Promise<boolean>;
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
  live.tally("put_backs");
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
    if (craft && (o.person || isBeacon(craft))) live.drop(o.id);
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
export function safeSoon(note: () => Promise<unknown>) {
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
  if (v && live.all.includes(v)) {
    const base = baseOf(v);
    if (!(await (base ? takeIn(v, base) : h.recover(v)))) return;
  }
  // Crew thrown clear are no design to fly again: the builder still holds the one they came in.
  if (c) h.launch(v.person || isBeacon(c) ? null : c);
}
/** The story is being played: the shared world, where things are earned. */
export const inStory = () => !!story && !!online?.playing() && earning.on;
/** The base of one's own away from home that it lies at: it can be recovered into that base. */
export const baseOf = (v: Vessel) =>
  v.guest || v.state.dock ? undefined : unloadsAt(v);
/** The same base by the ship being flown, on the ground or not yet. Somebody on their own: any colony on that body. */
export const baseNow = () =>
  snap && snap.body !== TELLUS.id
    ? (baseBy(snap.body, norm(atBody(BODIES[snap.body], snap.t, snap.r))) ??
      (live.active?.person ? colonyOn(snap.body) : undefined))
    : undefined;
/** The base it is recovered into, away from home. */
const baseFor = (v: Vessel) =>
  baseOf(v) ??
  (v.person && v.state.body !== TELLUS.id ? colonyOn(v.state.body) : undefined);
/** One's own and lying on Tellus, or at a base of one's own (somebody on their own: on a body with one): it can be recovered. */
export const lies = (v: Vessel) =>
  v.state.mode === "landed" &&
  !v.state.dock &&
  !v.guest &&
  (v.state.body === TELLUS.id || !!baseFor(v));
/** The ship flown is down where it can be recovered. */
const downNow = () =>
  snap?.mode === "landed" && (snap.body === TELLUS.id || !!baseNow());
/** The same, if it is one's own to recover, whether or not it has left where it started. */
export const canRecover = () =>
  appMode === "flight" && downNow() && !!live?.active && !live.active.guest;
/**
 * Somebody outside who is down or afloat where they can be recovered, while there is no ship to recover (one that is
 * down takes them with it): on Tellus, or a body with a colony.
 */
function walkerDown() {
  if (appMode !== "flight" || !evaId || live.active?.guest || canRecover())
    return;
  const o = snap?.crew.out.find((x) => x.id === evaId);
  if (!o || isGuest(o.id) || (o.mode !== "ground" && o.mode !== "swim")) return;
  if (o.body === TELLUS.id || colonyOn(o.body)) return o;
}
/** Recover has something to do in this flight: the ship, or whoever is out on their own. */
export const canRecoverHere = () => canRecover() || !!walkerDown();
/** Why Recover is not there to press, or null. */
export function whyNoRecover() {
  if (canRecoverHere()) return null;
  if (live.active?.guest) return "Only its pilot can take this ship back";
  return snap?.mode === "landed" && snap.body !== TELLUS.id && !baseNow()
    ? "No base of yours is near enough to recover it."
    : "It can be recovered only once it is down, on Tellus or at a base of yours";
}
/**
 * Somebody out on their own with no ship to recover: the flight ends, they are a ship of one from now on if they weren't
 * yet (world/persons.ts), and that is recovered.
 */
async function recoverWalker(o: EvaSnap) {
  if (school?.recovers()) return;
  const base = o.body === TELLUS.id ? undefined : colonyOn(o.body);
  if (!inStory()) {
    const n = await ask(
      `Recover ${crewMember(o.id)?.name}${base ? ` at ${base.name}` : ""}?`,
      base
        ? "Your crew go back to the space centre."
        : `Recovering brings it home${earning.on ? " and pays what it is worth" : ""}.`,
      ["Recover: to the builder", "Cancel"],
    );
    if (n !== 0 || walkerDown()?.id !== o.id) return;
    h.shutMenu();
  }
  const ship = live.active;
  await h.toBuilder();
  if (appMode === "flight") return;
  // Out of the ship they left, if that is still there. (Else they are a ship already, or have walked home.)
  const left = ship && live.idle.get(ship.id)?.v;
  const was = left?.state;
  const out = was?.crew?.out.find((x) => x.id === o.id);
  let v = live.idle.get(live.world.crew.vessels?.[o.id] ?? "")?.v;
  if (left && was?.crew && out) {
    const rest = was.crew.out.filter((x) => x !== out);
    live.settled(left.id, was, { ...was, crew: { ...was.crew, out: rest } });
    v = live.onOwn(out, live.world.t);
  }
  if (v) await (base ? takeIn(v, base) : h.recover(v, false, true, true));
  if (inStory()) await toShack();
}

/** The ship as it is this moment, flown or not. */
function asNow(v: Vessel) {
  const now = appMode === "flight" && v === live.active ? snap : null;
  const s: FlightSave = now
    ? {
        ...v.state,
        stageIdx: now.stageIdx,
        prop: now.prop,
        stores: now.stores?.kg,
      }
    : v.state;
  const crew = now?.crew ?? v.state.crew;
  const aboard = crew?.aboard ?? [];
  return {
    s,
    c: now ? craft : compile(live.craftOf(v)!),
    aboard,
    people: [...aboard, ...(crew?.out ?? [])],
  };
}
/**
 * What recovering it at a base away from home comes to, as taking a ship apart does (it takes an engineer and a Mine there): half
 * its empty weight and the material aboard, the propellant the depot has room for, and its settlers into free homes.
 */
function intake(v: Vessel, base: WorldSite) {
  const { s, c, aboard: seated, people } = asNow(v);
  const books = balanceAt(base.id);
  // (one that never left the pad is still all the base's: it goes back whole, as when another takes its place)
  const whole = !v.flown;
  const handy = whole || (engineerAt(base) && meltsAt(base));
  const has = givenBack(c, s);
  const aboard = has.material - (s.stores?.[MATERIAL] ?? 0); // its empty weight
  const material = handy
    ? Math.round((whole ? aboard : aboard / 2) + (s.stores?.[MATERIAL] ?? 0))
    : 0;
  const propellant =
    handy && books
      ? Math.round(
          Math.max(0, Math.min(has.propellant, books.tank - books.fuel)),
        )
      : 0;
  const settlers = people.filter((x) => isSettler(x.id)).length;
  // (not its own free seats, if they count as homes while it stands there: they go with it)
  const own = books
    ? Math.min(books.ships.homes, homesAboard(s, c, seated))
    : 0;
  const homes = books ? Math.max(0, books.homes - own - books.people) : 0;
  const moving = Math.min(settlers, homes);
  return {
    handy,
    material,
    propellant,
    moving,
    homeless: settlers - moving,
    own: people.length - settlers,
  };
}
const gets = (base: WorldSite, x: ReturnType<typeof intake>) =>
  !x.handy
    ? `${base.name} gets nothing for it: taking it apart takes an engineer and a Mine there.`
    : `${base.name} gets ${fmtKg(x.material)} of material${x.propellant ? ` and ${fmtKg(x.propellant)} of propellant` : ""}.`;
/** Into the base's books, and out of the world. False: it stays. */
async function takeIn(v: Vessel, base: WorldSite, flown = false) {
  const x = intake(v, base);
  const { name } = v;
  if (x.moving) settleAt(base.id, x.moving);
  if (!(await h.recover(v, true, flown))) return false;
  if (x.material) bringTo(base.id, x.material);
  if (x.propellant) bookDepot({ site: base.id, kg: x.propellant });
  if (!v.person) news.push(`${name}: ${gets(base, x)}`);
  return true;
}
/** Recover, at a base away from home: asked, with what comes of it. */
async function recoverAt(v: Vessel, base: WorldSite, here: () => boolean) {
  const flying = appMode === "flight" && v === live.active;
  const x = intake(v, base);
  const away = async (out: boolean) => {
    if (out && appMode === "flight") await h.toBuilder();
    if (live.all.includes(v)) await takeIn(v, base, flying);
    // One that never left is rolled back in by then, and the yard has its goods back: its settlers still move in. (Only
    // once it is gone, so that nobody is both in a home and aboard.)
    else if (x.moving) settleAt(base.id, x.moving);
  };
  const ways: { label: string; stays?: boolean; go(): unknown }[] = [];
  if (!flying)
    ways.push({
      label: "Recover, stay here",
      stays: true,
      go: () => away(false),
    });
  if (appMode !== "editor")
    ways.push({ label: "Recover: to the builder", go: () => away(true) });
  const undo = flying ? undoOf(v) : null;
  if (undo) ways.push({ label: "Undo the flight", go: undo });
  const lot = (n: number) => `${n} settler${n > 1 ? "s" : ""}`;
  const n = await ask(
    `Recover ${v.name} at ${base.name}?`,
    [
      !v.person && gets(base, x),
      x.moving &&
        `${lot(x.moving)} ${x.moving > 1 ? "move" : "moves"} into free homes.`,
      x.homeless && `No home for ${lot(x.homeless)}: back to the space centre.`,
      x.own && "Your crew go back to the space centre.",
    ]
      .filter(Boolean)
      .join(" "),
    [...ways.map((w) => w.label), "Cancel"],
  );
  if (!ways[n] || !here()) return;
  if (ways[n].stays !== true) h.shutMenu();
  await ways[n].go();
}
/** What takes the flight back, if anything does. */
export const undoOf = (v: Vessel) =>
  safeShip() === v
    ? () => void backToSafe()
    : live.world.revert?.vessel === v.id
      ? () => h.undo()
      : null;
/** A ship that can't go on, away from any base: left where it is, or removed. */
export async function leaveThere() {
  await h.toBuilder();
  if (inStory()) await toShack();
}
export async function removeLost(v: Vessel) {
  const n = await ask(
    `Remove ${v.name} from the world?`,
    "The ship is gone for good, and its crew are back at the space centre. This can't be undone.",
    ["Remove", "Cancel"],
  );
  if (n !== 0) return;
  if (appMode === "flight" && v === live.active) await h.toBuilder();
  if (live.all.includes(v)) await h.recover(v, true);
  if (inStory()) await toShack();
}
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
const UNDO = "Undo the flight";
let asking = false;
let coming = false;
/** What is said while they come for the ship flown: it is recovered, and counted, only once they have been. null: nobody is coming. */
export const onTheWay = () =>
  coming
    ? "The recovery is under way: it counts once the ship has been fetched, which takes a while, so look again with mission_record"
    : null;
/** First they come for it (shots/recovery.ts), where it is the ship one flies; then what was chosen, if it is still there. */
async function helped(flying: boolean, here: () => boolean, go: () => unknown) {
  if (!flying) return void (await go());
  h.shutMenu();
  coming = true;
  try {
    const lift = await fetched();
    try {
      if (here()) await go();
    } finally {
      lift();
    }
  } finally {
    coming = false;
  }
}
/**
 * Recover, from wherever it is asked for: the ship being flown, or another of one's own lying on Tellus or at a base. In
 * the story it ends at the radio. Elsewhere one is asked: recover it or take the flight back, and where to go after.
 */
export async function recover(v: Vessel | null = live.active) {
  if (asking) return;
  const o = v === live.active ? walkerDown() : undefined;
  if (!o && (!v || v.guest)) return;
  asking = true;
  try {
    if (o) return await recoverWalker(o);
    if (!v) return;
    const flying = appMode === "flight" && v === live.active;
    const here = () =>
      flying ? v === live.active && downNow() : live.all.includes(v) && lies(v);
    if (!here()) return;
    if (school?.recovers()) return;
    const base = flying ? baseNow() : baseFor(v);
    if (base) return await recoverAt(v, base, here);
    if (inStory()) {
      await helped(flying, here, async () => {
        if (await take(v, flying)) await toShack();
      });
      return;
    }
    const c = live.craftOf(v);
    const site = siteById(live.world.site);
    const undo = flying ? undoOf(v) : null;
    const ways: { label: string; stays?: boolean; go(): unknown }[] = [];
    if (!flying)
      ways.push({
        label: "Recover, stay here",
        stays: true,
        go: () => take(v, false),
      });
    if (appMode !== "editor")
      ways.push({ label: "Recover: to the builder", go: () => take(v, true) });
    if (c && !v.person && !isBeacon(c))
      for (const p of spotsOf(site, towed(c)))
        ways.push({
          label: `Recover: to the ${labelOf(site, p).toLowerCase()}`,
          go: async () => {
            if (!(await take(v, true))) return;
            chooseSpot(site, c, p);
            h.launch(c);
          },
        });
    if (undo) ways.push({ label: UNDO, go: undo });
    const n = await ask(
      `Recover ${v.name}?`,
      `Recovering brings it home${earning.on ? " and pays what it is worth" : ""}.${v.person ? "" : " A pad or runway launches it again."}${undo ? " Undo takes the flight back instead, and pays nothing." : ""}`,
      [...ways.map((w) => w.label), "Cancel"],
    );
    // It may have left the ground, or the world, while the question stood.
    if (!ways[n] || !here()) return;
    if (ways[n].stays !== true) h.shutMenu();
    // (to undo the flight nobody has to come)
    const way = ways[n];
    await helped(flying && way.label !== UNDO, here, () => way.go());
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
  if ((v.person && !lies(v)) || (craft && isBeacon(craft)))
    return "Send for them";
  return lies(v) ? "Recover" : "Remove";
};
