import * as THREE from "three/webgpu";
import { palmOf } from "../render/vrHold";
import type { CraftPart } from "../vessel/craft";
import type { Bench } from "./bench";
import { VrDrum, type Mode, type Shell } from "./vrDrum";

/** What a screen about the ship needs of the builder (vrBuilder.ts). */
export interface ScreenHost {
  bench: Bench;
  /** The part the working hand is at or points at, of those that count. */
  at(): CraftPart | null;
  /** That hand. */
  hand(): THREE.Matrix4 | null;
}

/** The palette for something that is about parts of the ship: these are in color, and pointing at one brings up what there is to it. */
export abstract class VrScreen extends VrDrum {
  constructor(
    shell: Shell,
    mode: Mode,
    protected readonly host: ScreenHost,
  ) {
    super(shell, mode);
  }
  /** The parts that count, by id. */
  abstract lit(): Set<number>;
  /** One of them has been touched, or pointed at with the trigger. */
  abstract touch(p: CraftPart): void;
  /** What is in the hand. */
  protected inHand: object | null = null;
  /** There is something in the hand. */
  get holding(): boolean {
    return !!this.inHand;
  }
  /** A hand closes: whether it has taken something off the palette. */
  grasp(_ray: THREE.Raycaster) {
    return false;
  }
  release() {}

  protected get parts() {
    return this.host.bench.state().craft.parts;
  }
  protected part(id: number | null) {
    return this.parts.find((p) => p.id === id) ?? null;
  }
  /** The working hand is at the palette. */
  protected get back() {
    const h = this.host.hand();
    return !!h && this.holds(palmOf(h));
  }
}
