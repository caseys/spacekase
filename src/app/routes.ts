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
  settleAt,
  bookDepot,
  unloadIdle,
  engineerAt,
  scrapOf,
  meltsAt,
} from "./othersView";
import { ask, list, type Row } from "../ui/worlds";
import { onSimEvent } from "../sim/events";
import { siteById, type Placed } from "../terrain/sites";
import { BODIES } from "../sim/bodies";
import { elements } from "../sim/kepler";
import { showMsg } from "./simLink";
import { len, dot, norm, sub, type Vec3 } from "../sim/vec";
import { askPredictor } from "./targeting";
import { MATERIAL, left, peopleOf } from "../world/stock";
import { fmtKg } from "../vessel/resources";
import { atBody } from "../sim/axis";
import { fmtDist, fmtTime } from "../ui/hud";
import { carryOn } from "../sim/idle";
import {
  LEAST,
  PEOPLE,
  LOST,
  PROPELLANT,
  STRAY,
  pushOf,
  type After,
  type Auto,
  type Load,
  type Rec,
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
  whenToGo,
  wishes,
} from "../world/routes";
import { MAX_HEIGHT } from "../terrain/height";
import {
  attachedAt,
  carriedOf,
  compile,
  fitted,
  type CCrew,
  type Compiled,
  type Craft,
} from "../vessel/craft";
import { CAPSULES } from "../render/capsuleSpec";
import { canBuild } from "../world/yard";
import type { WorldSite } from "../world/store";
import {
  awayOn,
  crewMember,
  guestOf,
  guestsFor,
  isSettler,
  roster,
  SETTLERS,
} from "../crew/roster";
import { rcsCap } from "../vessel/dock";
import { roomOf } from "../vessel/tanks";
import { packedUp, partDef } from "../vessel/catalog";
import { aboard } from "./ownShips";
import { standsAt } from "./launching";
import { clearDebris, clearPad, freeOnPad, takesRoom } from "./wrecks";
import { ROOM } from "../world/sites";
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
/** Whether where it coasted can still be read: numbers that aren't there give a path that isn't, or none. */
const canPlan = ({ orbit, coasts, out }: Far) =>
  (!out && coasts?.length ? coasts : orbit ? [orbit] : []).every((s) =>
    [s?.r, s?.v].every(
      (x) => x?.length === 3 && [...x, s.t].every(Number.isFinite),
    ),
  );
export async function autoPlan(
  auto: Auto,
  v: Vessel,
): Promise<AutoPlan | string> {
  const route = routeOf(auto);
  if (!route) return "That trip is no longer known";
  if (!route.hop && route.lost && !canPlan(route)) return LOST;
  const ask = (a: Auto) =>
    askPredictor<AutoPlan | string>({
      kind: "auto",
      route,
      auto: a,
      ...(route.hop && { craft: live.craftOf(v) }),
    });
  let plan = await ask(auto);
  // The windows it was to leave for may not do any more: others, as long as it still waits for the first in orbit, and will by the new plan.
  const { body, r, v: u } = v.state;
  if (
    typeof plan === "string" &&
    auto.windows &&
    worldTime() < Math.min(...Object.values(auto.windows).map(([td]) => td)) &&
    elements(r, u, BODIES[body].mu).e < 1
  ) {
    const other = await ask({ ...auto, windows: undefined });
    if (typeof other !== "string") {
      const on =
        other.phases.filter((p) => p.t <= worldTime()).at(-1) ??
        other.phases[0];
      if (on.state.body === body && /launch|orbit/.test(on.what)) {
        auto.windows = other.windows;
        plan = other;
      }
    }
  }
  if (route.hop && typeof plan !== "string") hopCost.set(v.id, plan.cost);
  return plan;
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
  const d = norm(atBody(B, s.t, s.r));
  // (only near the ground can it be leaving a site)
  const on =
    len(s.r) < B.radius + MAX_HEIGHT[B.id] + 200 ? siteAt(B.id, d) : undefined;
  void recorder.feed(s, v.rec, on?.id ?? null, (rec, down) => {
    if (live.active !== v) return;
    live.noted(v, rec);
    if (down) void tripDone();
  });
}

/** The site of one's own that a place belongs to, by its unit direction on a world. */
const siteAt = (body: number, d: Vec3) =>
  ownSites()
    .filter((s) => s.body === body)
    .map((s) => ({ s, m: len(sub(norm(s.dir), d)) * BODIES[body].radius }))
    .filter((x) => x.m < BY_BASE)
    .sort((a, b) => a.m - b.m)[0]?.s;

const looked = new WeakMap<Rec, string>(); // a trip that is over: the sites there were when it was last looked at
/** Ships at rest at the end of a trip: if a site of one's own is there by now, also one founded since, the way to it is known. */
async function tripsDone() {
  if (!live || !started || changing || !flyAgain()) return;
  const there = ownSites()
    .map((s) => s.id)
    .join();
  for (const v of live.all) {
    if (!v.rec?.end || looked.get(v.rec) === there) continue;
    looked.set(v.rec, there);
    await tripDone(v);
  }
}
const alike = (a: Craft, b: Craft) =>
  JSON.stringify(a.parts.map((p) => [p.part, p.pos])) ===
  JSON.stringify(b.parts.map((p) => [p.part, p.pos]));

/** At rest somewhere else: if one of one's own sites is there, the way to it is known now. */
export async function tripDone(v = live.active) {
  const rec = v?.rec;
  const end = rec?.end;
  if (!v || !end || !flyAgain()) return;
  const to = siteAt(end.body, norm(end.pf!));
  if (!to || !ownSites().some((s) => s.id === rec.from)) return;
  if (to.id === rec.from) return live.noted(v, undefined);
  const craft = live.craftOf(v)!;
  const got = await askPredictor<Far | string>({
    kind: "prove",
    rec: rec,
    to: to.id,
    craft,
    ship: v.name.replace(/ \d+$/, ""),
    route: newId(),
  });
  if (v.rec !== rec) return;
  live.noted(v, undefined);
  const way = `from ${siteById(rec.from).name} to ${to.name}`;
  if (typeof got === "string")
    return showMsg(`This trip can't be flown again by itself. ${got}`);
  const all = live.world.routes ?? [];
  const same = all.find(
    (r) => r.from === got.from && r.to === got.to && alike(r.craft, got.craft),
  );
  // (one that carried more is worth more, whatever it had left)
  if (
    same &&
    same.spare >= got.spare &&
    carried(same) >= carried(got) &&
    !live.world.runs?.[same.id]?.note
  )
    return;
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
  if (same || v !== live.active || appMode !== "flight")
    return showMsg(
      `${got.ship} can now fly ${way} by itself${same ? ", with what it had this time" : ""}`,
    );
  const pick = await ask(
    "It can fly this by itself now",
    `${got.ship} ${way}. ${safety(got.spare)}.`,
    ["Repeat it", "Send one", "Not now"],
  );
  if (pick === 0) void pickRepeat(got);
  if (pick === 1) void sendFlight(got);
}
/** kg of material it had aboard when it was flown: it is proven for that, or less. */
const carried = (r: Far) => r.up.states[0][1].stores?.[MATERIAL] ?? 0;

/** Is this ship on that route, or going to be again? */
export function inUse(v: Vessel, route: string) {
  return (
    v.auto?.route === route ||
    v.after?.route === route ||
    v.ferry?.out === route ||
    v.ferry?.back === route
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
    "None yet. Fly from one of your bases to another once, on any world: after that it can go by itself. Between two bases on a world without air, any ship can do it at once.",
    [
      ...baseRows(),
      ...standingHops.map((h) => h.row),
      ...all.map((r): Row => {
        const under = live.all.filter((v) => inUse(v, r.id)).length;
        return {
          title: `${name(r.from)} to ${name(r.to)}`,
          sub: says(r, `${r.ship} · ${safety(r.spare)}`),
          acts: [
            { label: "Send", act: () => void sendFlight(r) },
            { label: "Load", act: () => void pickLoad(r) },
            { label: "Repeat", act: () => void pickRepeat(r) },
            { label: "Afterwards", act: () => void pickAfter(r) },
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
          acts: [
            ...stopActs(id),
            ...(runs[id] ? hopActs(r, runs[id].ship) : []),
          ],
        };
      }),
    ],
    [],
    true,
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
    const sub = [
      have >= 1 &&
        `${fmtKg(have)} of material${have >= b.store - 1 ? " (full)" : ""}`,
      b.dark && "the batteries don't last the night",
      b.hurt && `${Object.keys(b.hurt).length} damaged`,
      material >= 1 && `makes ${fmtKg(material)} of material an hour`,
      propellant >= 1 && `makes ${fmtKg(propellant)} of propellant an hour`,
      b.fuel >= 1 && `${fmtKg(b.fuel)} of ${fmtKg(b.tank)} propellant in depot`,
      people > 0 && `${people} of ${b.homes} homes lived in`,
    ]
      .filter(Boolean)
      .join(" · ");
    return sub ? [{ title: s.name, sub, acts: [] }] : [];
  });
}

/** What a run's row says: what it is, then what is wished of it, what is on the way and why it last didn't go. */
function says(r: Route, what: string): string {
  const run = live.world.runs?.[r.id];
  const under = live.all.filter((v) => v.auto?.route === r.id);
  const lands = under.flatMap((v) => live.idle.get(v.id)?.plan?.arrive ?? []);
  return [
    what,
    loadSays(r, run?.load),
    run?.then && AFTER[run.then].toLowerCase(),
    run?.go && `leaves in ${fmtTime(Math.max(0, run.go.t0 - worldTime()))}`,
    run?.every &&
      `every ${run.every === DAY ? "day" : `${run.every / DAY} days`}${run.go ? "" : `, next in ${fmtTime(Math.max(0, (run.next ?? 0) - worldTime()))}`}`,
    run?.low && `when ${name(r.to)} has under ${fmtKg(run.low)}`,
    under.length && `${under.length} on the way`,
    lands.length &&
      `${under.length > 1 ? "the first " : ""}lands in ${fmtTime(Math.min(...lands) - worldTime())}`,
    run?.note,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Of a ship that flies by itself: where from and to, what it brings, and whether it goes again. */
export function flightSays(v: Vessel): string[] {
  const r = v.auto && routeOf(v.auto);
  if (!r) return [];
  const kg = v.state.stores?.[MATERIAL] ?? 0;
  const run = live.world.runs?.[r.id];
  const brings = [
    kg >= 1 && `${fmtKg(kg)} of material`,
    v.auto?.give && "propellant for the depot",
  ].filter(Boolean);
  return [
    `From ${name(r.from)} to ${name(r.to)}`,
    ...(brings.length ? [`Brings ${brings.join(" and ")}`] : []),
    v.ferry
      ? "Goes to and fro until all is across"
      : run?.every
        ? `Goes every ${run.every === DAY ? "day" : `${run.every / DAY} days`}`
        : run?.low
          ? `Goes when ${name(r.to)} runs low`
          : "Goes this once",
  ];
}
/** The flights that wait at a base for their time to leave, the first one first. */
export function leavingFrom(id: string): string[] {
  if (!flyAgain()) return [];
  const t = worldTime();
  const at = Object.entries(live.world.runs ?? {}).flatMap(([k, run]) => {
    const r = run.go && routeById(k);
    return r?.from === id ? [{ to: r.to, t0: run.go!.t0 }] : [];
  });
  const back = live.all.flatMap((v) => {
    const r = v.after?.go && v.after.next && routeById(v.after.route);
    return r && r.to === id ? [{ to: r.from, t0: v.after!.go!.t0 }] : [];
  });
  return [...at, ...back]
    .sort((a, b) => a.t0 - b.t0)
    .map((x) => `To ${name(x.to)} in ${fmtTime(Math.max(0, x.t0 - t))}`);
}

/** Sets something of a route's run; with nothing left to wish for, it is forgotten. */
function wish(id: string, set: Run) {
  const runs = (live.world.runs ??= {});
  told.delete(id);
  const run: Run = { ...runs[id], ...set };
  if (wishes(run)) runs[id] = run;
  else delete runs[id];
  live.keep();
  void look(); // the clock may have to stop sooner, or no longer
}
function forget(id: string) {
  delete live.world.runs?.[id];
  live.keep();
  void look();
}
/** A ship that goes to and fro: down wherever it goes now, it stays there. */
function stopActs(id: string): Row["acts"] {
  const all = live.all.filter(
    ({ ferry: f }) => f?.out === id || f?.back === id,
  );
  if (!all.length) return [];
  const act = () => {
    for (const v of all) live.stay(v);
    live.keep();
    flightList();
  };
  return [{ label: "Stop", act }];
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
/** What a flight of this route brings, in words: what was asked for, or all the material it can. */
function loadSays(r: Route, load: Load | undefined): string {
  if (!load) {
    const kg = r.hop ? 0 : carried(r);
    return r.hop
      ? "takes all the material it can"
      : kg >= 1 && takesMaterial(siteById(r.to))
        ? `brings ${fmtKg(kg)} of material`
        : "";
  }
  const what = Object.entries(load).flatMap(([k, n]) =>
    n < 1
      ? []
      : k === PEOPLE
        ? [`${n} ${n === 1 ? "settler" : "settlers"}`]
        : k === PROPELLANT
          ? ["the propellant it can spare"]
          : [`${n < ALL ? `${fmtKg(n)} of ` : "all the "}${k}`],
  );
  return what.length ? `brings ${what.join(", ")}` : "goes empty";
}
const ALL = 1e9; // kg: as much as there is
/** What it takes along: each kind by itself, and the list stays till one is done with it. */
async function pickLoad(r: Route, ship?: string): Promise<void> {
  const to = siteById(r.to);
  const seats = r.hop
    ? seatsIn(live.idle.get(ship ?? "")?.craft ?? null, liveState(ship)).length
    : seatsIn(compile(fitted(r.craft)), r.end).length;
  const most = r.hop ? ALL : carried(r);
  const now: Load = live.world.runs?.[r.id]?.load ?? { [MATERIAL]: most };
  const set = (k: string, n: number) => {
    wish(r.id, { load: { ...now, [k]: n }, ...(r.hop && { ship }) });
    void pickLoad(r, ship);
  };
  const has = (k: string) => now[k] ?? 0;
  const rows: Row[] = [];
  if (takesMaterial(to)) {
    rows.push(
      {
        title: "Material",
        sub:
          most < 1
            ? "Fly it once with material aboard: it brings no more than it was flown with"
            : has(MATERIAL) >= most
              ? "All it can"
              : fmtKg(has(MATERIAL)),
        acts:
          most < 1
            ? []
            : [0, 1000, 3000, 10_000, most]
                .filter((n, i) => i === 4 || n < most)
                .map((n, i, all) => ({
                  label: i === all.length - 1 ? "All" : n ? fmtKg(n) : "None",
                  act: () => set(MATERIAL, n),
                })),
      },
      {
        title: "Propellant for the depot",
        sub: has(PROPELLANT) ? "What it can spare" : "None",
        acts: [
          {
            label: has(PROPELLANT) ? "None" : "What it can spare",
            act: () => set(PROPELLANT, has(PROPELLANT) ? 0 : ALL),
          },
        ],
      },
      {
        title: "Settlers",
        sub: seats
          ? `${has(PEOPLE)} of ${seats} seats. They go as far as there are homes free`
          : "It has no seats for them",
        acts: [...new Set([0, 1, Math.ceil(seats / 2), seats])]
          .filter((n) => seats && n <= seats)
          .map((n) => ({
            label: n === 0 ? "None" : n === seats ? "All seats" : String(n),
            act: () => set(PEOPLE, n),
          })),
      },
    );
  }
  list(
    `What it brings to ${to.name}`,
    `${to.name} takes nothing: at home there is enough of everything.`,
    rows,
    [{ label: "Done", primary: true, act: flightList }],
    true,
  );
}
const liveState = (ship?: string) => live.all.find((v) => v.id === ship)?.state;

const AFTER: Record<After, string> = {
  home: "Then flies back",
  scrap: "Then is taken apart",
  stay: "Then stays there",
};
/** What the ship does once it is unloaded. */
async function pickAfter(r: Far) {
  const to = siteById(r.to);
  const back = wayBack(r, to.id);
  const at: (After | undefined)[] = [undefined, "home", "scrap", "stay"];
  const pick = await ask(
    "What does the ship do there?",
    takesMaterial(to)
      ? `Flying back takes a flight by hand from ${to.name} home, once (${back ? "you have done that" : "not done yet"}), and the propellant. Taken apart it gives half its weight in material, where an engineer or somebody else lives.`
      : `${to.name} is at home: the ship is taken in, and its landing spot is free again.`,
    ["As is best", "Flies back", "Is taken apart", "Stays", "Cancel"],
  );
  if (pick >= 0 && pick < at.length) wish(r.id, { then: at[pick] });
  flightList();
}
async function pickRepeat(r: Route, ship?: string) {
  const to = siteById(r.to);
  const days = [1, 3, 10];
  const run = live.world.runs?.[r.id];
  const low = brings(r) && takesMaterial(to);
  const pick = await ask(
    "When should it go by itself?",
    `From ${name(r.from)} to ${to.name}.`,
    [
      run?.every || run?.low ? "Stop" : "Off",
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
    go: undefined,
    once: undefined,
    away: undefined,
  };
  const set = { ...off, note: undefined, ...(r.hop && { ship }) };
  if (pick === 0) wish(r.id, set);
  else if (pick >= 1 && pick <= days.length) {
    const every = days[pick - 1] * DAY;
    wish(r.id, { ...set, every, next: worldTime() }); // (the first at once)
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
        !live.clearable(v) &&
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
    ...standing([...others.idle.keys()].filter(takesRoom), to, worldTime()),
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
/** Debris where a flight is to come down is taken away. */
const clearSpot = (to: Placed, spot: [number, number]) =>
  clearDebris((v) =>
    standing([v.id], to, worldTime()).some(
      ([n, e]) => Math.hypot(n - spot[0], e - spot[1]) < ROOM,
    ),
  );

// Hops: the ship that stands there makes them (planHop).
/** The site of one's own it stands at. */
const siteUnder = (v: Vessel) => siteAt(v.state.body, norm(v.state.pf!));

/** Seats a passenger can be put into and nobody has, in the cabins that ship still has. */
function seatsIn(c: Compiled | null, s: FlightSave | undefined) {
  return (c?.parts ?? []).flatMap((p, part) => {
    const d = partDef(p.def);
    if (
      !s ||
      !d.crew ||
      d.crew.sit ||
      s.lost.includes(part) ||
      !attachedAt(c!, p.seg, s.stageIdx) ||
      packedUp(p.def, s.mods?.[part]?.deploy?.at ?? 0)
    )
      return [];
    return Array.from({ length: d.crew.seats }, (_, seat) => ({ part, seat }))
      .filter(
        ({ seat }) =>
          seat >= (CAPSULES[p.def] ? 1 : 0) &&
          !s.crew?.aboard.some((x) => x.part === part && x.seat === seat),
      )
      .reverse();
  });
}
/** So many settlers, in the first of those seats: people no other ship has aboard. */
function settlersFor(seats: { part: number; seat: number }[], n: number) {
  const on = new Set(
    live.all.flatMap((v) => v.state.crew?.aboard.map((x) => x.id) ?? []),
  );
  const ids = guestsFor(SETTLERS, n + on.size).filter((id) => !on.has(id));
  return seats.slice(0, Math.max(0, n)).map((at, i): CCrew => {
    const { name, role } = guestOf(ids[i]);
    return { id: ids[i], name, role, level: 1, ...at };
  });
}
/** How many can come to live at the base it goes to, those under way counted, and be missed where it leaves. */
function settlersWanted(r: Route, load: Load | undefined): number {
  const n = load?.[PEOPLE] ?? 0;
  if (!n || !takesMaterial(siteById(r.to))) return 0;
  const b = balanceAt(r.to);
  const coming = live.all
    .filter((v) => v.auto && routeOf(v.auto)?.to === r.to)
    .flatMap((v) => v.state.crew?.aboard.filter((x) => isSettler(x.id)) ?? []);
  const homes = Math.max(0, (b?.homes ?? 0) - (b?.people ?? 0) - coming.length);
  const from = takesMaterial(siteById(r.from))
    ? peopleOf(booksAt(r.from)?.stock)
    : Infinity;
  return Math.min(n, homes, from);
}

/** The books a flight takes from: at home it takes nothing, there is no end of anything. */
const paysAt = (s: { id: string; body: number }) =>
  takesMaterial(s) ? booksAt(s.id) : undefined;
/** kg of propellant its depots can give now, the damaged ones left out. undefined: it has none that works. */
function depotAt(s: { id: string; body: number }): number | undefined {
  const b = balanceAt(s.id);
  if (!b?.tank) return undefined;
  return takesMaterial(s) ? b.fuel : Infinity;
}

/** The ship as it leaves: filled up where there is a fuel depot, and with that share of the material it has room for. */
function readied(v: Vessel, r: Hop, share: number): Ready["own"] {
  const c = live.idle.get(v.id)!.craft!;
  const now = carryOn(v.state, null, worldTime());
  const from = live.world.sites.find((s) => s.id === r.from)!;
  const own = { ...now };
  const on = (i: number) =>
    attachedAt(c, c.parts[i].seg, now.stageIdx) && !now.lost.includes(i);
  let fuel = 0; // kg taken from the depot's books; at home it has no end
  const has = depotAt(from);
  if (has !== undefined) {
    const full = now.prop.map((p, i) =>
      !attachedAt(c, c.pools[i].seg, now.stageIdx) ||
      c.engines.some((e) => e.pool === i && !e.throttleable)
        ? p
        : Math.max(
            p,
            roomOf(c, i, (k) => now.lost.includes(k)),
          ),
    );
    const rcs = Math.max(now.rcsProp, rcsCap(c, on));
    const want = full.reduce(
      (m, p, i) => m + p - now.prop[i],
      rcs - now.rcsProp,
    );
    const k = want > 0 ? Math.min(1, has / want) : 1;
    own.prop = full.map((p, i) => now.prop[i] + (p - now.prop[i]) * k);
    own.rcsProp = now.rcsProp + (rcs - now.rcsProp) * k;
    if (has < Infinity) fuel = want * k;
    if (now.power)
      own.power = { ...now.power, charge: now.power.cap, dead: false };
  }
  const load = live.world.runs?.[r.id]?.load;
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
              load ? (load[MATERIAL] ?? 0) : Infinity,
            ) * share,
          ),
        )
      : 0;
  if (kg) own.stores = { ...now.stores, [MATERIAL]: held + kg };
  const people = share
    ? settlersFor(seatsIn(c, now), settlersWanted(r, load))
    : [];
  if (people.length)
    own.crew = {
      ...now.crew,
      out: now.crew?.out ?? [],
      aboard: [...(now.crew?.aboard ?? []), ...people],
    };
  return { own, kg, fuel, people: people.length };
}
interface Ready {
  auto: Auto;
  plan: AutoPlan;
  /** The ship as it leaves, and what of it comes from the base: kg of material and propellant, and how many people. */
  own: { own: FlightSave; kg: number; fuel: number; people: number };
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
    const ready = readied(v, r, share);
    const { own, kg, people } = ready;
    if (share && !kg && !people) continue;
    const t0 = Math.max(
      worldTime() + 10,
      ...live.all
        .filter((x) => x.auto && routeOf(x.auto)?.from === r.from)
        .map((x) => x.auto!.t0 + 180),
    );
    const run = live.world.runs?.[r.id];
    const auto: Auto = {
      route: r.id,
      t0,
      spot,
      short: false,
      own,
      ...(load && run?.load?.[PROPELLANT] && { give: run.load[PROPELLANT] }),
      ...(run?.then && { then: run.then }),
    };
    const plan = await autoPlan(auto, v);
    if (typeof plan !== "string") return { auto, plan, own: ready };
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
  const { auto, plan } = got;
  const { kg, fuel, people } = got.own;
  const from = live.world.sites.find((s) => s.id === r.from);
  if (laden && kg < 1 && !people && !auto.give)
    return "It can take nothing along";
  if (
    v.state !== was ||
    v.auto ||
    !stillFree(r, auto.spot) ||
    live.idle.get(v.id)?.v !== v ||
    live.idle.get(v.id)!.held ||
    !from ||
    !hopAt(r.id) ||
    kg > left(live.world.stock?.[from.id], from.built) + 1 ||
    fuel > (depotAt(from) ?? 0) + 1
  ) {
    return "Something has changed meanwhile";
  }
  clearSpot(siteById(r.to), auto.spot);
  live.hop(v, plan, auto, ferry);
  if (takesMaterial(from)) takeFrom(from.id, kg, fuel, people);
  live.keep();
  void look();
  return null;
}
/** What a flight takes along from the base it leaves goes out of its books. */
function takeFrom(id: string, kg: number, fuel: number, people: number) {
  if (kg) bringTo(id, -kg);
  if (people) settleAt(id, -people);
  if (fuel) bookDepot({ site: id, kg: -fuel });
}
async function sendHop(v: Vessel, r: Hop) {
  const from = siteById(r.from);
  const to = siteById(r.to);
  const no = (say: string) =>
    void ask("It can't go now", say, ["OK"]).then(flightList);
  const got = await planHop(v, r, true);
  if (typeof got === "string") {
    const has = depotAt(from);
    return no(
      `${got}.${!got.includes("fuel") ? "" : has === undefined ? ` A fuel depot at ${from.name} would fill it up.` : has < 1 ? ` The depot at ${from.name} has no propellant.` : ""}`,
    );
  }
  const { plan } = got;
  const { kg } = got.own;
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
  onItsWay(v, to);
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

/** The ship a flight is made with: one that stands there, or a new one, and what it takes of the base. */
interface Hull {
  v?: Vessel;
  own?: FlightSave;
  material: number;
  propellant: number;
}
/** The ship for a trip, at the base it leaves: at home a new one from the pad; elsewhere one like it that stands there, or one that is built there of what the base has (world/yard.ts). A string says why there is none. */
function shipFor(r: Far, only?: Vessel): Hull | string {
  const from = siteById(r.from);
  const first = r.up.states[0][1];
  const free = { material: 0, propellant: 0 };
  const books = paysAt(from);
  if (books || only) {
    let why = "";
    for (const v of only ? [only] : live.all) {
      if (v.auto || v.ferry || v.state.mode !== "landed" || !v.state.pf)
        continue;
      if (siteUnder(v)?.id !== r.from || !alike(live.craftOf(v)!, r.craft))
        continue;
      const s = v.state;
      const not =
        cannot(v) ??
        (s.stageIdx !== first.stageIdx
          ? "It isn't at the stage it was flown back with"
          : s.lost.length > first.lost.length || s.broken?.length
            ? "It is damaged"
            : undefined);
      if (not) {
        why = only ? not : `${v.name}: ${not.toLowerCase()}`;
        continue;
      }
      // It leaves with its tanks as they were the first time.
      const now = carryOn(s, null, worldTime());
      const lacks = first.prop.reduce(
        (m, p, i) => m + Math.max(0, p - (now.prop[i] ?? 0)),
        Math.max(0, first.rcsProp - now.rcsProp),
      );
      if (lacks > 0.5) {
        if ((depotAt(from) ?? 0) < lacks) {
          why = `${only ? "It" : v.name} needs ${fmtKg(lacks)} of propellant from a depot`;
          continue;
        }
      }
      return { v, own: now, ...free, propellant: books ? lacks : 0 };
    }
    if (only || !books) return why || "It isn't the ship that was flown";
    if (first.stageIdx > 0)
      return why || `No ${r.ship} stands at ${from.name} to fly it`;
    const takes = canBuild(
      from.name,
      from.built,
      compile(fitted(r.craft)),
      books.stock,
    );
    if ("why" in takes) return why || takes.why;
    if (takes.fill !== undefined)
      return `The depot at ${from.name} can't fill it up`;
    // (the material in its crates is taken as its load)
    return {
      material: takes.material - (carriedMaterial(r) ?? 0),
      propellant: takes.propellant,
    };
  }
  const there = live.all.find(
    (v) => standsAt(v, from, 60) && !freeOnPad(v, from),
  );
  return there ? `${there.name} stands on the pad at ${from.name}` : free;
}
const carriedMaterial = (r: Far) =>
  carriedOf(compile(fitted(r.craft)))[MATERIAL];

interface Flight {
  auto: Auto;
  plan: AutoPlan;
  spare: number;
  hull: Hull;
  /** kg of material, and settlers, out of the base's books. */
  kg: number;
  people: number;
  /** false: time has been gone back since it was planned, or another world is open. */
  holds(): boolean;
}
/** Named crew for one flight, besides what its run brings. at: planned already for that time. */
interface Wish {
  run?: Run;
  who?: string[];
  only?: Vessel;
  at?: Run["go"];
  by?: "hand";
}
/** A flight from a little later on, as everything stands now. A string says why there is none. */
async function planFar(
  r: Far,
  wait: number,
  { run, who = [], only, at }: Wish,
  short = false,
): Promise<Flight | string> {
  if (r.lost) return LOST;
  const to = siteById(r.to);
  const { world } = live;
  const now = worldTime();
  const holds = () => live.world === world && worldTime() >= now;
  const hull = shipFor(r, only);
  if (typeof hull === "string") return hull;
  const spot = roomAt(r)[0];
  if (!spot) return `There is no room left to land at ${to.name}`;
  const t0 = Math.max(
    worldTime() + wait,
    at?.t0 ?? 0,
    ...live.all
      .filter((v) => v.auto && routeOf(v.auto)?.from === r.from)
      .map((v) => v.auto!.t0 + 180),
  );
  // What it brings. No more than it was flown with: that is what it is proven for.
  const books = paysAt(siteById(r.from));
  const load = only ? {} : run?.load;
  const kg = !takesMaterial(to)
    ? 0
    : Math.floor(
        Math.min(
          carried(r),
          load ? (load[MATERIAL] ?? 0) : Infinity,
          books
            ? left(books.stock, books.site.built) - hull.material
            : Infinity,
        ),
      );
  const seats = seatsIn(compile(fitted(r.craft)), {
    ...r.end,
    crew: hull.own?.crew,
  });
  const named = who.slice(0, seats.length).flatMap((id): CCrew[] => {
    const m = crewMember(id);
    return m && !awayOn(id)
      ? ([{ id, name: m.name, role: m.role }] as CCrew[])
      : [];
  });
  const crew = [
    ...(hull.own?.crew?.aboard ?? []),
    ...named.map((x, i) => ({ ...x, ...seats[i] })),
    ...settlersFor(seats.slice(named.length), settlersWanted(r, load)),
  ];
  const people = crew.filter(
    (x) =>
      isSettler(x.id) && !hull.own?.crew?.aboard.some((y) => y.id === x.id),
  ).length;
  const auto: Auto = {
    route: r.id,
    t0,
    spot,
    short,
    ...(hull.own && { own: hull.own }),
    ...(r.up.states[0][1].stores?.[MATERIAL] !== undefined && {
      stores: { [MATERIAL]: Math.max(0, kg) },
    }),
    ...(crew.length && { crew }),
    ...(load?.[PROPELLANT] && { give: load[PROPELLANT] }),
    ...(run?.then && { then: run.then }),
    ...(at?.windows && { windows: at.windows }),
  };
  const ask = (a: Auto) =>
    askPredictor<AutoPlan | string>({ kind: "auto", route: r, auto: a });
  const got = at
    ? await ask(auto).then((plan) =>
        typeof plan === "string" ? plan : { auto, plan },
      )
    : await whenToGo(r, auto, ask, r.spare + r.cost);
  if (typeof got === "string") return got;
  const spare = spareOf(r, got.plan);
  if (spare < 0)
    return `The worlds stand so that it would lack ${Math.ceil(-spare / 10) * 10} m/s of fuel`;
  if (crew.length && spare < 3 * STRAY)
    return `With people aboard it goes only where that is safe. ${safety(spare)}`;
  return { ...got, spare, hull, kg: Math.max(0, kg), people, holds };
}

/** The same ship again, from the same place. */
async function sendFlight(r: Far, who: string[] = []): Promise<void> {
  const no = (say: string) =>
    void ask("It can't go now", `${say}.`, ["OK"]).then(flightList);
  const run = live.world.runs?.[r.id];
  const first = await planFar(r, 10, { run, who });
  if (typeof first === "string") return no(first);
  const { auto, plan } = first;
  const later = auto.t0 - worldTime();
  const wait = later > SOON;
  const seats =
    seatsIn(compile(fitted(r.craft)), r.end).length > who.length &&
    !takesMaterial(siteById(r.from));
  const free = seats ? roster().filter((m) => !awayOn(m.id)) : [];
  const does = [
    wait ? "Send it then" : "Send it",
    ...(free.length > who.length ? ["Add crew"] : []),
    "Cancel",
  ];
  const aboard = [
    first.kg >= 1 && `${fmtKg(first.kg)} of material`,
    first.people &&
      `${first.people} ${first.people === 1 ? "settler" : "settlers"}`,
    ...who.map((id) => crewMember(id)?.name),
  ].filter(Boolean);
  const pick = await ask(
    `Send ${r.ship} to ${siteById(r.to).name}?`,
    `${wait ? `The best time to leave is in ${fmtTime(later)}. ` : ""}It lands in ${fmtTime(plan.arrive - worldTime())}, with ${aboard.join(", ") || "nothing aboard"}. ${safety(first.spare)}.`,
    does,
  );
  if (does[pick] === "Add crew") {
    const rest = free.filter((m) => !who.includes(m.id)).slice(0, 8);
    const k = await ask("Who goes?", "They stay aboard when it is down.", [
      ...rest.map((m) => `${m.name}, ${m.role}`),
      "Back",
    ]);
    return sendFlight(r, rest[k] ? [...who, rest[k].id] : who);
  }
  if (pick !== 0) return flightList();
  if (wait) {
    wish(r.id, { once: true, ...waiting(auto), ...(who.length && { who }) });
    return flightList();
  }
  const not = await launchFar(r, first, { run, who, by: "hand" });
  if (not) no(not);
}
const SOON = 180; // s: longer than that before it leaves, and it waits as a run does, with the pad free
/** A run that leaves at the time that is planned. The clock stops just before. */
const waiting = ({ t0, windows }: Auto): Pick<Run, "go" | "next"> => ({
  go: { t0, ...(windows && { windows }) },
  next: t0 - 60,
});

/** A flight of a run that is due: off it goes, or it waits for the best time. Returns why neither. */
async function depart(r: Far, run: Run): Promise<string | null> {
  const w: Wish = { run, who: run.who, at: run.go };
  let first = await planFar(r, 10, w);
  if (typeof first === "string" && run.go) {
    delete w.at;
    first = await planFar(r, 10, w); // not as planned: anew
  }
  delete run.go;
  if (typeof first === "string") return first;
  if (first.auto.t0 - worldTime() > SOON) {
    Object.assign(run, waiting(first.auto));
    return null;
  }
  const not = await launchFar(r, first, w);
  if (!not) delete run.who;
  return not;
}

/** Off it goes, planned as `first` or as it has to be by now. Returns why not. */
async function launchFar(
  r: Far,
  first: Flight,
  w: Wish,
): Promise<string | null> {
  const from = siteById(r.from);
  const to = siteById(r.to);
  // Time has gone on, and others may have landed or left: planned again until it still holds when it is done.
  const strays = strayed();
  let go = first;
  for (let k = 0; ; k++) {
    const short = go.spare < strays;
    if (!live.world.routes?.includes(r)) return "That trip is no longer known";
    if (!go.holds()) return "Something has changed meanwhile";
    const { v } = go.hull;
    if (
      go.auto.short === short &&
      go.auto.t0 > worldTime() &&
      stillFree(r, go.auto.spot) &&
      (!v || (live.idle.get(v.id)?.v === v && !v.auto && !cannot(v))) &&
      !live.all.some(
        (x) =>
          (!v && standsAt(x, from, 60) && !freeOnPad(x, from)) ||
          (x.auto &&
            routeOf(x.auto)?.from === r.from &&
            Math.abs(x.auto.t0 - go.auto.t0) < 180),
      )
    ) {
      break;
    }
    if (k > 5) return "Time runs too fast to plan it";
    // (under time warp it takes a longer run-up)
    const at = { t0: go.auto.t0, windows: go.auto.windows };
    const next = await planFar(r, 10 * 6 ** k, { ...w, at }, short);
    if (typeof next === "string") return next;
    go = next;
  }
  r.sent++;
  clearSpot(to, go.auto.spot);
  const { v, material, propellant } = go.hull;
  if (v) live.hop(v, go.plan, go.auto);
  else clearPad(from);
  const sent = v ?? live.send(r.ship, r.craft, go.plan, go.auto);
  if (takesMaterial(from))
    takeFrom(r.from, go.kg + material, propellant, go.people);
  live.keep();
  void look();
  // (one that a run sends is told of when it is down)
  if (w.by === "hand") onItsWay(sent, to);
  return null;
}
const onItsWay = (v: Vessel, to: Placed) =>
  tell(
    browsing
      ? `${v.name} leaves as soon as time goes on`
      : `${v.name} is on its way to ${to.name}`,
  );

// Supply runs: sent by the clock, with no questions asked.
const DAY = 86_400;
const EARLY = 60; // s: it is planned that much before it is due, so that the clock of a ship being flown needn't wait for the plan
const RETRY = 6 * 3600; // s: between two tries of one that goes when the base runs low

/** What was said of each run since it was last changed. */
const told = new Map<string, Set<string>>();
/** Why a run doesn't go on, or that it does: its row in the list says it, and it is told once. */
function noted(r: Route, run: Run, why?: string | null) {
  run.note = why?.replace(/\.$/, "");
  if (!run.note) return;
  const all = told.get(r.id) ?? new Set();
  const said = run.note.replace(/[\d.,]+/g, ""); // (another amount is no other reason)
  if (all.has(said)) return;
  told.set(r.id, all.add(said));
  tell(`${name(r.from)} to ${name(r.to)}: ${run.note}`);
}
const tell = (x: string) => (browsing ? barText(x) : showMsg(x));

/** Sends what a run asks for. Returns why it did not go. */
async function sendRun(r: Route, run: Run): Promise<string | null> {
  if (!r.hop) return depart(r, run);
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
const brings = (r: Route) => !!r.hop || carried(r) >= 1;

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

/** Does it with the clock standing still, if it runs faster than it should: days would pass while a flight is planned. */
async function holding<T>(f: () => Promise<T>): Promise<T> {
  if ((snap?.warp ?? 1) <= 1) return f();
  const l = live;
  l.wait(worldTime());
  void look();
  try {
    return await f();
  } finally {
    l.wait(null);
    void look();
  }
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
    noted(r, run, not);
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
      if (every && next !== undefined && !run.go)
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
          noted(
            r!,
            run,
            `${v?.name ?? "Its ship"} no longer stands at ${name(r!.from)}`,
          );
        moved ||= run.next !== next;
        continue;
      }
      // It waits for the worlds to stand right: planned already, and it leaves then.
      if (run.go && next !== undefined) {
        if (next > now + EARLY) continue;
        if (r) await tried(r, run);
        else delete run.go;
        if (run.go) continue; // (another time after all)
        run.next = every ? Math.max(now, next) + every : undefined;
        if (run.once) {
          delete run.once;
          if (!run.note && !wishes(run)) delete runs[id];
        }
        continue;
      }
      if (every) {
        run.next ??= now + every;
        if (run.next > now + (r?.hop ? 0 : EARLY)) {
          moved ||= run.next !== next; // the clock is to be told of it
          continue;
        }
        const due = run.next;
        moved = true;
        if (r) await tried(r, run);
        if (run.go) continue;
        if (run.every === every)
          run.next =
            due + every * (Math.floor(Math.max(0, now - due) / every) + 1);
      } else if (low && r && runsLow(r, low)) {
        if (next !== undefined && next > now)
          run.next = Math.min(next, now + RETRY);
        else {
          await holding(() => tried(r, run));
          if (run.go) continue;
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
    if (!r || !(run.every || run.low) || !run.ship || run.then === "stay")
      continue;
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
        (await holding(() => setOff(v, home, false)).catch((e) => {
          console.error(e);
          return "That didn't work";
        }));
      if (runs[id] !== run) continue;
      if (not) {
        backAt.set(id, worldTime() + RETRY);
        noted(
          r,
          run,
          not.includes("fuel")
            ? `${v.name} can't come back: it needs propellant for both ways, or a fuel depot at ${name(r.to)}`
            : `${v.name} can't come back: ${not[0].toLowerCase()}${not.slice(1)}`,
        );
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

// What a ship does that has come by itself.

/** Settlers aboard move into the homes that are free. Returns how many did. */
function moveIn(v: Vessel, base: { id: string }): number {
  const all = v.state.crew?.aboard ?? [];
  const ids = all.filter((x) => isSettler(x.id)).map((x) => x.id);
  const n = ids.length ? settleAt(base.id, ids.length) : 0;
  if (n <= 0) return 0;
  const off = new Set(ids.slice(0, n));
  live.settled(v.id, v.state, {
    ...v.state,
    crew: { ...v.state.crew!, aboard: all.filter((x) => !off.has(x.id)) },
  });
  return n;
}
/** kg of propellant it can leave at the depot: all of it, or what it doesn't need to fly on. */
function canSpare(v: Vessel, r: Route): number {
  const s = v.state;
  const c = live.idle.get(v.id)?.craft;
  if (!c) return 0;
  const all = s.prop.reduce((m, p) => m + p, 0);
  if (r.hop) {
    // Back over the same way, with some over.
    const has = pushOf(c, s);
    const need = 2 * LEAST + (hopCost.get(v.id) ?? has);
    if (has <= need) return 0;
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 20; k++) {
      const x = (lo + hi) / 2;
      if (pushOf(c, { ...s, prop: s.prop.map((p) => p * x) }) < need) lo = x;
      else hi = x;
    }
    return all * (1 - hi);
  }
  // (a way back that is lost still says what it takes: it may be flown again, unless the ship is taken apart now)
  const at = siteUnder(v);
  const apart =
    v.after &&
    !v.after.then &&
    at &&
    engineerAt(at) &&
    meltsAt(at) &&
    scrapOf(v);
  const back =
    v.after?.then === "scrap"
      ? undefined
      : (wayBack(r, r.to) ?? (apart ? undefined : wayBack(r, r.to, true)));
  if (!back) return v.after?.then === "stay" ? 0 : all;
  const need = back.up.states[0][1].prop;
  return s.prop.reduce((m, p, i) => m + Math.max(0, p - (need[i] ?? 0)), 0);
}
const hopCost = new Map<string, number>(); // m/s its last hop took, by ship

/** Down after a flight by itself: it unloads what it was sent with. */
export function arrived(v: Vessel, auto: Auto) {
  const r = routeOf(auto);
  const at = v.state.pf && siteUnder(v);
  const run = live.world.runs?.[auto.route];
  if (r && at) {
    // One that is part of a run is out of the way again by itself; one sent alone stays, unless it was told otherwise.
    // So does one with crew aboard: they were sent there.
    const crew = v.state.crew?.aboard.some((x) => !isSettler(x.id));
    const then =
      auto.then ?? ((run?.every || run?.low) && !crew ? undefined : "stay");
    const home = !takesMaterial(at);
    if (!r.hop && (then !== "stay" || (home && !auto.then)))
      live.next(v, { route: r.id, ...(then !== "stay" && then && { then }) });
  }
  const base = at && takesMaterial(at) ? at : undefined;
  const kg = v.state.stores?.[MATERIAL] ?? 0;
  const brought: string[] = [];
  if (base && r) {
    if (kg >= 1) brought.push(`${fmtKg(kg)} of material`);
    unloadIdle(v, base);
    const n = moveIn(v, base);
    if (n) brought.push(`${n} ${n === 1 ? "settler" : "settlers"}`);
    const b = auto.give ? balanceAt(base.id) : null;
    if (b) {
      const fuel = Math.min(auto.give!, canSpare(v, r), b.tank - b.fuel);
      const all = v.state.prop.reduce((m, p) => m + p, 0);
      if (fuel >= 1) {
        const k = 1 - fuel / all;
        live.settled(v.id, v.state, {
          ...v.state,
          prop: v.state.prop.map((p) => p * k),
          tank: undefined,
        });
        bookDepot({ site: base.id, kg: fuel });
        brought.push(`${fmtKg(fuel)} of propellant`);
      }
    }
  }
  if (v.ferry) void holding(() => goOn(v));
  void goBack();
  void comeBack();
  void sendDue(); // (a run may have waited for this ship)
  showMsg(
    `${v.name} is down at ${at?.name ?? BODIES[v.state.body].name}${brought.length ? ` with ${brought.join(", ")}` : ""}`,
  );
  live.keep();
}

/** The trip from there back to where that one began, flown by hand with the same ship; or to another base on that world. lost: one that can't be sent any more. */
function wayBack(r: Far, there: string, lost = false): Far | undefined {
  const home = siteById(r.from);
  const all = (live.world.routes ?? []).filter(
    (x) =>
      !!x.lost === lost &&
      x.from === there &&
      siteById(x.to).body === home.body &&
      alike(x.craft, r.craft),
  );
  return all.find((x) => x.to === r.from) ?? all[0];
}
let sorting = false;
/** Ships that came by themselves and have more to do: taken in at home, flown back, or taken apart, so that their spot is free again. */
async function goBack() {
  if (sorting || !live || !started || changing || !flyAgain()) return;
  sorting = true;
  try {
    for (const { v, held } of [...live.idle.values()]) {
      const { after } = v;
      if (!after || v.auto || held || !v.state.pf || cannot(v)) continue;
      const r = routeById(after.route);
      const at = siteUnder(v);
      if (!r || r.hop || at?.id !== r.to) {
        live.next(v, undefined);
        continue;
      }
      const now = worldTime() + 1e-3;
      if ((after.next ?? 0) > now + EARLY) continue;
      const wait = (backAt.get(v.id) ?? 0) - now;
      if (after.next === undefined && wait > 0 && wait <= RETRY) continue;
      if (after.next !== undefined)
        live.next(v, { route: after.route, then: after.then, go: after.go }); // (the clock was waiting for this)
      const not = await holding(() => goesBack(v, r, at, after));
      void look();
      const run = live.world.runs?.[r.id];
      if (not) backAt.set(v.id, worldTime() + RETRY);
      else backAt.delete(v.id);
      if (run && not) noted(r, run, `${v.name} is still at ${at.name}: ${not}`);
    }
  } catch (e) {
    console.error(e);
  } finally {
    sorting = false;
  }
}
async function goesBack(
  v: Vessel,
  r: Far,
  at: WorldSite,
  { route, then, go: known }: NonNullable<Vessel["after"]>,
): Promise<string | undefined> {
  const done = (why: string) => {
    live.drop(v.id, { t: worldTime(), why });
    live.keep();
    void look();
  };
  if (!takesMaterial(at)) {
    done("Recovered"); // home: there are ships enough
    return undefined;
  }
  moveIn(v, at); // (a home may have come free)
  const aboard = v.state.crew?.aboard ?? [];
  if (aboard.some((x) => isSettler(x.id)))
    return "there are no homes free for the settlers aboard";
  let why = "";
  if (then !== "scrap") {
    const back = wayBack(r, at.id);
    if (!back) why = "fly one back by hand once";
    else {
      const w: Wish = { only: v };
      let go = await planFar(back, 10, { ...w, at: known });
      if (known && typeof go === "string") go = await planFar(back, 10, w);
      if (typeof go !== "string" && go.auto.t0 - worldTime() > SOON) {
        live.next(v, { route, then, ...waiting(go.auto) }); // it stands and waits for the best time
        return undefined;
      }
      const not = typeof go === "string" ? go : await launchFar(back, go, w);
      if (!not) return undefined;
      why = not[0].toLowerCase() + not.slice(1);
    }
    if (then === "home") return why;
  }
  if (aboard.length) return "its crew is aboard";
  if (!engineerAt(at) || !meltsAt(at))
    return why || "taking it apart needs a Mine and people there";
  const x = scrapOf(v);
  if (!x) return "it can't be taken apart";
  done("Taken apart");
  bringTo(at.id, x.kg);
  return undefined;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startRoutes() {
  recorder = new Recorder(() => saveOf().catch(() => null)); // (noteFlight says that it failed)
  setInterval(() => {
    if (started && live)
      for (const i of live.idle.values())
        if (i.v.ferry && !i.v.auto) void goOn(i.v);
    void comeBack();
    void goBack();
    void tripsDone();
    void sendDue();
  }, 5000); // one that was between two trips when the game was closed
  onSimEvent((e) => {
    if (e.type !== "limit") return;
    void sendDue(); // at once: the clock is waiting
    void goBack();
  });
}
