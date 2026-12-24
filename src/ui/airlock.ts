/**
 * The airlock's procedure, for whoever floats in it: pump it down, open the outer door, go out. Like the hatches
 * it is only in the view: the simulation lets people through whatever the gauge says.
 */
import * as THREE from "three/webgpu";
import { airlockSound } from "../audio/airlock";
import { audio } from "../audio/engine";
import { LOCK, SKIN } from "../render/interiors";
import { Board } from "../render/vrPanel";
import { passable, type Door } from "./hatches";

/** How long the air takes to go, and to come back, s. */
const DOWN = 4;
const UP = 3;
const KPA = 101;

export class AirLock {
  /** The air in here: 1 as in the cabin, 0 gone. */
  private air = 1;
  private want: 0 | 1 = 1;
  /** Going out by itself: B, or "Go outside". */
  private leaving = false;
  private last = 0;
  /** How far the warning lamps are on, 0..1. */
  alarm = 0;
  private readonly board = new Board(0.3, 0.36, 300, 360);

  constructor(
    readonly part: number,
    readonly door: Door,
    r: number,
    private readonly on: {
      /** The hatches of the lock into the ship. */
      inner(): Door[];
      out(): void;
    },
  ) {
    const { a, y } = LOCK.panel;
    const x = r - SKIN - 0.07;
    this.board.mesh.position.set(x * Math.cos(a), y, -x * Math.sin(a));
    this.board.mesh.rotation.y = a - Math.PI / 2;
  }
  get mesh() {
    return this.board.mesh;
  }
  /** Why this door can't be moved now; "" if it can. */
  bars(d: Door) {
    if (d === this.door)
      return this.air > 0
        ? "Air is pushing on the outer door. Depressurize first"
        : "";
    if (this.air === 1 && this.want === 1) return "";
    return this.on.inner().includes(d)
      ? "No air in the lock. Pressurize first"
      : "";
  }
  press(want: 0 | 1) {
    this.leaving = false;
    this.set(want);
  }
  /** The whole way out, by itself. */
  leave() {
    this.leaving = true;
    this.set(0);
  }
  /** In from outside: no air yet, and the outer door still open. */
  arrive() {
    this.air = this.want = 0;
    this.door.swung = this.door.to = 1;
  }
  private set(want: 0 | 1) {
    if (want === this.want) return;
    this.want = want;
  }
  /** Nobody is in there any more. */
  dispose() {
    audio.thin(1);
    this.board.dispose();
  }
  /** One frame. here: whoever floats is in the lock. */
  update(here: boolean) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!here && this.want === 0) this.press(1); // (out of it before the doors shut)
    const waiting = this.want ? this.shutOuter(dt) : this.pump(dt);
    if (here) airlockSound(this.air, this.want);
    audio.thin(here ? 0.25 + 0.75 * this.air : 1);
    const on = this.air === this.want ? -1 : 1;
    this.alarm = Math.max(0, Math.min(1, this.alarm + on * dt * 4));
    for (const d of [this.door, ...this.on.inner()])
      d.mesh!.children[0].userData.alarm = this.alarm;
    // (the panel is a screen: it only takes a red cast)
    const dim = 1 - 0.65 * this.alarm;
    this.board.mesh.material.color.setRGB(1, dim, dim);
    if (this.leaving && this.air === 0) this.goOut();
    this.draw(waiting);
  }
  /** Shut the hatches into the ship, then take the air. Returns what it waits for. */
  private pump(dt: number) {
    let open = false;
    for (const d of this.on.inner()) {
      d.to = 0;
      open ||= d.swung > 0;
    }
    if (open) return "Shutting the hatches";
    this.air = Math.max(0, this.air - dt / DOWN);
    return "";
  }
  private shutOuter(dt: number) {
    this.door.to = 0;
    if (this.door.swung > 0) return "Shutting the outer door";
    this.air = Math.min(1, this.air + dt / UP);
    return "";
  }
  private goOut() {
    this.door.to = 1;
    if (!passable(this.door)) return;
    this.leaving = false;
    this.on.out();
  }
  private draw(waiting: string) {
    const { board, air, want } = this;
    const moving = air !== want;
    const says =
      waiting ||
      (moving
        ? want
          ? "Air coming in"
          : "Pumping the air out"
        : want
          ? "Pressurized"
          : "Vacuum: the outer door is free");
    const kpa = Math.round(air * KPA);
    board.draw(`${kpa} ${says} ${want}`, () => {
      const color = air === 1 ? "#6dff9a" : air === 0 ? "#ff6b5e" : "#ffb45c";
      board.tag("AIRLOCK", 18, 32, 22, color);
      board.text(`${kpa} kPa`, 282, 34, 34, color, 150, true, "right");
      const { g } = board;
      g.fillStyle = "#182334";
      g.fillRect(18, 62, 264, 18);
      g.fillStyle = color;
      g.fillRect(18, 62, 264 * air, 18);
      board.button(
        "DEPRESSURIZE",
        18,
        104,
        264,
        66,
        () => this.press(0),
        want === 0 ? "on" : "plain",
      );
      board.button(
        "PRESSURIZE",
        18,
        192,
        264,
        66,
        () => this.press(1),
        want === 1 ? "on" : "plain",
      );
      board.wrap(says, 18, 292, 22, "#c9d5e3", 264, 2);
    });
    board.settle();
  }
  aim(ray: THREE.Raycaster) {
    return this.board.aim(ray);
  }
}
