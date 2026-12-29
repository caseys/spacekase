import { showTunnel, tunnelFrame } from "./app/tunnelView";
import { showLostLine } from "./app/lostLine";
import { log as gateLog, tell as tellGate } from "./gate/door";
import "./gate/physics";
import { lookFrom as startLook } from "./gate/look";
import { ownFrom } from "./gate/own";
import { carriedNow, itemsFrom } from "./gate/items";
import { shipDataOf } from "./app/shipCommands";
import { baseDataOf } from "./app/baseCommands";
import { launched, startAsks } from "./gate/asks";
import { modelsComing, modelsFailed } from "./gate/scene";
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
 *      All of this loads behind the title, which the page shows before it (title/front.ts).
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
 *   Menus: partMenus, viewMenus, gameMenu, crashPrompt (the box after the vessel is destroyed).
 *   The cockpit: cockpitControls, cockpitReadouts, cabin.
 *   Outside (EVA): evaControls, evaMenus, evaPlace.
 *   Ships and sites: docking, welding, othersView, ownShips (launch sites too), routes, switching.
 *   The world: openWorld, worldNow, jobs, online.ts and story.ts (where src/online/ and src/story/ plug in).
 *   The page: simLink (the sim worker, the message line), switched (how the ship is set, as the sim says), screens (each screen's address),
 *     warming (what a flight shows, its shaders built ahead: ship, effects, cabin).
 * Something new goes in the piece it belongs to, or in one of its own: not in here.
 *
 * Words used throughout: `snap` is the latest Snapshot from the sim (null: nothing is flying);
 * `flown` the craft being flown and `craft` the same compiled; `live` the open world; `appMode`
 * 'editor' (builder) or 'flight'; `mapMode` the map view; `simGen` counts launches, so that late
 * messages of an earlier flight can be told apart.
 */
import * as THREE from "three/webgpu";
import { WARP_LEVELS } from "./config";
import { Pace, rateFor } from "./ui/pace";
import { keepSaid, lastFlown, ownTitle, type FirstGo } from "./ui/firstSplash";
import { enterVr, goVr, startLoop, wireTitleVr } from "./app/vrTitle";
import { openElsewhere, shelfRows } from "./ui/shelfRows";
import { first } from "./app/first";
import { leftKept } from "./app/leaving";
import { exportWorld, importWorld } from "./ui/importGame";
import { resumeWorldFromSave } from "./ui/saveWorld";
import { openWaiting } from "./ui/shipFiles";
import { titleScreen } from "./plugins/title";
import { lockPageZoom } from "./ui/zoomLock";
import {
  loadScreen as frontLoadScreen,
  dropVr,
  intoVr,
  dropStart,
  startDone,
  startTitle,
  titleGame,
  whenGranted,
  type TitleGame,
} from "./title/front";
import { keepAwake } from "./ui/wakeLock";
import { Suns } from "./render/suns";
import { PadGear } from "./render/padGear";
import { PadWreck } from "./render/padWreck";
import { towerPlan } from "./sim/tower";
import { BaseView } from "./render/base";
import { Hidden } from "./render/hidden";
import { PadFx } from "./render/padFx";
import { dispatchSimEvents, onSimEvent } from "./sim/events";
import { LensFlare } from "./render/lensFlare";
import { VrSky } from "./render/vrSky";
import {
  addSharedLights,
  applySharedLights,
  groundLightList,
  indoorLightList,
  sharedPoint,
} from "./render/sharedLights";
import { castLampShadows, lampLights, onLampLights } from "./render/lampPool";
import { lightLiquid } from "./render/liquid";
import { seesCasts } from "./render/merge";
import {
  BODIES,
  WORLDS,
  TELLUS,
  LEVELS,
  useLevel,
  type Body,
} from "./sim/bodies";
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
import { massOf } from "./vessel/dock";
import { onScreen } from "./render/detail";
import { Sparks } from "./render/clash";
import { Bubbles } from "./render/shields";
import { Solid } from "./world/solid";
import { settleOrbits } from "./world/moved";
import { Earning } from "./world/earning";
import { payHome } from "./app/homecoming";
import { costOf } from "./progress/ledger";
import { LiveWorld, type Hooks, type Idle } from "./world/live";
import { openScreen, placeOf, trackScreens, wireScreens } from "./app/screens";
import { toggleHud } from "./app/shots/panels";
import {
  applied,
  backFromApplying,
  leaveFirst,
  leftFirst,
  wireApplying,
} from "./app/applying";
import { watchVersions } from "./app/updating";
import { register } from "./app/presence";
import { afterSnapshot } from "./app/commands";
import type { State } from "./sim/handoff";
import { showSpots } from "./ui/spots";
import { spotsFor } from "./app/launchSpot";
import { padOf, padShip } from "./app/launching";
import { builderLines, judgeLeft, leftLines, leaveFor } from "./app/leaving";
import { recover, backToSafe, lostShip, safeShip } from "./app/safe";
import { commandsFor } from "./plugins/commands";
import { earned as earnedNow } from "./plugins/narration";
import {
  BrowserStore,
  NoStore,
  newWorld,
  type Contents,
  type Vessel,
  type World,
} from "./world/store";
import { modsPanel, modsScreen, shipsUsing, watchList } from "./ui/mods";
import { packKept } from "./plugins/packer";
import { ShipPicker } from "./ui/shipPicker";
import { ask, dialogOpen, inlineList, inPane, type Row } from "./ui/worlds";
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
import { wasOf, Compiled, Craft, cloneCraft, compile } from "./vessel/craft";
import { EXAMPLES, starter } from "./vessel/stock";
import { baseId } from "./vessel/versions";
import { applyDrop, moveStage, splitItem, stageItems } from "./vessel/staging";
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
import { markOnGround, toggleGround, wireGround } from "./app/ground";
import { loadPaints } from "./render/paints";
import { loadDecor } from "./render/decor";
import { loadCrewMods } from "./crew/mods";
import { loadScenery } from "./render/scenery";
import { Snowfall } from "./render/snowfall";
import { Adrift } from "./render/adrift";
import { Shorebirds, Soarers } from "./render/birds";
import { WET } from "./render/puddles";
import { season } from "./sim/season";
import { worldObjects } from "./plugins/worldObjects";
import { fmtKg } from "./vessel/resources";
import { MapLines } from "./render/mapLines";
import { OverlayBall, type MapOverlay } from "./render/mapOverlay";
import { refreshFaster } from "./render/refresh";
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
import { watchLandings } from "./app/landed";
import { StagePuff } from "./render/stagePuff";
import { Wreck, Wrecks } from "./render/wreck";
import { Debris } from "./render/debris";
import { PARTS } from "./vessel/catalog";
import { type MenuRow } from "./ui/partMenu";
import { partChoice } from "./app/partChoice";
import { inventory } from "./ui/inventory";
import { VrInventory } from "./render/vrInventory";
import { syncLying } from "./world/lyingSync";
import { elements, upOf } from "./sim/kepler";
import { setUiHost, uiHooks } from "./plugins/ui";
import { makeWhere } from "./wall/where";
import { ordersNow, read as readValues } from "./gate/page";
import { setAlarmHost } from "./plugins/alarms";
import { Ahead, Early } from "./render/ahead";
import { Sky } from "./render/sky";
import { beamIn } from "./render/beam";
import { Cockpit } from "./render/cockpit";
import { Float } from "./ui/float";
import { CAPSULES } from "./render/capsuleSpec";
import { CrewView } from "./render/crewView";
import { crewShadows, shadowsDue } from "./render/crewShadow";
import { KeptShadows } from "./render/keptShadow";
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
  drawsWith,
  Q,
  frameLimit,
  levelOf,
  pixelRatio,
  onGraphics,
  onPreset,
  settings,
  soundLevel,
} from "./quality";
import { gfxInfo } from "./ui/graphicsSettings";
import { enterFullscreen } from "./ui/splash";
import { surfaceHeight } from "./terrain/height";
import { RocketView } from "./render/rocket";
import { applyVivid, outputType, setupVivid } from "./render/vivid";
import { Backdrop } from "./render/backdrop";
import { defaultView } from "./app/defaultView";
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
import {
  ActionBar,
  Menu,
  StagingPanel,
  fmtTime,
  showFrameRate,
} from "./ui/hud";
import { sendPictures } from "./terrain/pictures";
import { idleRunner } from "./app/idleRun";
import {
  lacksOf,
  mayOpen,
  modCount,
  modList,
  modSet,
  modsFor,
  needed,
  openNow,
  pressedBefore,
  stayOn,
  takeModsOf,
  takeStart,
} from "./app/worldMods";
import { StarArrows } from "./ui/starArrows";
import { BodyOrbits } from "./render/bodyOrbits";
import { GasGiant } from "./render/gasGiant";
import { DistantBodies } from "./render/distantBodies";
import { VR, VrView, vrBooted, vrRenderer } from "./render/vr";
import { gadgetEars, gadgetPlace } from "./render/vrGadget";
import {
  VR_LOOKS,
  VR_SAFE,
  vrFirst,
  vrLook,
  vrShadows,
} from "./render/vrPrefs";
import { watchPlay, wireFit } from "./app/deviceTest";
import { frames } from "./app/frames";
import { Fire } from "./app/graphicsCheck";
import { sharpPicked } from "./render/vrSharp";
import {
  setWatches,
  startsSeated,
  toBooth,
  wingsOf,
  seesSelf,
  setSeesSelf,
} from "./app/vrSeat";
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
  autoDock,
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
  setSpeedMode,
  setWarpIdx,
  setSimGen,
  setSnap,
  setIntro,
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
  shots,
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
  setHidden,
  hidden,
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
  setDropping,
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
  setSun,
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
  shorebirds,
  soarers,
  setShorebirds,
  setSoarers,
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
import { atSchool, fetchSchool, school } from "./app/school";
import { story } from "./app/story";
import { narrator, talking } from "./app/narrator";
import { initWatchVoice, watchVoiceFrame } from "./audio/watchVoice";
import { vrStep } from "./render/vrLog";
import { settingsChanged } from "./ui/quickSettings";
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
  lookAtSim,
  ordered,
  postHere,
  loadFailed,
  notLoaded,
  type Begins,
  unearned,
} from "./app/simLink";
import {
  theirShips,
  theirDomes,
  goUp,
  shieldUp,
  shedParts,
  wreckShip,
  onHurtPad,
  splitIdle,
  strand,
  splitFlown,
  unknownNear,
  meetNear,
  wireSolid,
} from "./app/solid";
import { hasRaft } from "./world/castaways";
import { startViewMenus, wireViewMenus } from "./app/viewMenus";
import { modBlast } from "./app/worldCommands";
import { setWarp, inside, startViewState } from "./app/viewState";
import {
  fitColumn,
  startBuilderColumn,
  startLeftColumn,
} from "./app/leftColumn";
import {
  updateApproaches,
  focusBody,
  askPredictor,
  setFrameNo,
  frameNo,
  startTargeting,
  followPush,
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
  keepSoon,
  pressButton,
  partMenuFor,
  startPartMenus,
  usable,
  wirePartMenus,
  cargoDoors,
} from "./app/partMenus";
import { flipLights, follow } from "./app/switched";
import {
  vrOutside,
  vrSuit,
  evaSnap,
  evaDo,
  evaSelect,
  evaLeave,
  evaBoard,
  evaByShip,
  shack,
  startEvaControls,
} from "./app/evaControls";
import { groundByHand, startEvaPlace } from "./app/evaPlace";
import { gadgetNow } from "./app/evaMenus";
import {
  startCockpitControls,
  wireCockpitControls,
  antennas,
} from "./app/cockpitControls";
import {
  outEye,
  downEye,
  dockEye,
  hullEye,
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
import { refit, startWelding, weldTarget } from "./app/welding";
import {
  shipName,
  whereOther,
  showOther,
  agencyName,
  atBase,
  pushed,
  whereIs,
  unloadsAt,
  unloadIdle,
  startOthersView,
  bookDepot,
  sayDepots,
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
  arrived as cameBySelf,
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
  launchChosen,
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
  openInfraAgain,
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
  shifting,
  toggleShift,
} from "./app/controls";
import {
  toggleMenu,
  startGameMenu,
  wireGameMenu,
  storyFound,
  retellStory,
} from "./app/gameMenu";
import { resolveDesign, tellMissing } from "./app/missingParts";
import {
  doAction,
  openVrMap,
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
  closeShadows,
} from "./app/frameShips";
import {
  cabinMissing,
  drawEarly,
  dropWait,
  readyDone,
  readyFailed,
  startEarly,
  waitsReady,
  watchReady,
  wireReady,
} from "./app/worldReady";
import {
  flatReady,
  headStart,
  lookBuilt,
  rebake,
  rebuildLook,
  relook,
  setWarmPending,
  sizeWaits,
  startWarming,
  takeSize,
  warmCabin,
  warmPending,
  warmUp,
  warmVessel,
  wornReady,
} from "./app/warming";
import {
  frameEye,
  frameGround,
  frameSky,
  grabView,
  viewTargets,
} from "./app/frameView";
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
  hearOnceSeen,
} from "./app/inOut";
import {
  hideCrash,
  startCrashPrompt,
  startOver,
  wireCrashPrompt,
} from "./app/crashPrompt";
import "./app/findStory";
import "./app/findSchool";
import "./app/findOnline"; // last

// ---- What the pieces in app/ take of this file: functions only, so that they have them from the start ----

wireViewMenus({ overlayOf, infraMenu });
import { crater } from "./app/craters";
import { impacts } from "./terrain/impacts";
wireGround({ overlayOf });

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
  playing,
});

wireBuilderMap({ launch, setApp, goHangar });

wireOpenWorld({ leftOff });

wireControls({ steer });

wireGameMenu({ startLabel, tellAccount });

wireKeyboard({ setTrajectory, startLabel, goHangar });

wireFrameCamera({ goHangar });

wireCrashPrompt({ goHangar });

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
/** The flight whose ground has been there once, as the graphics are now (groundComes). Up here: they can change before the world is there. */
let groundCame = 0;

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
// (In a headset three.js keeps the canvas at 1: another ratio put the tunnel of hard g off center.)
const applyPixelRatio = () => {
  if (!renderer.xr.isPresenting) renderer.setPixelRatio(pixelRatio());
};
applyPixelRatio();
// (Here, to come before the resize that sets the size: app/controls.ts.)
addEventListener("resize", applyPixelRatio);
// Another screen, or the browser zoomed.
const watchRatio = () =>
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener?.(
    "change",
    () => {
      applyPixelRatio();
      watchRatio();
    },
    { once: true },
  );
watchRatio();
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.CustomToneMapping; // (ours: setupVivid)
renderer.setClearColor(0x000000, 1); // opaque: the atmosphere's blend keeps destination alpha
renderer.xr.enabled = VR;
// The files of the models and paints come while the graphics chip is asked for.
const modelsIn = preloadModels(PARTS);
const paintsIn = loadPaints();
await renderer.init();
const chip = renderer.backend as unknown as {
  isWebGPUBackend?: boolean;
  device: { limits: { maxTextureDimension2D: number } };
  gl: WebGL2RenderingContext;
};
drawsWith(
  !!chip.isWebGPUBackend,
  chip.isWebGPUBackend
    ? chip.device.limits.maxTextureDimension2D
    : chip.gl.getParameter(chip.gl.MAX_TEXTURE_SIZE),
);
refreshFaster(renderer);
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
    new VrView(
      renderer,
      vrButton,
      {
        building: () => vrRoom(),
        failed: (why) => readyFailed(why) || loadFailed(why),
        pulled: () => {
          if (vrRoom() || !snap || intro?.phase === "loading") return; // (a ship on its way to the pad isn't there yet)
          if (evaId) {
            vrSuit.triggers(evaSnap(), evaDo);
            return;
          }
          if (onFoot && snap.mode !== "destroyed") return walk!.jump();
          if (snap.mode !== "destroyed" || float.id || pod?.loose) return; // (their triggers are for what they touch)
          if (safeShip()) void backToSafe();
          else startOver();
        },
        act: (what) => {
          if (!snap || snap.mode === "destroyed" || intro?.phase === "loading")
            return;
          if (what === "map") doAction("map");
          else if (what === "lights") doAction(evaId ? "lamp" : "lights");
          else if (what === "shift" && evaId)
            vrSuit.pack(evaSnap(), evaDo, (text) => vr!.tell(text));
          else if (evaId || onFoot) return;
          else if (what === "shift") toggleShift();
          else doAction(what);
        },
        press: (key) => {
          if (key === "x" || key === "y") {
            if (vrMap?.on) return false;
            if (!inVrBuilder())
              return key === "y" && vrSuit.cord(evaSnap(), evaDo);
            vrBuilder?.press(key);
            return true;
          }
          if (vrMap?.on) return vrMap.press(key);
          if (onFoot && !evaId) {
            walk!.jump(); // (no jetpack at the pad)
            return true;
          }
          if (!inVrBuilder()) return vrSuit.press(evaSnap(), evaDo);
          vrBuilder?.press(key);
          return true;
        },
        gadget: gadgetNow,
        boards: () => {
          const o = evaSnap();
          if (o) return evaByShip(o);
          return onFoot && !!walk?.byShip();
        },
        where: () => {
          if (vrRoom() || !snap) return null;
          const o = evaSnap();
          if (o) {
            if (o.hull) return "hull";
            if (o.mode === "ground" || o.mode === "ladder") return o.mode;
            return o.pack ? "pack" : "free";
          }
          if (onFoot) return "foot";
          if (shifting()) return "shift";
          return snap.plane ? "plane" : "fly";
        },
        inOut: () => {
          if (vrMap?.on) return vrMap.close();
          if (inVrBuilder() || !snap || intro?.phase === "loading") return;
          if (evaId || onFoot) {
            const o = evaSnap();
            if (o ? evaByShip(o) : onFoot && walk!.byShip())
              return o ? evaBoard() : walk!.enter();
            // Away from it: from behind their astronaut, and back.
            setSeesSelf(!seesSelf());
            if (seesSelf()) vr!.tell("Go back to the ship to climb in", 3_000);
            return;
          }
          if (pod?.buckle() || backAfloat()) return;
          const sat = cockpit.on;
          toggleInside();
          if (sat) setWatches(!cockpit.on);
        },
        entered: () => {
          cockpit.release(); // (the flat picture of the cabin: in here it stands in the world)
          if (snap && startsSeated(vr)) setStayInside(true);
          // (gone in with a flight already loaded: what was warmed was the flat picture's. One on its way has asked itself)
          setWarmPending(warmPending || !!snap);
        },
        wings: () => !!snap?.plane && snap.density > 0.02 && !!wingsOf(craft),
        targets: () =>
          vrRoom()
            ? vrRoom()!.targets
            : inside()
              ? [(ray) => cockpit.point(ray), ...pod!.targets]
              : [
                  weldTarget,
                  ...viewTargets(),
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
          // (also while the first world loads, when there is nothing to recall yet)
          home: () =>
            void Promise.resolve(recall?.first()).then(() => leavePage()),
          toPad: () => void recall.first().then(toPad),
          switchTo,
          whereIs,
          leave: () => vr!.leave("the menu"),
          agencies: () => online?.vrAgencies() ?? [],
        }),
        quality: () => {
          setWarmPending(warmPending || applyVrLook()); // (to be built again, behind the loading view)
          applyPixelRatio();
          sky.applyAA();
          sun.shadow.mapSize.set(Q().shadowMap, Q().shadowMap);
          kept.relook(scene);
          followLevel(); // (on the way out too: the flat view has its own maps again)
          // In a headset another level is other shaders, whether or not the air changed.
          const builds = !!vr?.on && !!snap && appMode === "flight";
          setWarmPending(warmPending || builds);
          return builds && !vrMap?.on; // (over the map: the world's once it is shut)
        },
      },
      shaders,
    ),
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
  rebake(); // (before the map's own are asked for)
  vrMap!.frame(dt, vr!.asking, f.now, worked);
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
  if (inside()) return pod!.grab(hand, () => cockpit.grab(hand));
  if (float.id) return afloat!.grab(hand);
  if (seesSelf()) return grabView(hand, () => vr!.place.matrixWorld);
  if (onFoot) return walk!.grab(hand);
  const o = evaSnap();
  if (!o) return grabView(hand, () => vr!.place.matrixWorld);
  const way = reachIn(hand, o, evaBoard);
  if (way !== undefined) return way;
  const hold = vrOutside.take(
    hand,
    o,
    rocket.group,
    vr!,
    groundByHand,
    evaDo,
    (up) => {
      setHandClimb(up);
    },
  );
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
/** Solid bodies seen from afar: all but the world near is a ball (app/frameView.ts frameGround). */
setDistant(new DistantBodies(WORLDS.filter((b) => hasGround(b.id))));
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
setHidden(new Hidden(scene, camera));
renderer.drawingPipeline = hidden;
pad.add(standGear(baseView));
setSparePads(new SparePads(standGear));
setPadSite(siteById(undefined));
setPadAt(padSite);
setPadFx(new PadFx());
padFx.glints([sun, sharedPoint, ...padGear.floods]);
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
indoorLightList.push(sun);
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
setCockpit(new Cockpit(renderer, canvas, () => inside()));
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
/** What of the air the sky sphere draws now (backdrop.ts withAir). */
let airDrawn: "none" | "rim" | "full" | null = null;
/** The headset's air and clouds, as its quality setting has them now. True: that changed. */
function applyVrLook() {
  // A headset has its own look setting; the flat view takes the level's sky. At Low a headset has no haze, dome or boards,
  // but the sky still draws the planet's rim from space, and the cloud sheet is there alone.
  const low = VR && vrLook() === "low";
  const haze = VR ? !low : Q().sky === "cheap";
  if (!VR) sky.setCheap(haze);
  const sheet = haze || low;
  const air = haze ? "full" : low ? "rim" : "none";
  if (haze === !!vrSky?.on && sheet === !!vrSky?.sheetOn && air === airDrawn)
    return false;
  airDrawn = air;
  if (vrSky == null && sheet)
    setVrSky(new VrSky(scene, sky.air, sky.thermals));
  vrSky?.show(haze, sheet);
  backdrop.withAir(sky.air, air);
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
const ring = markOnGround();
scene.add(ring);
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
    missing: (s) => unknownNear(s).length > 0,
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
setShorebirds(new Shorebirds());
scene.add(shorebirds.mesh);
setSoarers(new Soarers());
scene.add(...soarers.meshes);
const speckLamps: (THREE.SpotLight | THREE.PointLight)[] = [
  sharedPoint,
  ...padGear.lightRoot.children.filter((o) => o instanceof THREE.SpotLight),
];
onLampLights(
  (l) => speckLamps.unshift(...l),
  (gone) => {
    for (const l of gone) speckLamps.splice(speckLamps.indexOf(l), 1);
  },
);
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
debris.strikes = (B, at, v, what) => {
  crater(B.id, at, v, 0, what);
  goUp(
    { body: B.id, at, v, kg: what.charge, m: what.mass, whose: "show" },
    { fire: false, splash: false },
  );
};
scene.add(stageWreck.group, debris.group);
onSimEvent((e) => {
  if (e.type === "stage" && e.detaches) sepEvents.push(e);
});
onSimEvent((e) => {
  if (e.type === "split") void splitFlown(e.part);
});
// Sun shadows (the vessel on the ground below it): an orthographic box that follows the vessel.
sun.castShadow = !VR_SAFE;
sun.shadow.mapSize.set(Q().shadowMap, Q().shadowMap);
sun.shadow.normalBias = 0.02;
seesCasts(sun);
setSHADOW_LAYERS(sun.shadow.camera.layers.mask);
const kept = new KeptShadows();
crewShadows(sun, (live: unknown) => kept.with(live));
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
  setDropping([]);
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
      else if (what === "lights") flipLights();
      else if (what === "panels") panels();
      else if (what === "antennas") antennas();
      else if (what === "doors") cargoDoors();
      else if (what === "ground") toggleGround();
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
      hidden,
      kept,
      scenes: () => cutScenes,
      send: (m: ToSim) => send(m),
      evaSelect: (id: string | null) => evaSelect(id),
      evaDo: (a: EvaAct) => evaDo(a),
      eva: () => evaId,
      ocean: nearOcean,
      renderer,
      shaders,
      cityLayer,
      sky,
      vrSky: () => vrSky,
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
      openVrMap,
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
wireSimLink({ sim, renderer, msgEl, vr, noteFlight, arrived });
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
startAsks();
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
  ordered,
  say: (why) => {
    if (snap?.message !== why) showMsg(why); // (else the sim has just said it)
  },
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
  blast: modBlast,
  narrator,
});
// ---- App mode and launch(): every flight, new or resumed, starts here ----
const startParam = new URLSearchParams(location.search).get("start");
/** A way straight in may name its world's level: ?start=pad&level=hard. */
const startLevel = LEVELS.find(
  (l) => l === new URLSearchParams(location.search).get("level"),
);
setStartAt(
  startParam === "orbit" || startParam === "moon" ? startParam : "pad",
);
setAppMode(startParam ? "flight" : "editor");
/** Nothing is kept, and there is no title: a way straight in. */
const shortcut = !!startParam || atSchool();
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
        "climb",
      ] as SasMode[]
    ).includes(s.sas)
      ? s.sas
      : "stability";
    for (const i of s.lost) rocket.tearOff(i);
  }
  setFuelAtLaunch(craft.pools.reduce((m, x) => m + x.cap, 0));
  setSnap(null);
  setApp("flight");
  dropWait();
  // (a ship has no place yet: the loading screen, or the picture held, not a view of nowhere)
  startIntro(padIntro && !swapping, !browsing && begins !== "here");
  setWarmPending(true);
  vr?.anew(scene);
  uiHooks.emit("launch", launched(flown));
}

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

// ---- Loading screen and the opening camera move ----
/**
 * Arriving at the pad: a black loading screen while the ground tiles and planet map build (no
 * half-drawn planet), then it fades and the camera swings in from high and far, round the vehicle,
 * and settles on the default view. The scene renders behind it, so its shaders build there too.
 */
// (The element is the page's own: a press on the title before the game was there has put it up already. title/front.ts)
setLoadScreen(frontLoadScreen());
setBoot(
  new BootWait(
    () => showLoading(false),
    () => loadFailed("the flight did not start"),
  ),
);
function startIntro(pad: boolean, wait = false) {
  if (!pad) {
    setIntro(null);
    releaseMsg();
    showLoading(wait);
    boot.start(wait);
    return;
  }
  const d = defaultView("auto");
  const from = { az: d.az - 2.2, el: 0.75, dist: d.dist * 6 };
  Object.assign(chase, from);
  setIntro({ phase: "loading", t: 0, calm: 0, from });
  showLoading(true);
}
function setApp(m: "editor" | "flight") {
  setAppMode(m);
  if (m === "editor") audio.cover(false);
  picker?.close();
  showSpots(null);
  document.body.classList.toggle("editing", m === "editor");
  fitColumn();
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
  shortcut,
  shelf: () => shelf,
  worldTime: () => worldTime(),
  alone: (f) => alone(f),
  pauseWorld: () => pauseWorld(),
  noteFlight: () => noteFlight(),
  leaveWorld: async () => !live || leftFirst(leaveWorld), // (asked on the title before a world too)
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
  letBe,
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
    if (ev.data.depot) bookDepot(ev.data.depot, ev.data.save);
    const { harms } = ev.data;
    if (harms?.list.length) online?.harmed(harms.list, harms.t);
    saveWaiting.get(ev.data.id)?.(ev.data.save, ev.data.failed);
    saveWaiting.delete(ev.data.id);
    return;
  }
  arrived({ s: ev.data, at: performance.now() }); // (a ship that is run elsewhere: simSays)
};
/** A newer state of the flight. */
function arrived({ s, at }: State) {
  // Stale: posted by the previous flight before the reset arrived (a 'destroyed' one would blow up
  // the fresh rocket, leaving an empty pad), or from before a craft change.
  if (s.gen !== simGen || s.prop.length !== craft.pools.length) return;
  handOver(snap, s);
  debris.note(s); // (every snapshot: a frame can span several, and a sleep or a going is said once)
  if (snap && s.bounced > snap.bounced) boing();
  setSnap(s);
  setSnapAt(at);
  if (follow(s)) keepSoon();
  if (!snap) return; // (never: it was set two lines up. An assignment told the compiler so; a setter doesn't.)
  if (!browsing && appMode === "flight") {
    if (snap.others.length) solid.apply(snap.others, snap.t);
    online?.bumped(snap.bumps);
    online?.harmed(snap.harms, snap.t);
    clashes.push(...snap.clashes);
  }
  dispatchSimEvents(snap.events);
  followPush();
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
  meetNear(s);
}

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
voice.onBurnNear = () => setWarp(0);
voice.onShowOrbit = () => {
  if (!mapMode || !snap) return;
  setMapFocus(snap.body);
  setMapHome(true);
  setMapLift(1);
  setMapTween(false);
  let n = upOf(elements(snap.r, snap.v, BODIES[snap.body].mu));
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
// (the hangar and the map never tell the sound where the ears are)
const earsTold = () => !!vr?.on && appMode === "flight" && !vrMap?.on;
gadgetEars(earsTold);
initWatchVoice({
  busy: () => talking() || audio.singing,
  changed: settingsChanged,
  at: () => (earsTold() ? gadgetPlace() : null),
  log: (step, more) => vrStep(step, more, true),
});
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
/** Staging palette edits in flight: the sim is asked for other unfired stages, and the palette shows them once it has them (app/switched.ts). */
function restage(edit: (c: Craft) => void) {
  const to = cloneCraft(flown);
  edit(to);
  send({ type: "restage", craft: compile(to) });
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
        const to = cloneCraft(flown);
        moveStage(to, e, k);
        send({ type: "stageAs", craft: compile(to), at: k });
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
startCrashPrompt();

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
    // (from the launch site or the map: what stands there was only something to look from)
    if (browsing) return closeView();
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
    impacts: impacts(),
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
const lockHeld = new Map<string, () => void>(); // let go of by a world that wouldn't open, and by a page on its way out
// (The browser may keep a page that is gone, and its locks: the world was then "open in another tab" for the page after it.)
addEventListener("pagehide", () => lockHeld.forEach((letGo) => letGo()));
addEventListener("pageshow", (e: PageTransitionEvent) => {
  if (e.persisted && lockHeld.size) location.reload(); // come back to: the world may have gone on elsewhere
});
async function mineAlone(id: string) {
  if (lockHeld.has(id)) return true;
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

/** It isn't opened after all: another tab may. */
function unlock(id: string) {
  lockHeld.get(id)?.();
  lockHeld.delete(id);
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
  inUse: () => [targetShip, autoDock],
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
  trimmed: (i) => {
    if (!snap || !i.craft) return;
    debris.scrap(
      i.v.state.body,
      fleet.take(i.v.id)?.filter(Boolean) ?? [],
      live.pose(i, snap.t).v,
      massOf({ c: i.craft, s: i.v.state }),
    );
  },
  lost: (v, why, at) => {
    showMsg(`${v.name} is lost: ${why.replace(/ \(.*/, "")}`);
    const c = live.craftOf(v);
    if (v.person) return live.keep();
    strand(
      v.name,
      [...(v.state.crew?.aboard ?? []), ...(v.state.crew?.out ?? [])],
      at,
      !!c && hasRaft(compile(c), v.state.stageIdx),
    );
    live.keep();
  },
  landed: (v, auto) => {
    if (auto) return cameBySelf(v, auto);
    const kg = v.state.stores?.[MATERIAL] ?? 0;
    const base = kg > 0 ? unloadsAt(v) : undefined;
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
    flying: () => appMode === "flight" && !!snap,
    hidePanels: () => {
      toggleMenu(false);
      toggleHud();
    },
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
  setWarmPending(warmPending || applyVrLook()); // (the air is then in what is drawn: built again behind the loading view)
  // (Another size empties the page's picture: where the last one stays up till the shaders are there, it waits for them, flatReady.)
  if (!sizeWaits || appMode !== "flight" || vr?.on) takeSize();
  sky.applyAA();
  sun.shadow.mapSize.set(Q().shadowMap, Q().shadowMap);
  kept.relook(scene);
}
const padUp = new THREE.Vector3();
/** Another level: what is worked out ahead is made anew for it. In a headset's browser it is the headset's own that counts. */
function followLevel() {
  const worn = !!vr?.busy || vrFirst();
  const { atlasRes } = worn ? levelOf(VR_LOOKS[vrLook()]) : Q();
  for (const t of terrains.values()) t.follow(atlasRes);
  groundCame = 0;
}
startWarming({ shaders, applyPixelRatio });
const onShow = { tris: 0, ships: 0, tiles: 0 };
frames.counts = () => {
  if (appMode !== "flight") return null;
  onShow.tris = onShow.ships = onShow.tiles = 0;
  fleet.count(onShow);
  othersFleet.count(onShow);
  for (const t of terrains.values()) onShow.tiles += t.tilesDrawn;
  return onShow;
};
onGraphics(() => {
  rebuildLook();
  applyGraphics();
  followLevel();
  applyVivid();
  menu.sync();
  menu.setInfo(gfxInfo(renderer));
});
/** The title screen: the online part may have one of its own. It is the page's own, and may be up already (title/front.ts). */
const title = first?.title ?? ownTitle;
/** The list of mods on it. */
const titleMods = modsPanel(modsInUse, reloadMods);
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
// (The sound goes by the graphics level: it has no setting of its own. Here, not in applying.ts: that one loads before the title.)
const rich = () => audio.rich(soundLevel());
onPreset(rich);
rich();
// (And how much debris the sim simulates at once.)
const tellDebris = () =>
  postHere({ type: "debrisAwake", most: Q().debrisAwake });
onPreset(tellDebris);
tellDebris();
wireApplying({
  vr,
  enter: enterVr,
  granted: whenGranted,
  kept: () => !(store instanceof NoStore) || !!online?.visiting(),
  busy: () => changing,
  save: async () => !live || leaveWorld(), // (not yet, on the title before a world)
  reload: (to = location.href) => reloadKeeping(to),
  loading: () => getComputedStyle(loadScreen).visibility !== "hidden",
  settings: (tab) => {
    if (!menu.open) {
      if (titleScreen.covers || !live) openTitleSettings();
      else toggleMenu(true);
    }
    menu.settings(tab);
  },
  fullscreen: enterFullscreen,
});
/** What the title has of the game (title/front.ts): handed in below, once the game has got as far as the title. */
const asTitleGame: TitleGame = {
  unlock: () => audio.unlock(),
  toVr: goVr,
  opened: (root) => {
    titleScreen.open(root);
    uiHooks.emit("title", {});
  },
  closed: () => titleScreen.close(),
  began: (to) => uiHooks.emit("begin", { to }),
  say: showMsg,
  settings: openTitleSettings,
  closeSettings: () => toggleMenu(false),
  mods: titleMods,
  chose: (id) => {
    if (shelf) modsScreen.title = { shelf, id };
  },
  left: async (id) =>
    leftKept((await shelf?.load(id).catch(() => null)) ?? null),
  load: async (id) => (await shelf?.load(id)) ?? null,
  modCount,
  modSet,
  openNow,
  makeWorld: async (n) => {
    // Who one is in it, asked before it is made (made and saved at once, it counts as not yet played).
    let crew = {};
    await online?.chooseAstronaut((s) => {
      crew = { first: s.id, names: { [s.id]: s.name } };
    });
    const w = newWorld(n.name, n.level);
    w.crew = { ...w.crew, ...crew };
    w.plugins = modList();
    await shelf!.save({ world: w, put: [], designs: [] });
    return w;
  },
  exportWorld,
  importWorld,
};
/** The start pressed on the title before the world, to be done once all is there. */
let firstPick: FirstGo | null = null;
// ---- Opening the world (boot waits here: login, loading, the first save) ----
/** The world was there before this visit, with something done in it. */
let goesOn = false;
setLive(
  await (async () => {
    let lasting = !shortcut;
    if (atSchool()) await (online?.schoolFirst(fetchSchool) ?? fetchSchool());
    const been = (c: Contents) =>
      c.vessels.length > 0 || c.world.saved - c.world.created > 1000; // a new one is saved as it is made
    let order: Pick<World, "id" | "name" | "saved">[] = [];
    if (lasting) {
      // (Its answers may come long after the world is open: said at once then.)
      await online?.bringOver((title, text) =>
        live
          ? void ask(title, text, ["OK"], { player: true })
          : tellLater(title, text),
      );
      try {
        // (At the online address none is listed or opened: they are in the sandbox.)
        if (online?.ownHere() ?? true) shelf = await BrowserStore.open();
      } catch (e) {
        console.error("Worlds can't be kept here", e);
      }
      const c = await online?.enter();
      if (c) {
        titleGame(asTitleGame); // (no title to choose on: the one after loading has the game too)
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
    // The title first, where there is one to choose on: what is chosen there is what gets loaded. It is the page's own, up since
    // before any of this loaded if this page begins with it (title/front.ts); from here on it has the game for what needs it.
    headStart();
    // (In a headset's browser the title comes first, unless it was loaded again for its settings.)
    const due =
      lasting &&
      !!shelf &&
      !((!VR || applied) && placeOf(location.hash)?.screen);
    // Started already: the page has loaded again for the mods of that world.
    let pick: { id: string | null; go: FirstGo } | null = due
      ? pressedBefore()
      : null;
    if (due && !pick) {
      // A world from a KSP save, begun before the page loaded again with its mods: there to be chosen.
      await resumeWorldFromSave().catch((e: unknown) =>
        console.error("No world made of the save", e),
      );
      backFromApplying(); // (there it was, or the world can't be opened now)
    }
    titleGame(asTitleGame);
    if (due && !pick && (await startTitle(title, true))) {
      const s = await takeStart(shelf!);
      if (s.early) {
        // Pressed before the game was there: sound waits for the next press; the headset was asked for in that one (title/front.ts),
        // or takes one more.
        addEventListener("click", () => audio.unlock(), {
          once: true,
          capture: true,
        });
        if (vr?.wanted) await intoVr(goVr);
        else dropVr();
      }
      pick = s;
    }
    if (!due) dropStart();
    if (pick && shelf) {
      // (made or imported on the title, it isn't among those listed before)
      const { id } = pick;
      const chosen = (await shelf.list()).find((w) => w.id === id);
      const rest = order.filter((w) => w.id !== id);
      const one = order.find((w) => w.id === id) ?? chosen;
      order = one ? [one, ...rest] : rest;
      firstPick = pick.go;
    }
    const real = store;
    /** c is made the world being played. Throws if it can't be: the world is left as it was. */
    const start = async (c: Contents, alone: boolean) => {
      const moved = layOut(c);
      let st = real;
      let said = "";
      if (lasting && !alone) {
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
        unlock(c.world.id);
        throw e;
      }
    };
    // The one chosen, else the one played last; one that won't open is not touched, and the next is tried.
    let bad = "";
    let opened: LiveWorld | null = null;
    for (const w of order) {
      try {
        // (Before anything of it is fetched or read: another tab could play it on meanwhile.)
        const alone = await mineAlone(w.id);
        if (alone && shelf && online?.kept.there(w.id))
          await online.kept
            .settle(w.id, w.name, shelf)
            .catch((e) => console.error("Not brought up to date", e));
        const c = await real.load(w.id);
        if (!c) {
          unlock(w.id);
          continue;
        }
        goesOn = been(c);
        opened = await start(c, alone);
        break;
      } catch (e) {
        unlock(w.id);
        console.error(`"${w.name}" won't open`, e);
        bad ||= w.name;
      }
    }
    if (!opened) {
      const world = newWorld("My world", startParam ? startLevel : undefined);
      if (lasting) {
        world.crew = oldCrew() ?? world.crew;
        world.flags = oldFlags();
      }
      goesOn = false;
      opened = await start(
        { world, vessels: [], designs: [] },
        !lasting || (await mineAlone(world.id)),
      );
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
    sayDepots(); // (what there is to buy fuel with)
    editor.earned();
  }),
);
earning.sellsFuel = () => !online?.playing() || online.fuels();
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
    held: () => unearned,
    say: (x) => {
      if (appMode === "flight") showMsg(x);
    },
    slow: () => {
      if (warpIdx > 0) setWarp(0);
    },
    alarm: (key, text) => pageAlarm("radiation", key, text),
    alarmOver: pageAlarmOver,
    train: (id, level, rad) => send({ type: "train", id, level, rad }),
    belt: (ids, body) => void (unearned || taught(ids, "belt", body)),
    measured: () => void (unearned || deeds.belt()),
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
    held: () => unearned,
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
  toTitle: () => void leavePage(),
});

setUpDocking();

startWelding();

startOthersView();

startRoutes();

// ---- The worlds there are ----
/** The world stands still and is saved. False: it isn't (it couldn't be, or something else was under way). */
async function leaveWorld() {
  let saved = false;
  await alone(async () => {
    if (appMode === "flight") await pauseWorld();
    saved = (await live.save()) && (await live.safe());
    await leftOff();
    await online?.leaving();
  });
  return saved;
}
/** Everything is saved before the page goes; if it can't be, they may stay. */
async function leavePage(then = () => {}) {
  if (!live)
    then(); // (not yet, on the title before a world)
  else if (!(await leaveFirst(then))) return;
  if (!online?.toList()) location.href = "/";
}
async function openAs(id: string) {
  // Its own mods are on for the load that follows.
  const to = id
    ? ((await shelf?.list())?.find((w) => w.id === id) ?? null)
    : null;
  return leaveFor(id, (then) =>
    leavePage(() => {
      then();
      takeModsOf(to);
    }),
  );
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
startLeftColumn({ goHangar: () => void goHangar() });

// ---- Per-frame -------------------------------------------------------------
startFramePose();
startFrameShips();
setLastFrameTime(performance.now());

setBaseFov(camera.fov);
startFramePose2();
let lastSteer = 0;
/** The controls, at every refresh of the screen, also one that isn't drawn: they keep their own beat, and a quick tap isn't missed. */
function readKeys() {
  const now = performance.now();
  readControls(Math.min(0.1, (now - lastSteer) / 1000));
  lastSteer = now;
}
/** The same once a drawn frame, with what comes with a new state of the flight: whether the ship takes orders, and what is left of a burn. */
function steer() {
  setFrameNo(frameNo + 1);
  const orders = ordersNow(snap);
  setBlackedOut(orders.dark);
  setCutOff(orders.why);
  readKeys();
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
  shaders.frame();
  castLampShadows(!vr?.on || vrShadows(vr.taken)); // (before the lamps' maps are asked for)
  applySharedLights();
  rebake(); // (after the lamps: their number is in the shaders too)
  lightLiquid(camera, sun, sunDir, [
    sharedPoint,
    ...lampLights,
    ...padGear.floods,
  ]);
  if (!vr?.on && !inside()) mirrorCrew(f);
  // (In a headset not before the player has a place: what is drawn till then is stars, which warms nothing.)
  // (Nor before the mods' models are there, as on the flat screen: theirs would be built in play.)
  watchReady();
  const early = !!vr?.on && warmPending && modelsComing();
  const due = warmPending && !!snap && vr?.canWarm !== false && !early;
  if (due && (vr?.on ? wornReady(f) : flatReady(f))) {
    // (In the middle of a flight the ship is built, and only the way in may be new.)
    if (vr?.on || !waitsReady()) warmVessel();
    else if (cabinMissing()) warmCabin();
    setWarmPending(false);
    readyDone();
  }
  if (warmPending || loadScreen.style.visibility === "visible") {
    const why = (vr?.on ? null : shaders.failed) ?? modelsFailed();
    if (why && !readyFailed(why)) loadFailed(why);
  }
  if (notLoaded) return setLastFrameTime(now);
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
            : (view === "hull" && hullEye()) || outEye(cabin),
      vr?.on ? camera : null,
      settings.preset === "low",
      snap?.mode === "landed" &&
        !snap.thrust &&
        !snap.crew.out.length &&
        (snap.pad?.seq ?? -1) < 0 &&
        warpIdx === 0,
    );
    if (!vr?.on) cockpit.render();
    cockpit.hide(cabin);
    hidden.inside(cockpit.walls, cockpit.stand(cabin), cockpit.ajar);
  } else {
    cockpit.release();
    hidden.inside(null);
  }
  if (vr) {
    sun.shadow.autoUpdate = !vr.on;
    if (
      vr.on &&
      vrShadows(vr.taken) &&
      (cabinTurned(cabin) ||
        // (the small box on EVA goes with them: looked at every frame, like a turning cabin)
        ((closeShadows || frameNo % (float.id ? 60 : 4) === 0) &&
          shadowsDue(scene)))
    )
      sun.shadow.needsUpdate = true;
    sun.shadow.intensity = vr.on && !vrShadows(vr.taken) ? 0 : 1;
  } // (what it falls on moves with the ship)
  if (swapping && !snap && vr?.on && desk?.group.parent)
    desk.update((now - lastFrameTime) / 1000);
  const drawn = (snap && intro?.phase !== "loading") || swapping;
  if (!drawn && desk?.group.parent) desk.close(); // it isn't in the room where one waits
  drawEarly(f.camWorld, f.t, () => {
    if (vr?.on) vr.render(drawn && !early ? scene : null, now);
    else sky.render();
  });
  hidden.inside(null); // (the ship's own cameras see all the gas)
  hearOnceSeen(
    vr?.on ? vr.showing : !!drawn,
    Math.min(0.1, (now - lastFrameTime) / 1000),
  );
  cockpit.show();
  if (!vr?.on) navball.render();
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
/** Shaders of what is still ahead are built while the flight is drawn, and nothing else is. */
startEarly(
  new Early(shaders, () => (playing() && !mapMode ? lookNow() : null)),
  [ring],
);
const lookNow = () => `${vr?.on ? vr.era : "page"} ${lookBuilt}`;
wireReady({
  shaders,
  look: lookNow,
  playing,
  shared: () => !!online?.playing(),
  build(on) {
    setWarmPending(on);
    if (on) vr?.anew(scene);
  },
  note: leftOutSays,
});
/** What was not ready when it was to be drawn: to be found, and put on a list (app/worldReady.ts). */
function leftOutSays(what: string) {
  if (vr?.on) vrStep("not built ahead", what);
  else console.info("Not built ahead:", what);
}
shaders.leftOut = (what, ms) => {
  const at = snap ? BODIES[snap.body].name : "no world";
  leftOutSays(`${what}, at ${at}, for ${Math.round(ms)} ms`);
};
/** A flight is there to be seen, and all it began with. */
function playing() {
  const waits = warmPending || relook || modelsComing() || swapping || intro;
  const seen = vr?.on ? vr.showing : !vr?.busy;
  return (
    appMode === "flight" && !!snap && !waits && seen && !titleScreen.covers
  );
}
shaders.neverHold(renderer, [scene, cockpit.scene], playing);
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
    if (appMode === "flight") readKeys();
    return;
  }
  watchPlay(performance.now()); // (first: it says how the pictures come)
  onScreen(
    vr?.drawnDots ?? canvas.height,
    vr?.eyeFov ?? camera.getEffectiveFOV(),
    !!vr?.on,
  );
  showFrameRate(vr?.on ? "" : frames.shown());
  watchVoiceFrame();
  lookAtSim();
  // (Looked at each time: a flight's shaders are built in here too, and that has its targets made. The builder's own go in hide().)
  // (In a headset too: the eyes are drawn without the flat screen's pictures, and the first flat picture after makes
  // them again. The cabin's once, on the way in (entered): releasing it each frame would blank its cameras' screens.)
  if ((appMode === "editor" || vr?.on) && !shaders.busy) sky.release();
  if (appMode === "editor" && !shaders.busy) cockpit.release();
  if (sizeWaits && appMode === "editor") takeSize();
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
    kept.update(
      pad,
      sunDir,
      padUp.set(...f.padUp),
      camera.position.distanceTo(pad.position),
    );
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
    (c, chosen) => {
      closeInfra();
      void (chosen ? launchChosen(c) : rollOut(c));
    },
    (name) => picker!.show(name),
  ),
);
register({
  name: "builder",
  is: () => appMode === "editor",
  not: ["outside", "afloat", "cockpit"],
});
editor.useEarning(earning);
const funds = programPanel.button();
editor.spots = spotsFor;
editor.showSite(siteName());
startBuilderColumn(funds);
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
    fix: resolveDesign,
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
void tellMissing();
void openWaiting(keepCrafts);
// ---- How the graphics run (app/deviceTest.ts): what is steady play, and when a question loses nothing ----
/** The ground is still to come, where a flight begins or after a change of level. What comes later as they go along is play like any other. */
function groundComes() {
  if (groundCame === simGen) return false;
  const comes =
    homeGround.loading ||
    !homeGround.atlas.ready.value ||
    [...terrains.values()].some((t) => t.loading || t.atlas.remaking);
  if (!comes) groundCame = simGen;
  return comes;
}
const comesStill = () =>
  warmPending ||
  (relook && !vr?.on) || // (only the flat picture takes it up: flatReady)
  swapping ||
  shaders.busy ||
  shaders.coming > 0 ||
  modelsComing() ||
  intro?.phase === "loading";
const beingBuilt = () => comesStill() || groundComes();
/** Why the game isn't at rest just now (app/frames.ts). */
function unsettled(): string | null {
  if (!vr?.on && document.hidden) return "the page was behind another";
  if (vr?.on && vr.away) return "the headset was off, or in its own menu";
  if (menu.open || dialogOpen() || vr?.asking) return "a menu was open";
  if (beingBuilt()) return "being built or loaded";
  if (intro) return "a scene was playing";
  if (mapMode || vrMap?.on || browsing || infraOn) return "on the map";
  return null;
}
/** Why pictures don't count as play, at rest or not. */
function notSteady(): string | null {
  if (appMode !== "flight" || !snap || titleScreen.covers)
    return "not in a flight";
  if (vr?.on && (!vr.showing || vr.instead)) return "in the dark room";
  if (vr?.on && vr.warps) return "Space Warp was on";
  return null;
}
/** The fastest this page has seen its screen go. */
let fastest = 0;
/**
 * The screen's own rate, for the verdict. A page that can't keep up looks like a slow screen, so none is taken for slower
 * than 60; but for one of 50, where nothing was ever faster since the page came up: a page that struggles on a 60 Hz screen has
 * its quicker moments.
 */
function screenRate() {
  fastest = Math.max(fastest, pace.screen);
  return Math.abs(fastest - 50) <= 1 ? 50 : Math.max(60, pace.screen);
}
/** In a flight, or on the way into one. */
const inFlight = () =>
  appMode === "flight" && !titleScreen.covers && !browsing && !infraOn;
/**
 * Where the check looks from, whichever way the head is: from where they stand past the ship along the ground, into fire and
 * smoke. That is the heaviest there is, so it alone decides. Kept against the pad, as that goes round with its world.
 */
function checkStage(): ReturnType<Parameters<typeof wireFit>[0]["stage"]> {
  const up = padUp.clone().normalize();
  const to = rocket.group.position.clone().addScaledVector(up, 5);
  const level = (v: THREE.Vector3) => v.projectOnPlane(up).normalize();
  const seated = inside();
  const out = level(to.clone().sub(camera.position));
  if (out.lengthSq() < 0.5) out.copy(level(new THREE.Vector3(1, 0.3, 0.2)));
  const side = out.clone().cross(up);
  // (from inside the hull there is little to see of what is outside)
  const from = seated
    ? to.clone().addScaledVector(side, 30).addScaledVector(up, -3)
    : camera.position.clone();
  pad.updateWorldMatrix(true, false);
  const back = pad.matrixWorld.clone().invert();
  const at = (m: THREE.Matrix4) => {
    const kept = back.clone().multiply(m);
    return () => pad.matrixWorld.clone().multiply(kept);
  };
  const looking = (p: THREE.Vector3, target: THREE.Vector3) =>
    at(new THREE.Matrix4().lookAt(p, target, up).setPosition(p));
  const ahead = (way: THREE.Vector3) => from.clone().addScaledVector(way, 100);
  const fire = new Fire(scene);
  const burning = looking(from, ahead(side));
  return {
    gl: (renderer.backend as unknown as { gl: WebGL2RenderingContext }).gl,
    rate: vr!.rate || 72,
    top: vr!.sharp,
    picked: sharpPicked() || null,
    shadows: vrShadows(vr!.taken),
    shade: (on) => (sun.shadow.needsUpdate = on),
    tick: () => shaderClock().update(),
    views: [
      {
        name: "fire and smoke",
        eye: burning,
        dress: () => fire.show(burning()),
      },
    ],
    done: () => fire.dispose(),
  };
}
if (vr)
  vr.where = () => {
    const seen = vrMap?.on
      ? "map"
      : inVrBuilder()
        ? "builder"
        : !snap
          ? "no flight"
          : inside()
            ? "cabin"
            : float.id
              ? "afloat"
              : onFoot
                ? "on foot"
                : "outside";
    return snap
      ? `${seen} at ${BODIES[snap.body].name}, ${Math.round(len(snap.r) - BODIES[snap.body].radius)} m up`
      : seen;
  };
wireFit({
  vr,
  renderer,
  hz: () => rateFor(screenRate(), frameLimit()),
  unsettled,
  not: notSteady,
  calm: () =>
    snap?.mode === "landed" &&
    !snap.thrust &&
    (snap.pad?.seq ?? -1) < 0 &&
    warpIdx === 0 &&
    !cutScenes.busy &&
    !shots.director.on,
  flying: inFlight,
  // (a model or a shader that turns up on the way is no load)
  building: () => warmPending || swapping || intro?.phase === "loading",
  complete: () => !groundComes() && !shaders.coming && !modelsComing(),
  stage: checkStage,
  follow: followLevel,
  save: async () => (live ? live.save() : undefined), // (none yet on the title before a world)
  say: showMsg,
});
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
    startDone("hangar");
    void online.chooseAstronaut().then(() => picker!.show());
  } else {
    startDone("hangar"); // (no flight yet: the title's loading screen, if it is up, has nothing to wait for)
    picker!.show();
  }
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
if (heldWarning) void ask(heldTitle, heldWarning, ["OK"], { player: true });
else online?.greet();
wireScreens({
  titleUp: () => {
    const s = document.getElementById("splash");
    return !!s && !s.classList.contains("gone");
  },
  restart: async () => {
    if (!(await leftFirst(leaveWorld))) return;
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
    else await openInfraAgain();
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
if (applied) toBooth(false);
// (Loaded again for settings, where that screen is gone, as with a ship that is lost: the builder, which is behind the title.)
const instead = !!applied && !!placeOf(location.hash)?.screen;
const straightIn =
  !shortcut && (!vr || !!applied) && ((await openScreen()) || instead);
titleAgain = title.ready({
  skip: shortcut || straightIn,
  toPad,
  closeSettings: () => toggleMenu(false),
  ...(await leftOff()),
  fresh: needSite(),
  picked: firstPick,
  press: () => vr?.go(),
  worlds: (into) => void titleWorlds(into),
  mods: titleMods,
});
trackScreens();
backFromApplying();
watchVersions(() => titleScreen.covers);
school?.open({
  toBuilder: () => goHangar(),
  gap: (g) => editor.gap.ask(g),
});
void online?.opened(!straightIn);
watchList();
packKept(() => appMode === "flight");
lockPageZoom();
keepAwake();
