import {
  Color,
  type DirectionalLight,
  type HemisphereLight,
  type Vector3,
} from "three/webgpu";
import { AU_M, OURS, type Body } from "../sim/bodies";
import { dot, len, norm, type Vec3 } from "../sim/vec";

const SKY_BLUE = new Color(0x9cc4ff);
const NOON_SKY = new Color(0xc4d6f0);
const NOON_GROUND = new Color(0x8f8c7c);
const SPACE_DARK = new Color(0x4a3e7c);
const PLANET_TINT = new Color(0x7298bd);
const MOON_TINT = new Color(0x8a8780);
const NIGHT_GROUND = new Color(0x231b44);
/** Starlight on the ground: grey-blue, where the fill out in space is violet. */
const NIGHT_LOW = new Color(0x4a5468);
const tmpCol = new Color();

/**
 * How strong the sun is at a world, against at Tellus: weaker far out, but never so weak that nothing can be seen. A world from
 * a mod was painted to be seen in full light however far out it is, so it keeps nearly all of it.
 */
export function sunShare(B: Body, far: number, power = 1) {
  // (Round a star that hardly shines, it is dark.)
  const least = (B.shape ? 0.9 : 0.3) * Math.min(1, power * 20);
  return Math.max(
    least,
    Math.min(2.5, power * (AU_M / Math.max(far, 1e9)) ** 2),
  );
}

/** The sun's strength as the frame worked it out, held while the map has it at full. */
let held: number | undefined;
/** When the map closes: the sun is what it was, for what reads it before the next frame sets it. */
export function unmapLight(sun: DirectionalLight) {
  if (held !== undefined) sun.intensity = held;
  held = undefined;
}
/**
 * The light of the map, which shows every world alike: the ship's own night, distance from the sun and the light of what it is
 * near are nothing to them. It is aimed at the world in the middle (the origin there): aimed at a ship far off, its direction is
 * lost in the GPU's rounding.
 */
export function mapLight(
  sun: DirectionalLight,
  sky: HemisphereLight,
  toSun: Vector3,
) {
  sun.target.position.set(0, 0, 0);
  sun.position.copy(toSun).multiplyScalar(100);
  sun.color.setHex(0xfff4e6);
  held = sun.intensity;
  sun.intensity = 3.2;
  sky.color.copy(MOON_TINT);
  sky.groundColor.copy(MOON_TINT);
  sky.intensity = 0.4;
}

/**
 * Body light: sunlight bounced off the body the vessel is near (planet or moon). Strength is how much of the sky the body fills
 * (its solid angle) times how much of the face below is sunlit, times its albedo; in orbit low over the day side it's a strong
 * fill from below. r: the ship from the body's middle. air: 1 low in its air, 0 in space. high: how high the sun stands, 0 to 1.
 */
export function bodyLight(
  sun: DirectionalLight,
  sky: HemisphereLight,
  toSun: Vector3,
  B: Body,
  r: Vec3,
  air: number,
  high: number,
) {
  const upC = norm(r);
  const lit = Math.max(
    0,
    Math.min(1, dot(upC, [toSun.x, toSun.y, toSun.z]) * 1.3 + 0.25),
  );
  const sinA = Math.min(1, B.radius / Math.max(B.radius, len(r)));
  const cover = 1 - Math.sqrt(1 - sinA * sinA); // fraction of the hemisphere below the body fills
  const moon = B.look !== "terra" && B.look !== "cloud" && B.look !== "gas";
  const bounce = lit * cover * (moon ? 0.9 : 2.4);
  sky.position.set(upC[0], upC[1], upC[2]);
  // Strong from below, plus a planet-coloured ambient all round (light scattered off the whole
  // bright disc wraps onto the sides), so a ship over the day side is never black.
  const tint = moon ? MOON_TINT : PLANET_TINT;
  const b1 = Math.min(1, bounce);
  const sp = 1 - air;
  sky.color
    .copy(SPACE_DARK)
    .lerp(SKY_BLUE, air)
    .add(tmpCol.copy(tint).multiplyScalar(0.45 * b1 * sp));
  // Night: a faint violet fill, brighter from above than below (a gradient, not a flat wash).
  sky.groundColor
    .copy(tint)
    .multiplyScalar(Math.min(1, bounce + 0.05))
    .add(tmpCol.copy(NIGHT_GROUND).multiplyScalar((1 - b1) * sp));
  // Night on the ground, or low over it: a weaker fill, and hardly violet. It is as it was from 60 km up.
  const low = Math.max(0, 1 - Math.max(0, len(r) - B.radius) / 60e3);
  const dusk = 0.7 * low * (1 - b1) * sp;
  sky.color.lerp(NIGHT_LOW, dusk);
  sky.groundColor.lerp(NIGHT_LOW, dusk * 0.4);
  // High sun, near the ground: more fill, and whiter (sunlit haze above, sunlit ground below), so shadows aren't black or blue.
  const noon = high * air * Math.min(1, sun.intensity / 3.2); // (none in an eclipse)
  sky.color.lerp(NOON_SKY, noon);
  if (!moon) sky.groundColor.lerp(NOON_GROUND, noon);
  // A world from a mod: its author's ambient color tints the fill low in its air.
  const amb = B.id >= OURS.length ? B.atmosphere?.sky?.ambient : undefined;
  if (amb) sky.color.lerp(tmpCol.setRGB(amb[0], amb[1], amb[2]), 0.4 * air);
  // The 0.4 floor is a faint bluish night/starlight ambient: shapes stay readable on the night side.
  sky.intensity =
    0.4 +
    0.2 * air +
    1.5 * noon +
    (1.7 * b1 + 0.8 * Math.max(0, bounce - 1)) * sp +
    3.6 * (1 - b1) * sp * (1 - 0.55 * low);
}
