/**
 * A ship put straight where it is wanted, in a world of one's own: the ship chooser, a spot on the map, and the
 * settings' Development. The dialog and the orbits are in src/ui/place.ts; main.ts hands in how a flight begins.
 */
import { earning, live, snap } from "./ctx";
import {
  APART,
  askPlace,
  heights,
  nextTo,
  orbitOf,
  placeOf,
  roundWorld,
  wheres,
  type Choices,
  type Placed,
} from "../ui/place";
import { BODIES } from "../sim/bodies";
import { addSettings, choice, type Setting } from "../ui/quickSettings";
import { missingParts, type Craft } from "../vessel/craft";
import { stockFor } from "../vessel/stock";
import { earns } from "../progress/program";
import type { StartAt } from "../sim/protocol";
import { atBody } from "../sim/axis";
import { norm, type Vec3 } from "../sim/vec";
import { groundSpot } from "../world/sites";
import { ownSites } from "./worldNow";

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
export const groundTaken = (body: number): Vec3[] =>
  live.all.flatMap((v) => {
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
async function putIt(h: PlaceHooks, { place, craft }: Placed) {
  // At a base it is a launch from there, with all that goes with one.
  if ("site" in place) {
    h.leaveMap();
    return void h.launchAt(craft, place.site);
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
    h.leaveMap();
    if (!(await h.letGo())) return;
    h.noFlight();
    await h.look();
    const begin = (start: StartAt) => h.begin(craft, start, live.world.site);
    if ("ground" in place)
      return void (await begin({ body: place.ground, ground: d! }));
    if (!("beside" in place))
      return void (await begin(roundWorld(place.body, place.km, live.world.t)));
    const other = live.idle.get(place.beside);
    if (!other) return h.showMsg("That ship is gone");
    await begin(nextTo(live.pose(other, live.world.t)));
  });
}

/**
 * The same, as the settings' Development tab: on the page and in a headset alike. shut: closes the menu.
 * Where is a choice of wheres().
 */
export function placeSettings(h: PlaceHooks, shut: () => void) {
  const G = "Development";
  const pick = { ship: "", where: "", km: 0 };
  const shipsNow = () => ships(h);
  const shipNow = () =>
    shipsNow().find((c) => c.name === pick.ship) ?? shipsNow()[0];
  const wheresNow = () => {
    const c = shipNow();
    return c ? wheres(c, choices()).flatMap(([, of]) => of) : [];
  };
  const whereNow = () =>
    wheresNow().some(([w]) => w === pick.where)
      ? pick.where
      : (wheresNow()[0]?.[0] ?? "");
  const body = () => orbitOf(whereNow());
  const kmNow = () => {
    const b = body();
    if (!b) return 0;
    const { low, high, usual } = heights(b);
    return pick.km >= low && pick.km <= high ? pick.km : usual;
  };
  return (): Setting[] => {
    if (!canPlace()) return [];
    const b = body();
    const range = b && heights(b);
    return [
      {
        ...choice(
          "dev-ship",
          G,
          "Ship",
          () => shipsNow().map((c): [string, string] => [c.name, c.name]),
          () => shipNow()?.name ?? "",
          (n) => {
            pick.ship = n;
          },
        ),
        long: true as const,
      },
      {
        ...choice("dev-where", G, "Where", wheresNow, whereNow, (w) => {
          pick.where = w;
        }),
        long: true as const,
        note: () =>
          whereNow().startsWith("@")
            ? `${APART} m ahead of it, in the same orbit`
            : "",
      },
      ...(range
        ? [
            {
              ...choice(
                "dev-km",
                G,
                "Height",
                () =>
                  kms(range).map((k): [number, string] => [
                    k,
                    `${k.toLocaleString("en")} km`,
                  ]),
                kmNow,
                (k) => {
                  pick.km = k;
                },
              ),
              long: true as const,
            },
          ]
        : []),
      {
        id: "dev-place",
        group: G,
        name: "Place it",
        button: true,
        value: () => "",
        step: () => {
          const craft = shipNow();
          const w = whereNow();
          if (!craft || !w) return;
          const place = placeOf(w, kmNow());
          shut();
          void putIt(h, { craft, place });
        },
      },
    ];
  };
}
/** Heights to choose from: the lowest, the usual, and 1, 2, 5 × 10ⁿ km between them and the highest. */
function kms({ low, high, usual }: ReturnType<typeof heights>) {
  const all = new Set([low, usual, high]);
  for (let n = 10; n < high; n *= 10)
    for (const k of [n, 2 * n, 5 * n]) if (k > low && k < high) all.add(k);
  return [...all].sort((a, b) => a - b);
}
export const addPlaceSettings = (h: PlaceHooks, shut: () => void) =>
  addSettings(placeSettings(h, shut));
