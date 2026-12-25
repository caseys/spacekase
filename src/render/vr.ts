import { lifts, nameButtons, stickPressed, SuitHang, tookA } from "./vrSuit";
import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { vrSound } from "../audio/booth";
import { settings, usePreset } from "../quality";
import type { SimEvent } from "../sim/protocol";
import type { Vec3 } from "../sim/vec";
import type { Worn } from "./vrAvatar";
import { FX_LAYER, fxStraight, trackFx } from "./fx";
import { Board, type Aim, type Target } from "./vrPanel";
import { Tunnel, palmAt, pulse, stickOf, type Hold } from "./vrHold";
import { type Curl, fingers } from "./handRig";
import { typeIn } from "./vrType";
import { VrMenu, type MenuHost } from "./vrMenu";
import {
  act,
  buttonFor,
  holds,
  steers,
  type Sticks,
  type VrAct,
  type VrButton,
} from "./vrButtons";
import { VrPages } from "./vrPage";
import { VrSpeed } from "./vrSpeed";
import { VrHands } from "./vrHands";
import { VrWarm } from "./vrWarm";
import { LAYERS, VrLayers } from "./vrLayers";
import {
  backendChoice,
  noSession,
  noWebgpu,
  onNoWebgpu,
  watchForFrames,
  type VrBackend,
} from "./vrBackend";
import {
  QUEST_STRONG,
  VR_SAFE,
  chooseVr,
  vrFirst,
  vrLook,
  vrPrefs,
} from "./vrPrefs";
import { sharpness } from "./vrSharp";
import { reverse } from "./vrDepth";
import {
  VR,
  failedTries,
  lastTry,
  vrAt,
  vrStep,
  vrWorks,
  watchVr,
} from "./vrLog";

/**
 * VR, a first trial, in a Quest's browser or on the page opened with ?vr: the page draws with WebGL 2,
 * and the title's way to a ship goes into the headset. The world is drawn straight to both eyes, with none of the sky pass
 * (no air or clouds): that pass is worked out for one flat camera. A trigger presses what its controller points at: the desk
 * at the pad, the cockpit's panel, a question. What the sticks and the other buttons do is the player's (vrButtons.ts); X or A
 * held makes the way one looks the way ahead, and both triggers at once, pointing at nothing, stage.
 */
export { VR, chooseVr, vrFirst };
if (VR) {
  trackFx();
  watchVr();
  vrStep(
    "page",
    `${VR_SAFE ? `SAFE, ${failedTries} failed, the last at "${lastTry}"` : "full"}; box ${vrFirst()}; ${QUEST_STRONG ? "Quest 3 or newer" : "lowest defaults"}; look ${vrPrefs.look}; ${navigator.userAgent}; xr ${!!navigator.xr}, gpu binding ${"XRGPUBinding" in window}, layers ${"XRWebGLBinding" in window}, framed ${window.top !== window}, memory ${(navigator as { deviceMemory?: number }).deviceMemory}`,
  );
}

// Both eyes get what the flat picture does: the world and the effects. (three.js tells the eyes apart by layers 1 and 2,
// which here are the shadow-only ship and the effects.)
const SEEN = 1 | (1 << FX_LAYER);

/** What a button can be set to that the keyboard has a key for too. */
type VrOrder = "map" | "sas" | "rcs" | "gear" | "lights" | "full" | "cut";
/** What the controllers ask of the game. */
export interface VrHost {
  stage(): void;
  /** Inside, or at the booth: the board whose top edge messages stand on (its face is its −Z), and half its height. */
  ledge(): { o: THREE.Object3D; up: number } | null;
  /** Into the cockpit, or out of it. */
  inOut(): void;
  /** The headset shows the game from now on. */
  entered(): void;
  /** What can be pointed at just now. */
  targets(): Target[];
  readonly menu: MenuHost;
  /** A hand closes: what it takes hold of there, if anything. */
  grab(hand: THREE.Matrix4): Hold | null;
  /** Another quality is in use from now on. */
  quality(): void;
  /** What a button is set to do, where it is one of the game's own (vrButtons.ts). */
  act(what: VrOrder): void;
  /** A or the right stick pressed in: true if the game took it. */
  press(key: "a" | "stick"): boolean;
  /** What else can be done, to be worn on the left wrist. */
  wrist(): Board | null;
  /** The builder or the map, while they are in it: whether that hand points at things. No tag on the wrist there. */
  building(): {
    beam(side: XRHandedness): boolean;
    /** The stick-less hands may call up the landing ring there. */
    floorRing?: boolean;
  } | null;
}
interface Hand {
  ray: THREE.XRTargetRaySpace;
  from: XRInputSource | null;
  beam: THREE.Mesh;
  dot: THREE.Mesh;
  /** Drawn while no hand of theirs is seen to hold it. */
  grip: THREE.Mesh;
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
  /** How its fingers are, for the hand that is drawn. */
  curl: Curl;
}
export type { Curl };
/** What they are lit by. (Someone outside on a ladder stands, here: they have a floor.) */
const LIGHT = { stand: "sky", sit: "cabin", hang: "room" } as const;
/** How high the eyes of someone who stands are, for whoever plays from a chair, m. */
const STOOD = 1.6;
/** A controller's buttons: its stick pressed in, and the first of those that differ between headsets, the menu button among them. */
const STICK = 3;
const OTHERS = 7;
/** How long a button is held for its other meaning, ms. */
const HELD = 600;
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
  /** Their place in the room was measured again when they were last put somewhere. */
  rehomed = false;
  /** Which way in the room is ahead (null: wherever they look next), kept from the pad to the cockpit. */
  private ahead: number | null = null;
  private readonly hands: Hand[] = [];
  /** How the sticks are held, -1..1: as the keys W S, A D, E Q, and the throttle's. */
  /** lift: the right trigger less the left, pulled at nothing. */
  /** side and throttle: the left stick, which also moves them about; pitch and roll the right; yaw the left too. */
  /** turn: the stick that rolls turns them on foot. brake: 1 while a button that brakes is down. */
  readonly sticks: Sticks = {
    pitch: 0,
    yaw: 0,
    roll: 0,
    throttle: 0,
    side: 0,
    turn: 0,
    brake: 0,
    lift: 0,
  };
  /** What the page asks, and its title. */
  readonly pages = new VrPages();
  private readonly menu: VrMenu;
  private readonly tracked: VrHands;
  private readonly suit = new SuitHang();
  /** On the left wrist, for the other hand to touch: it opens the menu. */
  private readonly tag = new Board(0.07, 0.03, 210, 90);
  private hinted = false;
  /** Buttons seen pressed, told once each. */
  private readonly seen = new Set<string>();
  private readonly note = new Board(1, 0.14, 1000, 140, true);
  private noteT = 0;
  private noteAt = 0;
  private late: (() => void)[] = [];
  /** How they were last frame (null: the first). */
  private was: "stand" | "sit" | "hang" | null = null;
  private readonly speed: VrSpeed;
  private readonly draws: VrBackend;
  private readonly eyes = new THREE.PerspectiveCamera(60, 1, 0.1, 5e12);
  /** Where the player waits while there is no world to show: stars, and a board that says so. */
  private readonly blank = new THREE.Scene();
  private readonly waiting = new Board(1.2, 0.3, 960, 240);
  private waitAt = -1;
  private pulled = false;
  /** No VR here, or not on this page any more: it is played flat. */
  private none = false;
  /** Since it was asked for: not yet running, and called off before it was. */
  private starting = false;
  private off = false;
  /** Frames drawn since it was asked for. */
  private drawn = 0;
  private readonly warming: VrWarm;
  private readonly quads: VrLayers;
  /** The player has been given a place this session. */
  private placed = false;
  /** A money shot is on: the wrist is put away. */
  hushed = false;
  /** Drawn in place of everything, the player standing in the middle of it (the beaming tunnel). */
  instead: THREE.Scene | null = null;
  /** Frames drawn this session and how long our own part of them took, ms, after the first 10 s (shaders are built then). */
  private began = 0;
  private frames = 0;
  private work = 0;
  /** Whether the ship's own site is where the player stands, rather than beside the ship. */
  onSite = true;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly button: HTMLButtonElement,
    private readonly host: VrHost,
  ) {
    this.rig.add(this.eyes, this.tunnel.mesh);
    this.rig.matrixAutoUpdate = this.place.matrixAutoUpdate = false;
    this.draws = backendChoice!.prepare(renderer);
    onNoWebgpu(() => {
      this.leave("WebGPU failed");
      this.none = true;
      this.say(
        "VR did not start. Reload the page: it goes back to the usual way",
      );
    });
    this.speed = new VrSpeed(renderer, this.draws);
    this.warming = new VrWarm(renderer, this.speed);
    this.tracked = new VrHands(renderer, this.rig, this.hands);
    this.quads = new VrLayers(renderer);
    this.menu = new VrMenu(
      this.tracked.menu(host.menu, host, () => this.recenter()),
      (side) => {
        const h = this.hands.find((x) => x.from?.handedness === side);
        return h && this.tracked.pad(h);
      },
    );
    this.tag.mesh.position.set(0, 0.052, 0.13);
    this.tag.mesh.rotation.set(-1.1, 0, 0);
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
      const h: Hand = {
        closed: false,
        hold: null,
        poked: false,
        curl: { grip: 0.2, point: 0, thumb: 0.5 },
        ray,
        from: null,
        beam,
        dot,
        grip: held,
        held: null,
        down: false,
        tapped: false,
        keys: [],
        lower: null,
        menu: false,
        stick: false,
      };
      ray.add(beam, dot, held);
      ray.addEventListener("connected", (e) => {
        // (a look's source is only for its pinch: vrHands.ts)
        h.from = e.data.targetRayMode === "transient-pointer" ? null : e.data;
      });
      ray.addEventListener("selectstart", () => {
        h.tapped = true;
      }); // a quick pull can begin and end between two frames
      ray.addEventListener("disconnected", () => {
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
    const stars = new Float32Array(1500);
    const p = new THREE.Vector3();
    for (let i = 0; i < stars.length; i += 3)
      p.randomDirection().multiplyScalar(40).toArray(stars, i);
    const dots = new THREE.Points(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.BufferAttribute(stars, 3),
      ),
      new THREE.PointsMaterial({ color: 0x9fb4d0 }),
    );
    dots.frustumCulled = false;
    this.blank.add(dots, this.waiting.mesh);
  }

  /** The flat game's quality, while the headset has the lowest. The player's choice itself (settings.mode) is left alone. */
  private lowered = false;
  private lower() {
    this.lowered = true;
    usePreset(vrLook() === "high" ? "medium" : "low", true);
  }
  /** Take up the quality setting: on the way in, and when it is changed in here. */
  relook() {
    this.lower();
    this.host.quality();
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
  /** What it was last asked for, until it says itself. */
  private asked = 0;
  get rate() {
    return this.asked || (this.renderer.xr.getSession()?.frameRate ?? 0);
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
  private say(s: string) {
    this.button.textContent = s;
  }

  get wanted() {
    return !this.none && vrFirst();
  }

  /** Back to the page: something there needs the player, or there is nothing to see. */
  leave(why: string) {
    if (this.on || this.starting) {
      vrStep("leaving", why);
      if (!why.endsWith(" stopped")) vrAt(null);
    } // (stopped: the picture failed)
    this.off = this.starting;
    if (this.on) void this.renderer.xr.getSession()?.end();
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
    this.off = this.placed = false;
    this.drawn = this.homed = 0;
    this.warming.reset();
    this.waitAt = -1;
    this.pages.reset();
    this.ahead = this.was = null;
    this.late = [];
    this.speed.reset();
    let s: XRSession | null = null;
    let over = false;
    const at = (step: string) => {
      vrAt(step);
      vrStep(step);
    };
    try {
      at("asking for a session");
      s = await navigator.xr!.requestSession("immersive-vr", {
        optionalFeatures: ["local-floor", "hand-tracking", ...LAYERS],
        ...this.draws.features,
      });
      this.onSite = true;
      this.tracked.start(s);
      typeIn(s);
      s.addEventListener("end", () => {
        over = true;
        setTimeout(() => {
          if (!this.busy) this.restore();
        });
        /* (three.js puts its own size back first) */ fxStraight(false);
        this.quads.end();
        typeIn(null);
        this.draws.stop();
        this.rig.removeFromParent();
        this.place.removeFromParent();
        if (!this.drawn) return;
        /* what went wrong stays on show */ this.report();
        vrStep(
          "session over",
          `${this.drawn} frames; ${this.button.textContent}`,
        );
      });
      s.addEventListener("visibilitychange", () =>
        vrStep("session is", s!.visibilityState),
      );
      at("setting the session up");
      this.relook();
      const sharp = sharpness();
      this.renderer.xr.setFramebufferScaleFactor(sharp);
      this.draws.before(sharp);
      this.began = performance.now() + 10_000;
      this.frames = this.work = 0;
      await this.renderer.xr.setSession(s);
      this.draws.start();
      fxStraight(true);
      if (vrPrefs.hz) void this.setRate(vrPrefs.hz);
      at("waiting for the first frame");
      if (this.draws.gpu) watchForFrames(s, () => this.drawn);
      if (this.off) void s.end();
    } catch (e) {
      console.error("VR did not start", e);
      const ended = over; // (ending it below says so at once in some browsers)
      this.say(`VR did not start: ${(e as Error).message}`);
      void s?.end().catch(() => {});
      this.draws.stop();
      if ((e as Error).name === "NotAllowedError") vrAt(null);
      // With a session had, whatever it throws is WebGPU's doing, unless the headset ended it meanwhile.
      if (this.draws.gpu && !s) noSession(e as Error);
      else if (this.draws.gpu && !ended) noWebgpu((e as Error).message);
    }
    this.starting = false;
    if (!this.on) this.restore();
  }
  /** How fast it went, where it can be read with the headset off. */
  private report() {
    if (this.none) return; // (why there is no VR stays on show)
    const s = (performance.now() - this.began) / 1000;
    this.say(
      this.frames && s > 1
        ? `Enter VR (last time: ${Math.round(this.frames / s)} frames a second, ${(this.work / this.frames).toFixed(1)} ms each in the game)`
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
  /** True: the scene's shaders are built, draw it (vrWarm.ts). */
  warmed(scene: THREE.Scene, stage: (build: () => void) => void) {
    return this.warming.ready(scene, this.eyes, stage);
  }
  /** Stand-ins for the message and question boards, to be drawn once with the rest: their shaders are built then. */
  boards() {
    return [this.note.mesh.clone(), this.menu.board.mesh.clone()];
  }
  /** Hangs a board of the game's where the player looks, an arm's length off: it stays there. */
  hangBoard(o: THREE.Object3D, far: number, up: number) {
    this.front(o, far, up);
  }
  /** A few words, shown for a moment: small, at the bottom of the view, and they come along as the head turns. */
  tell(text: string, ms = 5000, saying = "") {
    if (!this.busy) return;
    this.note.draw(`${saying}\n${text}`, () => {
      if (saying) this.note.wrap(saying, 30, 36, 30, "#cfd8e6", 940, 2);
      const y = saying ? 122 : 72;
      this.note.text(
        text,
        500,
        y,
        saying ? 32 : 40,
        "#fff",
        940,
        false,
        "center",
      );
    });
    this.noteT = performance.now() + ms;
  }
  private noteYaw: number | null = null;
  /** The message's place this frame: on the top edge of the instruments or the booth's console, else low ahead, trailing a head that turns. */
  private hangNote(dt: number) {
    const o = this.note.mesh;
    if (this.drawn < 3 || performance.now() > this.noteT) {
      o.removeFromParent();
      this.noteYaw = null;
      return;
    }
    const ledge = this.host.ledge();
    if (ledge) {
      o.scale.setScalar(0.4);
      o.position.set(0, ledge.up + 0.036, -0.02);
      o.rotation.set(0, Math.PI, 0); // (a board's face is its −Z)
      this.showNote(ledge.o);
      return;
    }
    const head = this.renderer.xr.getCamera();
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
    const to = Math.atan2(-f.x, -f.z);
    this.noteYaw ??= to;
    const off = Math.atan2(
      Math.sin(to - this.noteYaw),
      Math.cos(to - this.noteYaw),
    );
    this.noteYaw += off * Math.min(1, dt * 4);
    const low = 0.5; // rad under level
    const far = 1.2 * Math.cos(low);
    const a = this.noteYaw;
    o.scale.setScalar(0.55);
    o.position.copy(head.position);
    o.position.add(
      new THREE.Vector3(
        -Math.sin(a) * far,
        -1.2 * Math.sin(low),
        -Math.cos(a) * far,
      ),
    );
    o.rotation.set(-low, a, 0, "YXZ");
    this.showNote(this.rig);
  }
  private showNote(on: THREE.Object3D) {
    const o = this.note.mesh;
    const shown = !!o.parent;
    if (o.parent !== on) on.add(o);
    if (!shown) vrSound("message", o.getWorldPosition(new THREE.Vector3()));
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

  /** start: when the frame began. */
  count(start: number) {
    const now = performance.now();
    if (now > this.began) {
      this.frames++;
      this.work += now - start;
    }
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
    } else if (e.type === "clampRelease") this.rumble(0.35, 4_000);
    else if (e.type === "touchdown")
      this.rumble(Math.min(0.7, 0.2 + e.speed / 12), 400);
  }
  /** Both controllers shake: k 0..1 at first, fading out over ms. */
  private rumble(k: number, ms: number) {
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
      hands[i] = held ? palmAt(h.ray.matrixWorld, held) : h.ray.matrixWorld;
      curls[i] = h.curl;
    }
    return {
      place: this.place.matrixWorld,
      head: at,
      yaw: this.how === "sit" ? 0 : this.bodyYaw,
      hands,
      curls,
      tall: this.tall,
      how: this.how === "sit" ? "sit" : how,
      light: LIGHT[this.how],
      lamp: this.lamp,
      legs: this.legs,
    };
  }
  /** Where a hand is and points (−Z), world, and its controller. at is the same matrix each time. */
  hand(side: "left" | "right") {
    const h = this.hands.find((x) => x.from?.handedness === side);
    return h?.ray.visible
      ? { at: this.tracked.at(h), pad: this.tracked.pad(h) }
      : null;
  }
  /** They have no controllers, only hands. */
  get bare() {
    return this.tracked.any;
  }
  /** How their legs are where they sit (seatLegs.ts). */
  legs: readonly [number, number] | undefined;
  /** How bright the lamps are where they float. */
  lamp = 1;
  /** How high their eyes are when they stand. */
  tall = 1;
  /** Where they are and the way they look is the middle, and ahead, from now on. */
  recenter() {
    this.homed = 0;
    this.ahead = null;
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
    if (how !== this.how) {
      this.how = how;
      this.homed = 0;
    }
    // Wherever in the room they are and whichever way they face is the middle of the place, and ahead. (The first frames may not know yet.)
    const stands = how === "stand";
    this.rehomed = this.homed < 5 && this.drawn > 0;
    if (this.rehomed) {
      this.homed++;
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
      const a = this.ahead ?? Math.atan2(-f.x, -f.z);
      if (this.homed === 5) this.ahead = a;
      this.home
        .makeRotationY(a)
        .setPosition(
          head.position.x,
          !stands
            ? head.position.y
            : vrPrefs.sitting
              ? head.position.y - STOOD
              : 0,
          head.position.z,
        )
        .invert();
      if (stands) this.tall = this.eyesAt;
      if (this.homed === 5 && stands) this.onHome?.(this.eyesAt);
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
      this.pages.frame(now, (o) => this.front(o, 1.35, -0.12), this.blank);
    if (this.drawn >= 3) for (const f of this.late.splice(0)) f();
    const dt = Math.min(0.1, (now - this.noteAt) / 1000);
    this.hangNote(dt);
    this.noteAt = now;
    this.showMenu();
    this.showTag();
    const building = this.host.building();
    if (!this.hinted && !building && this.placed && now > this.noteT + 1_000) {
      this.hinted = true;
      const key = buttonFor("menu");
      const by = this.tracked.any ? "" : `${key}, or `;
      this.tell(`Menu: ${by}touch your left wrist`, 9_000);
    }
    const targets = this.board
      ? [this.board.aim]
      : this.placed
        ? this.host.targets()
        : [];
    const ray = new THREE.Raycaster();
    let free = 0;
    let pulls = 0;
    for (const s of Object.keys(this.sticks) as (keyof typeof this.sticks)[])
      this.sticks[s] = 0;
    const find = (h: Hand | null, r: THREE.Raycaster) => {
      const wrist = !h || h.from?.handedness === "right" ? [this.wrist] : [];
      return (
        [...targets, ...wrist]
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
        !!this.board ||
        !building ||
        building.beam(h.from?.handedness ?? "none");
      const aim = this.tracked.aim(
        h,
        ray,
        BEHIND,
        (r) => (h.ray.visible && !h.hold && points ? find(h, r) : null),
        !this.board && !!building?.floorRing && h.from?.handedness === "right",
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
      this.fist(h, aim, far, dt);
      pulls += +down;
      const idle = !aim && !h.held && !h.hold && !building;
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
      if (keys[1] && !h.keys[1] && !this.pages.board) {
        // In the builder B is in and out, or shuts the menu, and Y shows where to stand.
        if (!building) {
          if (known) this.does(act(`${side}Upper`));
        } else if (!left) this.does("inOut");
      }
      h.keys = keys;
      const stick = !!pad?.buttons[STICK]?.pressed;
      if (building) {
        if (!this.board) stickPressed(h, stick, this.host);
        continue; // (its sticks are its own: nothing is flown from there)
      }
      if (stick && !h.stick && known) this.does(act(`${side}Stick`));
      h.stick = stick;
      if (this.board || !known) continue;
      steers(this.sticks, side, x, y);
      for (const [id, on] of [
        [`${side}Lower`, keys[0]],
        [`${side}Upper`, keys[1]],
        [`${side}Stick`, stick],
      ] as const)
        if (on && act(id) === "brake") this.sticks.brake = 1;
    }
    const busy = this.hands.some((h) => h.closed || h.poked);
    this.tracked.look(ray, BEHIND, (r) => find(null, r), busy);
    for (const h of this.hands) {
      const s = this.board ? null : h.hold?.stick;
      if (!s) continue;
      for (const k of ["pitch", "yaw", "roll"] as const)
        if (s[k]) this.sticks[k] = s[k];
    }
    const k = this.shaking();
    if (k > 0.03) for (const h of this.hands) pulse(h.from?.gamepad, k, 60);
    this.tunnel.update(
      dt,
      vrPrefs.edges ? this.carried : 0,
      this.renderer.xr.getCamera(),
    );
    this.carried = 0;
    const held = free > 1 && !this.board;
    if (held && !this.pulled) this.host.stage();
    this.pulled = pulls > 0 && (held || this.pulled);
  }

  /** A button has been pressed that is set to do this. With a board to deal with, only what opens and shuts the menu counts. */
  private does(what: VrAct) {
    const menu = this.menu.host;
    if (this.pages.board || this.menu.trying) return;
    if (what === "recenter") this.recenter();
    else if (what === "menu") menu.toggle(!menu.open);
    else if (what === "inOut" && menu.open) menu.toggle(false);
    else if (menu.open) return;
    else if (what === "inOut") this.host.inOut();
    else if (what === "stage") this.host.stage();
    else if (what === "action") this.host.press("a");
    else if (what === "jetpack") this.host.press("stick");
    else if (what !== "none" && what !== "brake") this.host.act(what); // (it brakes while it is down)
  }
  /** The board that has to be dealt with before anything else. */
  private get board() {
    return this.pages.board ?? (this.menu.host.open ? this.menu.board : null);
  }
  /** It has the controllers. */
  get asking() {
    return !!this.board;
  }
  /** The menu, hung where the player looks when it opens. */
  private showMenu() {
    const { board, host } = this.menu;
    if (!host.open || this.pages.board) board.mesh.removeFromParent();
    else if (this.drawn >= 3) {
      if (!board.mesh.parent) {
        this.menu.reset();
        this.front(board.mesh, 1.1, -0.1);
      }
      this.menu.draw();
    }
  }
  /** The wrist's tag, while there is no board to deal with and that hand holds nothing. */
  private showTag() {
    const left = this.hands.find((h) => h.from?.handedness === "left");
    const { tag } = this;
    const suit = this.host.wrist();
    if (
      !left ||
      left.hold ||
      this.board ||
      this.hushed ||
      !this.placed ||
      // (hands have no button for the menu: the tag stays with them)
      (this.host.building() && !this.tracked.any)
    ) {
      suit?.mesh.removeFromParent();
      return void tag.mesh.removeFromParent();
    }
    this.suit.show(suit, left.ray, this.renderer.xr.getCamera(), this.rig);
    if (tag.mesh.parent !== left.ray) left.ray.add(tag.mesh);
    tag.settle();
    tag.draw("menu", () =>
      tag.button("MENU", 8, 8, 194, 74, () => this.menu.host.toggle(true)),
    );
  }
  private readonly wrist: Target = (ray) => {
    const a = this.tag.aim(ray) ?? this.suit.aim(ray);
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
  /** The lower button: held, here is the middle. id: which it is, to do what it is set to (null: A is the builder's or the map's). menu: a menu button of its own. */
  private under(h: Hand, down: boolean, menu: boolean, id: VrButton | null) {
    const now = performance.now();
    if (down && h.lower === null) h.lower = now;
    const long = h.lower !== null && now - h.lower > HELD && (!id || holds(id));
    if (!down) {
      if (h.lower !== null && h.lower < Infinity && !long) {
        if (id) this.does(act(id));
        else tookA(h.from, this.host);
      }
      h.lower = null;
    }
    if (menu && !h.menu && !this.pages.board)
      this.menu.host.toggle(!this.menu.host.open);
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
    if (closed && !h.closed && !this.board) {
      h.hold = this.placed ? this.host.grab(h.ray.matrixWorld) : null;
      if (h.hold) pulse(gamepad, 0.5, 30);
      else if (aim && !aim.drag && far < 0.14) {
        aim.press();
        pulse(gamepad, 0.4, 25);
      }
    }
    if (h.hold && (!closed || this.board)) {
      h.hold.drop();
      h.hold = null;
    }
    h.hold?.move(h.ray.matrixWorld, dt);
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

  /** The board in the waiting room: hung in front of the player once that is known, and moving, so that it is seen to be alive. */
  private wait() {
    const { waiting: b, drawn } = this;
    const head = this.renderer.xr.getCamera();
    const fresh = this.waitAt < 0 || drawn - this.waitAt > 1;
    if (fresh || drawn < 4) {
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
      const a = Math.atan2(-f.x, -f.z);
      const y = drawn ? head.position.y : 1.4;
      b.mesh.position.set(
        head.position.x - Math.sin(a) * 1.6,
        y,
        head.position.z - Math.cos(a) * 1.6,
      );
      b.mesh.rotation.set(0, a, 0);
    }
    this.waitAt = drawn;
    b.mesh.visible = !this.board;
    const n = Math.floor(performance.now() / 350) % 8;
    b.draw(`${n}`, () => {
      b.text("Loading", 480, 92, 56, "#fff", 900, true, "center");
      for (let i = 0; i < 8; i++) {
        b.g.fillStyle = i === n ? "#ffc56b" : "#27507e";
        b.g.fillRect(264 + i * 56, 158, 40, 14);
      }
    });
  }

  /** scene: null while there is nothing to see yet. */
  render(scene: THREE.Scene | null, start = performance.now()) {
    const ready = this.placed && !this.warming.busy;
    const shown = scene && ready && !this.pages.alone ? scene : this.blank;
    const into = this.instead ?? shown;
    if (into !== scene) {
      this.rig.matrix.identity();
      if (this.rig.parent !== into) this.homed = 0;
    } // (each frame: while the ground loads they already have their place beside the ship)
    if (this.rig.parent !== into)
      into.add(this.rig, ...(this.instead ? [] : [this.place])); // (what they hold would not be drawn otherwise)
    this.tracked.pose();
    this.rig.updateMatrixWorld(true);
    this.point();
    if (into === this.blank) this.wait(); // (after it: a question just answered makes room for it)
    this.rig.updateMatrixWorld(true);
    const xr = this.renderer.xr;
    xr.updateCamera(this.eyes);
    const both = xr.getCamera();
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
    const boards = [this.menu.board.mesh, this.pages.board?.mesh];
    this.quads.update(into, this.rig, boards);
    // (the first one builds every shader: a page that dies here has said so)
    if (!this.drawn) vrStep("drawing the first frame");
    try {
      this.speed.frame(start, () => this.renderer.render(into, this.eyes));
    } catch (e) {
      if (!this.draws.gpu || this.drawn >= 100) throw e;
      return noWebgpu((e as Error).message);
    }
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
