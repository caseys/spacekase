import { lifts, nameButtons, stickPressed, tookLower } from "./vrSuit";
import * as THREE from "three/webgpu";
import { shadowsFirst } from "./crewShadow";
import { audio } from "../audio/engine";
import { vrSound } from "../audio/booth";
import { settings, usePreset } from "../quality";
import type { SimEvent } from "../sim/protocol";
import type { Vec3 } from "../sim/vec";
import type { Worn } from "./vrAvatar";
import { FX_LAYER, fxStraight, trackFx } from "./fx";
import { Board, type Aim, type Target } from "./vrPanel";
import { Blink } from "./vrKeep";
import { Tunnel, palmAt, palmOf, pulse, stickOf, type Hold } from "./vrHold";
import { HandFit } from "./handFit";
import { type Curl, fingers } from "./handRig";
import { typeIn } from "./vrType";
import { RUNS } from "../sim/gait";
import { VrMenu, type MenuHost } from "./vrMenu";
import {
  pullsCord,
  act,
  buttonFor,
  holds,
  steers,
  type Sticks,
  type VrAct,
  type VrButton,
} from "./vrButtons";
import { Glass } from "./vrGlass";
import { earsLive, VrGadget, type GadgetNow, type Telling } from "./vrGadget";
import { inShip, VrGuide, type Where } from "./vrGuide";
import { VrPages, WORN } from "./vrPage";
import { WALL, plainRoom } from "./vrTitleView";
import { VrSpeed } from "./vrSpeed";
import { VrHands } from "./vrHands";
import type { Ahead } from "./ahead";
import { type Ask, VrAhead, VrFirsts, VrWarm } from "./vrWarm";
import { LAYERS, VrLayers } from "./vrLayers";
import {
  backendChoice,
  noSession,
  noWebgl,
  noWebgpu,
  onNewPage,
  watchForFrames,
  type VrBackend,
} from "./vrBackend";
import {
  keepVr,
  QUEST_STRONG,
  MULTIPASS,
  VR_SAFE,
  vrFirst,
  vrLook,
  VR_LOOKS,
  chose,
  LEVEL_HAS,
  vrPrefs,
  wantsWarp,
  straight,
} from "./vrPrefs";
import { Easing, Part, sessionSharp, sharpness } from "./vrSharp";
import { frames } from "../app/frames";
import { VrWarp, warpFeature } from "./vrWarp";
import { reverse } from "./vrDepth";
import {
  VR,
  failedTries,
  lastTry,
  vrAt,
  vrStep,
  vrTellKept,
  vrWorks,
  vrDownNext,
  vrFaults,
  watchVr,
} from "./vrLog";
import { cardAtHand, cardsInHeadset, retellCards } from "../ui/cards";
import { long } from "../ui/messages";
import { drawAnew, offerBack } from "../app/applying";
import { vrWorn } from "../ui/vrWorn";
import { takeVr } from "../title/front";

/**
 * VR, a first trial, in a Quest's browser or on the page opened with ?vr: the page draws with WebGL 2,
 * and the title's way to a ship goes into the headset. The world is drawn straight to both eyes, with none of the sky pass
 * (no air or clouds): that pass is worked out for one flat camera. A trigger presses what its controller points at: the desk
 * at the pad, the cockpit's panel, a question. What the sticks and the other buttons do is the player's (vrButtons.ts); X or A
 * held makes the way one looks the way ahead. Stages are fired from the cockpit's panel only.
 */
export { VR, vrFirst };
if (VR) {
  trackFx();
  watchVr();
  vrStep(
    "page",
    `${VR_SAFE ? `SAFE, ${failedTries} failed, the last at "${lastTry}"` : MULTIPASS ? "multipass" : "full"}; box ${vrFirst()}; ${QUEST_STRONG ? "Quest 3 or newer" : "no shadows to begin with"}; look ${vrPrefs.level}; ${navigator.userAgent}; xr ${!!navigator.xr}, gpu binding ${"XRGPUBinding" in window}, layers ${"XRWebGLBinding" in window}, framed ${window.top !== window}, memory ${(navigator as { deviceMemory?: number }).deviceMemory}`,
    true,
  );
  // Which voices the browser itself can speak in (does the watch need its own there?). They come late, so wait for them.
  const speech = "speechSynthesis" in window ? speechSynthesis : null;
  let told = false;
  const voices = () => {
    if (told) return;
    told = true;
    const v = speech?.getVoices() ?? [];
    vrStep(
      "speech voices",
      speech
        ? `${v.length}${v.map((x) => `; ${x.name} (${x.lang}${x.localService ? ", here" : ""})`).join("")}`
        : "no speechSynthesis",
      true,
    );
  };
  speech?.addEventListener("voiceschanged", voices, { once: true });
  setTimeout(voices, 4000);
}

// Both eyes get what the flat picture does: the world and the effects. (three.js tells the eyes apart by layers 1 and 2,
// which here are the shadow-only ship and the effects.)
const SEEN = 1 | (1 << FX_LAYER);

/** What a button can be set to that the keyboard has a key for too. */
type VrOrder =
  "map" | "sas" | "rcs" | "shift" | "gear" | "lights" | "full" | "cut";
/** What the controllers ask of the game. */
export interface VrHost {
  /** Both triggers at once, pointing at nothing: a jump outside, or back to the pad after a crash. Never the next stage: too easily done by mistake. */
  pulled(): void;
  /** Into the cockpit, or out of it. */
  inOut(): void;
  /** What is flown now flies on its wings. */
  wings(): boolean;
  /** The headset shows the game from now on. */
  entered(): void;
  /** What can be pointed at just now. */
  targets(): Target[];
  readonly menu: MenuHost;
  /** A hand closes: what it takes hold of there, if anything. */
  grab(hand: THREE.Matrix4): Hold | null;
  /** Its shaders can't be had: the game can't be shown. */
  failed(why: string): void;
  /** Another quality is in use from now on. True: its shaders will be asked for (warmed) before the world is drawn. */
  quality(): boolean;
  /** What a button is set to do, where it is one of the game's own (vrButtons.ts). */
  act(what: VrOrder): void;
  /** A, Y outside a ship, X or Y in the builder, or the right stick pressed in (there): true if the game took it. */
  press(key: "a" | "x" | "y" | "stick"): boolean;
  /** What the gadget on the left forearm has to show; null: nothing, and it is only the key for the menu. */
  gadget(): GadgetNow | null;
  /** Where they are, for what the controllers do there; null: in a room with ways of its own. */
  where(): Where | null;
  /** B would get them into the ship, on foot or outside. */
  boards(): boolean;
  /** The builder or the map, while they are in it: whether that hand points at things. No tag on the wrist there. */
  building(): {
    beam(side: XRHandedness): boolean;
    /** The stick-less hands may call up the landing ring there. */
    floorRing?: boolean;
  } | null;
}
/** The graphics are measured, or are to be as soon as all is there (app/graphicsCheck.ts): the waiting room stays. */
export interface VrCheck {
  /** What its board says, and how much is done, 0..1. null: what it says of the loading. */
  readonly words: { title: string; under: string; done: number } | null;
  /** The ways out of it, under that. */
  readonly buttons: [string, () => void][];
  /**
   * Drawn before the picture that is seen: from where, and how much of it each way. start: when the page began on it.
   * eye null: the room itself, as it is drawn for who waits.
   */
  view: {
    eye: THREE.Matrix4 | null;
    share: number;
    draw(draw: () => void, start: number): void;
  } | null;
}
interface Hand {
  ray: THREE.XRTargetRaySpace;
  from: XRInputSource | null;
  beam: THREE.Mesh;
  dot: THREE.Mesh;
  /** Drawn while no hand of theirs is seen to hold it. */
  grip: THREE.Mesh;
  /** At its palm, while no body is drawn to have it. */
  ball: THREE.Mesh;
  held: Aim | null;
  down: boolean;
  tapped: boolean;
  keys: boolean[];
  /** When its lower button went down (null: it is up), performance.now(). */
  lower: number | null;
  /** Its menu button is down. */
  menu: boolean;
  /** Its stick is pressed in. */
  stick: boolean;
  /** Its fist is closed, and round what. */
  closed: boolean;
  hold: Hold | null;
  /** A finger is on something already. */
  poked: boolean;
  /** The drawn hand laid on what it holds. */
  fit: HandFit | null;
  /** How its fingers are, for the hand that is drawn. */
  curl: Curl;
}
export type { Curl };
/** Something of the game's own on the watch's face, no larger than it there, and how big it is made. */
export interface WristPane {
  object: THREE.Object3D;
  scale: number;
}
/** What they are lit by. (Someone outside on a ladder stands, here: they have a floor.) */
const LIGHT = { stand: "sky", sit: "cabin", hang: "room" } as const;
/** A board on the watch, folded into the face, is so much of the size it has out in a room (unfolded: WORN). */
const FOLDED = 0.06;
/** How far over the watch's face such a board lies, m on a body of size 1. */
const LIFT = 0.012;
/** How high the eyes of someone who stands are, for whoever plays from a chair, m. */
const STOOD = 1.6;
/** A controller's buttons: its stick pressed in, and the first of those that differ between headsets, the menu button among them. */
const STICK = 3;
const OTHERS = 7;
/** How long a button is held for its other meaning, ms. */
const HELD = 600;
/** How long the hand buzzes for a message, ms. */
const BUZZ = 180;
/** How far behind a hand its ray begins, m. */
const BEHIND = 0.1;
/** What the renderer is made with instead. */
export const vrRenderer = backendChoice?.renderer ?? {};
/** The page is up: what it is drawn with did not stop it. */
export const vrBooted = () => backendChoice?.booted();

export class VrView {
  private readonly rig = new THREE.Group();
  /** The place the player is put in (the rig is that, less where in the room they happen to be), and what stands there with them. */
  readonly place = new THREE.Group();
  private readonly home = new THREE.Matrix4();
  private homed = 0;
  /** On their feet there (its origin is the floor), in a seat, or afloat (it is where their eyes are). */
  private how: "stand" | "sit" | "hang" = "stand";
  /** The middle of the room, how high their eyes were there, and which way is ahead: measured on the way in and when recentered, and the same for every place they are put in. */
  private readonly origin = { x: 0, y: 0, z: 0, yaw: 0 };
  /** The world has been on show this session: until then the origin follows them. */
  private arrived = false;
  /** The next place is laid over that origin anew. */
  private again = false;
  /** The stick has turned them about their head since (outside). */
  private turnedBy = false;
  /** How they stood before the map was opened. */
  private stood: THREE.Matrix4 | null = null;
  /** Where the room is in their place was worked out again when they were last put somewhere. */
  rehomed = false;
  /** This frame's view shows no body: a ball is drawn at each hand. Said anew each frame. */
  balls = false;
  /** This frame's pane for the left wrist. Said anew each frame. */
  wristPane: WristPane | null = null;
  private laidOn: THREE.Object3D | null = null;
  private readonly hands: Hand[] = [];
  /** How the sticks are held, -1..1: as the keys W S, A D, E Q, and the throttle's. */
  /** lift: the right trigger less the left, pulled at nothing. */
  /** side and throttle: the left stick, which also moves them about; pitch and roll the right; yaw the left too. */
  /** turn: the stick that rolls turns them on foot. brake: 1 while a button that brakes is down. run: 1 while they run. */
  readonly sticks: Sticks = {
    pitch: 0,
    yaw: 0,
    roll: 0,
    throttle: 0,
    side: 0,
    turn: 0,
    brake: 0,
    lift: 0,
    run: 0,
    jump: 0,
  };
  /** What the page asks, and its title. */
  readonly pages = new VrPages();
  private readonly menu: VrMenu;
  private readonly tracked: VrHands;
  private readonly guide = new VrGuide();
  /** On the left forearm, for the other hand to touch. */
  private readonly gadget = new VrGadget({
    menu: () => this.menu.host.toggle(true),
    guide: () => this.guide.open(),
    guided: () =>
      !!this.host.where() && this.hands.some((h) => h.from && !h.from.hand),
  });
  /** Buttons seen pressed, told once each. */
  private readonly seen = new Set<string>();
  /** When the controllers last pointed, performance.now(). */
  private pointAt = 0;
  /** The left hand is being told of a message until then: nothing else shakes it meanwhile. */
  private buzzes = 0;
  private late: (() => void)[] = [];
  /** How they were last frame (null: the first). */
  private was: "stand" | "sit" | "hang" | null = null;
  private readonly speed: VrSpeed;
  private readonly draws: VrBackend;
  private readonly eyes = new THREE.PerspectiveCamera(60, 1, 0.1, 5e12);
  /** Where the player waits while there is no world to show: a plain room, and a board on its wall that says so. */
  private readonly blank = new THREE.Scene();
  private readonly room = plainRoom();
  private readonly waiting = new Board(1.2, 0.3, 960, 240);
  /** The room is on show with nothing in it to press: the player's hands and watch aren't drawn there. */
  private waits = false;
  /** Under it, while the graphics are measured: what else they can choose. */
  private readonly choices = new Board(0.9, 0.1, 720, 80);
  private waitAt = -1;
  private pulled = false;
  /** No VR here, or not on this page any more: it is played flat. */
  private none = false;
  /** Since it was asked for: not yet running, and called off before it was. */
  private starting = false;
  private off = false;
  /** The try now starting is made again by itself, with no press (onceMore). */
  private retrying = false;
  /** Frames drawn since it was asked for. */
  private drawn = 0;
  /** Of this session: a picture has been begun; and the game or the player has asked for its end. */
  private tried = false;
  private quit = false;
  private readonly warming: VrWarm;
  private readonly unseen: VrAhead;
  /** What is built is drawn once behind the waiting room. */
  readonly firsts: VrFirsts;
  private readonly quads: VrLayers;
  /** Less sharp for a moment, and the part of the picture then drawn (WebGL only). */
  readonly ease = new Easing();
  private readonly part: Part | null = null;
  private readonly warp: VrWarp | null = null;
  /** Whether this session was asked for with Space Warp. */
  warps = false;
  /** Space Warp off for a while, and on again. The player's setting stays. */
  pauseWarp(paused: boolean) {
    if (this.warp) this.warp.paused = paused;
  }
  check: VrCheck | null = null;
  /** How much of the headset's picture this session is drawn at (vrSharp.ts). */
  sharp = 1;
  /** The player has been given a place this session. */
  private placed = false;
  /** What was drawn last was a place to be in, and not the room where one waits. */
  showing = false;
  /** A money shot is on: the wrist is put away. */
  hushed = false;
  /** Drawn in place of everything, the player standing in the middle of it (the beaming tunnel). */
  instead: THREE.Scene | null = null;
  /** The pictures of the session, at rest, for the button's line. */
  private readonly played = frames.tally(5);
  /** Whether the ship's own site is where the player stands, rather than beside the ship. */
  onSite = true;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly button: HTMLButtonElement,
    private readonly host: VrHost,
    ahead: Ahead,
  ) {
    this.rig.add(this.eyes, this.tunnel.mesh);
    cardsInHeadset({
      tell: (words, card, instead) =>
        this.tell(words, long(words), { card, instead }),
      gone: (card, after) => this.gadget.log.gone(card, after),
      waits: (c) => this.busy && !this.gadget.knows(c),
    });
    this.rig.matrixAutoUpdate = this.place.matrixAutoUpdate = false;
    this.draws = backendChoice!.prepare(renderer);
    onNewPage(
      () => {
        this.none = true; // (no more tries on this page; the session stays, to be carried over to the next)
        void drawAnew();
      },
      () => {
        void renderer.xr
          .getSession()
          ?.end()
          .catch(() => {});
        this.exhausted();
      },
    );
    this.speed = new VrSpeed(renderer, this.draws);
    this.unseen = new VrAhead(renderer);
    this.firsts = new VrFirsts(renderer);
    this.warming = new VrWarm(renderer, this.speed, ahead, (why) =>
      host.failed(why),
    );
    this.tracked = new VrHands(renderer, this.rig, this.hands);
    this.quads = new VrLayers(renderer);
    if (!this.draws.gpu) {
      this.part = new Part(renderer);
      this.warp = new VrWarp(renderer);
      this.warp.onFail = (picked) => {
        this.warps = false;
        if (picked) this.tell("Space Warp failed and is off again");
      };
    }
    this.menu = new VrMenu(
      this.tracked.menu(host.menu, host, () => this.recenter()),
      (side) => {
        const h = this.hands.find((x) => x.from?.handedness === side);
        return h && this.tracked.pad(h);
      },
    );
    const white = new THREE.MeshBasicMaterial({ color: 0xbfe0ff });
    const grip = new THREE.MeshBasicMaterial({ color: 0x3b4450 });
    for (const i of [0, 1]) {
      const ray = renderer.xr.getController(i);
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0012, 0.002, 1, 6)
          .rotateX(Math.PI / 2)
          .translate(0, 0, -0.5),
        white,
      );
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.006, 12, 8),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          depthTest: false,
        }),
      );
      dot.renderOrder = 1001; // (over a board that is over everything)
      const held = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.018, 0.11, 12)
          .rotateX(Math.PI / 2)
          .translate(0, 0, 0.06),
        grip,
      );
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(0.03, 16, 12),
        white,
      );
      ball.position.copy(palmOf(new THREE.Matrix4()));
      const h: Hand = {
        closed: false,
        hold: null,
        poked: false,
        curl: { grip: 0.2, point: 0, thumb: 0.5 },
        fit: null,
        ray,
        from: null,
        beam,
        dot,
        grip: held,
        ball,
        held: null,
        down: false,
        tapped: false,
        keys: [],
        lower: null,
        menu: false,
        stick: false,
      };
      beam.name = "hand's beam"; // (the log says what came late by these)
      dot.name = "hand's dot";
      held.name = "hand's grip";
      ball.name = "hand's ball";
      ray.add(beam, dot, held, ball);
      ray.addEventListener("connected", (e) => {
        // (a look's source is only for its pinch: vrHands.ts)
        h.from = e.data.targetRayMode === "transient-pointer" ? null : e.data;
        this.tracked.found(h);
      });
      ray.addEventListener("selectstart", () => {
        h.tapped = true;
      }); // a quick pull can begin and end between two frames
      ray.addEventListener("disconnected", () => {
        if (this.tracked.lost(h)) return;
        h.held?.drop?.();
        h.hold?.drop();
        h.from = h.held = h.hold = null;
        h.down = h.closed = false;
      });
      this.rig.add(ray);
      this.hands.push(h);
    }
    // The world is +Y up in the headset's space, as three.js has it. Cameras are updated here, not by the renderer (see render).
    const xr = renderer.xr;
    xr.cameraAutoUpdate = false;
    xr.setReferenceSpaceType("local-floor");
    if (vrFirst()) this.lower(); // before anything is built: some of it keeps the quality it is built with
    button.onclick = () => void this.enter();
    void navigator.xr?.isSessionSupported("immersive-vr").then((ok) => {
      vrStep(ok ? "ready" : "says there is no headset");
      this.none = !ok;
      this.say(ok ? "Enter VR" : "No headset found");
    });
    this.none = !navigator.xr;
    this.say(this.none ? "No VR in this browser" : "Enter VR");
    this.blank.background = new THREE.Color(0x05080f);
    this.blank.add(this.room);
    this.room.add(this.waiting.mesh);
    this.choices.mesh.position.y = -0.23;
    this.choices.mesh.visible = false;
    this.waiting.mesh.add(this.choices.mesh);
  }

  /** The flat game's quality, while the headset has the lowest. The player's choice itself (settings.mode) is left alone. */
  private lowered = false;
  private lower() {
    this.lowered = true;
    this.taken = vrLook();
    usePreset(VR_LOOKS[vrLook()], true, "mobile");
  }
  /** The level taken up: one chosen in here waits for Apply. */
  taken = vrLook();
  /** Take up the quality setting: on the way in, and on Apply in here. */
  relook() {
    // With the player in their place: not in the middle of a picture, and behind the room where one waits.
    if (this.on && this.placed) this.change = "asked";
    else this.takeLook();
  }
  private takeLook() {
    this.lower();
    this.takeRate();
    this.foveate();
    return this.host.quality();
  }
  /** The level's coarser edges, on the headset's layer. Not where three.js's own buffer is drawn into: that takes a figure only once. */
  foveate() {
    if (!this.on || !straight) return;
    const { coarse } = LEVEL_HAS[this.taken];
    this.renderer.xr.setFoveation(vrPrefs.foveationOff ? 0 : coarse);
  }
  /** Another quality is being taken up where the player is: the waiting room is shown until it is built. */
  private change: "asked" | "building" | null = null;
  /** The waiting room is shown for something else that takes a while, and says this. */
  holds: string | null = null;
  /** What is told is shown just now. */
  private told = false;
  /** What a wait has to say, under that. */
  private foot = "";
  /** They play: not in the waiting room, on the title, in a scene, or with the headset off. Before that nothing is told. */
  private get plays() {
    if (!this.showing || this.instead || this.hushed || this.away) return false;
    return !!this.host.building() || !!this.host.where();
  }
  /** Left only to come back in: the flat picture keeps the headset's level, so that nothing is built twice. */
  private returning = false;
  /** They stay on the page after all. */
  stays() {
    this.returning = false;
    if (!this.busy) this.restore();
  }
  private restore() {
    if (!this.lowered) return;
    usePreset(settings.mode);
    this.lowered = false;
    this.host.quality();
  }

  /** The refresh rates this headset lets a page choose from, Hz, slowest first; none where it doesn't. */
  get rates(): number[] {
    const s = this.renderer.xr.getSession();
    return s && "updateTargetFrameRate" in s
      ? [...(s.supportedFrameRates ?? [])].sort((a, b) => a - b)
      : [];
  }
  /** Pictures a second the game is asked for: half as many where the headset makes up every other one. */
  get due() {
    return (this.rate || 72) / (this.warp?.drawing ? 2 : 1);
  }
  /** What it was last asked for, until it says itself. */
  private asked = 0;
  get rate() {
    return this.asked || (this.renderer.xr.getSession()?.frameRate ?? 0);
  }
  /** What it ran at by itself when it was entered. */
  private ownRate = 0;
  /** The rate they chose, else the level's if the headset offers it, else its own. */
  takeRate() {
    const { hz } = LEVEL_HAS[this.taken];
    const to = vrPrefs.hz || (this.rates.includes(hz) ? hz : this.ownRate);
    if (to && to !== this.rate) void this.setRate(to);
  }
  /** Ask for a rate: the nearest there is. The headset may still go its own way, when it is hot. */
  async setRate(hz: number) {
    const s = this.renderer.xr.getSession();
    const all = this.rates;
    if (!s || !all.length) return;
    const to = all.reduce((a, b) =>
      Math.abs(b - hz) < Math.abs(a - hz) ? b : a,
    );
    this.asked = to;
    try {
      await s.updateTargetFrameRate(to);
      vrStep("refresh rate", `asked ${to}, is ${s.frameRate}`);
    } catch (e) {
      vrStep("refresh rate", `${to} refused: ${(e as Error).message}`);
      if (this.asked === to) this.tell("The headset kept its refresh rate");
    }
    if (this.asked === to) this.asked = 0;
  }

  /** Told when it is put on or taken off, or its own menu is over the game. */
  onChange: (() => void) | null = null;
  /** The same, for whoever counts pictures (app/deviceTest.ts). */
  onAway: (() => void) | null = null;
  /** It is on, but nobody looks at the game in it. */
  get away() {
    const s = this.renderer.xr.getSession();
    return !!s && s.visibilityState !== "visible";
  }
  /** In the headset, or on the way in. */
  get busy() {
    return this.on || this.starting;
  }
  get on() {
    return this.renderer.xr.isPresenting;
  }
  /** How many dots high an eye's picture is (null: no headset has the view). */
  get dots(): number | null {
    if (!this.on) return null;
    const l = this.renderer.xr.getBaseLayer() as {
      textureHeight?: number;
      framebufferHeight?: number;
    } | null;
    return l?.textureHeight ?? l?.framebufferHeight ?? null;
  }
  /** The angle one eye sees from top to bottom, degrees (null: no headset has the view). */
  get eyeFov(): number | null {
    if (!this.on) return null;
    const e =
      this.renderer.xr.getCamera().cameras[0]?.projectionMatrix.elements;
    if (!e) return null;
    const half = Math.atan((1 + e[9]) / e[5]) + Math.atan((1 - e[9]) / e[5]);
    return (half * 180) / Math.PI;
  }
  /** How much of the picture is drawn, each way: sharpness set lower since they came in counts at once, a higher one from the next time. */
  private get less() {
    return this.part ? Math.min(1, sharpness() / this.sharp) : 1;
  }
  /** Of its dots, how many high what is drawn is. */
  get drawnDots() {
    return this.dots && this.dots * this.less;
  }
  private say(s: string) {
    this.button.textContent = s;
  }

  get wanted() {
    return !this.none && vrFirst();
  }

  /** Back to the page: something there needs the player, or there is nothing to see. */
  leave(why: string) {
    this.returning = why === "settings";
    if (this.on || this.starting) {
      vrStep("leaving", why);
      this.quit = true;
      if (!why.endsWith(" stopped")) vrAt(null);
    } // (stopped: the picture failed)
    this.off = this.starting;
    if (!this.on) return;
    // (Not in the middle of a picture, as a button pressed in there has it: what is left to do of that asks the headset more.)
    const s = this.renderer.xr.getSession();
    setTimeout(() => void s?.end().catch(() => {})); // (over already)
  }

  /** Into the headset on the way to a ship, if that is how the player wants it. */
  go() {
    // Too long after the press, the browser would only refuse: the button is there to press.
    const late = !this.busy && navigator.userActivation?.isActive === false;
    if (this.wanted && !late) return void this.enter();
    vrStep(
      "played flat",
      this.none ? "no VR" : this.wanted ? "no press" : "box unticked",
    );
    if (!this.busy) this.restore();
  }

  /** Has to be called from a press, or soon after one. */
  async enter() {
    if (this.none) return vrStep("not tried: no VR");
    if (this.on || this.starting) return;
    watchVr(); // (the errors of loading don't count against those of the try)
    this.starting = true;
    this.returning = false;
    const retrying = this.retrying;
    this.retrying = false;
    const warped = warpFeature(this.draws.both).length > 0;
    vrStep(
      "trying",
      `${this.draws.name}, both eyes ${this.draws.both}, Space Warp ${warped}`,
      true,
    );
    this.off = this.placed = this.arrived = this.again = false;
    this.drawn = this.homed = 0;
    this.tried = this.quit = false;
    this.warming.reset("another session");
    this.change = this.check = this.holds = null;
    this.foot = "";
    this.hushed = this.told = false;
    this.gadget.log.clear();
    retellCards();
    this.waitAt = -1;
    this.pages.reset();
    this.stood = this.was = null;
    this.late = [];
    this.speed.reset();
    this.ease.reset();
    let s: XRSession | null = null;
    let over = false;
    const at = (step: string) => {
      vrAt(
        step,
        this.draws.gpu
          ? "gpu"
          : warped
            ? "warp"
            : VR_SAFE
              ? "safe"
              : MULTIPASS
                ? "multi"
                : "single",
      );
      vrStep(step);
    };
    try {
      at("asking for a session");
      const ask: XRSessionInit = {
        optionalFeatures: [
          "local-floor",
          "hand-tracking",
          // (not with WebGPU: its other layers aren't used there, and are experimental)
          ...(this.draws.gpu ? [] : LAYERS),
          ...warpFeature(this.draws.both),
        ],
        ...this.draws.features,
      };
      // (asked for in the press on the title, before the game was there: title/front.ts)
      const pressed = await takeVr(ask);
      s = pressed ?? (await navigator.xr!.requestSession("immersive-vr", ask));
      this.onSite = true;
      this.tracked.start(s);
      typeIn(s);
      s.addEventListener("end", () => {
        over = true;
        setTimeout(() => {
          if (!this.busy && !this.returning) this.restore();
          this.onChange?.();
        });
        /* (three.js puts its own size back first) */ fxStraight(false);
        vrWorn(null);
        this.quads.end();
        this.warp?.end();
        typeIn(null);
        this.check = null;
        this.gadget.log.clear();
        this.warming.reset("the session is over"); // (or it would go on, and be missing on the flat screen)
        this.draws.stop(this.quit && !this.tried);
        this.rig.removeFromParent();
        this.place.removeFromParent();
        // (WebGPU: also one that never drew, kept off the page so that why it failed stays there)
        if (!this.drawn && !this.draws.gpu) return;
        if (this.drawn) /* what went wrong stays on show */ this.report();
        vrStep(
          "session over",
          `${this.drawn} frames; ${this.button.textContent}`,
          !this.drawn,
        );
      });
      s.addEventListener("visibilitychange", () => {
        vrStep("session is", s!.visibilityState);
        this.onChange?.();
        this.onAway?.();
      });
      at("setting the session up");
      this.relook();
      const sharp = (this.sharp = sessionSharp());
      this.renderer.xr.setFramebufferScaleFactor(sharp);
      this.draws.before(sharp);
      this.played.clear();
      this.draws.probe(s);
      this.renderer.xr.setFoveation(1); // (three.js's own, for its buffer: the last session may have left another)
      await this.renderer.xr.setSession(s);
      // Its hands and controllers came before three.js listened for them.
      // (three.js reads only these two of the event, and takes no hand twice)
      if (pressed?.inputSources.length)
        s.dispatchEvent(
          Object.assign(new Event("inputsourceschange"), {
            session: s,
            added: [...s.inputSources],
            removed: [],
          }),
        );
      // The headset's own recenter moves the room's origin: where their head was measured from is no longer there.
      this.renderer.xr
        .getReferenceSpace()
        ?.addEventListener("reset", () => this.recenter());
      this.draws.start();
      this.foveate();
      if (!straight && !this.draws.gpu)
        vrStep("foveation by level not applied", "not drawn straight", true);
      const warps = this.warp?.start(s);
      this.warps = wantsWarp();
      if (warps) this.tell(warps, 9_000);
      fxStraight(true);
      vrWorn(() => this.leave("back to the flat screen"));
      keepVr({ rates: this.rates });
      this.ownRate = s.frameRate ?? 0;
      this.takeRate();
      at("waiting for the first frame");
      watchForFrames(
        s,
        () => this.drawn,
        () => {
          const why = "no picture in 20 s";
          if (this.draws.gpu) return noWebgpu(why);
          const next = noWebgl(why, warped);
          if (next === "here") void this.onceMore(s!);
          else if (!next) {
            void s!.end().catch(() => {});
            this.exhausted();
          }
        },
      );
      if (this.off) void s.end();
    } catch (e) {
      console.error("VR did not start", e);
      // (in full, and whatever else has been said: the reports from a headset are all there is to go by)
      vrStep(
        "VR did not start",
        `${(e as Error).name}: ${(e as Error).message}, drawing with ${this.draws.name}, both eyes ${this.draws.both}, asked for ${JSON.stringify(s ? s.enabledFeatures : "no session")}`,
        true,
      );
      vrTellKept();
      const ended = over; // (ending it below says so at once in some browsers)
      // (Space Warp that only the level wanted is left out without a word)
      if (!warped || chose("drawing"))
        this.say(`VR did not start: ${(e as Error).message}`);
      this.quit = false; // (it failed)
      this.draws.stop();
      // (for WebGPU, a session that is there already says nothing either: noSession)
      const { name } = e as Error;
      if (
        name === "NotAllowedError" ||
        (this.draws.gpu && name === "InvalidStateError")
      )
        vrAt(null);
      // With a session had, what is thrown is the drawing's doing, unless the headset ended it meanwhile.
      const fault =
        !!s && !ended && (this.draws.gpu || name !== "NotAllowedError");
      let next: ReturnType<typeof noWebgl> = "";
      if (this.draws.gpu) {
        if (!s) noSession(e as Error);
        else if (fault) {
          noWebgpu(`${name}: ${(e as Error).message}`);
          next = "page";
        }
      } else if (fault) {
        next = noWebgl(`${name}: ${(e as Error).message}`, warped);
        if (!next) this.exhausted();
      }
      if (next === "here" && !this.off) return this.onceMore(s!);
      // (kept for the next page: one loaded again while it is on may be given it)
      if (next !== "page") void s?.end().catch(() => {});
      if (retrying && !s) {
        vrStep("not without a press", name, true);
        vrAt(null);
        offerBack();
      }
    }
    this.starting = false;
    if (!this.on) this.restore();
  }
  /** No step left: what each failed with is on the page, with the way back in. The next load is as this one. */
  private exhausted() {
    vrAt(null);
    vrDownNext("safe");
    offerBack(vrFaults());
  }
  /** The session ended and asked for again, as what is chosen now asks for it. */
  private async onceMore(s: XRSession) {
    vrAt(null);
    await s.end().catch(() => {});
    this.starting = false;
    this.retrying = true;
    await this.enter();
  }
  /** How fast it went, where it can be read with the headset off. */
  private report() {
    if (this.none) return; // (why there is no VR stays on show)
    const { n, ms, work } = this.played;
    this.say(
      ms > 1000
        ? `Enter VR (last time: ${Math.round((1000 * n) / ms)} frames a second, ${(work / n).toFixed(1)} ms each in the game)`
        : "Enter VR",
    );
  }
  /** The page asks something, which the boards show (vrPage.ts); but that the game has stopped needs the page. (A title can hold a ship's name, so it isn't told.) */
  ask(title: string) {
    if (title.endsWith(" stopped")) this.leave("the game stopped");
    else if (this.busy) vrStep("asks");
  }
  /** Whether the world can be drawn yet: the flat picture's, or a headset's once the player has a place in it. */
  get canWarm() {
    return !this.busy || this.placed;
  }
  /**
   * On the way in, up to the headset's first few pictures. The game holds its own work back until they are out: the
   * loading view is then what is on show while it works, where there was blackness.
   */
  get settling() {
    return this.busy && this.drawn < 10;
  }
  /** A part of the picture can be drawn, so its sharpness can be measured. */
  get partial() {
    return !!this.part;
  }
  /** Where they are, for the log's line on speed. */
  set where(f: () => string) {
    this.speed.where = f;
  }
  /** True: the scene's shaders are built, draw it (vrWarm.ts). */
  warmed(scene: THREE.Scene, stage: (build: Ask) => void) {
    const { rig, place } = this;
    const built = this.warming.ready(scene, this.eyes, (build) => {
      // (Their hands and what stands there with them too, which are in the waiting room now: another scene has other lights,
      // and three works out all that is in it by itself.)
      const from = [rig, place].map((o) => ({ o, parent: o.parent }));
      scene.add(rig, place);
      // (What is hidden for now too: a hand's dot, the dark edges. What is hidden isn't asked for.)
      const hidden: THREE.Object3D[] = [];
      for (const g of [rig, place])
        g.traverse((o) => {
          if (o.visible) return;
          o.visible = true;
          hidden.push(o);
        });
      try {
        stage(build);
      } finally {
        for (const o of hidden) o.visible = false;
        for (const { o, parent } of from)
          if (parent) parent.add(o);
          else o.removeFromParent();
      }
    });
    if (built && this.change === "building") this.change = null;
    return built;
  }
  /** This scene is another one from now on: the next time it is waited for, all of it is asked for again. */
  anew(scene: THREE.Scene) {
    this.warming.anew(scene);
  }
  /** Done when nothing of this scene is being built any more. */
  whenBuilt(scene: THREE.Scene, f: () => void) {
    this.warming.whenBuilt(scene, f);
  }
  /** What was warmed in another era (a session, a quality) has to be again. */
  get era() {
    return this.warming.era;
  }
  /** A pane as the watch's and the lessons' are, which is never shown. */
  private readonly pane = new Glass(0.1, 0.1, 16);
  /** One as vrBeside.ts has, never shown either. */
  private readonly blink = new Blink();
  /** A stand-in for the menu's and the question boards, and one for the panes, to be drawn once with the rest: their shaders are built then. */
  boards() {
    const like = this.menu.board.mesh.clone();
    like.visible = true; // (the menu's is hidden while the quality changes)
    const pane = this.pane.group.clone();
    pane.traverse((o) => (o.visible = true));
    // (the blink hangs in the scene, and only for as long as it is seen)
    const blink = this.blink.mesh.clone();
    blink.visible = true;
    return [like, pane, blink, ...this.quads.holes([this.menu.board.mesh])];
  }
  /**
   * Something to tell the player: into the log at the left wrist (vrGadget.ts), which is shown as it comes, or once they
   * play. What is said aloud doesn't wait for that: it is over by then.
   */
  tell(text: string, ms = 5000, how?: Telling) {
    if (!this.busy || !text) return;
    if (!how?.spoken || this.told) this.gadget.log.add(text, ms, how);
    else vrStep("said, not shown", `${text.length} letters`, true);
  }
  /** What makes them wait: on the waiting room's board, if they are in it. Later nobody needs it. */
  waitsFor(text: string) {
    if (this.plays) this.tell(text);
    else this.foot = text;
  }
  /** A place in the game is on show, or about to be: not the room where one waits. */
  private get inGame() {
    const shows = this.showing || !!this.instead;
    return shows && (!!this.host.building() || !!this.host.where());
  }
  private unfolded = 0;
  /**
   * A board of the page's unfolds out of the watch's face, over it and in its plane, as large as the face (vrPage.ts lays
   * it out so): it goes and turns only as the wrist does. While that arm isn't seen, it waits.
   */
  private readonly wear = (o: THREE.Object3D) => {
    const fresh = !o.parent;
    if (fresh) this.unfolded = 0;
    const k = (this.unfolded += (1 - this.unfolded) * 0.16);
    const scale = FOLDED + (WORN - FOLDED) * k;
    if (!this.onWatch(o, scale)) return;
    if (fresh)
      vrSound(
        "question",
        earsLive() ? o.getWorldPosition(new THREE.Vector3()) : undefined,
      );
  };
  /** Lay something on the watch's face, made so much of its size. false, and it is taken away: that arm isn't seen. */
  private onWatch(o: THREE.Object3D, scale: number) {
    const left = this.hands.find((h) => h.from?.handedness === "left");
    if (!left?.ray.visible || this.hushed || !this.placed) {
      o.removeFromParent();
      return false;
    }
    const size = new THREE.Vector3();
    this.gadget
      .face(left.ray, new THREE.Matrix4())
      .decompose(o.position, o.quaternion, size);
    o.position.add(
      new THREE.Vector3(0, 0, LIFT)
        .multiplyScalar(size.x)
        .applyQuaternion(o.quaternion),
    );
    o.scale.setScalar(size.x * scale);
    this.rig.add(o);
    return true;
  }
  /** The game's pane at the wrist is put there, or taken away. */
  private layWrist() {
    const pane = this.modal || this.waits ? null : this.wristPane;
    this.wristPane = null;
    if (this.laidOn && this.laidOn !== pane?.object)
      this.laidOn.removeFromParent();
    this.laidOn = pane?.object ?? null;
    if (pane) this.onWatch(pane.object, pane.scale);
  }
  /** A board of the page's that isn't at the watch: on the room's wall, a little under the eyes. */
  private onWall(o: THREE.Object3D) {
    if (this.showing && !this.pages.alone) return this.front(o, 1.35, -0.12);
    const { room } = this;
    room.updateMatrixWorld(true);
    o.position.set(0, this.waiting.mesh.position.y - 0.12, 0.02 - WALL);
    room.localToWorld(o.position);
    o.quaternion.copy(room.quaternion);
    this.rig.add(o); // (in there the headset's space is the scene's)
    vrSound("question", o.getWorldPosition(new THREE.Vector3()));
  }
  /** The room is turned to them as they come into it, and stays so: its far wall is ahead, the waiting board at their eyes. */
  private faceRoom() {
    const { room, drawn } = this;
    const fresh = this.waitAt < 0 || drawn - this.waitAt > 1;
    this.waitAt = drawn;
    if (!fresh && drawn >= 4) return;
    // (what hung on the wall where it was is hung anew)
    if (fresh && drawn > 3) this.pages.reset();
    const head = this.renderer.xr.getCamera();
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
    room.position.set(head.position.x, 0, head.position.z);
    room.rotation.set(0, Math.atan2(-f.x, -f.z), 0);
    this.waiting.mesh.position.set(
      0,
      drawn ? head.position.y : 1.4,
      0.25 - WALL, // (well clear of the wall)
    );
  }
  /** Hang a board where the player now looks, level, so many metres off. */
  private front(o: THREE.Object3D, far: number, up: number) {
    if (this.drawn < 3) {
      this.late.push(() => this.front(o, far, up));
      return;
    } // where they look isn't known yet
    const head = this.renderer.xr.getCamera();
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
    const a = Math.atan2(-f.x, -f.z);
    o.position.set(
      head.position.x - Math.sin(a) * far,
      head.position.y + up,
      head.position.z - Math.cos(a) * far,
    );
    o.rotation.set(0, a, 0);
    this.rig.add(o);
    vrSound("question", o.getWorldPosition(new THREE.Vector3()));
  }

  /**
   * Stand the player somewhere, and put the game's camera at their head: what depends on where one looks from (the
   * ground's detail, stars, dust) follows it. at, up, ahead: render space, the place of the feet and the way forward.
   */
  stand(camera: THREE.PerspectiveCamera, at: Vec3, up: Vec3, ahead: Vec3) {
    const y = new THREE.Vector3(...up);
    const z = new THREE.Vector3(...ahead).negate();
    const x = new THREE.Vector3().crossVectors(y, z).normalize();
    z.crossVectors(x, y);
    this.put(
      camera,
      new THREE.Matrix4().makeBasis(x, y, z).setPosition(...at),
      "stand",
    );
  }
  /** Sit them somewhere, their eyes at `at` when they sit still: capsule axes, and the capsule's place in the scene. */
  sit(
    camera: THREE.PerspectiveCamera,
    capsule: THREE.Matrix4,
    at: THREE.Vector3,
    ahead: THREE.Quaternion,
  ) {
    this.put(
      camera,
      new THREE.Matrix4()
        .compose(at, ahead, new THREE.Vector3(1, 1, 1))
        .premultiply(capsule),
      "sit",
    );
  }
  /** Afloat: their eyes at the origin of a place when they hold still, ahead its −Z. */
  hang(camera: THREE.PerspectiveCamera, place: THREE.Matrix4) {
    this.put(camera, place, "hang");
  }
  /** Stand them at a place of the scene that is worked out elsewhere: feet at its origin, ahead its −Z. */
  standAt(camera: THREE.PerspectiveCamera, place: THREE.Matrix4) {
    if (this.turnedBy) this.lay(); // (such a place turns by itself)
    this.put(camera, place, "stand");
  }
  /** Where the head is in that place, and which way it looks there (about up, to the left). */
  headIn() {
    const head = this.renderer.xr.getCamera();
    const p = head.position.clone().applyMatrix4(this.home);
    const f = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(head.quaternion)
      .transformDirection(this.home);
    return { x: p.x, z: p.z, yaw: Math.atan2(-f.x, -f.z) };
  }
  /** The head in that place, into `out` (no allocation). */
  headInto(out: THREE.Vector3) {
    return out
      .copy(this.renderer.xr.getCamera().position)
      .applyMatrix4(this.home);
  }
  /** The eyes in that place, the way they look, and that about up alone, to the left. */
  headAt() {
    const head = this.renderer.xr.getCamera();
    return {
      at: head.position.clone().applyMatrix4(this.home),
      look: new THREE.Quaternion()
        .setFromRotationMatrix(this.home)
        .multiply(head.quaternion),
      yaw: this.headIn().yaw,
    };
  }
  /** Turn the player (rad, to the left) where they stand: about their head, so that only the world turns. */
  turn(by: number) {
    const { x, z } = this.headIn();
    const at = new THREE.Vector3(x, 0, z);
    const m = new THREE.Matrix4().makeRotationY(by);
    m.setPosition(at.clone().sub(at.clone().applyMatrix4(m)));
    this.home.premultiply(m);
    this.turnedBy = true;
  }
  private readonly turned = { yaw: false, pitch: false };
  /** How far the stick turns them this frame (rad, to the left; pitch: forward): in steps, or smoothly. */
  turning(dt: number, axis: "yaw" | "pitch" = "yaw") {
    const x = this.sticks[axis === "yaw" ? "turn" : axis];
    if (!vrPrefs.turn) {
      if (x) this.carried = Math.max(this.carried, Math.abs(x));
      return x * dt * 1.6;
    }
    if (Math.abs(x) < 0.4) this.turned[axis] = false;
    else if (!this.turned[axis] && Math.abs(x) > 0.6) {
      this.turned[axis] = true;
      return (Math.sign(x) * vrPrefs.turn * Math.PI) / 180;
    }
    return 0;
  }
  /** How fast they are carried along this frame, 0..1 (not by their own steps). */
  carried = 0;
  private readonly tunnel = new Tunnel();
  private shake = { k: 0, from: 0, ms: 1 };
  /** What happens to the ship is felt in the hands: staging, the first seconds of a launch, and landing. */
  feel(e: SimEvent) {
    this.speed.mark(e.type);
    if (e.type === "stage" && e.detaches) {
      this.speed.watch("staging");
      this.rumble(0.45, 350);
    } else if (e.type === "tornOff") this.rumble(0.45, 350);
    else if (e.type === "split") this.rumble(0.8, 600);
    else if (e.type === "clampRelease") this.rumble(0.35, 4_000);
    else if (e.type === "touchdown")
      this.rumble(Math.min(0.7, 0.2 + e.speed / 12), 400);
  }
  /** Something blew up close by. k 0..1. */
  blast(k: number) {
    this.rumble(0.8 * k, 450);
  }
  /** Both controllers shake: k 0..1 at first, fading out over ms. */
  rumble(k: number, ms: number) {
    const left = this.shaking();
    if (vrPrefs.rumble && k > left)
      this.shake = { k, from: performance.now(), ms };
  }
  private shaking() {
    const { k, from, ms } = this.shake;
    return k * Math.max(0, 1 - (performance.now() - from) / ms);
  }
  private bodyYaw = 0;
  private bodyAt = 0;
  /** Their own body, to be put on a model once they have been given their place this frame. how: but for a seat. */
  body(how: "stand" | "hang"): Omit<Worn, "speed"> {
    const head = this.renderer.xr.getCamera();
    const at = head.position.clone().applyMatrix4(this.home);
    // Which way they face, also when they look at their feet or at the sky.
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(head.quaternion);
    const level = Math.hypot(f.x, f.z);
    up.multiplyScalar(-f.y);
    f.multiplyScalar(level).add(up).transformDirection(this.home);
    const off = Math.atan2(-f.x, -f.z) - this.bodyYaw;
    const now = performance.now();
    // The body comes after the head, once that has turned far enough.
    const over = Math.atan2(Math.sin(off), Math.cos(off));
    const dt = Math.min(0.1, (now - this.bodyAt) / 1000);
    if (Math.abs(over) > 1.2) this.bodyYaw += over - Math.sign(over) * 1.2;
    else if (Math.abs(over) > 0.25) this.bodyYaw += over * Math.min(1, dt * 4);
    this.bodyAt = now;
    if (this.how === "stand")
      this.tall = Math.max(this.tall, Math.min(2.1, at.y));
    const hands: Worn["hands"] = [null, null];
    const curls: Worn["curls"] = [null, null];
    for (const h of this.hands) {
      const i =
        h.from?.handedness === "left"
          ? 0
          : h.from?.handedness === "right"
            ? 1
            : -1;
      h.grip.visible = i < 0;
      if (i < 0 || !h.ray.visible) continue;
      const held = h.hold?.at?.();
      hands[i] =
        h.fit?.at(h.ray.matrixWorld) ??
        (held ? palmAt(h.ray.matrixWorld, held) : h.ray.matrixWorld);
      curls[i] = h.curl;
    }
    return {
      place: this.place.matrixWorld,
      head: at,
      yaw: this.how === "sit" ? 0 : this.bodyYaw,
      hands,
      curls,
      strap: (fore, hand) => this.gadget.strap(fore, hand, this.rig),
      tall: this.tall,
      how: this.how === "sit" ? "sit" : how,
      light: LIGHT[this.how],
      lamp: this.lamp,
      legs: this.legs,
      room: this.walls,
    };
  }
  /** Where a hand is and points (−Z), world, and its controller. at is the same matrix each time. */
  hand(side: "left" | "right") {
    const h = this.hands.find((x) => x.from?.handedness === side);
    return h?.ray.visible
      ? { at: this.tracked.at(h), pad: this.tracked.pad(h) }
      : null;
  }
  /**
   * Where the watch's body is on the left forearm (world), for the drum that folds into it; false: there is no watch now
   * (that hand isn't seen, or nothing of the gadget is drawn), and the drum is not to be drawn there either.
   */
  watch(to: THREE.Matrix4) {
    const left = this.hands.find((h) => h.from?.handedness === "left");
    if (!left?.ray.visible || this.hushed || !this.placed) return false;
    const head = this.renderer.xr.getCamera();
    this.gadget.body(left.ray, head, to).premultiply(this.rig.matrixWorld);
    return true;
  }
  /** They have no controllers, only hands. */
  get bare() {
    return this.tracked.any;
  }
  /** How their legs are where they sit (seatLegs.ts). */
  legs: readonly [number, number] | undefined;
  /** The walls of the cabin they are in (app/vrPod.ts). */
  walls: Worn["room"];
  /** How bright the lamps are where they float. */
  lamp = 1;
  /** How high their eyes are when they stand. */
  tall = 1;
  /** Where they are and the way they look is the middle, and ahead, from now on. */
  recenter() {
    this.homed = 0;
    this.stood = null;
  }
  /** Another place on their feet: ahead in it is ahead in the room, whichever way the stick had turned them. */
  lay() {
    this.again = true;
  }
  private laid(stands: boolean) {
    const { x, y, z, yaw } = this.origin;
    const floor = vrPrefs.sitting ? y - STOOD : 0;
    return new THREE.Matrix4()
      .makeRotationY(yaw)
      .setPosition(x, stands ? floor : y, z)
      .invert();
  }
  /** How far the stick has turned them on their feet, about where their head was: for a place that takes that over. */
  get swung() {
    return this.home.clone().multiply(this.laid(this.how === "stand").invert());
  }
  /** To the map, and back to how they stood. */
  aside(on: boolean) {
    const { stood } = this;
    this.stood = on && this.how === "stand" ? this.home.clone() : null;
    if (!on && stood) {
      this.home.copy(stood);
      this.turnedBy = true;
    } else this.lay();
  }
  get eyesAt() {
    return vrPrefs.sitting ? STOOD : this.renderer.xr.getCamera().position.y;
  }
  /** Told once that is done: how high their eyes are above the floor, m. */
  onHome: ((eyes: number) => void) | null = null;
  private put(
    camera: THREE.PerspectiveCamera,
    place: THREE.Matrix4,
    how: "stand" | "sit" | "hang",
  ) {
    if (this.was !== null && this.was !== how) {
      vrSound("travel");
      this.letGo();
    }
    this.was = how;
    const head = this.renderer.xr.getCamera(); // where the headset is in the room this frame
    const stands = how === "stand";
    // (a seat and floating are laid alike: by the eyes, not the floor)
    if (stands !== (this.how === "stand")) this.again = true;
    this.how = how;
    // Wherever in the room they are and whichever way they face is the middle, and ahead. (The first frames may not know yet.)
    const known = this.drawn > 0;
    const measures = known && (this.homed < 5 || !this.arrived);
    this.rehomed = known && (this.homed < 5 || this.again);
    const { origin } = this;
    if (measures) {
      this.homed = Math.min(5, this.homed + 1);
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
      const { x, y, z } = head.position;
      Object.assign(origin, { x, y, z, yaw: Math.atan2(-f.x, -f.z) });
    }
    if (measures || this.rehomed) {
      this.again = this.turnedBy = false;
      this.home.copy(this.laid(stands));
      if (stands) this.tall = this.eyesAt;
      if (this.rehomed && this.homed === 5 && stands)
        this.onHome?.(this.eyesAt);
    }
    this.place.matrix.copy(place);
    this.place.updateMatrixWorld(true);
    this.tracked.pose();
    this.rig.matrix.multiplyMatrices(place, this.home);
    this.placed = true;
    this.rig.updateMatrixWorld(true);
    camera.position.copy(head.position).applyMatrix4(this.rig.matrixWorld);
    camera.quaternion
      .setFromRotationMatrix(this.rig.matrixWorld)
      .multiply(head.quaternion);
  }

  /** What the controllers point at and press. Before the frame's game, which takes the sticks. */
  private point() {
    const now = performance.now();
    if (this.drawn >= 3)
      this.pages.frame(
        now,
        (o) => this.onWall(o),
        this.inGame ? this.wear : null,
      );
    if (this.drawn >= 3) for (const f of this.late.splice(0)) f();
    const dt = Math.min(0.1, (now - this.pointAt) / 1000);
    this.pointAt = now;
    this.showMenu();
    this.showGadget(dt);
    this.showGuide();
    const go = this.choices.mesh.visible;
    const shut =
      !!this.check?.words ||
      (!!(this.change || this.holds) &&
        !this.pages.board &&
        !this.pages.question);
    const loads = go || this.loads;
    // Nothing else is pressed or steered from there: the menu stays open, and so the flight stays held.
    if (shut && !go) {
      for (const s of Object.keys(this.sticks) as (keyof typeof this.sticks)[])
        this.sticks[s] = 0;
      for (const h of this.hands) {
        h.beam.visible = h.dot.visible = h.tapped = false;
        this.menuOnly(h);
      }
      return;
    }
    const building = this.host.building();
    const targets = go
      ? [this.choices.aim]
      : this.modal
        ? this.board
          ? [this.board.aim]
          : []
        : this.placed && !loads
          ? this.host.targets()
          : [];
    const ray = new THREE.Raycaster();
    let free = 0;
    let pulls = 0;
    let runs = false;
    for (const s of Object.keys(this.sticks) as (keyof typeof this.sticks)[])
      this.sticks[s] = 0;
    const find = (h: Hand | null, r: THREE.Raycaster, points = true) => {
      const wrist =
        !shut && (!h || h.from?.handedness === "right") ? [this.wrist] : [];
      return (
        [...(points ? targets : []), ...wrist]
          .map((t) => t(r))
          .filter((a) => a !== null)
          .sort((a, b) => a.far - b.far)[0] ?? null
      );
    };
    for (const h of this.hands) {
      ray.ray.origin.setFromMatrixPosition(h.ray.matrixWorld);
      ray.ray.direction.set(0, 0, -1).transformDirection(h.ray.matrixWorld);
      // From a little behind, so that a finger that has gone through a key still finds it.
      ray.ray.origin.addScaledVector(ray.ray.direction, -BEHIND);
      const points =
        go ||
        this.modal ||
        !building ||
        building.beam(h.from?.handedness ?? "none");
      const aim = this.tracked.aim(
        h,
        ray,
        BEHIND,
        (r) =>
          // (a hand that points at nothing can still answer a card)
          h.ray.visible && !h.hold && (points || this.gadget.asking)
            ? find(h, r, points)
            : null,
        !this.modal && !!building?.floorRing && h.from?.handedness === "right",
      );
      const pad = this.tracked.pad(h);
      const far = aim ? aim.far - BEHIND : 0.12;
      const near = far < 0.1; // near enough for a finger: no beam then
      h.beam.scale.z = Math.max(0.01, far);
      h.beam.visible = points && !h.hold && !(aim && near);
      h.dot.visible = !!aim && !near;
      this.tracked.show(h, far);
      // (a tracked hand's or a look's "select" is not a trigger: vrHands.ts)
      const tapped = h.tapped && !!h.from && !h.from.hand;
      const down = tapped || !!pad?.buttons[0]?.pressed;
      h.tapped = false;
      if (down && !h.down && aim) {
        h.held = aim;
        audio.from(ray.ray.at(aim.far, new THREE.Vector3()), () => aim.press());
        pulse(pad, 0.4, 25);
      } else if (down && h.held?.drag) h.held.drag(ray);
      if (!down) {
        h.held?.drop?.();
        h.held = null;
      }
      h.down = down;
      this.finger(h, aim, far, ray);
      if (shut) continue;
      this.fist(h, aim, far, dt);
      pulls += +down;
      const idle = !aim && !h.held && !h.hold && !building && !loads;
      free += +(down && idle);
      lifts(this.sticks, h.from, pad, idle);
      const keys = [4, 5].map((i) => !!pad?.buttons[i]?.pressed);
      const [x, y] = stickOf(pad);
      const left = h.from?.handedness === "left";
      const side = left ? "left" : "right";
      const known = h.from?.handedness === side; // (else it is no hand's: it only points)
      this.under(
        h,
        keys[0],
        this.menuKey(h),
        building || !known ? null : `${side}Lower`,
      );
      if (keys[1] && !h.keys[1] && !this.pages.board && !this.pages.question) {
        // In the builder B is in and out, or shuts the menu, and Y is undo.
        if (!building) {
          if (known) this.upper(`${side}Upper`);
        } else if (!left) this.does("inOut");
        else if (!this.modal && !loads) this.host.press("y");
      }
      h.keys = keys;
      const stick = !!pad?.buttons[STICK]?.pressed;
      if (building) {
        if (!this.modal && !loads) stickPressed(h, stick, this.host);
        continue; // (its sticks are its own: nothing is flown from there)
      }
      if (stick && !h.stick && known) this.does(act(`${side}Stick`));
      h.stick = stick;
      if (this.modal || loads || !known) continue;
      steers(this.sticks, side, x, y);
      for (const [id, on] of [
        [`${side}Lower`, keys[0]],
        [`${side}Upper`, keys[1]],
        [`${side}Stick`, stick],
      ] as const)
        if (on && act(id) === "brake") this.sticks.brake = 1;
        else if (on && act(id) === "run") runs = true;
        else if (on && act(id) === "action") this.sticks.jump = 1;
    }
    this.sticks.run = +this.run(runs);
    const busy = this.hands.some((h) => h.closed || h.poked);
    this.tracked.look(ray, BEHIND, (r) => find(null, r), busy);
    if (shut) return;
    for (const h of this.hands) {
      const s = this.modal || loads ? null : h.hold?.stick;
      if (!s) continue;
      // On wings a push to a side leans it, and a twist of the wrist is the rudder. (Left counts as 1 for both.)
      const { pitch } = s;
      const to = this.host.wings() ? { pitch, roll: s.yaw, yaw: -s.roll } : s;
      for (const k of ["pitch", "yaw", "roll"] as const)
        if (to[k]) this.sticks[k] = to[k];
    }
    const k = this.shaking();
    if (k > 0.03)
      for (const h of this.hands)
        if (now > this.buzzes || h.from?.handedness !== "left")
          pulse(h.from?.gamepad, k, 60);
    this.tunnel.update(
      dt,
      vrPrefs.edges ? this.carried : 0,
      this.renderer.xr.getCamera(),
    );
    this.carried = 0;
    const held = free > 1 && !this.modal;
    if (held && !this.pulled) this.host.pulled();
    if (free > 1) this.sticks.jump = 1; // (both, held: a longer jump)
    this.pulled = pulls > 0 && (held || this.pulled);
  }

  /** Y or B. Y pulls the ripcord outside a ship and is SAS in one, unless the menu is there to be shut. */
  private upper(id: VrButton) {
    const free = !this.menu.host.open && !this.loads && !this.waitingForWorld;
    if (free && pullsCord(id)) {
      if (this.host.press("y")) return;
      const where = this.host.where();
      if (inShip(where)) return this.does("sas");
    }
    this.does(act(id));
  }

  /** A button has been pressed that is set to do this. With a board to deal with, only what opens and shuts the menu counts. */
  private does(what: VrAct) {
    const menu = this.menu.host;
    if (this.pages.board || this.pages.question) return;
    if (this.menu.trying && !this.waitingForWorld) return;
    if (what === "recenter") this.recenter();
    else if (what === "menu") this.menuPressed();
    else if (what === "inOut" && menu.open) menu.toggle(false);
    else if (menu.open || this.loads) return;
    else if (what === "inOut") this.host.inOut();
    else if (what === "action") this.host.press("a");
    else if (what !== "none" && what !== "brake" && what !== "run")
      this.host.act(what); // (it brakes while it is down; run: below)
  }
  /** The room where one waits for a world is on show: not the title, nor the graphics check, which have their own ways. */
  private get waitingForWorld() {
    return !this.showing && !this.pages.alone && !this.check?.words;
  }
  /** The menu's button: in the waiting room it asks only whether to go on waiting. */
  private menuPressed() {
    const menu = this.menu.host;
    if (this.waitingForWorld) menu.askStop();
    else menu.toggle(!menu.open);
  }
  /** Where nothing else is pressed: the menu's button still asks that. */
  private menuOnly(h: Hand) {
    const pad = this.tracked.pad(h);
    const side = h.from?.handedness;
    const keys = [4, 5].map((i) => !!pad?.buttons[i]?.pressed);
    const menu = this.menuKey(h);
    const set = [`${side}Lower`, `${side}Upper`] as VrButton[];
    const pressed =
      (menu && !h.menu) ||
      set.some((id, i) => keys[i] && !h.keys[i] && act(id) === "menu");
    h.menu = menu;
    h.keys = keys;
    if (pressed && this.waitingForWorld) this.menuPressed();
  }
  /** One press, and they run until they let go of the stick that walks. With no button set to it: that stick pushed all the way. */
  private run(pressed: boolean) {
    const { throttle, side } = this.sticks;
    const l = Math.hypot(throttle, side);
    this.runs = pressed || (this.runs && l > 0.2);
    return this.runs || (!buttonFor("run") && l > RUNS);
  }
  private runs = false;
  /** The room where one waits for the shaders: nothing of what is loading can be seen, so of the buttons only the menu's does anything. */
  private get loads() {
    return !!this.warming.progress || !!this.holds;
  }
  /** The board that has to be dealt with before anything else. */
  private get board() {
    if (this.pages.board) return this.pages.board;
    const { menu } = this;
    return menu.host.open && !this.pages.question && !this.waitingForWorld
      ? menu.board
      : null;
  }
  /** Something has to be dealt with before anything else: a board, or what the watch asks. */
  private get modal() {
    return !!this.board || !!this.pages.question;
  }
  /** It has the controllers. */
  get asking() {
    return this.modal;
  }
  /** A question of the page's is on the watch, or unfolded from it: what else is in that hand is put by. */
  get questioned() {
    return this.pages.questioned;
  }
  /** The menu, hung where the player looks when it opens. */
  private showMenu() {
    const { board, host } = this.menu;
    if (!host.open || this.pages.board || this.pages.question)
      board.mesh.removeFromParent();
    else if (this.waitingForWorld) board.mesh.visible = false;
    else if (this.drawn >= 3) {
      board.mesh.visible = !this.change && !this.holds && !this.check?.words;
      if (!board.mesh.parent) {
        this.menu.reset();
        this.front(board.mesh, 1.1, -0.1);
      }
      this.menu.draw();
    }
  }
  /**
   * The gadget on the left forearm, while there is no board to deal with and that hand holds nothing. Of its log the pane
   * is put away while something is over that hand (a board, or the guide's picture), and
   * what comes then is felt and lit at once, and waits to be read; a card that asks, or its key, still brings it.
   */
  private showGadget(dt: number) {
    const left = this.hands.find((h) => h.from?.handedness === "left");
    const { gadget, plays } = this;
    const bare =
      this.modal ||
      // (hands have no button for the menu: it stays with them)
      (!!this.host.building() && !this.tracked.any);
    const there =
      !!left?.ray.visible && !this.hushed && this.placed && !this.waits;
    this.told = plays && there;
    const card = this.told ? cardAtHand() : null;
    // (one whose turn it is only now)
    if (card && !gadget.log.hasWords(card))
      this.tell(card.words, long(card.words), { card: card.id });
    // (not the builder's or the map's drum: at the palm, it covers nothing of a watch on the forearm)
    const covered = !!this.board || !!this.laidOn || this.guide.shows("left");
    const looked = gadget.looked(this.renderer.xr.getCamera());
    const news = gadget.log.tick(
      dt,
      plays,
      there,
      // (folded into the watch, what is on it waits)
      gadget.hides(covered, card) || !gadget.out,
      looked,
    );
    if (!there || (bare && !card && !(plays && gadget.log.news)))
      return gadget.group.removeFromParent();
    if (gadget.group.parent !== this.rig) this.rig.add(gadget.group);
    gadget.frame(dt, left.ray, left.hold || bare ? null : this.host.gadget(), {
      says: plays,
      card,
      bare,
      holds: !!left.hold,
      covered,
      looked,
    });
    if (!news) return;
    pulse(left.from?.gamepad, 0.8, BUZZ);
    this.buzzes = performance.now() + BUZZ;
    const at = gadget.at(new THREE.Vector3());
    vrSound("message", earsLive() ? at : undefined);
  }
  /** What the controllers do, over the hands, once asked for. Tracked hands have none. */
  private showGuide() {
    const hands = this.hands.flatMap((h) => {
      const side = h.from?.handedness;
      if ((side !== "left" && side !== "right") || h.from?.hand) return [];
      const busy = !!h.hold || (side === "left" && this.gadget.open);
      return [{ side, ray: h.ray, pad: this.tracked.pad(h), busy } as const];
    });
    const off = !this.placed || this.modal || this.hushed || this.waits;
    this.guide.update(
      hands,
      this.renderer.xr.getCamera(),
      off ? null : this.host.where(),
      this.rig,
      !off && this.host.boards(),
    );
  }
  private readonly wrist: Target = (ray) => {
    const a = this.gadget.aim(ray);
    return a && a.far < 0.7 ? a : null;
  };
  /** A menu button of the left hand's own, on headsets that leave it to the page. */
  private menuKey(h: Hand) {
    const side = h.from?.handedness;
    const all = h.from?.gamepad?.buttons ?? [];
    nameButtons(this.seen, side, all);
    if (side !== "left") return false;
    return all.some((b, i) => i >= OTHERS && b.pressed);
  }
  /** The lower button: held, here is the middle. id: which it is, to do what it is set to (null: A and X are the builder's or the map's). menu: a menu button of its own. */
  private under(h: Hand, down: boolean, menu: boolean, id: VrButton | null) {
    const now = performance.now();
    // On foot or outside it jumps as it goes down, and is then held for the jump.
    const where =
      id && act(id) === "action" && !this.menu.host.open
        ? this.host.where()
        : null;
    const jumps = !!where && !inShip(where) && where !== "ladder";
    if (down && h.lower === null) {
      h.lower = now;
      if (jumps) {
        this.does("action");
        h.lower = Infinity;
      }
    }
    const long = h.lower !== null && now - h.lower > HELD && (!id || holds(id));
    if (!down) {
      if (h.lower !== null && h.lower < Infinity && !long) {
        if (id) this.does(act(id));
        else if (!this.loads) tookLower(h.from, this.host);
      }
      h.lower = null;
    }
    if (menu && !h.menu && !this.pages.board && !this.pages.question)
      this.menuPressed();
    if (long && h.lower !== Infinity) {
      this.recenter();
      pulse(h.from?.gamepad, 0.5, 40);
      h.lower = Infinity; // once each time
    }
    h.menu = menu;
  }

  /** The first finger: what it touches is pressed, once each time. (Pressing the trigger is for what is out of reach.) */
  private finger(h: Hand, aim: Aim | null, far: number, ray: THREE.Raycaster) {
    const gamepad = this.tracked.pad(h);
    const bent = !!gamepad?.buttons[0]?.touched;
    const on = !!aim && !aim.drag && far < (h.poked ? 0.085 : 0.055);
    if (on && !h.poked && !bent && !h.down && !h.closed) {
      audio.from(ray.ray.at(aim.far, new THREE.Vector3()), () => aim.press());
      pulse(gamepad, 0.5, 20);
    }
    h.poked = on;
    fingers(h.curl, gamepad, !!h.hold, !!aim && far < 0.25);
    this.tracked.curl(h);
  }
  /** The whole hand: it takes hold of what it closes round, or works a switch there. */
  private fist(h: Hand, aim: Aim | null, far: number, dt: number) {
    const gamepad = this.tracked.pad(h);
    const v = gamepad?.buttons[1]?.value ?? 0;
    const closed = h.ray.visible && v > (h.closed ? 0.35 : 0.6);
    if (closed && !h.closed && !this.modal) {
      h.hold =
        this.placed && !this.loads ? this.host.grab(h.ray.matrixWorld) : null;
      if (h.hold) {
        pulse(gamepad, 0.5, 30);
        const root = this.rig.parent;
        const side = h.from?.handedness === "right" ? 1 : 0;
        if (root && h.hold.lies)
          h.fit = new HandFit(
            root,
            this.rig,
            h.ray.matrixWorld,
            side,
            h.hold.lies,
          );
      } else if (aim && !aim.drag && far < 0.14) {
        aim.press();
        pulse(gamepad, 0.4, 25);
      }
    }
    if (h.hold && (!closed || this.modal)) {
      h.hold.drop();
      h.hold = null;
    }
    h.hold?.move(h.ray.matrixWorld, dt);
    if (!h.hold) h.fit = null;
    h.curl.fit = undefined;
    h.fit?.update(h.curl);
    h.closed = closed;
  }
  /** Somebody else's hand pushes against theirs: whichever it is (where each is, world) lets go of what it holds. */
  shoved(by: (at: THREE.Vector3) => boolean) {
    const at = new THREE.Vector3();
    for (const h of this.hands) {
      if (!h.hold || !by(at.setFromMatrixPosition(h.ray.matrixWorld))) continue;
      h.hold.drop();
      h.hold = null;
      pulse(h.from?.gamepad, 0.7, 60);
    }
  }
  /** Let go of everything: they are somewhere else now. */
  private letGo() {
    for (const h of this.hands) {
      h.hold?.drop();
      h.hold = null;
    }
  }

  /** At the pad until the ship is this far off, then beside it; back at the pad only once it is close again. */
  atSite(far: number) {
    return (this.onSite = far < (this.onSite ? 1_500 : 300));
  }

  /** The board in the waiting room, on its wall, and moving, so that it is seen to be alive. */
  private wait() {
    const { waiting: b } = this;
    const { words, buttons } = this.check ?? {};
    const alone = !!this.change || !!words;
    b.mesh.visible =
      alone || !this.board || (!!this.holds && !this.pages.board);
    const says =
      this.holds ?? (this.change ? "Changing the graphics" : "Loading");
    const far = this.warming.progress;
    const { foot: why } = this;
    const foot = () =>
      b.text(why, 480, 216, 26, "#c6d4e6", 900, false, "center");
    const { choices } = this;
    choices.mesh.visible = !!words;
    if (words)
      choices.draw(buttons!.map(([s]) => s).join(), () =>
        buttons!.forEach(([says, does], i) =>
          choices.button(says, i * 370, 0, 350, 80, does),
        ),
      );
    choices.settle();
    if (words) {
      const built = far?.of ? `: ${far.built} of ${far.of} shaders` : "";
      const under = words.under + built;
      const done = far?.of ? far.built / far.of : words.done;
      const wide = Math.round(832 * Math.min(1, done));
      return b.draw(`${words.title}|${under}|${wide}`, () => {
        b.text(words.title, 480, 80, 50, "#fff", 900, true, "center");
        b.text(under, 480, 138, 32, "#c6d4e6", 900, false, "center");
        b.g.fillStyle = "#27507e";
        b.g.fillRect(64, 178, 832, 14);
        b.g.fillStyle = "#ffc56b";
        b.g.fillRect(64, 178, wide, 14);
      });
    }
    if (far?.of) {
      const under = `Building shaders: ${far.built} of ${far.of}`;
      const wide = Math.round((832 * far.built) / far.of);
      return b.draw(`${says}|${under}|${why}`, () => {
        foot();
        b.text(says, 480, 80, 50, "#fff", 900, true, "center");
        b.text(under, 480, 138, 32, "#c6d4e6", 900, false, "center");
        b.g.fillStyle = "#27507e";
        b.g.fillRect(64, 178, 832, 14);
        b.g.fillStyle = "#ffc56b";
        b.g.fillRect(64, 178, wide, 14);
      });
    }
    const n = Math.floor(performance.now() / 350) % 8;
    b.draw(`${says}${n}|${why}`, () => {
      foot();
      b.text(says, 480, 92, 56, "#fff", 900, true, "center");
      for (let i = 0; i < 8; i++) {
        b.g.fillStyle = i === n ? "#ffc56b" : "#27507e";
        b.g.fillRect(264 + i * 56, 158, 40, 14);
      }
    });
  }

  /** The check's own drawing, before the picture that is seen: the rig is put so that the head, however it is held, is where the check has the eye. */
  private measure(
    view: NonNullable<VrCheck["view"]>,
    scene: THREE.Scene,
    start: number,
  ) {
    const { xr } = this.renderer;
    const eye = xr.getCamera().cameras[0];
    if (!eye) return;
    if (view.eye)
      this.rig.matrix.copy(view.eye).multiply(eye.matrix.clone().invert());
    else this.rig.matrix.identity();
    if (this.rig.parent !== scene) scene.add(this.rig, this.place);
    this.rig.updateMatrixWorld(true);
    xr.updateCamera(this.eyes);
    const both = xr.getCamera();
    const plain = both.cameras.map((c) => ({
      lens: c.projectionMatrix.clone(),
      part: (c as THREE.PerspectiveCamera & { viewport?: THREE.Vector4 })
        .viewport,
      was: (
        c as THREE.PerspectiveCamera & { viewport?: THREE.Vector4 }
      ).viewport?.clone(),
    }));
    try {
      this.part?.set(view.eye ? view.share : this.less, both);
      this.open(both);
      view.draw(() => this.draw(scene, both), start);
    } finally {
      // (as the headset gave them: the view of both eyes together is worked out from them again for the room)
      both.cameras.forEach((c, i) => {
        const { lens, part, was } = plain[i];
        c.projectionMatrix.copy(lens);
        c.projectionMatrixInverse.copy(lens).invert();
        if (was) part?.copy(was);
        (c as unknown as { _reversedDepth: boolean })._reversedDepth = false;
      });
      this.part?.set(1, both);
    }
  }
  /** A part of this scene is drawn for the first time (vrWarm.ts), before the picture that is seen. True: all of it has been. */
  drawnOnce(scene: THREE.Scene) {
    let all = true;
    const draw = () => {
      const { renderer, eyes } = this;
      all = this.firsts.picture(scene, () =>
        shadowsFirst(renderer, scene, renderer.xr.getCamera(), () =>
          renderer.render(scene, eyes),
        ),
      );
    };
    this.measure({ eye: null, share: 1, draw }, scene, performance.now());
    return all;
  }
  /** The eyes, made ready to draw with. */
  private open(both: THREE.ArrayCamera) {
    for (const c of [both, ...both.cameras]) {
      c.layers.mask = SEEN;
      if (this.renderer.reversedDepthBuffer) reverse(c);
    }
    // Nothing reads the depth afterwards, and copying it out fails where its format differs from the headset's.
    const out = (
      this.renderer as unknown as {
        getOutputRenderTarget(): THREE.RenderTarget | null;
      }
    ).getOutputRenderTarget();
    if (out) out.resolveDepthBuffer = false;
  }
  private draw(into: THREE.Scene, both: THREE.ArrayCamera) {
    shadowsFirst(this.renderer, into, both, () =>
      this.unseen.with(into, () => this.renderer.render(into, this.eyes)),
    );
  }
  /** scene: null while there is nothing to see yet. */
  render(scene: THREE.Scene | null, start = performance.now()) {
    this.warming.picture();
    // (That what is left out is no longer known: the room is shown till all is asked for anew.)
    const fresh = this.change === "asked";
    if (fresh) {
      this.warming.reset("another quality");
      this.change = this.takeLook() ? "building" : null;
    }
    const ready =
      this.placed &&
      !fresh &&
      !this.warming.waits(scene) &&
      !this.change &&
      !this.holds;
    const there = scene && ready && !this.pages.alone ? scene : null;
    const { check } = this;
    if (check?.view && there)
      this.measure(check.view, check.view.eye ? there : this.blank, start);
    const shown = (!check && there) || this.blank;
    const into = this.instead ?? shown;
    this.showing = into !== this.blank;
    if (this.showing) this.menu.host.loaded();
    if (this.plays) this.foot = "";
    if (into !== scene) {
      this.rig.matrix.identity();
    } // (each frame: while the ground loads they already have their place beside the ship)
    else if (!this.arrived) {
      this.arrived = true;
      this.recenter();
    }
    this.waits =
      into === this.blank && !this.modal && !this.choices.mesh.visible;
    this.place.visible = !this.waits; // (their body and what it holds)
    if (into === this.blank) this.faceRoom();
    if (this.rig.parent !== into)
      into.add(this.rig, ...(this.instead ? [] : [this.place])); // (what they hold would not be drawn otherwise)
    this.tracked.pose();
    this.layWrist();
    this.rig.updateMatrixWorld(true);
    this.point();
    // (three shows them anew each frame; the menu's button works all the same)
    if (this.waits) for (const h of this.hands) h.ray.visible = false;
    for (const h of this.hands) h.ball.visible = this.balls && !!h.from;
    this.balls = false;
    if (into !== this.blank) this.choices.mesh.visible = false;
    else this.wait(); // (after it: a question just answered makes room for it)
    this.rig.updateMatrixWorld(true);
    const xr = this.renderer.xr;
    xr.updateCamera(this.eyes);
    const both = xr.getCamera();
    this.warp?.look(both);
    const plays = into === scene && !this.menu.host.open && !this.board;
    this.part?.set(this.less * (plays ? this.ease.share : 1), both);
    this.open(both);
    // (the check holds the page for longer than a picture: its board is the headset's own then, and stays put)
    const boards = check?.words
      ? [this.waiting.mesh, this.choices.mesh]
      : [this.menu.board.mesh, this.pages.board?.mesh];
    this.quads.update(into, this.rig, boards);
    // (the first one builds every shader: a page that dies here has said so)
    if (!this.drawn) vrStep("drawing the first frame");
    this.tried = true;
    try {
      if (check?.words) {
        this.speed.rest();
        this.draw(into, both);
      } else this.speed.frame(start, () => this.draw(into, both));
    } catch (e) {
      if (!this.draws.gpu || this.drawn >= 100) throw e;
      return noWebgpu((e as Error).message);
    }
    this.quads.look(into);
    this.draws.after?.(into !== this.blank);
    this.warp?.draw(into, both, this.rig.matrixWorld);
    frames.worked(performance.now() - start);
    this.ease.frame(plays);
    if (!this.drawn++) this.host.entered();
    if ([1, 10, 100, 300].includes(this.drawn)) {
      const l = xr.getBaseLayer() as {
        textureWidth?: number;
        textureHeight?: number;
      } | null;
      vrStep(
        this.draws.frame(this.drawn),
        `${l?.textureWidth}x${l?.textureHeight}, eyes ${both.cameras.length}, world ${!!scene && this.placed}`,
      );
      if (this.drawn === 100) vrWorks();
    }
  }
}
