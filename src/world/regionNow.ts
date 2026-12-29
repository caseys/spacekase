import { BODIES, type Body } from "../sim/bodies";
import { hasRegions, regionAt } from "../sim/regions";
import { sampleTerrain } from "../terrain/height";
import { atBody } from "../sim/axis";
import { norm, type Vec3 } from "../sim/vec";

/** Higher than this the ground has no name worth saying, m. */
const LOW = 150_000;
/** How long an answer is kept, ms. */
const KEEP = 600;
/**
 * The named place under one point, asked now and then: the ground's height is worked out only when the last answer is old.
 * Nothing per frame but a clock read.
 */
export class RegionNow {
  private body = -1;
  private at = -1e9;
  private name = "";
  look(
    b: Body,
    alt: number,
    t: number,
    r: Vec3,
    ms = performance.now(),
  ): string {
    if (alt > LOW || !hasRegions(b)) return "";
    if (b.id === this.body && ms - this.at < KEEP) return this.name;
    this.body = b.id;
    this.at = ms;
    const d = norm(atBody(b, t, r));
    this.name = regionAt(b, d, sampleTerrain(b.id, d, b.radius).h) ?? "";
    return this.name;
  }
}

/** The named place of the ground at a planet-fixed unit direction, once. wet: what is asked about is the sea there. */
export const regionOnGround = (body: number, d: Vec3, wet = false) =>
  regionAt(
    BODIES[body],
    d,
    wet ? -1 : sampleTerrain(body, d, BODIES[body].radius).h,
  );

const ship = new RegionNow();
/** The named place under the flown ship: see RegionNow. */
export const regionUnder = (b: Body, alt: number, t: number, r: Vec3) =>
  ship.look(b, alt, t, r);
