import { BODIES } from "../sim/bodies";
import type { Flag } from "../render/crewView";
import type { Far } from "./routes";
import type { Stock } from "./stock";
import type { Vessel, World, WorldSite } from "./store";

/**
 * aside.ts: what stands at a world that isn't there, as its mod is off or gone. It stays in the save and in all that is made
 * of it (file, backup, checkpoint), out of the game, and is back once the mod is. Ships are told apart as they are read
 * (live.ts); the rest is kept in World.away.
 */
export interface Away {
  sites?: WorldSite[];
  stock?: Record<string, Stock>;
  flags?: Flag[];
  routes?: Far[];
  /** The ship that was being flown, if it is there: with its checkpoints and what was planned, as long as nothing else is flown. */
  flight?: Pick<World, "active" | "revert" | "t">;
}
export const isThere = (body: unknown) =>
  typeof body === "number" && !!BODIES[body];

/** [those that pass, the others] */
function split<T>(l: readonly T[], ok: (x: T) => boolean): [T[], T[]] {
  const yes: T[] = [];
  const no: T[] = [];
  for (const x of l) (ok(x) ? yes : no).push(x);
  return [yes, no];
}
const listed = <T>(...l: (T[] | undefined)[]): T[] =>
  l.flatMap((x) => (Array.isArray(x) ? x : []));

/** A world as read, with what is at missing worlds put aside, and back what was aside and isn't missing now. */
export function sortAway(w: World): World {
  const was: Away = w.away && typeof w.away === "object" ? w.away : {};
  // (What isn't even a number is left for whoever checks these lists to throw out.)
  const known = (x: { body?: unknown } | null | undefined) =>
    !Number.isInteger(x?.body) || isThere(x?.body);
  const [sites, farSites] = split(listed(w.sites, was.sites), known);
  const [flags, farFlags] = split(listed(w.flags, was.flags), known);
  const off = new Set(farSites.map((s) => s.id));
  const [routes, farRoutes] = split(
    listed(w.routes, was.routes),
    (r) => !off.has(r?.from) && !off.has(r?.to),
  );
  const allStock = { ...was.stock, ...w.stock };
  const stock = Object.fromEntries(
    Object.entries(allStock).filter(([id]) => !off.has(id)),
  );
  const farStock = Object.fromEntries(
    Object.entries(allStock).filter(([id]) => off.has(id)),
  );
  const { away: _, ...rest } = w;
  const away: Away = {
    ...(farSites.length && { sites: farSites }),
    ...(Object.keys(farStock).length && { stock: farStock }),
    ...(farFlags.length && { flags: farFlags }),
    ...(farRoutes.length && { routes: farRoutes }),
    ...(was.flight && { flight: was.flight }),
  };
  return {
    ...rest,
    sites,
    flags,
    ...((!!w.routes || routes.length > 0) && { routes }),
    ...((!!w.stock || Object.keys(stock).length > 0) && { stock }),
    ...(Object.keys(away).length && { away }),
  };
}

/** Is this ship at a world that isn't there, or on its way by itself to a site there? */
export function isAway(v: Vessel, w: World): boolean {
  const { state } = v;
  if (!isThere(state.body)) return true;
  if (state.crew?.out.some((o) => !isThere(o.body))) return true;
  const sites = new Set(w.away?.sites?.map((s) => s.id));
  if (!sites.size) return false;
  return [v.auto?.route, v.ferry?.out, v.ferry?.back].some((id) => {
    if (!id) return false;
    // A hop's id is its two sites (routes.ts); another route is in the list.
    const r = w.away?.routes?.find((x) => x.id === id);
    return (r ? [r.from, r.to] : id.split(">")).some((s) => sites.has(s));
  });
}

/** The ship last flown is there, or is back: its flight is put aside with it, and taken up again if nothing has been flown since. */
export function sortFlight(w: World, vessels: readonly Vessel[]) {
  const ship = (id: string | null) => vessels.find((v) => v.id === id);
  const kept = w.away?.flight;
  if (kept && !w.active && !w.revert && kept.t === w.t) {
    const v = ship(kept.active);
    if (v && !isAway(v, w)) Object.assign(w, kept);
  }
  const v = ship(w.active);
  if (v && isAway(v, w)) {
    const { active, revert, t } = w;
    w.away = { ...w.away, flight: { active, revert, t } };
    w.active = w.revert = null;
  } else if (w.active && w.away?.flight) {
    delete w.away.flight;
  }
  const placed = w.revert?.placed ?? w.revert?.placedOn;
  if (placed && !isThere(placed.body)) w.revert = null;
  for (const s of vessels) {
    const p = s.plan;
    if (
      p?.nodes.some((n) => n.post && !isThere(n.post.body)) ||
      (p && p.target !== null && !isThere(p.target))
    )
      delete s.plan;
  }
}
/** The numbers of missing worlds that something is at: whose mod the save still needs. */
export const missing = (w: World, vessels: readonly Vessel[]) =>
  new Set(
    [
      ...listed(w.sites, w.away?.sites),
      ...listed(w.flags, w.away?.flags),
      ...vessels.flatMap((v) => [v.state, ...(v.state.crew?.out ?? [])]),
    ]
      .map((x) => x.body)
      .filter((b) => !isThere(b)),
  );
