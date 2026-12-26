import "./ui/sheets.css"; // first: every style sheet, in their order
import { showTunnel, tunnelFrame } from "./app/tunnelView";
import { showLostLine } from "./app/lostLine";
import { log as gateLog, tell as tellGate } from "./gate/door";
import "./gate/physics";
import { lookFrom as startLook } from "./gate/look";
import { ownFrom } from "./gate/own";
import { carriedNow, itemsFrom } from "./gate/items";
import { shipDataOf } from "./app/shipCommands";
import { baseDataOf } from "./app/baseCommands";
import { launched } from "./gate/asks";
import { modelsComing } from "./gate/scene";
import { showFrom } from "./gate/show";
import "./ui/modTrouble";
import { type Other, Others } from "./world/others";
/**
 * main.ts: the page. The composition root of the game.
 *
 * It builds the renderer and the scene, starts the sim worker (src/sim/worker.ts, which owns the
 * physics), opens the world, and then runs one frame loop that draws the latest snapshot. Its statements
 * run once, in file order, while the module loads. docs/ARCHITECTURE.md has the processes, the contracts
 * between them, and the units and frames.
 *
 * Order of boot (file order is run order; the awaits are top-level):
 *   1. Renderer: `await renderer.init()`, part models and paint, crew mods.
 *   2. Scene: camera, VR, sun, terrain, pad, the craft being flown and its views, fleets, lines, navball.
 *   3. Sim worker, and `launch()`, which every flight starts from. `sim.onmessage` sets `snap`.
 *   4. The sections in between register their own listeners as they load (keydown, onSimEvent,
 *      setInterval, panel callbacks). Nothing flies yet: `snap` is null until a launch.
 *   5. The world: `const live = await …` (login, the title where there is a world to choose (ui/firstSplash.ts),
 *      loading, the first save), then what depends on it.
 *   6. The frame loop: `renderer.setAnimationLoop(guarded(frame))`. In the builder it only draws the editor.
 *   7. Hangar: the editor and the ship picker. Then `await warmUp()`, the first flight of a
 *      `?start=` address, and the title screen (`title.ready`).
 *
 * Its pieces are in src/app/, one subject each: this file calls them in their order. The state that
 * several of them share is in src/app/ctx.ts (read by import, written through `setX(v)`). A piece never
 * imports this file, and has no statements that run when it loads: what of it runs once is in its
 * `startX()`, called here at its place in the order. Pieces import each other; the few functions that they
 * take of this file are handed to their `wireX({ … })`, all together at the top, before anything runs.
 *   A frame: framePose, frameShips, frameCamera, frameView, frameHud (frame() below calls their phases).
 *   Flying: controls, keyboard, viewState, inOut (into the cockpit and out), autoBurn, sink, solid.
 *   The map: targeting, transferTab, nodePanel, builderMap.
 *   Menus: partMenus, viewMenus, gameMenu.
 *   The cockpit: cockpitControls, cockpitReadouts, cabin.
 *   Outside (EVA): evaControls, evaMenus, evaPlace.
 *   Ships and sites: docking, welding, othersView, ownShips (launch sites too), routes, switching.
 *   The world: openWorld, worldNow, jobs, online.ts and story.ts (where src/online/ and src/story/ plug in).
 *   The page: simLink (the sim worker, the message line), screens (each screen's address).
 * Something new goes in the piece it belongs to, or in one of its own: not in here.
 *
 * Words used throughout: `snap` is the latest Snapshot from the sim (null: nothing is flying);
 * `flown` the craft being flown and `craft` the same compiled; `live` the open world; `appMode`
 * 'editor' (builder) or 'flight'; `mapMode` the map view; `simGen` counts launches, so that late
 * messages of an earlier flight can be told apart.
 */
import * as THREE from "three/webgpu";
import { WARP_LEVELS } from "./config";
import { Pace } from "./ui/pace";
import {
  keepSaid,
  lastFlown,
  startLoop,
  ownTitle,
  wireTitleVr,
  type FirstGo,
} from "./ui/firstSplash";
import { mayOpen, openElsewhere, shelfRows } from "./ui/shelfRows";
import { openWaiting } from "./ui/shipFiles";
import { titleScreen } from "./plugins/title";
import { lockPageZoom } from "./ui/zoomLock";
import { keepAwake } from "./ui/wakeLock";
import { Suns } from "./render/suns";
import { freeObjects } from "./render/free";
import { PadGear } from "./render/padGear";
import { PadWreck } from "./render/padWreck";
import { towerPlan } from "./sim/tower";
import { BaseView } from "./render/base";
import { PadFx } from "./render/padFx";
import { dispatchSimEvents, onSimEvent } from "./sim/events";
import type { Plume } from "./render/plume";
import {
  releasePlasma,
  releasePlume,
  releaseVapor,
  takePlasma,
  takePlume,
  takeVapor,
} from "./render/effectPool";
import { LensFlare } from "./render/lensFlare";
import { VrSky } from "./render/vrSky";
import {
  addSharedLights,
  applySharedLights,
  groundLightList,
  indoorLightList,
  sharedPoint,
} from "./render/sharedLights";
import { onLampLights } from "./render/lampPool";
import { seesCasts } from "./render/merge";
import { BODIES, WORLDS, TELLUS, useLevel, type Body } from "./sim/bodies";
import type {
  AdriftMsg,
  DockWith,
  EvaAct,
  FlightSave,
  SasMode,
  SavedMsg,
  Snapshot,
  StartAt,
  ToSim,
} from "./sim/protocol";
import { type Track } from "./sim/idle";
import { Fleet } from "./render/fleet";
import { Sparks } from "./render/clash";
import { Bubbles } from "./render/shields";
import { Solid } from "./world/solid";
import { settleOrbits } from "./world/moved";
import { Earning } from "./world/earning";
import { payHome } from "./app/homecoming";
import { costOf } from "./progress/ledger";
import { LiveWorld, type Hooks, type Idle } from "./world/live";
import { openScreen, trackScreens, wireScreens } from "./app/screens";
import { register } from "./app/presence";
import { afterSnapshot } from "./app/commands";
import { showSpots } from "./ui/spots";
import { spotsFor } from "./app/launchSpot";
import { padOf, padShip } from "./app/launching";
import { builderLines, judgeLeft, leftLines, leaveFor } from "./app/leaving";
import {
  safeWays,
  inStory,
  toShack,
  recover,
  backToSafe,
  restartLabel,
  lostShip,
  safeShip,
} from "./app/safe";
import { commandsFor } from "./plugins/commands";
import { earned as earnedNow } from "./plugins/narration";
import {
  BrowserStore,
  NoStore,
  newWorld,
  marksOf,
  type Contents,
  type Vessel,
  type World,
} from "./world/store";
import { modsPanel, modsScreen, shipsUsing, watchList } from "./ui/mods";
import { ShipPicker } from "./ui/shipPicker";
import { ask, inlineList, inPane, type Row } from "./ui/worlds";
import { oldFlags } from "./render/crewView";
import {
  Quat,
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qmul,
  scale,
  sub,
} from "./sim/vec";
import {
  honest,
  wasOf,
  Compiled,
  Craft,
  cloneCraft,
  compile,
} from "./vessel/craft";
import { EXAMPLES, starter } from "./vessel/stock";
import { baseId } from "./vessel/versions";
import {
  applyDrop,
  moveStage,
  restageInto,
  splitItem,
  stageItems,
} from "./vessel/staging";
import type { DragSrc } from "./ui/stageList";
import { workerName } from "./plugins/choices";
import {
  Editor,
  loadCurrentCraft,
  modsInUse,
  reloadKeeping,
} from "./editor/editor";
import {
  copyCraft,
  deleteCraft,
  keepCrafts,
  savedCrafts,
} from "./editor/designs";
import { liveMods, tellMended } from "./app/liveMods";
import { createLaunchPad } from "./render/planet";
import { SparePads } from "./render/pads";
import { siteById, sites } from "./terrain/sites";
import { MATERIAL } from "./world/stock";
import { hasGround } from "./world/sites";
import { BootWait } from "./ui/bootWait";
import { QuadTerrain, SUN_DIR } from "./render/terrain";
import { NearOcean } from "./render/nearOcean";
import { Rings } from "./render/rings";
import { mapAnglesNow, mapHeight } from "./render/mapPlane";
import { atBody, sinLat } from "./sim/axis";
import { clearPushes } from "./render/windPush";
import { tremor } from "./render/tremor";
import { Cities } from "./render/cities";
import {
  onModels,
  openModels,
  preloadModels,
  usingModels,
} from "./render/models";
import "./plugins/guests";
import { loadPaints } from "./render/paints";
import { loadDecor } from "./render/decor";
import { loadCrewMods } from "./crew/mods";
import { loadScenery } from "./render/scenery";
import { Snowfall } from "./render/snowfall";
import { Adrift } from "./render/adrift";
import { WET } from "./render/puddles";
import { season } from "./sim/season";
import { worldObjects } from "./plugins/worldObjects";
import { fmtKg } from "./vessel/resources";
import { MapLines } from "./render/mapLines";
import { OverlayBall, type MapOverlay } from "./render/mapOverlay";
import { Ribbon } from "./render/ribbon";
import { CableView } from "./render/cable";
import {
  ahead,
  bodiesAt,
  designNow,
  groundAt,
  shipViews,
  sitesAt,
  bodiesNews,
  crewNow,
  dockedNow,
  jointsNow,
  partsNow,
  powerNow,
  shipsNews,
} from "./app/worldViews";
import { Dust } from "./render/dust";
import { Specks } from "./render/specks";
import { SmokeTrail } from "./render/smoke";
import { Splashes } from "./render/splash";
import { watchLandings, retryMark, retryLabel } from "./app/landed";
import { StagePuff } from "./render/stagePuff";
import { Wreck, Wrecks, scorchWarmers } from "./render/wreck";
import { Debris, castAsDebris } from "./render/debris";
import { PARTS } from "./vessel/catalog";
import { type MenuRow } from "./ui/partMenu";
import { partChoice } from "./app/partChoice";
import { inventory } from "./ui/inventory";
import { VrInventory } from "./render/vrInventory";
import { syncLying } from "./world/lyingSync";
import { setUiHost, uiHooks } from "./plugins/ui";
import { makeWhere } from "./wall/where";
import { lockedWhy, ordersNow, read as readValues } from "./gate/page";
import { setAlarmHost } from "./plugins/alarms";
import { Ahead } from "./render/ahead";
import { Sky } from "./render/sky";
import { beamIn } from "./render/beam";
import { Cockpit } from "./render/cockpit";
import { Float } from "./ui/float";
import { CAPSULES } from "./render/capsuleSpec";
import { CrewView } from "./render/crewView";
import { crewShadows } from "./render/crewShadow";
import { crewMirrorFrame } from "./render/crewMirror";
import { CONTACT } from "./render/terrain";
import { Footmarks } from "./render/footmarks";
import { Auroras } from "./render/aurora";
import { Belts } from "./render/belts";
import { BeltGlow } from "./render/beltGlow";
import { Venting } from "./render/venting";
import { LeakSpray } from "./render/leakSpray";
import { NotebookPanel } from "./ui/notebook";
import { Wearer } from "./render/vrAvatar";
import { otherSeat } from "./app/otherSeat";
import { onRung, reachIn } from "./app/goOut";
import { type Hold as HandHold } from "./render/vrHold";
import { sway } from "./app/seaWaves";
import {
  ableLevel,
  crewMember,
  seating,
  oldCrew,
  chosen as crewChosen,
} from "./crew/roster";
import { setWindowShine } from "./render/partmesh";
import {
  Q,
  antialias,
  frameLimit,
  pixelRatio,
  onGraphics,
  settings,
} from "./quality";
import { gfxInfo } from "./ui/graphicsSettings";
import { surfaceHeight } from "./terrain/height";
import { RocketView } from "./render/rocket";
import { applyVivid, outputType, setupVivid } from "./render/vivid";
import { Backdrop } from "./render/backdrop";
import { defaultView } from "./app/defaultView";
import { onceDown, whyLost } from "./app/aloft";
import { ChaseCamera } from "./render/camera";
import { Navball } from "./render/navball";
import { NavCluster } from "./ui/navCluster";
import { world } from "./audio/world";
import { RadiationWatch } from "./science/watch";
import { pageAlarm, pageAlarmOver } from "./app/masterAlarm";
import { EnvironmentPanel } from "./ui/environment";
import { DeedWatch } from "./progress/watch";
import { whereIs as whereFrom } from "./world/errands";
import { ProgramPanel } from "./ui/program";
import { earns } from "./progress/program";
import { initTriggers } from "./audio/triggers";
import { voice } from "./audio/voice";
import { audio } from "./audio/engine";
import { boing } from "./audio/cockpit";
import { initMusic } from "./music/director";
import { ActionBar, Menu, StagingPanel, fmtTime } from "./ui/hud";
import { sendPictures } from "./terrain/pictures";
import { idleRunner } from "./app/idleRun";
import {
  lacksOf,
  modSet,
  modsFor,
  needed,
  stayOn,
  takeModsOf,
} from "./app/worldMods";
import { StarArrows } from "./ui/starArrows";
import { BodyOrbits } from "./render/bodyOrbits";
import { GasGiant } from "./render/gasGiant";
import { DistantBodies } from "./render/distantBodies";
import { VR, VrView, vrBooted, vrRenderer } from "./render/vr";
import { VR_SAFE, vrLook, vrPrefs } from "./render/vrPrefs";
import { startsSeated, toBooth } from "./app/vrSeat";
import { VrField } from "./render/vrField";
import { vrSettings } from "./ui/vrSettings";
import { canPlace } from "./app/place";
import { vrMenuHost } from "./app/vrMenu";
import { vrTitle } from "./app/vrTitle";
import {
  afloat,
  backAfloat,
  endFloat,
  leaveFloat,
  sitIn,
  startFloat,
  wireAfloat,
} from "./app/afloat";
import {
  snap,
  intro,
  evaId,
  rocket,
  padSite,
  setPadGear,
  flown,
  changing,
  craft,
  throttleTarget,
  lightsOn,
  mapMode,
  mapHome,
  mapFocus,
  hopping,
  appMode,
  flownItems,
  warpIdx,
  simGen,
  picker,
  store,
  browsing,
  started,
  targetShip,
  mapTween,
  infraOn,
  zoomIn,
  showTrajectory,
  padAt,
  setPadAt,
  setPadSite,
  setFlown,
  setFlownItems,
  setCraft,
  setRocket,
  setAppMode,
  setShowTrajectory,
  setStore,
  setStayInside,
  setThrottleTarget,
  setLightsOn,
  setSpeedMode,
  setWarpIdx,
  setSimGen,
  setSnap,
  setIntro,
  setCamTween,
  setSnapAt,
  setTargetShip,
  setTargetPart,
  setMapFocus,
  setMapHome,
  setMapTween,
  setMapLift,
  setZoomIn,
  setPicker,
  live,
  earning,
  scene,
  wreck,
  fleet,
  sparks,
  debris,
  others,
  partMenu,
  deeds,
  setScene,
  setWreck,
  setFleet,
  setSparks,
  setDebris,
  setOthers,
  setLive,
  setEarning,
  setDeeds,
  control,
  sinking,
  holdRate,
  engineCfg,
  setSinking,
  setHoldRate,
  canvas,
  camera,
  pad,
  cockpit,
  crewView,
  othersFleet,
  opening,
  radiation,
  welder,
  setCanvas,
  setCamera,
  setPad,
  setCockpit,
  setCrewView,
  setOthersFleet,
  setBeltsOn,
  setOverlayOn,
  setChosen,
  setRadiation,
  setNotebook,
  chase,
  float,
  cutScenes,
  setNodeEl,
  setChase,
  setFloat,
  LINE_PTS,
  lines,
  menu,
  setLines,
  setMenuNow,
  vrButton,
  vr,
  vrBuilder,
  bigPad,
  padWreck,
  padSpot,
  baseView,
  sparePads,
  padFx,
  sunDir,
  infra,
  usedMarkers,
  editor,
  setVrButton,
  setVr,
  setFlare,
  setBigPad,
  setPadWreck,
  setPadSpot,
  setBaseView,
  setSparePads,
  setPadFx,
  setPadGearT,
  setSunDir,
  setShipLines,
  setBelts,
  setPluginLines,
  setOverlayBall,
  setSuns,
  setEditor,
  setMarkersEl,
  setHandClimb,
  terrains,
  footmarks,
  pod,
  setTerrains,
  setFootmarks,
  navball,
  setNavball,
  splashes,
  stagePuff,
  setFuelAtLaunch,
  setSplashes,
  setStagePuff,
  walk,
  baseFov,
  setBaseFov,
  idleRun,
  setIdleRun,
  sepEvents,
  setSepEvents,
  news,
  msgEl,
  setMsgEl,
  swapping,
  startAt,
  setWheelsUp,
  setStartAt,
  setOrbitView,
  orbitView,
  programPanel,
  setProgramPanel,
  renderer,
  onFoot,
  setNavQ0,
  navQ0,
  setRenderer,
  sky,
  navCluster,
  environment,
  setTitleMenu,
  setMenuAwake,
  menuAwake,
  setSky,
  setNavCluster,
  setEnvironment,
  setActions,
  setStaging,
  vrMap,
  sun,
  crashBox,
  setSun,
  setCrashBox,
  dust,
  winchCable,
  smoke,
  bubbles,
  setClashes,
  clashes,
  solid,
  stageWreck,
  beltGlow,
  venting,
  leakSpray,
  setVenting,
  setLeakSpray,
  setDust,
  setWinchCable,
  setSmoke,
  setBubbles,
  setSolid,
  setStageWreck,
  setSHADOW_LAYERS,
  setBeltGlow,
  desk,
  wearer,
  backdrop,
  homeGround,
  nearOcean,
  distant,
  cityLayer,
  skyLight,
  vrSky,
  setVrSky,
  snowfall,
  airSpecks,
  bodyOrbits,
  loadScreen,
  boot,
  setLastFrameTime,
  lastFrameTime,
  setField,
  setWearer,
  setWear,
  setBackdrop,
  setHomeGround,
  setGasGiants,
  setNearOcean,
  setRings,
  setAuroras,
  setDistant,
  setCityLayer,
  setSkyLight,
  setSkyBodyId,
  setSnowfall,
  adrift,
  setAdrift,
  setAirSpecks,
  setBodyOrbits,
  setLoadScreen,
  setBoot,
  speedRef,
  setStarArrows,
  saveWaiting,
  setSaveWaiting,
  mobileUI,
} from "./app/ctx";
import { LS_WORLD, online } from "./app/online";
import { story } from "./app/story";
import { narrator } from "./app/narrator";
import {
  send,
  showModMsg,
  showMsg,
  refused,
  post,
  lastMsgId,
  releaseMsg,
  guarded,
  wireSimLink,
  valuesNow,
  setCutOff,
  setLastMsgId,
  setHeldMsg,
  onFlight,
  newFlight,
  type Begins,
} from "./app/simLink";
import {
  theirShips,
  theirDomes,
  shieldUp,
  shedParts,
  wreckShip,
  onHurtPad,
  splitIdle,
  strand,
  splitFlown,
  wireSolid,
} from "./app/solid";
import { hasRaft } from "./world/castaways";
import { startViewMenus, wireViewMenus } from "./app/viewMenus";
import { setWarp, inside, startViewState } from "./app/viewState";
import {
  updateApproaches,
  focusBody,
  askPredictor,
  setPhCache,
  setFrameNo,
  frameNo,
  startTargeting,
} from "./app/targeting";
import {
  type Frame,
  theFrame,
  frameStart,
  framePose,
  frameLines,
  framePad,
  startFramePose,
  startFramePose2,
  wireFramePose,
} from "./app/framePose";
import { startTransferTab } from "./app/transferTab";
import { buttonsNow } from "./app/pressing";
import { queueView, startNodePanel, startNodePanel2 } from "./app/nodePanel";
import {
  closeTanks,
  onShip,
  openChutes,
  panels,
  holdEngineMode,
  pressButton,
  partMenuFor,
  startPartMenus,
  usable,
  wirePartMenus,
  cargoDoors,
} from "./app/partMenus";
import {
  vrOutside,
  vrSuit,
  evaSnap,
  evaDo,
  evaSelect,
  evaLeave,
  evaBoard,
  shack,
  startEvaControls,
} from "./app/evaControls";
import { startEvaPlace } from "./app/evaPlace";
import { evaButtons } from "./app/evaMenus";
import {
  startCockpitControls,
  wireCockpitControls,
  antennas,
} from "./app/cockpitControls";
import {
  gearNow,
  outEye,
  downEye,
  dockEye,
  startCockpitReadouts,
} from "./app/cockpitReadouts";
import { leaveCockpit, startCabin } from "./app/cabin";
import {
  letBe,
  setLetBeNow,
  portPair,
  tiltOf,
  dockAhead,
  shipAim,
  stopDocking,
  startDocking,
  setUpDocking,
  lineUp,
  flownSide,
  startDockingPiece,
} from "./app/docking";
import { refit, startWelding } from "./app/welding";
import {
  shipName,
  whereOther,
  showOther,
  agencyName,
  atBase,
  pushed,
  whereIs,
  baseBy,
  unloadIdle,
  startOthersView,
  bookDepot,
} from "./app/othersView";
import {
  shipList,
  NO_SHIPS,
  shipRows,
  sitesChanged,
  siteList,
  newSite,
  gameShip,
} from "./app/ownShips";
import {
  routeOf,
  autoPlan,
  record,
  tripDone,
  flightList,
  roomAt,
  same2,
  goOn,
  startRoutes,
} from "./app/routes";
import {
  taught,
  errandHome,
  errandOf,
  baseNear,
  guestsOff,
  settleJob,
  unmarked,
  markKey,
  tellNews,
  startJobs,
  startJobs2,
  wireJobs,
} from "./app/jobs";
import {
  fateOf,
  recall,
  letGo,
  flyOn,
  switchTo,
  comingDown,
  rollOut,
  begin,
  place,
  rideIn,
  goBack,
  startSwitching,
  startSwitching2,
  wireSwitching,
  giveBack,
} from "./app/switching";
import {
  openMap,
  closeView,
  infraCalm,
  openInfra,
  closeInfra,
  startBuilderMap,
  wireBuilderMap,
} from "./app/builderMap";
import {
  look,
  alone,
  pauseWorld,
  noteFlight,
  startOpenWorld,
  wireOpenWorld,
} from "./app/openWorld";
import {
  setHold,
  pickSas,
  launchShip,
  steerTo,
  handOver,
  padIgnition,
  setPedal,
  setBlackedOut,
  readControls,
  startControls,
  startControls2,
  wireControls,
} from "./app/controls";
import {
  toggleMenu,
  startGameMenu,
  wireGameMenu,
  storyFound,
  retellStory,
} from "./app/gameMenu";
import {
  doAction,
  toggleMap,
  startKeyboard,
  wireKeyboard,
} from "./app/keyboard";
import {
  frameShips,
  frameCrew,
  frameSound,
  frameWreck,
  frameShadows,
  startFrameShips,
} from "./app/frameShips";
import { frameEye, frameGround, frameSky } from "./app/frameView";
import { frameCamera, wireFrameCamera } from "./app/frameCamera";
import {
  markerPool,
  markerShown,
  frameMarkers,
  frameHud,
} from "./app/frameHud";
import {
  saveOf,
  worldTime,
  ownSites,
  needSite,
  homeOnly,
  siteName,
  keepSite,
  siteChoice,
} from "./app/worldNow";
import {
  showLoading,
  toggleInside,
  holdPicture,
  awaitFlight,
  flightDrawn,
  releasePicture,
} from "./app/inOut";
import "./app/findStory";
import "./app/findOnline"; // last

// ---- What the pieces in app/ take of this file: functions only, so that they have them from the start ----

wireViewMenus({ overlayOf, infraMenu });

wireFramePose({ inVrBuilder, overlayOf, steer });

wirePartMenus({ sameParts });

wireCockpitControls({ setThrottle });

wireJobs({ say });

wireSwitching({
  holdPicture: () => {
    if (shaders.busy) return false; // nothing can be drawn
    holdPicture(() => frameRender(theFrame));
    return true;
  },
  withCrew,
  launch,
  setApp,
  goHangar,
});

wireBuilderMap({ launch, setApp });

wireOpenWorld({ leftOff });

wireControls({ steer });

wireGameMenu({ startLabel, applyGraphics, tellAccount, shaderClock });

wireKeyboard({ setTrajectory, hideCrash, startLabel, goHangar });

wireFrameCamera({ goHangar });

// ---- Floating origin -------------------------------------------------------
// Simulation state is inertial doubles. The render origin is the focus point
// (vessel centre in flight view, a body centre in map view); every object is
// placed at (world − focus), computed in doubles, so the GPU only sees small
// numbers near the camera.

// ---- Page elements and the renderer (boot waits here: GPU device, part models, paint, crew mods) ----
const $ = (id: string) => document.getElementById(id)!;
setCanvas($("view") as HTMLCanvasElement);
setMsgEl($("msg"));
setMarkersEl($("markers"));
setNodeEl($("node"));

setRenderer(
  new THREE.WebGPURenderer({
    canvas,
    antialias: false,
    depth: false,
    reversedDepthBuffer: true,
    outputType,
    ...vrRenderer,
  }),
); // everything is drawn through passes with their own depth; reversed float depth reaches as far as logarithmic, but lets the GPU skip hidden pixels
const applyPixelRatio = () => renderer.setPixelRatio(pixelRatio());
applyPixelRatio();
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.setClearColor(0x000000, 1); // opaque: the atmosphere's blend keeps destination alpha
renderer.xr.enabled = VR;
// The files of the models and paints come while the graphics chip is asked for.
const modelsIn = preloadModels(PARTS);
const paintsIn = loadPaints();
await renderer.init();
renderer.shadowMap.enabled = true;
const shaders = new Ahead(renderer);
setupVivid(renderer);
openModels(renderer);
await Promise.all([modelsIn.then(loadCrewMods), paintsIn]);
loadScenery();
loadDecor();

// ---- Scene, camera, VR and the desk at the pad ----
setScene(new THREE.Scene());
setCamera(new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 5e12));
setChase(new ChaseCamera(canvas));
setVrButton(
  VR
    ? document.body.appendChild(
        Object.assign(document.createElement("button"), { id: "vr" }),
      )
    : null,
);
setVr(
  vrButton &&
    new VrView(renderer, vrButton, {
      building: () => vrRoom(),
      stage: () => {
        if (vrRoom() || !snap || intro?.phase === "loading") return; // (a ship on its way to the pad isn't there yet)
        if (evaId) {
          vrSuit.triggers(evaSnap(), evaDo);
          return;
        }
        if (float.id || pod?.loose) return; // (their triggers are for what they touch)
        if (onFoot) {
          vr!.tell(
            rocket.cabin()
              ? "Board the ship first"
              : "Launch it from the screen at the booth",
          );
          return;
        }
        if (snap?.mode !== "destroyed") send({ type: "stage" });
        else {
          vr!.tell("Back to the pad");
          if (safeShip()) void backToSafe();
          else startOver();
        }
      },
      act: (what) => {
        if (!snap || snap.mode === "destroyed" || intro?.phase === "loading")
          return;
        if (what === "map") doAction("map");
        else if (what === "lights") doAction(evaId ? "lamp" : "lights");
        else if (!evaId && !onFoot) doAction(what);
      },
      press: (key) => {
        if (vrMap?.on) return vrMap.press(key);
        if (!inVrBuilder()) return vrSuit.press(key, evaSnap(), evaDo);
        vrBuilder?.press(key);
        return true;
      },
      wrist: () => vrSuit.wrist(evaSnap(), evaButtons),
      inOut: () => {
        if (vrMap?.on) return vrMap.close();
        if (inVrBuilder() || !snap || intro?.phase === "loading") return;
        if (evaId) {
          const o = evaSnap();
          vrSuit.back(!o || !!o.hatch || !!otherSeat(o), evaBoard, vr!, () => {
            evaLeave();
            if (rocket.cabin()) toggleInside();
          });
          return;
        }
        if (!pod?.buckle() && !backAfloat()) toggleInside();
      },
      entered: () => {
        if (snap && startsSeated(vr)) setStayInside(true);
        // (gone in with a flight already loaded: what was warmed was the flat picture's. One on its way has asked itself)
        warmPending ||= !!snap;
      },
      ledge: () =>
        inside()
          ? cockpit.ledge
          : desk?.group.parent && walk?.atBooth
            ? desk.ledge
            : null,
      targets: () =>
        vrRoom()
          ? vrRoom()!.targets
          : inside()
            ? [(ray) => cockpit.point(ray), ...pod!.targets]
            : [
                vrInv.target,
                ...(desk?.group.parent ? desk.targets : []),
                ...(onFoot ? walk!.targets : []),
                ...(float.id ? [afloat!.target] : []),
              ],
      grab: handGrabs,
      menu: vrMenuHost({
        open: () => menu.open,
        building: () => inVrBuilder(),
        title: () =>
          void recall.first().then(() =>
            vrTitle(vr!, {
              whereIs,
              open: () => menu.open,
              close: () => toggleMenu(false),
              pad: toPad,
              builder: goHangar,
              worlds: titleWorlds,
            }),
          ),
        toggle: toggleMenu,
        toPad: () => void recall.first().then(toPad),
        switchTo,
        whereIs,
        leave: () => vr!.leave("the menu"),
        map: () => (snap && !vrMap?.on ? toggleMap : null),
        agencies: () => online?.vrAgencies() ?? [],
      }),
      quality: () => {
        warmPending ||= applyVrLook(); // (to be built again, behind the loading view)
        applyPixelRatio();
        sky.applyAA();
        sun.shadow.mapSize.set(Q().shadowMap, Q().shadowMap);
      },
    }),
);
vrSettings(vr);
function inVrBuilder(): boolean {
  return !!vr?.on && appMode === "editor" && !titleScreen.covers && !changing;
}
/** Where the headset is, if not in the world. */
const vrRoom = () => (vrMap?.on ? vrMap : inVrBuilder() ? vrBuilder : null);
/** One frame of it. The world is looked after ten times a second meanwhile, but not drawn. */
function vrMapFrame(f: Frame, worked: boolean) {
  const dt = Math.min(0.1, (f.now - vrMapAt) / 1000);
  vrMapAt = f.now;
  if (worked) setLastFrameTime(f.now);
  vrMap!.frame(dt, vr!.asking, f.now, worked);
  vr!.count(f.now);
}
let vrMapAt = 0;
const vrInv: VrInventory = new VrInventory(() => vr);
inventory.headset = vrInv;
setField(new VrField());
setWearer(new Wearer(scene, () => vr!));
setWear(wearer.wear.bind(wearer));
/** What a hand that closes takes hold of: in the cabin its controls, outside a ladder's rungs. */
function handGrabs(hand: THREE.Matrix4): HandHold | null {
  const room = vrRoom();
  if (room) return room.grab(hand);
  const held = vrInv.grab(hand);
  if (held) return held;
  if (inside()) return pod!.grab(hand, () => cockpit.grab(hand));
  if (float.id) return afloat!.grab(hand);
  if (onFoot) return walk!.grab(hand);
  const o = evaSnap();
  if (!o) return null;
  const way = reachIn(hand, o, evaBoard);
  if (way !== undefined) return way;
  const hold = vrOutside.take(hand, o, rocket.group, vr!, evaDo, (up) => {
    setHandClimb(up);
  });
  return hold && onRung(hold, o);
}
addEventListener("dialog", (e) => vr?.ask((e as CustomEvent<string>).detail));

// ---- Sun, backdrop, terrain and ocean, the launch pad, sky light ----
setSun(new THREE.DirectionalLight(0xfff4e6, 3.2));
// Sun ~14° south of the equator (the pad sits on it): it lights the south face, the side the default
// pad camera (south of the pad, looking north) sees, with a slanted shadow for shape.
sun.position.set(1, -0.25, 0.4).normalize();
scene.add(sun);

setBackdrop(new Backdrop(VR));
setFlare(new LensFlare());
// One quadtree terrain per solid body, built the first time the body is more than a speck (Tellus now: the sky needs its data map).
// The star and the gas giants have none.
setTerrains(
  new Map<number, QuadTerrain>([
    [TELLUS.id, new QuadTerrain(TELLUS, renderer)],
  ]),
);
setHomeGround(terrains.get(TELLUS.id)!);
setGasGiants(
  new Map(
    WORLDS.filter((b) => b.terrain.recipe === "gas").map((b) => [
      b.id,
      new GasGiant(scene, b),
    ]),
  ),
);
setNearOcean(new NearOcean(renderer, TELLUS));
/** The flat rings of worlds that have them. */
setRings(new Rings(WORLDS, scene));
setAuroras(new Auroras(WORLDS, scene));
/** Solid bodies seen from afar; they get real terrain only past GROUND_AT, and lose it again when small. */
setDistant(
  new DistantBodies(
    WORLDS.filter((b) => b.id !== TELLUS.id && hasGround(b.id)),
  ),
);
scene.add(distant.group);
setCityLayer(new Cities());
scene.add(cityLayer.group);
setPad(new THREE.Group());
setBigPad(createLaunchPad());
pad.add(bigPad);
// Service mast, swing arms and hold-down clamps, sized to the vehicle at each launch (built Y-up: turn Y to the pad's up, +X).
const padGear = new PadGear();
setPadGear(padGear);
setPadWreck(new PadWreck());
padGear.enableLights();
scene.add(padGear.lightRoot);
// Gear Y-up → pad's up (Z turn), then half a turn about the vehicle axis: the mast stands west of
// the rocket, so the default camera (south, looking north) sees a clean side view of the ascent.
const standGear = (g: { group: THREE.Group }) => {
  g.group.rotation.set(0, Math.PI, -Math.PI / 2, "ZYX");
  return g.group;
};
/** What stands on the pad in use: in the middle of the site, or on a heavy pad beside it. */
setPadSpot(new THREE.Group());
padSpot.matrixAutoUpdate = false;
pad.add(padSpot);
padSpot.add(standGear(padGear), standGear(padWreck));
/** The buildings and roads round that pad. */
setBaseView(new BaseView());
pad.add(standGear(baseView));
setSparePads(new SparePads(standGear));
setPadSite(siteById(undefined));
setPadAt(padSite);
setPadFx(new PadFx());
{
  const g = new THREE.Group();
  g.rotation.z = -Math.PI / 2;
  g.add(padFx.mesh);
  padSpot.add(g);
} // same Y-up frame as the gear (which rebuilds its own group)
setPadGearT(performance.now());
// Sky above and planet below: in the air a blue sky dome; in orbit the sunlit planet lights the
// vessel's underside (reflected light). Its "up" follows the local vertical every frame.
setSkyLight(new THREE.HemisphereLight(0x9cc4ff, 0x4a6a8a, 0.15));
scene.add(skyLight);
groundLightList.push(sun, skyLight);
indoorLightList.push(sun, skyLight);
setSunDir(sun.position.clone().normalize());
SUN_DIR.value.copy(sunDir);
// ---- The craft being flown and what shows it: rocket, cockpit, sky, crew, ground effects, fleets ----
/** A craft compiled to fly, with its crew in their seats. */
function withCrew(c: Craft, pods = seating(c)): Compiled {
  const out = compile(c);
  if (pods.length) {
    out.crew = pods.flatMap((p) =>
      p.seats.flatMap((id, seat) => {
        const who = id ? crewMember(id) : undefined;
        return who
          ? [
              {
                id: who.id,
                name: who.name,
                role: who.role,
                level: ableLevel(who.id),
                part: c.parts.findIndex((x) => x.id === p.part),
                seat,
              },
            ]
          : [];
      }),
    );
  }
  return out;
}
setFlown(cloneCraft(loadCurrentCraft()));
setFlownItems(stageItems(flown));
setCraft(withCrew(flown));
setRocket(new RocketView(craft));
scene.add(
  backdrop.group,
  pad,
  sparePads.group,
  homeGround.group,
  nearOcean.group,
);
// Atmosphere, clouds and cloud shadows: a full-screen pass over the rendered world, using its depth.
// The inside view: not a camera mode (those orbit the ship from outside) but a flag, like the map.
// No multisampling on Safari's account here: only its colour is read, never its depth.
setFloat(
  new Float({
    enter: (part) => send({ type: "float", id: float.id!, part }),
    done: () => leaveFloat(),
    out: () => evaSelect(float.id),
    sit: sitIn,
    switches: (i) => {
      const s = snap?.mods?.[i];
      return {
        lights: s?.lights?.at ?? 1,
        shut: !!s?.deploy && s.deploy.at < 0.5,
      };
    },
  }),
);
setCockpit(new Cockpit(renderer, canvas, Q().msaa, () => inside()));
setSky(
  new Sky(
    renderer,
    scene,
    camera,
    TELLUS,
    homeGround.atlas,
    cockpit.target.texture,
  ),
);
/** The headset's air and clouds, as its quality setting has them now. True: that changed. */
function applyVrLook() {
  // A headset has its own look setting; the flat view takes the level's sky.
  const on = VR ? vrLook() !== "low" : Q().sky === "cheap";
  if (!VR) sky.setCheap(on);
  if (on === !!vrSky?.on) return false;
  if (vrSky == null) setVrSky(new VrSky(scene, sky.air));
  vrSky!.show(on);
  backdrop.withAir(sky.air, vrSky!.uMid, on);
  return true;
}
applyVrLook();
setSkyBodyId(TELLUS.id);
scene.add(rocket.group);
usingModels(() => craft.parts.map((p) => p.def));
// A model came for a part that is already being shown as a plain shape: the ship is drawn anew, as far as it is still there.
onModels((came) => {
  if (!craft.parts.some((p) => came.has(baseId(p.def)))) return;
  const lost = [...rocket.torn];
  rocket.dispose();
  endFloat();
  setRocket(new RocketView(craft));
  scene.add(rocket.group);
  for (const i of lost) rocket.tearOff(i);
});
setCrewView(new CrewView());
scene.add(crewView.group);
crewView.eyes = camera.matrixWorld;
setFootmarks(new Footmarks());
scene.add(footmarks.group);
setDust(new Dust());
scene.add(dust.mesh);
story?.wire({
  site: () => (needSite() ? null : siteById(live.world.site)),
  tellNews: () => tellNews(),
  toBuilder: () => goHangar(),
});
setWinchCable(new CableView());
scene.add(winchCable.group);
setSmoke(new SmokeTrail());
scene.add(smoke.mesh);
setWreck(new Wrecks());
scene.add(wreck.group);
wreck.stays = onHurtPad;
setFleet(new Fleet<Idle>());
setOthersFleet(
  new Fleet<Other>({
    shapes: 30,
    names: 40,
    parts: 150,
    calm: 5000,
    gap: 250,
  }),
);
setBubbles(new Bubbles());
scene.add(fleet.group, othersFleet.group, bubbles.group, worldObjects.group);
// ---- Ships are solid (src/world/solid.ts) ----
setSparks(new Sparks());
scene.add(sparks.mesh);
setSolid(
  new Solid({
    send: (m) => send(m),
    live: () => live,
    theirs: (s) => theirShips(s),
    domes: (s) => theirDomes(s),
    docked: (id) => !!online?.dock.holds(id),
    up: () => shieldUp(),
    say: (m) => showMsg(m),
    torn: (i, p) => shedParts(i, p),
    wrecked: (i, why) => wreckShip(i, why),
    split: (i, part) => splitIdle(i, part),
  }),
);
// ---- Weather, stage debris, sun shadows, trajectory lines, map overlays ----
setSnowfall(new Snowfall());
scene.add(snowfall.mesh);
setAdrift(new Adrift());
scene.add(adrift.group);
const speckLamps: (THREE.SpotLight | THREE.PointLight)[] = [
  sharedPoint,
  ...padGear.lightRoot.children.filter((o) => o instanceof THREE.SpotLight),
];
onLampLights((l) => speckLamps.unshift(...l));
setAirSpecks(new Specks(speckLamps));
scene.add(airSpecks.mesh);
setSplashes(new Splashes());
splashes.sway = sway;
scene.add(splashes.group);
setStagePuff(new StagePuff());
scene.add(stagePuff.mesh);
// Separated stages, boosters and fairing halves in free flight; on the ground they join stageWreck.
setStageWreck(new Wreck(false));
stageWreck.stays = (at) => onHurtPad(stageWreck.bodyId, at);
setDebris(new Debris(stageWreck, splashes));
scene.add(stageWreck.group, debris.group);
onSimEvent((e) => {
  if (e.type === "stage" && e.detaches) sepEvents.push(e.stage);
});
onSimEvent((e) => {
  if (e.type === "split") void splitFlown(e.part);
});
// Sun shadows (the vessel on the ground below it): an orthographic box that follows the vessel.
sun.castShadow = !VR_SAFE;
sun.shadow.mapSize.set(Q().shadowMap, Q().shadowMap);
sun.shadow.normalBias = 0.02;
// Softer edges for free: the default filter already takes 5 jittered samples; this spreads them (in texels).
sun.shadow.radius = 4;
seesCasts(sun);
setSHADOW_LAYERS(sun.shadow.camera.layers.mask);
crewShadows(sun);
scene.add(sun.target);
addSharedLights(scene);
const makeLine = () => {
  const l = new Ribbon(LINE_PTS + 1);
  l.material.opacity = 0.85;
  l.visible = false;
  l.userData.body = 0;
  scene.add(l);
  return l;
};
setLines(Array.from({ length: 28 }, makeLine));
lines.forEach((l, i) => (l.lift = i * 5e-4)); // a planned path lies on the current one until it parts from it: the later one shows
/** The orbits of other ships, in the map: the one picked, and the target. */
setShipLines([makeLine(), makeLine()]);
setBelts(new Belts(scene));
setBeltGlow(new BeltGlow());
scene.add(beltGlow.mesh);
setVenting(new Venting());
scene.add(venting.mesh);
setLeakSpray(new LeakSpray());
scene.add(leakSpray.mesh);
// ---- What of the above, and of what has no start of its own, a new flight clears (app/simLink.ts) ----
onFlight(() => uiHooks.enableAll(), "here");
onFlight(() => {
  solid.reset();
  setSepEvents([]);
  beltGlow.clear();
  venting.clear();
  leakSpray.clear();
  // (kept about the ship flown: left, they would jump to the next one)
  sparks.clear();
  setClashes([]);
}, "here");
onFlight((t) => {
  padFx.clear();
  dust.clear();
  footmarks.clear();
  clearPushes();
  worldObjects.tidy();
  splashes.clear();
  smoke.clear();
  wreck.since(t, live.world);
  debris.clear();
  stageWreck.clear();
  tremor.clear();
}, "elsewhere");
setBeltsOn(localStorage.getItem("spacerace.belts") !== "off");
setPluginLines(new MapLines(scene));
setOverlayBall(new OverlayBall(scene));
setOverlayOn(localStorage.getItem("spacerace.mapOverlay") !== "off");
let overlayAsked = -1; // the body the mods were last told the map looks at
function overlayOf(b: Body): MapOverlay | null {
  if (overlayAsked !== b.id) {
    overlayAsked = b.id;
    uiHooks.emit("mapOverlayFor", {
      body: { id: b.id, name: b.name, radius: b.radius },
    });
  }
  return (
    readValues("map_overlay")
      .reverse()
      .map((v) => v.by_body[b.id])
      .find((o) => o) ?? null
  );
}
setBodyOrbits(new BodyOrbits(scene)); // every body's orbit in the map, with a trail
/** In the map, the way to other stars. */
setStarArrows(new StarArrows((id) => focusBody(id)));
setSuns(new Suns(scene, camera, backdrop.milkyWay));

// ---- Navball and the nav cluster (bottom left) ----
setNavball(new Navball());
navball.onDrag = (d0, d1, phase) => {
  if (!snap || snap.mode === "landed" || snap.mode === "destroyed") return;
  if (phase === "start") setNavQ0([...snap.q] as Quat);
  if (!navQ0) return;
  // The ball rolls d0 → d1 under the finger: the nose must turn the opposite way (d1 → d0).
  const ax = cross(d1, d0);
  const s = len(ax);
  const ang = Math.atan2(s, dot(d0, d1));
  const R =
    s > 1e-9 ? qAxisAngle(scale(ax, 1 / s), ang) : ([0, 0, 0, 1] as Quat);
  steerTo(qmul(R, navQ0));
  if (phase === "end") setNavQ0(null);
};
function setThrottle(f: number) {
  setHold(false);
  f = Math.max(0, Math.min(1, f));
  if (snap?.drive) setThrottleTarget(f);
  else control.throttle = f;
}
setNavCluster(
  new NavCluster(navball, {
    setThrottle,
    brake: (on) => {
      setPedal(on);
    },
    toggleThrottle: () => {
      setHold(false);
      setThrottleTarget((throttleTarget ?? control.throttle) > 0 ? 0 : 1);
    },
    setSas: (m) => pickSas(m),
    setHoldRate: (v) => {
      if (sinking && refused()) return;
      setSinking(false);
      setHoldRate(Math.max(-100, Math.min(100, v)));
      if (control.hold !== null) control.hold = holdRate;
    },
    toggleShip: (what) => {
      if (what === "rcs" || what === "gear") send({ type: what });
      else if (what === "lights") setLightsOn(!lightsOn);
      else if (what === "panels") panels();
      else if (what === "antennas") antennas();
      else if (what === "doors") cargoDoors();
      else openChutes();
    },
    toggleSpeedMode: () => {
      const aim = !!shipAim();
      setSpeedMode(
        speedRef === "target"
          ? "surface"
          : speedRef === "surface"
            ? "orbit"
            : aim
              ? "target"
              : "surface",
      );
    },
  }),
);
// ---- window.game: handles for the console and the headless scripts (dev only) ----
if (import.meta.env.DEV) {
  Object.assign(window, {
    game: {
      gate: () => gateLog(),
      hopping: () => hopping,
      booth: () => desk,
      vrBuilder: () => vrBuilder,
      vr: () => vr,
      vrMap: () => vrMap,
      walk: () => walk,
      pod: () => pod,
      queue: () => queueView(),
      welder: () => welder,
      camera,
      chase,
      infra: () => infra,
      live: () => live,
      terrains: () => terrains,
      snap: () => snap,
      sun,
      rocket: () => rocket,
      scene,
      THREE,
      debris,
      stageWreck,
      wreck,
      crewView,
      scenes: () => cutScenes,
      send: (m: ToSim) => send(m),
      evaSelect: (id: string | null) => evaSelect(id),
      evaDo: (a: EvaAct) => evaDo(a),
      eva: () => evaId,
      ocean: nearOcean,
      renderer,
      cityLayer,
      sky,
      wet: WET,
      cockpit,
      editor: () => editor,
      world: () => live,
      float,
      startFloat,
      fleet,
      others: () => others,
      flightList: () => flightList(),
      tripDone: () => tripDone(),
      toggleMap: () => toggleMap(),
      othersFleet,
      portPair: (id: string) => portPair(id),
      startDocking,
      switchTo,
      rollOut,
      goBack,
      goHangar,
      flyOn,
      /**
       * Somebody beams into that couch of the cabin flown (an empty one), as a friend who comes aboard does: for a
       * picture of it with nobody else there. Their id: send({ type: "unboard", ids: [id] }) takes them off again.
       */
      beamAboard: (seat: number) => {
        if (!snap) return null;
        // (not "guest:with:": whoever plays along is put off again by the online game, which knows nobody of that name)
        const id = `guest:film:0:${seat}`;
        const part = rocket.cabinPart();
        send({
          type: "join",
          id,
          name: crewMember(id)!.name,
          role: "cadet",
          part,
          seat,
        });
        crewView.have(id);
        const ids = [...snap.crew.aboard, ...snap.crew.out].map((c) => c.id);
        cockpit.setCrew([...ids, id], cockpit.seat);
        cockpit.beamIn(id); // (a second take: the cabin has their figure already)
        // (from outside it is seen as the online game shows it: about the middle of the part they come into)
        if (!inside())
          beamIn(rocket.group, rocket.inGroup(craft.parts[part].pos));
        audio.play("beam_in", { bus: "ui" });
        return id;
      },
      /** A ship straight into orbit (or at a place given as { body, r, v }), in the world that's open. */
      orbit: (c = loadCurrentCraft(), at: StartAt = "orbit") =>
        alone(async () => {
          if (await letGo()) await begin(c, at, live.world.site);
        }),
    },
  });
}

// ---- Simulation worker -----------------------------------------------------
const sim = new Worker(new URL("./sim/worker.ts", import.meta.url), {
  type: "module",
  name: workerName(),
});
sendPictures(sim);
wireSimLink({ sim, renderer, msgEl, vr, noteFlight });
sendCaps();
/** The time, warp, whether the page is shown, why commands are closed, whether a song plays (news `now`). */
const nowInfo = () => ({
  time: worldTime(),
  warp: snap?.effWarp ?? 1,
  shown: document.visibilityState === "visible",
  ...(commandsFor("game").closed
    ? { closed: commandsFor("game").closed! }
    : {}),
  singing: audio.singing,
});
const wherever = makeWhere();
setUiHost({
  now: nowInfo,
  flight: () => (appMode === "flight" ? snap : null),
  craft: () => craft,
  design: () => (appMode === "editor" ? designNow(editor.shown) : null),
  toSim: post,
  ships: () => shipViews(),
  time: () => worldTime(),
  season: () => seasonNow(),
  seasonAt: (body, latitude) =>
    season(worldTime(), body, Math.sin((latitude * Math.PI) / 180)),
  world: (id) => ((live.world.data ??= {})[id] ??= {}),
  keep: () => live.keep(),
  narrator,
  sites: () => sitesAt(),
  bodies: () => bodiesAt(),
  ahead,
  where: (thing, time) => wherever(bodiesNews(), thing, time, worldTime()),
  ground: groundAt,
  message: showModMsg,
  playSound: (id, o) => {
    audio.play(id, o);
  },
  playSong: (url) => void audio.playSong(url),
  singing: () => audio.singing,
});
setAlarmHost({
  items: () => {
    const w = ((live.world.data ??= {}).reminders ??= {});
    return (w.items ??= []);
  },
  keep: () => live.keep(),
  time: () => worldTime(),
  ship: () => shipViews().find((v) => v.flying)?.name,
  message: showModMsg,
  warp: () =>
    snap ? { idx: warpIdx, rate: snap.effWarp, set: (i) => setWarp(i) } : null,
  fired: (a) => {
    uiHooks.emit("alarm", a);
    if (a.by) tellGate("alarm", a, a.by); // only to the mod that made it
  },
});
// What the game tells a mod that listens and keeps for it (src/gate/look.ts, own.ts, show.ts).
const seasonNow = () => {
  const s = appMode === "flight" ? snap : null;
  return season(
    worldTime(),
    s ? BODIES[s.body].name : TELLUS.name,
    s ? sinLat(BODIES[s.body], s.r) : 0,
  );
};
startLook({
  ships: () => ({ time: worldTime(), ships: shipsNews() }),
  bodies: () => ({ time: worldTime(), bodies: bodiesNews() }),
  sites: () => ({ time: worldTime(), sites: sitesAt() }),
  stores: () => {
    const s = appMode === "flight" ? snap : null;
    return s?.stores ? { ...s.stores, works: s.works ?? {} } : {};
  },
  design: () => {
    const d = appMode === "editor" ? designNow(editor.shown) : null;
    return d ? { design: d } : {};
  },
  earned: () => {
    const e = earnedNow();
    return e ? { earned: e } : {};
  },
  season: () => seasonNow() ?? {},
  now: nowInfo,
  crew: () => ({ crew: crewNow() }),
  docked: () => ({ docked: dockedNow() }),
  power: () => {
    const p = powerNow();
    return p ? { power: p } : {};
  },
  parts: () => ({ parts: partsNow() }),
  joints: () => ({ joints: jointsNow() }),
  buttons: () => ({
    buttons:
      appMode === "flight" && snap
        ? buttonsNow(usable).map((b) => ({ n: b.n, name: b.label, on: b.on }))
        : [],
  }),
  carried: () => carriedNow(),
});
itemsFrom({
  flight: () => (appMode === "flight" ? snap : null),
  craft: () => craft,
  send,
  earned: () => !!earnedNow(),
  gesture: (id, what) => crewView.play(id, what),
  used: (info) =>
    (uiHooks.emit as (n: string, i: unknown) => void).call(
      uiHooks,
      "itemUsed",
      info,
    ),
});
ownFrom({
  world: (id) => ((live.world.data ??= {})[id] ??= {}),
  keep: () => live.keep(),
  onShip: shipDataOf,
  onBase: baseDataOf,
});
showFrom({
  time: () => worldTime(),
  message: showModMsg,
  playSound: (id, o) => {
    audio.play(id, o);
  },
  playSong: (url) => void audio.playSong(url),
  narrator,
});
// ---- App mode and launch(): every flight, new or resumed, starts here ----
const startParam = new URLSearchParams(location.search).get("start");
setStartAt(
  startParam === "orbit" || startParam === "moon" ? startParam : "pad",
);
setAppMode(startParam ? "flight" : "editor");
function launch(
  c: Craft,
  made: Compiled,
  from:
    | {
        start: StartAt;
        t: number;
        site: string;
        spot?: string;
        fill?: number;
      }
    | {
        save: FlightSave;
        say: string;
        joined?: "dock" | "undock";
        who?: DockWith;
      },
  padIntro: boolean,
  begins: Begins = "elsewhere",
) {
  if (begins === "here") holdPicture(() => frameRender(theFrame));
  else releasePicture();
  newFlight(begins, "save" in from ? from.save.t : from.t); // (each piece clears its own: onFlight)
  hideCrash();
  setFlown(cloneCraft(c));
  setFlownItems(stageItems(flown));
  setCraft(made);
  for (const e of craft.engines)
    if (e.limit !== undefined)
      engineCfg.set(e.part, { on: true, limit: e.limit });
  crewView.setCrew((craft.crew ?? []).map((c) => c.id));
  cockpit.setCrew((craft.crew ?? []).map((c) => c.id));
  cockpit.use(craft.parts.find((p) => CAPSULES[p.def])?.def);
  rocket.dispose();
  setRocket(new RocketView(craft));
  scene.add(rocket.group);
  if (swapping || ("start" in from && from.start !== "pad"))
    rocket.group.visible = false; // (until it has a place)
  {
    const p = towerPlan(craft);
    padGear.setVehicle(p, padAt.pad);
    padGear.connect();
    padFx.setVehicle(p.h, p.r);
  }
  setWheelsUp("start" in from || !live.active?.flown);
  send({ type: "setCraft", craft });
  send({ type: "reset", gen: setSimGen(simGen + 1), ...from });
  if (begins === "here") awaitFlight(simGen);
  sendCaps();
  if ("save" in from) {
    const s = from.save;
    control.throttle = s.throttle;
    control.sas = (
      [
        "off",
        "prograde",
        "retrograde",
        "radialout",
        "radialin",
        "normal",
        "antinormal",
        "plane",
      ] as SasMode[]
    ).includes(s.sas)
      ? s.sas
      : "stability";
    for (const i of s.lost) rocket.tearOff(i);
    const limit = new Map(s.engLimit);
    for (const i of new Set([...s.engOff, ...limit.keys()])) {
      engineCfg.set(i, { on: !s.engOff.includes(i), limit: limit.get(i) ?? 1 });
    }
    for (const [i, k] of s.engMode ?? []) holdEngineMode(i, k);
  }
  setFuelAtLaunch(craft.pools.reduce((m, x) => m + x.cap, 0));
  setSnap(null);
  setApp("flight");
  // (a ship has no place yet: the loading screen, or the picture held, not a view of nowhere)
  startIntro(padIntro && !swapping, !browsing && begins !== "here");
  warmPending = true;
  uiHooks.emit("launch", launched(flown));
}

/**
 * First frame of a flight: draw everything the vessel will ever show (plumes, canopies, lamps, RCS
 * puffs, heat glow, its scorched wreck) once, so their shaders build now, behind the loading view,
 * not at ignition, staging, chute or crash. The real frame is drawn over it straight after.
 */
let warmPending = false;
const shadeAt = new THREE.Matrix4();
/** In VR the shadows are drawn every few frames, which shows in a cabin as soon as it turns: has it, since they last were? */
function cabinTurned(cabin: THREE.Object3D | null) {
  if (!cabin) return false;
  const a = cabin.matrixWorld.elements;
  const b = shadeAt.elements;
  if (a.every((x, i) => Math.abs(x - b[i]) < 1e-3)) return false;
  shadeAt.copy(cabin.matrixWorld);
  return true;
}
/** Kept until the next launch warms its own: they hold the crash shaders' pipelines alive. */
let warmers: THREE.Group | null = null;
/** build: only have the headset's shaders built from it (vr.warmed), ahead of the draw that does the rest. */
function warmVessel(build?: () => void) {
  if (!build) warmPending = false;
  const shown = new Map<THREE.Object3D, boolean>();
  for (const g of [
    rocket.group,
    crewView.group,
    ...(vr?.on ? [] : [wreck.group]), // (in a headset, with the other effects below)
  ]) {
    g.traverse((o) => {
      shown.set(o, o.visible);
      o.visible = true;
    });
  }
  const warm = new THREE.Group();
  warm.add(...scorchWarmers(rocket.group));
  scene.add(warm);
  if (vr?.on) {
    // (Smoke, sparks, a wreck and the messages have shaders of the eyes' own too, and so have the shadows of
    // parts torn off: tearOff makes all that is solid cast one.)
    const roots = effectRoots();
    for (const g of roots) {
      g.traverse((o) => {
        shown.set(o, o.visible);
        o.visible = true;
      });
    }
    const uncast = castAsDebris(rocket.group);
    warm.add(...vr.boards());
    sun.shadow.needsUpdate = true;
    // (The eyes have shaders of their own, and so has the cabin when it stands in the world.)
    const all: THREE.Object3D[] = [
      rocket.group,
      crewView.group,
      warm,
      ...roots,
    ];
    const cabin = rocket.cabin();
    const culled: THREE.Object3D[] = [];
    if (cabin) {
      cockpit.use(rocket.cabinDef(), cabin);
      if (snap) cockpit.equip(gearNow(snap));
      cockpit.inWorld(scene, cabin);
      all.push(scene.children.at(-1)!);
    }
    // (built ahead, it can as well be all there is, so that nothing stalls when the head turns to it)
    for (const g of build ? [scene] : all) {
      g.traverse((o) => {
        if (o.frustumCulled) {
          o.frustumCulled = false;
          culled.push(o);
        }
      });
    }
    if (build) build();
    else vr.render(scene);
    for (const o of culled) o.frustumCulled = true;
    uncast();
    if (cabin) cockpit.inWorld(null);
  } else {
    cockpit.use(rocket.cabinDef(), rocket.cabin());
    cockpit.warm();
    cockpit.warmCamera(scene, sun, camera.matrixWorld);
    // (How they are drawn for what mirrors them: a stall else as the first one steps out.)
    const people = crewView.about();
    const by = people[0]?.position.clone().addScalar(1);
    if (by)
      crewMirrorFrame({
        renderer,
        sun,
        sky: skyLight,
        people,
        ship: { a: by, b: by, r: 0 },
        camera: camera.position,
        up: by,
        wet: false,
      });
    sky.render();
  }
  scene.remove(warm);
  if (warmers) freeObjects(warmers);
  warmers = warm;
  shown.forEach((v, o) => (o.visible = v));
  return true;
}

/** Drawn only to have its shaders built (ahead.ts): to be done again in earnest. */
function askVessel() {
  warmVessel();
  warmPending = true;
  sky.forget();
}

const effectRoots = (): THREE.Object3D[] => [
  wreck.group,
  stageWreck.group,
  smoke.mesh,
  dust.mesh,
  sparks.mesh,
  beltGlow.mesh,
  venting.mesh,
  leakSpray.mesh,
  airSpecks.mesh,
  stagePuff.mesh,
  ...splashes.group.children,
  snowfall.mesh,
  ...adrift.group.children,
  footmarks.group,
  padFx.mesh,
  distant.group,
  ...homeGround.close,
];
/**
 * The effects, to have their shaders built: otherwise the first ignition (per propellant), first re-entry and first crash each
 * stall a frame or more compiling. draw: everything is shown just long enough to be drawn once.
 */
function takeEffects() {
  const tmp = new THREE.Group();
  const warmed: Plume[] = [];
  for (const kind of [
    "kerolox",
    "methalox",
    "hydrolox",
    "hypergolic",
    "solid",
  ] as const) {
    const pl = takePlume(kind);
    pl.update(1, 1, 0.6);
    tmp.add(pl.mesh);
    warmed.push(pl);
  }
  const wv = takeVapor();
  const wp = takePlasma();
  const wc = cityLayer.warm();
  const ground = homeGround.warm();
  tmp.add(wv.mesh, wp.group, wc);
  return {
    ground,
    draw(picture: () => void) {
      tmp.position
        .copy(camera.position)
        .addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 50);
      scene.add(tmp);
      const shown = new Map<THREE.Object3D, boolean>();
      for (const root of [tmp, ...effectRoots()]) {
        root.traverse((o) => {
          shown.set(o, o.visible);
          o.visible = true;
        });
      }
      camera.updateMatrixWorld();
      // (With the lamps' shadows too, or all that is lit would be built again right after.)
      applySharedLights();
      picture();
      shown.forEach((v, o) => (o.visible = v));
      scene.remove(tmp);
    },
    /** They go to the pool: the first launch reuses these exact materials. */
    release() {
      wc.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          o.geometry.dispose();
          o.dispose();
        }
      });
      ground.geometry.dispose();
      warmed.forEach(releasePlume);
      releaseVapor(wv);
      releasePlasma(wp);
    },
  };
}
/** From the title until the game is up: what holds their shaders. */
let effects: ReturnType<typeof takeEffects> | null = null;
const PARTS_OF_IT = 8;
/**
 * Everything a flight shows, drawn from nowhere for its shaders, a few materials at a time: working one out takes the page
 * some ms, and there are over a hundred.
 */
function askAll() {
  const nth = new Map<THREE.Material, number>();
  const only = (mine: (nth: number) => boolean, draw: () => void) => {
    const was = new Map<THREE.Object3D, [number, boolean]>();
    scene.traverse((o) => {
      const { geometry, material } = o as THREE.Mesh;
      if (!geometry || !material) return;
      const m = Array.isArray(material) ? material[0] : material;
      if (!nth.has(m)) nth.set(m, nth.size);
      was.set(o, [o.layers.mask, o.frustumCulled]);
      // (What gets its shape only with a world would have the wrong shader built.)
      if (!mine(nth.get(m)!) || !geometry.attributes.position)
        o.layers.mask = 0;
      else o.frustumCulled = false;
    });
    draw();
    for (const [o, [mask, culled]] of was) {
      o.layers.mask = mask;
      o.frustumCulled = culled;
    }
  };
  return [
    () => homeGround.askKernels(),
    // (The sky by itself first: its own are the longest.)
    () =>
      only(
        () => false,
        () => sky.ask(),
      ),
    ...Array.from({ length: PARTS_OF_IT }, (_, k) => () => {
      effects!.draw(() =>
        only(
          (n) => n % PARTS_OF_IT === k,
          () => sky.ask(),
        ),
      );
    }),
    () => {
      const due = warmPending;
      only(() => true, askVessel);
      warmPending = due;
    },
  ];
}
let head: Promise<void> | null = null;
let headAgain = false;
/**
 * The shaders of a flight, built while the title waits for the player to choose: with the ship there is, at the level there is.
 * Called again when that changes. (Not where a headset may be gone into: that has shaders of its own.)
 */
function headStart() {
  headAgain = true;
  if (VR) return;
  head ??= (async () => {
    // (the title is drawn first)
    await new Promise((r) => setTimeout(r, 300));
    while (headAgain) {
      headAgain = false;
      effects ??= takeEffects();
      scene.add(effects.ground);
      await shaders.build(...askAll());
      scene.remove(effects.ground);
    }
  })()
    .catch((e) => console.error("no head start", e))
    .then(() => {
      head = null;
    });
}
/** With the world there, before the first flight: what of it is not built yet. */
async function warmUp() {
  await head;
  // Gone into a headset already: its shaders are built on their own way (vr.warmed), and the page draws no frames.
  if (vr?.busy) return;
  const all = (effects ??= takeEffects());
  await shaders.build(() => all.draw(() => sky.ask()));
  // One real frame (behind the title screen), the same way play will.
  all.draw(() => sky.render());
  await new Promise((r) => requestAnimationFrame(r));
  all.release();
  effects = null;
}

// ---- Loading screen and the opening camera move ----
/**
 * Arriving at the pad: a black loading screen while the ground tiles and planet map build (no
 * half-drawn planet), then it fades and the camera swings in from high and far, round the vehicle,
 * and settles on the default view. The scene renders behind it, so its shaders build there too.
 */
setLoadScreen(document.createElement("div"));
Object.assign(loadScreen.style, {
  position: "fixed",
  inset: "0",
  zIndex: "90",
  display: "grid",
  placeItems: "center",
  background: "#000",
  color: "#8a9bb5",
  font: "600 13px/1 ui-monospace, Menlo, monospace",
  letterSpacing: "0.25em",
  textTransform: "uppercase",
  visibility: "hidden",
  opacity: "0",
});
loadScreen.textContent = "Loading world";
document.body.appendChild(loadScreen);
setBoot(new BootWait(() => showLoading(false)));
function startIntro(pad: boolean, wait = false) {
  if (!pad) {
    setIntro(null);
    releaseMsg();
    showLoading(wait);
    boot.start(wait);
    return;
  }
  const d = defaultView("surface");
  const from = { az: d.az - 2.2, el: 0.75, dist: d.dist * 6 };
  Object.assign(chase, from);
  setCamTween(null);
  setIntro({ phase: "loading", t: 0, calm: 0, from });
  showLoading(true);
}
function setApp(m: "editor" | "flight") {
  setAppMode(m);
  picker?.close();
  showSpots(null);
  document.body.classList.toggle("editing", m === "editor");
  navCluster.setVisible(m === "flight");
  vrBuilder?.end();
  if (m === "editor") {
    releasePicture();
    partMenu.hide(); // the flight's menus are no use there
    mobileUI.dock.open(null);
    closeTanks();
    editor.show();
  } else editor.hide();
  world.hangar(m === "editor");
  worldObjects.group.visible = m !== "editor";
  if (m === "editor") uiHooks.emit("hangar", {});
}

// ---- The latest snapshot; the online part; what the sim worker sends back; the message line ----

setSaveWaiting(new Map<number, (s: FlightSave | null) => void>());
online?.wire({
  shortcut: !!startParam,
  shelf: () => shelf,
  worldTime: () => worldTime(),
  alone: (f) => alone(f),
  pauseWorld: () => pauseWorld(),
  noteFlight: () => noteFlight(),
  leaveWorld: () => live && leaveWorld(), // (asked on the title before a world too)
  saveOf,
  track: (save) => askPredictor<Track>({ kind: "track", save }),
  look: () => look(),
  mineAlone,
  openElsewhere: (id) => openElsewhere(id),
  openAs,
  tellLater,
  ownSites: () => ownSites(),
  keepSite,
  sitesChanged,
  atBase,
  atRadio: () => shack.atRadio(),
  shipViews,
  shipName: (id) => shipName(id),
  agencyName: (id) => agencyName(id),
  whereOther,
  showOther,
  shipList,
  updateApproaches,
  pushed: (s) => pushed(s),
  portPair,
  tiltOf: (p) => tiltOf(p),
  lineUp: (id) => lineUp(id),
  startDocking,
  stopDocking,
  letBe: () => letBe,
  setLetBe: (id) => {
    setLetBeNow(id);
  },
  titleAgain: () => titleAgain(),
  tellAccount,
  openTitleSettings: () => openTitleSettings(),
  letGo,
  flyAgain: switchTo,
  toBase: goHangar,
  vr: () => vr,
  eyes: () => camera.matrixWorld,
  cockpit,
  inside,
  rideIn,
  have: (id) => crewView.have(id),
  tunnel: (on, o) => showTunnel(on, o),
  lostLine: (left, who) => showLostLine(left, who),
  whereOut: (id) => crewView.headOf(id),
  takeOver: evaSelect,
  showCrew: (ids, mine) => {
    crewView.setCrew(ids);
    cockpit.setCrew(ids, mine);
  },
});
sim.onmessage = (ev: MessageEvent<Snapshot | SavedMsg | AdriftMsg>) => {
  if (ev.data.type === "adrift") return online?.adrift();
  if (ev.data.type === "saved") {
    if (ev.data.depot) bookDepot(ev.data.depot);
    saveWaiting.get(ev.data.id)?.(ev.data.save);
    saveWaiting.delete(ev.data.id);
    return;
  }
  // Stale: posted by the previous flight before the reset arrived (a 'destroyed' one would blow up
  // the fresh rocket, leaving an empty pad), or from before a craft change.
  if (ev.data.gen !== simGen || ev.data.prop.length !== craft.pools.length)
    return;
  handOver(snap, ev.data);
  debris.note(ev.data); // (every snapshot: a frame can span several, and a sleep or a going is said once)
  if (snap && ev.data.bounced > snap.bounced) boing();
  setSnap(ev.data);
  setSnapAt(performance.now());
  if (!snap) return; // (never: it was set two lines up. An assignment told the compiler so; a setter doesn't.)
  if (!browsing && appMode === "flight") {
    if (snap.others.length) solid.apply(snap.others, snap.t);
    online?.bumped(snap.bumps);
    clashes.push(...snap.clashes);
  }
  dispatchSimEvents(snap.events);
  afterSnapshot();
  if (started) record(snap);
  const wi = WARP_LEVELS.indexOf(snap.warp);
  if (wi >= 0) setWarpIdx(wi); // the sim may drop warp itself (atmosphere, warp-to arrival)
  online?.snapshot(snap);
  if (snap.messageId !== lastMsgId) {
    setLastMsgId(snap.messageId);
    // Hold messages while the launch camera flies in; show the latest once it settles.
    if (intro) setHeldMsg(snap.message);
    else showMsg(snap.message);
  }
};

startTargeting();

startTransferTab();

startNodePanel();

startPartMenus();

startViewMenus();

startNodePanel2();

startControls();
// ---- Sound triggers, voice and music are started here (while the module loads) ----
// At T−0 the sim opens the throttle to full; mirror it here so the
// HUD agrees and the next input message doesn't close it again.
initTriggers();
voice.init();
// While Mission Control explains the circularize burn: look at the orbit face on, the planet below the ship.
voice.onShowOrbit = () => {
  if (!mapMode || !snap) return;
  setMapFocus(snap.body);
  setMapHome(true);
  setMapLift(1);
  setMapTween(false);
  let n = norm(cross(snap.r, snap.v));
  if (mapHeight(n) < 0) n = scale(n, -1);
  const flat = mapHeight(n) > 0.9; // near the map's plane: seen from above its pole, turned so the ship is at the top
  const look = mapAnglesNow(flat ? scale(norm(snap.r), -1) : n);
  setOrbitView({
    az: flat ? look.az : mapAnglesNow(n).az,
    el: Math.min(1.5, mapAnglesNow(n).el),
    dist:
      (2.3 * len(snap.r)) /
      Math.tan((camera.fov * Math.PI) / 360) /
      Math.min(1, camera.aspect),
    t: 2.5,
  });
};
initMusic();
onSimEvent((e) => {
  if (padIgnition(e)) {
    control.throttle = 1;
    setThrottleTarget(null);
  }
});

startViewState();

startCockpitControls();

startCockpitReadouts();

startCabin();
// ---- Out of the seat, floating through the station modules (app/afloat.ts) ------------
wireAfloat({
  float,
  vr,
  send,
  showMsg,
  inside,
  pilot: () => cockpit.sitter?.id,
  sitDown: () => setStayInside(true),
  /** Whatever else was looked at makes way. */
  clear: () => {
    if (mapMode) toggleMap();
    evaLeave();
    leaveCockpit();
    partMenu.hide();
    if (zoomIn) chase.dist = zoomIn.to;
    setIntro(null);
    setZoomIn(null);
    releaseMsg();
    showLoading(false);
  },
  straight: () => {
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
  },
});

startKeyboard();

startEvaControls();

startEvaPlace();

startDockingPiece();

startControls2();

// ---- HUD -------------------------------------------------------------------
setEnvironment(new EnvironmentPanel((i) => setWarp(i), navCluster.aeroPanel));
setChosen(
  partChoice(
    environment.root,
    () => ({ craft, mesh: (i) => rocket.partMesh(i) }),
    (i) =>
      appMode === "flight" && !!snap && snap.mode !== "destroyed" && onShip(i),
    partMenuFor,
  ),
);
/**
 * Staging palette edits in flight: change the unfired stages of `flown`, recompile, and swap the new
 * staging into the compiled craft in place (renderer, debris) and into the sim. Fired stages never move.
 */
function sameParts(a: Craft, b: Craft) {
  return (
    a.parts.length === b.parts.length &&
    !b.ships &&
    a.parts.every(
      (p, i) =>
        p.id === b.parts[i].id &&
        (wasOf(p) ?? p.part) === (wasOf(b.parts[i]) ?? b.parts[i].part),
    )
  );
} // (docking changes a ship for good)
function restage(edit: (c: Craft) => void) {
  edit(flown);
  const fresh = compile(flown);
  restageInto(craft, fresh);
  setFlownItems(stageItems(flown));
  setPhCache(null);
  send({ type: "restage", craft: fresh });
  if (
    live.world.revert &&
    live.world.revert.vessel === live.active?.id &&
    sameParts(live.world.revert.craft, flown)
  ) {
    live.world.revert.craft = honest(flown);
  }
}
/** Stage 0 of the palette, and the tower's own right-click menu. */
function infraMenu(title = "Launch infrastructure") {
  const p = snap?.pad;
  const rows: MenuRow[] = [];
  if (!p) rows.push({ kind: "info", text: "Vehicle has left the pad" });
  else {
    if (p.held && p.seq < 0) {
      rows.push({
        kind: "button",
        label: "Start launch sequence (T−6)",
        act: () => send({ type: "pad", act: "sequence" }),
      });
    } else if (p.held) {
      rows.push({
        kind: "info",
        text:
          p.seq < 6
            ? `Countdown T−${Math.ceil(6 - p.seq)}`
            : "Ignition, holding",
      });
    }
    rows.push({
      kind: "toggle",
      label: "Tower arms connected",
      on: !p.armsAway,
      act: () => send({ type: "pad", act: "arms" }),
    });
    if (p.held) {
      rows.push({
        kind: "button",
        label: "Release hold-down clamps",
        act: () => send({ type: "pad", act: "release" }),
      });
    } else rows.push({ kind: "info", text: "Clamps released" });
  }
  return { title, sub: "Stage 0", rows };
}
function stageMenu(src: DragSrc) {
  if (src.e < 0) return infraMenu();
  const e = src.e;
  const rows: MenuRow[] = [];
  const k = snap?.stageIdx ?? 0;
  const live = !!snap && snap.mode !== "destroyed";
  if (live && e >= k) {
    rows.push({
      kind: "button",
      label: "Execute this stage now",
      act: () => {
        partMenu.hide();
        const k = snap?.stageIdx ?? 0;
        if (e < k) return; // fired meanwhile
        restage((c) => moveStage(c, e, k));
        send({ type: "stage", direct: true });
      },
    });
  }
  if (live && src.ids && e >= k && (flownItems[e]?.length ?? 0) > 1) {
    rows.push({
      kind: "button",
      label: "Ungroup: its own stage",
      act: () => {
        partMenu.hide();
        if (e >= (snap?.stageIdx ?? 0))
          restage((c) => splitItem(c, src.ids!, e + 1));
      },
    });
  }
  if (e < k) rows.push({ kind: "info", text: "Already fired" });
  return { title: `Stage ${e + 1}`, sub: craft.labels[e] ?? "", rows };
}
setActions(new ActionBar((n) => pressButton(n)));
setStaging(
  new StagingPanel(
    {
      stage: () => send({ type: "stage" }),
      gear: () => navCluster.actions.toggleShip("gear"),
      rcs: () => navCluster.actions.toggleShip("rcs"),
      chute: () => navCluster.actions.toggleShip("chutes"),
      brake: (on) => navCluster.actions.brake(on),
      dock: dockAhead,
      crew: () => {
        const who = snap?.crew.aboard[0];
        if (who) evaSelect(who.id);
      },
    },
    {
      drop: (src, dst) => {
        if (snap && src.e >= snap.stageIdx)
          restage((c) => applyDrop(c, src, dst));
      },
      menu: (x, y, src) => partMenu.show(x, y, () => stageMenu(src)),
    },
  ),
);
setShowTrajectory(localStorage.getItem("spacerace.trajectory") === "on");
function setTrajectory(on: boolean) {
  setShowTrajectory(on);
  localStorage.setItem("spacerace.trajectory", on ? "on" : "off");
  menu.sync();
}
// ---- Crash prompt: after the vessel is destroyed, offer the pad or the builder ----
setCrashBox(document.createElement("div"));
crashBox.id = "crash";
crashBox.innerHTML =
  '<div class="crash-box"><button class="crash-x" title="Close (Esc)" aria-label="Close">✕</button><div class="crash-title">Vessel destroyed</div><div class="crash-why"></div><div class="crash-btns"></div></div>';
document.body.appendChild(crashBox);
crashBox.querySelector<HTMLElement>(".crash-x")!.onclick = () => hideCrash();
let crashOff = () => {};
function hideCrash() {
  crashOff();
  crashBox.classList.remove("open");
}
const startOver = () =>
  live.world.revert ? void goBack("launch") : editor.launchNow();
function crashButton(
  label: string,
  fn: () => void,
  primary = false,
  back = false,
) {
  const b = document.createElement("button");
  b.textContent = label;
  if (primary) b.className = "primary";
  b.onclick = () => {
    if (!(back && lockedWhy("no_revert"))) hideCrash(); // (locked: fn says why, and the box stays)
    fn();
  };
  return b;
}
onSimEvent((e) => {
  if (e.type !== "destroyed") return;
  hideCrash();
  crashBox.querySelector<HTMLElement>(".crash-why")!.textContent = whyLost(
    e.reason,
  );
  // Let the explosion play out first, and whoever is out there come down.
  crashOff = onceDown(2500, () => {
    if (appMode !== "flight" || snap?.mode !== "destroyed") return;
    if (story?.home.wakes()) return; // on the way there by itself
    const btns = crashBox.querySelector(".crash-btns")!;
    const marks = marksOf(live.world.revert);
    // The try just made comes first: going again is what it is most likely wanted for.
    const again = safeShip() ? null : retryMark();
    // In the story there is one way on: back to the radio.
    const ways = [
      ...safeWays(crashButton),
      ...(again
        ? [
            crashButton(
              retryLabel(again.label),
              () => void goBack(again),
              true,
              true,
            ),
          ]
        : []),
      crashButton(
        restartLabel(),
        startOver,
        !safeShip() && !again,
        !!live.world.revert,
      ),
      ...marks
        .filter((m) => m !== again)
        .slice(-2)
        .reverse()
        .map((m) =>
          crashButton(
            `Return to: ${m.label}`,
            () => void goBack(m),
            false,
            true,
          ),
        ),
      crashButton("Builder", () => void goHangar()),
    ];
    btns.replaceChildren(
      ...(inStory()
        ? [
            crashButton(
              "Recover, back to the Radio Shack",
              () => void toShack(),
              true,
            ),
          ]
        : ways),
    );
    if (menu.open) toggleMenu(false);
    crashBox.classList.add("open");
    vr?.tell("Pull both triggers to go back to the pad", 60_000);
  });
});
// ---- Revert (Backspace) and back to the builder ----
/**
 * Revert: the whole world goes back to the automatic orbit checkpoint if this flight reached orbit, else to its
 * launch. Backspace asks first (press it again within 3 s to confirm); the menu button acts at once. Taking over
 * another ship ends it: going back would undo what was done with that one too.
 */
function startLabel() {
  if (live.world.revert?.placedOn) return "Ground start";
  return startAt === "pad" && !live.world.revert?.placed
    ? "Launch pad"
    : "Orbit start";
}
/** To the builder. The world waits; a ship still on its pad is rolled back in, any other can be flown on from here. */
function goHangar() {
  return alone(async () => {
    evaLeave();
    leaveCockpit();
    endFloat();
    startIntro(false);
    toggleMenu(false);
    setStayInside(false);
    await pauseWorld();
    const v = live.active;
    if (v && !v.flown) {
      earning.home(v);
      giveBack(v);
      live.drop(v.id);
    }
    setWindowShine(new THREE.Vector3(0, 1, 0), 1);
    hideCrash();
    setThrottleTarget(null);
    setApp("editor");
    void live.save();
  });
}

// ---- The world (src/world): every ship launched stays in it -------------------------------------------
setIdleRun(
  idleRunner(() => ({
    sites: sites(),
    level: live.world.level,
    values: valuesNow(),
  })),
);
/** The world's clock: the sim keeps it while a ship is flown. */
let heldWarning = "";
let heldTitle = "Your world isn't being saved"; // about the world not being kept, or not the one expected: said once there is someone to read it
function tellLater(title: string, text: string) {
  heldTitle = title;
  heldWarning = text;
}
syncLying(noteFlight);

setStore(new NoStore());
let shelf: BrowserStore | null = null; // the worlds of this browser itself
/** One tab at a time writes to a world. (Asked twice: a page being reloaded may not have let go yet.) */
const lockHeld = new Map<string, () => void>(); // a world that wouldn't open lets go of its lock
async function mineAlone(id: string) {
  const ask = () =>
    new Promise<boolean>((ok) => {
      if (!navigator.locks) return ok(true);
      void navigator.locks.request(
        `spacerace.world.${id}`,
        { ifAvailable: true },
        (l) => {
          ok(!!l);
          return l ? new Promise<void>((r) => lockHeld.set(id, r)) : undefined;
        },
      );
    });
  return (
    (await ask()) || (await new Promise((r) => setTimeout(r, 500)).then(ask))
  );
}

const chosenWorld = () => {
  try {
    return localStorage.getItem(LS_WORLD);
  } catch {
    return null;
  }
};

// ---- The online world (src/online) ----
setOthers(online?.others ?? new Others());
const hooks: Hooks = {
  track: (save) => askPredictor<Track>({ kind: "track", save }),
  run: idleRun,
  limit: (limit) => send({ type: "limit", limit }),
  auto: (auto, v) => autoPlan(auto, v),
  elsewhere: (v) => {
    const r = routeOf(v.auto!);
    const room = r && roomAt(r, v);
    return !room || room.some((s) => same2(s, v.auto!.spot))
      ? null
      : (room[0] ?? null);
  },
  stranded: (v) => {
    showMsg(
      `${v.name} hasn't the fuel left to land: it waits in orbit round ${BODIES[v.state.body].name}`,
    );
    live.keep();
  },
  soon: (i, at) => void comingDown(i, at),
  lost: (v, why, at) => {
    showMsg(`${v.name} is lost: ${why.replace(/ \(.*/, "")}`);
    const c = live.craftOf(v);
    strand(
      v.name,
      [...(v.state.crew?.aboard ?? []), ...(v.state.crew?.out ?? [])],
      at,
      !!c && hasRaft(compile(c), v.state.stageIdx),
    );
    live.keep();
  },
  landed: (v) => {
    const kg = v.state.stores?.[MATERIAL] ?? 0;
    const base =
      kg > 0 && v.state.pf ? baseBy(v.state.body, norm(v.state.pf)) : undefined;
    if (base) unloadIdle(v, base);
    if (v.ferry) void goOn(v);
    showMsg(
      `${v.name} is down on ${BODIES[v.state.body].name}${base ? ` with ${fmtKg(kg)} of material for ${base.name}` : ""}`,
    );
    live.keep();
  },
  changed: () => {
    if (targetShip !== null && live && shipName(targetShip) === null) {
      setTargetPart(null);
      setTargetShip(null);
      updateApproaches();
    }
  },
  failed: (e) => {
    console.error("The world was not saved", e);
    showMsg(
      "Your world could not be saved. Export it from Worlds in the menu to keep it",
    );
  },
};
let returned: Vessel[] = []; // ships taken home because their flight could not be carried (migrate.ts)
/** Every thread lays the planets out as this world has them, and its ships find their place there. */
function layOut(c: Contents) {
  const { level } = c.world;
  const earn = earns(c.world);
  useLevel(level, earn);
  bodyOrbits.shape();
  post({ type: "level", level, earn });
  void askPredictor({ kind: "level", level });
  heldWarning = c.notes?.join(". ") ?? heldWarning;
  returned = c.home ?? [];
  return settleOrbits(c);
}
// ---- The settings menu (here, so that the title before the world has it too) ----
const reloadMods = () => {
  const u = new URL(location.href);
  u.searchParams.delete("mods");
  reloadKeeping(u.href);
};
setMenuNow(
  new Menu({
    modsInUse,
    reload: reloadMods,
    resume: () => toggleMenu(false),
    hangar: () => void recall.toBuilder(),
    launchPad: () => {
      toggleMenu(false);
      editor.launchNow();
    },
    about: () =>
      void recall
        .first()
        .then(leaveWorld)
        .then(() => {
          location.href = "/about";
        }),
    home: () => void recall.first().then(() => leavePage()), // the title screen (the craft in work is saved)
    ships: (into) => inPane(into, async (again) => shipRows(again), NO_SHIPS),
    worlds: (into) =>
      inPane(
        into,
        store instanceof NoStore ? null : worldRows,
        heldWarning || NOT_KEPT,
      ),
    canPlace,
    place: () => {
      toggleMenu(false);
      void place();
    },
    back: () => {
      toggleMenu(false);
      void flyOn();
    },
    trajectory: () => showTrajectory,
    setTrajectory,
    storyFound,
    retellStory,
    recover: () => {
      toggleMenu(false);
      void recover();
    },
  }),
);
watchLandings(() => menu.open || cutScenes.busy);
/** What a graphics setting changes that is not read afresh at every frame. */
function applyGraphics() {
  warmPending ||= applyVrLook(); // (the air is then in what is drawn: built again behind the loading view)
  applyPixelRatio();
  sky.applyAA();
  sun.shadow.mapSize.set(Q().shadowMap, Q().shadowMap);
}
/** The sim's room for loose pieces, by preset (it holds them for all owners). */
function sendCaps() {
  send({
    type: "caps",
    caps: {
      solid: Q().looseSolid,
      litter: 32,
      pairs: Q().loosePairs,
      points: Q().loosePoints,
    },
  });
}
/** What of the settings the shaders go by. */
const shaderLook = () => JSON.stringify([Q(), antialias()]);
let lookBuilt = shaderLook();
/** The effects are still those of the level before. */
let relook = false;
/** Another level, other shaders: they are built side by side again, at the title or behind the picture there is. */
function rebuildLook() {
  if (shaderLook() === lookBuilt) return;
  lookBuilt = shaderLook();
  if (!live) return headStart();
  relook = true;
  if (appMode === "flight") warmPending = true;
}
onGraphics(() => {
  sendCaps();
  applyGraphics();
  rebuildLook();
  applyVivid();
  menu.sync();
  menu.setInfo(gfxInfo(renderer));
});
/** The title screen: the online part may have one of its own. */
const title = online?.title ?? ownTitle;
let titleAgain = () => {};
function tellAccount() {
  titleAgain();
  menu.showAccount();
}
function openTitleSettings() {
  setTitleMenu(true);
  toggleMenu(true);
}
document.body.append(menu.root);

wireTitleVr(vr, renderer);
/** The start pressed on the title before the world, to be done once all is there. */
let firstPick: FirstGo | null = null;
// ---- Opening the world (boot waits here: login, loading, the first save) ----
/** The world was there before this visit, with something done in it. */
let goesOn = false;
setLive(
  await (async () => {
    let lasting = !startParam;
    const been = (c: Contents) =>
      c.vessels.length > 0 || c.world.saved - c.world.created > 1000; // a new one is saved as it is made
    let order: Pick<World, "id" | "name" | "saved">[] = [];
    if (lasting) {
      await online?.bringOver(tellLater);
      try {
        // (At the online address none is listed or opened: they are in the sandbox.)
        if (online?.ownHere() ?? true) shelf = await BrowserStore.open();
      } catch (e) {
        console.error("Worlds can't be kept here", e);
      }
      const c = await online?.enter();
      if (c) {
        goesOn = been(c);
        c.world.revert = null; // from when one could go back there
        c.world.plugins = modsFor(c);
        return new LiveWorld(c.world, c, store, hooks, layOut(c));
      }
      try {
        setStore(shelf ?? (await BrowserStore.open()));
        const all: typeof order = await store.list();
        if (shelf && (await online?.kept.look(2500))) {
          for (const w of online!.kept.worlds())
            if (!all.some((x) => x.id === w.id)) all.push(w);
        }
        all.sort((a, b) => b.saved - a.saved);
        const want = chosenWorld();
        const at = all.findIndex((w) => w.id === want);
        if (at > 0) all.unshift(...all.splice(at, 1));
        order = all;
      } catch (e) {
        console.error("Worlds can't be kept here", e);
        setStore(new NoStore());
        lasting = false;
        heldWarning =
          "This browser won't keep your world: it lasts until you close the page";
      }
    }
    // The title first, where there is one to choose on: what is chosen there is what gets loaded.
    headStart();
    [order, firstPick] = await title.first(lasting, order, shelf, {
      settings: openTitleSettings,
      close: () => toggleMenu(false),
      mods: modsPanel(modsInUse, reloadMods),
    });
    const real = store;
    /** c is made the world being played. Throws if it can't be: the world is left as it was. */
    const start = async (c: Contents) => {
      const moved = layOut(c);
      let st = real;
      let said = "";
      if (lasting && !(await mineAlone(c.world.id))) {
        st = new NoStore();
        said = `"${c.world.name}" is open in another tab: what you do here won't be kept`;
      }
      c.world.plugins = modsFor(c);
      setStore(st);
      try {
        const l = new LiveWorld(c.world, c, st, hooks, moved);
        heldWarning = said || heldWarning;
        return l;
      } catch (e) {
        setStore(real);
        lockHeld.get(c.world.id)?.();
        throw e;
      }
    };
    // The one chosen, else the one played last; one that won't open is not touched, and the next is tried.
    let bad = "";
    let opened: LiveWorld | null = null;
    for (const w of order) {
      try {
        const busy = () => openElsewhere(w.id);
        if (shelf && online?.kept.there(w.id)) {
          // (asked twice: a page being loaded again may not have let go yet)
          if (
            !(await busy()) ||
            (await new Promise((r) => setTimeout(r, 500))
              .then(busy)
              .then((b) => !b))
          ) {
            await online.kept
              .settle(w.id, shelf)
              .catch((e) => console.error("Not brought up to date", e));
          }
        }
        const c = await real.load(w.id);
        if (!c) continue;
        goesOn = been(c);
        opened = await start(c);
        break;
      } catch (e) {
        console.error(`"${w.name}" won't open`, e);
        bad ||= w.name;
      }
    }
    if (!opened) {
      const world = newWorld("My world");
      if (lasting) {
        world.crew = oldCrew() ?? world.crew;
        world.flags = oldFlags();
      }
      goesOn = false;
      opened = await start({ world, vessels: [], designs: [] });
    }
    if (bad) {
      heldTitle = "A world wouldn't open";
      heldWarning = `"${bad}" couldn't be opened, so another world was. It is still in Worlds, as it was.`;
    }
    return opened;
  })(),
);
const flownAt = lastFlown(live.world.id);
setEarning(
  new Earning(live, () => {
    // The flight with it: what is earned later than the world's clock is refused online. (When there is none to note, keep() saves.)
    live.keep();
    void noteFlight();
    editor.earned();
  }),
);
earning.between = online && ((x, e) => online!.between(x, e));
shipsUsing.of = (id) => live.usingMod(id);
live.world.mods ??= modSet(); // what it has run with
stayOn(live.world);
modsScreen.world = {
  get name() {
    return live.world.name;
  },
  needed,
  lacks: () => lacksOf(live.contents()),
  keep(mods) {
    live.world.mods = mods;
    void live.save();
  },
};
if (store instanceof BrowserStore && !online?.chosen()) {
  try {
    localStorage.setItem(LS_WORLD, live.world.id);
  } catch {
    /* private mode */
  }
}

startOpenWorld();

startJobs();

// ---- Radiation, and what is known of it (src/science) ----
setRadiation(
  new RadiationWatch({
    live: () => live,
    snap: () => (appMode === "flight" && !changing && !browsing ? snap : null),
    craft: () => craft,
    say: (x) => {
      if (appMode === "flight") showMsg(x);
    },
    slow: () => {
      if (warpIdx > 0) setWarp(0);
    },
    alarm: (key, text) => pageAlarm("radiation", key, text),
    alarmOver: pageAlarmOver,
    train: (id, level, rad) => send({ type: "train", id, level, rad }),
    belt: (ids, body) => taught(ids, "belt", body),
    measured: () => deeds.belt(),
    studied: (ids, body) => taught(ids, "sample", body),
    ground: (b, places) => {
      uiHooks.emit("soilFor", {
        body: { id: b.id, name: b.name, radius: b.radius },
        places,
      });
      return (
        readValues("soil")
          .reverse()
          .map((v) => v.by_body[b.id])
          .find((x) => x !== undefined) ?? null
      );
    },
  }),
);

// ---- What is achieved and what there is to learn, where things have to be earned (src/progress) ----
payHome(
  returned,
  (v) => earning.homeUnread(v),
  (s) => news.push(s),
);
setDeeds(
  new DeedWatch({
    live: () => live,
    program: earning.program,
    snap: () => (appMode === "flight" && !browsing ? snap : null),
    craft: () => craft,
    more: (s, was, done) => story?.noticed(s, was, done) ?? [],
    first: (d) => story?.first(d),
    measured: radiation.book.elsewhere,
    studied: radiation.book.worked,
    over: (s) =>
      len(s.r) -
      BODIES[s.body].radius -
      surfaceHeight(
        s.body,
        norm(atBody(BODIES[s.body], s.t, s.r)),
        BODIES[s.body].radius,
      ),
    add: (e) => earning.add(e),
    say: (text) => news.push(text),
    place: (j) => errandOf(j),
    atBase: (body, d) => baseNear(body, d),
    paid: (v, j, at) => settleJob(v, j, at),
  }),
);
const broughtHome = earning.home.bind(earning);
earning.home = (v) => {
  deeds.recovered(v);
  return broughtHome(v);
}; // (a ship taken home from wherever it stands is a ship home)

startJobs2();
// ---- Saying things in either mode; the program and notebook panels ----
function say(text: string) {
  return appMode === "editor" ? editor.say(text) : showMsg(text);
}
setProgramPanel(
  new ProgramPanel({
    on: () => earning.on,
    now: () => earning.now,
    agency: () => live.world.agency.id,
    say,
    learn: (id) =>
      earning.add({
        t: worldTime(),
        m: 0,
        s: -costOf(earning.program.now, id),
        learn: id,
      }),
    skip: (job) => {
      const why = earning.add({ t: worldTime(), m: 0, s: 0, skip: job });
      if (!why) guestsOff(job);
      return why;
    },
    logs: () => story?.logs() ?? [],
    odd: () => story?.odd() ?? null,
    read: (id) => story?.read(id),
    place: (j) => {
      const p = errandOf(j);
      return (
        p && {
          name: p.name,
          where:
            p.body === TELLUS.id
              ? whereFrom(p, errandHome().dir)
              : BODIES[p.body].name,
        }
      );
    },
    marked: (j) => !unmarked.has(markKey(j)),
    mark: (j, on) => {
      if (on) unmarked.delete(markKey(j));
      else unmarked.add(markKey(j));
      localStorage.setItem(
        "spacerace.unmarked",
        JSON.stringify([...unmarked].slice(-200)),
      );
    },
  }),
);
setNotebook(
  new NotebookPanel(
    radiation.book,
    (t) => `${fmtTime(Math.max(0, worldTime() - t))} ago`,
  ),
);

startSwitching();

startBuilderMap();

startSwitching2();

// ---- Ships are solid: what the sim is told of other players', and what becomes of one of our own ----
wireSolid({
  alone,
  pauseWorld,
  refit,
  flownSide: (...a) => flownSide(...a),
  setWarp,
});

setUpDocking();

startWelding();

startOthersView();

startRoutes();

// ---- The worlds there are ----
/** The world stands still and is saved. */
const leaveWorld = () =>
  alone(async () => {
    if (appMode === "flight") await pauseWorld();
    await live.save();
    await leftOff();
    await online?.leaving();
  });
/** Everything is saved before the page goes. */
async function leavePage(then = () => {}) {
  if (live) await leaveWorld(); // (not yet, on the title before a world)
  then();
  if (!online?.toList()) location.href = "/";
}
async function openAs(id: string) {
  // Its own mods are on for the load that follows.
  takeModsOf(
    id ? ((await shelf?.list())?.find((w) => w.id === id) ?? null) : null,
  );
  return leaveFor(id, leavePage);
}
async function openWorld(w: { id: string; name: string }) {
  if (!shelf || (await mayOpen(w, shelf))) await openAs(w.id);
}
/** The worlds and what can be done to them; again: show them anew after a change. */
async function worldRows(
  again: () => void,
): Promise<[Row[], Parameters<typeof inlineList>[2]]> {
  const shared = await online?.row(again);
  const [rows, foot] = await ownRows(again);
  return [[...(shared ? [shared] : []), ...rows], foot];
}
/** One's own; from the online address, the way to where they are. */
const ownRows = async (again: () => void): ReturnType<typeof shelfRows> =>
  shelf
    ? shelfRows(shelf, again, {
        id: live.world.id,
        pick: openWorld,
        open: {
          world: live.world,
          unsaved: store === shelf ? live.world : undefined,
          contents: () => live.contents(),
          save: () => live.save(),
          note: async () => {
            if (appMode === "flight") await noteFlight();
          },
        },
      })
    : [online?.wayToOwn(() => void openAs("")) ?? [], []];
const NOT_KEPT =
  "This world isn't kept: it is a friend's, or the page is a shortcut for trying things out.";
/** The same on the title screen, in place. */
async function titleWorlds(into: HTMLElement) {
  if (!(store instanceof NoStore)) {
    // The browser's own at once; the online one when the server has answered.
    const again = () => void titleWorlds(into);
    const [rows, foot] = await ownRows(again);
    await title.worlds(into, rows, foot, again);
  } else
    inlineList(
      into,
      [{ title: live.world.name, sub: "Not being saved", on: true, acts: [] }],
      [],
    );
}

startGameMenu();

// ---- Per-frame -------------------------------------------------------------
startFramePose();
startFrameShips();
setLastFrameTime(performance.now());

setBaseFov(camera.fov);
startFramePose2();
let lastSteer = 0;
/** The controls, read every animation frame, also those that aren't drawn: a quick tap on a key isn't missed. */
function steer() {
  const now = performance.now();
  setFrameNo(frameNo + 1);
  const orders = ordersNow(snap);
  setBlackedOut(orders.dark);
  setCutOff(orders.why);
  readControls(Math.min(0.1, (now - lastSteer) / 1000));
  lastSteer = now;
}
/** Those outside, for what mirrors them: the ship beside them, the sea and the puddles they stand by. */
function mirrorCrew({ evaS, evaB, r, B }: Frame) {
  const at = evaS ? evaS.r : r;
  const b = evaS ? evaB : B;
  const sea = !!b.ocean && len(at) - b.radius < 15;
  crewMirrorFrame({
    renderer,
    sun,
    sky: skyLight,
    people: mapMode ? [] : crewView.about(),
    ship: CONTACT.on.value
      ? { a: CONTACT.a.value, b: CONTACT.b.value, r: CONTACT.r.value }
      : null,
    camera: camera.position,
    up: new THREE.Vector3(...norm(at)),
    wet: sea || WET.value > 0.02,
  });
}
/**
 * A phase of the frame. Markers not used this frame hidden; the cockpit's screens and windows; the
 * picture itself (or VR's).
 */
function frameRender(f: Frame) {
  const { now } = f;
  markerPool.forEach((el, id) => {
    if (usedMarkers.has(id)) return;
    const sh = markerShown.get(el);
    if (sh?.disp === "none") return;
    if (sh) sh.disp = "none";
    el.style.display = "none";
  });
  applySharedLights();
  if (!vr?.on && !inside()) mirrorCrew(f);
  // (In a headset not before the player has a place: what is drawn till then is stars, which warms nothing.)
  const due = warmPending && !!snap && vr?.canWarm !== false;
  if (due && (vr?.on ? vr.warmed(scene, warmVessel) : flatReady()))
    warmVessel();
  if ((shaders.coming || modelsComing()) && !vr?.on) {
    if (intro?.phase === "loading") intro.calm = 0;
    boot.hold();
  }
  if (shaders.busy && !vr?.on) {
    // Whoever waits goes on waiting, and else the last picture stays up.
    if (intro?.phase === "loading") intro.t = intro.calm = 0;
    boot.hold();
    setLastFrameTime(now);
    return;
  }
  const cabin = inside() ? rocket.cabin() : null;
  sky.uCabin.value = cabin ? 1 : 0;
  if (cabin) {
    cockpit.lookOut(
      Math.min(0.1, (now - lastFrameTime) / 1000),
      scene,
      sun,
      (view) =>
        view === "dock"
          ? dockEye(cabin)
          : view === "down"
            ? downEye(cabin)
            : outEye(cabin),
      vr?.on ? camera : null,
      settings.preset === "low",
    );
    if (!vr?.on) cockpit.render();
    cockpit.hide(cabin);
  } else cockpit.release();
  if (vr) {
    sun.shadow.autoUpdate = !vr.on;
    if (
      vr.on &&
      vrPrefs.shadows &&
      (frameNo % (float.id ? 60 : 4) === 0 || cabinTurned(cabin))
    )
      sun.shadow.needsUpdate = true;
    sun.shadow.intensity = vr.on && !vrPrefs.shadows ? 0 : 1;
  } // (what it falls on moves with the ship)
  if (swapping && !snap && vr?.on && desk?.group.parent)
    desk.update((now - lastFrameTime) / 1000);
  const drawn = (snap && intro?.phase !== "loading") || swapping;
  if (!drawn && desk?.group.parent) desk.close(); // it isn't in the room where one waits
  if (vr?.on) vr.render(drawn ? scene : null, now);
  else sky.render();
  cockpit.show();
  if (vr?.on) vr.count(now);
  else navball.render();
  setLastFrameTime(now);
  if (!warmPending) flightDrawn();
}
/** The player did something a moment ago: the map and the Infra view are drawn every frame for it. */
let viewAwake = 0;
const doings =
  "pointerdown pointermove pointerup pointercancel wheel keydown keyup input change click resize focus";
for (const ev of doings.split(" ")) {
  addEventListener(ev, () => (viewAwake = performance.now() + 500), {
    capture: true,
    passive: true,
  });
}
for (const ev of [
  "pointerdown",
  "click",
  "keydown",
  "input",
  "change",
  "resize",
]) {
  addEventListener(ev, () => setMenuAwake(performance.now() + 1000), {
    capture: true,
    passive: true,
  });
}
/** The ship's shaders are there, and after another level was chosen those of the effects. */
function flatReady() {
  const asks = [askVessel];
  if (relook) {
    effects ??= takeEffects();
    asks.unshift(() => effects!.draw(() => sky.ask()));
  }
  if (!shaders.ready(lookBuilt, ...asks)) return false;
  relook = false;
  effects?.release();
  effects = null;
  return true;
}
/** What waves, leaves and flames go by: three's own clock, which runs on while nothing is drawn. */
function shaderClock() {
  return (
    renderer as unknown as {
      _nodes: { nodeFrame: { time: number; update(): void } };
    }
  )._nodes.nodeFrame;
}
let clockHeld = 0;
/** Paused behind the menu: the picture stands still, and so does that clock. */
function pauseRests(f: Frame): boolean {
  const rests =
    menu.open &&
    snap?.effWarp === 0 &&
    !vr?.on &&
    !intro &&
    !swapping &&
    !warmPending &&
    f.now > menuAwake &&
    !terrains.get(snap.body)?.loading;
  if (rests) shaderClock().time = clockHeld;
  else clockHeld = shaderClock().time;
  return rests;
}
let mapQ: Quat = [0, 0, 0, 1];
/** The map, left alone, is drawn only as often as what moves on it gets half a pixel further (at least 10 times a second). */
function mapRests(f: Frame): boolean {
  if (!mapMode || !snap || vr?.on || intro || swapping || warmPending)
    return false;
  if (
    f.now < viewAwake ||
    chase.dragging ||
    mapTween ||
    orbitView ||
    snap.thrust > 0
  )
    return false;
  const B = BODIES[mapHome ? snap.body : mapFocus];
  if (terrains.get(B.id)?.loading) return false;
  if (Math.abs(snap.q.reduce((n, x, i) => n + x * mapQ[i], 0)) < 1 - 1e-6)
    return false; // turning: the navball shows it
  // As fast as anything goes round there, and as near as it can be.
  const v = Math.max(len(snap.v), Math.sqrt(B.mu / B.radius)) * snap.effWarp;
  const near = Math.min(
    chase.dist - (mapHome ? 0 : B.radius),
    len(sub(f.camWorld, f.vesselCentre)),
  );
  const px =
    ((v / Math.max(1, near)) * innerHeight) /
    (2 * Math.tan((camera.fov * Math.PI) / 360)); // a second
  return f.now - lastFrameTime < Math.min(100, 500 / px) - 4; // (frames don't fall exactly on it)
}
/** The Infra view, left alone: only waves and leaves move there, and falling snow, which needs more frames. */
const infraRests = (f: Frame): boolean =>
  infraOn &&
  !!snap &&
  !vr?.on &&
  !warmPending &&
  f.now > viewAwake &&
  infraCalm > 1 && // the ground is all there
  !terrains.get(padSite.body)?.loading &&
  infra.still &&
  f.now - lastFrameTime < (snowfall.mesh.visible ? 50 : 100) - 4;
const pace = new Pace();
/**
 * One frame: the phases above, in this order. See the order constraints at `Frame`.
 * Without a snapshot (the first frames after a launch) only the start and the render run.
 */
function frame() {
  const f = theFrame;
  // The player's limit. (A headset keeps its own pace.)
  const due = pace.due(frameLimit());
  if (menu.open) menu.showRate(pace.screen);
  if (!due && !vr?.on) {
    if (appMode === "flight") steer();
    return;
  }
  if (
    vrMap?.on &&
    (!vr?.on ||
      !snap ||
      snap.mode === "destroyed" ||
      intro ||
      swapping ||
      appMode !== "flight")
  )
    vrMap.close();
  if (!frameStart(f) || pauseRests(f) || mapRests(f) || infraRests(f)) return;
  if (snap) {
    mapQ = snap.q;
    framePose(f);
    if (vrMap?.on && !vrMap.works(f.now)) return vrMapFrame(f, false);
    frameLines(f);
    framePad(f);
    frameShips(f);
    frameCrew(f);
    frameSound(f);
    frameWreck(f);
    frameShadows(f);
    frameCamera(f);
    frameEye(f);
    frameGround(f);
    frameSky(f);
    frameMarkers(f);
    frameHud(f);
  }
  if (vrMap?.on) return vrMapFrame(f, true);
  frameRender(f);
}
startLoop(
  renderer,
  guarded(() => {
    frame();
    tunnelFrame();
  }),
);

// ---- Hangar ---------------------------------------------------------------------
setEditor(
  new Editor(
    renderer,
    canvas,
    (c) => {
      closeInfra();
      void rollOut(c);
    },
    () => void openMap(),
    () => siteList(),
    (name) => picker!.show(name),
  ),
);
register({
  name: "builder",
  is: () => appMode === "editor",
  not: ["outside", "afloat", "cockpit"],
});
editor.useEarning(earning);
editor.root
  .querySelector(".ed-top [data-act=map]")!
  .after(programPanel.button());
editor.spots = spotsFor;
editor.showSite(siteName(), siteChoice());
editor.onSettings = () => toggleMenu(true);
modsScreen.reload = reloadMods;
modsScreen.live = liveMods(editor, idleRun.renew);
modsScreen.open = (zip) => {
  toggleMenu(true);
  menu.showMods(zip);
};
editor.onHomeless = () => {
  closeInfra();
  void newSite();
};
editor.outside = (on) => {
  if (!on) closeInfra();
  else if (needSite()) void newSite();
  else void openInfra();
};
// Every visit starts with Pathfinder I. Where it has to be earned, with what can be launched.
if (
  earning.on &&
  JSON.stringify(loadCurrentCraft().parts) ===
    JSON.stringify(EXAMPLES[0].parts) &&
  earning.needs(EXAMPLES[0]).say.length
) {
  editor.load(starter((c) => !earning.needs(c).say.length));
}
setApp(appMode);
setPicker(
  new ShipPicker({
    needs: (c) => (earning.on ? earning.needs(c) : null),
    earns: () => earning.on,
    theirs: gameShip,
    saved: () => {
      const all = savedCrafts();
      return Object.keys(all)
        .sort()
        .map((n) => all[n]);
    },
    launch: launchShip,
    spots: spotsFor,
    build: (c) => {
      closeInfra();
      editor.load(c);
      setApp("editor");
    },
    canPlace,
    place: (c) => void place(c.name),
    remove: deleteCraft,
    copy: copyCraft,
    keep: keepCrafts,
    menu: () => toggleMenu(true),
    painted: (hex) => editor.showAccent(hex),
    sites: () => siteList(),
    firstSite: () => void newSite(),
  }),
);
picker!.showSite(siteName(), siteChoice());
tellMended();
void openWaiting(keepCrafts);
// ---- Start-up: the title's buttons, warming the shaders, the first flight of ?start=, the splash ----
/** The title's Launch pad: to the ship standing at the site chosen, or to choose one. */
function toPad() {
  const v = padShip();
  toBooth(true);
  if (v) {
    void switchTo(v.id);
  } else if (homeOnly()) {
    // Online: who one is, where to launch from, then the club's glider. No ships to choose from yet.
    void opening?.begin();
  } else if (vr?.wanted) {
    editor.launchNow(); // (the ship chooser can't be seen in there: the builder is the way to another ship)
  } else if (online && !goesOn && !crewChosen()) {
    // A world just begun: who one is, before the first ship.
    void online.chooseAstronaut().then(() => picker!.show());
  } else picker!.show();
}
/** Where the title's Continue leads (back: null if the world is new), and the lines above it, what is there first: the ship last flown, the one on the pad, or else the builder, which is behind the title. */
async function leftOff() {
  const left = await whatIsLeft();
  // The ship to go on with is on the pad: Launch pad goes there, so there is no Continue beside it.
  const v = live.active ?? padShip();
  const pad = !!v && v === padShip();
  keepSaid(live.world.id, { ...left, pad }, appMode === "flight");
  return pad ? { say: left.say, back: null } : left;
}
async function whatIsLeft() {
  const v = live.active ?? padShip();
  if (v) {
    const fate = v === live.active ? await fateOf(v).catch(() => null) : null;
    const lines = (gone?: true) =>
      leftLines(v, fate, whereIs(v), !!padOf(v), gone);
    return {
      say: lines(),
      later: lines(true),
      back: () => {
        toBooth(false);
        void (v === live.active ? flyOn() : switchTo(v.id));
      },
    };
  }
  const lost = lostShip();
  if (lost) return lost;
  if (goesOn) {
    return {
      say: builderLines(live.world.name, live.all.length),
      back: () => {}, // (it is behind the title)
    };
  }
  return {
    say: [online?.welcome() ?? ""],
    back: null,
  };
}
/** What shows only now and then, outside the vessel: drawn once before it is needed, so that it doesn't stall a frame. */
await warmUp();
vrBooted();
if (appMode === "flight")
  await begin(loadCurrentCraft(), startAt, live.world.site);
if (heldWarning) void ask(heldTitle, heldWarning, ["OK"]);
else online?.greet();
wireScreens({
  titleUp: () => {
    const s = document.getElementById("splash");
    return !!s && !s.classList.contains("gone");
  },
  restart: async () => {
    await leaveWorld();
    reloadKeeping(location.href);
    await new Promise(() => {});
  },
  menuOpen: () => menu.open,
  setMenu: (on) => {
    if (on && titleScreen.covers) openTitleSettings();
    else toggleMenu(on);
  },
  tab: () => editor.tabShown,
  setTab: (tab) => editor.tab(tab),
  toBuilder: async () => {
    if (browsing) closeView();
    else await goHangar();
  },
  openInfra: async () => {
    if (needSite()) await newSite();
    else await openInfra();
  },
  openMap,
  newSite,
  pickShip: (toOpen) =>
    picker!.show(toOpen ? loadCurrentCraft().name : undefined),
  flyOn,
  toggleMap,
});
// Loaded again at a screen of its own: straight back to it. (A headset is only gone into from the title.)
await judgeLeft(live.active, fateOf, flownAt);
const straightIn = !startParam && !vr && (await openScreen());
titleAgain = title.ready({
  skip: !!startParam || straightIn,
  toPad,
  openSettings: openTitleSettings,
  closeSettings: () => toggleMenu(false),
  ...(await leftOff()),
  fresh: needSite(),
  picked: firstPick,
  press: () => vr?.go(),
  worlds: (into) => void titleWorlds(into),
  mods: modsPanel(modsInUse, reloadMods),
});
trackScreens();
void online?.opened(!straightIn);
watchList();
lockPageZoom();
keepAwake();
