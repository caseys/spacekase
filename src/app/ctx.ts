/**
 * ctx.ts: the state that the pieces of the page share. Declarations only.
 *
 * What it is for: main.ts was one module scope, and its pieces (src/app/*.ts) and what is left of
 * main.ts read the same variables. A variable that more than one of them needs lives here.
 *
 * What it owns: the variables and their setters. No logic, and nothing is run when it loads beyond
 * literal first values.
 *
 * Who uses it: reads are plain imports (an ES import is a live binding, so an importer always sees
 * the current value). A write from another file goes through the variable's setter, `setX(v)`,
 * which returns v as an assignment does: "who changes mapMode?" is a search for setMapMode.
 * What is made in main.ts (the craft, the rocket's view, the store that is open …) is declared here
 * with `!` and set by main.ts at the place where it was made before.
 */
import { type Placed } from "../terrain/sites";
import { type StageItem } from "../vessel/staging";
import { type RocketView } from "../render/rocket";
import { type Craft, type Compiled } from "../vessel/craft";
import { type ShipPicker } from "../ui/shipPicker";
import {
  type Snapshot,
  type ControlInput,
  type FlightSave,
  type StartAt,
  type ToSim,
} from "../sim/protocol";
import { type PlanNode } from "../sim/plan";
import { type BurnKind, type Recipe } from "../sim/queue";
import { type Vec3, type Quat } from "../sim/vec";
import { type Elements } from "../sim/kepler";
import { type Patch } from "../sim/predict";
import { type Approach } from "../sim/mapTools";
import { type Landing } from "../sim/landing";
import { type Suborbital } from "../sim/suborbital";
import { type WorldStore } from "../world/store";
import type * as THREE from "three/webgpu";
import { type LiveWorld, type Idle } from "../world/live";
import { type PadGear } from "../render/padGear";
import { type Wreck, type Wrecks } from "../render/wreck";
import { type Fleet } from "../render/fleet";
import { type Sparks } from "../render/clash";
import { type Debris, type VesselPose } from "../render/debris";
import { type PartMenu } from "../ui/partMenu";
import { type Others, type Other } from "../world/others";
import { type Earning } from "../world/earning";
import { type DeedWatch } from "../progress/watch";
import { type Cockpit } from "../render/cockpit";
import { type CrewView, type Shown } from "../render/crewView";
import { type FirstPlay } from "./online";
import { type PartTab } from "../ui/partTab";
import { type RadiationWatch } from "../science/watch";
import { type NotebookPanel } from "../ui/notebook";
import { type Welder } from "../world/welder";
import { type ChaseCamera } from "../render/camera";
import { type Float } from "../ui/float";
import { type Scenes } from "./scenes";
import { type Director } from "./shots/director";
import type { AskedShot } from "./shots/moments";
import { type Ribbon } from "../render/ribbon";
import { type Menu, type ActionBar, type StagingPanel } from "../ui/hud";
import { type VrView } from "../render/vr";
import { type VrBuilder } from "../editor/vrBuilder";
import { type LensFlare } from "../render/lensFlare";
import { type PadWreck } from "../render/padWreck";
import { type BaseView } from "../render/base";
import { type Hidden } from "../render/hidden";
import { type SparePads } from "../render/pads";
import { type PadFx } from "../render/padFx";
import { type Belts } from "../render/belts";
import { type MapLines } from "../render/mapLines";
import { type OverlayBall } from "../render/mapOverlay";
import { type Suns } from "../render/suns";
import { type BaseHost } from "../editor/baseRules";
import { type InfraTab } from "../editor/infraTab";
import { type Editor } from "../editor/editor";
import { type QuadTerrain } from "../render/terrain";
import { type Footmarks } from "../render/footmarks";
import { type PodStance } from "./vrPod";
import { type Navball } from "../render/navball";
import { type Splashes } from "../render/splash";
import { type StagePuff } from "../render/stagePuff";
import { type PadWalk } from "../render/vrWalk";
import { type MobileUI } from "../ui/mobile";
import { type IdleDone, type IdleRun } from "../sim/idleWorker";
import { type ProgramPanel } from "../ui/program";
import { type ShipWheel } from "../ui/shipWheel";
import { type Sky } from "../render/sky";
import { type NavCluster } from "../ui/navCluster";
import { type EnvironmentPanel } from "../ui/environment";
import { type VrMapRoom } from "./vrMapRoom";
import { type Dust } from "../render/dust";
import { type CableView } from "../render/cable";
import { type SmokeTrail } from "../render/smoke";
import { type Bubbles } from "../render/shields";
import { type Clash } from "../sim/crowd";
import { type Solid } from "../world/solid";
import { type BeltGlow } from "../render/beltGlow";
import { type Venting } from "../render/venting";
import { type LeakSpray } from "../render/leakSpray";
import { type PadBooth } from "../render/vrBooth";
import { type VrField } from "../render/vrField";
import { type Wearer, type Worn } from "../render/vrAvatar";
import { type PackPush } from "../render/packArms";
import { type CrewMember } from "../crew/roster";
import { type Trailing } from "../render/vrTrail";
import { type Backdrop } from "../render/backdrop";
import { type GasGiant } from "../render/gasGiant";
import { type NearOcean } from "../render/nearOcean";
import { type Rings } from "../render/rings";
import { type Auroras } from "../render/aurora";
import { type DistantBodies } from "../render/distantBodies";
import { type Cities } from "../render/cities";
import { type VrSky } from "../render/vrSky";
import { type Snowfall } from "../render/snowfall";
import { type Adrift } from "../render/adrift";
import { type Shorebirds, type Soarers } from "../render/birds";
import { type Specks } from "../render/specks";
import { type BodyOrbits } from "../render/bodyOrbits";
import { type BootWait } from "../ui/bootWait";
import { type StarArrows } from "../ui/starArrows";

/** The site that pad is drawn at: the one nearest the ship. */
export let padGear!: PadGear;
export const setPadGear = (v: typeof padGear) => (padGear = v);
export let padSite!: Placed;
export const setPadSite = (v: typeof padSite) => (padSite = v);
/** The pad of that site in use, its own or a heavy one beside it: the nearest to the ship. */
export let padAt!: Placed;
export const setPadAt = (v: typeof padAt) => (padAt = v);
/** The craft being flown, with part ids and stage numbers: the staging palette edits its unfired stages. */
export let flown!: Craft;
export const setFlown = (v: typeof flown) => (flown = v);
export let flownItems!: StageItem[][];
export const setFlownItems = (v: typeof flownItems) => (flownItems = v);
export let craft!: Compiled;
export const setCraft = (v: typeof craft) => (craft = v);
export let rocket!: RocketView;
export const setRocket = (v: typeof rocket) => (rocket = v);
// Speed reference: automatic (surface low down, orbit high up) until the readout is clicked.
export let speedMode: "auto" | "surface" | "orbit" | "target" = "auto";
export const setSpeedMode = (v: typeof speedMode) => (speedMode = v);
/** Choosing a ship for the empty pad; the builder waits behind it. */
export let picker: ShipPicker | null = null;
export const setPicker = (v: typeof picker) => (picker = v);
export let appMode!: "editor" | "flight";
export const setAppMode = (v: typeof appMode) => (appMode = v);
export let simGen = 1; // 0 is the worker's own, before any launch
export const setSimGen = (v: typeof simGen) => (simGen = v);
export let zoomIn: { from: number; to: number; t: number } | null = null;
export const setZoomIn = (v: typeof zoomIn) => (zoomIn = v);
export let intro: {
  phase: "loading" | "fly";
  t: number;
  calm: number;
  from: { az: number; el: number; dist: number };
} | null = null;
export const setIntro = (v: typeof intro) => (intro = v);
export let snap: Snapshot | null = null;
export const setSnap = (v: typeof snap) => (snap = v);
export let snapAt = 0;
export const setSnapAt = (v: typeof snapAt) => (snapAt = v);
export let warpIdx = 0;
export const setWarpIdx = (v: typeof warpIdx) => (warpIdx = v);
export interface ManeuverNode extends PlanNode {
  // t, and Δv components: prograde, normal, radial-out (m/s)
  id: number;
  kind: BurnKind;
  recipe: Recipe | null; // the preset it came from
  hand: boolean; // its numbers were set by hand: kept as they are when the path before it changes
  D: Vec3; // Δv as an inertial vector, fixed when the node was last worked out
  base: Vec3; // engine Δv counter at that moment
  pre: { body: number; r: Vec3; v: Vec3 } | null; // where it is burned
  post: { body: number; r: Vec3; v: Vec3; el: Elements } | null; // planned orbit right after the node
  path: Patch[]; // and on from there
  err: string | null; // why it can't be flown
  begun: boolean;
  lit?: number; // since when
  ver: number; // counts edits: an answer to an older question is not used
  fresh: boolean; // still to be worked out, so it can't have been missed
  keep: boolean; // its numbers are just worked out (or saved): only its path is wanted
}
/** The burns planned, in order. The first is the one to fly next. */
export let queue: ManeuverNode[] = [];
export const setQueue = (v: typeof queue) => (queue = v);
/** Counts burns added and taken away. */
export let queueVer = 0;
export const setQueueVer = (v: typeof queueVer) => (queueVer = v);
/** The one shown and edited (the first, unless another is picked). */
export let pickedId = 0;
export const setPickedId = (v: typeof pickedId) => {
  pickedId = v;
  letGo = false;
};
/** A click elsewhere in the map let go of it: it has no handles there until it is picked or changed again. The panel keeps it. */
export let letGo = false;
export const letGoOfBurn = () => {
  letGo = true;
};
/** The panel offers a new burn. */
export let adding = false;
export const setAdding = (v: typeof adding) => (adding = v);
export let patches: Patch[] = [];
export const setPatches = (v: typeof patches) => (patches = v);
export let planned: Patch[] = [];
export const setPlanned = (v: typeof planned) => (planned = v);
export let target: number | null = null;
export const setTarget = (v: typeof target) => (target = v);
/** Or another ship, by id: one or the other. */
export let targetShip: string | null = null;
export const setTargetShip = (v: typeof targetShip) => (targetShip = v);
/** The part of it aimed at: a docking port or a pod (null: the ship). */
export let targetPart: number | null = null;
export const setTargetPart = (v: typeof targetPart) => (targetPart = v);
/** Closest approach to the target on the current and on the planned path (null: none close). */
export let caCur: Approach | null = null;
export const setCaCur = (v: typeof caCur) => (caCur = v);
export let caPlan: Approach | null = null;
export const setCaPlan = (v: typeof caPlan) => (caPlan = v);

/**
 * Whether the ship can land where its path comes down (src/sim/landing.ts), and where it would after the picked burn. Null:
 * it doesn't come down, or it is a plane or a rover, which nothing judges yet. Worked out in the predict worker, twice a second at most.
 */
export let verdict: Landing | null = null;
export const setVerdict = (v: typeof verdict) => (verdict = v);
export let verdictPlan: Landing | null = null;
export const setVerdictPlan = (v: typeof verdictPlan) => (verdictPlan = v);
/** Z / X: full or cut, ramped quickly (~⅓ s end to end) rather than stepped. */
export let throttleTarget: number | null = null;
export const setThrottleTarget = (v: typeof throttleTarget) =>
  (throttleTarget = v);
export let mapMode = false;
export const setMapMode = (v: typeof mapMode) => (mapMode = v);
export let mapTween = false;
export const setMapTween = (v: typeof mapTween) => (mapTween = v);
export let mapFocus = 0;
export const setMapFocus = (v: typeof mapFocus) => (mapFocus = v);
/** Map home view: centred on the ground under the vessel (Tab: its body, then the other bodies, then back). */
export let mapHome = true;
export const setMapHome = (v: typeof mapHome) => (mapHome = v);
/** Map home: the centre sits between the ground under the vessel (0) and the vessel (1, the default); Cmd+wheel slides it. */
export let mapLift = 0;
export const setMapLift = (v: typeof mapLift) => (mapLift = v);
/** Eases the view angles to a frame's default after a frame change (cancelled by a drag). */
/** How hard it can touch down and how far it can lean: as the verdict has it, or as the ship is now. Worked out again each second. */
export let stands!: { safe: number; most: number; key: string };
export const setStands = (v: typeof stands) => (stands = v);
/**
 * Auto burn: points the vessel at the burn a minute ahead, drops time warp just before, then burns
 * at full throttle from half the burn time before the node (so the burn is centred on it), easing
 * the throttle off over the last second's worth of Δv and cutting at zero (or if it starts to
 * overshoot). Then the node is done: deleted, SAS back to holding attitude.
 */
export let autoExec = false;
export const setAutoExec = (v: typeof autoExec) => (autoExec = v);
/** dryT: since when (s) it has been burning with nothing to burn; staged: when (s) it last fired a stage, which number that was, whether that has gone, and the warp (an index) to go back to after it; eased: the warp the burn had before it came down for the end of a stage, and what it came down to; by: when (s) it gives up on turning to the burn (null: it points there); told: the player knows that its engine gives nothing. */
export let autoBurn: {
  minDv: number;
  lit: boolean;
  dryT: number | null;
  staged: { t: number; from: number; gone: boolean; warp: number } | null;
  eased: { from: number; to: number } | null;
  by: number | null;
  told: boolean;
} | null = null;
export const setAutoBurn = (v: typeof autoBurn) => (autoBurn = v);
/** to: the spot it lands on, in the turning world's frame. on: it leaves, or has left. up: it has been off the ground since. again: how often its landing has been planned for how it really coasts. */
export let hopping: {
  key: string;
  from: string;
  name: string;
  to: Vec3;
  f: Suborbital | null;
  why: string;
  on: boolean;
  up: boolean;
  again: number;
  asked: number;
  /** The flight (simGen) it is of. */ gen: number;
} | null = null;
export const setHopping = (v: typeof hopping) => (hopping = v);
/** Who the player is controlling outside; null: the ship. */
export let evaId: string | null = null;
export const setEvaId = (v: typeof evaId) => (evaId = v);
/** The controls as the ship last had them from the player (or the autopilot); null: take them as they are. */
export let taken: ControlInput | null = null;
export const setTaken = (v: typeof taken) => (taken = v);
export let showTrajectory!: boolean; // off unless chosen
export const setShowTrajectory = (v: typeof showTrajectory) =>
  (showTrajectory = v);

export let store!: WorldStore; // the ?start= shortcuts fly in a world that is never kept
export const setStore = (v: typeof store) => (store = v);
/** The world is open: what happens from here on is news. */
export let started = false;
export const setStarted = (v: typeof started) => (started = v);
/** The builder's Infra tab is open (openInfra). */
export let infraOn = false;
export const setInfraOn = (v: typeof infraOn) => (infraOn = v);

/** One change of ship at a time: what comes while another is under way is dropped. */
export let changing = false;
export const setChanging = (v: typeof changing) => (changing = v);
/** Docked or undocked from the cockpit: back into it as soon as the new ship is there. */
export let stayInside = false;
export const setStayInside = (v: typeof stayInside) => (stayInside = v);
/**
 * The map needs a flight to look out from. Here that is the craft in the builder, standing on the pad with the
 * clock stopped: it isn't in the world, and is gone when the map closes.
 */
export let browsing = false;
export const setBrowsing = (v: typeof browsing) => (browsing = v);
export let held = false;
export const setHeld = (v: typeof held) => (held = v);
export let autoDock: string | null = null;
export const setAutoDock = (v: typeof autoDock) => (autoDock = v);
/** The one whose orbit the map shows. */
export let pickedShip: string | null = null;
export const setPickedShip = (v: typeof pickedShip) => (pickedShip = v);
/** The agency chosen in the map's target list. */
export let targetAgency: string | null = null;
export const setTargetAgency = (v: typeof targetAgency) => (targetAgency = v);

export let scene!: THREE.Scene<THREE.Object3DEventMap>;
export const setScene = (v: typeof scene) => (scene = v);
export let wreck!: Wrecks;
export const setWreck = (v: typeof wreck) => (wreck = v);
/** The ships nobody is flying. */
export let fleet!: Fleet<Idle>;
export const setFleet = (v: typeof fleet) => (fleet = v);
/** What two ships meeting looks and sounds like (render/clash.ts). */
export let sparks!: Sparks;
export const setSparks = (v: typeof sparks) => (sparks = v);
/** How hard the view is still shaking from the last of it. */
export let jolt = 0;
export const setJolt = (v: typeof jolt) => (jolt = v);
export let debris!: Debris;
export const setDebris = (v: typeof debris) => (debris = v);
/** Other agencies one to one (further down: calling them, and meeting). */

/** World position → render-relative (the render origin moves with the camera focus each frame). */
export let renderFocus: Vec3 = [0, 0, 0];
/** The time the frame is drawn at, s (the sim's, as the view goes by it). */
export let renderT = 0;
export const setRenderFocus = (v: typeof renderFocus, t = renderT) => {
  renderFocus = v;
  renderT = t;
};
export let partMenu!: PartMenu;
export const setPartMenu = (v: typeof partMenu) => (partMenu = v);
/** Everyone else there (nobody, in a world of this browser's own). */
export let others!: Others;
export const setOthers = (v: typeof others) => (others = v);
export let live!: LiveWorld;
export const setLive = (v: typeof live) => (live = v);
/** What has to be earned here, if anything (world.rules.earn). */
export let earning!: Earning;
export const setEarning = (v: typeof earning) => (earning = v);
/** Orbit is the flight's own to tell (checkOrbit); reaching or leaving a body, landing and meeting another ship are seen from here. */
export const markWatch = {
  gen: -1,
  flew: false,
  still: 0,
  near: new Set<string>(),
  body: -1,
  /** A try at coming down may be marked, and the highest since the last. */
  armed: false,
  peak: 0,
  /** It has been on the ground since it last took off. */
  down: false,
};
export let deeds!: DeedWatch;
export const setDeeds = (v: typeof deeds) => (deeds = v);

/** Talking to them (further down, too). A call that comes while the game still loads doesn't ring. */
/** How far from its pad a ship can stand and still be at a base, m. (Whoever founds one lands before there is a pad.) */
export const BY_BASE = 3000;

export const control: ControlInput = {
  pitch: 0,
  yaw: 0,
  roll: 0,
  throttle: 0,
  sas: "stability",
  targetDir: null,
  hold: null,
};
/** Altitude hold's climb rate, m/s, as set in the box beside the SAS button. */
export let holdRate = 0;
export const setHoldRate = (v: typeof holdRate) => (holdRate = v);
/** The cockpit's SINK key: altitude hold and Detranslate, let down slower as the ground nears. Any other order ends it. */
export let sinking = false;
export const setSinking = (v: typeof sinking) => (sinking = v);
/** Which solar system this is: some things stand elsewhere in another. The online one has a name of its own. */
export let solarSystem = "home";
export const setSolarSystem = (v: typeof solarSystem) => (solarSystem = v);

// Came here with viewMenus.ts
export let canvas!: HTMLCanvasElement;
export const setCanvas = (v: typeof canvas) => (canvas = v);
export let camera!: THREE.PerspectiveCamera;
export const setCamera = (v: typeof camera) => (camera = v);
export let pad!: THREE.Group<THREE.Object3DEventMap>;
export const setPad = (v: typeof pad) => (pad = v);
export let cockpit!: Cockpit;
export const setCockpit = (v: typeof cockpit) => (cockpit = v);
export let crewView!: CrewView;
export const setCrewView = (v: typeof crewView) => (crewView = v);
export let othersFleet!: Fleet<Other>;
export const setOthersFleet = (v: typeof othersFleet) => (othersFleet = v);
export let beltsOn!: boolean;
export const setBeltsOn = (v: typeof beltsOn) => (beltsOn = v);
export let overlayOn!: boolean;
export const setOverlayOn = (v: typeof overlayOn) => (overlayOn = v);
/** Tanks whose menus are open: they stay open side by side, to pump propellant from one to another. */
export let tankMenus: { menu: PartMenu; part: number }[] = [];
export const setTankMenus = (v: typeof tankMenus) => (tankMenus = v);
export let opening!: FirstPlay | undefined;
export const setOpening = (v: typeof opening) => (opening = v);
export let chosen!: { tab: PartTab; tick(): void };
export const setChosen = (v: typeof chosen) => (chosen = v);
export let radiation!: RadiationWatch;
export const setRadiation = (v: typeof radiation) => (radiation = v);
export let notebook!: NotebookPanel;
export const setNotebook = (v: typeof notebook) => (notebook = v);
/** The map was opened from the ship picker, for a new launch site: there it goes back to. */
export let toPicker = false;
export const setToPicker = (v: typeof toPicker) => (toPicker = v);
export let welder!: Welder;
export const setWelder = (v: typeof welder) => (welder = v);
/** Waiting for a tap on the globe, for a new site. */
export let placing = false;
export const setPlacingNow = (v: typeof placing) => (placing = v);

// Came here with viewState.ts
export let nodeEl!: HTMLElement;
export const setNodeEl = (v: typeof nodeEl) => (nodeEl = v);
export let chase!: ChaseCamera;
export const setChase = (v: typeof chase) => (chase = v);
export let float!: Float;
export const setFloat = (v: typeof float) => (float = v);
export let cutScenes!: Scenes;
export const setCutScenes = (v: typeof cutScenes) => (cutScenes = v);
export let shots!: {
  director: Director;
  frame(dt: number): void;
  caught: (joint: THREE.Vector3, axis: THREE.Vector3) => void;
  /** A shot asked for by a mod or an agent: null if it is on, else why not. */
  ask: (shot: AskedShot, by: string) => string | null;
};
export const setShots = (v: typeof shots) => (shots = v);

// Came here with targeting.ts
// Trajectory lines: a small pool, refilled ~10× a second.
export const LINE_PTS = 512;
export let lines!: Ribbon[];
export const setLines = (v: typeof lines) => (lines = v);
export const CURRENT_COLORS = [0x4fd1ff, 0xd38cff, 0x7fe0ff];
/** "burn", "transfer" or a mod's (tabId). */
export let nodeTab = "burn";
export const setNodeTab = (v: typeof nodeTab) => (nodeTab = v);
export let menu!: Menu;
export const setMenuNow = (v: typeof menu) => (menu = v);

// Came here with framePose.ts
export let vrButton!: (HTMLButtonElement & { id: string }) | null;
export const setVrButton = (v: typeof vrButton) => (vrButton = v);
export let vr!: VrView | null;
export const setVr = (v: typeof vr) => (vr = v);
/** The builder in the headset (editor/vrBuilder.ts): there whenever the page's would be. */
export let vrBuilder: VrBuilder | null = null;
export const setVrBuilder = (v: typeof vrBuilder) => (vrBuilder = v);
export let flare!: LensFlare;
export const setFlare = (v: typeof flare) => (flare = v);
export let bigPad!: THREE.Group<THREE.Object3DEventMap>;
export const setBigPad = (v: typeof bigPad) => (bigPad = v);
export let padWreck!: PadWreck;
export const setPadWreck = (v: typeof padWreck) => (padWreck = v);
export let padSpot!: THREE.Group<THREE.Object3DEventMap>;
export const setPadSpot = (v: typeof padSpot) => (padSpot = v);
/** Leaves out of the picture what is behind something large. */
export let hidden!: Hidden;
export const setHidden = (v: typeof hidden) => (hidden = v);
export let baseView!: BaseView;
export const setBaseView = (v: typeof baseView) => (baseView = v);
export let sparePads!: SparePads;
export const setSparePads = (v: typeof sparePads) => (sparePads = v);
export let padFx!: PadFx;
export const setPadFx = (v: typeof padFx) => (padFx = v);
export let padGearT!: number;
export const setPadGearT = (v: typeof padGearT) => (padGearT = v);
export let sunDir!: THREE.Vector3;
export const setSunDir = (v: typeof sunDir) => (sunDir = v);
export let shipLines!: Ribbon[];
export const setShipLines = (v: typeof shipLines) => (shipLines = v);
export let belts!: Belts;
export const setBelts = (v: typeof belts) => (belts = v);
export let pluginLines!: MapLines;
export const setPluginLines = (v: typeof pluginLines) => (pluginLines = v);
export let overlayBall!: OverlayBall;
export const setOverlayBall = (v: typeof overlayBall) => (overlayBall = v);
/** Plugins' pictures over planets in the map: shown unless switched off in a planet's menu. */
export let overlayNote = "";
export const setOverlayNote = (v: typeof overlayNote) => (overlayNote = v);
export let suns!: Suns;
export const setSuns = (v: typeof suns) => (suns = v);
export let evaShown = new Map<string, Shown>();
export const setEvaShown = (v: typeof evaShown) => (evaShown = v);
export let baseHost!: BaseHost;
export const setBaseHost = (v: typeof baseHost) => (baseHost = v);
export let infra!: InfraTab;
export const setInfra = (v: typeof infra) => (infra = v);
export const usedMarkers = new Set<string>();
export let editor!: Editor;
export const setEditor = (v: typeof editor) => (editor = v);

// Came here with nodePanel.ts
export let markersEl!: HTMLElement;
export const setMarkersEl = (v: typeof markersEl) => (markersEl = v);
export let nodeSummary: string | null = null;
export const setNodeSummary = (v: typeof nodeSummary) => (nodeSummary = v);
/** How full the maneuver panel's bar is, 0..1, for the pill too. */
export let burnLevel = 0;
export const setBurnLevel = (v: typeof burnLevel) => (burnLevel = v);

// Came here with partMenus.ts
export let magnets!: { readonly on: boolean; flip(): void };
export const setMagnets = (v: typeof magnets) => (magnets = v);
export let gentle!: { readonly on: boolean; flip(): void };
export const setGentle = (v: typeof gentle) => (gentle = v);
/** The flight (simGen) that was told to load and hasn't answered yet: until then the base still seems to have it. */
export let loading = -1;
export const setLoading = (v: typeof loading) => (loading = v);

// Came here with evaControls.ts
/** How fast the player's hands take them up a ladder, m/s. */
export let handClimb = 0;
export const setHandClimb = (v: typeof handClimb) => (handClimb = v);
export let terrains!: Map<number, QuadTerrain>;
export const setTerrains = (v: typeof terrains) => (terrains = v);
export let footmarks!: Footmarks;
export const setFootmarks = (v: typeof footmarks) => (footmarks = v);
export const keys = new Set<string>();
export let pod!: PodStance | null;
export const setPod = (v: typeof pod) => (pod = v);
/** The controls as the sim was last told them (null: not yet). */
export let lastInput: ControlInput | null = null;
export const setLastInput = (v: typeof lastInput) => (lastInput = v);

// Came here with cockpitControls.ts
export let navball!: Navball;
export const setNavball = (v: typeof navball) => (navball = v);
export let surfaceRefNow = true;
export const setSurfaceRefNow = (v: typeof surfaceRefNow) =>
  (surfaceRefNow = v);
/** Set by the cockpit's BRAKE key, until it is pressed again, B is, there is nothing to brake with, or nobody looks from the cockpit. */
export let brakeSet = false;
export const setBrakeSet = (v: typeof brakeSet) => (brakeSet = v);

// Came here with cockpitReadouts.ts
export let splashes!: Splashes;
export const setSplashes = (v: typeof splashes) => (splashes = v);
export let stagePuff!: StagePuff;
export const setStagePuff = (v: typeof stagePuff) => (stagePuff = v);
export let fuelAtLaunch = 0;
export const setFuelAtLaunch = (v: typeof fuelAtLaunch) => (fuelAtLaunch = v);

// Came here with cabin.ts
/** On foot at the pad: it stands round the booth, and goes as far as the ship's hatch. */
export let walk: PadWalk | null = null;
export const setWalk = (v: typeof walk) => (walk = v);
export let mobileUI!: MobileUI;
export const setMobileUI = (v: typeof mobileUI) => (mobileUI = v);
export let baseFov!: number;
export const setBaseFov = (v: typeof baseFov) => (baseFov = v);

// Came here with docking.ts
export let idleRun!: ((
  r: Pick<IdleRun, "craft" | "save" | "settle" | "pass">,
) => Promise<IdleDone>) & { renew: () => void };
export const setIdleRun = (v: typeof idleRun) => (idleRun = v);

// Came here with welding.ts
// Stage events that detach something, waiting for the snapshot that has them applied (the event
// arrives with that snapshot; a jump in stageIdx alone can be a reset, e.g. starting in orbit).
export let sepEvents: { stage: number; save?: FlightSave }[] = [];
export const setSepEvents = (v: typeof sepEvents) => (sepEvents = v);
/** Pieces of a dropped stage still to be made ships, one a frame (frameShips.ts). */
export let dropping: ((ves: VesselPose | null) => void)[] = [];
export const setDropping = (v: typeof dropping) => (dropping = v);

// Came here with ownShips.ts
export const news: string[] = [];

// Came here with jobs.ts
export let msgEl!: HTMLElement;
export const setMsgEl = (v: typeof msgEl) => (msgEl = v);

// Came here with switching.ts
/** A ship is taking the place of the one on the pad, with the player standing by: the picture stays, and no arrival is flown. */
export let swapping = false;
export const setSwapping = (v: typeof swapping) => (swapping = v);
export let startAt!: StartAt;
export const setStartAt = (v: typeof startAt) => (startAt = v);
/** A plane that has only just been put on its wheels: plane mode comes on by itself. */
export let wheelsUp = false;
export const setWheelsUp = (v: typeof wheelsUp) => (wheelsUp = v);

// Came here with builderMap.ts
/** Map camera on its way to the whole-orbit view; a drag takes it back. */
export let orbitView: {
  az: number;
  el: number;
  dist: number;
  t: number;
  /** A place on the ground of the body in focus, not an orbit round it. */ ground?: true;
} | null = null;
export const setOrbitView = (v: typeof orbitView) => (orbitView = v);
export let programPanel!: ProgramPanel;
export const setProgramPanel = (v: typeof programPanel) => (programPanel = v);

// Came here with controls.ts
export let renderer!: THREE.WebGPURenderer;
export const setRenderer = (v: typeof renderer) => (renderer = v);
/** The sticks walk, rather than fly: until the ship has been launched, from inside or (launchedHere) from the booth. */
export let onFoot = false;
export const setOnFoot = (v: typeof onFoot) => (onFoot = v);
/**
 * Steer by dragging on the navball, as if rolling the ball itself: drag it down and it rolls the
 * sky down into view (the nose pitches up), drag it left and the nose swings right. The ship starts
 * turning at once, and after release goes on to where you left it (steerTo). Let go where you
 * started and nothing moves.
 */
export let navQ0: Quat | null = null;
export const setNavQ0 = (v: typeof navQ0) => (navQ0 = v);
export let wheel!: ShipWheel;
export const setWheel = (v: typeof wheel) => (wheel = v);

// Came here with gameMenu.ts
export let sky!: Sky;
export const setSky = (v: typeof sky) => (sky = v);
export let navCluster!: NavCluster;
export const setNavCluster = (v: typeof navCluster) => (navCluster = v);
export let environment!: EnvironmentPanel;
export const setEnvironment = (v: typeof environment) => (environment = v);
export let actions!: ActionBar;
export const setActions = (v: typeof actions) => (actions = v);
export let staging!: StagingPanel;
export const setStaging = (v: typeof staging) => (staging = v);
/** Settings from the title screen's gear: the menu without resume or navigation, above the splash. */
export let titleMenu = false;
export const setTitleMenu = (v: typeof titleMenu) => (titleMenu = v);
/** The same for the pause menu, where only what is pressed or set can change the picture behind it. */
export let menuAwake = 0;
export const setMenuAwake = (v: typeof menuAwake) => (menuAwake = v);

// Came here with keyboard.ts
/** The map in the headset (app/vrMapRoom.ts), a place of its own while the flight goes on. */
export let vrMap: VrMapRoom | null = null;
export const setVrMap = (v: typeof vrMap) => (vrMap = v);
export let sun!: THREE.DirectionalLight;
export const setSun = (v: typeof sun) => (sun = v);

// Came here with frameShips.ts
export let dust!: Dust;
export const setDust = (v: typeof dust) => (dust = v);
export let winchCable!: CableView;
export const setWinchCable = (v: typeof winchCable) => (winchCable = v);
export let smoke!: SmokeTrail;
export const setSmoke = (v: typeof smoke) => (smoke = v);
export let bubbles!: Bubbles;
export const setBubbles = (v: typeof bubbles) => (bubbles = v);
export let clashes: Clash[] = [];
export const setClashes = (v: typeof clashes) => (clashes = v);
export let solid!: Solid;
export const setSolid = (v: typeof solid) => (solid = v);
export let stageWreck!: Wreck;
export const setStageWreck = (v: typeof stageWreck) => (stageWreck = v);
export let SHADOW_LAYERS!: number;
export const setSHADOW_LAYERS = (v: typeof SHADOW_LAYERS) =>
  (SHADOW_LAYERS = v);
export let beltGlow!: BeltGlow;
export const setBeltGlow = (v: typeof beltGlow) => (beltGlow = v);
export let venting!: Venting;
export const setVenting = (v: typeof venting) => (venting = v);
export let leakSpray!: LeakSpray;
export const setLeakSpray = (v: typeof leakSpray) => (leakSpray = v);
/**
 * Fly a craft: rebuild its view and restart the sim with it, at the start of a flight or from a saved moment.
 * made: the craft compiled, with whoever is aboard.
 */
/** The target as the sim was last told, as text. */
/** The target as the sim was last told it (undefined: not yet). */
export let sentTarget: Extract<ToSim, { type: "target" }>["at"] | undefined;
export const setSentTarget = (v: typeof sentTarget) => (sentTarget = v);

// Came here with frameView.ts
/** In VR, where ships are chosen and boarded: round the player at the pad, until the one there has left. */
export let desk: PadBooth | null = null;
export const setDesk = (v: typeof desk) => (desk = v);
export let field!: VrField;
export const setField = (v: typeof field) => (field = v);
export let launchedHere = false;
export const setLaunchedHere = (v: typeof launchedHere) => (launchedHere = v);
export let wearer!: Wearer;
export const setWearer = (v: typeof wearer) => (wearer = v);
export let wear!: (
  dt: number,
  who: CrewMember | undefined,
  how: "stand" | "hang",
  speed?: number,
  trail?: Trailing,
  jet?: PackPush | null,
  also?: (w: Worn) => void,
) => void;
export const setWear = (v: typeof wear) => (wear = v);
export let backdrop!: Backdrop;
export const setBackdrop = (v: typeof backdrop) => (backdrop = v);
export let homeGround!: QuadTerrain;
export const setHomeGround = (v: typeof homeGround) => (homeGround = v);
export let gasGiants!: Map<number, GasGiant>;
export const setGasGiants = (v: typeof gasGiants) => (gasGiants = v);
export let nearOcean!: NearOcean;
export const setNearOcean = (v: typeof nearOcean) => (nearOcean = v);
export let rings!: Rings;
export const setRings = (v: typeof rings) => (rings = v);
export let auroras!: Auroras;
export const setAuroras = (v: typeof auroras) => (auroras = v);
export let distant!: DistantBodies;
export const setDistant = (v: typeof distant) => (distant = v);
export let cityLayer!: Cities;
export const setCityLayer = (v: typeof cityLayer) => (cityLayer = v);
export let skyLight!: THREE.HemisphereLight;
export const setSkyLight = (v: typeof skyLight) => (skyLight = v);
export let vrSky: VrSky | null = null;
export const setVrSky = (v: typeof vrSky) => (vrSky = v);
export let skyBodyId!: number;
export const setSkyBodyId = (v: typeof skyBodyId) => (skyBodyId = v);
export let snowfall!: Snowfall;
export const setSnowfall = (v: typeof snowfall) => (snowfall = v);
export let adrift!: Adrift;
export const setAdrift = (v: typeof adrift) => (adrift = v);
export let shorebirds!: Shorebirds;
export const setShorebirds = (v: typeof shorebirds) => (shorebirds = v);
export let soarers!: Soarers;
export const setSoarers = (v: typeof soarers) => (soarers = v);
export let airSpecks!: Specks;
export const setAirSpecks = (v: typeof airSpecks) => (airSpecks = v);
export let bodyOrbits!: BodyOrbits;
export const setBodyOrbits = (v: typeof bodyOrbits) => (bodyOrbits = v);
export let loadScreen!: HTMLDivElement;
export const setLoadScreen = (v: typeof loadScreen) => (loadScreen = v);
export let boot!: BootWait;
export const setBoot = (v: typeof boot) => (boot = v);
export let lastFrameTime!: number;
export const setLastFrameTime = (v: typeof lastFrameTime) =>
  (lastFrameTime = v);

// Came here with frameHud.ts
export let starArrows!: StarArrows;
export const setStarArrows = (v: typeof starArrows) => (starArrows = v);
export let speedRef: "surface" | "orbit" | "target" = "surface";
export const setSpeedRef = (v: typeof speedRef) => (speedRef = v);

// Came here with worldNow.ts
/** By the number each was asked with. failed: why it couldn't be saved. */
export let saveWaiting!: Map<
  number,
  (s: FlightSave | null, failed?: string) => void
>;
export const setSaveWaiting = (v: typeof saveWaiting) => (saveWaiting = v);
