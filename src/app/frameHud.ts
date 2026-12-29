/** The phases of a frame for what is drawn over the view: the markers and the HUD. */
import { drawSpots, frameGround, groundOpen, spotMenu } from "./ground";
import { openEnd, passOf, spotIn } from "./airLine";
import {
  starArrows,
  bodyOrbits,
  setSpeedRef,
  speedRef,
  snap,
  rocket,
  craft,
  camera,
  live,
  navball,
  control,
  holdRate,
  hopping,
  partMenu,
  browsing,
  navCluster,
  mapMode,
  targetShip,
  usedMarkers,
  markersEl,
  mapHome,
  mapFocus,
  placing,
  targetAgency,
  target,
  caCur,
  caPlan,
  overlayOn,
  overlayNote,
  renderFocus,
  renderT,
  patches,
  planned,
  verdict,
  verdictPlan,
  speedMode,
  setSurfaceRefNow,
  mobileUI,
  staging,
} from "./ctx";
import * as THREE from "three/webgpu";
import { inside, centreOnVessel, mapInfo, feltG } from "./viewState";
import { online } from "./online";
import { type Frame } from "./framePose";
import {
  TELLUS,
  WORLDS,
  BODIES,
  bodyPos,
  bodyVel,
  measuredFrom,
  stepsInto,
  surfaceVelocity,
} from "../sim/bodies";
import {
  cross,
  len,
  dot,
  scale,
  norm,
  type Vec3,
  add,
  sub,
  qRotate,
} from "../sim/vec";
import { shipAim, portShown } from "./docking";
import { powerNow, stepNow } from "./nextStep";
import { noteFlight } from "./openWorld";
import {
  shipName,
  othersMenu,
  markedOthers,
  markedShips,
  shipWorld,
  drawShips,
  drawOthers,
} from "./othersView";
import { fmtTime, fmtDist } from "../ui/hud";
import { isMobile } from "../ui/mobile";
import { columned, outOfSight } from "../ui/column";
import { drawColumn } from "./leftColumn";
import type { NavData } from "../ui/navCluster";
import { dockNow } from "./dockNow";
import {
  html,
  siteMenu,
  shipsMenu,
  noSiteOn,
  drawSites,
  drawStory,
} from "./ownShips";
import { flyClicked } from "./takeOver";
import { bodyMenu } from "./viewMenus";
import {
  focusAndTarget,
  remainingNow,
  impactPoint,
  brakeIn,
  deg,
  nextBurn,
  showLines,
} from "./targeting";
import { inFront, moonHidden, isBehind, topOf } from "../render/bodyOrbits";
import { type MapInfoData } from "../ui/mapInfo";
import { worldsToSee, worldsToAimAt } from "./targets";
import {
  targetFacts,
  parentOf,
  orbitNormal,
  planeNodes,
  inOrbits,
  type Approach,
} from "../sim/mapTools";
import { SHIP_ICON, HIT_ICON, NODE_ICON } from "../ui/icons";
import { regionInView } from "../world/regionMap";
import { farOff, dotKind } from "../ui/starArrows";
import { dotOf } from "../render/worldColors";
import { drawCities } from "./cityMarks";
import { placeLabels, type Label } from "./mapLabels";
import { worldObjects } from "../plugins/worldObjects";
import { relW, toScreen, drawNodeHandles, frameNodePanel } from "./nodePanel";
import { drawErrands } from "./jobs";
import {
  onWings,
  flownView,
  portAhead,
  sasShown,
  aimReadout,
  touches,
} from "./controls";
import { goesRound, type Patch, stateAt } from "../sim/predict";
import { RING_UP } from "../sim/galaxy";
import { poleOf, atWorld, atBody } from "../sim/axis";
import { panelsOpen, doorsOpen, chutesShut } from "./partMenus";
import { antennasOpen } from "./cockpitControls";
import { drawHud } from "./gameMenu";
import { wayHome } from "./landed";
import { ownSites } from "./worldNow";
import { siteById, underRoof } from "../terrain/sites";
import { flying } from "./frameTools";
import { lightsNow } from "./switched";

export const markerPool = new Map<string, HTMLDivElement>();
export const markerShown = new WeakMap<
  HTMLDivElement,
  {
    cls: string;
    text: string;
    disp: string;
    /** px; rad. */
    l: number;
    t: number;
    turn: number;
  }
>();

/** Whoever is on foot is inside a building: nothing outside is marked through its walls. The cockpit keeps its marks. */
let roofed = false;
/** The turn last written for the black hole's marker, degrees. */
let galaxyLean = NaN;
const galaxyUp = new THREE.Vector3();
/** How much of each world's marker shows, as last written. */
const bodyShown = new Map<number, number>();
const markP = new THREE.Vector3();
const markQ = new THREE.Vector3();
/** What the marks say: written again a few times a second, while their places follow the view every frame. */
const sayings = new Map<string, { at: number; text: string }>();
let sayNow = 0;
function said(id: string, make: () => string, every = 100): string {
  let s = sayings.get(id);
  if (!s) sayings.set(id, (s = { at: -Infinity, text: "" }));
  if (sayNow - s.at >= every) {
    s.at = sayNow;
    s.text = make();
  }
  return s.text;
}
/** ms between two readings of the highest and the lowest place of a path. */
const APSIS = 250;
/** html: markup instead of text (an icon); toward: a point it should point at (rotates the icon). */
export function marker(
  id: string,
  cls: string,
  text: string,
  rel: Vec3,
  html = false,
  toward?: Vec3,
) {
  usedMarkers.add(id);
  let el = markerPool.get(id);
  if (!el) {
    el = document.createElement("div");
    markersEl.appendChild(el);
    markerPool.set(id, el);
    if (id === "vessel") el.addEventListener("dblclick", centreOnVessel);
    else if (id.startsWith("site"))
      el.addEventListener("click", (e) =>
        siteMenu(id.slice(4), e.clientX, e.clientY),
      );
    else if (id.startsWith("other")) {
      el.addEventListener("click", (e) =>
        othersMenu(markedOthers.get(id) ?? [], e.clientX, e.clientY),
      );
    } else if (id.startsWith("ship")) {
      el.addEventListener("click", (e) =>
        shipsMenu(markedShips.get(id) ?? [], e.clientX, e.clientY),
      );
      el.addEventListener("dblclick", () =>
        flyClicked(markedShips.get(id)?.[0]),
      );
    } else if (id.startsWith("pin")) {
      el.addEventListener("click", (e) =>
        spotMenu(id.slice(3), e.clientX, e.clientY),
      );
    } else if (id === "dockport") {
      el.addEventListener("click", (e) => {
        if (portShown)
          shipsMenu([portShown.id], e.clientX, e.clientY, portShown.part);
      });
    } else if (id.startsWith("body")) {
      const bi = +id.slice(4);
      for (const press of ["click", "contextmenu"] as const)
        el.addEventListener(press, (e) => {
          e.preventDefault();
          bodyMenu(bi, e.clientX, e.clientY);
        });
      el.addEventListener("dblclick", () => {
        partMenu.hide();
        focusAndTarget(bi);
      });
    }
  }
  // Write only what changed (these run for every marker, every frame).
  let sh = markerShown.get(el);
  if (!sh)
    markerShown.set(
      el,
      (sh = { cls: "\0", text: "\0", disp: "\0", l: NaN, t: NaN, turn: NaN }),
    );
  if (sh.cls !== cls) {
    sh.cls = cls;
    el.className = `mk ${cls}`;
  }
  const p = markP.set(rel[0], rel[1], rel[2]).project(camera);
  const visible =
    !roofed &&
    inFront(camera, rel) &&
    Math.abs(p.x) < 1.2 &&
    Math.abs(p.y) < 1.2;
  const disp = visible ? "" : "none";
  if (sh.disp !== disp) {
    sh.disp = disp;
    el.style.display = disp;
  }
  if (!visible) return; // (what it says and where it is can wait until it is seen)
  if (sh.text !== text) {
    sh.text = text;
    if (html) el.innerHTML = text;
    else el.textContent = text;
  }
  if (toward) {
    const q2 = markQ.set(toward[0], toward[1], toward[2]).project(camera);
    const turn =
      Math.round(
        Math.atan2((q2.x - p.x) * innerWidth, (q2.y - p.y) * innerHeight) *
          1000,
      ) / 1000;
    if (sh.turn !== turn) {
      sh.turn = turn;
      el.style.transform = `translate(-50%, -50%) rotate(${turn}rad)`;
    }
  }
  // To half a pixel: less than that moves nothing one can see, and every write is a layout.
  const l = Math.round((p.x + 1) * innerWidth) / 2;
  const t = Math.round((1 - p.y) * innerHeight) / 2;
  if (sh.l !== l) {
    sh.l = l;
    el.style.left = `${l}px`;
  }
  if (sh.t !== t) {
    sh.t = t;
    el.style.top = `${t}px`;
  }
}

/** The middle of the orbit on the screen, of each mark that is on one. */
const orbitOf = new Map<string, [number, number] | null>();
/** A place on an orbit round a body, by name: a dot (on the map), and what it is. */
function orbitMark(
  id: string,
  cls: string,
  text: () => string,
  at: Vec3,
  round: number,
  every?: number,
) {
  const is = said(id, () => `<i></i><span>${text()}</span>`, every);
  marker(id, `apsis${cls}`, is, at, true);
  // (only the map places its names)
  if (mapMode) orbitOf.set(id, toScreen(relW(bodyPos(BODIES[round], renderT))));
}

/** Those of this frame that have a name to place on the map. */
function mapLabels(): Label[] {
  const out: Label[] = [];
  for (const id of usedMarkers) {
    const el = markerPool.get(id)!;
    const sh = markerShown.get(el)!;
    if (sh.disp === "" && !/^(vessel|region)/.test(sh.cls))
      out.push({
        el,
        cls: `mk ${sh.cls}`,
        x: sh.l,
        y: sh.t,
        is: sh.cls + sh.text,
        around: orbitOf.get(id),
      });
  }
  return out;
}

/** How many orbits on that is, and how long; nothing when it is on this one. */
const inTime = (ps: Patch[], t: number, at: number) => {
  const far = inOrbits(ps, t, at);
  return far && ` in ${far}${fmtTime(at - t)}`;
};

/** How far off the target is and how fast it goes by, for every map. r: the ship, round its world. */
export function targetSays(t: number, r: Vec3) {
  const at =
    target !== null
      ? { r: bodyPos(BODIES[target], t), v: bodyVel(BODIES[target], t) }
      : targetShip !== null
        ? shipWorld(targetShip, t)
        : null;
  if (!snap || !at) return null;
  const B = BODIES[snap.body];
  const v = add(bodyVel(B, t), snap.v);
  return {
    dist: fmtDist(len(sub(at.r, add(bodyPos(B, t), r)))),
    rel: `${len(sub(at.v, v)).toFixed(0)} m/s`,
  };
}
/** The closest approach, for every map: how near, how long till then, and how fast by. */
export const passSays = (c: Approach, t: number) => ({
  dist: fmtDist(c.dist),
  wait: fmtTime(Math.max(0, c.t - t)),
  speed: `${Math.round(c.relSpeed)} m/s`,
});

let mapInfoAt = 0;

/** The map's Target palette: the bodies to pick from, and everything about the target. */
function mapInfoData(t: number): MapInfoData | null {
  if (!snap) return null;
  // The builder's map: where to look, by planet. For a new site, the worlds where one can be put.
  if (browsing) {
    const at = mapHome ? snap.body : mapFocus;
    const options = worldsToSee(BODIES[at], (b) => !placing || !noSiteOn(b.id));
    return {
      go: true,
      options: placing
        ? options
        : [...options, ...(online?.targets.agencies ?? [])],
      target: targetAgency && !placing ? `agency${targetAgency}` : `body${at}`,
      ...(targetAgency && !placing
        ? (online?.aboutAgency(targetAgency, t) ?? { tgtRows: [] })
        : { tgtRows: [] }),
    };
  }
  const tb = target === null ? null : BODIES[target];
  const ship = targetShip === null ? null : shipWorld(targetShip, t);
  const says = targetSays(t, snap.r);
  const tgtRows: MapInfoData["tgtRows"] = [];
  if (says) {
    const f = tb && targetFacts(tb, t);
    const T = ship && BODIES[ship.body];
    const speed = f ? f.speed : len(ship!.v0);
    const high = f ? f.altitude : len(ship!.r0) - T!.radius;
    const over = f ? f.parent?.name : T!.name;
    tgtRows.push(
      {
        k: "SPEED",
        tile: true,
        tip: f ? "Orbital speed" : `Speed around ${over}`,
        v:
          speed === null
            ? "—"
            : `${speed.toFixed(f && speed < 100 ? 1 : 0)} m/s`,
      },
      {
        k: "ALT",
        tile: true,
        tip: `${f ? "Average altitude" : "Altitude"}${over ? ` above ${over}` : ""}`,
        v: high === null ? "—" : fmtDist(high),
      },
      { k: "DIST", tile: true, tip: "Distance from you", v: says.dist },
      { k: "REL", tile: true, tip: "Relative speed", v: says.rel },
    );
    for (const [c, k, cls, tip] of [
      [caCur, "CLOSEST", "mi-tgt", "Closest approach"],
      [caPlan, "PLAN", "mi-plan", "Closest approach on the planned path"],
    ] as const) {
      if (!c) continue;
      const { dist, wait } = passSays(c, t);
      tgtRows.push({ k, v: `${dist} in ${wait}`, cls, tip });
    }
  }
  return {
    options: [
      ...worldsToAimAt(BODIES[snap.body], target, !!online?.playing()),
      ...[...live.idle.values()]
        .filter((i) => i.craft)
        .map((i) => ({ i: `ship${i.v.id}`, name: i.v.name, ship: true })),
      ...ownSites().map((x) => ({
        i: `shipsite:${x.id}`,
        name: x.name,
        ship: true,
      })),
      ...(live.world.spots ?? []).map((x) => ({
        i: `shipspot:${x.id}`,
        name: x.name,
        ship: true,
      })),
      ...(online?.targets.ships ?? []),
      ...(online?.targets.agencies ?? []),
    ],
    target:
      targetAgency !== null
        ? `agency${targetAgency}`
        : target !== null
          ? `body${target}`
          : targetShip !== null
            ? `ship${targetShip}`
            : null,
    tgtRows,
    ...(targetAgency !== null
      ? (online?.aboutAgency(targetAgency, t) ?? { tgtRows: [] })
      : {}),
  };
}

/** What the burn picked makes of the path: its highest and its lowest place, but for one that stays as it is. */
function drawPlannedApsides(t: number) {
  const p = planned[0];
  if (!p || (p.el.e < 1 && p.el.apoapsis - p.el.periapsis < 50)) return;
  const B = BODIES[p.body];
  const now = patches[0]?.body === p.body ? patches[0].el : null;
  const middle = relW(bodyPos(B, t));
  const show = (id: string, name: string, far: number, side: 1 | -1) => {
    const at = scale(p.el.P, side * far);
    const was =
      now && scale(now.P, side * (side > 0 ? now.periapsis : now.apoapsis));
    if (was && len(sub(was, at)) < far * 1e-3) return;
    const w = add(middle, at);
    const text = () => `${name} ${fmtDist(far - B.radius)}`;
    orbitMark(id, " plan", text, w, p.body, APSIS);
  };
  // (a path that ends before it gets there has no highest place; one that comes down has, if it still goes up)
  if (
    p.el.e < 1 &&
    (goesRound(p) || (p.end === "impact" && dot(p.r0, p.v0) > 0))
  )
    show("planap", "Ap", p.el.apoapsis, -1);
  if (p.el.periapsis > B.radius * 0.2) show("planpe", "Pe", p.el.periapsis, 1);
}

/** What the air makes of a path: the highest place of the orbit after it, and where the ship is lost or a part of it goes. */
function drawPass(t: number) {
  for (const [id, ps, cls] of [
    ["air0", patches, ""],
    ["air1", planned, " plan"],
  ] as const) {
    const g = passOf(ps);
    if (!g) continue;
    const B = BODIES[g.body];
    const on = (r: Vec3) => relW(add(bodyPos(B, t), r));
    const last = g.pts[g.pts.length - 1];
    if (g.lost)
      marker(
        `${id}x`,
        "hit",
        `${HIT_ICON}<span>${g.lost}</span>`,
        on(last.r),
        true,
      );
    else if (g.torn)
      orbitMark(
        `${id}t`,
        " torn",
        () => "Loses parts",
        on(spotIn(g, g.torn)),
        g.body,
      );
    const open = openEnd(g);
    if (open) orbitMark(`${id}o`, cls, () => open, on(last.r), g.body);
    const o = g.after.at(0);
    if (o && o.el.e < 1)
      orbitMark(
        `${id}ap`,
        cls,
        () => `Ap ${fmtDist(o.el.apoapsis - B.radius)} after`,
        on(scale(o.el.P, -o.el.apoapsis)),
        g.body,
        APSIS,
      );
  }
}

/**
 * A phase of the frame. Screen-space markers (the ship and bodies in the map, sites, ships, apsides,
 * impact, encounters, plane crossings, closest approach, the node) and the map's information panel.
 */
export function frameMarkers(f: Frame) {
  flying(snap);
  const { now, t, vesselRoot, rel, trajOn, camWorld, evaO, evaS } = f;
  sayNow = now;
  showLines(trajOn);
  const stands =
    !mapMode && evaO && evaS ? atBody(BODIES[evaO.body], t, evaS.r) : null;
  roofed =
    !!stands &&
    live.world.sites.some(
      (s) => s.body === evaO!.body && underRoof(siteById(s.id), stands),
    );
  // Markers.
  const rem = remainingNow();
  if (mapMode) {
    // The ship: an arrowhead pointing along its path on screen (double-click to centre on it).
    if (!browsing) {
      marker(
        "vessel",
        "vessel",
        SHIP_ICON,
        rel(vesselRoot),
        true,
        rel(
          add(
            vesselRoot,
            scale(
              norm(snap.v),
              Math.max(1, len(sub(vesselRoot, bodyPos(BODIES[mapFocus], t)))) *
                0.05,
            ),
          ),
        ),
      );
    }
    regionInView(BODIES[mapFocus], t, camWorld, (name, at) =>
      marker("region", "region", name, rel(at)),
    );
    // Bodies too small to see get a dot of fixed screen size (the star's biggest, moons' smallest).
    const pxPerRad = innerHeight / 2 / Math.tan((camera.fov * Math.PI) / 360);
    for (const b of WORLDS) {
      const at = bodyPos(b, t);
      const d = Math.max(1, len(sub(camWorld, at)));
      // (nor one the world looked at stands in front of)
      const lv = bodyOrbits.levelOf(b.id);
      if (
        lv < 0.03 ||
        moonHidden(b, d, pxPerRad, t, target, mapFocus) ||
        (b.id !== mapFocus && isBehind(mapFocus, at, t, camWorld))
      )
        continue;
      const far = (b.radius / d) * pxPerRad < (b.star ? 9 : 5);
      const id = `body${b.id}`;
      const { body } = snap;
      const name = () =>
        `<i style="--dot:${dotOf(b)}"></i><span>${b.id === target ? "◎ " : ""}${b.name}${overlayOn && b.id === (mapHome ? body : mapFocus) ? overlayNote : ""}${farOff(b, renderFocus, at)}</span>`;
      marker(
        id,
        `body ${dotKind(b)}${far ? " far" : ""}${b.id === target ? " tgt" : ""}`,
        said(id, name),
        rel(far ? at : add(at, [0, topOf(b), 0])),
        true,
      );
      const shown = Math.round(lv * 100) / 100;
      if (bodyShown.get(b.id) !== shown) {
        bodyShown.set(b.id, shown);
        markerPool.get(id)!.style.setProperty("--shown", `${shown}`);
      }
    }
  }
  if (mapMode) {
    // How the Milky Way lies on the screen, for the black hole's disc on its marker.
    const up = galaxyUp
      .set(...RING_UP)
      .transformDirection(camera.matrixWorldInverse);
    const lean = Math.round(Math.atan2(up.x, up.y) * THREE.MathUtils.RAD2DEG);
    if (lean !== galaxyLean) {
      galaxyLean = lean;
      markersEl.style.setProperty("--galaxy", `${lean}deg`);
    }
  }
  starArrows.update(mapMode, renderFocus, camWorld, measuredFrom(), camera);
  drawSites(t, camWorld);
  drawCities({
    t,
    cam: camWorld,
    mapMode,
    body: snap?.body,
    behind: (at) => isBehind(TELLUS.id, at, t, camWorld),
    mark: (id, name, at) => marker(id, "site city", name, relW(at), true),
  });
  if (mapMode)
    worldObjects.marks().forEach((s, i) => {
      const b = BODIES[s.body];
      const at = add(bodyPos(b, t), atWorld(b, t, scale(s.place, b.radius)));
      if (
        b.radius / len(sub(camWorld, bodyPos(b, t))) > 0.05 &&
        !isBehind(b.id, at, t, camWorld)
      )
        marker(
          `spot${i}`,
          "site city",
          `<span>${s.mark!.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</span>`, // (a mod's words are never read as HTML)
          relW(at),
          true,
        );
    });
  drawStory(t, camWorld);
  drawSpots(t, camWorld);
  frameGround(snap);
  drawErrands(t, camWorld);
  drawShips(t, camWorld, snap);
  drawOthers(t, camWorld);
  const p0 = patches[0];
  if (p0 && trajOn) {
    const Bp = BODIES[p0.body];
    const at = (rr: Vec3) => rel(add(bodyPos(Bp, t), rr));
    // A near-circular orbit has no meaningful apsides: their direction is rounding noise.
    const round = p0.el.e < 1 && p0.el.apoapsis - p0.el.periapsis < 50;
    if (!round && goesRound(p0)) {
      orbitMark(
        "ap",
        "",
        () => `Ap ${fmtDist(p0.el.apoapsis - Bp.radius)}`,
        at(scale(p0.el.P, -p0.el.apoapsis)),
        p0.body,
        APSIS,
      );
    }
    if (!round && p0.el.periapsis > Bp.radius * 0.2) {
      orbitMark(
        "pe",
        "",
        () => `Pe ${fmtDist(p0.el.periapsis - Bp.radius)}`,
        at(scale(p0.el.P, p0.el.periapsis)),
        p0.body,
        APSIS,
      );
    }
  }
  // X marks the spot where the path meets the ground (dimmed when the planet is in the way).
  if (
    (snap.mode === "flight" || snap.mode === "rails") &&
    !onWings(snap) &&
    (trajOn || dot(snap.v, snap.r) < 0)
  ) {
    for (const [id, ps, cls] of [
      ["hit0", patches, ""],
      ["hit1", planned, " plan"],
    ] as const) {
      const h = impactPoint(ps);
      if (!h) continue;
      const Bh = BODIES[h.p.body];
      const c = rel(bodyPos(Bh, t));
      const w = add(c, h.at);
      const cam: Vec3 = [
        camera.position.x,
        camera.position.y,
        camera.position.z,
      ];
      const behind = dot(sub(cam, w), norm(h.at)) < 0; // the camera is below that spot's horizon
      const of = ps === patches ? verdict : verdictPlan;
      const is = of?.body === h.p.body ? of : null;
      const brake = ps === patches ? brakeIn(t) : null;
      const word = () =>
        brake !== null && brake < 60
          ? brake > 0
            ? `Brake in ${fmtTime(brake)}`
            : "Brake now"
          : `${is && is.kind !== "impact" ? "Landing" : "Impact"} ${fmtTime(Math.max(0, (is ? is.t : h.p.t1) - t))}`;
      marker(
        id,
        `hit${cls}${is ? ` ${is.kind}` : ""}${behind ? " behind" : ""}`,
        said(id, () => `${HIT_ICON}<span>${word()}</span>`),
        w,
        true,
      );
    }
  }
  // An encounter: a patch in the SOI of a body that orbits the one before it (not an escape to the parent).
  const isEnc = (ps: Patch[]) => (p: Patch, i: number) =>
    i > 0 && stepsInto(BODIES[p.body], ps[i - 1].body);
  const encOn = patches.some(isEnc(patches)) ? patches : planned;
  const enc = encOn.find(isEnc(encOn));
  if (enc && enc.el.periapsis > 0) {
    const Be = BODIES[enc.body];
    orbitMark(
      "encpe",
      " enc",
      () =>
        `${Be.name} Pe ${fmtDist(enc.el.periapsis - Be.radius)}${inTime(encOn, t, enc.t0)}`,
      rel(add(bodyPos(Be, t), scale(enc.el.P, enc.el.periapsis))),
      enc.body,
    );
  }
  if (mapMode) {
    const tb = target === null ? null : BODIES[target];
    if (p0) {
      // Where the orbit crosses a plane: the target's orbit plane (if it orbits this body), else
      // the equator. Labelled with the angle between the planes.
      const ts = targetShip === null ? null : shipWorld(targetShip, t);
      const Bn = BODIES[p0.body];
      const tn =
        tb && parentOf(tb) === Bn
          ? orbitNormal(tb)
          : ts?.orbit && ts.body === Bn.id
            ? norm(cross(ts.r0, ts.v0))
            : null;
      const pn = planeNodes(p0.el, p0.r0, p0.v0, tn ?? poleOf(Bn));
      if (pn && pn.inc > 1e-4) {
        for (const n of pn.nodes) {
          orbitMark(
            `pn${n.kind}`,
            ` pnode${n.kind === "DN" ? " dn" : ""}`,
            () =>
              `${n.kind === "AN" ? "▲ AN" : "▼ DN"} ${tn ? "Δi" : "i"} ${deg(pn.inc)}`,
            rel(add(bodyPos(Bn, t), n.pos)),
            p0.body,
          );
        }
      }
    }
    // Closest approach to the target, on the current path and on the planned one.
    const tgName =
      tb?.name ?? (targetShip !== null ? shipName(targetShip) : null);
    if (tgName) {
      for (const [id, c, cls] of [
        ["ca0", caCur, ""],
        ["ca1", caPlan, " plan"],
      ] as const) {
        if (!c) continue;
        const at = add(bodyPos(BODIES[c.body], t), c.ship); // drawn where the path line is
        orbitMark(
          id,
          ` ca${cls}`,
          () => {
            const { dist, wait } = passSays(c, t);
            return `Closest ${dist} in ${inOrbits(id === "ca0" ? patches : planned, t, c.t)}${wait}`;
          },
          rel(at),
          c.body,
        );
        orbitMark(
          `${id}t`,
          ` ca ghost${cls}`,
          () => `◎ ${html(tgName)}`,
          rel(add(at, c.toTarget)),
          c.body,
        );
      }
    }
  }
  if (!mapMode && !columned()) mapInfo.update(null);
  else if (
    // (its pane is folded: nothing of it is seen, and it is drawn as soon as it opens)
    !browsing &&
    mapInfo.root.style.display === "block" &&
    outOfSight(mapInfo.root)
  )
    mapInfoAt = 0;
  else if (now - mapInfoAt > 100) {
    mapInfoAt = now;
    mapInfo.update(mapInfoData(t));
  } // readable, not per-frame
  // In the flight view the node's point in space shows only as you reach it: from ~20 s before to
  // a few seconds after, so you fly through it. (The map view always shows it.)
  const node = nextBurn();
  if (node && !mapMode && node.t - t < 20 && t - node.t < 4) {
    const ns = stateAt(patches, node.t);
    if (ns)
      marker(
        "node",
        "node",
        NODE_ICON,
        rel(add(bodyPos(BODIES[ns.patch.body], t), ns.r)),
        true,
      );
  }
  drawNodeHandles();
  if (mapMode) drawPlannedApsides(t);
  if (trajOn) drawPass(t);
  markersEl.classList.toggle("map", mapMode);
  if (mapMode)
    placeLabels(
      mapLabels(),
      browsing ? null : toScreen(rel(vesselRoot)),
      markersEl,
      now,
    );
  // For the later phases.
  f.rem = rem;
}

let dockAt = 0;

/**
 * A phase of the frame. Navball, the nav cluster, the HUD panels and the node panel.
 */
export function frameHud(f: Frame) {
  flying(snap);
  const { B, r, v, q, t, alt, hUnder, rem } = f;
  const aimed = shipAim();
  const surfaceRef =
    speedMode === "auto" || (speedMode === "target" && !aimed)
      ? alt < B.surfaceRefAlt
      : speedMode === "surface";
  setSurfaceRefNow(surfaceRef);
  setSpeedRef(
    aimed && (speedMode === "auto" || speedMode === "target")
      ? "target"
      : surfaceRef
        ? "surface"
        : "orbit",
  );
  navball.setShip(aimed, speedRef === "target");
  const vSurf = sub(v, surfaceVelocity(B, r));
  // A rover never lifts off: once it has driven, it has left, and the next ship doesn't take its place.
  if (
    !snap.pad &&
    ((snap.drive && Math.abs(snap.drive.speed) > 0.5) ||
      (snap.plane?.rolls && len(vSurf) > 5)) &&
    live.active &&
    !live.active.flown
  ) {
    live.left(live.active);
    void noteFlight();
  }
  const qBall = flownView(q);
  navball.setTarget(
    control.sas === "target" && control.targetQ
      ? qRotate(flownView(control.targetQ), [0, 1, 0])
      : null,
  );
  navball.setClimb(snap.climb);
  navball.update(qBall, r, surfaceRef ? vSurf : v, rem, !!portAhead());
  let nav: NavData;
  {
    const rm = len(r);
    const radar = rm - B.radius - hUnder();
    const h = snap.heat;
    const topF = (h.top - 260) / (h.topLimit - 260);
    const botF = (h.bot - 260) / (h.botLimit - 260);
    const hot = topF >= botF;
    mobileUI.inside(rocket.cabin() ? inside() : null);
    document.body.classList.toggle("in-cabin", inside());
    nav = {
      gforce: feltG(snap, B),
      drive: snap.drive ? { ...snap.drive, brake: !!control.brake } : null,
      plane: snap.plane
        ? {
            ...snap.plane,
            brake: !!control.brake,
            runway: snap.ground ? null : wayHome(),
          }
        : null,
      airbrake: snap.airbrakes ? !!control.brake : null,
      speedMode: speedRef,
      aimed,
      mach:
        snap.mode !== "landed" && snap.density > 1e-3 && snap.mach > 0.3
          ? snap.mach
          : null,
      surfaceSpeed: len(vSurf),
      orbitSpeed: len(v),
      verticalSpeed: dot(v, scale(r, 1 / rm)),
      altitude: alt,
      radar: radar < 5_000 ? (touches(snap) ? 0 : Math.max(0, radar)) : null,
      throttle: control.throttle,
      q: B.atmosphere ? 0.5 * snap.density * dot(vSurf, vSurf) : null,
      heat: {
        frac: Math.max(0, Math.min(1, hot ? topF : botF)),
        temp: hot ? h.top : h.bot,
        limit: hot ? h.topLimit : h.botLimit,
      },
      stress: snap.stress ?? 0,
      rough: snap.rough ?? 0,
      weather: B.atmosphere ? (snap.weather ?? 0) : null,
      map: mapMode,
      sas: sasShown(),
      noHolds: snap.noHolds,
      hasNode: !!nextBurn() || !!hopping?.f,
      hasTarget: target !== null || targetShip !== null,
      hold: control.hold,
      holdRate,
      aim: snap.drive ? null : aimReadout(q, r, snap.aim),
      gear: craft.legs[snap.stageIdx] ? snap.gear : null,
      panels: panelsOpen(),
      antennas: antennasOpen(),
      doors: doorsOpen(),
      ground: groundOpen,
      chutes: chutesShut(snap).length ? false : null,
      rcs: snap.rcs ? snap.rcs.on : null,
      lights: rocket.hasLights ? lightsNow() : null,
    };
    navCluster.update(nav);
  }
  const env = drawHud(snap, r, v, t);
  // (figures to be read: ten times a second will do)
  if (f.now - dockAt > 100) {
    dockAt = f.now;
    const step = stepNow(snap, nav, env, snap.crew.aboard.length);
    staging.goesBy(step, powerNow(snap));
    if (isMobile()) mobileUI.dock.update(dockNow(snap, nav, env, step));
  }
  frameNodePanel(f.now);
  drawColumn(f.now, nav, env);
}
