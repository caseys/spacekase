/**
 * A ship put straight into orbit, in a world of one's own: the settings' Development, and the ship chooser for what
 * can't be launched. The dialog and the orbits are in src/ui/place.ts; main.ts hands in how a flight begins.
 */
import { live, snap } from "./ctx";
import {
  APART,
  askPlace,
  heights,
  nextTo,
  roundWorld,
  worlds,
  type Placed,
} from "../ui/place";
import { BODIES } from "../sim/bodies";
import { addSettings, choice, type Setting } from "../ui/quickSettings";
import { missingParts, type Craft } from "../vessel/craft";
import { stockFor } from "../vessel/stock";
import { earns } from "../progress/program";
import type { StartAt } from "../sim/protocol";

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
}

/** Everywhere for now, the online world too, for trying things out there. Paid for like a launch. */
export const canPlace = () => true;

/** Asks which ship and where, and puts it there. first: the ship to begin with. */
const ships = (h: PlaceHooks) =>
  [
    ...Object.values(h.saved()),
    ...stockFor(earns(live.world)).map((s) => s.craft),
  ].filter((c) => !missingParts(c).length);
/** Those in orbit now, to go next to. */
const near = () =>
  live.all.filter(
    (v) => (v === live.active && snap ? snap : v.state).mode === "rails",
  );
export async function placeShip(h: PlaceHooks, first?: string) {
  const got = await askPlace(ships(h), first, near());
  if (got) await putIt(h, got);
}
async function putIt(h: PlaceHooks, got: Placed) {
  await h.alone(async () => {
    if (!(await h.letGo())) return;
    h.noFlight();
    await h.look();
    const { place, craft } = got;
    const t = live.world.t;
    if (!("beside" in place)) {
      await h.begin(
        craft,
        roundWorld(place.body, place.km, t),
        live.world.site,
      );
      return;
    }
    const other = live.idle.get(place.beside);
    if (!other) return h.showMsg("That ship is gone");
    await h.begin(craft, nextTo(live.pose(other, t)), live.world.site);
  });
}

/**
 * The same, as the settings' Development tab: on the page and in a headset alike. shut: closes the menu.
 * Where is a world's number, or "@" and a ship's id.
 */
export function placeSettings(h: PlaceHooks, shut: () => void) {
  const G = "Development";
  const pick = { ship: "", where: "", km: 0 };
  const shipsNow = () => ships(h);
  const shipNow = () =>
    shipsNow().find((c) => c.name === pick.ship) ?? shipsNow()[0];
  const wheres = (): [string, string][] => [
    ...worlds().map((b): [string, string] => [`${b.id}`, `Round ${b.name}`]),
    ...near().map((v): [string, string] => [`@${v.id}`, `Next to ${v.name}`]),
  ];
  const whereNow = () =>
    wheres().some(([w]) => w === pick.where) ? pick.where : wheres()[0][0];
  const body = () => {
    const w = whereNow();
    return w.startsWith("@") ? null : BODIES[+w];
  };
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
        ...choice("dev-where", G, "Where", wheres, whereNow, (w) => {
          pick.where = w;
        }),
        long: true as const,
        note: () => (b ? "" : `${APART} m ahead of it, in the same orbit`),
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
          if (!craft) return;
          const w = whereNow();
          shut();
          void putIt(h, {
            craft,
            place: w.startsWith("@")
              ? { beside: w.slice(1) }
              : { body: +w, km: kmNow() },
          });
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
