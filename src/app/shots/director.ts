/**
 * Money shots: at a moment worth seeing the game shows it from outside by itself, and goes back to where the player
 * was. Never while they are flying: it waits a little for their hands to be free, and lets the moment go otherwise.
 * In a headset the view isn't carried along: it goes dark, they stand still outside and watch, dark again, back.
 */
import { register } from "../presence";
import * as THREE from "three/webgpu";
import {
  appMode,
  mapMode,
  autoBurn,
  autoDock,
  control,
  loadScreen,
  queue,
  renderFocus,
  sinking,
  snap,
  warpIdx,
} from "../ctx";
import { smooth } from "../../render/scene/timeline";
import { Blink } from "../../render/vrKeep";
import type { VrView } from "../../render/vr";
import { framing } from "./panels";
import { showSkip, type Skip } from "./skip";
import { ranElsewhere, send } from "../simLink";

/** Where the view is in a frame of a shot: scene axes (the origin where the game has its focus). */
export interface View {
  eye: THREE.Vector3;
  look: THREE.Vector3;
  up: THREE.Vector3;
  /** Degrees. */
  fov?: number;
}
export interface Shot {
  /** Of one kind, one in ten minutes. */
  kind: string;
  /** s it holds, once the view is there. */
  length: number;
  /** Scenery (the sun, a moon): when the player is busy, their game is paused for it, and goes on from just where it was. */
  scenery?: boolean;
  /**
   * Already happening whatever the player does (a stage let go, ports caught): it may take the view from hands on the
   * controls. Never during a landing under power.
   */
  committed?: boolean;
  /**
   * A scene that is not of the world's own time: the sun, the clouds, the weather and the season are as they are at this
   * time of the world's clock (sim/weather.ts `momentLike` finds one), and go on from there. Everything else stays where it
   * is, and a ship that isn't standing on the ground waits, paused. It begins and ends in black.
   */
  moment?: number;
  /** Afterwards into the cabin (a touchdown), rather than back where the view was. */
  then?: "inside";
  /**
   * Each frame. t: s since it began; slip: how far the scene has moved under the view by a jump of the focus (a stage
   * dropped, two ships made one), to add to what should hold still. null: there is nothing left to show.
   */
  view(t: number, slip: THREE.Vector3): View | null;
  /** Outside the game's own time, like all scenery: it is skipped by holding (skip.ts), not at a press. */
  apart?: boolean;
  /** Straight back where the view was at the end, no glide (a scene that hands over to play). */
  cutBack?: boolean;
  /** Straight there at the start, no glide (it is already happening: a ship going up). */
  cutIn?: boolean;
  /** Which of its parts it is in: in a headset each has a place of its own to stand, with dark between. */
  part?(): number;
  begin?(): void;
  end?(skipped: boolean): void;
}
export interface Host {
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  vr(): VrView | null;
  /** Looking out of a seat. */
  inside(): boolean;
  toggleInside(): void;
  leaveCockpit(): void;
  toggleMap(): void;
  /** A menu is open, or a cut scene playing. */
  occupied(): boolean;
  setWarp(i: number): void;
  /** m above the ground under the ship. */
  height(): number;
  /** The switch in the settings. */
  on(): boolean;
}

/** s before a shot that the view takes to get there, and back. */
export const THERE = 0.6;
const BACK = 0.8;
const HURRY = 0.3;
/** s of hands off the controls before a shot may play. */
const HANDS = 3;
/** s between any two, and between two of a kind. */
const APART = 120;
const KIND_APART = 600;
/** And after any, before one that a mod or an agent asks for. */
const ASKED_APART = 20;
/** A frame is never told to be longer than this, s (frameCamera.ts), however long it took. */
const LATE = 0.1;
/** A planned burn this close, s, and it is no time to look away. */
const NODE_NEAR = 30;

/** The player's own game waits, and nothing may be done to it. */
const waits = (s: Shot) => !!s.scenery || s.moment !== undefined;
/** Black, and the picture comes up out of it (once no loading screen hides it): over the jump from one time to another. */
function outOfBlack() {
  const el = document.createElement("div");
  el.dataset.shot = "";
  el.style.cssText =
    "position:fixed;inset:0;z-index:190;background:#000;pointer-events:none";
  document.body.appendChild(el);
  const rise = () => {
    if (loadScreen.style.opacity === "1") return void setTimeout(rise, 50);
    el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }], {
      duration: 900,
      fill: "forwards",
    }).onfinish = () => el.remove();
  };
  rise();
}

interface Was {
  map: boolean;
  inside: boolean;
  warp: number;
  fov: number;
  eye: { p: THREE.Vector3; q: THREE.Quaternion };
}

export class Director {
  private readonly blink = new Blink();
  private playing: {
    shot: Shot;
    t: number;
    was: Was;
    back: number | null;
    hurry: boolean;
    still: THREE.Matrix4 | null;
    part: number;
    paused: boolean;
    /** The map has only just been left for it. */
    fromMap: boolean;
    put: () => void;
    /** Its icon to hold; null: a press ends it. */
    skip: Skip | null;
  } | null = null;
  /** Waiting for the player's hands, until (performance.now()). */
  private waiting: { shot: Shot; until: number }[] = [];
  private last = -Infinity;
  /** The warp it was at, brought down ahead of a moment. */
  private lowered: number | null = null;
  private readonly kinds = new Map<string, number>();
  private hands = -Infinity;
  private readonly held = new Set<string>();
  /** The key last held to skip with. */
  private skipKey = "";
  private readonly slip = new THREE.Vector3();
  private focus: { at: THREE.Vector3; v: THREE.Vector3; sure: boolean } | null =
    null;
  /** The game's own view this frame, before a shot moved it. */
  private readonly usual = {
    p: new THREE.Vector3(),
    q: new THREE.Quaternion(),
  };

  constructor(private readonly host: Host) {
    register({
      name: "shot",
      is: () => this.on,
      leave: () => this.leave(true),
    });
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        this.hands = performance.now();
        this.held.add(e.code);
        const p = this.playing;
        // (the key that was held to skip repeats on after it, and Escape would open the menu)
        if (e.repeat && e.code === this.skipKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        if (!p) return;
        // Only these end a shot. The rest go on to the game, but not during scenery: nothing is done to the ship
        // then, not even warp.
        const ends = e.code === "Escape" || e.code === "Enter";
        if (ends || waits(p.shot)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        if (!ends) return;
        if (!p.skip) this.leave(true);
        else if (!e.repeat) {
          this.skipKey = e.code;
          p.skip.press();
        }
      },
      { capture: true },
    );
    addEventListener(
      "keyup",
      (e: KeyboardEvent) => {
        this.held.delete(e.code);
        if (e.code !== this.skipKey) return;
        this.skipKey = "";
        this.playing?.skip?.release();
      },
      { capture: true },
    );
    addEventListener("blur", () => {
      this.held.clear();
      this.playing?.skip?.release();
    });
    for (const what of ["pointerdown", "wheel"])
      addEventListener(
        what,
        (e) => {
          this.hands = performance.now();
          const p = this.playing;
          if (p?.skip?.el.contains(e.target as Node)) return;
          if (p && waits(p.shot)) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        },
        { capture: true },
      );
  }

  /** The view is a shot's now. */
  get on() {
    return !!this.playing;
  }
  /** The time of the world's clock that the sky is shown as at, where a scene has one of its own. */
  get moment(): number | null {
    const p = this.playing;
    return p?.shot.moment === undefined || p.back !== null
      ? null
      : p.shot.moment + p.t;
  }
  /** In a headset, out of their seat and watching. */
  get watching() {
    return !!this.playing && !!this.host.vr()?.on;
  }

  /** A moment to show, now; or as soon as the player's hands are free, within patience s. */
  offer(shot: Shot, patience = 0) {
    if (!this.host.on() || this.playing || !this.fresh(shot))
      return this.raise();
    this.waiting = this.waiting.filter((w) => w.shot.kind !== shot.kind);
    this.waiting.push({ shot, until: performance.now() + patience * 1000 });
    this.tryWaiting();
    if (!this.playing && !patience) this.raise();
  }
  /**
   * A shot that a mod or an agent asks for: shown now if it may be, else why not. It is wanted, so engines running or the
   * autopilot flying are no reason against it, as they are for the game's own; the player's hands are.
   */
  ask(shot: Shot): string | null {
    if (!this.host.on()) return "The player has turned money shots off";
    if (this.playing) return "Another shot is on";
    if (performance.now() / 1000 - this.last < ASKED_APART)
      return `Too soon: ${ASKED_APART} seconds after the last shot`;
    const why = this.hard() ?? this.burnNear() ?? this.handsOn();
    if (why) return `Not now: ${why}`;
    this.start(shot);
    return null;
  }
  /** Plays it now, whatever the player is doing and whatever the switch says: a scene of the game's own, not a moment. */
  play(shot: Shot) {
    if (this.playing) this.stop();
    this.start(shot);
  }
  /** Whatever plays is over, at once: the player is somewhere else now. */
  cut() {
    this.waiting = [];
    this.stop();
  }
  /** Down to this warp ahead of a moment that would be missed at the one it is at. */
  lower(to: number) {
    // (riding along, the time is the pilot's game's: its own shot brings it down for everybody aboard)
    if (warpIdx <= to || ranElsewhere()) return;
    this.lowered ??= warpIdx;
    this.host.setWarp(to);
  }
  /** The moment was let go: the warp back. */
  private raise() {
    if (this.lowered !== null && warpIdx < this.lowered)
      this.host.setWarp(this.lowered);
    this.lowered = null;
  }
  /** Whether a moment of this kind could be shown at all now (before the warp is brought down for it). */
  could(kind: string, scenery = false) {
    return (
      this.host.on() &&
      !this.playing &&
      this.fresh({ kind }) &&
      (scenery ? this.hard() : this.busy()) === null
    );
  }
  private fresh({ kind, committed }: { kind: string; committed?: boolean }) {
    const now = performance.now() / 1000;
    return (
      (committed || now - this.last > APART) &&
      now - (this.kinds.get(kind) ?? -Infinity) > KIND_APART
    );
  }

  /** Why not now (null: it may). */
  busy(committed = false): string | null {
    return this.hard() ?? (committed ? null : this.soft());
  }
  /** Why nothing may be shown now, not even with the game paused. */
  private hard(): string | null {
    const s = snap;
    if (!s || s.mode === "destroyed") return "no flight";
    if (this.host.occupied() || appMode !== "flight")
      return "a menu or a scene is up";
    // Coming down on its engines, or a plane or rover being driven: never.
    if (s.thrust > 0 && this.sinks() && this.host.height() < 20_000)
      return "landing on engines";
    if (s.plane && !s.plane.rolls && !s.ground) return "flying a plane";
    if (s.drive && Math.abs(s.drive.speed) > 0.5) return "driving";
    return null;
  }
  /** Why not with the game going on: the player is doing something. */
  private soft(): string | null {
    const s = snap!;
    if (autoBurn || autoDock || sinking || control.hold)
      return "the autopilot is at work";
    return (
      this.burnNear() ?? (s.thrust > 0 ? "engines on" : null) ?? this.handsOn()
    );
  }
  /** One the player flies: what flies itself needs nobody. */
  private burnNear(): string | null {
    const near = queue[0] && queue[0].t - snap!.t < NODE_NEAR;
    return near && !autoBurn ? "a burn is near" : null;
  }
  private handsOn(): string | null {
    const hands =
      this.held.size > 0 ||
      control.pitch !== 0 ||
      control.yaw !== 0 ||
      control.roll !== 0;
    if (hands) this.hands = performance.now();
    if (performance.now() - this.hands < HANDS * 1000)
      return "hands are on the controls";
    return null;
  }
  private sinks() {
    const s = snap!;
    const r = new THREE.Vector3(...s.r).normalize();
    return new THREE.Vector3(...s.v).dot(r) < -1;
  }
  private tryWaiting() {
    const now = performance.now();
    this.waiting = this.waiting.filter((w) => w.until >= now);
    for (const w of this.waiting)
      if (
        (w.shot.scenery ? this.hard() : this.busy(w.shot.committed)) === null
      ) {
        this.waiting = [];
        return this.start(w.shot);
      }
  }

  // ---- Each frame ----------------------------------------------------------------------------------------
  /** Once the game has put the view where it wants it: a shot moves it from there. */
  frame(dt: number) {
    this.track(dt);
    const { camera } = this.host;
    this.usual.p.copy(camera.position);
    this.usual.q.copy(camera.quaternion);
    if (!this.playing) return this.tryWaiting();
    const p = this.playing;
    // Everything is still where the map has it: from the next frame on.
    if (p.fromMap) {
      p.fromMap = false;
      return;
    }
    p.t += dt;
    if (p.back !== null) p.back += dt;
    const v = p.shot.view(p.t, this.slip);
    if (!v || (p.back === null && p.t > THERE + p.shot.length)) this.leave();
    // Back to the map or a seat is a cut (the view would fly through the hull or the planet); so is all of it in a headset.
    const cutBack =
      p.was.map ||
      p.was.inside ||
      !!p.shot.then ||
      !!p.shot.cutBack ||
      p.shot.moment !== undefined;
    if (!v || this.host.vr()?.on || (p.back !== null && cutBack)) {
      if (p.back !== null) this.stop();
      return;
    }
    const there = smooth(Math.min(1, p.t / THERE));
    const back =
      p.back === null
        ? 0
        : smooth(Math.min(1, p.back / (p.hurry ? HURRY : BACK)));
    const cut =
      p.was.map ||
      p.was.inside ||
      !!p.shot.cutIn ||
      p.shot.moment !== undefined;
    const aim = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(v.eye, v.look, v.up),
    );
    const from = p.was.eye.p.clone().add(this.slip);
    const pos = cut ? v.eye.clone() : from.lerp(v.eye, there);
    const q = cut ? aim : p.was.eye.q.clone().slerp(aim, there);
    pos.lerp(this.usual.p, back);
    q.slerp(this.usual.q, back);
    camera.position.copy(pos);
    camera.quaternion.copy(q);
    const fov = THREE.MathUtils.lerp(
      p.was.fov,
      v.fov ?? p.was.fov,
      Math.min(there, 1 - back),
    );
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    if (p.back !== null && back >= 1) this.stop();
  }
  /** In a headset: stands them where the shot looks from, held still. True: this has put them somewhere. */
  stand(vr: VrView | null | undefined, camera: THREE.PerspectiveCamera) {
    const p = this.playing;
    if (!vr?.on || !p) return false;
    const part = p.shot.part?.() ?? 0;
    if (p.part !== part) {
      if (p.still) this.blink.hit();
      p.part = part;
      p.still = null;
    }
    if (!p.still) {
      const v = p.shot.view(THERE, this.slip);
      if (!v) return false;
      // Upright, facing what it shows.
      const ahead = v.look.clone().sub(v.eye).projectOnPlane(v.up);
      p.still = new THREE.Matrix4()
        .lookAt(v.eye, v.eye.clone().add(ahead), v.up)
        .setPosition(v.eye);
    }
    const m = p.still.clone();
    m.elements[12] += this.slip.x;
    m.elements[13] += this.slip.y;
    m.elements[14] += this.slip.z;
    vr.hang(camera, m);
    return true;
  }
  /** Once the player's eyes are where they are (the dark of a headset's cut). */
  eyes(dt: number) {
    const { camera, scene } = this.host;
    this.blink.update(dt, camera.position, scene);
  }

  /** Until when (s) the next move of the focus is known to be a jump: see changing(). */
  private told = 0;
  /** The ship under the view is being changed for another where it is (two joined, or parted): whatever the focus does next is a jump, however small, and however long that frame takes. */
  changing() {
    this.told = performance.now() / 1000 + 3;
  }
  /** The focus jumps when a ship changes (a stage dropped, two made one): what should hold still is moved back by as much. */
  private track(dt: number) {
    const at = new THREE.Vector3(...renderFocus);
    const f = this.focus;
    if (f && dt > 0) {
      const moved = at.clone().sub(f.at);
      const jump = moved.clone().addScaledVector(f.v, -dt);
      // A jump, or the speed changed at once (it hit the ground): the frame after it says how fast it goes now.
      const known =
        this.told > performance.now() / 1000 && jump.length() > 0.01;
      // (after a frame that took longer than dt says, it has only gone on: no jump, and its speed is learned anew)
      const late = dt >= LATE;
      if (
        known ||
        (!late && f.sure && jump.length() > 0.3 + f.v.length() * dt * 0.05)
      ) {
        this.slip.sub(jump);
        f.sure = false;
        this.told = 0;
      } else {
        f.v.copy(moved).divideScalar(dt);
        f.sure = !late;
      }
      f.at.copy(at);
    } else this.focus = { at, v: new THREE.Vector3(), sure: false };
  }

  // ---- Beginning and end ---------------------------------------------------------------------------------
  private start(shot: Shot) {
    const { host } = this;
    const { camera } = host;
    const vr = host.vr();
    const was: Was = {
      map: mapMode && !vr?.on,
      inside: host.inside() && !vr?.on,
      warp: this.lowered ?? warpIdx,
      fov: camera.fov,
      eye: { p: this.usual.p.clone(), q: this.usual.q.clone() },
    };
    this.lowered = null;
    const mine = !ranElsewhere();
    if (warpIdx > 0 && mine) host.setWarp(0);
    // The player is in the middle of something: their game waits for the shot, as when they are away. The game that
    // runs the ship pauses it for everybody aboard; riding along, the shot plays as the ship goes on.
    const paused =
      mine &&
      (shot.moment !== undefined
        ? // (standing on the ground it has nothing to wait for, and a new flight may still be getting ready)
          !!snap && snap.mode !== "landed"
        : !!shot.scenery && this.soft() !== null);
    if (paused) send({ type: "setWarp", rate: 0 });
    if (was.map) host.toggleMap();
    if (was.inside) host.leaveCockpit();
    if (was.map || was.inside) was.fov = camera.fov;
    this.slip.set(0, 0, 0);
    this.last = performance.now() / 1000;
    this.kinds.set(shot.kind, this.last);
    if (vr?.on) {
      this.blink.hit();
      vr.hushed = true;
    } else if (shot.moment !== undefined) outOfBlack();
    this.playing = {
      shot,
      t: 0,
      was,
      back: null,
      hurry: false,
      still: null,
      part: shot.part?.() ?? 0,
      paused,
      fromMap: was.map,
      put: vr?.on ? () => {} : framing(),
      skip:
        !vr?.on && (waits(shot) || shot.apart)
          ? showSkip(() => this.leave(true))
          : null,
    };
    shot.begin?.();
  }
  /** The shot is over: the view goes back. */
  private leave(hurry = false) {
    const p = this.playing;
    if (p?.back !== null) return;
    p.back = 0;
    p.hurry = hurry;
    p.skip?.remove();
    const { host } = this;
    // Back where it was at once, the view gliding there; or to the cabin, as it asks.
    if ((p.shot.then === "inside" && !host.vr()?.on) || p.was.inside)
      if (!host.inside()) host.toggleInside();
    if (p.was.map) host.toggleMap();
    p.put();
  }
  private stop() {
    const p = this.playing;
    if (!p) return;
    this.leave();
    this.playing = null;
    const { host } = this;
    const { camera } = host;
    if (camera.fov !== p.was.fov && !host.inside()) {
      camera.fov = p.was.fov;
      camera.updateProjectionMatrix();
    }
    const vr = host.vr();
    if (vr?.on) {
      this.blink.hit();
      vr.hushed = false;
    } else if (p.shot.moment !== undefined) outOfBlack();
    // Warp as it was: unless the player has changed it since.
    if (!ranElsewhere()) {
      if (warpIdx === 0 && p.was.warp > 0) host.setWarp(p.was.warp);
      else if (p.paused) host.setWarp(warpIdx);
    }
    p.shot.end?.(p.hurry);
  }
}
