/**
 * worldViews.ts: what mods see of the world (ctx.ships, sites, bodies, ahead and ground): every ship, launch site and
 * planet, in the same coordinates (the root frame's), now or at a time to come.
 */
import type {
  BodyView,
  BuildingView,
  CrewView,
  DockedView,
  JointView,
  PartView,
  PowerView,
  SiteView,
} from "../plugins/api";
import { awayOn, crewLevel, resting, roster } from "../crew/roster";
import { actionsOf, looked, rangeOf } from "../modules";
import type { JointState } from "../modules/joints";
import { jointIn, linksIn } from "../modules/joints";
import type { BehaviourJson } from "../plugins/formats";
import { buildingOf, type Built } from "../terrain/base";
import { isPad, runwayOf } from "../terrain/ground";
import { faultsOf } from "../gate/physics";
import { partDef } from "../vessel/catalog";
import { toList } from "../world/basePlan";
import {
  idleView,
  partsOn,
  type Piece,
  type ShipView,
} from "../plugins/shipViews";
import type { FlightSave } from "../sim/protocol";
import type { Track } from "../sim/idle";
import { orbitPoint } from "../vessel/moor";
import {
  BODIES,
  TELLUS,
  WORLDS,
  bodyPos,
  lowHeight,
  spin,
  toOrbit,
} from "../sim/bodies";
import { poleOf } from "../sim/pole";
import { propagate } from "../sim/kepler";
import { predict } from "../sim/predict";
import { landCost, tripCost } from "../sim/transfer";
import type { Snapshot } from "../sim/protocol";
import { add, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { groundHeight, sampleTerrain } from "../terrain/height";
import { deckAt } from "../render/pads";
import { hasGround } from "../world/sites";
import { sites } from "../terrain/sites";
import type { PanelPlace } from "../ui/modPanels";
import { titleScreen } from "../plugins/title";
import type { Craft } from "../vessel/craft";
import { designOf, type Design } from "../vessel/shipPlan";
import { appMode, craft, infraOn, live, mapMode, snap } from "./ctx";
import { atBody, turnedAbout } from "../sim/axis";
import { lostIn } from "../sim/switches";
import { onShip } from "./partMenus";

/** The screen there is, for the panels of mods. Null: one they have no business on. */
export function panelPlace(): PanelPlace | null {
  if (titleScreen.covers || infraOn) return null;
  if (appMode === "editor") return "builder";
  return snap ? (mapMode ? "map" : "flight") : null;
}
const now = () => snap?.t ?? live.world.t;

/** What stands at a site: worked out once for each list of buildings (a change makes a new list). */
const standing = new WeakMap<Built[], BuildingView[]>();
const NONE: Built[] = [];
function buildingsOf(built: Built[] = NONE): BuildingView[] {
  let out = standing.get(built);
  if (!out) {
    out = toList(built).map((x) => {
      const way = runwayOf(x.kind);
      return {
        id: x.id!,
        kind: x.kind,
        name: buildingOf(x.kind).name,
        north: x.north!,
        east: x.east!,
        faces: x.faces!,
        ...(x.open && { open: true }),
        ...(isPad(x) && { pad: true }),
        ...(way && { runway: { long: 2 * way.half, wide: 2 * way.tar[1] } }),
      };
    });
    standing.set(built, out);
  }
  return out;
}
export const sitesAt = (t = now()): SiteView[] =>
  sites().map((s) => ({
    id: s.id,
    name: s.name,
    body: s.body,
    position: deckAt(s, t),
    buildings: buildingsOf(s.built),
  }));
export const bodiesAt = (t = now()): BodyView[] =>
  WORLDS.map((b) => {
    const { leave, enter } = tripCost(TELLUS, b);
    return {
      id: b.id,
      name: b.name,
      radius: b.radius,
      mu: b.mu,
      space: b.railsFloor,
      low: lowHeight(b),
      to_orbit: toOrbit(b),
      land_cost: landCost(b),
      trip_cost: { leave, enter },
      solid: hasGround(b.id),
      soi: b.soi,
      position: bodyPos(b, t),
      pole: poleOf(b),
    };
  });
/** What a wall needs to work out where a body is at any time without asking: its orbit round its parent, and its turning. */
export const wayOf = (b: (typeof WORLDS)[number]) => ({
  parent: b.parent,
  orbit: b.orbit && b.parent !== null ? { ...b.orbit } : undefined,
  turn: {
    phase: b.spinPhase,
    period: b.rotationPeriod,
    tilt: b.tilt,
    tiltTurn: b.tiltTurn,
  },
});
/** The bodies as the news `bodies` tells them: with their orbits. */
export const bodiesNews = () =>
  bodiesAt().map((b) => ({ ...b, ...wayOf(BODIES[b.id]) }));
/** The 200 ships nearest the one flown, as the news `ships` tells them. A coasting ship has its way and no position. */
export function shipsNews() {
  const all = shipViews();
  const at = all[0]?.position;
  const near = at
    ? [...all].sort(
        (a, b) => len(sub(a.position, at)) - len(sub(b.position, at)),
      )
    : all;
  return near.slice(0, 200).map((v) => ({
    id: v.id,
    name: v.name,
    flying: v.flying,
    body: v.body,
    landed: v.landed,
    crewed: v.crewed,
    powered: v.powered,
    ...(v.orbit ? { orbit: v.orbit } : { position: v.position }),
    // The parts that carry a mod's own module (comms.antenna): kind, settings and state.
    parts: v.parts
      .filter((x) => Object.keys(x.modules).some((m) => m.includes(".")))
      .map((x) => ({
        index: x.index,
        id: x.id,
        modules: x.modules,
        state: x.state,
      })),
  }));
}
const over = (body: number, r: Vec3, at: number) => ({
  body,
  place: atBody(BODIES[body], at, norm(r)),
  altitude: len(r) - BODIES[body].radius,
});
/** Where the ship being flown is, about which body. */
type Course = (t: number) => { body: number; r: Vec3 };
function flownView(s: Snapshot, t: number, course?: Course): ShipView {
  const { body, r } = course?.(t) ?? s;
  return {
    id: live?.active?.id ?? "",
    name: live?.active?.name ?? craft.name,
    flying: true,
    body,
    landed: s.mode === "landed",
    position: add(bodyPos(BODIES[body], t), r),
    crewed: s.crew.aboard.length > 0,
    powered: !s.power?.dead,
    parts: partsOn(
      craft,
      s.stageIdx,
      [...lostIn(s.switches)],
      s.mods,
      s.broken,
    ),
    orbit: s.mode === "rails" ? railsPath(s) : undefined,
    over: (at) =>
      over(
        s.body,
        s.mode === "rails"
          ? propagate(s.r, s.v, at - s.t, BODIES[s.body].mu).r
          : turnedAbout(
              BODIES[s.body],
              s.r,
              s.mode === "landed"
                ? spin(BODIES[s.body], at) - spin(BODIES[s.body], s.t)
                : 0,
            ),
        s.mode === "rails" || s.mode === "landed" ? at : s.t,
      ),
  };
}
const piece = (p: Piece): Piece => ({
  body: p.body,
  t0: p.t0,
  r0: p.r0,
  v0: p.v0,
});
/** The way of the ship flown on rails, worked out again only when it has left it (a burn, a change of body). */
let rails: Piece[] = [];
function railsPath(s: Snapshot): Piece[] {
  const p = rails.reduce<Piece | null>(
    (on, x) => (s.t >= x.t0 ? x : on),
    rails[0] ?? null,
  );
  if (p?.body === s.body) {
    const at = propagate(p.r0, p.v0, s.t - p.t0, BODIES[p.body].mu).r;
    if (len(sub(at, s.r)) < 1 + len(s.r) * 1e-6) return rails;
  }
  rails = predict(s.body, s.r, s.v, s.t, 6).map(piece);
  return rails;
}
/** An idle ship's way: its track's pieces, or its state's own while none is worked out. Nothing on the ground or while it replays a burn. */
function idleWay(s: FlightSave, track: Track | null): Piece[] | undefined {
  if (s.mode === "landed" || track?.play) return undefined;
  return (
    track?.patches ?? [
      { body: s.body, t0: s.t, r0: orbitPoint(s.r, s.dock), v0: s.v },
    ]
  )
    .slice(0, 4)
    .map(piece);
}
const flownNow = () =>
  appMode === "flight" && snap && snap.mode !== "destroyed" ? snap : null;
/** Every ship: the one being flown, then the others. */
export function shipViews(t = now(), course?: Course): ShipView[] {
  const out: ShipView[] = [];
  const s = flownNow();
  if (s) out.push(flownView(s, course ? t : s.t, course));
  for (const i of live?.idle.values() ?? []) {
    if (!i.craft || live.falling(i, t)) continue;
    const p = live.pose(i, t);
    out.push({
      id: i.v.id,
      name: i.v.name,
      flying: false,
      body: p.body,
      landed: i.v.state.mode === "landed",
      position: add(bodyPos(BODIES[p.body], t), p.r),
      crewed: !!i.v.state.crew?.aboard.length,
      orbit: idleWay(i.v.state, i.track),
      over: (at) => {
        const q = live.pose(i, Math.max(i.v.state.t, at));
        return over(q.body, q.r, Math.max(i.v.state.t, at));
      },
      ...idleView(i.craft, i.v.state, i.track, now()),
    });
  }
  return out;
}

/** The way of the ship being flown if nothing pushes it: round its body, and on into the pull of others. */
function coasting(s: Snapshot): Course {
  const B = BODIES[s.body];
  if (s.mode === "landed")
    return (t) => ({
      body: s.body,
      r: turnedAbout(B, s.r, spin(B, t) - spin(B, s.t)),
    });
  const path = predict(s.body, s.r, s.v, s.t, 6);
  return (t) => {
    const p = path.reduce((on, x) => (t >= x.t0 ? x : on), path[0]);
    return {
      body: p.body,
      r: propagate(p.r0, p.v0, t - p.t0, BODIES[p.body].mu).r,
    };
  };
}
/** The world as it will be, for any time to come: the ship flown coasts. */
export function ahead(): (t: number) => {
  ships: ShipView[];
  sites: SiteView[];
  bodies: BodyView[];
} {
  const s = flownNow();
  const course = s ? coasting(s) : undefined;
  return (t) => ({
    ships: shipViews(t, course),
    sites: sitesAt(t),
    bodies: bodiesAt(t),
  });
}

/** How high the ground is at a place (planet-fixed, unit length), and whether a sea lies over it. */
export function groundAt(body: number, place: Vec3) {
  const B = BODIES[body];
  const d = norm(place);
  const height = groundHeight(body, d, B.radius);
  // The steepest of two ways across 40 m, at right angles.
  const a = norm(Math.abs(d[1]) < 0.9 ? [d[2], 0, -d[0]] : [0, -d[2], d[1]]);
  const b: Vec3 = [
    d[1] * a[2] - d[2] * a[1],
    d[2] * a[0] - d[0] * a[2],
    d[0] * a[1] - d[1] * a[0],
  ];
  const at = (way: Vec3, m: number) =>
    groundHeight(body, norm(add(d, scale(way, m / B.radius))), B.radius);
  const rise = Math.hypot(at(a, 20) - at(a, -20), at(b, 20) - at(b, -20)) / 40;
  return {
    height,
    // (groundHeight stops at sea level: the bed under it says whether this is sea)
    water: !!B.ocean && height <= 0 && sampleTerrain(body, d, B.radius).h < 0,
    slope: (Math.atan(rise) * 180) / Math.PI,
  };
}

let seen = { text: "", at: -Infinity, design: null as Design | null };
/** The ship in the builder as mods see it: a copy, looked at anew a few times a second. null: nothing is there, or it can't be worked out. */
export function designNow(c: Craft): Design | null {
  const at = performance.now();
  if (at - seen.at < 250) return seen.design;
  const text = JSON.stringify(c);
  if (text === seen.text) {
    seen.at = at;
    return seen.design;
  }
  let design: Design | null = null;
  try {
    const copy = JSON.parse(text) as Craft;
    if (copy.parts.length) design = designOf(copy);
  } catch {
    // parts of a mod that is gone
  }
  seen = { text, at, design };
  return design;
}

/** The ship flown, for what follows: null in the builder, or once it is destroyed. */
const inFlight = () =>
  appMode === "flight" && snap && snap.mode !== "destroyed" ? snap : null;
/** Everybody hired, and where they are. */
export function crewNow(): CrewView[] {
  const s = inFlight();
  const ship = live.active?.name;
  return roster().map((c): CrewView => {
    const who = {
      id: c.id,
      name: c.name,
      role: c.role,
      level: crewLevel(c.id),
    };
    const at = s?.crew.aboard.find((x) => x.id === c.id);
    if (at)
      return { ...who, state: "aboard", ship, part: at.part, seat: at.seat };
    if (s?.crew.out.some((x) => x.id === c.id))
      return { ...who, state: "outside", ship };
    const away = awayOn(c.id);
    if (away) return { ...who, state: "away", ship: away };
    return { ...who, state: resting(c.id) ? "resting" : "free" };
  });
}
/** What holds the ship flown to others docked into it. */
export function dockedNow(): DockedView[] {
  const s = inFlight();
  if (!s) return [];
  return craft.joints
    .filter((j) => onShip(j.part) && onShip(j.parent))
    .map((j) => ({
      part: j.part,
      parent: j.parent,
      ships: [craft.parts[j.part].ship, craft.parts[j.parent].ship].map(
        (n) => n ?? "",
      ),
      grabbed: j.claw !== undefined,
    }));
}
export function powerNow(): PowerView | null {
  const p = inFlight()?.power;
  if (!p) return null;
  const { charge, cap, make, use, sun, level } = p;
  return { charge, cap, make, use, sun, level: p.dead ? 3 : (level ?? 0) };
}
/** The parts still on the ship flown. */
export const partsNow = (): PartView[] =>
  !inFlight()
    ? []
    : craft.parts.flatMap((p, part) => {
        const d = partDef(p.def);
        return onShip(part)
          ? [
              {
                part,
                id: d.id,
                name: d.name,
                kind: d.kind,
                faults: faultsOf(d),
              },
            ]
          : [];
      });
/** Those of an arm written as data (modules/behave.ts): each is where one of its values is, which goes to where a control of its menu is set, or a formula says. */
function armJoints(
  part: number,
  modules: Record<string, object>,
  arm: BehaviourJson,
  now: Record<string, unknown>,
): JointView[] {
  const all = linksIn(modules).map((x): JointView => {
    const at = Number(now[x.by] ?? 0);
    const { to: goal, rate } = arm.values?.[x.by] ?? {};
    const c = typeof goal === "string" ? arm.controls?.[goal.trim()] : null;
    const to = c && goal ? Number(now[(goal as string).trim()]) : at;
    return {
      part,
      kind: x.slides ? "piston" : "hinge",
      at,
      to,
      ...(typeof rate === "number" && { speed: rate }),
      ...(c && { min: c.min ?? 0, max: c.max ?? 100, control: c.label }),
      unit: x.slides ? "m" : "°",
      moving: Math.abs(at - to) > 1e-6,
      stuck: false,
    };
  });
  // One without a control of its own follows the others.
  const busy = all.some((j) => j.moving);
  return all.map((j) => (j.control ? j : { ...j, moving: busy }));
}
/** The robotic joints of the ship flown. */
export function jointsNow(): JointView[] {
  const s = inFlight();
  if (!s) return [];
  return craft.parts.flatMap((p, part): JointView[] => {
    const d = partDef(p.def);
    const arm = d.modules?.behave as BehaviourJson | undefined;
    if (arm?.joints?.length && onShip(part))
      return armJoints(part, d.modules!, arm, s.mods?.[part]?.behave ?? {});
    const kind = jointIn(d.modules)?.module;
    const now = kind && (s.mods?.[part]?.[kind] as JointState | undefined);
    if (!kind || !now || !onShip(part)) return [];
    const set = d.modules![kind];
    const move = looked(kind, (m) => actionsOf(m, set).to, null);
    if (!move?.slider) return [];
    const { min, max, unit } = rangeOf(move.slider, set);
    const { at, to, speed, over } = now;
    return [
      {
        part,
        kind,
        at,
        to,
        speed,
        min,
        max,
        unit: (unit ?? "").trim(),
        moving: at !== to,
        stuck: over,
        control: move.label(set, now),
      },
    ];
  });
}
