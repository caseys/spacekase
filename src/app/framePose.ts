/**
 * The start of a frame: the Frame record, and the phases that place the ship, the lines and the pad. main.ts hands in what it takes (wireFramePose).
 */
import { keepAir, stretches } from "./airLine";
import { goesRound } from "../sim/predict";
import { metreFor } from "../render/detail";
import {
  type Body,
  BODIES,
  bodyPos,
  surfaceVelocity,
  spin,
  sunAt,
  centerOn,
} from "../sim/bodies";
import { type MapOverlay } from "../render/mapOverlay";
import { type EvaSnap } from "../sim/protocol";
import {
  type Vec3,
  type Quat,
  len,
  dot,
  scale,
  qmul,
  norm,
  sub,
  add,
  qRotate,
} from "../sim/vec";
import * as THREE from "three/webgpu";
import {
  vrButton,
  vr,
  setVrBuilder,
  vrBuilder,
  flare,
  bigPad,
  padWreck,
  padSpot,
  baseView,
  hidden,
  sparePads,
  padFx,
  padGearT,
  setPadGearT,
  sunDir,
  shipLines,
  belts,
  pluginLines,
  overlayBall,
  setOverlayNote,
  suns,
  setEvaShown,
  evaShown,
  baseHost,
  infra,
  intro,
  usedMarkers,
  editor,
  padGear,
  shots,
  snap,
  appMode,
  live,
  camera,
  partMenu,
  craft,
  padSite,
  pad,
  setPadSite,
  setPadAt,
  lines,
  mapMode,
  mapHome,
  mapFocus,
  chase,
  padAt,
  browsing,
  picker,
  queue,
  radiation,
  patches,
  tankMenus,
  chosen,
  infraOn,
  showTrajectory,
  snapAt,
  mapLift,
  setRenderFocus,
  CURRENT_COLORS,
  overlayOn,
  beltsOn,
  rocket,
  onFoot,
  walk,
  lastFrameTime,
} from "./ctx";
import { VrBuilder } from "../editor/vrBuilder";
import { titleScreen } from "../plugins/title";
import { toBooth } from "./vrSeat";
import { siteById, sites, type Placed, padBy } from "../terrain/sites";
import { towerPlan } from "../sim/tower";
import { compile } from "../vessel/craft";
import { SUN_DIR } from "../render/terrain";
import { CrewView, type Shown } from "../render/crewView";
import { ahead, panelPlace } from "./worldViews";
import { followShip } from "./viewState";
import {
  recompute,
  lastPredict,
  fillLine,
  dirtyFrom,
  stopToBrake,
  stopToCatch,
  setSurfK,
  setLineNow,
  surfK,
  electricOnly,
} from "./targeting";
import { propagate } from "../sim/kepler";
import { atBody, atWorld, turnedAbout, qAbout } from "../sim/axis";
import { liftsIn } from "../sim/surroundings";
import { MAX_HEIGHT, surfaceHeight } from "../terrain/height";
import { safeText } from "../vessel/partFile";
import {
  deckAt,
  nearestSite,
  beside,
  VR_PAD_SIGHT,
  PAD_SIGHT,
  turnToSite,
} from "../render/pads";
import { setPlace, placeFrom } from "./places";
import { readLast } from "../gate/page";
import { setCalendar } from "../sim/season";
import { ONE_SEASON } from "../render/snowfall";
import { modPanels } from "../ui/modPanels";
import { tickInventory } from "../world/lyingSync";
import { tickAlarms } from "../plugins/alarms";
import { tickMasterAlarm } from "./masterAlarm";
import { under } from "../render/bodyOrbits";
import { setNorth } from "../sim/north";
import { setRibbonView } from "../render/ribbon";
import { placedLines } from "../gate/lines";
import { onPad } from "./launching";
import { padKey } from "../terrain/sites";
import { lightBase } from "../render/base";
import { cloudSize } from "../render/smoke";
import { dries } from "../render/padPool";
import { around } from "../sim/temperature";
import { Q } from "../quality";
import { hurtOf, tellTowers } from "./padRepair";
import { evaSnap } from "./evaControls";
import { autoLines, shipOrbits } from "./othersView";
import { drawSpots } from "./switching";
import { infraFocus, infraSun } from "./builderMap";
import {
  firstCrew,
  homeOnly,
  needSite,
  ownSites,
  siteChoice,
} from "./worldNow";
import { chooseSite, noSiteOn, shipsOffered } from "./ownShips";
import { makeSite } from "./viewMenus";
import { online } from "./online";
import { v3, flying } from "./frameTools";

/** What it takes of main.ts. */
export interface FramePoseHooks {
  inVrBuilder: () => boolean;
  overlayOf: (b: Body) => MapOverlay | null;
  steer: () => void;
}
let main: FramePoseHooks;
const editorBench = () => editor.bench;
function vrBuild(dt: number, now: number) {
  if (vrBuilder == null)
    setVrBuilder(
      new VrBuilder(vr!, editorBench(), {
        crew: firstCrew,
        gap: editor.gap,
        ships: () => shipsOffered().map((s) => s.craft),
        open: (c) => editor.load(c),
        rollOut: () => {
          toBooth(true);
          editor.launchNow();
        },
        base: {
          ...baseHost,
          site: () => (needSite() ? null : siteById(live.world.site)),
          ownSites,
          friend: () => online?.friendBase(noSiteOn) ?? null,
          full: () => online?.cantBuildSite() ?? null,
          newcomer: homeOnly,
          choice: siteChoice,
          barred: noSiteOn,
          choose: chooseSite,
          make: makeSite,
          tower: () => towerPlan(compile(editor.bench.state().craft)),
        },
      }),
    );
  vrBuilder!.frame(camera, dt, vr!.asking, now);
}
let lastFrame!: number;
let tShown = 0;
let lastClock!: number;
let lastEff = 1;

/**
 * What one frame works out once and its later phases read. There is one record, filled anew each
 * frame (theFrame): nothing here outlives the frame, and no phase allocates it.
 *
 * The frame is cut into phases, frameStart to frameRender, which `frame()` calls in order. The order
 * matters, and is the order the code always had:
 *  - Pose comes first. Everything after it is placed relative to `focus` (the floating origin), at
 *    the time `t` of the smooth clock, and lit from the sun's direction as seen from there.
 *  - Pad before Ships and Camera: it chooses the site (padSite) that they stand things on and look at.
 *  - Wreck resets lastDust, lastWreck and lastSmoke. The phases before it step by "now − lastDust":
 *    put after it, they would stand still.
 *  - Shadows before Camera: it also puts the view back outside when the cabin is gone.
 *  - Camera, then Eye, then Ground: terrain detail follows the camera, so the camera is final first.
 *    Markers and Hud project through it too.
 *  - Eye places the cockpit with the sun's colour and strength of the frame before: Sky sets them
 *    (the eclipse) after the camera, which it needs. That is fine.
 *  - Render is last, and sets lastFrameTime, which Eye, Sky and Render step by.
 */
export interface Frame {
  /** performance.now() at the start of the frame, ms. */
  now: number;
  /** The body the ship is at. */
  B: (typeof BODIES)[number];
  /** Seconds from the snapshot to the time shown. */
  dt: number;
  /** The ship carried forward to `t`: position and velocity relative to B (inertial), and attitude. */
  r: Vec3;
  v: Vec3;
  q: Quat;
  /** The time shown, sim s: a smooth clock that follows the snapshots. */
  t: number;
  /** The ship's +Y axis in the world. */
  nose: Vec3;
  /** The ship's root part and the middle of its stack, in world coordinates (from the star). */
  vesselRoot: Vec3;
  vesselCentre: Vec3;
  /** Whoever outside is being controlled (null: nobody), where they are drawn, and the body they are at (B if nobody). */
  evaO: EvaSnap | null;
  evaS: Shown | undefined;
  evaB: (typeof BODIES)[number];
  /** The time of the world's clock that the sky, the weather and the season are shown as at, and how fast it runs: the world's own, except in a scene with a moment of its own. */
  look: number;
  lookWarp: number;
  /** Sunlight's strength at the focus, by distance from the star. */
  sunK: number;
  /** The render origin this frame, in world coordinates; `rel` is a world point seen from it, `place` puts an object there. */
  focus: Vec3;
  rel: (world: Vec3) => Vec3;
  place: (o: THREE.Object3D, world: Vec3) => THREE.Vector3;
  /** Height of the ship's centre of coordinates above B's radius, m. */
  alt: number;
  /** Terrain height under the ship, worked out on first use. */
  hUnder: () => number;
  /** Trajectory lines are shown (the map, or the flight view with them on). */
  trajOn: boolean;
  /** The site near the ship (null: none), and the pad in use: its deck in the world, how far off, its up. */
  here: Placed | null;
  padWorld: Vec3;
  padDist: number;
  padUp: Vec3;
  /** The camera in world coordinates, once it is final. */
  camWorld: Vec3;
  /** What is left of the burn under way (see remainingNow). */
  rem: Vec3 | null;
}
export let theFrame!: Frame;

/**
 * A phase of the frame. Plugins' frame hooks and the calendar, open menus kept current, then the
 * controls. False: the builder is open, and has drawn itself.
 */
export function frameStart(f: Frame): boolean {
  const now = performance.now();
  tickMasterAlarm();
  setPlace(
    placeFrom(titleScreen.covers, appMode, mapMode || browsing, infraOn),
  );
  const date = readLast("calendar")?.through ?? null;
  setCalendar(date);
  ONE_SEASON.value = date === null ? 0 : 1;
  modPanels.tick(panelPlace());
  for (const m of tankMenus) m.menu.tick();
  tickInventory();
  partMenu.tick(); // keeps its switches and readouts current while open
  chosen.tick();
  if (vrButton) {
    const no = titleScreen.covers || mapMode || infraOn;
    if (vrButton.hidden !== no) vrButton.hidden = no;
  }
  if (vr?.settling) {
    lastFrame = now;
    if (vr.on) vr.render(null);
    return false;
  }
  if (appMode === "editor") {
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    flare.hide();
    if (main.inVrBuilder()) return (vrBuild(dt, now), false);
    vrBuilder?.end();
    if (vr?.on) vr.render(null);
    else if (!picker?.open && !titleScreen.covers) editor.frame();
    return false;
  }
  main.steer();
  drawSpots();
  lastFrame = now;
  usedMarkers.clear();
  // For the later phases.
  f.now = now;
  return true;
}

/**
 * A phase of the frame. Where everything is, now. How often to predict; the smooth clock; the snapshot
 * carried forward to it (r, v, q); who is outside; the focus the scene is drawn round (the floating
 * origin) and the sun's direction from there.
 */
export function framePose(f: Frame) {
  flying(snap);
  const { now } = f;
  // Predict often only while the path is changing (thrust, air, a node being edited); a
  // coasting orbit only needs its countdowns refreshed now and then.
  const pathMoves =
    snap.mode === "flight" || snap.thrust > 0 || dirtyFrom < queue.length;
  // The line is sampled densely only around where the vessel was when it was built; once the
  // vessel has flown ~3 km on (fast under warp), the coarse chords sit tens of metres off it.
  const o = lines[0]?.userData.origin as Vec3 | undefined;
  const drifted = !!o && lines[0].visible && len(sub(snap.r, o)) > 3_000;
  if (now - lastPredict > (pathMoves ? 100 : drifted ? 100 : 2_000)) {
    recompute(drifted);
  }
  stopToBrake(snap);
  stopToCatch(snap);
  tickAlarms();
  const B = BODIES[snap.body];
  centerOn(B);

  // Extrapolate the latest snapshot to "now". Snapshots arrive unevenly, so the shown time is a
  // smooth clock: it advances with the frame, is pulled gently toward the sim, never runs
  // backwards, and only jumps on big changes (warp, reset). Otherwise positions, altitude and
  // the trajectory jitter by a step's worth from frame to frame.
  const eff =
    snap.mode === "destroyed" && !snap.crew.out.length ? 0 : snap.effWarp;
  const simNow = snap.t + ((now - snapAt) / 1000) * eff;
  const frameDt = Math.min(0.1, (now - lastClock) / 1000);
  lastClock = now;
  if (Math.abs(simNow - tShown) > Math.max(0.25, eff * 0.25) || eff !== lastEff)
    tShown = simNow;
  else
    tShown = Math.max(
      tShown,
      tShown + frameDt * eff + (simNow - (tShown + frameDt * eff)) * 0.08,
    );
  lastEff = eff;
  let dt = tShown - snap.t;
  if (snap.warpTarget !== null) dt = Math.min(dt, snap.warpTarget - snap.t);
  let r = snap.r;
  let v = snap.v;
  let q = snap.q;
  if (snap.mode === "rails") ({ r, v } = propagate(snap.r, snap.v, dt, B.mu));
  else if (snap.mode === "landed") {
    const a = (2 * Math.PI * dt) / B.rotationPeriod;
    r = turnedAbout(B, snap.r, a);
    v = surfaceVelocity(B, r);
    q = qmul(qAbout(B, a), snap.q);
    // Just down on water it still goes up and down.
    const bobs = sub(snap.v, surfaceVelocity(B, snap.r));
    r = add(r, scale(bobs, dt));
    v = add(v, bobs);
  } else if (snap.mode === "flight") r = add(snap.r, scale(snap.v, dt));
  else if (len(snap.r) - B.radius < MAX_HEIGHT[B.id] + 1000) {
    // Destroyed: where it came down turns with the ground (flight.ts's aftermath).
    r = turnedAbout(B, snap.r, (2 * Math.PI * dt) / B.rotationPeriod);
    v = surfaceVelocity(B, r);
  } else ({ r, v } = propagate(snap.r, snap.v, dt, B.mu));
  const t = snap.t + dt;

  const nose = qRotate(q, [0, 1, 0]);
  const vesselRoot = add(bodyPos(B, t), r);
  // Everyone outside, where they are drawn this frame; the view is centred on the one being controlled.
  setEvaShown(
    new Map(
      snap.crew.out.map((o) => [
        o.id,
        CrewView.shown(o, snap!.t, dt, {
          r,
          v,
          q,
          rails: snap!.mode === "rails",
        }),
      ]),
    ),
  );
  const evaO = evaSnap();
  const evaS = evaO ? evaShown.get(evaO.id) : undefined;
  const evaB = evaO ? BODIES[evaO.body] : B;
  const vesselCentre = add(
    vesselRoot,
    scale(
      nose,
      (craft.top[snap.stageIdx] -
        (snap.gear ? craft.bottom : craft.bottomStowed)[snap.stageIdx]) /
        2,
    ),
  );
  if (infraOn) infra.glide(); // before anything asks where it looks
  followShip();
  // Sunlight comes from the star, wherever the view is: its direction and strength follow the position (inverse square, kept playable).
  const focus0 = mapMode
    ? mapHome
      ? add(bodyPos(B, t), scale(norm(r), under(B, len(r), mapLift)))
      : bodyPos(BODIES[mapFocus], t)
    : infraOn
      ? infraFocus(t)
      : evaS
        ? add(
            add(bodyPos(evaB, t), evaS.r),
            scale(norm(evaS.r), 0.22 + (evaS.low ?? 0)),
          )
        : vesselCentre;
  suns.shine(mapMode && !mapHome ? BODIES[mapFocus] : B, focus0, t, B);
  // A scene under another time's sky (shots/director.ts): the sun stands over the ground as it does then.
  const moment = mapMode ? null : shots.director.moment;
  const look = moment ?? t;
  if (moment !== null) {
    const to = norm(sunAt(B, [0, 0, 0], look).to);
    suns.dir.set(...atWorld(B, t, atBody(B, look, to))); // (the sky's disc goes by this one)
  }
  if (infraOn) suns.dir.set(...infraSun(t));
  sunDir.copy(suns.dir);
  SUN_DIR.value.copy(sunDir);
  const sunK = suns.share;
  const focus = focus0;
  const rel = (world: Vec3) => sub(world, focus);
  setRenderFocus(focus, t);
  const place = (o: THREE.Object3D, world: Vec3) =>
    o.position.copy(v3(rel(world)));
  const alt = len(r) - B.radius;
  // Terrain height under the vessel, computed once per frame on first use.
  let hUnderV: number | null = null;
  const hUnder = () =>
    (hUnderV ??= surfaceHeight(B.id, norm(atBody(B, t, r)), B.radius));
  // For the later phases.
  f.B = B;
  setNorth(B);
  f.dt = dt;
  f.r = r;
  f.v = v;
  f.q = q;
  f.t = t;
  f.look = look;
  f.lookWarp = moment === null ? snap.effWarp : 1;
  f.nose = nose;
  f.vesselRoot = vesselRoot;
  f.vesselCentre = vesselCentre;
  f.evaO = evaO;
  f.evaS = evaS;
  f.evaB = evaB;
  f.sunK = sunK;
  f.focus = focus;
  f.rel = rel;
  f.place = place;
  f.alt = alt;
  f.hUnder = hUnder;
}

/**
 * A phase of the frame. Trajectory lines put in place (the current one refilled when seen from close
 * by), other ships' orbits, the map's overlay, radiation belts and plugins' lines.
 */
export function frameLines(f: Frame) {
  flying(snap);
  const { B, r, t, rel, place, alt } = f;
  // Zoomed in close on a closed orbit: re-sample the current line around where the vessel is
  // drawn, every frame (512 points, cheap). The vessel then sits on a vertex and the line glides
  // with it instead of jumping by centimetres at each rebuild.
  const cur = stretches(patches)[0]?.p;
  const top = B.atmosphere?.top;
  setSurfK(top ? THREE.MathUtils.smoothstep(alt, top * 0.6, top) : 1);
  setLineNow(t);
  // In the air the surface-relative path changes as the planet turns: refill it every frame too.
  const closed = !!cur && goesRound(cur);
  const trajOn = mapMode || showTrajectory;
  if (
    trajOn &&
    lines[0].visible &&
    cur?.body === snap.body &&
    (closed
      ? !mapMode && chase.dist < 5_000
      : surfK < 1 ||
        cur.end === "impact" ||
        !!cur.lands ||
        snap.thrust > 0 ||
        (!mapMode && chase.dist < 5_000))
  ) {
    fillLine(lines[0], cur, CURRENT_COLORS[0], r);
  }
  if (trajOn) keepAir();
  setRibbonView(innerWidth, innerHeight);
  lines.forEach((l) =>
    place(
      l,
      add(bodyPos(BODIES[l.userData.body], t), l.userData.origin ?? [0, 0, 0]),
    ),
  );
  for (const l of lines) {
    l.layers.set(trajOn ? 0 : 31);
    l.showHidden(mapMode);
  }
  shipOrbits(t);
  {
    const b = BODIES[mapHome ? snap.body : mapFocus];
    const o = mapMode && overlayOn ? main.overlayOf(b) : null;
    setOverlayNote(o ? `<br>${safeText(o.name)}` : "");
    overlayBall.update(o, b.radius * 1.003, rel(bodyPos(b, t)), spin(b, t), b);
  }
  {
    const b = BODIES[mapHome ? snap.body : mapFocus];
    const of = b.field
      ? b
      : b.parent !== null && BODIES[b.parent].field
        ? BODIES[b.parent]
        : null;
    belts.update(
      mapMode && beltsOn ? of : null,
      of ? radiation.book.shells(of) : [],
      t,
      of ? rel(bodyPos(of, t)) : [0, 0, 0],
    );
  }
  pluginLines.update(
    mapMode ? [...placedLines(t, ahead()), ...autoLines(t)] : [],
    rel,
  );
  for (const l of shipLines) {
    l.showHidden(mapMode);
    if (l.visible)
      place(
        l,
        add(
          bodyPos(BODIES[l.userData.body], t),
          l.userData.origin ?? [0, 0, 0],
        ),
      );
  }
  // For the later phases.
  f.trajOn = trajOn;
}

/** Farther than this none of a site's pads is drawn, m: they lie some way apart. */
const AWAY = PAD_SIGHT + 20_000;
/** The pads are worked on this long after they were last in view, ms: till their shadows have faded (render/keptShadow.ts). */
const LINGER = 2000;
let padSeen = 0; // when they last were
let padRests = false; // out of view, and all put away
/** s of the pad's time that its tower hasn't been moved by yet. */
let gearLate = 0;
let near: Placed | null = null; // the site nearest the ship, as last worked out: when, at which body, and of which sites
let nearAt = -Infinity;
let nearBody = -1;
let nearOf: Placed[] | null = null;
let padPut = false; // padSpot has been put where it goes
/** The pad in use is the one nearest the ship. High up, where none is in view, it is looked for once a second. */
function siteHere(f: Frame): Placed | null {
  const body = snap!.body;
  if (
    f.alt > AWAY &&
    !infraOn &&
    f.now - nearAt < 1000 &&
    body === nearBody &&
    sites() === nearOf
  )
    return near;
  const pf = atBody(BODIES[body], f.t, f.r);
  near = nearestSite(body, pf);
  [nearAt, nearBody, nearOf] = [f.now, body, sites()];
  const [site, at] = [padSite, padAt];
  setPadSite(near ?? padSite);
  setPadAt(padBy(padSite, pf));
  if (site !== padSite || at !== padAt || !padPut) {
    beside(padSite, padAt, padSpot.matrix);
    padSpot.matrixWorldNeedsUpdate = padPut = true;
  }
  return near;
}

/**
 * A phase of the frame. The launch site nearest the ship: the pad, its tower and arms, lights,
 * buildings, steam. With no pad in view only where the nearest is.
 */
export function framePad(f: Frame) {
  flying(snap);
  const { now, t, vesselRoot } = f;
  tellTowers();
  const here = siteHere(f);
  const padWorld = deckAt(padSite, t);
  const padDist = here ? len(sub(padWorld, vesselRoot)) : Infinity;
  // For this and the later phases.
  f.here = here;
  f.padWorld = padWorld;
  f.padDist = padDist;
  f.padUp = atWorld(BODIES[padSite.body], t, padSite.up);
  const real = Math.min(0.1, (now - padGearT) / 1000);
  setPadGearT(now);
  gearLate += real * (snap.effWarp || 1);
  if (infraOn || (vr?.on && onFoot) || (!mapMode && padDist < AWAY)) {
    padSeen = now;
    padRests = false;
  } else if (padRests) return;
  else padRests = now - padSeen > LINGER; // (once more, which puts it all away)
  drawPad(f, real);
}
const _spot = new THREE.Vector3();
/** real: s since the last frame. */
function drawPad(f: Frame, real: number) {
  flying(snap);
  const { now, r, t, vesselRoot, place, padWorld, padDist, padUp } = f;
  pad.visible = !mapMode && padDist < (vr?.on ? VR_PAD_SIGHT : PAD_SIGHT);
  place(pad, padWorld);
  turnToSite(pad, padSite, t);
  bigPad.visible = padSite.pad.level === 2;
  padGear.setVehicle(towerPlan(craft), padAt.pad);
  padFx.pad = padAt.pad;
  padFx.flood = !!padSite.built?.some((b) => b.kind === "tower"); // (a smaller pad is drawn with the buildings)
  sparePads.group.visible = !mapMode;
  const walks = vr?.on && onFoot ? walk : null;
  walks?.ride(Math.min(0.1, (now - lastFrameTime) / 1000));
  // (the sim's are where they were at its last step, as those who ride in them)
  const lifts = walks ? walks.lifts : liftsIn(snap.crew?.lifts, t - snap.t);
  if (!mapMode)
    sparePads.update(
      snap.body,
      padSite,
      padAt,
      infra.lifted,
      atBody(BODIES[snap.body], t, r),
      t,
      towerPlan(craft),
      place,
      lifts,
    );
  const dtPad = real * (snap.effWarp || 1);
  // Pad lights come on at dusk (by the sun's height at the pad).
  const padSun = dot(padUp, [sunDir.x, sunDir.y, sunDir.z]);
  const onIt = infraOn && !onPad(padAt) ? null : snap.pad; // looking at the site: nothing stands there unless it does
  padGear.follow(lifts?.[padKey(padAt)]); // (a player in VR by the ship works it from its boards)
  padGear.update(
    onIt,
    gearLate,
    pad.visible ? Math.max(0, Math.min(1, (0.08 - padSun) / 0.16)) : 0,
  );
  gearLate = 0;
  rocket.openDoors(onIt ? padGear.doorway : 0);
  lightBase(Math.max(0, Math.min(1, (0.1 - padSun) / 0.16)), now / 1000);
  const broken = hurtOf(padAt);
  padGear.damage(broken?.tower ?? 0);
  padWreck.set(broken?.pad ?? 0, padAt.pad);
  baseView.site = padSite;
  if (!infraOn) baseView.set(padSite.built ?? []);
  else infra.tick(real);
  const far = infraOn ? 0 : camera.position.distanceTo(pad.position);
  baseView.from(far);
  padGear.from(
    Math.min(
      far * 1e6, // (0 in the Infra tab)
      camera.position.distanceTo(padSpot.getWorldPosition(_spot)),
    ),
  );
  if (pad.visible) {
    if (intro?.phase === "loading") baseView.ahead();
    baseView.look(camera.position, metreFor());
    baseView.update(dtPad, padFx.flowing);
  }
  pad.updateMatrix();
  if (!infraOn) baseView.hides(hidden, pad.visible);
  else hidden.behind([], pad.matrix);
  padGear.group.updateMatrix();
  padGear.lightRoot.matrix
    .multiplyMatrices(pad.matrix, padSpot.matrix)
    .multiply(padGear.group.matrix);
  if (!pad.visible) return;
  // Steam only while the engines fire close over the deck.
  const firing =
    snap.thrust > 0 &&
    len(sub(deckAt(padAt, t), vesselRoot)) < 120 &&
    !electricOnly()
      ? cloudSize(snap.thrust)
      : 0;
  const B = BODIES[padSite.body];
  padFx.update(
    dtPad,
    onIt,
    firing,
    Math.max(0, Math.min(1, (padSun + 0.15) * 4)),
    camera,
    !vr?.on && Q().padWater === "liquid",
    t,
    padFx.pooled
      ? dries(around(B, sub(padWorld, bodyPos(B, t)), t), padSun)
      : 1,
  );
}

export function wireFramePose(hooks: FramePoseHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startFramePose() {
  lastFrame = performance.now();
  lastClock = performance.now();
}

/** And what runs further on. */
export function startFramePose2() {
  theFrame = {
    now: 0,
    B: BODIES[0],
    dt: 0,
    r: [0, 0, 0],
    v: [0, 0, 0],
    q: [0, 0, 0, 1],
    t: 0,
    look: 0,
    lookWarp: 1,
    nose: [0, 1, 0],
    vesselRoot: [0, 0, 0],
    vesselCentre: [0, 0, 0],
    evaO: null,
    evaS: undefined,
    evaB: BODIES[0],
    sunK: 1,
    focus: [0, 0, 0],
    rel: (world) => world,
    place: (o) => o.position,
    alt: 0,
    hUnder: () => 0,
    trajOn: false,
    here: null,
    padWorld: [0, 0, 0],
    padDist: Infinity,
    padUp: [0, 1, 0],
    camWorld: [0, 0, 0],
    rem: null,
  };
}
