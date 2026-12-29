/**
 * The ground map in flight (ui/groundPanel.ts), and the places marked on it: kept with the world, shown on the map, and aimed at
 * like a base ("spot:<id>", othersView.ts), so that whatever goes to a target goes there too.
 */
import type { MapOverlay } from "../render/mapOverlay";
import { compass, GroundMap, type GroundWork } from "../render/groundMap";
import { GroundMark } from "../render/groundMark";
import { isBehind } from "../render/bodyOrbits";
import { atBody, atWorld } from "../sim/axis";
import { BODIES, bodyPos, surfaceVelocity, type Body } from "../sim/bodies";
import type { Snapshot } from "../sim/protocol";
import { add, cross, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { surfaceHeight, surfaceNormal } from "../terrain/height";
import { GroundPanel, type Glance, type SpotShown } from "../ui/groundPanel";
import { fmtDist } from "../ui/hud";
import { newId, MOST_SPOTS, type GroundSpot } from "../world/store";
import {
  hopping,
  appMode,
  browsing,
  evaId,
  infraOn,
  live,
  mapMode,
  partMenu,
  patches,
  snap,
  targetShip,
} from "./ctx";
import { groundNow } from "./cockpitReadouts";
import { marker } from "./frameHud";
import { relW } from "./nodePanel";
import { aimAt, html } from "./ownShips";
import { sites, toLevel } from "../terrain/sites";
import { latLon, ROOM } from "../world/sites";
import { groundAimed, siteAimed, targetButton } from "./othersView";
import { askPredictor } from "./targeting";

/** What the marked places are drawn in, wherever they are shown. */
export const SPOT_COLOR = "#ffb347";
export let groundOpen = false;
let overlayOf: (b: Body) => MapOverlay | null;
let panel: GroundPanel | null = null;
let picked: string | null = null;
let looked = -Infinity;
/** Its slope is worked out once. */
let slope: { id: string; deg: number } | null = null;
/** And so is what a mod knows of it, for each version of its map. */
let known: { id: string; of: MapOverlay; version: number; say: string } | null =
  null;

export const groundWork: GroundWork = {
  chart: (of) => askPredictor({ kind: "chart", of }),
  lay: (of) =>
    askPredictor(
      { kind: "lay", of },
      of.cuts.map((c) => c.pic),
    ),
};
export const overlayAt = (body: number) => overlayOf(BODIES[body]);

export function toggleGround() {
  groundOpen = !groundOpen;
  looked = -Infinity;
}
export function wireGround(hooks: {
  overlayOf: (b: Body) => MapOverlay | null;
}) {
  overlayOf = hooks.overlayOf;
}

/** Mark a place, by the next free number. */
export function markSpot(body: number, at: Vec3): GroundSpot {
  const all = (live.world.spots ??= []);
  let n = 1;
  while (all.some((x) => x.name === `Spot ${n}`)) n++;
  const spot = { id: newId(), name: `Spot ${n}`, body, at };
  all.push(spot);
  while (all.length > MOST_SPOTS) dropSpot(all[0].id);
  live.keep();
  picked = spot.id;
  return spot;
}
function dropSpot(id: string) {
  if (targetShip === `spot:${id}`) aimAt(null);
  live.world.spots = live.world.spots?.filter((x) => x.id !== id);
  live.keep();
  if (picked === id) picked = null;
}
const aimSpot = (id: string) =>
  aimAt(targetShip === `spot:${id}` ? null : `spot:${id}`);

/** Where it is and all else that the map goes by, for a glance: groundNow walks the whole orbit. */
function glance(s: Snapshot): Glance {
  const B = BODIES[s.body];
  const here = norm(atBody(B, s.t, s.r));
  const v = sub(s.v, surfaceVelocity(B, s.r));
  const up = norm(s.r);
  const flat = sub(v, scale(up, dot(v, up)));
  const { e, n } = compass(here);
  const way = atBody(B, s.t, flat);
  const p =
    patches[0]?.body === s.body && !s.ground && !s.plane ? patches[0] : null;
  // The orbit's plane and shape: it is worked out anew all the time, mostly to the same.
  const h = p && cross(p.r0, p.v0);
  const orbit = h
    ? [
        ...scale(h, 1 / Math.sqrt(B.mu * B.radius)),
        ...sub(scale(cross(p.v0, h), 1 / B.mu), norm(p.r0)),
      ].map((x) => Math.round(x * 1e4))
    : [0, 0, 0, 0, 0, 0];
  const spots = live.world.spots;
  return {
    body: s.body,
    here,
    alt: len(s.r) - B.radius,
    key: [
      len(flat) > 1
        ? Math.round(Math.atan2(dot(way, e), dot(way, n)) * 20)
        : null,
      p?.end,
      ...orbit,
      sites(),
      live.world.site,
      spots,
      spots?.length,
      spots?.at(-1)?.id,
    ],
  };
}

function about(
  s: Snapshot,
  here: Vec3,
  over: MapOverlay | null,
): SpotShown | null {
  const x = live.world.spots?.find((p) => p.id === picked);
  if (x?.body !== s.body) return null;
  const B = BODIES[x.body];
  if (slope?.id !== x.id) {
    const up = dot(surfaceNormal(x.body, x.at, B.radius, 8), x.at);
    slope = { id: x.id, deg: (Math.acos(Math.min(1, up)) * 180) / Math.PI };
  }
  const c = dot(here, x.at);
  const far = Math.acos(Math.max(-1, Math.min(1, c))) * B.radius;
  if (
    over &&
    (known?.id !== x.id || known.of !== over || known.version !== over.version)
  )
    known = {
      id: x.id,
      of: over,
      version: over.version,
      say: over.about?.([x.at[0], x.at[1], x.at[2]])[0] ?? "",
    };
  return {
    id: x.id,
    name: x.name,
    about: `${(over && known?.say) || `Slope ${Math.round(slope.deg)}°`} · ${fmtDist(far)} away`,
    aimed: targetShip === `spot:${x.id}`,
  };
}

/** Each frame in flight. Only while it is open does it cost anything. */
export function frameGround(s: Snapshot) {
  const on =
    groundOpen &&
    appMode === "flight" &&
    !browsing &&
    !mapMode &&
    !evaId &&
    s.mode !== "destroyed" &&
    !["star", "gas"].includes(BODIES[s.body].terrain.recipe);
  if (panel?.root.hidden === on) panel.root.hidden = !on;
  if (!on) return;
  const now = performance.now();
  if (now - looked < 150 && !panel?.touched) return;
  looked = now;
  panel ??= new GroundPanel(new GroundMap(groundWork), {
    close: toggleGround,
    mark: (at) => {
      markSpot(groundNowBody, at);
      looked = -Infinity;
    },
    pick: (id) => {
      picked = id;
      looked = -Infinity;
    },
    aim: aimSpot,
    drop: dropSpot,
  });
  panel.root.hidden = false;
  groundNowBody = s.body;
  const over = panel.ore ? overlayAt(s.body) : null;
  const at = glance(s);
  panel.update(at, over, about(s, at.here, over), () => groundNow(s));
}
let groundNowBody = 0;

let mark: GroundMark | null = null;
/** The ring on the ground round the place aimed at, for the scene. */
export const markOnGround = () => (mark = new GroundMark(SPOT_COLOR)).mesh;
/**
 * Where the ring is: in flight and in the map, at what is aimed at, until the ship has landed there. While a landing is planned
 * or flown, at the place that goes to.
 */
export function ringAt(): { body: number; at: Vec3 } | null {
  const base = siteAimed(targetShip);
  const land = snap && hopping?.on && hopping.f?.orbit ? hopping.to : null;
  const to = land ? { body: snap!.body, at: norm(land) } : groundAimed();
  if (!snap || !to?.at || browsing || infraOn) return null;
  const B = BODIES[to.body];
  if (snap.mode === "landed" && to.body === snap.body) {
    const here = norm(atBody(B, snap.t, snap.r));
    const off = base
      ? toLevel(base, here, B.radius)
      : len(sub(here, to.at)) * B.radius;
    if (off < ROOM) return null;
  }
  return { body: to.body, at: to.at };
}
/**
 * The ring in the world's picture: in flight only on the world the ship is at, in the map on whichever world the place is. Its
 * size goes by the eye in both (render/groundMark.ts); the far side's ground hides it.
 */
function drawMark(t: number, from: Vec3) {
  if (!mark) return;
  const to = ringAt();
  if (!to || (to.body !== snap!.body && !mapMode)) return mark.hide();
  const mid = bodyPos(BODIES[to.body], t);
  mark.show(to.body, to.at, ROOM, t, sub(from, mid), relW(mid));
}

/** The marked places, on the map; in flight only the one aimed at. And the ring on the ground at what is aimed at. */
export function drawSpots(t: number, from: Vec3) {
  drawMark(t, from);
  for (const x of live.world.spots ?? []) {
    const aimed = targetShip === `spot:${x.id}`;
    if (!mapMode && !aimed) continue;
    const B = BODIES[x.body];
    if (!B) continue;
    const r = B.radius + surfaceHeight(x.body, x.at, B.radius);
    const at = add(bodyPos(B, t), atWorld(B, t, scale(x.at, r)));
    const behind = isBehind(x.body, at, t, from);
    if (behind && !mapMode) continue;
    marker(
      `pin${x.id}`,
      `site${behind ? " behind" : ""}`,
      `<i style="--site:${SPOT_COLOR}"></i><span>${html(x.name)}${mapMode ? "" : `<small>${fmtDist(len(sub(at, from)))}</small>`}</span>`,
      relW(at),
      true,
    );
  }
}
export function spotMenu(id: string, x: number, y: number) {
  const s = live.world.spots?.find((p) => p.id === id);
  if (!s) return;
  partMenu.show(x, y, () => ({
    title: s.name,
    sub: `${BODIES[s.body].name}, ${latLon(s.at)}`,
    rows: [
      ...(browsing ? [] : [targetButton(`spot:${id}`)]),
      {
        kind: "button",
        label: "Remove",
        act: () => {
          partMenu.hide();
          dropSpot(id);
        },
      },
    ],
  }));
}
