type Node = any;
import { Vector3 } from "three/webgpu";
import { TELLUS, type Body } from "../sim/bodies";
import {
  dot,
  exp,
  max,
  mix,
  renderGroup,
  smoothstep,
  uniform,
  vec3,
} from "three/tsl";

/**
 * The air's own faint violet at night, so that there is a horizon to fly by: not physical. This much where one looks through
 * the most of it, along the ground; less overhead; and some on the clouds. Black by day and in space (worldLight.ts).
 */
export const NIGHT_AIR = uniform(new Vector3()).setGroup(renderGroup);
/** Of that, the clouds' share, and that of the air before the ground: less, so that the land stands dark against the sky. */
export const NIGHT_CLOUD = 0.5;
export const NIGHT_LAND = 0.3;

/** The day sky of the world whose air it is against Tellus's, which is painted below: along the ground, overhead, and toward a low sun. */
export const SKY_LOW = uniform(new Vector3(1, 1, 1)).setGroup(renderGroup);
const SKY_HIGH = uniform(new Vector3(1, 1, 1)).setGroup(renderGroup);
export const SKY_DUSK = uniform(new Vector3(1, 1, 1)).setGroup(renderGroup);
/** The color of the air's light where the sun stands up (its sine) over it, seen `to` (0..1) toward the sun: orange with the sun at the horizon. */
export const airLit = (amb: Node, up: Node, to: Node): Node =>
  mix(
    amb.mul(vec3(1.25, 1.3, 1.2)),
    vec3(1.0, 0.55, 0.28).mul(SKY_DUSK),
    exp(up.mul(up).mul(-40)).mul(to.mul(0.75).add(0.1)),
  );
/** The light a world's air sends on: along the ground, where one looks through the most of it, and overhead. */
function airLight(b: Body) {
  const a = b.atmosphere;
  const sky = a?.sky;
  const high = a?.scaleHeight ?? 7_000;
  const dust = sky?.hm ?? 1_200;
  const mie = 1.2 * (sky?.mie ?? 8e-6);
  const ray = sky?.rayleigh ?? [5.8e-6, 13.5e-6, 33.1e-6];
  const ambient = sky?.ambient ?? [0.35, 0.48, 0.7];
  const along = (h: number) => Math.sqrt(2 * Math.PI * b.radius * h);
  const lit = (i: number, r: number, m: number) =>
    ambient[i] * (1 - Math.exp(-(ray[i] * r + mie * m)));
  return {
    low: ray.map((_, i) => lit(i, along(high), along(dust))),
    high: ray.map((_, i) => lit(i, 1.6 * high, 1.6 * dust)),
  };
}
/** Have the day sky be this world's. */
export function skyOf(b: Body) {
  const own = airLight(b);
  const home = airLight(TELLUS);
  SKY_LOW.value.fromArray(own.low.map((x, i) => x / home.low[i]));
  SKY_HIGH.value.fromArray(own.high.map((x, i) => x / home.high[i]));
  // As much of it as there is air; its color is the dust's, where that has one.
  const much = Math.min(1, Math.max(...SKY_LOW.value.toArray()));
  const halo = b.atmosphere?.sky?.dusk?.halo;
  const most = Math.max(...(halo ?? [1]));
  SKY_DUSK.value.set(1, 1, 1);
  if (halo)
    SKY_DUSK.value.fromArray(
      halo.map((x, i) => (0.8 * x) / most / [1.1, 0.5, 0.2][i]),
    );
  SKY_DUSK.value.multiplyScalar(much);
}
/** How far the day sky of the world b hides what is beyond it, 0..1: by how much air it has, up m over the ground. And the share of its own light there is. */
export function dayAir(b: Body, up: number, day: number) {
  // (At home it is gone 72 km up.)
  const thin = Math.max(
    0,
    Math.min(1, 1 - (up * 7) / (60 * (b.atmosphere?.scaleHeight ?? 7_000))),
  );
  const light = b.atmosphere ? day * thin : 0;
  const { x, y, z } = SKY_LOW.value;
  return { light, hides: light * Math.min(1, Math.max(x, y, z)) };
}
/** Tellus's by day, along the ground and overhead, in this world's colors. */
export const skyDay = (low: Node, high: Node, by: Node): Node =>
  mix(low.mul(SKY_LOW), high.mul(SKY_HIGH), by);

/**
 * The cheap analytic day sky, shared by the backdrop and the water's reflection of it: the blue gradient, the sun's round glow,
 * and the orange low-sun glow. d: direction looked along, up: local up, sun: direction to the sun (all world space, unit).
 * `dusk` still wants its own fade-in (uAir, smoothstep of the sun's height) from the caller.
 */
export function skyParts(d: Node, up: Node, sun: Node) {
  const mu = dot(d, sun);
  const h = dot(d, up);
  const sunUp = dot(sun, up);
  const low = exp(sunUp.mul(sunUp).mul(-45));
  const toSun = max(mu, 0);
  const day = skyDay(
    vec3(0.4, 0.62, 0.9),
    vec3(0.04, 0.14, 0.5),
    smoothstep(-0.02, 0.6, h).pow(0.55),
  );
  const dusk = vec3(1.1, 0.5, 0.2)
    .mul(SKY_DUSK)
    .mul(low)
    .mul(exp(max(h, 0).mul(-5)))
    .mul(toSun.pow(3).mul(0.85).add(0.12));
  const round = vec3(1, 0.92, 0.78)
    .mul(SKY_LOW.min(1))
    .mul(toSun.pow(60).mul(0.35).add(toSun.pow(6).mul(0.12)));
  return { day, dusk, round, sunUp };
}
