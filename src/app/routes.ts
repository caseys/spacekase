/** Automated flights (world/routes.ts): flying a recorded trip again, supply runs by the clock, and the list of them. */
import { type FlightSave, type Snapshot } from "../sim/protocol";
import { marksOf, type Vessel, newId } from "../world/store";
import {
  snap,
  appMode,
  changing,
  earning,
  live,
  others,
  simGen,
  browsing,
  started,
  BY_BASE,
} from "./ctx";
import { online } from "./online";
import {
  shipWorld,
  takesMaterial,
  bringTo,
  booksAt,
  balanceAt,
} from "./othersView";
import { ask, list, type Row } from "../ui/worlds";
import { onSimEvent } from "../sim/events";
import { siteById, HOME, type Placed } from "../terrain/sites";
import { BODIES } from "../sim/bodies";
import { showMsg, tellDepots } from "./simLink";
import { len, dot, norm, sub } from "../sim/vec";
import { askPredictor } from "./targeting";
import { MATERIAL, left, fuelOf, peopleOf, pump } from "../world/stock";
import { fmtKg } from "../vessel/resources";
import { atBody } from "../sim/axis";
import { fmtDist, fmtTime } from "../ui/hud";
import { carryOn } from "../sim/idle";
import {
  type Auto,
  type Route,
  type Hop,
  hopOf,
  type AutoPlan,
  Recorder,
  type Far,
  safety,
  hopTo,
  freeSpots,
  type Ferry,
  type Run,
  spareOf,
  strayed,
} from "../world/routes";
import { MAX_HEIGHT } from "../terrain/height";
import { attachedAt } from "../vessel/craft";
import { rcsCap } from "../vessel/dock";
import { partDef } from "../vessel/catalog";
import { aboard } from "./ownShips";
import { standsAt } from "./launching";
import { barText } from "./builderMap";
import { look } from "./openWorld";
import { saveOf, worldTime, ownSites } from "./worldNow";

/** Where trips can be flown again by themselves: in worlds of one's own, for now. */
export function flyAgain() {
  return !online?.playing() && !earning.on;
}
export function routeOf(a: Auto): Route | undefined {
  return routeById(a.route);
}
const routeById = (id: string): Route | undefined =>
  hopAt(id) ?? live.world.routes?.find((r) => r.id === id);

/** A hop between two sites that are both still there. */
const hopAt = (id: string): Hop | undefined => {
  const h = hopOf(id);
  const has = (x: string) => live.world.sites.some((s) => s.id === x);
  return h && has(h.from) && has(h.to) ? h : undefined;
};
const MOST_ROUTES = 12;
export function dropRoutes(gone: string[]) {
  if (live.world.routes) {
    live.world.routes = live.world.routes.filter(
      (r) => !gone.includes(r.from) && !gone.includes(r.to),
    );
  }
  const aside = live.world.away?.routes; // of a mod that is off: still wished for
  for (const id of Object.keys(live.world.runs ?? {})) {
    const h = hopOf(id);
    if (
      h
        ? gone.includes(h.from) || gone.includes(h.to)
        : !routeById(id) && !aside?.some((r) => r.id === id)
    )
      delete live.world.runs![id];
  }
}
export async function autoPlan(
  auto: Auto,
  v: Vessel,
): Promise<AutoPlan | string> {
  const route = routeOf(auto);
  return route
    ? askPredictor<AutoPlan | string>({
        kind: "auto",
        route,
        auto,
        ...(route.hop && { craft: live.craftOf(v) }),
      })
    : "That trip is no longer known";
}
let recorder!: Recorder;
let recOf = "";

/** Notes the trip of the ship being flown, so that it can be flown again by itself. */
export function record(s: Snapshot) {
  const v = live?.active;
  if (!v || browsing || appMode !== "flight" || changing || !flyAgain()) return;
  if (recOf !== `${v.id} ${simGen}`) {
    recOf = `${v.id} ${simGen}`;
    recorder.forget();
  }
  const B = BODIES[s.body];
  const R = len(s.r);
  const d = norm(atBody(B, s.t, s.r));
  const on =
    B.id === HOME.body && R < B.radius + MAX_HEIGHT[B.id] + 200
      ? ownSites().find(
          (x) =>
            x.body === B.id &&
            len(sub(norm(x.dir), d)) * B.radius < 60 &&
            R - B.radius - x.height < 40,
        )
      : undefined;
  void recorder.feed(s, v.rec, on?.id ?? null, (rec, down) => {
    if (live.active !== v) return;
    live.noted(v, rec);
    if (down) void tripDone();
  });
}

/** At rest somewhere else: if one of one's own sites is there, the way to it is known now. */
export async function tripDone() {
  const v = live.active;
  const rec = v?.rec;
  const end = rec?.end;
  if (!v || !end || !flyAgain()) return;
  const R = BODIES[end.body].radius;
  const d = norm(end.pf!);
  const to = ownSites()
    .filter((s) => s.body === end.body)
    .map((s) => ({ s, m: len(sub(norm(s.dir), d)) * R }))
    .filter((x) => x.m < 3000)
    .sort((a, b) => a.m - b.m)[0]?.s;
  if (!to || !ownSites().some((s) => s.id === rec.from)) return;
  if (end.body === rec.body || rec.body !== HOME.body)
    return live.noted(v, undefined); // only up and down, or home again
  const got = await askPredictor<Far | string>({
    kind: "prove",
    rec: rec,
    to: to.id,
    craft: live.craftOf(v)!,
    ship: v.name.replace(/ \d+$/, ""),
    route: newId(),
  });
  if (live.active !== v || v.rec !== rec) return;
  live.noted(v, undefined);
  const way = `from ${siteById(rec.from).name} to ${to.name}`;
  if (typeof got === "string")
    return showMsg(`This trip can't be flown again by itself. ${got}`);
  const all = live.world.routes ?? [];
  const same = all.find(
    (r) =>
      r.from === got.from &&
      r.to === got.to &&
      JSON.stringify(r.craft.parts.map((p) => [p.part, p.pos])) ===
        JSON.stringify(got.craft.parts.map((p) => [p.part, p.pos])),
  );
  if (same && same.spare >= got.spare) return;
  if (same) {
    got.sent = same.sent;
    if (!live.all.some((x) => inUse(x, same.id))) {
      got.id = same.id;
      got.t = same.t;
    }
  } // one under way goes on as it was
  const now = all.filter((r) => r.id !== got.id);
  const idle = now.filter((r) => !wanted(r.id) && !live.world.runs?.[r.id]);
  const gone = new Set(
    idle.slice(0, Math.max(0, now.length + 1 - MOST_ROUTES)),
  );
  live.world.routes = [...now.filter((r) => !gone.has(r)), got]; // the oldest go, but none that a ship is on, or was at a checkpoint
  live.keep();
  showMsg(
    same
      ? `${got.ship} now flies ${way} with more to spare`
      : `${got.ship} can now fly ${way} by itself`,
  );
}

/** Is this ship on that route, or going to be again? */
export function inUse(v: Vessel, route: string) {
  return (
    v.auto?.route === route || v.ferry?.out === route || v.ferry?.back === route
  );
}

/** The same, or one was when the flight under way can still go back to. */
const wanted = (route: string) =>
  [
    ...live.all,
    ...marksOf(live.world.revert).flatMap((m) => m.vessels),
    ...(live.world.revert?.launch.vessels ?? []),
  ].some((v) => inUse(v, route));
export function flightList() {
  const all = live.world.routes ?? [];
  const runs = live.world.runs ?? {};
  const standingHops = hops();
  // Wishes and ships on their way for hops no standing ship has a row for.
  const others = new Set(
    [
      ...Object.keys(runs),
      ...live.all.flatMap((v) => (v.auto ? [v.auto.route] : [])),
    ].filter((id) => hopAt(id) && !standingHops.some((h) => h.id === id)),
  );
  list(
    "Supply runs",
    "None yet. A ship at one of your bases on a moon can fly to another there by itself. To go to a moon by itself, it first has to be flown there once: from one of your sites, into orbit there, and down standing at a base.",
    [
      ...baseRows(),
      ...standingHops.map((h) => h.row),
      ...all.map((r): Row => {
        const under = live.all.filter((v) => inUse(v, r.id)).length;
        const cargo = r.end.stores?.[MATERIAL] ?? 0;
        return {
          title: `${name(r.from)} to ${name(r.to)}`,
          sub: says(
            r,
            `${r.ship} · ${safety(r.spare)}${cargo >= 1 ? ` · carries ${fmtKg(cargo)} of material` : ""}`,
          ),
          acts: [
            { label: "Send", act: () => void sendFlight(r) },
            { label: "Repeat", act: () => void pickRepeat(r) },
            {
              label: "Forget",
              off: under
                ? "One is on its way"
                : wanted(r.id)
                  ? "One was on its way at a checkpoint you can go back to"
                  : undefined,
              act: () => {
                live.world.routes = all.filter((x) => x !== r);
                forget(r.id);
                flightList();
              },
            },
          ],
        };
      }),
      ...[...others].map((id): Row => {
        const r = hopAt(id)!;
        const ship = live.all.find(
          (v) => v.id === (runs[id]?.ship ?? "") || v.auto?.route === id,
        );
        return {
          title: `${name(r.from)} to ${name(r.to)}`,
          sub: says(r, ship?.name ?? ""),
          acts: runs[id] ? hopActs(r, runs[id].ship) : [],
        };
      }),
    ],
  );
}
const name = (id: string) =>
  live.world.sites.find((s) => s.id === id)?.name ?? "?";

/** Each base of one's own that works: what it has and makes. */
function baseRows(): Row[] {
  return ownSites().flatMap((s): Row[] => {
    const b = balanceAt(s.id);
    if (!b) return [];
    const have = left(live.world.stock?.[s.id], s.built);
    const people = peopleOf(live.world.stock?.[s.id]);
    const { material, propellant } = b.makes;
    return [
      {
        title: s.name,
        sub: [
          have >= 1 && `${fmtKg(have)} of material`,
          material >= 1 && `makes ${fmtKg(material)} of material an hour`,
          propellant >= 1 && `makes ${fmtKg(propellant)} of propellant an hour`,
          b.fuel >= 1 &&
            `${fmtKg(b.fuel)} of ${fmtKg(b.tank)} propellant in depot`,
          people > 0 && `${people} of ${b.homes} homes lived in`,
        ]
          .filter(Boolean)
          .join(" · "),
        acts: [],
      },
    ];
  });
}

/** What a run's row says: what it is, then what is wished of it, what is on the way and why it last didn't go. */
function says(r: Route, what: string): string {
  const run = live.world.runs?.[r.id];
  const under = live.all.filter((v) => v.auto?.route === r.id);
  const lands = under.flatMap((v) => live.idle.get(v.id)?.plan?.arrive ?? []);
  return [
    what,
    run &&
      r.hop &&
      (run.load ? `takes up to ${fmtKg(run.load)}` : "takes all it can"),
    run?.every &&
      `every ${run.every === DAY ? "day" : `${run.every / DAY} days`}, next in ${fmtTime(Math.max(0, (run.next ?? 0) - worldTime()))}`,
    run?.low && `when ${name(r.to)} has under ${fmtKg(run.low)}`,
    under.length && `${under.length} on the way`,
    lands.length &&
      `${under.length > 1 ? "the first " : ""}lands in ${fmtTime(Math.min(...lands) - worldTime())}`,
    run?.note,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Sets something of a route's run; with nothing left to wish for, it is forgotten. */
function wish(id: string, set: Run) {
  const runs = (live.world.runs ??= {});
  const run: Run = { ...runs[id], ...set };
  if (run.load || run.every || run.low) runs[id] = run;
  else delete runs[id];
  live.keep();
  void look(); // the clock may have to stop sooner, or no longer
}
function forget(id: string) {
  delete live.world.runs?.[id];
  live.keep();
  void look();
}
const hopActs = (r: Hop, ship: string | undefined): Row["acts"] => [
  { label: "Load", act: () => void pickLoad(r, ship) },
  { label: "Repeat", act: () => void pickRepeat(r, ship) },
  ...(live.world.runs?.[r.id]
    ? [
        {
          label: "Forget",
          act: () => {
            forget(r.id);
            flightList();
          },
        },
      ]
    : []),
];
async function pickLoad(r: Hop, ship: string | undefined) {
  const kg = [undefined, 1000, 3000, 10_000];
  const pick = await ask(
    "How much material should it take?",
    `From ${name(r.from)} to ${name(r.to)}, at most this much each time.`,
    ["All it can", "1 t", "3 t", "10 t", "Cancel"],
  );
  if (pick >= 0 && pick < kg.length) wish(r.id, { load: kg[pick], ship });
  flightList();
}
async function pickRepeat(r: Route, ship?: string) {
  const to = siteById(r.to);
  const days = [1, 3, 10];
  const low = brings(r) && takesMaterial(to);
  const pick = await ask(
    "When should it go by itself?",
    `From ${name(r.from)} to ${to.name}.`,
    [
      "Off",
      "Every day",
      "Every 3 days",
      "Every 10 days",
      ...(low ? ["When it runs low"] : []),
      "Cancel",
    ],
  );
  const off = {
    every: undefined,
    low: undefined,
    next: undefined,
    away: undefined,
  };
  const set = { ...off, note: undefined, ...(r.hop && { ship }) };
  if (pick === 0) wish(r.id, set);
  else if (pick >= 1 && pick <= days.length) {
    const every = days[pick - 1] * DAY;
    wish(r.id, { ...set, every, next: worldTime() + every });
  } else if (low && pick === days.length + 1) {
    const kg = [1000, 2000, 5000, 10_000];
    const k = await ask(
      "How low?",
      `It goes when ${to.name} has less material than this left, and none is on the way.`,
      ["1 t", "2 t", "5 t", "10 t", "Cancel"],
    );
    if (k >= 0 && k < kg.length) wish(r.id, { ...set, low: kg[k] });
  }
  flightList();
}

/** Why the ship that stands there can't be sent off now. */
const cannot = (v: Vessel) =>
  v === live.active || live.idle.get(v.id)?.held
    ? "You are flying it"
    : v.ferry
      ? "It goes to and fro"
      : !live.idle.get(v.id)?.craft
        ? "It has parts of a mod that isn't on"
        : v.state.crew?.out.length
          ? "Somebody is outside it"
          : undefined;

/** Every ship that stands at a base, and where else on that world it could go. */
function hops(): { id: string; row: Row }[] {
  return live.all
    .filter(
      (v) =>
        !v.auto &&
        v.state.mode === "landed" &&
        v.state.pf &&
        !BODIES[v.state.body].atmosphere,
    )
    .flatMap((v) => {
      const at = siteUnder(v);
      const off = cannot(v);
      return !at
        ? []
        : ownSites()
            .filter((s) => s.body === at.body && s.id !== at.id)
            .map((s) => {
              const r = hopTo(at.id, s.id);
              const by = live.world.runs?.[r.id]?.ship;
              const other =
                by !== v.id ? live.all.find((x) => x.id === by) : undefined;
              const far = fmtDist(
                Math.acos(Math.min(1, dot(norm(at.dir), norm(s.dir)))) *
                  BODIES[s.body].radius,
              );
              const row: Row = {
                title: `${at.name} to ${s.name}`,
                sub: says(
                  r,
                  `${v.name} · ${far}${other ? ` · the run is ${other.name}'s` : ""}`,
                ),
                acts: [
                  { label: "Send", off, act: () => void sendHop(v, r) },
                  ...hopActs(r, v.id),
                ],
              };
              return { id: r.id, row };
            });
    });
}

/** Where there is room to land at the end of it, for this ship if it is on its way already. */
export function roomAt(r: Route, me?: Vessel): [number, number][] {
  const to = siteById(r.to);
  const R = BODIES[to.body].radius;
  const now = appMode === "flight" && !browsing ? snap : null;
  const flown =
    now?.mode === "landed" && now.body === to.body
      ? [atBody(BODIES[now.body], now.t, now.r)]
      : []; // the one being flown may have driven on since it was noted
  return freeSpots(to, [
    ...[
      ...flown,
      ...live.all.flatMap((v) =>
        v !== me &&
        !(now && v === live.active) &&
        v.state.mode === "landed" &&
        v.state.body === to.body &&
        v.state.pf
          ? [v.state.pf]
          : [],
      ),
    ].map((p): [number, number] => {
      const d = norm(p);
      return [dot(d, to.north) * R, -dot(d, to.z) * R];
    }),
    ...standing([...others.idle.keys()], to, worldTime()),
    ...live.all
      .filter((v) => v !== me && v.auto && routeOf(v.auto)?.to === r.to)
      .map((v) => v.auto!.spot),
  ]);
}

/** Where those ships stand on the ground of a site's world, m north and east of its pad. */
export function standing(
  ids: string[],
  at: Placed,
  t: number,
): [number, number][] {
  const B = BODIES[at.body];
  return ids.flatMap((id): [number, number][] => {
    const o = shipWorld(id, t);
    if (!o || o.orbit || o.body !== at.body) return [];
    const u = norm(atBody(B, t, o.r0));
    return [[dot(u, at.north) * B.radius, -dot(u, at.z) * B.radius]];
  });
}
export const same2 = (a: [number, number], b: [number, number]) =>
  a[0] === b[0] && a[1] === b[1];
const stillFree = (r: Route, spot: [number, number]) =>
  roomAt(r).some((s) => same2(s, spot));

// Hops: the ship that stands there makes them (planHop).
/** The site of one's own it stands at. */
const siteUnder = (v: Vessel) => {
  const d = norm(v.state.pf!);
  const R = BODIES[v.state.body].radius;
  return ownSites()
    .filter(
      (s) => s.body === v.state.body && len(sub(norm(s.dir), d)) * R < BY_BASE,
    )
    .sort((a, b) => len(sub(norm(a.dir), d)) - len(sub(norm(b.dir), d)))[0];
};

/** The ship as it leaves: filled up where there is a fuel depot, and with that share of the material it has room for. */
function readied(
  v: Vessel,
  r: Hop,
  share: number,
): { own: FlightSave; kg: number; fuel: number } {
  const c = live.idle.get(v.id)!.craft!;
  const now = carryOn(v.state, null, worldTime());
  const from = live.world.sites.find((s) => s.id === r.from)!;
  const own = { ...now };
  const on = (i: number) =>
    attachedAt(c, c.parts[i].seg, now.stageIdx) && !now.lost.includes(i);
  let fuel = 0; // kg taken from the depot's books; at home it has no end
  if (from.built?.some((b) => b.kind === "depot")) {
    const full = now.prop.map((p, i) =>
      !attachedAt(c, c.pools[i].seg, now.stageIdx) ||
      c.engines.some((e) => e.pool === i && !e.throttleable)
        ? p
        : Math.max(p, c.pools[i].cap),
    );
    const rcs = Math.max(now.rcsProp, rcsCap(c, on));
    const want = full.reduce(
      (m, p, i) => m + p - now.prop[i],
      rcs - now.rcsProp,
    );
    const books = booksAt(from.id);
    const k = books && want > 0 ? Math.min(1, fuelOf(books.stock) / want) : 1;
    own.prop = full.map((p, i) => now.prop[i] + (p - now.prop[i]) * k);
    own.rcsProp = now.rcsProp + (rcs - now.rcsProp) * k;
    if (books) fuel = want * k;
    if (now.power)
      own.power = { ...now.power, charge: now.power.cap, dead: false };
  }
  const held = now.stores?.[MATERIAL] ?? 0;
  const room =
    c.parts.reduce(
      (m, p, i) => m + (on(i) ? (partDef(p.def).holds?.[MATERIAL] ?? 0) : 0),
      0,
    ) - held;
  const kg =
    share && takesMaterial(from)
      ? Math.floor(
          Math.max(
            0,
            Math.min(
              room,
              left(live.world.stock?.[from.id], from.built),
              live.world.runs?.[r.id]?.load ?? Infinity,
            ) * share,
          ),
        )
      : 0;
  if (kg) own.stores = { ...now.stores, [MATERIAL]: held + kg };
  return { own, kg, fuel };
}
interface Ready {
  auto: Auto;
  plan: AutoPlan;
  kg: number;
  fuel: number;
}

/** The hop as everything stands now, with all the material it can lift. A string says why there is none. */
async function planHop(
  v: Vessel,
  r: Hop,
  load: boolean,
): Promise<Ready | string> {
  const spot = roomAt(r)[0];
  if (!spot) return `There is no room left to land at ${siteById(r.to).name}`;
  let why = "";
  for (const share of load ? [1, 0.75, 0.5, 0.25, 0] : [0]) {
    const { own, kg, fuel } = readied(v, r, share);
    if (share && !kg) continue;
    const t0 = Math.max(
      worldTime() + 10,
      ...live.all
        .filter((x) => x.auto && routeOf(x.auto)?.from === r.from)
        .map((x) => x.auto!.t0 + 180),
    );
    const auto: Auto = { route: r.id, t0, spot, short: false, own };
    const plan = await autoPlan(auto, v);
    if (typeof plan !== "string") return { auto, plan, kg, fuel };
    why = plan;
    if (!live.idle.get(v.id)?.craft) break;
  }
  return why;
}

/** Off it goes, if nothing has changed since it was readied. Returns why not. */
async function setOff(
  v: Vessel,
  r: Hop,
  load: boolean,
  ferry?: Ferry,
  /** It only goes with material aboard. */ laden = !!ferry && load,
): Promise<string | null> {
  const was = v.state;
  const got = await planHop(v, r, load);
  if (typeof got === "string") return got;
  const { auto, plan, kg, fuel } = got;
  const from = live.world.sites.find((s) => s.id === r.from);
  if (laden && kg < 1) return "It can take nothing along";
  const books = from && fuel ? booksAt(from.id) : undefined;
  if (
    v.state !== was ||
    v.auto ||
    !stillFree(r, auto.spot) ||
    live.idle.get(v.id)?.v !== v ||
    live.idle.get(v.id)!.held ||
    !from ||
    !hopAt(r.id) ||
    kg > left(live.world.stock?.[from.id], from.built) + 1 ||
    (books && fuel > fuelOf(books.stock) + 1)
  ) {
    return "Something has changed meanwhile";
  }
  live.hop(v, plan, auto, ferry);
  if (kg) bringTo(from.id, -kg);
  if (books) {
    pump(books.stock, worldTime(), -fuel);
    const b = balanceAt(from.id); // the sim is told at once, not at the next round
    if (b)
      tellDepots({ [from.id]: { fuel: b.fuel, room: b.tank - b.fuel } }, true);
  }
  live.keep();
  void look();
  return null;
}
async function sendHop(v: Vessel, r: Hop) {
  const from = siteById(r.from);
  const to = siteById(r.to);
  const no = (say: string) =>
    void ask("It can't go now", say, ["OK"]).then(flightList);
  const got = await planHop(v, r, true);
  if (typeof got === "string") {
    const depot = from.built?.some((b) => b.kind === "depot");
    const books = depot ? booksAt(from.id) : undefined;
    return no(
      `${got}.${!got.includes("fuel") ? "" : !depot ? ` A fuel depot at ${from.name} would fill it up.` : books && fuelOf(books.stock) < 1 ? ` The depot at ${from.name} has no propellant.` : ""}`,
    );
  }
  const { plan, kg } = got;
  const held = v.state.stores?.[MATERIAL] ?? 0;
  const does: [string, () => Promise<string | null>][] = [
    [kg ? `Load ${fmtKg(kg)} and send` : "Send it", () => setOff(v, r, true)],
  ];
  if (kg) {
    does.push(
      [
        "Keep going until all is across",
        () => setOff(v, r, true, { out: r.id, back: hopTo(r.to, r.from).id }),
      ],
      [held > 0.5 ? "Send as it is" : "Send empty", () => setOff(v, r, false)],
    );
  }
  const pick = await ask(
    `Send ${v.name} to ${to.name}?`,
    `It lands in ${fmtTime(plan.arrive - worldTime())}, with ${aboard(v)}. ${safety(plan.spare!)}.`,
    [...does.map(([x]) => x), "Cancel"],
  );
  if (!does[pick]) return flightList();
  const not = await does[pick][1]();
  if (not) return no(`${not}.`);
  if (browsing) barText(`${v.name} leaves as soon as time goes on`);
  else showMsg(`${v.name} is on its way to ${to.name}`);
}
const going = new Set<string>();

/** A ship that goes to and fro has landed: on with it, until there is nothing more to take across. */
export async function goOn(v: Vessel) {
  const f = v.ferry;
  const i = live.idle.get(v.id);
  if (
    !f ||
    v.auto ||
    !i?.craft ||
    i.held ||
    v.state.mode !== "landed" ||
    going.has(v.id) ||
    !flyAgain()
  )
    return;
  going.add(v.id);
  try {
    const out = hopAt(f.out);
    const back = hopAt(f.back);
    const src = out && live.world.sites.find((s) => s.id === out.from);
    const here = siteUnder(v)?.id;
    const stop = (say: string) => {
      live.stay(v);
      showMsg(say);
      live.keep();
    };
    if (!out || !back || !src || (here !== out.from && here !== out.to)) {
      return stop(`${v.name} stays where it is: its trip is no longer known`);
    }
    const more = left(live.world.stock?.[src.id], src.built);
    if (more < 1)
      return stop(
        `All the material of ${src.name} is at ${siteById(out.to).name} now`,
      );
    const not = await setOff(
      v,
      here === out.from ? out : back,
      here === out.from,
      f,
    );
    if (not && v.ferry === f && !v.auto && live.idle.get(v.id)) {
      stop(
        `${v.name} waits at ${siteById(here).name}: ${not[0].toLowerCase()}${not.slice(1)}`,
      );
    }
  } finally {
    going.delete(v.id);
  }
}

interface Flight {
  auto: Auto;
  plan: AutoPlan;
  spare: number;
}
/** A flight from a little later on, as everything stands now. A string says why there is none. */
async function planFar(
  r: Far,
  wait: number,
  short = false,
): Promise<Flight | string> {
  const from = siteById(r.from);
  const to = siteById(r.to);
  const there = live.all.find((v) => standsAt(v, from, 60));
  const spot = roomAt(r)[0];
  if (there) return `${there.name} stands on the pad at ${from.name}.`;
  if (!spot) return `There is no room left to land at ${to.name}.`;
  const t0 = Math.max(
    worldTime() + wait,
    ...live.all
      .filter((v) => v.auto && routeOf(v.auto)?.from === r.from)
      .map((v) => v.auto!.t0 + 180),
  );
  const auto: Auto = { route: r.id, t0, spot, short };
  const p = await askPredictor<AutoPlan | string>({
    kind: "auto",
    route: r,
    auto,
  });
  if (typeof p === "string") return `${p}.`;
  const spare = spareOf(r, p);
  return spare < 0
    ? "The worlds stand so that it would run out of fuel."
    : { auto, plan: p, spare };
}

/** The same ship again, without anybody aboard, from the same pad. */
async function sendFlight(r: Far) {
  const no = (say: string) =>
    void ask("It can't go now", say, ["OK"]).then(flightList);
  const first = await planFar(r, 10);
  if (typeof first === "string") return no(first);
  if (
    (await ask(
      `Send ${r.ship} to ${siteById(r.to).name}?`,
      `It lands in ${fmtTime(first.plan.arrive - worldTime())}, with nobody aboard. ${safety(first.spare)}.`,
      ["Send it", "Cancel"],
    )) !== 0
  ) {
    return flightList();
  }
  const not = await launchFar(r, first);
  if (not) no(not);
}

/** Off it goes, planned as `first` or as it has to be by now. Returns why not. */
async function launchFar(r: Far, first: Flight): Promise<string | null> {
  const from = siteById(r.from);
  const to = siteById(r.to);
  // Time has gone on, and others may have landed or left: planned again until it still holds when it is done.
  const strays = strayed();
  let go = first;
  for (let k = 0; ; k++) {
    const short = go.spare < strays;
    if (live.world.routes?.includes(r) === false)
      return "That trip is no longer known.";
    if (
      go.auto.short === short &&
      go.auto.t0 > worldTime() &&
      stillFree(r, go.auto.spot) &&
      !live.all.some(
        (v) =>
          standsAt(v, from, 60) ||
          (v.auto &&
            routeOf(v.auto)?.from === r.from &&
            Math.abs(v.auto.t0 - go.auto.t0) < 180),
      )
    ) {
      break;
    }
    if (k > 5) return "Time runs too fast to plan it.";
    const next = await planFar(r, 10 * 6 ** k, short); // (under time warp it takes a longer run-up)
    if (typeof next === "string") return next;
    go = next;
  }
  r.sent++;
  const v = live.send(r.ship, r.craft, go.plan, go.auto);
  live.keep();
  void look();
  if (browsing) barText(`${v.name} leaves as soon as time goes on`);
  else showMsg(`${v.name} is on its way to ${to.name}`);
  return null;
}

// Supply runs: sent by the clock, with no questions asked.
const DAY = 86_400;
const RETRY = 6 * 3600; // s: between two tries of one that goes when the base runs low

/** Sends what a run asks for. Returns why it did not go. */
async function sendRun(r: Route, run: Run): Promise<string | null> {
  if (!r.hop) {
    const first = await planFar(r, 10);
    return typeof first === "string" ? first : launchFar(r, first);
  }
  const v = live.all.find((x) => x.id === run.ship);
  if (v?.auto) return `${v.name} is still on the way`;
  if (
    v?.state.mode !== "landed" ||
    !v.state.pf ||
    siteUnder(v)?.id !== r.from
  ) {
    return `${v?.name ?? "Its ship"} no longer stands at ${name(r.from)}`;
  }
  return cannot(v) ?? setOff(v, r, true, undefined, true);
}

/** Has it material to bring? A trip recorded with empty crates has none, however often it is flown. */
const brings = (r: Route) => !!r.hop || (r.end.stores?.[MATERIAL] ?? 0) >= 1;

/** Does the base it goes to want it, with none on the way? */
function runsLow(r: Route, low: number) {
  const to = siteById(r.to);
  if (
    !brings(r) ||
    !takesMaterial(to) ||
    live.all.some((v) => v.auto?.route === r.id)
  )
    return false;
  booksAt(to.id);
  return left(live.world.stock?.[to.id], to.built) < low;
}

let clocking = false;
/** Every run that is due. The clock waits at `next` until that has moved on (live.ts). */
async function sendDue() {
  const runs = live?.world.runs;
  if (clocking || !runs || !started || changing || !flyAgain()) return;
  clocking = true;
  let moved = false;
  const tried = async (r: Route, run: Run) => {
    const not = await sendRun(r, run).catch((e) => {
      console.error(e);
      return "That didn't work";
    });
    run.note = not?.replace(/\.$/, "");
    moved = true;
  };
  try {
    for (const [id, run] of Object.entries(runs)) {
      if (live.world.runs !== runs) break; // another world is open
      if (runs[id] !== run) continue;
      const now = worldTime() + 1e-3; // the clock stops to within rounding
      const r = routeById(id);
      const { every, low, next } = run;
      // (gone back in time, it is not to wait longer than its period, and keeps to its timetable)
      if (every && next !== undefined)
        run.next =
          next - every * Math.max(0, Math.ceil((next - now) / every) - 1);
      // A hop whose ship isn't there waits for it, and the clock doesn't wait for the hop.
      const v = live.all.find((x) => x.id === run.ship);
      const away = !!r?.hop && (every || low) ? !standsHome(v, r) : false;
      if (away !== !!run.away) {
        run.away = away || undefined;
        moved = true;
      }
      if (away) {
        if (low) delete run.next;
        if (!v || (!v.auto && !(v.state.pf && siteUnder(v)?.id === r!.to)))
          run.note = `${v?.name ?? "Its ship"} no longer stands at ${name(r!.from)}`;
        moved ||= run.next !== next;
        continue;
      }
      if (every) {
        run.next ??= now + every;
        if (run.next > now) {
          moved ||= run.next !== next; // the clock is to be told of it
          continue;
        }
        const due = run.next;
        moved = true;
        if (r) await tried(r, run);
        if (run.every === every)
          run.next =
            due + every * (Math.floor(Math.max(0, now - due) / every) + 1);
      } else if (low && r && runsLow(r, low)) {
        if (next !== undefined && next > now)
          run.next = Math.min(next, now + RETRY);
        else {
          await tried(r, run);
          run.next = run.note ? worldTime() + RETRY : undefined;
        }
      } else if (next !== undefined || (low && run.note)) {
        delete run.next;
        delete run.note;
        moved = true;
      }
    }
  } finally {
    clocking = false;
    if (moved) {
      live.keep();
      void look();
    }
  }
}

/** Is it at rest at the base the hop starts from? */
const standsHome = (v: Vessel | undefined, r: Route) =>
  !!v &&
  !v.auto &&
  v.state.mode === "landed" &&
  !!v.state.pf &&
  siteUnder(v)?.id === r.from;

const backAt = new Map<string, number>(); // by route: no new try to bring its ship home before this

/** A run that repeats has landed: its ship goes home empty, to be there for the next time. */
async function comeBack() {
  const runs = live?.world.runs;
  if (!runs || !started || changing || !flyAgain()) return;
  for (const [id, run] of Object.entries(runs)) {
    if (live.world.runs !== runs) break; // another world is open
    const r = hopAt(id);
    if (!r || !(run.every || run.low) || !run.ship) continue;
    const i = live.idle.get(run.ship);
    const v = i?.v;
    if (!v || i.held || v.auto || v.ferry || going.has(v.id)) continue;
    if (v.state.mode !== "landed" || !v.state.pf || siteUnder(v)?.id !== r.to)
      continue;
    const home = hopTo(r.to, r.from);
    const other = runs[home.id];
    if (other?.ship === v.id && (other.every || other.low)) continue; // that run takes it back, loaded
    const now = worldTime();
    const wait = (backAt.get(id) ?? now) - now;
    if (wait > 0 && wait <= RETRY) continue; // (longer: time was gone back, or it is another world)
    going.add(v.id);
    try {
      const not =
        cannot(v) ??
        (await setOff(v, home, false).catch((e) => {
          console.error(e);
          return "That didn't work";
        }));
      if (runs[id] !== run) continue;
      if (not) {
        backAt.set(id, worldTime() + RETRY);
        run.note = not.includes("fuel")
          ? `${v.name} can't come back: it needs propellant for both ways, or a fuel depot at ${name(r.to)}`
          : `${v.name} can't come back: ${not[0].toLowerCase()}${not.slice(1).replace(/\.$/, "")}`;
      } else {
        backAt.delete(id);
        delete run.note;
      }
      live.keep();
    } finally {
      going.delete(v.id);
    }
  }
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startRoutes() {
  recorder = new Recorder(() => saveOf());
  setInterval(() => {
    if (started && live)
      for (const i of live.idle.values())
        if (i.v.ferry && !i.v.auto) void goOn(i.v);
    void comeBack();
    void sendDue();
  }, 5000); // one that was between two trips when the game was closed
  onSimEvent((e) => {
    if (e.type === "limit") void sendDue(); // at once: the clock is waiting
  });
}
