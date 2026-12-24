import type { Body } from "./bodies";
import type { Body3, NearShip } from "./crowd";
import type { Vec3 } from "./vec";

/**
 * What stands fixed on the ground, solid to ships and loose pieces (collide-everything-plan.md): buildings, the tower,
 * city blocks. None yet: this is the seam the crowd reads them through.
 */

/**
 * One of them as the solver takes it. invM 0: nothing moves or damages it. com, q: where it is at the step's time; v:
 * the ground's there (surfaceVelocity); w: spinVec; m any finite number, I [1, 1, 1]; on: () => true.
 */
export interface Fixed extends Body3 {
  invM: 0;
  /**
   * id: its own for as long as it stands (what is measured between pairs is kept by it), no spaces or slashes. name: as
   * in "Bumped into …". how: "mine", so that running into it damages as one's own ships do.
   */
  ship: Pick<NearShip, "id" | "name"> & { how: "mine" };
}

const NONE: readonly Fixed[] = [];

export class Statics {
  /** Some box on this body could be met: asked before a flight with no ship or piece about looks ahead at all. */
  may(_body: number): boolean {
    return false;
  }
  /**
   * Those within reach of something moving, placed at t. anchors: the ships and pieces of this step, some at rest
   * (invM 0), which need none. Don't keep the array.
   */
  near(_B: Body, _t: number, _anchors: Body3[]): readonly Fixed[] {
    return NONE;
  }
  /** s until the flown ship (me: its middle and speed at t + s) comes within reach of one, at most first; as Crowd.meets. */
  meets(
    _B: Body,
    _t: number,
    first: number,
    _radius: number,
    _me: (s: number) => { com: Vec3; v: Vec3 },
    _moving: boolean,
  ): number {
    return first;
  }
  /** A new flight: nothing kept. */
  clear() {}
}
