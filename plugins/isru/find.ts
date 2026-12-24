import type { ModCtx } from "../../src/plugins/api";
import { depositAt } from "./deposits";
import { Survey, type Found } from "./survey";

// Where the ground is best, of what is known of it: for whoever flies by orders (isru_find_ore).

type Place = [number, number, number];
/** How many are told, and how far apart they are, m (or a share of the world's radius, if that is less). */
const TOLD = 5;
const SPACED = 25_000;
const DEG = 180 / Math.PI;
const WAYS = [
  "north",
  "north-east",
  "east",
  "south-east",
  "south",
  "south-west",
  "west",
  "north-west",
];
/** Along the ground, radians. */
const angle = (a: Place, b: Place) =>
  2 *
  Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
function wayTo(a: Place, b: Place): string {
  const lon = (p: Place) => Math.atan2(-p[2], p[0]);
  const turn = lon(b) - lon(a);
  const ca = Math.hypot(a[0], a[2]);
  const cb = Math.hypot(b[0], b[2]);
  const h = Math.atan2(
    Math.sin(turn) * cb,
    ca * b[1] - a[1] * cb * Math.cos(turn),
  );
  return WAYS[(Math.round((h * DEG) / 45) + 8) % 8];
}
const coord = (x: number, plus: string, minus: string) =>
  `${Math.abs(x).toFixed(2)}° ${x < 0 ? minus : plus}`;
const HOW: Record<Found["how"], string> = {
  foot: "measured there, or by a lab",
  localizer: "localized",
  orbit: "seen from orbit, so only roughly",
};

export function findOre(
  map: Survey,
  ctx: ModCtx,
  world: string | undefined,
  within: number | undefined,
): string {
  const me = ctx.world.ships.find((s) => s.flying);
  const at = me?.over(ctx.clock.time);
  const body = world
    ? ctx.world.bodies.find((b) => b.name.toLowerCase() === world.toLowerCase())
    : ctx.world.bodies.find((b) => b.id === (at?.body ?? -1));
  if (!body)
    throw new Error(
      world
        ? `There is no world called "${world}"`
        : 'No ship is being flown: say which "body"',
    );
  const here = at?.body === body.id ? at.place : null;
  if (within !== undefined && !here)
    throw new Error(
      `"within_km" is from the ship, and it isn't at ${body.name}`,
    );
  const far = (p: Place) => (here ? angle(here, p) * body.radius : 0);
  const known = map
    .places(body)
    .filter((f) => within === undefined || far(f.place) <= within * 1000)
    .sort((a, b) => b.rich - a.rich);
  if (!known.length)
    return map.share(body.id) > 0 && within !== undefined
      ? `Nothing is known of the ground within ${within} km`
      : `Nothing is known of the ground of ${body.name} yet. A ship with an Orbital ore scanner in an orbit over the poles finds out`;
  const apart = Math.min(SPACED / body.radius, 0.15);
  const told: Found[] = [];
  const lines: string[] = [];
  for (const f of known) {
    if (told.length >= TOLD) break;
    if (told.some((x) => angle(x.place, f.place) < apart)) continue;
    const ground = ctx.ground(body.id, f.place);
    if (ground.water) continue;
    told.push(f);
    const [x, y, z] = f.place;
    const share = (v: number) =>
      f.how === "foot" ? Math.round(v * 100) : Math.round(v * 20) * 5;
    lines.push(
      [
        `${share(f.rich)}% ore, ${share(f.fuel)}% of it fuel (${HOW[f.how]})`,
        `latitude ${coord(Math.asin(y) * DEG, "north", "south")}, longitude ${coord(Math.atan2(-z, x) * DEG, "east", "west")}`,
        `ground ${Math.round(ground.height)} m high, slope ${Math.round(ground.slope)}°`,
        ...(here
          ? [
              `${Math.round(far(f.place) / 1000)} km ${wayTo(here, f.place)} of the ship`,
            ]
          : []),
      ].join("; "),
    );
  }
  const share = Math.round(map.share(body.id) * 100);
  return [
    `${body.name}, ${share}% scanned from orbit. The best ground known${within === undefined ? "" : ` within ${within} km`}:`,
    ...(lines.length ? lines : ["only sea"]),
  ].join("\n");
}

interface At {
  place: Place;
  rich: number;
  fuel: number;
}
/**
 * What samples from these places say. Of two or more, side by side: the ground round the newest, as far as the furthest other
 * is (20 to 100 km), and where in it the most ore is, and the most ice. wet: is it under water there?
 */
export function lookNear(
  body: { id: number; name: string; radius: number },
  places: readonly (readonly [number, number, number])[],
  wet: (p: Place) => boolean,
): { here: At[]; ore: At | null; ice: At | null } {
  const R = body.radius;
  const at = ([x, y, z]: readonly number[]): At => {
    const l = Math.hypot(x, y, z);
    const place: Place = [x / l, y / l, z / l];
    return { place, ...depositAt(body, place, R) };
  };
  const here = places.map(at);
  const c = here[here.length - 1]?.place;
  if (here.length < 2) return { here, ore: null, ice: null };
  const reach = Math.max(
    Math.min(20_000, R / 3),
    Math.min(100_000, Math.max(...here.map((x) => angle(x.place, c) * R))),
  );
  const STEPS = 40; // each way
  const k = reach / STEPS / R;
  const flat = Math.hypot(c[0], c[2]);
  const east = flat > 0 ? [c[2] / flat, 0, -c[0] / flat] : [1, 0, 0];
  const north = [
    c[1] * east[2] - c[2] * east[1],
    c[2] * east[0] - c[0] * east[2],
    c[0] * east[1] - c[1] * east[0],
  ];
  const all: At[] = [];
  for (let i = -STEPS; i <= STEPS; i++)
    for (let j = -STEPS; j <= STEPS; j++)
      if (i * i + j * j <= STEPS * STEPS)
        all.push(at(c.map((v, a) => v + (north[a] * i + east[a] * j) * k)));
  const most = (by: (x: At) => number) =>
    all
      .filter((x) => by(x) >= 0.01)
      .sort((a, b) => by(b) - by(a))
      .find((x) => !wet(x.place)) ?? null;
  return { here, ore: most((x) => x.rich), ice: most((x) => x.rich * x.fuel) };
}
