import { appMode, live, snap } from "./ctx";
import { ownSites, worldTime } from "./worldNow";
import { booksAt, groundOf } from "./othersView";
import { send } from "./simLink";
import { BODIES, sunAt } from "../sim/bodies";
import { atWorld } from "../sim/axis";
import { poseAt, type Track } from "../sim/idle";
import { acrossOf } from "../sim/power";
import { norm, scale } from "../sim/vec";
import { powerOfBase } from "../terrain/base";
import { SUN_AVG, balance } from "../world/colony";
import { dealBeams, reach, reachOver, type End } from "../world/beam";
import { over, type Powered } from "../world/grid";

// Power by beam, dealt out (world/beam.ts has what a beam is). Every couple of seconds, after the power at the bases
// (othersView.ts): who sends, who lacks, who sees whom. A base sends from its communications center what its buildings
// leave over; a ship from a part that can, switched on. What each gets goes into its own books, and it goes on by itself
// with that: ships nobody flies and bases with what a link is worth over their rounds, the ship flown with what it is
// worth this moment.

/** A communications center sends with a dish this wide, m, and so many W at most. */
const BASE_DISH = 10;
const BASE_SEND = 5e5;
/** The sun over a whole orbit, of what it gives in the open. */
const LIT = 0.6;
/** A sender keeps this share of what it could send for itself and for whoever is on its cables, and sends nothing with its battery under this. */
const KEEPS = 0.2;
const BASE_KEEPS = 0.5;
const LOW = 0.5;
/** What somebody lacks is asked for with this much over. */
const OVER = 1.2;
/** Links are looked at again after this long, s. */
const AGAIN = 6 * 3600;

const links = new Map<string, { e: number; t: number }>();
/** W the ship flown was last told of, and which ship that was. */
let told: { id: string; w: number } | null = null;

const periodOf = (track: Track | null) => {
  const p = track?.patches[track.patches.length - 1];
  return p?.el && p.el.e < 1
    ? 2 * Math.PI * Math.sqrt(p.el.a ** 3 / BODIES[p.body].mu)
    : Infinity;
};
const tens = (w: number) => Math.round(w / 10) * 10;
/** Not worth dealing out again: within a twentieth, and neither is nothing. */
const same = (a: number, b: number) =>
  !a === !b && Math.abs(a - b) <= Math.max(10, 0.05 * Math.abs(b));

/** on: the ships on a base's cables, and which base. */
export function shareBeams(on: ReadonlyMap<string, string>) {
  const t = worldTime();
  const ends: End[] = [];
  const bases = new Map<string, NonNullable<ReturnType<typeof booksAt>>>();
  for (const base of ownSites()) {
    const B = BODIES[base.body];
    const at = scale(norm(base.dir), B.radius);
    const ground = groundOf(base);
    const sun = SUN_AVG * Math.max(0, ground.sun);
    const raw = powerOfBase(base.built);
    const books = booksAt(base.id);
    // (as it stands by itself: without what beams bring or take)
    const b =
      books && balance(base.built, { ...books.stock, beam: undefined }, ground);
    const sends = !!base.built?.some((x) => x.kind === "comms");
    const takes = Math.hypot(acrossOf(raw.sun), sends ? BASE_DISH : 0);
    if (!takes) continue;
    if (books) bases.set(base.id, books);
    const spare = b
      ? b.left.steady + b.left.sun * sun
      : raw.steady + raw.sun * sun;
    ends.push({
      id: `base ${base.id}`,
      at: (x) => ({ body: base.body, r: atWorld(B, x, at) }),
      ground: true,
      round: 0,
      takes,
      dish: BASE_DISH,
      send: sends
        ? Math.min(BASE_SEND, (1 - BASE_KEEPS) * Math.max(0, spare))
        : 0,
      want: b ? OVER * Math.max(0, b.need - b.have) : 0,
      pool: base.id,
      mark: `${base.body} ${at.map(Math.round).join()}`,
    });
  }
  const flown = appMode === "flight" ? live.active : null;
  const idle = [...live.idle.values()].filter(
    (i) => !i.held && !i.v.auto && !i.v.state.dock && i.v !== flown,
  );
  for (const i of idle) {
    const s = i.v.state;
    const p = s.power;
    const beam = p?.load.beam;
    const landed = s.mode === "landed";
    if (!p || !beam || (!landed && !i.track)) continue;
    const pose = poseAt(s, i.track, t);
    const sun =
      (landed ? SUN_AVG : LIT) * sunAt(BODIES[pose.body], pose.r, t).strength;
    const has = over(s as Powered, sun);
    const pool = on.get(i.v.id);
    const last = i.track?.patches[i.track.patches.length - 1];
    ends.push({
      id: i.v.id,
      at: (x) => poseAt(s, i.track, x),
      ground: landed,
      round: landed ? 0 : periodOf(i.track),
      takes: beam.takes,
      dish: beam.dish ?? 0,
      // (on a base's cables it has its share of all there, and the base sends for it)
      send:
        pool || p.dead || p.charge < LOW * p.cap
          ? 0
          : Math.min(beam.send ?? 0, (1 - KEEPS) * Math.max(0, has)),
      want: pool ? 0 : OVER * Math.max(0, -has),
      ...(beam.relay && { relay: beam.relay }),
      pool,
      mark: landed
        ? `${s.body} ${s.pf!.map((x) => Math.round(x / 100)).join()}`
        : `${last?.body} ${last?.t0}`,
    });
  }
  const p = flown && !flown.guest ? snap?.power : null;
  if (p?.beams && snap) {
    const here = { body: snap.body, r: snap.r };
    const has = p.make - p.use - (p.beam ?? 0);
    const pool = on.get(flown!.id);
    ends.push({
      id: flown!.id,
      at: () => here,
      ground: snap.mode === "landed",
      round: Infinity,
      takes: p.beams.takes,
      dish: p.beams.dish ?? 0,
      send:
        pool || p.dead || p.level || p.charge < LOW * p.cap
          ? 0
          : Math.min(p.beams.send ?? 0, (1 - KEEPS) * Math.max(0, has)),
      want: pool ? 0 : OVER * Math.max(0, -has),
      ...(p.beams.relay && { relay: p.beams.relay }),
      pool,
    });
  }
  if (links.size > 2000) links.clear();
  const got = dealBeams(ends, (a, b) => {
    // (two that stand, or one that is flown: as it is this moment, which costs little)
    const round = Math.max(a.round, b.round);
    if (!(round > 0) || !Number.isFinite(round)) return reach(a, b, t);
    const key = [a.id, b.id, a.mark, b.mark, a.dish, b.takes].join("|");
    const was = links.get(key);
    if (was && t >= was.t && t < was.t + AGAIN) return was.e;
    const e = reachOver(a, b, t);
    links.set(key, { e, t });
    return e;
  });
  // (those left out above, docked since or flying themselves, have none any more)
  for (const i of live.idle.values()) {
    if (i.held || i.v === flown) continue;
    const w = tens(got.get(i.v.id) ?? 0);
    const had = i.v.state.power?.beam ?? 0;
    if (!same(had, w)) live.beamed(i, w, t);
  }
  for (const [id, books] of bases) {
    const w = Math.round((got.get(`base ${id}`) ?? 0) / 100) * 100;
    const had = books.stock.beam ?? 0;
    if (same(had, w)) continue;
    if (w) books.stock.beam = w;
    else delete books.stock.beam;
    live.keep();
  }
  // Books that no longer take or send a beam: the dish went, or the base did.
  for (const s of ownSites()) {
    const k = live.world.stock?.[s.id];
    if (k?.beam && !bases.has(s.id)) {
      booksAt(s.id);
      delete k.beam;
      live.keep();
    }
  }
  if (!flown) return void (told = null);
  const w = tens(got.get(flown.id) ?? 0);
  if (same(told?.id === flown.id ? told.w : (snap?.power?.beam ?? 0), w))
    return;
  send({ type: "beam", w });
  told = { id: flown.id, w };
}
