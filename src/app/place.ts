/**
 * A ship put straight where it is wanted: the ship chooser and a spot on the map, in a world of one's own; and the
 * settings' Development, which also moves the ship being flown or whoever is outside, anywhere. The dialog and the
 * orbits are in src/ui/place.ts; main.ts hands in how a flight begins.
 */
import {
  appMode,
  crewView,
  earning,
  evaId,
  fleet,
  live,
  othersFleet,
  rocket,
  snap,
  vr,
} from "./ctx";
import { arrive } from "../render/beam";
import {
  askPlace,
  farKm,
  goes,
  heights,
  nextTo,
  roundWorld,
  worlds,
  type Choices,
  type Place,
  type Placed,
} from "../ui/place";
import { BODIES } from "../sim/bodies";
import { addSettings, choice, onOff, type Setting } from "../ui/quickSettings";
import { frameRate } from "./frames";
import { missingParts, type Craft } from "../vessel/craft";
import { stockFor } from "../vessel/stock";
import { earns } from "../progress/program";
import type { InOrbit, OnGround, StartAt } from "../sim/protocol";
import { atBody } from "../sim/axis";
import { norm, type Vec3 } from "../sim/vec";
import {
  equatorSpots,
  groundSpot,
  hasGround,
  poleSpot,
  shoreFound,
  sunniest,
} from "../world/sites";
import { HOME, siteById } from "../terrain/sites";
import { kindsMeet } from "../render/terrain";
import { ownSites } from "./worldNow";
import { isBuilt, readyWorld } from "./worldReady";
import { vrStep } from "../render/vrLog";
import { teleported } from "./simLink";
import { online } from "./online";
import { clearDebrisAt } from "./wrecks";

/** What this needs of main.ts. */
export interface PlaceHooks {
  alone(f: () => Promise<void>): Promise<void>;
  letGo(): Promise<boolean>;
  /** No flight keeps the clock any more. */
  noFlight(): void;
  look(): Promise<unknown>;
  begin(c: Craft, start: StartAt, site: string): Promise<unknown>;
  saved(): Record<string, Craft>;
  showMsg(text: string): void;
  /** Launch it from that site, as the chooser does from the chosen one. */
  launchAt(c: Craft, site: string): unknown;
  /** Away from the map, if that is where it was asked from. */
  leaveMap(): void;
  /** A flight is there to be seen, and nothing else is being waited for. */
  playing(): boolean;
  /**
   * The flight as it is, moved at once, `later` s of the world's time on. ready: awaited once it is saved, right before the
   * move (false: it doesn't move). who: someone outside goes alone, and the ship stays.
   */
  jump(
    to: (t: number) => InOrbit | OnGround,
    later: number,
    ready: () => Promise<boolean>,
    who?: string,
  ): Promise<void>;
}

/**
 * This ship (or this person) has just been put here, not flown here: it beams in. No id: the ship flown; else a
 * vessel's, one's own or another's, or somebody outside. The online put-back and the hit rollback are to call it too.
 */
export function beamHere(id?: string) {
  arrive(id ?? "", () => {
    if (id === undefined || id === live.active?.id)
      return rocket.group.visible
        ? { view: rocket.group, person: false }
        : null;
    const figure = crewView.figure(id);
    // (in a headset one's own isn't drawn: the stars still are)
    if (figure)
      return figure.visible || id === crewView.worn
        ? { view: figure, person: true }
        : null;
    const view = fleet.viewOf(id) ?? othersFleet.viewOf(id);
    return view && { view, person: false };
  });
}

/** Beams in the ship `go` put somewhere. Refused, it has put none: the ship flown is the one it was, or there is none. */
async function moved(go: () => unknown) {
  const was = live.active?.id;
  await go();
  if (live.active && live.active.id !== was) beamHere();
}

/** Everywhere for now, the online world too, for trying things out there. Paid for like a launch. */
export const canPlace = () => true;

const ships = (h: PlaceHooks) =>
  [
    ...Object.values(h.saved()),
    ...stockFor(earns(live.world)).map((s) => s.craft),
  ].filter((c) => !missingParts(c).length);
/** Those in orbit now, to go next to; with the player's bases, and the spot chosen on the map. */
const choices = (here?: Choices["here"]): Choices => ({
  near: live.all.filter(
    (v) => (v === live.active && snap ? snap : v.state).mode === "rails",
  ),
  bases: ownSites(),
  here,
});
/** Where the ships on a world's ground are, planet-fixed, unit. */
export const groundTaken = (body: number, but?: string): Vec3[] =>
  live.all.flatMap((v) => {
    if (v.id === but || live.clearable(v)) return [];
    const now = v === live.active ? snap : null;
    const s = now ?? v.state;
    if (s.mode !== "landed" || s.body !== body) return [];
    const pf = now ? atBody(BODIES[body], now.t, now.r) : v.state.pf;
    return pf ? [norm(pf)] : [];
  });
/** Asks which ship and where, and puts it there. first: the ship to begin with; here: the spot on the map. */
export async function placeShip(
  h: PlaceHooks,
  first?: string,
  here?: Choices["here"],
) {
  // In a world of one's own, a ship of the game's opens on the world it is best placed round.
  const at = earns(live.world)
    ? undefined
    : stockFor(false).find((s) => s.craft.name === first)?.placeAt;
  const got = await askPlace(ships(h), first, choices(here), at);
  if (got) await putIt(h, got);
}
/** This ship straight round that world. */
export const putInOrbit = (
  h: PlaceHooks,
  craft: Craft,
  place: { body: number; km: number },
) => putIt(h, { craft, place });
/**
 * The one place a world is readied before anything is moved to it: what is slow is done before, the move follows at once.
 * False: it can't be, that is said, and nothing moves.
 */
async function readied(h: PlaceHooks, body: number) {
  // (From the builder a flight begins, with a loading screen of its own.)
  if (appMode !== "flight" || !snap) return true;
  // (Just after the page has loaded, models may still be coming: the move waits for them.)
  for (let n = 0; n < 600 && !isBuilt(body) && !h.playing(); n++)
    await new Promise((ok) => setTimeout(ok, 100));
  try {
    await readyWorld(body);
    return true;
  } catch (e) {
    const why = (e as Error).message;
    if (vr?.on) vrStep("teleport refused", why);
    else console.info("Teleport refused:", why);
    h.showMsg(why);
    return false;
  }
}
/** The world a place is on or about. */
function bodyOf(place: Place) {
  if ("ground" in place) return place.ground;
  if ("body" in place) return place.body;
  if ("site" in place) return siteById(place.site).body;
  return live.idle.get(place.beside)?.v.state.body;
}
/** later: s of the world's time that go by first. */
async function putIt(h: PlaceHooks, { place, craft }: Placed, later = 0) {
  // At a base it is a launch from there, with all that goes with one.
  if ("site" in place) {
    if (!(await readied(h, bodyOf(place)!))) return;
    h.leaveMap();
    return void (await moved(() => h.launchAt(craft, place.site)));
  }
  await h.alone(async () => {
    const t = live.world.t;
    // Looked for first: with nowhere to put it, the flight goes on as it was.
    const d =
      "ground" in place
        ? (place.at ?? groundSpot(place.ground, t, groundTaken(place.ground)))
        : null;
    if ("ground" in place && !d)
      return h.showMsg(`No flat ground found on ${BODIES[place.ground].name}`);
    // (The ship flown now stays: what would come back for it doesn't count.)
    const cant = earning.on
      ? earning.needs(craft, undefined, earning.program.now).say
      : [];
    if (cant.length)
      return h.showMsg(`${craft.name} can't be placed. ${cant.join(". ")}`);
    if (later && !live.quietUntil(live.world.t + later))
      return h.showMsg(QUIET);
    const body = bodyOf(place);
    if (body !== undefined && !(await readied(h, body))) return;
    h.leaveMap();
    if (!(await h.letGo())) return;
    h.noFlight();
    live.world.t += later;
    await h.look();
    const begin = (start: StartAt) =>
      moved(() => h.begin(craft, start, live.world.site));
    if ("ground" in place) clearDebrisAt(place.ground, d!);
    if ("ground" in place)
      return void (await begin({ body: place.ground, ground: d! }));
    if (!("beside" in place))
      return void (await begin(
        roundWorld(place.body, place.km, live.world.t, place.polar),
      ));
    const other = live.idle.get(place.beside);
    if (!other) return h.showMsg("That ship is gone");
    await begin(nextTo(live.pose(other, live.world.t)));
  });
}

const QUIET = "Waiting isn't possible: another ship needs you before then";
/** What the settings' Development has been set to. who: "eva", "ship" or "=" and a new ship's name. */
interface Pick {
  who: string;
  body: number;
  where: string;
  later: number;
}
const LATER: [number, string][] = [
  [0, "Now"],
  [3600, "In 1 hour"],
  [6 * 3600, "In 6 hours"],
  [86_400, "In 1 day"],
  [30 * 86_400, "In 30 days"],
];
/** The ship being flown, if it can be moved: not from the builder, not a wreck, and not somebody else's. */
const flown = () =>
  appMode === "flight" &&
  snap &&
  snap.mode !== "destroyed" &&
  live.active &&
  !live.active.guest
    ? live.active
    : null;
/** Where the player is now. */
const bodyNow = () =>
  (evaId
    ? snap?.crew.out.find((o) => o.id === evaId)?.body
    : flown() && snap?.body) ?? HOME.body;

/** Who can be moved: the player as they are now, or a new ship of the chooser's. */
function whos(h: PlaceHooks): [string, string][] {
  const now: [string, string][] = !flown()
    ? []
    : evaId
      ? [["eva", "You, on EVA"]]
      : [["ship", "This ship"]];
  return [
    ...now,
    ...ships(h).map((c): [string, string] => [`=${c.name}`, c.name]),
  ];
}
const craftOf = (h: PlaceHooks, who: string) =>
  who === "ship"
    ? flown() && live.craftOf(flown()!)
    : ships(h).find((c) => `=${c.name}` === who);
/** Where on or about that world they can be put. craft: theirs, or null: somebody on foot. */
function wheresAt(who: string, craft: Craft | null, body: number) {
  const B = BODIES[body];
  const { up, down } = craft ? goes(craft) : { up: true, down: true };
  const fresh = who.startsWith("=");
  const of: [string, string][] = [];
  if (up)
    of.push(
      ["near", "Near orbit"],
      ["far", "Far orbit"],
      ["polar", "Polar orbit"],
    );
  if (down && !B.star && hasGround(body)) {
    of.push(
      ["np", "North Pole"],
      ["sp", "South Pole"],
      ["beach", "Equator beach"],
    );
    if (fresh)
      for (const s of ownSites())
        if (siteById(s.id).body === body) of.push([`#${s.id}`, `At ${s.name}`]);
  }
  if (up && who !== "eva")
    for (const n of choices().near) {
      const other = live.idle.get(n.id);
      if (other?.v.state.body === body)
        of.push([`@${n.id}`, `Next to ${n.name}`]);
    }
  return of;
}
/** Said under Where: what the equator has in place of a beach. */
function noBeach(body: number) {
  const B = BODIES[body];
  if (B.ocean) return "";
  const flat = shoreFound(body)?.kind === "flat" || !kindsMeet(B);
  return flat
    ? "No sea and only one kind of ground: flat ground on the equator"
    : "No sea: where two kinds of ground meet";
}
/** The spot on the ground a choice stands for, at world time t; null: there is none, and that is said. */
async function spotAt(
  h: PlaceHooks,
  where: string,
  body: number,
  t: number,
  but?: string,
) {
  const { name } = BODIES[body];
  if (where !== "beach") {
    const north = where === "np";
    const d = poleSpot(body, north, groundTaken(body, but));
    if (!d)
      h.showMsg(
        `No flat ground found at the ${north ? "North" : "South"} Pole of ${name}`,
      );
    return d;
  }
  const { spots } = await equatorSpots(body, kindsMeet(BODIES[body]));
  const d = sunniest(body, spots, t, groundTaken(body, but));
  if (!d) h.showMsg(`No flat ground found on ${name}`);
  return d;
}
/** Does what the settings' Development says. */
async function teleport(h: PlaceHooks, { who, body, where, later }: Pick) {
  const B = BODIES[body];
  const craft = craftOf(h, who);
  const km =
    where === "far"
      ? farKm(B)
      : where === "near" || where === "polar"
        ? heights(B).low
        : 0;
  const polar = where === "polar" ? (true as const) : undefined;
  const ground = ["np", "sp", "beach"].includes(where);
  const d = ground
    ? await spotAt(
        h,
        where,
        body,
        live.world.t + later,
        who === "ship" ? flown()?.id : undefined,
      )
    : null;
  if (ground && !d) return;
  if (who.startsWith("=")) {
    if (!craft) return;
    teleported();
    live.tally("placements");
    const place: Place = d
      ? { ground: body, at: d }
      : where.startsWith("@")
        ? { beside: where.slice(1) }
        : where.startsWith("#")
          ? { site: where.slice(1) }
          : { body, km, ...(polar && { polar }) };
    return putIt(h, { craft, place }, later);
  }
  await h.alone(async () => {
    const v = flown();
    if (!v || !snap) return;
    const eva = who === "eva" ? evaId : null;
    if (who === "eva") {
      if (!eva) return;
      if (snap.mode !== "landed" && snap.mode !== "rails")
        return h.showMsg("Land or reach orbit first");
    } else if (v.state.dock)
      return h.showMsg(`${v.name} is joined to another ship`);
    if (later && !live.quietUntil(live.world.t + later))
      return h.showMsg(QUIET);
    const other = where.startsWith("@") ? live.idle.get(where.slice(1)) : null;
    if (where.startsWith("@") && !other) return h.showMsg("That ship is gone");
    const to = (t: number): InOrbit | OnGround =>
      d
        ? { body, ground: d }
        : other
          ? nextTo(live.pose(other, t))
          : roundWorld(body, km, t, polar);
    h.leaveMap();
    if (d) clearDebrisAt(body, d);
    teleported();
    live.tally("placements");
    await h.jump(to, later, () => readied(h, body), eva ?? undefined);
  });
}

/**
 * The same and more, as the settings' Development tab: on the page and in a headset alike. shut: closes the menu.
 */
export function placeSettings(h: PlaceHooks, shut: () => void) {
  const G = "Development";
  const pick: Pick = { who: "", body: -1, where: "", later: 0 };
  let busy = false;
  const whoNow = () => {
    const all = whos(h);
    return all.some(([w]) => w === pick.who) ? pick.who : (all[0]?.[0] ?? "");
  };
  /** Where each world has room for them. */
  const rider = () => {
    const who = whoNow();
    const craft = who === "eva" ? null : craftOf(h, who);
    return (body: number) =>
      who === "eva" || craft ? wheresAt(who, craft ?? null, body) : [];
  };
  const bodies = () => {
    const at = rider();
    return worlds().filter((b) => at(b.id).length);
  };
  const bodyPicked = () => {
    const all = bodies();
    const want = pick.body < 0 ? bodyNow() : pick.body;
    return all.some((b) => b.id === want) ? want : (all[0]?.id ?? HOME.body);
  };
  const wheresNow = () => rider()(bodyPicked());
  const whereNow = () => {
    const all = wheresNow();
    return all.some(([w]) => w === pick.where)
      ? pick.where
      : (all[0]?.[0] ?? "");
  };
  // (never in the shared world, whose clock is everybody's; a base asks for its own time of day)
  const timed = () => !online?.playing() && !whereNow().startsWith("#");
  const rate = onOff("dev-rate", G, "Frame rate", frameRate.on, frameRate.set);
  return (): Setting[] => {
    if (!canPlace()) return [rate];
    const long = true as const;
    return [
      rate,
      {
        ...choice(
          "dev-who",
          G,
          "Who",
          () => whos(h),
          whoNow,
          (w) => {
            pick.who = w;
          },
        ),
        long,
      },
      {
        ...choice(
          "dev-body",
          G,
          "Body",
          () => bodies().map((b): [number, string] => [b.id, b.name]),
          bodyPicked,
          (b) => {
            pick.body = b;
          },
        ),
        long,
      },
      {
        ...choice("dev-where", G, "Where", wheresNow, whereNow, (w) => {
          pick.where = w;
        }),
        long,
        told: true as const,
        note: () => (whereNow() === "beach" ? noBeach(bodyPicked()) : ""),
      },
      ...(timed()
        ? [
            {
              ...choice(
                "dev-when",
                G,
                "When",
                () => LATER,
                () => pick.later,
                (s) => {
                  pick.later = s;
                },
              ),
              long,
            },
          ]
        : []),
      {
        id: "dev-place",
        group: G,
        name: "Teleport",
        button: true,
        value: () => "",
        step: () => {
          const where = whereNow();
          if (busy || !where) return;
          const to = {
            who: whoNow(),
            body: bodyPicked(),
            where,
            later: timed() ? pick.later : 0,
          };
          shut();
          busy = true;
          void teleport(h, to).finally(() => {
            busy = false;
          });
        },
      },
    ];
  };
}
export const addPlaceSettings = (h: PlaceHooks, shut: () => void) =>
  addSettings(placeSettings(h, shut));
