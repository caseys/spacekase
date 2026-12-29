import { extras } from "./extras";
import { Rim } from "./heldGlow";
import { tint, untint } from "./partTint";
import { StageLink } from "./stageLink";
import { gear } from "./gearPref";
import { columned, columnWidth, pictured, sheetRoom } from "../ui/column";
import { EdColumn } from "./edColumn";
import type { SpotsNow } from "../ui/spots";
import { asBuilt, lumpsOf } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import * as THREE from "three/webgpu";
import { placeOf } from "../app/screens";
import { audio } from "../audio/engine";
import { pass } from "three/tsl";
import { seesCasts } from "../render/merge";
import { PadGear } from "../render/padGear";
import { towerPlan } from "../sim/tower";
import {
  add,
  conj,
  qAxisAngle,
  qRotate,
  rotY,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { hung, moved as movedBy, partQ, type Move } from "../vessel/dock";
import {
  PartDef,
  engineIn,
  facing,
  nodeOf,
  partDef,
  renamed,
  usual,
} from "../vessel/catalog";
import { FILL, baseId } from "../vessel/versions";
import { matchTanks } from "../vessel/match";
import { hangarEnv } from "../modules/env";
import {
  modulePose,
  moduleStates,
  runAction,
  sameGroup,
  tickModules,
  moduleAbout,
} from "../modules";
import { onModels, poseModel, usingModels } from "../render/models";
import { paintFits, paintsFor, wornBy } from "../render/paints";
import {
  AttachNode,
  Craft,
  CraftPart,
  autoStage,
  byOf,
  cantFly,
  cloneCraft,
  asDesign,
  compactStages,
  compile,
  missingParts,
  nextId,
  isNamed,
  seatRadius,
  usualBy,
  padTurn,
} from "../vessel/craft";
import { EXAMPLES } from "../vessel/stock";
import { planeFacts, type PlaneFacts } from "../vessel/plane";
import { uiHooks } from "../plugins/ui";
import { readLast, saidNews } from "../gate/page";
import { applyDrop } from "../vessel/staging";
import { FIRST_SITE } from "../ui/worlds";
import { StageDrag } from "../ui/stageList";
import {
  PartMenu,
  bindIcon,
  crewHead,
  detailsHead,
  holdFolds,
  menuRows,
  type MenuRow,
} from "../ui/partMenu";
import { freeObjects } from "../render/free";
import { calmLights, twinkles } from "../render/decor";
import {
  buildFairing,
  buildShroud,
  onAccent,
  seatPack,
} from "../render/partmesh";
import { plain } from "../render/vivid";
import { smoothedOnly } from "../render/sky";
import { ShadowNode } from "../render/crewShadow";
import { CrewTab } from "./crewTab";
import { AutoTab } from "./autoTab";
import { Bent } from "./bent";
import { CargoTab } from "./cargoTab";
import { installed } from "../plugins/manifests";
import { onSwitches } from "../plugins/choices";
import { clearThumbs } from "./thumbs";
import { changedLines } from "./partChanged";
import { info } from "../ui/info";
import { ArrowTurn, dragged, forField, forView } from "../ui/keys";
import { actionOf, type ActionId } from "../ui/bindings";
import type { Earning } from "../world/earning";
import { saveFromBuilder } from "./designs";
import { fmtT } from "./figures";
import { monoIn } from "../config";
import { dressed } from "./dressed";
import { keepWhere } from "./where";
import { chrome } from "./chrome";
import { thrustDir, tilted, worldAt } from "./turns";
import { SYMS, symLabel } from "./symmetry";
import { Gizmo } from "./gizmo";
import { ShipPanel } from "./shipPanel";
import { PartRows } from "./partRows";
import { Palette } from "./palette";
import { Placing } from "./placement";
import { Poses, type Held, type Pose } from "./poses";
import { showPointName } from "./pointRings";
import { DrainShow } from "./drainShow";
import { BalanceShow } from "./balanceShow";
import { signLayers, signal } from "../render/vivid";
import { pointTurn, symOnPoints, turnBy } from "./pointSym";
import { Hands, type Bench } from "./bench";
import { GapStep } from "./gap";

const LS_CURRENT = "spacerace.current.v1";
/** How often the hangar is drawn while nothing happens, ms: in case something changed unnoticed, and with lights that twinkle. */
const IDLE_MS = 1000;
const TWINKLE_MS = 200;
/** The design being worked on, kept as it changes. Nobody clicked this: with no room it is left, and saving the design says so. */
const keepCurrent = (c: Craft) => {
  try {
    localStorage.setItem(LS_CURRENT, JSON.stringify(c));
  } catch {
    /* full */
  }
};
// For now every visit starts with Pathfinder I (to orbit and back), on every device: coming in by the title resets
// the craft in work. Not when the page is loaded again at one of its screens (app/screens.ts). Saved designs stay under Open.
const KEEP = "spacerace.keep";
try {
  if (sessionStorage.getItem(KEEP) || placeOf(location.hash)?.screen) {
    sessionStorage.removeItem(KEEP); // (or after reloadKeeping())
  } else localStorage.setItem(LS_CURRENT, JSON.stringify(EXAMPLES[0]));
} catch {
  /* private mode */
}
/** Load the page again (at url) with the craft in work still there. */
export function reloadKeeping(url: string) {
  try {
    sessionStorage.setItem(KEEP, "1");
  } catch {
    /* private mode */
  }
  if (url === location.href) location.reload();
  else location.href = url;
}
/** Mods that this craft has parts from. */
const modsOf = (ids: string[]) =>
  new Set(ids.map((id) => id.split(".")[0]).filter((id) => installed.has(id)));
export function modsInUse(): Set<string> {
  try {
    const c = JSON.parse(localStorage.getItem(LS_CURRENT) ?? "") as Craft;
    return modsOf(
      [...c.parts, ...(c.loose ?? []).flatMap((l) => l.parts)].map(
        (p) => p.part,
      ),
    );
  } catch {
    return new Set();
  }
}
/** The stack rests this far above the pad floor (m), so a joint can be seen with the floor behind it. */
const STACK_GAP = 0.3;
const HOLD_MS = 350; // touch: press-and-hold on a part before it lifts off
const MOUSE_HOLD_MS = 175; // the same with a mouse

export function loadCurrentCraft(): Craft {
  try {
    const c = JSON.parse(localStorage.getItem(LS_CURRENT) ?? "") as Craft;
    if (c && Array.isArray(c.parts) && !missingParts(c).length)
      return renamed(c);
  } catch {
    /* fall through */
  }
  return cloneCraft(EXAMPLES[0]);
}
const GRIDS = [0.05, 0.1, 0.25, 0.5, 1, 2];
/**
 * The builder: the hangar, the part palette, and every way a design is changed.
 *
 * What is true, and what is drawn from it:
 *  - `craft` is the design. rebuild() throws away what the scene shows of it and builds that again from `craft`,
 *    redraws the stage list, and keeps the design in localStorage (LS_CURRENT). So a change is always: pushUndo(),
 *    change `craft`, autoStage() if parts came or went, rebuild(). Without rebuild() it is neither seen nor kept;
 *    without pushUndo() it can't be undone.
 *  - Undo and redo are the whole craft as JSON, as it was before each change.
 *  - `craft.parts` are in craft space: +Y up the stack; a part is turned by `rot` about Y, then pitch, then roll
 *    (Euler 'YXZ'). The scene shows the craft raised by `lift`, so that its lowest point stands on the floor: scene y
 *    is craft y + lift. `craft.loose`, the parts set down beside the rocket, is measured from the floor.
 *  - `lying` (a plane on its belly) turns only the camera and the room. The craft's own axes stay.
 *
 * The part in hand:
 *  - `held`: a part with what hangs on it, each relative to the first. pickUp() takes it out of `craft`, so while
 *    something is held the craft lacks it, and the undo taken at the pick-up is what puts it back.
 *  - `spot.placement`: where it would go if let go now. spot.updatePlacement() works it out as the pointer moves,
 *    and spot.drawGhost() shows it. commit() puts it on, setDown() leaves it beside the rocket, dropHeld() throws it away.
 *  - `carry`: it was lifted by press-and-hold, and endCarry() decides where it goes when the pointer is let go.
 *  - `sel` and `handles.gdrag`: the parts selected on the craft, and a drag of their gizmo in progress.
 *
 * Pieces with state of their own, each told what it needs of the builder by its Host: the handles (gizmo.ts), the
 * spot and ghost of the part in hand (placement.ts, poses.ts), the ship panel (shipPanel.ts), the part menu's rows
 * (partRows.ts), the palette (palette.ts) and its Crew, Cargo and Auto tabs, and a headset's hands (bench.ts).
 *
 * main.ts drives it: show() and hide() as the game goes between builder and flight, frame() once an animation frame
 * while the builder is up, load() and launchNow().
 */
export class Editor {
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(40, 1, 0.1, 3000);
  private craftGroup = new THREE.Group();
  /** The rim on the part the pointer is on. */
  private rims = new Rim();
  private com: THREE.Mesh;
  private craft: Craft = loadCurrentCraft();
  /** The ship on the screen, as it is now. */
  get shown(): Craft {
    return this.craft;
  }
  private held: Held[] | null = null;
  /** A part is in hand (Escape drops it rather than opening the menu). */
  get holding() {
    return !!this.held || this.sel.size > 0;
  }
  private looseGroup = new THREE.Group();
  /** The palette picture that stands for the part in hand while the pointer is over a panel. */
  private icon = document.createElement("img");
  /** From the pointer (on the drag plane) to the origin of the part in hand, so a lifted part stays where it was grabbed. Null: centred. */
  private grip: THREE.Vector3 | null = null;
  private lastFrame = 0;
  private sym = 1;
  private symMirror: boolean | "x" = false;
  /** The ship is shown lying on its belly, as a plane stands: only the view and the room turn, the craft's own axes stay. */
  private lying = false;
  private readonly room = new THREE.Group();
  /** The ship and what belongs to it: where it is in the room, and how large, is only ever changed in a headset. */
  private readonly model = new THREE.Group();
  private plane: PlaneFacts | null = null;
  private showLift = false;
  /** The marks of mass and lift as they were set before it lay down, where both are shown. */
  private marksWere: [boolean, boolean] = [false, false];
  private liftMark: THREE.Mesh;
  private dryMark: THREE.Mesh;
  private sel = new Set<number>();
  /** Where the engines of a chosen stage or engine draw their fuel (drainShow.ts). */
  private readonly balance = new BalanceShow(
    this.model,
    this.craftGroup,
    () => this.craft,
  );
  private readonly drain = new DrainShow(
    this.model,
    this.craftGroup,
    () => this.craft,
    () => this.sel,
  );
  /** Which handles a selected part shows. */
  private mode: "off" | "move" | "rotate" = "off";
  private snapOn = true;
  /** What parts turn by, degrees: with the keys, the handles and round a hull. */
  private angle = 15;
  private get angleStep() {
    return (this.angle * Math.PI) / 180;
  }
  private multiOn = false;
  private showCom = false;
  private showCot = false;
  /** A part lifted off the craft by press-and-hold, in hand until the pointer is let go. before: the craft to put back. */
  private carry: {
    ptr: number;
    x: number;
    y: number;
    moved: boolean;
    before: string;
    sel: number[];
    id: number;
    sym: [number, boolean | "x"];
    copy?: boolean;
  } | null = null;
  private cotMark = new THREE.Group();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private active = false;
  private lift = 0;
  private padGear = new PadGear();
  /** Posed from the right-click menu, to look at; a launch always starts with the arms swung back. */
  private armsAway = true;
  private lastPose = 0;
  private az = Math.PI + 0.7; // the hatch side, the tower behind
  private el = 0.18;
  private readonly arrows = new ArrowTurn();
  private readonly arrowsHeld = new Set<string>();
  private dist = 35;
  private ty = 8;
  private mouse = new THREE.Vector2();
  private ray = new THREE.Raycaster();
  private ui: HTMLDivElement;
  private q = <T extends Element>(s: string) => this.ui.querySelector<T>(s)!;

  private readonly handles = new Gizmo({
    craft: () => this.craft,
    setCraft: (c) => (this.craft = c),
    sel: () => this.sel,
    mode: () => this.mode,
    snapOn: () => this.snapOn,
    lift: () => this.lift,
    cam: this.cam,
    mouse: this.mouse,
    ray: this.ray,
    craftGroup: this.craftGroup,
    snapV: (v) => this.snapV(v),
    snapA: (a) => this.snapA(a),
    siblings: (p) => this.siblings(p),
    subtree: (id) => this.subtree(id),
    frameOf: (p) => this.frameOf(p),
    autoStage: () => this.autoStage(),
    keepUndo: (s) => this.keepUndo(s),
    rebuild: () => this.rebuild(),
    readout: (m) => this.readout(m),
    toast: (m) => this.toast(m),
  });
  private readonly poses: Poses = new Poses({
    craft: () => this.craft,
    held: () => this.held,
    sym: () => this.sym,
    symMirror: () => this.symMirror,
    siblings: (p) => this.siblings(p),
  });
  private readonly spot: Placing = new Placing({
    poses: this.poses,
    craft: () => this.craft,
    held: () => this.held,
    carry: () => this.carry,
    grip: () => this.grip,
    hand: () => this.hands.hand,
    near: () => this.hands.near,
    ui: () => this.ui,
    lift: () => this.lift,
    lying: () => this.lying,
    round: () => this.round,
    el: () => this.el,
    snapOn: () => this.snapOn,
    angleStep: () => this.angleStep,
    sym: () => this.sym,
    cam: this.cam,
    mouse: this.mouse,
    craftGroup: this.craftGroup,
    snapV: (v) => this.snapV(v),
    snapA: (a) => this.snapA(a),
    siblings: (p) => this.siblings(p),
    canSwap: (p, d) => this.canSwap(p, d),
    swapPos: (p, id) => this.swapPos(p, id),
    hitPart: (f) => this.hitPart(f),
    dragPoint: () => this.dragPoint(),
    buzz: (ms) => this.hands.buzz(ms),
    discard: (g) => this.discard(g),
    wake: () => this.wake(),
  });
  private readonly ship: ShipPanel = new ShipPanel({
    craft: () => this.craft,
    ui: () => this.ui,
    earning: () => this.earning,
    lying: () => this.lying,
    plane: () => this.plane,
    drain: this.drain,
    pushUndo: () => this.pushUndo(),
    rebuild: () => this.rebuild(),
    setTheme: (id) => this.rows.setTheme(id),
    repaint: () => this.palette.refillThumbs(),
  });
  private readonly rows: PartRows = new PartRows({
    craft: () => this.craft,
    craftGroup: this.craftGroup,
    shroudable: () => this.ship.shroudable,
    siblings: (p) => this.siblings(p),
    subtree: (id) => this.subtree(id),
    holds: (p, d) => this.holds(p, d),
    swapPart: (p, id) => this.swapPart(p, id),
    moduleAct: (...a) => this.moduleAct(...a),
    tint: (g, hex) => this.tint(g, hex),
    pushUndo: () => this.pushUndo(),
    rebuild: () => this.rebuild(),
    drawStages: () => this.ship.drawStages(),
    limited: () => {
      if (this.balance.on) this.balanced();
    },
    toast: (m) => this.toast(m),
    keepCurrent,
  });
  private readonly palette: Palette = new Palette({
    ui: () => this.ui,
    active: () => this.active,
    held: () => this.held,
    compOpen: () => this.compOpen,
    earning: () => this.earning,
    icon: this.icon,
    mouse: this.mouse,
    spot: this.spot,
    click: (multi) => this.click(multi),
    closeComponents: () => this.closeComponents(),
    dropHeld: () => this.dropHeld(),
    grab: (d) => this.grab(d),
    handIcon: (x, y) => this.handIcon(x, y),
    overPanel: (x, y) => this.overPanel(x, y),
    overTrash: (x, y) => this.overTrash(x, y),
    showInfo: (d) => this.showInfo(d),
  });
  private readonly hands: Hands = new Hands({
    scene: this.scene,
    room: this.room,
    model: this.model,
    craftGroup: this.craftGroup,
    looseGroup: this.looseGroup,
    poses: this.poses,
    spot: this.spot,
    ship: this.ship,
    rows: this.rows,
    palette: this.palette,
    tools: this.benchTools(),
    balance: (id) => {
      const p = this.craft.parts.find((q) => q.id === id);
      const adds = p ? this.balance.lines(p) : [];
      return adds.length ? adds : [this.balance.says()].filter(Boolean);
    },
    auto: () => this.autoTab.rules,
    earning: () => this.earning,
    craft: () => this.craft,
    shows: () => ({
      sym: symLabel({ n: this.sym, mirror: this.symMirror }),
      snap: this.snapOn,
      angle: this.angle,
      mass: this.showCom,
      lift: this.showLift,
      thrust: this.showCot,
      rcs: this.balance.on,
      lying: this.lying,
      site: this.siteName,
    }),
    name: (text) => {
      this.craft.name = text || "Untitled";
      this.q<HTMLInputElement>(".ed-name").value = this.craft.name;
      keepCurrent(this.craft);
    },
    held: () => this.held,
    setHeld: (h) => (this.held = h),
    carry: () => this.carry,
    grip: () => this.grip,
    setGrip: (g) => (this.grip = g),
    select: (id) => {
      this.sel = new Set(id === null ? [] : [id]);
      if (id === null) this.mode = "off";
    },
    lift: () => this.lift,
    snapOn: () => this.snapOn,
    angleStep: () => this.angleStep,
    snapA: (a) => this.snapA(a),
    siblings: (p) => this.siblings(p),
    paintRow: (ps) => this.paintRow(ps),
    grab: (d) => this.grab(d),
    copyPart: (p) => this.copyPart(p),
    liftPart: (...a) => this.liftPart(...a),
    liftLoose: (...a) => this.liftLoose(...a),
    turnBy: (q) => this.turnBy(q),
    turnHeld: (axis) => this.turnHeld(axis),
    commit: () => this.commit(),
    putBack: () => this.putBack(),
    setDown: () => this.setDown(),
    clearHeld: () => this.clearHeld(),
    dropHeld: () => this.dropHeld(),
    deleteSel: () => this.deleteSel(),
    change: (f) => this.change(f),
    pushUndo: () => this.pushUndo(),
    dropUndo: () => this.undoStack.pop(),
    autoStage: () => this.autoStage(),
    rebuild: () => this.rebuild(),
    modelsCame: () => {
      const came = this.modelsCame;
      this.modelsCame = false;
      return came;
    },
    pose: () => {
      this.pose();
      this.lastFrame = performance.now();
    },
    lay: () => this.lay(this.lying),
  });
  /** One gap to fill, and nothing else to be done here (gap.ts). */
  readonly gap = new GapStep({
    ui: () => this.ui,
    model: this.model,
    lift: () => this.lift,
    load: (c) => this.load(c),
    offer: (parts) => this.palette.offer(parts),
    alone: (on) => this.column.alone(on),
    wake: () => this.wake(),
  });
  /** Parts of a mod added while the game runs (plugins/live.ts): in the list from now on. */
  addParts(all: PartDef[]) {
    this.palette.addParts(all);
  }
  private pipeline: THREE.RenderPipeline | null = null;
  private hangarPass: ReturnType<typeof pass> | null = null;
  constructor(
    private renderer: THREE.WebGPURenderer,
    private canvas: HTMLCanvasElement,
    private onLaunch: (c: Craft, chosen: boolean) => void,
    private onOpen: (name: string) => void,
  ) {
    // Hangar: dark floor, soft key light with shadows, a reflective environment for the metals.
    this.scene.background = new THREE.Color(0x0e131b);
    const key = new THREE.DirectionalLight(0xfff1e0, 2.6);
    key.position.set(-30, 60, -25);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, {
      left: -30,
      right: 30,
      top: 60,
      bottom: -10,
      near: 1,
      far: 200,
    });
    key.shadow.bias = -0.0005;
    seesCasts(key);
    Object.assign(key.shadow, { shadowNode: new ShadowNode(key) });
    const rim = new THREE.DirectionalLight(0x8fb4ff, 0.8);
    rim.position.set(40, 20, 30);
    this.room.add(
      key,
      key.target,
      rim,
      rim.target,
      new THREE.HemisphereLight(0xb9ccff, 0x2a2622, 0.6),
    );
    try {
      this.scene.environment = this.makeEnv();
    } catch {
      /* lights alone */
    }

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(120, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: 0x2c3036,
        roughness: 0.85,
        metalness: 0.1,
      }),
    );
    floor.receiveShadow = true;
    const grid = new THREE.GridHelper(120, 60, 0x46505e, 0x343b45);
    grid.position.y = 0.01;
    this.com = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 20, 12),
      signal(
        new THREE.MeshBasicMaterial({
          color: 0xffd23a,
          depthTest: false,
          transparent: true,
        }),
      ),
    );
    this.com.renderOrder = 10;
    const ball = (r: number, color: number) => {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(r, 20, 12),
        signal(
          new THREE.MeshBasicMaterial({
            color,
            depthTest: false,
            transparent: true,
          }),
        ),
      );
      m.renderOrder = 10;
      m.visible = false;
      return m;
    };
    this.liftMark = ball(0.24, 0xff6ad5);
    this.dryMark = ball(0.15, 0xffefb0);
    this.room.add(floor, grid);
    this.buildCotMark();
    this.padGear.group.rotation.y = -Math.PI / 2; // the ship stands to the tower as it will on the pad
    this.model.add(
      this.liftMark,
      this.dryMark,
      this.craftGroup,
      this.looseGroup,
      this.spot.ghost,
      this.spot.dots,
      this.com,
      this.padGear.group,
      this.handles.gizmo,
      this.cotMark,
    );
    this.scene.add(this.room, this.model);

    this.ui = document.createElement("div");
    this.ui.id = "editor";
    this.ui.innerHTML = chrome();
    document.body.appendChild(this.ui);
    this.column = this.makeColumn();
    this.bindUi();
    this.bindInput();
    // Whatever the player does may change the view. (Capture: some of it is stopped on the way.)
    const doings =
      "pointerdown pointermove pointerup pointercancel wheel keydown keyup input change click drop resize focus";
    for (const ev of doings.split(" "))
      addEventListener(ev, () => this.wake(), { capture: true, passive: true });
    onAccent(() => this.wake());
    const parts = () =>
      [
        ...this.craft.parts,
        ...(this.craft.loose ?? []).flatMap((l) => l.parts),
        ...(this.held ?? []),
      ].map((p) => p.part);
    usingModels(() => (this.active ? parts() : []));
    onModels((came) => {
      if (parts().some((id) => came.has(baseId(id)))) this.modelsCame = true;
    });
    this.lay(!!planeFacts(compile(this.craft))?.wheels);
  }

  // ---- The column at the left (edColumn.ts) ------------------------------------------------
  readonly column: EdColumn;
  private makeColumn() {
    const marks = () =>
      [
        this.showCom && "mass",
        this.showLift && "lift",
        this.showCot && "thrust",
        this.drain.on && "fuel",
      ].filter(Boolean);
    return new EdColumn(
      {
        ui: this.ui,
        craft: () => this.craft,
        menu: () => this.onSettings(),
        launch: () => this.launchNow(true),
        homeless: () => (this.homeless ? FIRST_SITE : null),
        outside: (on) => {
          if (on) this.dropHeld();
          this.outside(on);
        },
        opened: () => this.drawOpen(),
        figures: () => {
          const { facts } = this.ship;
          return {
            tools: `${this.sym === 1 ? "1×" : symLabel({ n: this.sym, mirror: this.symMirror })} · ${this.angle}°`,
            picked: this.sel.size || this.tower ? this.selInfo().title : null,
            mass: facts ? `${(facts.mass / 1000).toFixed(1)} t` : "",
            dv: `${Math.round(this.ship.total).toLocaleString("en")} m/s`,
            warn: facts?.warn ?? "",
            marks: marks().join(", "),
          };
        },
      },
      {
        crew: this.crewTab.root,
        cargo: this.cargoTab.root,
        auto: this.autoTab.root,
      },
    );
  }
  /** What is only drawn while it is open. */
  private drawOpen() {
    if (this.ui.classList.contains("crew-tab")) this.crewTab.draw();
    this.cargoTab.draw();
    this.autoTab.draw();
  }

  // ---- Selection ---------------------------------------------------------------------------
  /** The thrusters' limits set to turn the ship as little as can be: one step to undo. */
  private balanceThrusters() {
    if (this.balance.apply(() => this.pushUndo())) this.rebuild();
  }
  /** The thrusters' overlay anew (balanceShow.ts), and what it has to say under the view. */
  private balanced() {
    this.balance.show(this.lift);
    const said = this.q<HTMLElement>(".ed-legend .rcs");
    said.textContent = this.balance.says();
    said.hidden = !said.textContent;
  }
  /** Center of thrust: cyan ball with an arrow along the net thrust. */
  private buildCotMark() {
    const cm = signal(
      new THREE.MeshBasicMaterial({
        color: 0x35e0ff,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      }),
    );
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 12), cm);
    const arrow = new THREE.Group();
    arrow.name = "arrow";
    arrow.add(
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.07, 0.07, 2.2).translate(0, 1.2, 0),
        cm,
      ),
      new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 0.7).translate(0, 2.65, 0),
        cm,
      ),
    );
    for (const o of [dot, ...arrow.children]) o.renderOrder = 10;
    this.cotMark.add(dot, arrow);
    this.cotMark.visible = false;
  }

  private snapStep() {
    const t = this.dist / 60;
    return GRIDS.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
  }
  private snapV(v: number) {
    if (!this.snapOn) return v;
    const g = this.snapStep();
    return Math.round(v / g) * g;
  }
  private snapA(a: number) {
    return this.snapOn ? Math.round(a / this.angleStep) * this.angleStep : a;
  }
  private syncSel() {
    this.wake();
    for (const id of [...this.sel])
      if (!this.craft.parts.some((p) => p.id === id)) this.sel.delete(id);
    // The selected parts in cyan, and their symmetry copies (they move, turn and delete along with them) fainter.
    const copies = new Set(
      this.craft.parts
        .filter((p) => this.sel.has(p.id))
        .flatMap((p) => this.siblings(p))
        .map((p) => p.id),
    );
    for (const o of this.craftGroup.children) {
      untint(o);
      const id = o.userData.pid;
      if (this.sel.has(id)) tint(o, 1);
      else if (copies.has(id)) tint(o, 0.4);
    }
    if (this.sel.size) this.tower = false;
    this.drain.show();
    this.ship.drawStageMark();
    this.ship.link?.mark();
    this.drawInfo();
    this.ui
      .querySelectorAll("[data-mode]")
      .forEach((b) =>
        b.classList.toggle("on", (b as HTMLElement).dataset.mode === this.mode),
      );
    this.ui
      .querySelectorAll<HTMLElement>("[data-act=ang]")
      .forEach((b) =>
        b.classList.toggle("on", Number(b.dataset.deg) === this.angle),
      );
    this.q<HTMLButtonElement>("[data-act=snap]").classList.toggle(
      "on",
      this.snapOn,
    );
    this.q<HTMLButtonElement>("[data-act=multi]").classList.toggle(
      "on",
      this.multiOn,
    );
    this.q<HTMLButtonElement>("[data-act=com]").classList.toggle(
      "on",
      this.showCom,
    );
    this.q<HTMLButtonElement>("[data-act=rcs]").classList.toggle(
      "on",
      this.balance.on,
    );
    this.q<HTMLButtonElement>("[data-act=balance]").hidden = !this.balance.on;
    this.q<HTMLButtonElement>("[data-act=col]").classList.toggle(
      "on",
      this.showLift,
    );
    this.q<HTMLButtonElement>("[data-act=lay]").classList.toggle(
      "on",
      this.lying,
    );
    this.q<HTMLButtonElement>("[data-act=gear]").classList.toggle(
      "on",
      gear.shown,
    );
    this.q<HTMLButtonElement>("[data-act=cot]").classList.toggle(
      "on",
      this.showCot,
    );
    this.q<HTMLElement>(".ed-legend .cm").parentElement!.hidden = !this.showCom;
    this.q<HTMLElement>(".ed-legend .cd").parentElement!.hidden =
      !this.dryMark.visible;
    this.q<HTMLElement>(".ed-legend .cl").parentElement!.hidden =
      !this.liftMark.visible;
    this.q<HTMLElement>(".ed-legend .ct").parentElement!.hidden = !this.showCot;
    this.q<HTMLButtonElement>("[data-act=fuel]").classList.toggle(
      "on",
      this.drain.on,
    );
    this.column.draw();
  }
  private select(id: number | null, multi: boolean) {
    if (id === null) {
      if (!multi) this.sel.clear();
    } else if (multi) {
      if (this.sel.has(id)) this.sel.delete(id);
      else this.sel.add(id);
    } else this.sel = new Set([id]);
    // Nothing of the rocket there: the tower behind it, if that's what was pressed.
    this.tower =
      id === null && !this.sel.size && this.padGear.hit(this.ray.ray);
    this.syncSel();
  }
  /** Default staging, as plugins may change it. */
  private autoStage() {
    const c = this.craft;
    uiHooks.emit("autoStageFor", { craft: c });
    const set = readLast("auto_stage");
    if (!set) return autoStage(c);
    for (const p of c.parts) p.stage = set.stages[p.id] ?? -1;
    compactStages(c);
  }
  private deleteSel() {
    const gone = new Set(
      this.craft.parts
        .filter((p) => this.sel.has(p.id))
        .flatMap((p) => this.siblings(p))
        .flatMap((p) => this.subtree(p.id))
        .map((p) => p.id),
    );
    if (!gone.size) return;
    this.pushUndo();
    this.craft.parts = this.craft.parts.filter((p) => !gone.has(p.id));
    this.sel.clear();
    this.autoStage();
    this.rebuild();
  }
  private readout(m: string) {
    clearTimeout(this.toastTimer);
    this.q<HTMLDivElement>(".ed-tip").textContent = m;
  }
  // ---- The keys, as a ship is flown: W S tip, A D lean, Q E turn; J L, I K and U O nudge --------------------------
  /** The craft's axes as they are seen now: the nearest to the right, up and away from the camera. */
  private seenAxes() {
    const up: Vec3 = this.lying ? [0, 0, -1] : [0, 1, 0];
    const e = this.cam.matrixWorld.elements;
    const flat = this.lying
      ? ([e[0], e[1], 0] as const)
      : ([e[0], 0, e[2]] as const);
    const i = flat.reduce(
      (best, v, k) => (Math.abs(v) > Math.abs(flat[best]) ? k : best),
      0,
    );
    const right: Vec3 = [0, 0, 0];
    right[i] = Math.sign(flat[i]) || 1;
    const ahead: Vec3 = [
      up[1] * right[2] - up[2] * right[1],
      up[2] * right[0] - up[0] * right[2],
      up[0] * right[1] - up[1] * right[0],
    ];
    return { up, right, ahead };
  }
  /** Turn or nudge what is in hand, or what is selected, one step. False: it isn't a key for that, or there is nothing to move. */
  private keyMove(id: ActionId | null): boolean {
    if (!this.held && !this.sel.size) return false;
    const { up, right, ahead } = this.seenAxes();
    const back = (v: Vec3) => scale(v, -1);
    const turns: Partial<Record<ActionId, Vec3>> = {
      turnLeft: up,
      turnRight: back(up),
      tiltFront: right,
      tiltBack: back(right),
      tiltRight: ahead,
      tiltLeft: back(ahead),
    };
    const nudges: Partial<Record<ActionId, Vec3>> = {
      moveRight: right,
      moveLeft: back(right),
      moveUp: up,
      moveDown: back(up),
      moveAway: ahead,
      moveNear: back(ahead),
    };
    if (!id) return false;
    const turn = turns[id];
    const axis = turn ?? nudges[id];
    if (!axis) return false;
    const step = turn
      ? this.angleStep
      : this.snapOn
        ? this.snapStep()
        : this.snapStep() / 5;
    if (this.held) {
      if (turn) this.turnHeld(axis);
      else this.nudgeHeld(scale(axis, step));
    } else {
      const i = axis.findIndex((v) => v !== 0);
      if (
        !this.handles.gizmoStart({ kind: turn ? "yaw" : "move", axis: i }, true)
      )
        return false;
      const before = this.undoStack.at(-1);
      this.handles.gizmoDrag(axis[i] * step);
      this.handles.gizmoEnd();
      // A run of presses is one step to undo.
      const now = performance.now();
      if (
        now - this.keyed.at < 1000 &&
        before !== undefined &&
        before === this.keyed.undo
      )
        this.undoStack.pop();
      this.keyed = { at: now, undo: this.undoStack.at(-1) };
    }
    audio.play("ed_tick", { bus: "ui" });
    return true;
  }
  private keyed: { at: number; undo?: string } = { at: -Infinity };
  /** What is in hand, so much further from the pointer; on the side of a hull, higher or lower on it. */
  private nudgeHeld(by: Vec3) {
    if (this.spot.side && by[1]) this.spot.side.y += by[1];
    else {
      this.grip ??= new THREE.Vector3(0, -partDef(this.held![0].part).h / 2, 0);
      this.grip.add(new THREE.Vector3(...by));
    }
    if (this.carry) this.carry.moved = true;
    this.spot.updatePlacement();
  }
  /** The turn is kept in the held parts themselves, in the axes of the place they go: round a hull it goes round with them. */
  private turnHeld(axis: Vec3) {
    const pose = this.spot.placement?.poses[0];
    const q = qAxisAngle(
      pose ? qRotate(conj(partQ(pose)), axis) : axis,
      this.angleStep,
    );
    this.turnBy(q);
    if (this.carry) this.carry.moved = true; // let go now, it stays turned
    this.spot.ghostCopies = 0;
    this.spot.updatePlacement();
  }
  private turnBy(q: Quat) {
    this.held = this.held!.map((h) => {
      const t = movedBy(
        { pos: h.rel, rot: h.rot, pitch: h.pitch, roll: h.roll },
        { q, p: [0, 0, 0] },
      );
      return {
        ...h,
        rel: t.pos,
        rot: t.rot,
        pitch: t.pitch ?? 0,
        roll: t.roll ?? 0,
      };
    });
  }

  private makeEnv() {
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x1a1f28);
    const panel = (c: number, w: number, h: number, pos: Vec3) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
      );
      m.position.set(...pos);
      m.lookAt(0, 0, 0);
      env.add(m);
    };
    panel(0xffffff, 6, 3, [0, 8, 0]);
    panel(0xd8e4ff, 4, 6, [8, 2, 3]);
    panel(0xffe8d0, 4, 6, [-7, 2, -5]);
    panel(0x3a4250, 30, 30, [0, -8, 0]);
    return new THREE.PMREMGenerator(this.renderer).fromScene(env, 0.04).texture;
  }

  // ---- Lifecycle ------------------------------------------------------------------
  /** The Infra tab: main.ts goes out to the launch site, or comes back in. */
  outside: (on: boolean) => void = () => {};
  get tabShown() {
    return this.ui.classList.contains("crew-tab")
      ? ("crew" as const)
      : ("parts" as const);
  }
  tab(pal: string) {
    this.ui.classList.toggle("infra-tab", pal === "infra");
    if (pal !== "infra") this.column.show(pal);
  }
  /** Outside: the builder's panel stays, with this in it, and the rest of the builder is put away. */
  showInfra(pane: HTMLElement, ...bars: HTMLElement[]) {
    if (!bars.every((b) => b.isConnected)) this.ui.append(...bars);
    this.ui.style.display = "";
    this.tab("infra");
    this.column.goOut(pane);
  }
  get root() {
    return this.ui;
  }
  say(m: string) {
    this.toast(m);
  }
  show() {
    if (this.ui.classList.contains("infra-tab")) this.tab("parts");
    this.active = true;
    calmLights(true);
    if (this.oldThumbs) this.palette.refillThumbs();
    this.oldThumbs = false;
    this.ui.style.display = "";
    this.rebuild();
    this.palette.drawLocks();
  }
  hide() {
    this.active = false;
    calmLights(false);
    this.grabbing(false);
    this.canvas.style.cursor = "";
    this.ui.style.display = "none";
    this.dropHeld();
    this.drain.clear();
    this.freeTargets();
  }

  /**
   * Give back the hangar's 4x MSAA targets (~230 MB on ultra) while flying; the next frame drawn here sizes them
   * back up. Not the key light's shadow map (32 MB): three keeps bindings to the old one and the hangar goes black.
   */
  private freeTargets() {
    this.hangarPass?.renderTarget.setSize(1, 1);
  }
  /** Empty a group for good, with everything the GPU holds for it. */
  private discard(g: THREE.Group) {
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    freeObjects(...g.children);
    g.clear();
  }

  // ---- In the hangar: the tower's arms, and parts that open and close ----------------------------------------------
  /** Swing the tower arms toward where the menu put them, and move the parts that open and close. */
  private pose() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastPose) / 1000);
    this.lastPose = now;
    this.padGear.update(this.padState(), dt);
    this.autoTab.step(dt);
    this.runModules(dt);
    this.bent.step(this.moving.size > 0);
  }
  private readonly bent = new Bent(
    () => this.craft,
    this.craftGroup,
    () => this.ui,
  );
  private padState() {
    return {
      seq: -1,
      held: false,
      deluge: false,
      vent: false,
      armsAway: this.armsAway,
    };
  }

  /** Parts opening and closing: pose them as their modules' states change. */
  private runModules(dt: number) {
    let settled = false;
    for (const p of this.craft.parts) {
      if (!p.mod) continue;
      const d = partDef(p.part);
      const g = this.craftGroup.children.find((c) => c.userData.pid === p.id);
      p.mod = moduleStates(d, p.mod) ?? undefined;
      if (!p.mod) continue;
      const was = JSON.stringify(p.mod);
      tickModules(d, p.mod, dt, () => this.envOf(p));
      if (JSON.stringify(p.mod) === was) {
        if (this.moving.delete(p.id) && this.sel.has(p.id)) settled = true;
        continue;
      }
      this.moving.add(p.id);
      if (g) poseModel(g, modulePose(d, p.mod));
    }
    if (settled) this.drawInfo(); // not while moving: a redraw under the pointer would lose the click
  }
  private moving = new Set<number>();
  /** What a module is told in the hangar (see src/modules/env.ts). */
  private envOf(p: CraftPart) {
    return hangarEnv(p.part, (s) => {
      audio.play(s, { bus: "ui" });
    });
  }
  // ---- What the part menu changes: module switches, versions, paint, colour ----------------------------------------
  private moduleAt = 0;
  private moduleWas = "";
  /** One module action on parts of one kind, with their symmetric copies and group. value: a slider's number or a choice's id. */
  private moduleAct(
    ps: CraftPart[],
    module: string,
    action: string,
    on: boolean,
    value?: number | string,
  ) {
    const what = `${ps[0].id} ${module} ${action}`;
    if (
      typeof value !== "number" ||
      what !== this.moduleWas ||
      performance.now() - this.moduleAt > 1000
    ) {
      this.pushUndo(); // one undo step for a drag
    }
    this.moduleAt = performance.now();
    this.moduleWas = what;
    this.runModule(ps, module, action, value ?? on);
  }
  private runModule(
    ps: CraftPart[],
    module: string,
    action: string,
    v: boolean | number | string,
  ) {
    const d = partDef(ps[0].part);
    const all = [
      ...new Set([
        ...ps.flatMap((p) => this.siblings(p)),
        ...this.craft.parts.filter((p) =>
          sameGroup(d, partDef(p.part), module),
        ),
      ]),
    ];
    runAction(
      all.map((p) => ({
        d: partDef(p.part),
        states: (p.mod = moduleStates(partDef(p.part), p.mod)!),
        env: this.envOf(p),
      })),
      module,
      action,
      v,
    );
    keepCurrent(this.craft);
    if (this.balance.on) this.balanced();
  }

  /** Show a beacon's colour on its lens. */
  private tint(g: THREE.Object3D, hex: string) {
    const l = g.getObjectByName("lightLens") as THREE.Mesh | undefined;
    if (l) (l.material as THREE.MeshBasicMaterial).color.set(hex);
  }

  // ---- The part menu itself, and the info panel --------------------------------------------------------------------
  /** Right-click (long-press on touch): select what is under the pointer, so its info and controls show. */
  private contextMenu() {
    if (this.gap.on) return;
    if (this.held) {
      audio.play("ed_drop", { bus: "ui" });
      this.dropHeld();
      return;
    }
    const hit = this.hitPart();
    if (hit) {
      if (!this.sel.has(hit.p.id)) this.select(hit.p.id, false);
    } // one of several selected: keep them all
    else this.select(null, false);
  }
  /** The launch tower is what is selected (clicked, with no part selected). */
  private tower = false;
  /** The fold defaults of what is selected, as they were when it was. */
  private heldFolds = { of: "", folds: new Map<string, boolean>() };
  /** What is selected, its controls and its numbers: in the palette's description box, and the phones' part panel. */
  private drawInfo() {
    const of = [...this.sel].join();
    if (of !== this.heldFolds.of) this.heldFolds = { of, folds: new Map() };
    const fill = (el: HTMLElement) => {
      const s = this.selInfo();
      const b = document.createElement("b");
      const top = document.createElement("div");
      const about = document.createElement("div");
      top.className = "tt";
      b.textContent = s.title;
      top.append(b);
      if (s.mass !== null) {
        const mass = document.createElement("span");
        mass.className = "pt-mass";
        mass.textContent = fmtT(s.mass);
        top.append(mass);
      }
      about.className = "about";
      about.innerHTML = s.text;
      const more = s.words.length ? info("part", s.title, s.words) : null;
      top.append(...bindIcon(s.rows, () => this.drawInfo()));
      if (more) top.append(more.button);
      el.replaceChildren(
        top,
        ...(more ? [more.box] : []),
        about,
        ...menuRows(holdFolds(s.rows, this.heldFolds.folds), () =>
          this.drawInfo(),
        ),
      );
    };
    const box = this.q<HTMLDivElement>(".pt-info");
    box.dataset.id = "";
    if (this.sel.size || this.tower) fill(box);
    this.drawComponents(this.column.components);
  }
  /** These parts' paint, as a setting: nothing when none fits them. */
  private paintRow(ps: CraftPart[]): MenuRow[] {
    const paints = paintsFor(
      ps.map((p) => partDef(p.part)),
      ps[0]?.paint,
    );
    if (!paints.length) return [];
    return [
      {
        kind: "choice",
        label: "Paint",
        // (parts painted apart: none is shown, so that picking any, Standard too, paints them all)
        value: ps.every((p) => p.paint === ps[0].paint)
          ? (paints.find((p) => p.id === ps[0].paint)?.id ?? "")
          : "mixed",
        options: [{ id: "", name: "Standard" }, ...paints],
        set: (id) => this.rows.setPaint(ps, id),
      },
    ];
  }
  private compScroll = 0;
  private compOpen = false;
  /** Nothing selected: a button that pops up the rocket's parts from the top down, one row per symmetry group, to select from. */
  private drawComponents(box: HTMLElement) {
    const btn = document.createElement("button");
    const list = document.createElement("div");
    list.className = "pc-list";
    const seen = new Set<number>();
    for (const p of [...this.craft.parts].sort((a, b) => b.pos[1] - a.pos[1])) {
      if (seen.has(p.id)) continue;
      const group = this.siblings(p);
      for (const q of group) seen.add(q.id);
      const b = document.createElement("button");
      b.textContent = `${partDef(p.part).name}${group.length > 1 ? ` ×${group.length}` : ""}`;
      b.title = b.textContent;
      b.onpointerenter = () => this.pressBox(p, false);
      b.onpointerleave = () => this.rim(null);
      b.onclick = () => {
        this.rim(null);
        this.compOpen = false;
        this.select(p.id, false);
      };
      list.append(b);
    }
    if (!seen.size) {
      const s = document.createElement("span");
      s.className = "dim";
      s.textContent = "No parts yet.";
      list.append(s);
    }
    list.onscroll = () => {
      this.compScroll = list.scrollTop;
    };
    btn.className = "pc-btn";
    btn.textContent = `Rocket components (${this.craft.parts.length})`;
    btn.setAttribute("aria-haspopup", "true");
    const open = (on: boolean) => {
      this.compOpen = on;
      list.hidden = !on;
      btn.setAttribute("aria-expanded", String(on));
      list.scrollTop = this.compScroll;
    };
    btn.onclick = () => open(!this.compOpen);
    box.replaceChildren(btn, list);
    open(this.compOpen);
  }
  private closeComponents() {
    this.compOpen = false;
    this.rim(null);
    const l = this.ui.querySelector<HTMLElement>(".pc-list");
    if (l) {
      l.hidden = true;
      l.previousElementSibling!.setAttribute("aria-expanded", "false");
    }
  }
  /** words: what goes behind the "i". mass: of all that is selected, kg, for the header. text: what goes right under it. */
  private selInfo(): {
    title: string;
    text: string;
    words: string[];
    mass: number | null;
    rows: MenuRow[];
  } {
    const ps = this.craft.parts.filter((p) => this.sel.has(p.id));
    const d = ps.length ? partDef(ps[0].part) : null;
    const same = ps.every((p) => p.part === ps[0].part);
    let title = "PART";
    let text = '<span class="dim">Select a part to see its controls.</span>';
    let rows: MenuRow[] = [];
    if (d) {
      title = same
        ? `${d.name}${ps.length > 1 ? ` ×${ps.length}` : ""}`
        : `${ps.length} parts`;
      text = same ? this.palette.partNeed(d) : "";
      rows = this.selRows(ps, same ? d : null);
    } else if (this.tower) {
      title = "Launch tower";
      text = "";
      rows = [
        {
          kind: "toggle",
          label: "Tower arms connected",
          on: !this.armsAway,
          act: () => {
            this.armsAway = !this.armsAway;
          },
        },
      ];
    }
    return {
      title,
      text,
      words:
        d && same
          ? [this.palette.partWords(d), ...changedLines(d)].filter(Boolean)
          : [],
      mass: d
        ? ps.reduce((m, p) => {
            const x = partDef(p.part);
            return m + x.mass + x.prop + monoIn(x);
          }, 0)
        : null,
      rows,
    };
  }

  /** The rows of the selected parts, in the panel's order. d: their kind, if they are all one. */
  private selRows(ps: CraftPart[], d: PartDef | null): MenuRow[] {
    // (what a module says of itself is among the facts under Details: not said a second time above)
    const said = d ? moduleAbout(d) : [];
    const own = this.rows
      .partRows(ps)
      .filter((r) => r.kind !== "info" || !said.includes(r.text));
    const last = (r: MenuRow) =>
      r.section === "details" || r.section === "buttons";
    const rows = own.filter((r) => !last(r));
    // (paint goes over a light's colour, which partRows puts last of all)
    const at = rows.findIndex((r) => r.section === "paint");
    rows.splice(
      at < 0 ? rows.length : at,
      0,
      ...this.paintRow(ps).map((r): MenuRow => ({ ...r, section: "paint" })),
    );
    // (with nothing else set up: a line, so paint isn't read as part of Size)
    const paint = rows.findIndex((r) => r.section === "paint");
    if (paint > 0 && rows[paint - 1].section === "size")
      rows.splice(paint, 0, { kind: "heading", text: "", section: "setup" });
    const { kind } = partDef(ps[0].part);
    const crew = this.crewTab.rowsOf(ps);
    if (crew.length)
      rows.push(
        crewHead(kind, crew.filter((r) => r.kind === "button").length),
        ...crew.map((r): MenuRow => ({ ...r, section: "crew" })),
      );
    // (a heading of its own goes over all of them, the facts too)
    const details = own.filter(
      (r) => r.section === "details" && r.kind !== "heading",
    );
    if (d) {
      const facts = this.palette.partFacts(d, !d.versions?.[FILL], ps.length);
      details.push({
        kind: "node",
        section: "details",
        key: facts,
        make: () => {
          const box = document.createElement("div");
          box.className = "pt-specs";
          box.innerHTML = facts;
          return box;
        },
      });
    }
    if (ps.length === 1)
      details.push(
        ...this.balance.lines(ps[0]).map((text): MenuRow => ({
          kind: "info",
          text,
          section: "details",
        })),
      );
    if (details.length) rows.push(detailsHead(kind), ...details);
    return rows.concat(own.filter((r) => r.section === "buttons"));
  }

  // ---- One frame ---------------------------------------------------------------------------------------------------
  /** Models have come for parts that stand here as plain shapes. */
  private modelsCame = false;
  /** Nothing in here moves by itself, so it is drawn while something is going on, and otherwise only now and then. */
  private awakeUntil = 0;
  private beat = IDLE_MS;
  /** Something changed: draw for a moment (long enough for a slide or the view to settle). */
  private wake() {
    this.awakeUntil = performance.now() + 500;
  }
  frame() {
    this.gap.tick();
    if (
      this.modelsCame ||
      this.moving.size ||
      this.padGear.swinging(this.padState())
    )
      this.wake();
    // (a little early is on time: frames don't fall exactly on the beat)
    if (
      performance.now() > this.awakeUntil &&
      performance.now() - this.lastFrame < this.beat - 8
    )
      return;
    if (this.modelsCame && !this.handles.gdrag) {
      this.modelsCame = false;
      this.rebuild();
      if (this.held) {
        this.spot.ghostCopies = 0;
        this.spot.drawGhost();
      }
    }
    this.pose();
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.held) this.spot.slide(dt);
    this.cam.aspect = innerWidth / innerHeight;
    this.aimClear(dt);
    if (this.arrows.step(this.arrowsHeld, dt)) {
      this.orbit(this.arrows.x, this.arrows.y);
      this.wake();
    }
    const h = Math.cos(this.el) * this.dist;
    const off: Vec3 = [
      h * Math.sin(this.az),
      Math.sin(this.el) * this.dist,
      h * Math.cos(this.az),
    ];
    if (this.lying) {
      this.cam.up.set(0, 0, -1);
      this.cam.position.set(off[0], this.ty + off[2], -off[1]);
    } else {
      this.cam.up.set(0, 1, 0);
      this.cam.position.set(off[0], this.ty + off[1], off[2]);
    }
    this.cam.lookAt(0, this.ty, 0);
    this.cam.updateMatrixWorld();
    this.drain.tick(this.cam);
    // The renderer has no MSAA of its own (flight does it per pass), so the hangar gets a 4× pass.
    if (!this.pipeline) {
      this.pipeline = new THREE.RenderPipeline(this.renderer);
      this.pipeline.outputColorTransform = false; // plain does it
      this.hangarPass = pass(this.scene, this.cam, {
        samples: 4,
        stencilBuffer: true,
      });
      this.hangarPass.setMRT(signLayers());
      // The signs are plain colors: 8 bits hold them, stored as sRGB so that the dark ones keep their steps.
      Object.assign(this.hangarPass.getTexture("sign"), {
        type: THREE.UnsignedByteType,
        colorSpace: THREE.SRGBColorSpace,
      });
      smoothedOnly(this.renderer, this.hangarPass.renderTarget, true);
      this.pipeline.outputNode = plain(this.hangarPass, this.renderer);
    }
    this.pipeline.render();
    this.beat = [this.craftGroup, this.looseGroup, this.spot.ghost].some(
      twinkles,
    )
      ? TWINKLE_MS
      : IDLE_MS;
    for (const m of [this.com, this.liftMark, this.dryMark]) {
      m.scale.setScalar(
        this.lying ? Math.max(0.35, Math.min(1, this.dist / 30)) : 1,
      ); // a plane is small beside a rocket
    }
    this.ui.classList.toggle("holding", !!this.held);
    this.column.hold(!!this.held);
    this.handles.show(!!this.held, this.dist);
  }

  // ---- The view: standing or lying, the room, and the middle of what a phone leaves clear --------------------------
  /** The side the camera is on, round the ship's axis (as az while it stands). */
  private get round() {
    return this.lying
      ? Math.atan2(this.cam.position.x, this.cam.position.z)
      : this.az;
  }
  /** While it lies: which way along the ship is right on the screen, 1 the nose. */
  private get noseRight() {
    return -Math.sin(this.az);
  }
  /** Lay the ship on its belly, or stand it up. Lying, side parts go on in left and right pairs. */
  private lay(on: boolean) {
    if (on !== this.lying) {
      this.lying = on;
      if (on) {
        this.az = -0.9;
        this.el = 0.35;
        this.marksWere = [this.showCom, this.showLift];
        this.showCom = this.showLift = true;
        this.setSym(2, "x");
      } else {
        this.az = Math.PI + 0.7;
        this.el = 0.18;
        [this.showCom, this.showLift] = this.marksWere;
        if (this.symMirror === "x") this.setSym(1);
      }
    }
    this.rebuild();
    this.fit();
  }
  /** The floor and the lamps under the ship as it stands or lies. */
  private placeRoom() {
    let low = 0;
    if (this.lying) {
      const b = new THREE.Box3().setFromObject(this.craftGroup);
      low = b.isEmpty() ? 1 : b.max.z;
    }
    this.room.rotation.x = this.lying ? -Math.PI / 2 : 0;
    this.room.position.set(0, this.lying ? 6 : 0, low);
  }

  /** The middle of the view is the middle of what the column or the sheet leaves clear, and all of it is in that. */
  private clear = { x: 0, y: 0, less: 1 };
  private aimClear(dt: number) {
    if (pictured()) {
      this.cam.clearViewOffset();
      return;
    }
    const { gap } = this;
    const room = gap.clear
      ? { up: gap.clear.off, less: 1 }
      : (sheetRoom() ?? { up: 0, less: 1 });
    const k = 1 - Math.exp(-dt * 12);
    const c = this.clear;
    c.y += (room.up - c.y) * k;
    c.less += (room.less - c.less) * k;
    c.x += (-(gap.on ? 0 : columnWidth()) / 2 - c.x) * k;
    if (Math.abs(c.y) > 0.5 || Math.abs(c.x) > 0.5 || c.less > 1.003) {
      this.cam.setViewOffset(
        innerWidth,
        innerHeight,
        (-(c.less - 1) * innerWidth) / 2 + c.x,
        (-(c.less - 1) * innerHeight) / 2 + c.y * c.less,
        innerWidth * c.less,
        innerHeight * c.less,
      );
    } else this.cam.clearViewOffset();
    this.cam.updateProjectionMatrix();
  }

  // ---- Craft edits ------------------------------------------------------------------
  private pushUndo() {
    this.keepUndo(JSON.stringify(this.craft));
  }
  private keepUndo(craft: string) {
    this.undoStack.push(craft);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }
  private undo() {
    this.moduleWas = "";
    const s = this.undoStack.pop();
    if (!s) return this.toast("Nothing to undo");
    // Undoing a pick-up just puts the part back: nothing to redo (the craft now lacks the held part).
    if (!this.held) this.redoStack.push(JSON.stringify(this.craft));
    this.clearHeld();
    this.craft = JSON.parse(s);
    this.rebuild();
  }
  private redo() {
    const s = this.redoStack.pop();
    if (!s) return this.toast("Nothing to redo");
    this.clearHeld();
    this.undoStack.push(JSON.stringify(this.craft));
    this.craft = JSON.parse(s);
    this.rebuild();
  }

  private subtree(id: number): CraftPart[] {
    const out: CraftPart[] = [];
    const walk = (i: number) => {
      const p = this.craft.parts.find((x) => x.id === i)!;
      out.push(p);
      for (const k of this.craft.parts.filter((x) => x.parent === i))
        walk(k.id);
    };
    walk(id);
    return out;
  }
  private siblings(p: CraftPart) {
    return p.sym ? this.craft.parts.filter((q) => q.sym === p.sym) : [p];
  }

  /** The turn p and what hangs on it are kept in while held: how p stands on the point it hangs by (null: only its yaw, as with anything upright). */
  private frameOf(p: CraftPart): Quat | null {
    const on =
      p.parent >= 0 && p.node !== "surface" && !p.docked
        ? this.craft.parts.find((q) => q.id === p.parent)
        : null;
    const x = on && nodeOf(partDef(on.part), p.node);
    const y = nodeOf(partDef(p.part), byOf(p));
    return on &&
      x &&
      y &&
      (tilted(on) || !facing(x) || facing(y) !== -facing(x))
      ? partQ(hung(on, x, y))
      : null;
  }
  // ---- In hand: picked up or copied, lifted by press-and-hold, set down, let go ------------------------------------
  /** p and what hangs on it, as the hand holds them. */
  private heldFrom(p: CraftPart): Held[] {
    const all = this.subtree(p.id);
    const f = this.frameOf(p);
    const idx = new Map(all.map((q, i) => [q.id, i]));
    const m: Move | null = f && {
      q: conj(f),
      p: scale(qRotate(conj(f), p.pos), -1),
    };
    return all.map((q) => {
      const r = m && movedBy(q, m);
      return {
        part: q.part,
        rel: r ? r.pos : rotY(sub(q.pos, p.pos), -p.rot),
        rot: r ? r.rot : q.rot - p.rot,
        pitch: (r ? r.pitch : q.pitch) ?? 0,
        roll: (r ? r.roll : q.roll) ?? 0,
        parent: q === p ? -1 : idx.get(q.parent)!,
        node: q.node,
        ...(q.by ? { by: q.by } : {}),
        ...extras(q),
      };
    });
  }

  /** Symmetry as this part has it: round a side, or round the points of one part. */
  private symOf(p: CraftPart, sibs: CraftPart[]) {
    if (sibs.length < 2) return;
    if (p.node === "surface") this.setSym(sibs.length, p.mirror ?? false);
    else if (p.parent >= 0 && sibs.every((s) => s.parent === p.parent)) {
      const on = this.craft.parts.find((q) => q.id === p.parent)!;
      this.setSym(...symOnPoints(p, partDef(on.part), sibs.length));
    }
  }
  /** A copy of p (with what hangs on it) in the hand, with p's symmetry. */
  private copyPart(p: CraftPart) {
    const held = this.heldFrom(p);
    const sibs = this.siblings(p);
    this.clearHeld();
    this.sel.clear();
    this.syncSel();
    this.symOf(p, sibs);
    this.held = held;
    audio.play("ed_pick", { bus: "ui" });
    this.spot.updatePlacement();
  }
  /** Option-drag: the copy comes along until the pointer is let go (a click without moving keeps it in hand). */
  private dragCopy(ptr: number, x: number, y: number, p: CraftPart) {
    const c = {
      ptr,
      x,
      y,
      moved: false,
      before: JSON.stringify(this.craft),
      sel: [...this.sel],
      id: p.id,
      sym: [this.sym, this.symMirror] as [number, boolean | "x"],
      copy: true,
    };
    this.pushUndo();
    this.copyPart(p);
    this.carry = c;
    this.grabbing(true);
  }
  private grabbing(on: boolean) {
    document.body.classList.toggle("ed-grabbing", on);
  }

  private pickUp(p: CraftPart) {
    audio.play("ed_pick", { bus: "ui" });
    this.pushUndo();
    this.held = this.heldFrom(p);
    const sibs = this.siblings(p);
    this.symOf(p, sibs);
    const gone = new Set(
      sibs.flatMap((s) => this.subtree(s.id)).map((q) => q.id),
    );
    this.craft.parts = this.craft.parts.filter((q) => !gone.has(q.id));
    this.autoStage();
    this.rebuild();
    this.spot.updatePlacement();
  }

  /** Press-and-hold on a part: lift it (and what hangs on it) into the hand until the pointer is let go. */
  private liftPart(ptr: number, x: number, y: number, p: CraftPart) {
    const c = {
      ptr,
      x,
      y,
      moved: false,
      before: JSON.stringify(this.craft),
      sel: [...this.sel],
      id: p.id,
      sym: [this.sym, this.symMirror] as [number, boolean | "x"],
    };
    this.sel.clear();
    const at = this.dragPoint();
    if (at)
      this.grip = new THREE.Vector3(
        ...sub(p.pos, this.poses.floatShift(this.heldFrom(p))),
      ).sub(at);
    this.carry = c;
    this.spot.snapKey = p.parent >= 0 ? `${p.parent}:${p.node}` : ""; // it is still in place: no click for that
    const t =
      p.node === "surface" && this.craft.parts.find((q) => q.id === p.parent);
    if (t) {
      // still on its side: settled, at the height it has
      const d = partDef(p.part);
      const far =
        (p.pos[0] - t.pos[0]) * Math.sin(this.round) +
          (p.pos[2] - t.pos[2]) * Math.cos(this.round) <
        0;
      this.spot.side = {
        t: t.id,
        y: p.pos[1] + (d.srfY ?? d.h / 2),
        ref: null,
        back: far,
        at: 0,
        free: false,
        moved: 0,
        last: 0,
      };
    }
    this.pickUp(p);
    if (p.parent >= 0) audio.play("ed_unsnap", { bus: "ui" }); // it comes off what it was on
    navigator.vibrate?.(12);
  }
  /** Take hold of a loose part. */
  private liftLoose(ptr: number, x: number, y: number, i: number) {
    const l = this.craft.loose![i];
    const c = {
      ptr,
      x,
      y,
      moved: false,
      before: JSON.stringify(this.craft),
      sel: [...this.sel],
      id: -1,
      sym: [this.sym, this.symMirror] as [number, boolean | "x"],
    };
    audio.play("ed_pick", { bus: "ui" });
    this.pushUndo();
    this.sel.clear();
    this.craft.loose!.splice(i, 1);
    this.rebuild();
    this.held = l.parts;
    this.carry = c;
    const at = this.dragPoint();
    if (at) {
      this.grip = new THREE.Vector3(
        ...sub(l.pos, this.poses.floatShift(l.parts)),
      ).sub(at);
      this.grip.y -= this.lift;
    }
    this.spot.updatePlacement();
  }
  /** Leave the part in hand where it is, clear of the rocket. (A carried one already has its undo step.) */
  private setDown() {
    const held = this.held!;
    if (!this.carry) this.pushUndo();
    // Measured from the floor (the rocket's own height off it changes as parts come and go), and not below it.
    const y = Math.max(
      this.spot.ghostAt.y + this.lift,
      -Math.min(...held.map((h) => h.rel[1])),
    );
    (this.craft.loose ??= []).push({
      parts: held,
      pos: [this.spot.ghostAt.x, y, this.spot.ghostAt.z],
    });
    const name = partDef(held[0].part).name;
    this.clearHeld();
    this.rebuild();
    this.toast(`${name}: set down, not part of the rocket yet`);
  }
  /** Let go of a carried part: the trash deletes it, a free node or side takes it, a panel sends it back, and anywhere else it stays put. */
  private endCarry(x: number, y: number) {
    const c = this.carry!;
    if (
      c.copy &&
      (!c.moved ||
        this.overTrash(x, y) ||
        (!this.spot.placement && this.overPanel(x, y)))
    ) {
      this.undoStack.pop(); // nothing was added
      this.carry = null;
      if (!c.moved) this.spot.updatePlacement();
      else {
        audio.play("ed_drop", { bus: "ui" });
        this.dropHeld();
      }
      this.ui.classList.remove("over-trash");
      return;
    }
    if (!c.moved) {
      this.putBack();
      // Held without moving: a click held long to the Auto tab, else show it in the part panel.
      const p = this.craft.parts.find((q) => q.id === c.id);
      if (p && !this.autoTab.pick(p)) {
        this.select(c.id, false);
      }
    } else if (this.overTrash(x, y)) {
      audio.play("ed_drop", { bus: "ui" });
      // One of several selected parts: they all go.
      if (c.sel.length > 1 && c.sel.includes(c.id)) {
        this.putBack();
        this.deleteSel();
      } else this.dropHeld();
    } else if (this.spot.placement) {
      audio.play("ed_attach", { bus: "ui" });
      this.commit();
      this.undoStack.pop(); // a move is one step to undo, not a lift and a drop
    } else {
      audio.play("ed_drop", { bus: "ui" });
      if (this.overPanel(x, y)) this.putBack();
      else this.setDown();
    }
  }
  private putBack() {
    const c = this.carry!;
    this.clearHeld();
    this.undoStack.pop();
    this.craft = JSON.parse(c.before);
    this.sel = new Set(c.sel);
    this.setSym(...c.sym);
    this.rebuild();
  }
  private overTrash(x: number, y: number) {
    const over = !!document.elementFromPoint(x, y)?.closest(".ed-trash");
    this.ui.classList.toggle("over-trash", over);
    return over;
  }

  private grab(def: PartDef) {
    this.clearHeld();
    this.held = [
      {
        part: def.id,
        rel: [0, 0, 0],
        rot: 0,
        pitch: 0,
        roll: 0,
        parent: -1,
        node: "top",
        ...(def.feed === "open" ? { feeds: true } : {}), // (a decoupler whose fuel switch starts open)
        ...(def.kind === "dock" ? { valve: true } : {}),
      },
    ];
    this.spot.updatePlacement();
  }

  // ---- One part in place of another --------------------------------------------------------------------------------
  /** The pose part `id` takes in place of p: the end (or side) p hangs by stays where it is. */
  private swapPos(p: CraftPart, id: string): Vec3 {
    const a = partDef(p.part);
    const b = partDef(id);
    if (p.node === "surface") {
      const d = b.srfR - a.srfR;
      return [
        p.pos[0] + Math.cos(p.rot) * d,
        p.pos[1] + (a.srfY ?? a.h / 2) - (b.srfY ?? b.h / 2),
        p.pos[2] - Math.sin(p.rot) * d,
      ];
    }
    return sub(p.pos, this.moveOf(p, a, b, byOf(p)));
  }
  /** How far a point is from the origin of b, more than it is from that of a, in craft space (zero where either lacks it). */
  private moveOf(p: CraftPart, a: PartDef, b: PartDef, node: AttachNode): Vec3 {
    const x = nodeOf(a, node);
    const y = nodeOf(b, node);
    return x && y
      ? tilted(p)
        ? qRotate(partQ(p), sub(y.at, x.at))
        : rotY(sub(y.at, x.at), p.rot)
      : [0, 0, 0];
  }
  /** Part `d` has what p is hung by, looking the same way, and every point something hangs on (which turns along if that point does). */
  private holds(p: CraftPart, d: PartDef) {
    const a = partDef(p.part);
    const same = (n: AttachNode) => {
      const x = nodeOf(a, n);
      const y = nodeOf(d, n);
      return (
        !!y &&
        (!x ||
          Math.hypot(
            x.dir[0] - y.dir[0],
            x.dir[1] - y.dir[1],
            x.dir[2] - y.dir[2],
          ) < 0.01)
      );
    };
    return (
      (p.parent < 0 || (byOf(p) === "surface" ? d.srf : same(byOf(p)))) &&
      this.craft.parts.every(
        (c) =>
          c.parent !== p.id ||
          (c.node === "surface" ? d.srfTarget : !!nodeOf(d, c.node)),
      )
    );
  }
  /** Same kind of part, and nothing hanging on a point the new one lacks. */
  private canSwap(p: CraftPart, d: PartDef) {
    const a = partDef(p.part);
    return a.kind === d.kind && usual(a) !== usual(d) && this.holds(p, d);
  }
  /** Put part `id` in p's place; whatever hangs on it moves with the point or the side it is on. */
  private swapPart(p: CraftPart, id: string) {
    const a = partDef(p.part);
    const b = partDef(id);
    const to = this.swapPos(p, id);
    const from = p.pos;
    const rad = (d: PartDef, f: number) => d.rBot + (d.rTop - d.rBot) * f;
    for (const k of this.craft.parts.filter((c) => c.parent === p.id)) {
      const kd = partDef(k.part);
      const by: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const turn = pointTurn({ ...p, pos: to }, a, b, k.node);
      if (k.node !== "surface") {
        const m = this.moveOf(p, a, b, k.node);
        by[0] += m[0];
        by[1] += m[1];
        by[2] += m[2];
      } else if (a.box && b.box) {
        // out or in along the face it is on
        const r = k.rot - p.rot;
        const onX = Math.abs(Math.cos(r)) >= Math.abs(Math.sin(r));
        const out = rotY([Math.cos(r), 0, -Math.sin(r)], p.rot);
        const d = b.box[onX ? 0 : 1] - a.box[onX ? 0 : 1];
        by[0] += out[0] * d;
        by[2] += out[2] * d;
      } else {
        // Keep its height on the rocket if the new part reaches there, and sit on the new skin.
        const y = k.pos[1] + (kd.srfY ?? kd.h / 2);
        const y2 = Math.max(
          to[1] + Math.min(0.2, b.h / 2),
          Math.min(to[1] + b.h - Math.min(0.2, b.h / 2), y),
        );
        const dx = k.pos[0] - from[0];
        const dz = k.pos[2] - from[2];
        const l = Math.hypot(dx, dz) || 1;
        const out =
          rad(b, (y2 - to[1]) / b.h) -
          rad(a, Math.max(0, Math.min(1, (y - from[1]) / a.h)));
        by[0] += (dx / l) * out;
        by[1] = y2 - y;
        by[2] += (dz / l) * out;
      }
      for (const q of this.subtree(k.id)) {
        q.pos = add(q.pos, by);
        turnBy(q, turn);
      }
    }
    p.part = id;
    if (!b.locker) delete p.inv; // nothing to hold it
    p.pos = to;
  }

  // ---- Putting it on: commit, symmetry after the fact, place -------------------------------------------------------
  private commit() {
    const pl = this.spot.placement;
    const held = this.held;
    if (!pl || !held) return;
    this.pushUndo();
    if (pl.replace) {
      for (const p of pl.replace) this.swapPart(p, held[0].part);
      this.clearHeld();
      this.rebuild();
      return;
    }
    const before = JSON.stringify(this.craft.parts);
    const ids = this.place(held, pl.node, pl.poses, pl.by);
    this.clearHeld();
    this.autoStage();
    this.rebuild();
    const p0 = pl.poses[0];
    this.lastAttach =
      p0.parent && (pl.node === "surface" || isNamed(pl.node))
        ? {
            before,
            after: JSON.stringify(this.craft.parts),
            ids,
            held,
            pos: p0.pos,
            rot: p0.rot,
            roll: p0.roll,
            parent: p0.parent.id,
            node: pl.node,
            by: pl.by,
          }
        : null;
  }
  /** The last attachment, while it is still the last thing done: choosing a symmetry then applies to it. */
  private lastAttach: {
    before: string;
    after: string;
    ids: Set<number>;
    held: Held[];
    pos: Vec3;
    rot: number;
    roll?: number;
    parent: number;
    node: AttachNode;
    by?: AttachNode;
  } | null = null;
  /** The symmetry was changed: redo the attachment just made with it. */
  private resymLast() {
    const l = this.lastAttach;
    if (
      !l ||
      this.held ||
      JSON.stringify(this.craft.parts) !== l.after ||
      [...this.sel].some((id) => !l.ids.has(id))
    ) {
      return;
    }
    const parts: CraftPart[] = JSON.parse(l.before);
    const t = parts.find((p) => p.id === l.parent)!;
    const side = l.node === "surface";
    if (
      side &&
      !partDef(t.part).box &&
      Math.hypot(t.pos[0], t.pos[2]) >= 0.01
    ) {
      return this.toast("Here symmetry follows the part it is attached to");
    }
    this.pushUndo();
    this.sel.clear();
    this.craft.parts = parts;
    this.held = l.held; // for where it goes on a point
    let poses: Pose[];
    try {
      poses = side
        ? this.poses.around(t, l.pos, l.rot, l.roll)
        : this.poses.stackPoses(t, l.node, l.by ?? usualBy(l.node));
    } finally {
      this.held = null;
    }
    l.ids = this.place(l.held, l.node, poses, l.by);
    this.autoStage();
    this.rebuild();
    l.after = JSON.stringify(this.craft.parts);
  }
  /** Add the held parts to the craft at each pose, as one symmetry group. Returns the new ids. */
  private place(
    held: Held[],
    node: AttachNode,
    poses: Pose[],
    by?: AttachNode,
  ): Set<number> {
    const all = new Set<number>();
    const on = poses[0].parent;
    const offAxis = !!on && Math.hypot(on.pos[0], on.pos[2]) >= 0.01;
    const mirror =
      poses.length === 2 &&
      (offAxis && poses[1].parent !== on
        ? (on.mirror ?? false)
        : (node === "surface"
            ? !(on && partDef(on.part).box)
            : !!poses[1].flip) && this.symMirror);
    let symBase = this.craft.parts.reduce((m, p) => Math.max(m, p.sym), 0);
    const symIds = held.map(() => (poses.length > 1 ? ++symBase : 0));
    for (const pose of poses) {
      const ids: number[] = [];
      this.poses.heldFor(held, node, pose, by).forEach((h, i) => {
        const id = nextId(this.craft);
        const at = i === 0 ? (pose.node ?? node) : h.node;
        const own = i === 0 ? by : h.by;
        const r = tilted(pose)
          ? movedBy(
              { pos: h.rel, rot: h.rot, pitch: h.pitch, roll: h.roll },
              { q: partQ(pose), p: pose.pos },
            )
          : null; // on a slant: the held parts turn with it
        ids.push(id);
        all.add(id);
        this.craft.parts.push({
          id,
          part: h.part,
          parent: i === 0 ? (pose.parent?.id ?? -1) : ids[h.parent],
          node: at,
          ...(own && own !== usualBy(at) ? { by: own } : {}),
          pos: r ? r.pos : add(pose.pos, rotY(h.rel, pose.rot)),
          rot: r ? r.rot : pose.rot + h.rot,
          ...(r
            ? {
                ...(r.pitch ? { pitch: r.pitch } : {}),
                ...(r.roll ? { roll: r.roll } : {}),
              }
            : h.pitch || h.roll
              ? { pitch: h.pitch, roll: h.roll }
              : {}),
          stage: -1,
          sym: symIds[i],
          ...(poses.length > 1 ? { mirror } : {}),
          ...(this.craft.theme && paintFits(this.craft.theme, partDef(h.part))
            ? { paint: this.craft.theme }
            : {}),
          ...extras(h),
        });
      });
    }
    return all;
  }

  private clearHeld() {
    this.held = null;
    this.carry = null;
    this.grip = null;
    this.ui.classList.remove("over-trash");
    this.spot.clear();
    this.icon.hidden = true;
    for (const o of this.craftGroup.children) o.visible = true; // a replacement preview hides what it replaces
    showPointName(null);
    this.q<HTMLDivElement>(".ed-tip").textContent = "";
  }
  /** Discard what's held (it was already removed from the craft). */
  private dropHeld() {
    if (!this.held) return;
    this.clearHeld();
    this.rebuild();
  }

  // ---- Scene sync -------------------------------------------------------------------
  private rebuild() {
    this.wake();
    if (this.craft.parts.length) {
      this.craft.told = true; // a design opened here has its fuels told apart, and its tanks hold what its engines burn
      matchTanks(this.craft);
    }
    this.discard(this.craftGroup);
    let lo = Infinity;
    const cc = compile(this.craft);
    const wears = wornBy(cc); // (the whole ship again: a part more or less can move the bold shape)
    for (const [i, p] of this.craft.parts.entries()) {
      const d = partDef(p.part);
      const g = dressed(p, wears(cc.parts[i]));
      const on =
        d.shape === "sidepack" &&
        this.craft.parts.find((q) => q.id === p.parent);
      if (on)
        seatPack(
          g,
          d,
          seatRadius({ ...p, def: p.part }, { ...on, def: on.part }),
        );
      g.position.set(...p.pos);
      g.rotation.set(p.pitch ?? 0, p.rot, p.roll ?? 0, "YXZ");
      g.userData.pid = p.id;
      if (p.color) this.tint(g, p.color);
      this.craftGroup.add(g);
      const up = worldAt(p, [0, 1, 0])[1] - p.pos[1]; // lying down, its side or its far end is the lowest
      lo = Math.min(
        lo,
        p.pos[1] +
          (tilted(p)
            ? Math.min(0, up * d.h) -
              Math.max(d.rTop, d.rBot) * Math.sqrt(Math.max(0, 1 - up * up))
            : 0),
      );
    }
    this.discard(this.looseGroup);
    (this.craft.loose ?? []).forEach((l, i) => {
      const g = new THREE.Group();
      for (const h of l.parts) {
        const m = dressed(h);
        m.position.set(...h.rel);
        m.rotation.set(h.pitch, h.rot, h.roll, "YXZ");
        g.add(m);
      }
      g.position.set(...l.pos);
      g.userData.loose = i;
      this.looseGroup.add(g);
    });
    // Fairing shells, see-through so the payload stays visible while building.
    for (const f of cc.fairings) this.craftGroup.add(buildFairing(f, 0.3));
    for (const sh of cc.shrouds) this.craftGroup.add(buildShroud(sh, 0.3));
    // The launch gear it will stand in on the pad: mast and swing arms sized to the vehicle.
    this.padGear.group.visible =
      this.craft.parts.length > 0 &&
      !this.lying &&
      !this.hands.on &&
      gear.shown;
    if (this.craft.parts.length) {
      this.padGear.setVehicle(towerPlan(cc));
      this.padGear.group.rotation.y = -Math.PI / 2 - padTurn(cc.parts); // (here the tower goes round, not the ship)
      // Clamps laid back (open) here, so the booster's base and engines are in plain view.
      this.padGear.clampOpen = 1.45;
      this.padGear.update(this.padState(), 10);
    }
    lo = Math.min(lo, this.gap.low);
    if (!this.held) this.lift = isFinite(lo) ? -lo + STACK_GAP : 0;
    this.craftGroup.position.y = this.lift;
    const { m: mt, com } = massProps(lumpsOf(cc, asBuilt(cc)));
    this.com.visible = this.showCom && mt > 0;
    if (mt) this.com.position.set(com[0], com[1] + this.lift, com[2]);
    this.rim(null);
    this.drain.show(true);
    this.bent.show();
    // Presses can come before the next frame is drawn.
    this.craftGroup.updateMatrixWorld(true);
    this.looseGroup.updateMatrixWorld(true);
    this.balanced();
    this.placeRoom();
    const f = (this.plane = this.craft.parts.length ? planeFacts(cc) : null);
    this.liftMark.visible = this.showLift && !!f;
    this.dryMark.visible =
      this.showCom && !!f && Math.abs(f.full[1] - f.dry[1]) > 0.05;
    if (f) {
      this.liftMark.position.set(f.lift[0], f.lift[1] + this.lift, f.lift[2]);
      this.dryMark.position.set(f.dry[0], f.dry[1] + this.lift, f.dry[2]);
    }
    // Center of thrust: thrust-weighted engine positions; the arrow follows the net thrust direction.
    let ft = 0;
    const cot = new THREE.Vector3();
    const dir = new THREE.Vector3();
    for (const p of this.craft.parts) {
      const e = partDef(p.part).engine;
      if (!e) continue;
      const w = engineIn(e, p.mode).thrustVac;
      const d = thrustDir(p);
      ft += w;
      cot.add(new THREE.Vector3(...p.pos).multiplyScalar(w));
      dir.add(new THREE.Vector3(...d).multiplyScalar(w));
    }
    this.cotMark.visible = this.showCot && ft > 0;
    if (ft > 0) {
      cot.divideScalar(ft);
      this.cotMark.position.set(cot.x, cot.y + this.lift, cot.z);
      this.cotMark
        .getObjectByName("arrow")!
        .quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          dir.lengthSq() ? dir.normalize() : new THREE.Vector3(0, 1, 0),
        );
    }
    this.hands.version++;
    this.ship.drawStages();
    this.syncSel();
    this.drawOpen();
    keepCurrent(this.craft);
  }

  private fit() {
    const c = compile(this.craft);
    const h = c.top[0] - c.bottom[0];
    this.ty = Math.max(this.lying ? 0.5 : 2, h / 2);
    if (this.lying) {
      const b = new THREE.Box3()
        .setFromObject(this.craftGroup)
        .getSize(new THREE.Vector3());
      this.dist = Math.max(9, Math.max(h, b.x) * 1.6);
    } else this.dist = Math.max(14, h * 1.7) * (this.gap.clear?.far ?? 1);
  }

  /** Look at one part up close, or (null) at the whole rocket. */
  private frameOn(p: CraftPart | null) {
    if (!p) return this.fit();
    const d = partDef(p.part);
    this.ty = Math.max(0, p.pos[1] + d.h / 2 + this.lift);
    this.dist = Math.max(8, Math.max(d.h, Math.max(d.rTop, d.rBot) * 2) * 3.5);
  }
  private hitPart(filter?: (p: CraftPart) => boolean) {
    this.ray.setFromCamera(this.mouse, this.cam);
    for (const h of this.ray.intersectObject(this.craftGroup, true)) {
      let o: THREE.Object3D | null = h.object;
      while (o && o.userData.pid === undefined) o = o.parent;
      const p = o && this.craft.parts.find((x) => x.id === o.userData.pid);
      if (p && (!filter || filter(p))) return { p, h, obj: o! };
    }
    return null;
  }

  /** The pointer on the plane through the craft's axis facing the camera, craft space. */
  private dragPoint(): THREE.Vector3 | null {
    if (this.hands.hand) return this.hands.hand.clone();
    this.ray.setFromCamera(this.mouse, this.cam);
    const at = new THREE.Vector3();
    const nrm = new THREE.Vector3(this.cam.position.x, 0, this.cam.position.z);
    if (this.lying && nrm.length() < 0.2 * this.dist)
      nrm.copy(this.cam.position).setY(this.cam.position.y - this.ty); // along the axis: the plane across it
    nrm.normalize();
    if (
      !this.ray.ray.intersectPlane(new THREE.Plane(nrm, -nrm.y * this.ty), at)
    )
      return null;
    at.y -= this.lift;
    return at;
  }

  // ---- By hand, in a headset (bench.ts) ------------------------------------------
  /** What the headset's builder may do with this one. */
  get bench(): Bench {
    return this.hands.bench;
  }
  private benchTools(): Bench["tools"] {
    const seen = (f: () => void) => () => {
      f();
      this.hands.version++;
    };
    const shown = (f: () => void) => () => {
      f();
      this.rebuild();
    };
    return {
      undo: () => this.undo(),
      redo: () => this.redo(),
      sym: seen(() => this.cycleSym()),
      snap: seen(() => (this.snapOn = !this.snapOn)),
      angle: seen(() => (this.angle = this.angle === 15 ? 45 : 15)),
      mass: shown(() => (this.showCom = !this.showCom)),
      lift: shown(() => (this.showLift = !this.showLift)),
      thrust: shown(() => (this.showCot = !this.showCot)),
      rcs: shown(() => (this.balance.on = !this.balance.on)),
      balance: () => this.balanceThrusters(),
      lay: () => this.lay(!this.lying),
      fresh: () => this.fresh(),
      save: () => this.save(),
    };
  }
  /** Start with nothing. */
  private fresh() {
    this.pushUndo();
    this.clearHeld();
    this.craft = { name: "Untitled", parts: [], told: true };
    this.rebuild();
    this.fit();
  }
  /** Among the saved designs, under its name. */
  private async save() {
    try {
      await saveFromBuilder(this.craft);
    } catch {
      return this.toast(
        "Not saved: this browser is full. Delete a design you don't need",
      );
    }
    const { name } = this.craft;
    this.q<HTMLInputElement>(".ed-name").value = name; // (one of the game's own names gets a number)
    keepCurrent(this.craft);
    this.toast(`Saved “${name}”`);
  }

  // ---- Input -------------------------------------------------------------------------
  private bindInput() {
    const c = this.canvas;
    // place: a touch while holding a part drags the part (no hover on touch), and lets go to attach it.
    let down: {
      x: number;
      y: number;
      b: number;
      moved: boolean;
      shift: boolean;
      place: boolean;
      multi: boolean;
      /** Pressed on the rocket or the tower: the camera stays put. part: the one pressed, if any. */
      solid: boolean;
      part: CraftPart | null;
    } | null = null;
    // Hold still on a part to lift it; moving starts the wait again, and it only counts on the part itself.
    const overPart = (p: CraftPart, x: number, y: number) =>
      !this.overPanel(x, y) && this.hitPart()?.p.id === p.id;
    const armLift = ({
      pointerId: ptr,
      clientX: x,
      clientY: y,
      pointerType,
    }: PointerEvent) => {
      clearTimeout(press);
      press = window.setTimeout(
        () => {
          const p = down?.part;
          if (!p || this.handles.gdrag || this.held || !overPart(p, x, y))
            return;
          down = null;
          this.pressBox(null);
          this.liftPart(ptr, x, y, p);
          this.grabbing(true);
        },
        pointerType === "touch" ? HOLD_MS : MOUSE_HOLD_MS,
      );
    };
    // Two touches: pinch zooms, moving together raises or lowers the view.
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { span: number; mx: number; my: number } | null = null;
    const pinchNow = () => {
      const [a, b] = [...touches.values()];
      return {
        span: Math.hypot(a.x - b.x, a.y - b.y),
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2,
      };
    };
    const setMouse = (e: PointerEvent) =>
      this.mouse.set(
        (e.clientX / innerWidth) * 2 - 1,
        -(e.clientY / innerHeight) * 2 + 1,
      );
    // Right button: a drag pans, a plain click opens the menu (on release). Ctrl+click opens it at once.
    let press = 0;
    c.addEventListener("contextmenu", (e) => {
      if (!this.active) return;
      e.preventDefault();
      if (e.ctrlKey && e.button === 0) {
        down = null;
        this.contextMenu();
      }
    });
    c.addEventListener("pointerdown", (e) => {
      if (!this.active) return;
      if (this.carry) return;
      const touch = e.pointerType !== "mouse";
      if (touch) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        clearTimeout(press);
        if (touches.size === 2) {
          down = null;
          this.pressBox(null);
          pinch = pinchNow();
          return;
        }
        if (touches.size > 2) return;
        setMouse(e);
        if (this.held) this.spot.updatePlacement();
        else this.hover();
      } else setMouse(e);
      if (!this.held && e.button === 0) {
        const h = this.handles.gizmoHit();
        if (h && this.handles.gizmoStart(h)) {
          down = null;
          e.preventDefault();
          this.grabbing(true);
          return;
        }
      }
      clearTimeout(press);
      const solid =
        !this.gap.on && !this.held && e.button === 0 && this.onSolid();
      const part = solid && !e.ctrlKey ? (this.hitPart()?.p ?? null) : null;
      const loose =
        !this.held && !part && e.button === 0 && !e.ctrlKey
          ? this.hitLoose()
          : -1;
      if (loose >= 0) {
        down = null;
        this.liftLoose(e.pointerId, e.clientX, e.clientY, loose);
        this.grabbing(true);
        return;
      }
      if (part && !touch && e.altKey) {
        down = null;
        this.dragCopy(e.pointerId, e.clientX, e.clientY, part);
        return;
      }
      if (part) {
        this.pressBox(part);
        armLift(e);
      } else if (touch && !this.held) {
        press = window.setTimeout(() => {
          if (down && !down.moved && !this.handles.gdrag && !this.held) {
            down = null;
            this.contextMenu();
          }
        }, 480);
      }
      down = {
        x: e.clientX,
        y: e.clientY,
        b: e.button,
        moved: false,
        shift: e.shiftKey,
        place: touch && !!this.held,
        multi: e.shiftKey || e.metaKey || e.ctrlKey,
        solid,
        part,
      };
    });
    const endTouch = (e: PointerEvent) => {
      clearTimeout(press);
      if (touches.delete(e.pointerId) && touches.size < 2) pinch = null;
    };
    addEventListener("pointercancel", (e: PointerEvent) => {
      endTouch(e);
      this.grabbing(false);
      down = null;
      this.pressBox(null);
      if (this.carry?.ptr === e.pointerId) this.putBack();
      this.handles.gizmoEnd();
    });
    addEventListener("pointerup", (e: PointerEvent) => {
      endTouch(e);
      this.grabbing(false);
      if (this.carry) {
        if (e.pointerId === this.carry.ptr) this.endCarry(e.clientX, e.clientY);
        return;
      }
      if (this.handles.gdrag) {
        this.handles.gizmoEnd();
        return;
      }
      if (!this.active || !down) return;
      this.pressBox(null);
      if (down.part && !down.moved) {
        this.pressed(down.part, down.multi || this.multiOn); // even if the pointer has wandered off it
      } else if (down.place && this.overTrash(e.clientX, e.clientY)) {
        audio.play("ed_drop", { bus: "ui" });
        this.dropHeld();
      } else if (down.place) this.click(false);
      else if (!down.moved && down.b === 0 && e.target === c)
        this.click(down.multi || this.multiOn);
      else if (!down.moved && down.b === 2 && e.target === c) {
        setMouse(e);
        this.contextMenu();
      }
      down = null;
    });
    addEventListener("pointermove", (e: PointerEvent) => {
      if (!this.active) return;
      if (this.carry) {
        const c = this.carry;
        if (e.pointerId !== c.ptr) return;
        if (!c.moved && Math.hypot(e.clientX - c.x, e.clientY - c.y) < 8)
          return;
        c.moved = true;
        setMouse(e);
        this.spot.updatePlacement();
        if (
          this.overTrash(e.clientX, e.clientY) ||
          this.overPanel(e.clientX, e.clientY)
        )
          this.spot.placement = null;
        this.handIcon(e.clientX, e.clientY);
        return;
      }
      const t = touches.get(e.pointerId);
      if (t) {
        t.x = e.clientX;
        t.y = e.clientY;
      }
      if (pinch && touches.size === 2) {
        const p = pinchNow();
        if (p.span > 0 && pinch.span > 0)
          this.dist = Math.max(
            4,
            Math.min(400, this.dist * (pinch.span / p.span)),
          );
        this.ty = Math.max(
          0,
          this.ty +
            (this.lying
              ? -(p.mx - pinch.mx) * this.noseRight
              : p.my - pinch.my) *
              this.dist *
              0.0018,
        );
        pinch = p;
        return;
      }
      setMouse(e);
      if (this.handles.gdrag) {
        this.handles.gizmoDrag();
        return;
      }
      if (down?.place) {
        this.spot.updatePlacement();
        this.overTrash(e.clientX, e.clientY);
        return;
      }
      if (down?.part && !down.shift) {
        const on = overPart(down.part, e.clientX, e.clientY);
        this.pressBox(down.part, on);
        if (!on) clearTimeout(press);
        if (
          !on ||
          Math.hypot(e.clientX - down.x, e.clientY - down.y) >
            (e.pointerType === "mouse" ? 4 : 8)
        ) {
          down.x = e.clientX;
          down.y = e.clientY;
          if (on) armLift(e);
        }
        return;
      }
      if (down) {
        const dx = e.clientX - down.x;
        const dy = e.clientY - down.y;
        if (
          !down.moved &&
          Math.hypot(dx, dy) > (e.pointerType === "mouse" ? 4 : 8)
        ) {
          down.moved = true;
          if (down.part) {
            clearTimeout(press);
            this.pressBox(null);
          }
        }
        if (down.moved) {
          if (down.solid && !down.shift) {
            /* on the tower or the fairing */
          } else if (down.b === 0 && !down.shift) {
            const [ox, oy] = dragged(e, dx, dy);
            this.orbit(ox * 0.006, oy * 0.006);
          } else {
            this.ty = Math.max(
              0,
              this.ty +
                (this.lying ? -dx * this.noseRight : dy) * this.dist * 0.0018,
            );
          }
          down.x = e.clientX;
          down.y = e.clientY;
        }
      }
      if (down?.moved && !(down.solid && !down.shift)) this.grabbing(true);
      if (this.held) this.handIcon(e.clientX, e.clientY);
      if (e.target !== c) return;
      if (this.held) {
        c.style.cursor = "";
        this.spot.updatePlacement();
      } else if (!down?.moved) this.hover();
    });
    /** Nearer or farther, toward what is under the pointer: the height there stays under it. */
    const zoomAt = (e: { clientX: number; clientY: number }, by: number) => {
      const c = compile(this.craft);
      const top = Math.max(2, c.top[0] - c.bottom[0]);
      this.mouse.set(
        (e.clientX / innerWidth) * 2 - 1,
        -(e.clientY / innerHeight) * 2 + 1,
      );
      const at = this.dragPoint();
      const was = this.dist;
      this.dist = Math.max(4, Math.min(400, this.dist * by));
      if (!at) return;
      const y = at.y + this.lift;
      this.ty = Math.max(
        0,
        Math.min(top, y + ((this.ty - y) * this.dist) / was),
      );
    };
    // Safari tells of a trackpad's pinch by events of its own. (Fingers on the screen come as pointers.)
    let scale0 = 1;
    for (const ev of ["gesturestart", "gesturechange"]) {
      addEventListener(
        ev,
        (g) => {
          if (!this.active) return;
          g.preventDefault();
          const e = g as Event & {
            scale: number;
            clientX: number;
            clientY: number;
          };
          if (
            ev === "gesturechange" &&
            e.target === c &&
            !touches.size &&
            e.scale > 0
          )
            zoomAt(e, scale0 / e.scale);
          scale0 = e.scale || 1;
        },
        { passive: false },
      );
    }
    // Nor does a pinch over a panel zoom the page.
    addEventListener(
      "wheel",
      (e: WheelEvent) => {
        if (this.active && e.ctrlKey) e.preventDefault();
      },
      { passive: false },
    );
    c.addEventListener(
      "wheel",
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        // Wheel: up and down the rocket. Cmd+wheel (or a trackpad pinch, sent as Ctrl+wheel): zoom.
        const c = compile(this.craft);
        const top = Math.max(2, c.top[0] - c.bottom[0]);
        if (e.metaKey || e.ctrlKey) {
          // A pinch comes in much smaller steps than a wheel's notches.
          const by = e.ctrlKey
            ? Math.max(-40, Math.min(40, e.deltaY)) * 0.01
            : e.deltaY * 0.0015;
          zoomAt(e, Math.exp(by));
        } else {
          this.ty = Math.max(
            0,
            Math.min(
              top,
              this.ty +
                (this.lying && Math.abs(e.deltaX) > Math.abs(e.deltaY)
                  ? e.deltaX * this.noseRight
                  : -e.deltaY) *
                  this.dist *
                  0.0012,
            ),
          );
        }
      },
      { passive: false },
    );
    c.addEventListener("dblclick", (e) => {
      if (!this.active || this.held || e.shiftKey || e.metaKey || e.ctrlKey)
        return;
      this.mouse.set(
        (e.clientX / innerWidth) * 2 - 1,
        -(e.clientY / innerHeight) * 2 + 1,
      );
      this.frameOn(this.hitPart()?.p ?? null);
    });
    addEventListener("keyup", (e: KeyboardEvent) =>
      this.arrowsHeld.delete(e.code),
    );
    addEventListener("blur", () => this.arrowsHeld.clear());
    addEventListener("keydown", (e: KeyboardEvent) => {
      if (
        !this.active ||
        forField(e) ||
        document.getElementById("menu")?.classList.contains("open")
      )
        return;
      if (forView(e)) {
        e.preventDefault();
        this.arrowsHeld.add(e.code);
        return;
      }
      if (this.gap.on) {
        if (e.code === "Escape") this.dropHeld();
        return;
      }
      const id = actionOf(e, "build");
      if (this.handles.gdrag) {
        if (e.code === "Escape") {
          e.preventDefault();
          this.handles.gizmoCancel();
        }
        return;
      }
      if (e.code === "Escape" || id === "remove") {
        e.preventDefault();
        if (this.carry && e.code === "Escape") this.putBack();
        else if (this.held) {
          audio.play("ed_drop", { bus: "ui" });
          this.dropHeld();
        } else if (e.code === "Escape") {
          this.sel.clear();
          this.tower = false;
          this.syncSel();
        } else this.deleteSel();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && this.keyMove(id)) {
        e.preventDefault();
      } else if (e.code === "KeyD" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        const p = this.craft.parts.find((q) => q.id === [...this.sel][0]);
        if (p && !this.carry) this.copyPart(p);
      } else if (id === "focus" && !e.metaKey && !e.ctrlKey && !this.held) {
        this.frameOn(
          this.craft.parts.find((q) => q.id === [...this.sel][0]) ?? null,
        );
      } else if (id === "gizmo" && this.sel.size) {
        this.mode =
          this.mode === "off"
            ? "move"
            : this.mode === "move"
              ? "rotate"
              : "off";
        this.syncSel();
      } else if (e.code === "KeyZ" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if (id === "lay" && !e.metaKey && !e.ctrlKey && !this.held)
        this.lay(!this.lying);
      else if (id === "symmetry") {
        audio.play("ed_sym", { bus: "ui" });
        this.cycleSym();
      }
    });
  }

  private orbit(dx: number, dy: number) {
    this.az -= dx;
    this.el = Math.max(-0.2, Math.min(1.45, this.el + dy));
  }

  private overPanel(x: number, y: number) {
    return !!document
      .elementFromPoint(x, y)
      ?.closest(".lc, .ed-parts, .ed-stages, .ed-ship, .ed-top, .ed-mbar");
  }

  /** Index of the loose part under the pointer, or −1. */
  private hitLoose() {
    this.ray.setFromCamera(this.mouse, this.cam);
    let o: THREE.Object3D | null =
      this.ray.intersectObject(this.looseGroup, true)[0]?.object ?? null;
    while (o && o.userData.loose === undefined) o = o.parent;
    return o ? (o.userData.loose as number) : -1;
  }
  /** Over a panel the part in hand shows as its palette picture, on top, rather than in 3D behind it. */
  private handIcon(x: number, y: number) {
    const over = !!this.held && this.overPanel(x, y);
    this.spot.ghost.visible = !over;
    this.icon.hidden = !over;
    if (!over) return;
    const src = this.ui.querySelector<HTMLImageElement>(
      `[data-part="${baseId(this.held![0].part)}"] img`,
    )?.src;
    if (src && this.icon.src !== src) this.icon.src = src;
    this.icon.style.transform = `translate(${x - 36}px, ${y - 36}px)`;
  }
  /** The pointer is on the rocket (fairing included) or the tower. */
  private onSolid() {
    this.ray.setFromCamera(this.mouse, this.cam);
    return (
      this.ray.intersectObject(this.craftGroup, true).length > 0 ||
      this.padGear.hit(this.ray.ray)
    );
  }
  private rim(o: THREE.Object3D | null, white = false) {
    this.rims.set(o, white);
  }
  /** The rim while a part is pressed: white with the pointer on it, back to pale off it or let go (null). */
  private pressBox(p: CraftPart | null, on = true) {
    const o =
      p && this.craftGroup.children.find((c) => c.userData.pid === p.id);
    if (o) this.rim(o, on);
    else this.rims.set(this.rims.on);
  }

  private hover() {
    // A handle in front of the rocket takes the pointer: nothing behind it lights up.
    const handle = this.handles.gizmoHit();
    this.handles.lightHandle(handle);
    const hit = handle ? null : this.hitPart();
    const loose = handle || hit ? -1 : this.hitLoose();
    const obj =
      hit?.obj ??
      this.looseGroup.children.find((g) => g.userData.loose === loose);
    this.canvas.style.cursor =
      handle || loose >= 0 ? "grab" : hit ? "pointer" : "";
    this.rim(this.held ? null : (obj ?? null));
    const d = hit && partDef(hit.p.part);
    // (what is pointed at has no pane: its name over the foot of the view)
    this.q<HTMLDivElement>(".ed-tip").textContent =
      columned() && d ? d.name : "";
    // (with fingers there is no pointing: what is selected stays)
    const stays =
      (this.sel.size || this.tower) && matchMedia("(pointer: coarse)").matches;
    this.showInfo(stays || (hit && this.sel.has(hit.p.id)) ? null : d, hit?.p);
  }
  /** The description box at the foot of the palette: the part pointed at, else what is selected (drawInfo). */
  private showInfo(d: PartDef | null, p?: CraftPart) {
    // (with the thrusters' overlay on: what this one adds, where it stands)
    const adds = d && p ? this.balance.lines(p) : [];
    const id = d ? [d.id, ...adds].join("|") : "";
    const info = this.q<HTMLDivElement>(".pt-info");
    // Not while a colour is being picked there: that would close the picker.
    if (
      info.dataset.id === id ||
      ((document.activeElement as HTMLInputElement | null)?.type === "color" &&
        info.contains(document.activeElement))
    ) {
      return;
    }
    if (!d) return this.drawInfo();
    info.dataset.id = id;
    info.innerHTML = this.palette.partInfo(d);
    for (const text of adds) {
      const line = document.createElement("div");
      line.className = "pm-info";
      line.textContent = text;
      info.append(line);
    }
  }

  private click(multi: boolean) {
    if (this.gap.on) {
      const id = this.held?.[0].part;
      this.clearHeld();
      return id && this.gap.put(id);
    }
    if (this.held) {
      audio.play(this.spot.placement ? "ed_attach" : "ed_drop", { bus: "ui" });
      return this.spot.placement ? this.commit() : this.setDown();
    }
    const hit = this.hitPart();
    this.pressed(hit?.p ?? null, multi);
  }
  /** Part p has been clicked, or nothing. */
  private pressed(p: CraftPart | null, multi: boolean) {
    if (multi || !this.autoTab.pick(p)) this.select(p?.id ?? null, multi);
  }

  private cycleSym() {
    const i = SYMS.findIndex(
      (x) => x.n === this.sym && x.mirror === this.symMirror,
    );
    const n = SYMS[(i + 1) % SYMS.length];
    this.setSym(n.n, n.mirror);
    this.toast(
      n.n === 1
        ? "Symmetry off"
        : !n.n
          ? "Symmetry: every point like it"
          : n.mirror
            ? `Symmetry: ${n.mirror === "x" ? "left and right" : "belly and back"}`
            : `Symmetry: ${n.n}×`,
    );
    this.resymLast();
  }
  private setSym(n: number, mirror: boolean | "x" = false) {
    this.sym = n;
    this.symMirror = mirror;
    this.ui
      .querySelectorAll<HTMLElement>("[data-sym]")
      .forEach((b) =>
        b.classList.toggle(
          "on",
          b.dataset.sym === `${n}${mirror === "x" ? "x" : mirror ? "m" : ""}`,
        ),
      );
    this.column.draw();
    if (this.held) this.spot.updatePlacement();
  }

  // ---- DOM ---------------------------------------------------------------------------------
  private bindUi() {
    // Staging: drag cards to reorder, onto each other to group; right-click / long-press for a menu.
    new StageDrag(this.q<HTMLDivElement>(".ed-stages"), {
      drop: (src, dst) => {
        this.pushUndo();
        applyDrop(this.craft, src, dst);
        this.rebuild();
      },
      menu: (x, y, src) =>
        PartMenu.shared.show(x, y, () => this.ship.stageMenu(src)),
    });
    this.ship.link = new StageLink(this.q<HTMLDivElement>(".ed-stages"), {
      sel: () => this.sel,
      setSel: (s) => {
        this.sel = s;
        this.tower = false;
        this.syncSel();
      },
      objects: (ids) =>
        this.craftGroup.children.filter((c) => ids.includes(c.userData.pid)),
      drainOn: () => this.drain.on,
      held: () => !!this.held,
    });
    this.q<HTMLDivElement>(".ed-stages").addEventListener("click", (e) =>
      this.drain.pick(e, this.q<HTMLDivElement>(".ed-stages")),
    );
    this.palette.bindPalette();
    this.q<HTMLDivElement>(".pt-grid").after(
      this.crewTab.root,
      this.cargoTab.root,
      this.autoTab.root,
    );
    onSwitches(() => {
      clearThumbs();
      if (this.active) {
        this.palette.refillThumbs();
      } else this.oldThumbs = true;
    }); // hats and lights
    const name = this.q<HTMLInputElement>(".ed-name");
    name.addEventListener("input", () => {
      this.craft.name = name.value || "Untitled";
      keepCurrent(this.craft);
    });
    addEventListener(
      "pointerdown",
      (e) => {
        if (!(e.target as HTMLElement).closest?.(".ed-where, [data-act=where]"))
          this.ship.whereMenu(false);
      },
      true,
    );
    this.ui.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.ui.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-act],[data-part]",
      );
      if (!b) return;
      if (b.dataset.part) {
        if (b.dataset.dragged) return;
        if (this.gap.on) return this.gap.put(b.dataset.part);
        this.grab(partDef(b.dataset.part));
        return this.handIcon(
          (e as MouseEvent).clientX,
          (e as MouseEvent).clientY,
        );
      }
      const act = b.dataset.act;
      switch (act) {
        case "new":
          this.fresh();
          break;
        case "save":
          void this.save();
          break;
        case "open":
          this.dropHeld();
          this.onOpen(this.craft.name);
          break;
        case "sym":
          this.setSym(
            parseInt(b.dataset.sym!),
            b.dataset.sym!.endsWith("x") ? "x" : b.dataset.sym!.endsWith("m"),
          );
          this.resymLast();
          break;
        case "com":
          this.showCom = !this.showCom;
          this.marksWere[0] = this.showCom;
          this.rebuild();
          break;
        case "col":
          this.showLift = !this.showLift;
          this.marksWere[1] = this.showLift;
          this.rebuild();
          break;
        case "rcs":
          this.balance.on = !this.balance.on;
          this.rebuild();
          break;
        case "balance":
          this.balanceThrusters();
          break;
        case "lay":
          this.lay(!this.lying);
          break;
        case "gear":
          gear.toggle();
          b.classList.toggle("on", gear.shown);
          this.rebuild();
          break;
        case "cot":
          this.showCot = !this.showCot;
          this.rebuild();
          break;
        case "fuel":
          this.drain.on = !this.drain.on;
          this.drain.show(true);
          this.q<HTMLButtonElement>("[data-act=fuel]").classList.toggle(
            "on",
            this.drain.on,
          );
          break;
        case "ang":
          this.angle = +b.dataset.deg!;
          this.syncSel();
          break;
        case "mode":
          this.mode = b.dataset.mode as "off" | "move" | "rotate";
          this.syncSel();
          break;
        case "snap":
          this.snapOn = !this.snapOn;
          this.syncSel();
          break;
        case "multi":
          this.multiOn = !this.multiOn;
          this.syncSel();
          break;
        case "undo":
          this.undo();
          break;
        case "redo":
          this.redo();
          break;
        case "restage":
          this.pushUndo();
          this.autoStage();
          this.rebuild();
          break;
        case "figures":
          this.ship.asTwr = !this.ship.asTwr;
          this.ship.drawStages();
          break;
        case "where":
          this.ship.whereMenu(!!this.q<HTMLElement>(".ed-where").hidden, b);
          break;
        case "where-set":
          if (b.dataset.world) this.ship.where.body = +b.dataset.world;
          else this.ship.where.vacuum = b.dataset.air === "vacuum";
          keepWhere(this.ship.where);
          this.ship.drawWhere();
          this.ship.drawStages();
          break;
        case "goal": {
          const why = this.earning!.setGoal(
            this.earning!.isGoal(this.craft) ? null : this.craft,
          );
          if (why) this.toast(why);
          break;
        }
        case "goal-open": {
          const g = this.earning!.goal!;
          if (missingParts(g).length)
            this.toast(`${g.name} has parts of a mod that isn't on`);
          else this.load(g);
          break;
        }
        // The trash also takes a tap.
        case "m-drop":
          if (this.held) audio.play("ed_drop", { bus: "ui" });
          this.dropHeld();
          break;
      }
    });
  }

  /** Change the design (undoable) and redraw. */
  private change(f: (c: Craft) => void) {
    this.pushUndo();
    f(this.craft);
    this.rebuild();
  }
  /** And what each locker holds at launch (cargoTab.ts). */
  private readonly cargoTab = new CargoTab({
    craft: () => this.craft,
    edit: (f) => this.change(f),
  });
  /** And the action buttons (autoTab.ts). */
  private readonly autoTab = new AutoTab({
    craft: () => this.craft,
    edit: (f) => this.change(f),
    before: () => this.pushUndo(),
    twins: (p) => this.siblings(p),
    run: (p, module, action, v) => this.runModule([p], module, action, v),
    slide: (p, module, action, v) =>
      this.moduleAct([p], module, action, true, v),
    mark: (id) => this.select(id, false),
    toast: (m) => this.toast(m),
  });
  /** The palette's other tab: who flies (crewTab.ts). */
  private readonly crewTab = new CrewTab({
    craft: () => this.craft,
    edit: (f) => this.change(f),
    info: (html) => {
      this.column.crewSays(html ?? "");
    },
    toast: (m) => this.toast(m),
  });
  // ---- What has to be earned (world/earning.ts), where the world has that -----------------------
  private earning: Earning | null = null;
  useEarning(e: Earning) {
    this.earning = e;
    this.earned();
  }
  /** Something was earned, spent or learned, or the launch site is another. */
  earned() {
    if (!this.active || !this.earning?.on) return;
    this.palette.drawLocks();
    this.ship.drawStages();
  }
  private oldThumbs = false; // decorations changed while the builder was closed

  // ---- For main.ts: the launch site, the livery, another craft, launch ---------------------------------------------
  /** Where Go to pad goes (null: there is no launch site yet, and choosing one comes first). */
  showSite(name: string | null) {
    this.homeless = name === null;
    this.siteName = name;
    this.column.draw();
    this.earned();
  }
  private homeless = false;
  private siteName: string | null = null;
  /** The pads and runways of the launch site, with the one this craft would start from (null: there is only one). */
  spots: (c: Craft) => SpotsNow | null = () => null;
  /** Choose the first launch site. */
  onHomeless = () => {};
  /** The settings button. */
  onSettings = () => {};
  /** The livery was changed elsewhere. */
  showAccent(hex: string) {
    for (const i of this.ui.querySelectorAll<HTMLInputElement>(
      ".ed-look input[type=color]",
    ))
      i.value = hex;
    clearThumbs();
    this.palette.refillThumbs();
  }
  /** Work on this craft from now on (undo goes back to the last). */
  load(c: Craft) {
    this.pushUndo();
    this.clearHeld();
    this.craft = asDesign(renamed(cloneCraft(c)));
    this.lay(!!planeFacts(compile(this.craft))?.wheels); // a plane lies on its wheels
  }
  /** Fly the craft being built, from the pad (Go to pad, or the menu). */
  launchNow(chosen = false) {
    if (this.gap.on) return this.gap.fly();
    if (this.homeless) return this.onHomeless();
    const why = cantFly(this.craft);
    if (why) return this.toast(why);
    this.onLaunch(cloneCraft(this.craft), chosen);
  }

  private toastTimer = 0;
  private toast(m: string) {
    this.hands.say(m);
    saidNews(m, "builder");
    const t = this.q<HTMLDivElement>(".ed-tip");
    t.textContent = m;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(
      () => {
        if (t.textContent === m) t.textContent = "";
      },
      Math.max(2500, m.length * 60),
    ); // longer messages stay longer
  }
}
