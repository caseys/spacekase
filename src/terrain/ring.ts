import { HILL, type Rect } from "./hill";

/**
 * The ring pad: no trench. The ship stands on a ring on six legs over a flat apron, and the fire goes out under it to all
 * sides. Behind it, as high as the ring, a platform with the tower on it. Pure numbers, m, in the gear's frame about the
 * ship: x north, z east, heights over the ground. What is drawn (render/ringPad.ts) and what one stands on go by it.
 */
export const RING = {
  y: 13,
  /** The hole for the fire, and the outside of the ring. */
  hole: 6.6,
  r: 11.4,
  apron: { z: -8, r: 48, y: 0.12 },
  /** The platform behind it: half its width, and from where to where it goes. */
  deck: { x: 12, z0: -37, z1: -9 },
  /** The crew's stairs, to the west: half their width, and where their foot is. */
  stairs: { half: 2.5, foot: -57 },
  /** The ramp to drive up, to the north, where the road comes in: its middle, half its width, and where its foot is. */
  ramp: { z: -20, half: 4.5, foot: 58 },
  /** Where a transport stops, on the ground: the same place as at the other. */
  bay: HILL.bay,
};
/** How high it stands at x, z (0: there is nothing). stand: how far from its middle a ship has something under it. */
export function ringUp(x: number, z: number, stand: number): number {
  const { y, hole, apron, deck, stairs, ramp, bay } = RING;
  const r = Math.hypot(x, z);
  if (r < stand || (r > hole && r < RING.r)) return y;
  if (Math.abs(x) < deck.x && z > deck.z0 && z < deck.z1 && r > hole) return y;
  if (Math.abs(z - ramp.z) < ramp.half && x >= deck.x && x < ramp.foot)
    return Math.max(apron.y, (y * (ramp.foot - x)) / (ramp.foot - deck.x));
  if (Math.abs(x) < stairs.half && z <= deck.z0 && z > stairs.foot)
    return Math.max(apron.y, (y * (z - stairs.foot)) / (deck.z0 - stairs.foot));
  if (Math.hypot(x, z - apron.z) < apron.r) return apron.y;
  return x < 0 && x > bay.end && Math.abs(z - bay.z) < bay.half - 2
    ? apron.y
    : 0;
}
/** The ground it takes, as rectangles north and east. */
export function ringRects(deck: Rect[]) {
  const { ramp, bay } = RING;
  return {
    deck,
    blast: [],
    ramps: [
      [bay.end + 3, bay.x, bay.z - bay.half, bay.z + bay.half],
      [RING.deck.x, ramp.foot - 2, ramp.z - ramp.half, ramp.z + ramp.half],
    ] as Rect[],
    steps: [[-4, 4, RING.stairs.foot, RING.deck.z0]] as Rect[],
  };
}
