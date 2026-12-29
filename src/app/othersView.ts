/** Other ships on screen, everyone else's among them, and the bases built of material. */
import { surfaceHeight } from "../terrain/height";
import { type WorldSite, type Vessel } from "../world/store";
import { type Vec3, len, scale, norm, sub, add, dot } from "../sim/vec";
import {
  earning,
  snap,
  craft,
  appMode,
  editor,
  partMenu,
  live,
  fleet,
  othersFleet,
  mapMode,
  others,
  browsing,
  targetShip,
  BY_BASE,
  setPickedShip,
  targetPart,
  pickedShip,
  shipLines,
  setLoading,
  changing,
} from "./ctx";
import { online } from "./online";
import { crewMember } from "../crew/roster";
import { ask } from "../ui/worlds";
import { fromPad, siteById, HOME, placed } from "../terrain/sites";
import { freeSpots } from "../world/routes";
import { standing as standingBy } from "./routes";
import { takesRoom } from "./wrecks";
import { shareBeams } from "./beams";
import {
  BODIES,
  bodyPos,
  surfaceVelocity,
  bodyVel,
  sunAt,
  nightHours,
} from "../sim/bodies";
import { standing } from "./leaving";
import { type Other } from "../world/others";
import { onSimEvent } from "../sim/events";
import { focusBody, fillLine } from "./targeting";
import {
  EVERY,
  NO_END,
  type FlightSave,
  type Snapshot,
  type Depot,
} from "../sim/protocol";
import { type MenuRow } from "../ui/partMenu";
import {
  canShare,
  deal,
  fed,
  lend,
  lends,
  marks,
  onGrid,
  plugged,
  spared,
  type Powered,
} from "../world/grid";
import {
  MATERIAL,
  SLACK,
  bring,
  left,
  short,
  newStock,
  freely,
  peopleOf,
  pump,
} from "../world/stock";
import {
  SUN_AVG,
  balance,
  settle,
  writeUp,
  type Ground,
} from "../world/colony";
import { powerOfBase, buildingOf, isKind, type Built } from "../terrain/base";
import { depositAt } from "../../plugins/isru/deposits";
import { fmtKg, type Work } from "../vessel/resources";
import { partDef, packedUp } from "../vessel/catalog";
import { CAPSULES } from "../render/capsuleSpec";
import { type Idle } from "../world/live";
import { atBody, atWorld } from "../sim/axis";
import { elements } from "../sim/kepler";
import { isBehind } from "../render/bodyOrbits";
import { fmtDist, fmtTime } from "../ui/hud";
import { relW, toScreen } from "./nodePanel";
import { type Patch } from "../sim/predict";
import { safeText } from "../vessel/partFile";
import { stretchAt } from "../world/course";
import { deckAt } from "../render/pads";
import { padOf } from "./launching";
import { send, tellDepots } from "./simLink";
import { applyHold, FUEL, holdOf, MONO, move } from "../vessel/cargo";
import { cargoMoved } from "./safe";
import { structureKg } from "../sim/massItems";
import { attachedAt, type Compiled } from "../vessel/craft";
import { aimAt, html } from "./ownShips";
import { flyAgain, routeOf } from "./routes";
import type { MapLine } from "../render/mapLines";
import type { Track } from "../sim/idle";
import { propagate } from "../sim/kepler";
import { openMap } from "./builderMap";
import { look, noteFlight } from "./openWorld";
import { toggleMap } from "./keyboard";
import { marker } from "./frameHud";
import { worldTime, ownSites } from "./worldNow";

// ---- Other ships on screen ----

/** Where an idle ship is: r, v in the root frame, r0, v0 about its body. orbit: it is in one. */
export function shipWorld(id: string, t: number) {
  const pad = siteAimed(id);
  if (pad) {
    const B = BODIES[pad.body];
    const r0 = atWorld(B, t, scale(pad.up, B.radius + pad.deck));
    const v0 = surfaceVelocity(B, r0);
    return {
      body: pad.body,
      r0,
      v0,
      r: add(bodyPos(B, t), r0),
      v: add(bodyVel(B, t), v0),
      orbit: false,
    };
  }
  const spot = spotAimed(id);
  if (spot) {
    const B = BODIES[spot.body];
    const high = surfaceHeight(spot.body, spot.at, B.radius);
    const r0 = atWorld(B, t, scale(spot.at, B.radius + high));
    const v0 = surfaceVelocity(B, r0);
    return {
      body: spot.body,
      r0,
      v0,
      r: add(bodyPos(B, t), r0),
      v: add(bodyVel(B, t), v0),
      orbit: false,
    };
  }
  const i = live.idle.get(id);
  const o = others.idle.get(id);
  const s = o && others.seen(o, t);
  if (!i && s?.is !== "here") return null;
  const p = i ? live.pose(i, t) : (s as Extract<typeof s, { is: "here" }>);
  const B = BODIES[p.body];
  return {
    body: p.body,
    r0: p.r,
    v0: p.v,
    r: add(bodyPos(B, t), p.r),
    v: add(bodyVel(B, t), p.v),
    orbit: i ? i.v.state.mode !== "landed" : !!others.path(o!, t),
  };
}

/** A launch site or base aimed at goes by this id among the ships. */
export function siteAimed(id: string | null) {
  if (!id?.startsWith("site:")) return null;
  const p = siteById(id.slice(5));
  return p.id === id.slice(5) ? p : null;
}

/** A place marked on the ground map goes by this id among them. */
export const spotAimed = (id: string | null) =>
  (id?.startsWith("spot:") &&
    live.world.spots?.find((x) => x.id === id.slice(5))) ||
  null;

/** Where Land and a flight from place to place come down, and the ring is drawn. at: planet-fixed, unit length; null: no room is left there. */
interface GroundAim {
  body: number;
  at: Vec3 | null;
  /** All it could be: `at` is the first. */ free: Vec3[];
  name: string;
  /** By the pad of a base; else a place picked on the ground. */ base: boolean;
}
let groundAim: { id: string; t: number; aim: GroundAim | null } | null = null;
/** The place on the ground aimed at: the one picked, or the first free one by the base's pad (ships come and go: looked at once a second). */
export function groundAimed(): GroundAim | null {
  const id = targetShip;
  const now = performance.now();
  if (!id || !snap) return null;
  if (groundAim?.id === id && now - groundAim.t < 1000) return groundAim.aim;
  const base = siteAimed(id);
  const spot = spotAimed(id);
  let aim: GroundAim | null = null;
  if (spot)
    aim = {
      body: spot.body,
      at: spot.at,
      free: [spot.at],
      name: spot.name,
      base: false,
    };
  else if (base) {
    const R = BODIES[base.body].radius;
    const free = freeSpots(base, [
      ...standingBy(
        [...live.idle.keys(), ...others.idle.keys()].filter(takesRoom),
        base,
        snap.t,
      ),
      ...live.all
        .filter((v) => v.auto && routeOf(v.auto)?.to === base.id)
        .map((v) => v.auto!.spot),
    ]).map((x) => {
      const [n, e] = x.map((m) => m / R);
      return norm(fromPad(base, [Math.sqrt(1 - n * n - e * e), n, -e]));
    });
    aim = {
      body: base.body,
      at: free[0] ?? null,
      free,
      name: base.name,
      base: true,
    };
  }
  groundAim = { id, t: now, aim };
  return aim;
}

/** Of one's own ships, or of somebody else's that can be seen (null: neither). */
export function shipName(id: string): string | null {
  if (id.startsWith("site:")) return siteAimed(id)?.name ?? null;
  if (id.startsWith("spot:")) return spotAimed(id)?.name ?? null;
  const o = others.idle.get(id);
  return (
    live.idle.get(id)?.v.name ?? (o && others.visible(o) ? o.news.name : null)
  );
}
export function shipPath(id: string, t: number): Patch[] | null {
  const o = others.idle.get(id);
  return live.idle.get(id)?.track?.patches ?? (o ? others.path(o, t) : null);
}

// ---- Flights by themselves, on the map ----

let autosOn = true;
try {
  autosOn = localStorage.getItem("spacerace.autos") !== "off";
} catch {
  /* shown */
}
/** The map's switch for them. null: there are none to show or hide. */
export function autosRow(): MenuRow | null {
  if (![...live.idle.values()].some((i) => i.v.auto)) return null;
  return {
    kind: "toggle",
    label: "Show automatic flights",
    on: autosOn,
    act: () => {
      autosOn = !autosOn;
      localStorage.setItem("spacerace.autos", autosOn ? "on" : "off");
    },
  };
}
/** Is it one that is hidden now? What is picked or aimed at always shows. */
export const autoHidden = (v: Vessel) =>
  !autosOn && !!v.auto && v.id !== pickedShip && v.id !== targetShip;
const autoWays = new WeakMap<Track, { body: number; t: number; r: Vec3 }[]>();
/** The way of each, from where it is now on: long and short dashes in turn, thin and faint. No other line looks so. */
export function autoLines(t: number): MapLine[] {
  const out: MapLine[] = [];
  for (const { v, track } of live.idle.values()) {
    if (!v.auto || !track || track.play || autoHidden(v)) continue;
    let pts = autoWays.get(track);
    if (!pts) {
      pts = track.patches.flatMap((p) => {
        const T = Math.min(
          p.t1 - p.t0,
          p.el.e < 1 ? p.el.period : Infinity, // (once round says it all)
        );
        const { mu } = BODIES[p.body];
        const n = 96;
        return Array.from({ length: isFinite(T) ? n + 1 : 0 }, (_, k) => ({
          body: p.body,
          t: p.t0 + (T * k) / n,
          r: propagate(p.r0, p.v0, (T * k) / n, mu).r,
        }));
      });
      autoWays.set(track, pts);
    }
    const goesRound = track.patches.length === 1 && track.patches[0].el.e < 1;
    for (let k = 1; k < pts.length; k++) {
      const [a, b] = [pts[k - 1], pts[k]];
      if (a.body !== b.body || k % 6 === 4 || k % 6 === 0) continue;
      if (b.t < t && !goesRound) continue;
      const at = bodyPos(BODIES[a.body], t);
      out.push({
        from: add(at, a.r),
        to: add(at, b.r),
        color: 0x9fe8c0,
        opacity: 0.35,
      });
    }
  }
  return out;
}

/** The ships under each marker. */
export const markedShips = new Map<string, string[]>();
export function drawShips(t: number, camWorld: Vec3, s: Snapshot) {
  markedShips.clear();
  const mark = (ids: string[], cls: string, text: string, at: Vec3) => {
    const id = `ship${ids[0]}`;
    markedShips.set(id, ids);
    marker(
      id,
      `ship ${cls}`,
      `<i></i><span>${safeText(text).replace(/&/g, "&amp;")}</span>`,
      relW(at),
      true,
    );
  };
  if (!mapMode) {
    const v0 = add(bodyVel(BODIES[s.body], t), s.v);
    for (const { i, dist, at, near, quiet } of fleet.inSight()) {
      const tgt = i.v.id === targetShip;
      // Right beside it, it speaks for itself; debris is never named unasked.
      if (((near && dist < 60) || quiet) && !tgt) continue;
      mark(
        [i.v.id],
        `${near ? "near" : "far"}${tgt ? " tgt" : ""}${i.v.person ? " person" : ""}`,
        `${i.v.name} · ${fmtDist(dist)}${tgt ? ` · ${len(sub(v0, shipWorld(i.v.id, t)!.v)).toFixed(1)} m/s` : ""}`,
        at,
      );
    }
    return;
  }
  const groups: {
    x: number;
    y: number;
    ids: string[];
    at: Vec3;
    behind: boolean;
    auto: boolean;
    person: boolean;
  }[] = [];
  for (const i of live.idle.values()) {
    if (!i.craft || autoHidden(i.v)) continue;
    const auto = !!i.v.auto;
    const person = !!i.v.person; // (a mark of their own shape)
    const w = shipWorld(i.v.id, t)!;
    const p = toScreen(relW(w.r));
    if (!p) continue;
    const behind = isBehind(w.body, w.r, t, camWorld); // never counted with one in front
    const g = groups.find(
      (g) =>
        g.behind === behind &&
        g.auto === auto &&
        g.person === person &&
        Math.hypot(g.x - p[0], g.y - p[1]) < 18,
    );
    if (g) g.ids.push(i.v.id);
    else
      groups.push({
        x: p[0],
        y: p[1],
        ids: [i.v.id],
        at: w.r,
        behind,
        auto,
        person,
      });
  }
  for (const g of groups) {
    const tgt = targetShip !== null && g.ids.includes(targetShip);
    const one = live.idle.get(g.ids[0])!.v;
    // A person by a ship is marked above it: on the same spot only one of the two could be clicked.
    const beside =
      g.person &&
      groups.some(
        (o) =>
          !o.person &&
          o.behind === g.behind &&
          Math.hypot(o.x - g.x, o.y - g.y) < 18,
      );
    mark(
      g.ids,
      `${tgt ? "tgt" : ""}${g.behind ? " behind" : ""}${g.auto ? " auto" : ""}${g.person ? " person" : ""}${beside ? " beside" : ""}`,
      g.ids.length > 1
        ? `${g.ids.length} ${g.person ? "crew" : g.auto ? "flights" : "ships"}`
        : one.name,
      g.at,
    );
  }
}

// ---- Everyone else's ships (src/world/others.ts) ----

/** Marks of others' ships, and of their launch sites, on the map at most. */
export const MOST_OTHERS = 80;
interface Bunch {
  ships: Other[];
  behind: boolean;
}

/** Gathered a few hundred a frame, as there may be thousands: shown when all have been. */
let bunches: Bunch[] = [];
let gathering = { all: [] as Other[], i: 0, at: new Map<string, Bunch>() };
export const markedOthers = new Map<string, Other[]>();
function otherWorld(o: Other, t: number) {
  const s = others.seen(o, t);
  return s.is === "here"
    ? { s, at: add(bodyPos(BODIES[s.body], t), s.r) }
    : null;
}
export function drawOthers(t: number, camWorld: Vec3) {
  markedOthers.clear();
  const mark = (ships: Other[], cls: string, text: string, at: Vec3) => {
    const id = `other${ships[0].key}`;
    const a = others.agencyOf(ships[0]);
    const one = ships.every((o) => o.news.a === ships[0].news.a);
    markedOthers.set(id, ships);
    marker(
      id,
      `ship other ${cls}`,
      `<i style="--who:${(one && a?.color) || "#c9d2dc"}"></i><span>${html(text)}${one && a ? `<small>${html(a.name)}</small>` : ""}</span>`,
      relW(at),
      true,
    );
  };
  if (!mapMode) {
    for (const { i, dist, at, near } of othersFleet.inSight()) {
      if (!near || dist >= 60) {
        mark(
          [i],
          `${near ? "near" : "far"}${others.seen(i, t).is === "here" ? "" : " behind"}`,
          `${i.news.name} · ${fmtDist(dist)}`,
          at,
        );
      }
    }
    return;
  }
  for (let n = 0; n < 400 && gathering.i < gathering.all.length; n++) {
    const o = gathering.all[gathering.i++];
    const w = others.visible(o) ? otherWorld(o, t) : null;
    const p = w && toScreen(relW(w.at));
    if (
      !p ||
      p[0] < -20 ||
      p[1] < -20 ||
      p[0] > innerWidth + 20 ||
      p[1] > innerHeight + 20
    )
      continue;
    const behind = isBehind(w.s.body, w.at, t, camWorld);
    const key = `${behind}${Math.round(p[0] / 24)},${Math.round(p[1] / 24)}`;
    const b = gathering.at.get(key);
    if (b) b.ships.push(o);
    else gathering.at.set(key, { ships: [o], behind });
  }
  if (gathering.i >= gathering.all.length) {
    bunches = [...gathering.at.values()]
      .sort((a, b) => b.ships.length - a.ships.length)
      .slice(0, MOST_OTHERS);
    gathering = { all: [...others.idle.values()], i: 0, at: new Map() };
  }
  for (const b of bunches) {
    const first = others.idle.get(b.ships[0].key);
    const w = first && others.visible(first) && otherWorld(first, t);
    if (w) {
      mark(
        [first, ...b.ships.slice(1)],
        `${b.behind ? "behind" : w.s.sure ? "" : "guess"}`,
        b.ships.length > 1 ? `${b.ships.length} ships` : first.news.name,
        w.at,
      );
    }
  }
}

/** What is known of it at the player's time. */
export function whereOther(o: Other, t: number): string {
  const s = others.seen(o, t);
  if (s.is === "ahead") return `${fmtTime(s.by)} ahead of you`;
  if (s.is === "gone")
    return online?.hides(o.news.a) ? "Gone" : `Gone: ${s.why}`;
  if (s.is === "undecided") {
    return s.last.on === "power"
      ? `Last seen under thrust at ${BODIES[s.last.body].name}, ${fmtTime(t - s.since)} ago`
      : s.last.on === "coast"
        ? `Last seen coming down on ${BODIES[s.last.body].name}`
        : "";
  }
  const B = BODIES[s.body];
  const now = o.news.course.stretches[stretchAt(o.news.course, t)];
  if (now.on === "ground") return `On the ground on ${B.name}`;
  if (s.underPower) return `Under thrust at ${B.name}`;
  const el = elements(s.r, s.v, B.mu);
  return el.e >= 1
    ? `Passing ${B.name}`
    : `Orbiting ${B.name}, ${fmtDist(el.periapsis - B.radius)} × ${fmtDist(el.apoapsis - B.radius)}`;
}
export function othersMenu(ships: Other[], x: number, y: number) {
  if (ships.length > 1) {
    return partMenu.show(x, y, () => ({
      title: `${ships.length} ships`,
      sub: "",
      rows: ships.slice(0, 30).map((o) => ({
        kind: "button" as const,
        label: o.news.name,
        act: () => othersMenu([o], x, y),
      })),
    }));
  }
  const key = ships[0]?.key;
  if (!key) return;
  setPickedShip(key);
  partMenu.show(x, y, () => {
    const o = others.idle.get(key) ?? ships[0];
    const t = worldTime();
    const a = others.agencyOf(o);
    const s = others.seen(o, t);
    return {
      title: o.news.name,
      sub: a?.name ?? "",
      rows: [
        { kind: "info", text: whereOther(o, t) },
        ...(browsing || s.is !== "here"
          ? []
          : [targetButton(key), ...(online?.dock.rows(key) ?? [])]),
        ...(online?.shipRows(o, t) ?? []),
      ],
    };
  });
}
export async function showOther(o: Other, body: number) {
  if (appMode !== "flight") await openMap();
  else if (!mapMode) toggleMap();
  if (!mapMode) return;
  setPickedShip(o.key);
  focusBody(body);
}
export function agencyName(id: string) {
  return online?.nameOf(id) ?? "Another agency";
}
export const targetButton = (id: string): MenuRow => {
  const on = targetShip === id && targetPart === null;
  return {
    kind: "button",
    label: on ? "Clear target" : "Set target",
    act: () => {
      partMenu.hide();
      aimAt(on ? null : id);
    },
  };
};

/** The launch site one is at: on the ground by its pad, or in the builder there. */
export function atBase() {
  if (browsing || appMode === "editor")
    return ownSites().find((o) => o.id === live.world.site);
  const s = snap;
  return s?.mode !== "landed"
    ? undefined
    : ownSites().find(
        (o) =>
          o.body === s.body &&
          len(
            sub(
              deckAt(siteById(o.id), s.t),
              add(bodyPos(BODIES[s.body], s.t), s.r),
            ),
          ) < BY_BASE,
      );
}

/** Something moves it off its orbit: engines, thrusters or air. Beside another ship it can be simulated though it only coasts. */
export const pushed = (s: Snapshot) =>
  s.mode === "flight" &&
  (s.thrust > 0 ||
    !!s.rcs?.fire.slice(3).some(Boolean) ||
    len(s.r) - BODIES[s.body].radius < BODIES[s.body].railsFloor);

/** The orbits of other ships that the map shows now. */
let shownNow: { ship: string; p: Patch }[] = [];
export const orbitsShown = () => shownNow;
/** Map: the orbits of the ship picked and of the target. */
const orbitOf: (string | null)[] = [null, null];
export function shipOrbits(t: number) {
  shownNow = [];
  [pickedShip, targetShip === pickedShip ? null : targetShip].forEach(
    (id, k) => {
      const o = id === null ? undefined : others.idle.get(id);
      const l = shipLines[k];
      const p =
        !mapMode || id === null || (o && !others.visible(o))
          ? undefined
          : shipPath(id, t)?.reduce((b, x) => (t >= x.t0 ? x : b));
      if (!p) {
        l.visible = false;
        orbitOf[k] = null;
        return;
      }
      const key = `${id}:${p.t0}:${snap?.body}:${Math.floor(performance.now() / 8000)}`;
      if (orbitOf[k] !== key) {
        orbitOf[k] = key;
        fillLine(l, p, id === targetShip ? 0x7fe0ff : 0x9fe8c0);
      }
      l.visible = true;
      shownNow.push({ ship: id!, p });
    },
  );
}
export function whereIs(v: Vessel): string {
  const i = live.idle.get(v.id);
  const t = worldTime();
  const B = BODIES[i ? live.pose(i, t).body : v.state.body];
  if (v.auto && i?.plan) {
    const r = routeOf(v.auto);
    const what = i.plan.phases[i.at ?? 0].what;
    return `${what === "launch" ? "Taking off for" : what === "landing" ? "Landing at" : "On its way to"} ${r ? siteById(r.to).name : B.name}${v.auto.short ? "" : `, down in ${fmtTime(i.plan.arrive - t)}`}`;
  }
  if (v.state.mode === "landed") {
    const s = padOf(v);
    return s ? `On the pad at ${s.name}` : `Landed on ${B.name}`;
  }
  if (standing(v.state)) return `On the ground on ${B.name}`;
  if (v.state.mode === "flight" && (!i || i.held))
    return `Flying over ${B.name}`;
  const p = i?.track?.patches.reduce((b, x) => (t >= x.t0 ? x : b));
  const el = p?.el ?? elements(v.state.r, v.state.v, B.mu);
  if (i?.track?.stop) {
    return t >= i.track.stop
      ? `Coming down on ${B.name}`
      : `Reaches ${BODIES[i.track.patches[i.track.patches.length - 1].body].name} in ${fmtTime(i.track.stop - t)}`;
  }
  const tied = online?.dock.partners(v);
  if (tied?.length) return `Docked with ${tied.join(" and ")}, over ${B.name}`;
  return el.e >= 1
    ? `Passing ${B.name}`
    : `Orbiting ${B.name}, ${fmtDist(el.periapsis - B.radius)} × ${fmtDist(el.apoapsis - B.radius)}`;
}

// ---- Material, and the bases built of it (world/stock.ts) ----

/** Bases away from home are built of what was brought there: in worlds of one's own, for now. */
export const takesMaterial = (s: { body: number }) =>
  s.body !== HOME.body && flyAgain();

/** One's own base whose books are kept, by unit direction d on this world: in worlds of one's own every base, wherever it stands. */
export function baseBy(body: number, d: Vec3) {
  return ownSites()
    .filter((s) => s.body === body && flyAgain())
    .map((s) => ({ s, m: len(sub(norm(s.dir), d)) * BODIES[body].radius }))
    .filter((x) => x.m < BY_BASE)
    .sort((a, b) => a.m - b.m)[0]?.s;
}
/** One of one's own bases on that body, wherever on it. */
export const colonyOn = (body: number) =>
  flyAgain() ? ownSites().find((s) => s.body === body) : undefined;
export const baseUnder = (v: Vessel) =>
  !v.auto && v.state.mode === "landed" && v.state.pf
    ? baseBy(v.state.body, norm(v.state.pf))
    : undefined;

/** The same, only if it is built of material: elsewhere what is unloaded would be lost. */
export const unloadsAt = (v: Vessel) => {
  const s = baseUnder(v);
  return s && takesMaterial(s) ? s : undefined;
};

// ---- What a base does with time (world/colony.ts) ----

/** The place a base stands in: its ore and its sun. */
export function groundOf(s: WorldSite): Ground {
  const B = BODIES[s.body];
  const d = norm(s.dir);
  return {
    rich: depositAt(B, d, B.radius).rich,
    sun: sunAt(B, scale(d, B.radius), worldTime()).strength,
    night: nightHours(B),
  };
}
/**
 * Its books, written up to this moment: before anything there changes or is read. undefined: nothing works there (the
 * online world, or where things are earned). On the home planet building takes nothing and the depot stays full.
 */
export function booksAt(id: string) {
  const s = live.world.sites.find((x) => x.id === id);
  if (!s || !flyAgain()) return;
  const k = ((live.world.stock ??= {})[id] ??= newStock());
  if (!takesMaterial(s)) freely(k, s.built);
  writeUp(k, s.built, worldTime(), groundOf(s));
  return { site: s, stock: k };
}
/** How a base stands now: what it makes, has and lacks. null: it is no base that works. */
export function balanceAt(id: string) {
  const b = booksAt(id);
  return b ? balance(b.site.built, b.stock, groundOf(b.site)) : null;
}

/** So many people move in at a base (fewer than 0: out), as far as there is room. Returns how many did; 0 where no base works. */
export function settleAt(id: string, n: number): number {
  const b = booksAt(id);
  if (!b) return 0;
  const did = settle(b.stock, b.site.built, worldTime(), groundOf(b.site), n);
  if (did) live.keep();
  return did;
}

/** Can a ship be melted down there? Something there makes material: a Mine or a mod's building, or a ship that works for the base. */
export const meltsAt = (s: { id: string; built?: readonly Built[] }) =>
  (s.built ?? []).some(
    (b) =>
      !live.world.stock?.[s.id]?.hurt?.[b.id] &&
      isKind(b.kind) &&
      buildingOf(b.kind).works?.makes === "material",
  ) || (balanceAt(s.id)?.ships.material ?? 0) > 0;

/** Is there an engineer, in a ship that stands there or outside one, or does somebody live there? */
export const engineerAt = (s: { id: string }) =>
  peopleOf(live.world.stock?.[s.id]) > 0 ||
  live.all.some((v) => {
    const now =
      v === live.active && appMode === "flight" && !browsing ? snap : null;
    const c = now?.crew ?? v.state.crew;
    if (
      ![...(c?.aboard ?? []), ...(c?.out ?? [])].some(
        (x) => crewMember(x.id)?.role === "engineer",
      )
    )
      return false;
    return (
      (now
        ? now.mode === "landed"
          ? baseBy(now.body, norm(atBody(BODIES[now.body], now.t, now.r)))
          : undefined
        : baseUnder(v)
      )?.id === s.id
    );
  });
export const bringTo = (id: string, kg: number) => {
  booksAt(id);
  bring(((live.world.stock ??= {})[id] ??= newStock()), worldTime(), kg);
  live.keep();
};

// ---- Power, which all that stands at a base shares (world/grid.ts) ----

interface Standing {
  state: FlightSave;
  craft: Compiled | null;
  idle?: Idle; // nobody flies it: only such a one can work for the base
  wired: boolean; // on the base's cables (world/grid.ts, plugged)
}
/** Seats of its cabins that a passenger could be put into and nobody has: homes, while it stands there. */
function seatsFree({ state, craft: c }: Pick<Standing, "state" | "craft">) {
  return (c?.parts ?? []).reduce((n, p, part) => {
    const d = partDef(p.def);
    if (
      !d.crew ||
      d.crew.sit ||
      !attachedAt(c!, p.seg, state.stageIdx) ||
      packedUp(p.def, state.mods?.[part]?.deploy?.at ?? 0)
    )
      return n;
    const first = CAPSULES[p.def] ? 1 : 0; // (the pilot's)
    const taken = (state.crew?.aboard ?? []).filter(
      (x) => x.part === part && x.seat >= first,
    ).length;
    return n + Math.max(0, d.crew.seats - first - taken);
  }, 0);
}
/** The same of one ship, with these in its seats. */
export const homesAboard = (
  state: FlightSave,
  craft: Compiled,
  aboard: NonNullable<FlightSave["crew"]>["aboard"],
) => seatsFree({ state: { ...state, crew: { aboard, out: [] } }, craft });
/** A ship nobody flies has these works from now on: what it did with the old ones up to now stays. */
function setWorks(i: Idle, works: Work[]) {
  const s =
    !i.v.auto && i.v.state.mode === "landed" && i.v.state.pf
      ? live.standing(i, worldTime())
      : i.v.state;
  live.dealt(i, { ...s.power!, load: { ...s.power!.load, works } });
}

/** The ships that stand at a base, into its books: what they can spare its buildings, who is aboard to lend a hand, their free seats, and what those that work for it make. Those are noted in working. */
function standAt(base: WorldSite, ships: Standing[], working: Set<string>) {
  const b = booksAt(base.id); // (as they stood until now)
  if (!b) return;
  const ground = groundOf(base);
  const sun = SUN_AVG * Math.max(0, ground.sun);
  // Only those on its cables share power with it; whoever stands by lends a hand all the same.
  const states = ships.filter((x) => x.wired).map((x) => x.state as Powered);
  const own = balance(b.site.built, { ...b.stock, ships: undefined }, ground);
  const made = { material: 0, propellant: 0 };
  for (const { idle, state } of ships) {
    const works = state.power?.load.works;
    if (!idle || !works || !idle.v.lends) continue;
    const to = lend(works, true, own.fuel < own.tank);
    made.material += to.material;
    made.propellant += to.propellant;
    working.add(idle.v.id);
    if (JSON.stringify(to.works) !== JSON.stringify(works))
      setWorks(idle, to.works);
  }
  const power = fed(states, sun, own.left.steady + own.left.sun * sun);
  const tenths = (kg: number) => Math.round(kg * power * 10) / 10;
  const w = Math.round(spared(states, sun) / 100) * 100;
  const crew = ships.reduce(
    (m, x) => m + (x.state.crew?.aboard?.length ?? 0),
    0,
  );
  const homes = ships.reduce((m, x) => m + seatsFree(x), 0);
  const material = tenths(made.material);
  const propellant = tenths(made.propellant);
  const next =
    w || crew || homes || material || propellant
      ? {
          w,
          crew,
          ...(homes && { homes }),
          ...(material && { material }),
          ...(propellant && { propellant }),
        }
      : undefined;
  if (JSON.stringify(b.stock.ships) === JSON.stringify(next)) return;
  if (next) b.stock.ships = next;
  else delete b.stock.ships;
  live.keep();
}

/** By base: what was dealt out last, to whom, and when. */
const dealt = new Map<string, { key: string; t: number }>();
const REDEAL = 6 * 3600; // s: tanks have run dry or filled up since
/** The ship flown has its share since this one was sent. */
let given: string | null = null;
/** Every couple of seconds: has anything come to a base, left it or changed there? */
export function shareAtBases() {
  if (!live || online?.playing() || changing) return;
  if ([...live.idle.values()].some((i) => i.held)) return; // only looked at from the builder
  const t = worldTime();
  const flown = appMode === "flight" ? live.active : null;
  const s = flown && snap?.mode === "landed" ? flown.state : null;
  const on = new Map<string, string>();
  const working = new Set<string>();
  for (const base of ownSites()) {
    const near = (x: FlightSave) =>
      x.body === base.body &&
      !!x.pf &&
      len(sub(norm(base.dir), norm(x.pf))) * BODIES[x.body].radius < BY_BASE;
    // On its cables: by the pad, a building or a road. The rest of those near are with it, but make their own power.
    const at = placed(base);
    const wired = (x: FlightSave) => {
      const d = sub(x.pf!, scale(at.up, dot(x.pf!, at.up)));
      return plugged(base.built, dot(d, at.north), -dot(d, at.z));
    };
    const by = [...live.idle.values()].filter(
      ({ v }) => !v.auto && !on.has(v.id) && canShare(v.state) && near(v.state),
    );
    const idle = by.filter((i) => wired(i.v.state));
    const mine = s && !on.has(flown!.id) && canShare(s) && near(s) ? s : null;
    const me = mine && wired(mine) ? mine : null;
    standAt(
      base,
      [
        ...(mine ? [{ state: mine, craft, wired: !!me }] : []),
        ...by
          .filter((i) => !working.has(i.v.id))
          .map((i) => ({
            state: i.v.state,
            craft: i.craft,
            idle: i,
            wired: idle.includes(i),
          })),
      ],
      working,
    );
    // Where a base doesn't work with time (home), its buildings take none of its power either.
    const b = balanceAt(base.id);
    const { sun, steady, store } = b?.left ?? powerOfBase(base.built);
    const use = Math.round((b?.draws ?? 0) / 100) * 100;
    // (rounded: the sun's share moves with the world, and must not deal the power out anew each time)
    const works = {
      sun: Math.round(sun / 100) * 100,
      steady: Math.round(steady / 100) * 100,
      store,
      ...(use && { use }),
    };
    if (idle.length + (me ? 1 : 0) + (works.store || use ? 1 : 0) < 2) continue;
    if (!idle.length && !me) continue;
    for (const { v } of idle) on.set(v.id, base.id);
    if (me) on.set(flown!.id, base.id);
    const key = JSON.stringify([
      works,
      me && [flown!.id, marks(me)],
      ...idle.map(({ v }) => [v.id, marks(v.state as Powered)]),
    ]);
    const was = dealt.get(base.id);
    if (
      was?.key === key &&
      t >= was.t &&
      t < was.t + REDEAL &&
      (!me || given === flown!.id)
    )
      continue;
    dealt.set(base.id, { key, t });
    // The one flown as it is this moment, the others worked out up to now.
    const now = me && {
      ...me,
      power: onGrid(
        me.power,
        me.power.grid,
        snap!.power ? snap!.power.charge / snap!.power.cap : undefined,
      ),
    };
    const all = [
      ...(now ? [now] : []),
      ...idle.map((i) => live.standing(i, t) as Powered),
    ];
    const { part, grids } = deal(all, works, base.name);
    if (now) {
      send({ type: "grid", grid: grids[0], part });
      flown!.state.power = onGrid(now.power, grids[0], part);
      given = flown!.id;
    }
    idle.forEach((i, k) =>
      live.dealt(
        i,
        onGrid(all[k + (now ? 1 : 0)].power, grids[k + (now ? 1 : 0)], part),
      ),
    );
  }
  // Those that work for a base no longer have their own tanks to fill again.
  for (const i of live.idle.values()) {
    const works = i.v.state.power?.load.works;
    if (works && lends(works) && !working.has(i.v.id))
      setWorks(i, lend(works, false, false).works);
  }
  // Those that share no longer: it left, the base went, or it is the only one there.
  for (const i of live.idle.values())
    if (i.v.state.power?.grid && !on.has(i.v.id)) {
      const x = i.v.state.mode === "landed" ? live.standing(i, t) : i.v.state;
      live.dealt(i, onGrid(x.power!, undefined));
    }
  if (flown && !on.has(flown.id)) {
    if (snap?.power?.grid && snap.mode === "landed")
      send({
        type: "grid",
        grid: null,
        part: snap.power.charge / snap.power.cap,
      });
    given = null;
  }
  shareBeams(on);
}

/** A ship nobody flies hands over what it brought, or so many kg of it (less than 0: it gets them back). */
export function unloadIdle(
  v: Vessel,
  base: { id: string },
  kg = v.state.stores?.[MATERIAL] ?? 0,
) {
  const has = v.state.stores?.[MATERIAL] ?? 0;
  if (!kg || !live.idle.has(v.id)) return;
  live.settled(v.id, v.state, {
    ...v.state,
    stores: { ...v.state.stores, [MATERIAL]: has - kg },
  });
  bringTo(base.id, kg);
}
/** The ships nobody flies that stand at a base with material aboard. */
const laden = (id: string) =>
  live.all.filter(
    (v) =>
      live.idle.has(v.id) &&
      (v.state.stores?.[MATERIAL] ?? 0) > 0.5 &&
      baseUnder(v)?.id === id,
  );
/** kg of it aboard them: whoever builds there may build with it too. */
export const aboardAt = (id: string) =>
  laden(id).reduce((m, v) => m + v.state.stores![MATERIAL], 0);
/** What stands there now takes more than was brought: the rest comes out of those ships. It takes less: what they gave (kg by ship, noted there) goes back aboard. */
export function settleAboard(
  id: string,
  built: Built[],
  gave: Map<string, number>,
) {
  let more = short(live.world.stock?.[id], built);
  let over = left(live.world.stock?.[id], built);
  const give = (v: Vessel, kg: number) => {
    unloadIdle(v, { id }, kg);
    gave.set(v.id, (gave.get(v.id) ?? 0) + kg);
  };
  for (const v of laden(id)) {
    if (!(more > SLACK)) break;
    const kg = Math.min(more, v.state.stores![MATERIAL]);
    give(v, kg);
    more -= kg;
  }
  for (const v of live.all) {
    const kg = Math.min(over, gave.get(v.id) ?? 0);
    if (!(kg > 0)) continue;
    give(v, -kg);
    over -= kg;
  }
}

/** What a ship at a base away from home comes to, taken apart: half its empty weight, and the material aboard. undefined: it can't be. */
export function scrapOf(
  v: Vessel,
): { base: WorldSite; kg: number } | undefined {
  const base = baseUnder(v);
  const c = live.idle.get(v.id)?.craft;
  if (
    !base ||
    !takesMaterial(base) ||
    !c ||
    v.state.crew?.aboard.length ||
    v.state.crew?.out.length
  )
    return undefined;
  return {
    base,
    kg: Math.round(
      structureKg(c, v.state, v.state.stageIdx, v.state.lost) / 2 +
        (v.state.stores?.[MATERIAL] ?? 0),
    ),
  };
}
export async function scrap(v: Vessel) {
  const x = scrapOf(v);
  if (!x) return;
  if (!engineerAt(x.base) || !meltsAt(x.base)) {
    return void (await ask(
      `${v.name} can't be taken apart`,
      `It takes an engineer and a Mine at ${x.base.name}.`,
      ["OK"],
    ));
  }
  if (
    (await ask(
      `Take ${v.name} apart?`,
      `${x.base.name} gets ${fmtKg(x.kg)} of material.`,
      ["Take apart", "Cancel"],
    )) !== 0 ||
    scrapOf(v)?.kg !== x.kg
  ) {
    return;
  }
  live.drop(v.id, { t: worldTime(), why: "Taken apart" });
  bringTo(x.base.id, x.kg);
  if (pickedShip === v.id) setPickedShip(null);
  await look();
  void live.save();
  if (appMode === "editor") editor.show();
}

/** What the sim is to know of the depots that aren't bottomless. */
export function sayDepots() {
  const all: Record<string, Depot> = {};
  const purse = earning.purse(live.active);
  if (purse) all[EVERY] = { fuel: NO_END, room: NO_END, purse };
  for (const s of ownSites()) {
    const b = takesMaterial(s) ? balanceAt(s.id) : null;
    if (b) all[s.id] = { fuel: b.fuel, room: b.tank - b.fuel };
  }
  tellDepots(all);
}
/** Fuel that couldn't be paid for comes out of the ship again (kg below 0), and out of what was just saved of it. */
function takeBack(what: string, kg: number, save?: FlightSave | null) {
  if (!(kg < 0)) return;
  send({ type: "hose", what, amount: kg, token: -1 });
  if (!save) return;
  const h = holdOf(save);
  move(craft, h, what, kg);
  applyHold(save, h);
}
/** What a ship pumped to (less than 0: from) a base's depot goes into its books, or is paid for. mono: how much of it is monopropellant. save: the flight as it was saved with that in it. */
export function bookDepot(
  { site, kg, mono = 0 }: { site: string; kg: number; mono?: number },
  save?: FlightSave | null,
) {
  const v = live.active;
  if (v && !v.guest && earning.purse(v)) {
    const over = earning.fuel(v, mono - kg, 0 - mono);
    if (over > 0) {
      takeBack(FUEL, over * (kg - mono), save);
      takeBack(MONO, over * mono, save);
    }
    if (kg > 0) delete v.safe; // nobody can go back to before it was sold
    live.keep();
    return sayDepots();
  }
  const b = booksAt(site);
  if (!b) return;
  pump(b.stock, worldTime(), kg);
  live.keep();
  sayDepots();
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startOthersView() {
  setInterval(() => {
    if (live && !changing) sayDepots(); // (the books are written up as each is read)
    shareAtBases();
  }, 2000);
  onSimEvent((e) => {
    cargoMoved(e);
    if (e.type === "depot") {
      bookDepot(e);
      void noteFlight();
    } else if (e.type === "unloaded" && e.resource === MATERIAL) {
      bringTo(e.to, e.kg);
      void noteFlight();
    } else if (e.type === "loaded" && e.resource === MATERIAL) {
      setLoading(-1);
      if (e.kg > 0) {
        bringTo(e.from, -e.kg);
        void noteFlight();
      }
    }
  }); // (ship and base are saved together, or a reload would find it in both)
}
