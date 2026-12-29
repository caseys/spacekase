import * as THREE from "three/webgpu";
import {
  abs,
  floor,
  fract,
  float,
  hash,
  atan,
  max,
  min,
  mix,
  modelViewMatrix,
  step,
  vec2,
  vec4,
  instanceIndex,
  length,
  mod,
  sin,
  smoothstep,
  time,
  uniform,
  uv,
  vec3,
} from "three/tsl";
import { Q, settings } from "../quality";
import { SNOWFALL, type Body, type Falling } from "../sim/bodies";
import { Vec3, add, cross, norm, scale, sub } from "../sim/vec";
import { setTurn } from "./turn";

/** The weather the season brings (sim/season.ts), which plugins can change each frame (`weather` in ui.ts). */
export interface Weather {
  snow: number;
  ground: number;
} // how hard it snows, and how much lies on the ground and the trees: 0..1
export const CLEAR: Weather = { snow: 0, ground: 0 };

/** How much snow lies, for the ground, grass and trees to show (0: none). */
export const SNOW = uniform(0);
/** The colour of what lies and falls round the camera (bodies.ts `Falling`). */
const snowColor = uniform(new THREE.Color(SNOWFALL.color));

export const SNOW_COLOR = vec3(snowColor as any);
/** 1 while a plugin has set the calendar (sim/season.ts `setCalendar`), for terrain.ts: the south is not opposite then. */
export const ONE_SEASON = uniform(0);
/** A body's season as its ground shows it from far off (terrain.ts, which follows latitude): one each, as several are in view. */
const one = () => uniform(0);
const warmths = new Map<string, ReturnType<typeof one>>();
export const warmthOf = (body: string) =>
  warmths.get(body) ?? warmths.set(body, one()).get(body)!;
/** How far the leaves round the camera have turned. */
export const FALL_COLORS = uniform(0);
/** What grows round the camera (sim/season.ts `plants`), and the straw colour grass dries to. */
export const WILT = uniform(0);
export const BARE = uniform(0);
export const FRESH = uniform(0);
export const FLOWERS = uniform(0);
/** How far those of other worlds have closed up (`resting`). */
export const RESTING = uniform(0);
export const STRAW = 0x8c7a46;

/** How long the eye holds on to a drop, s: what makes it a streak. */
const HELD = 1 / 45;
const L = 56; // the cube of air round the camera that has flakes in it, m
const L_RAIN = 36; // and drops: thinner and closer together
const SIDE = 4; // drops on a card, scattered over one this many times as tall as they are long
const TALL = 2.4;
const flakes = () =>
  ({ low: 2500, medium: 5000, high: 9000, ultra: 13000 })[settings.preset] ??
  (Q().scatter < 0.5 ? 2500 : 9000);

/**
 * Falling snow: a cube of flakes that goes along with the camera, each one wrapping round to the far side as it
 * leaves. They hang in the air, not on the camera, so a climbing ship sees them stream down. All on the GPU.
 * Rain is the same: some of the flakes, or all, are drops, each drawn as long as it goes by in a blink.
 */
export class Snowfall {
  readonly mesh: THREE.Sprite;
  private off = uniform(new THREE.Vector3());
  private rainOff = uniform(new THREE.Vector3());
  /** How the drops go past the camera, m/s, planet-fixed; how many of the flakes are drops; how big those are, 0..1. */
  private past = uniform(new THREE.Vector3());
  private drops = uniform(0);
  private big = uniform(0);
  private rainDrift: Vec3 = [0, 0, 0];
  private amount = uniform(0);
  private light = uniform(1);
  private drift: Vec3 = [0, 0, 0];
  private last: Vec3 | null = null;
  private t = 0;

  /** n: how many flakes; none given: as many as the level in use has. */
  constructor(private readonly n?: number) {
    const h = (k: number) => hash(instanceIndex.add(k * 7919));
    const sway = (k: number) =>
      sin(time.mul(h(k).add(0.5)).add(h(k + 1).mul(40))).mul(0.45);
    const drop = step(h(11), this.drops.sub(1e-4)).toVar();
    const cube = mix(float(L), float(L_RAIN), drop).toVar();
    const at = mod(
      vec3(h(1), h(2), h(3))
        .mul(cube)
        .add(mix(this.off, this.rainOff, drop))
        .add(vec3(sway(4), sway(6), sway(8)).mul(drop.oneMinus())),
      cube,
    )
      .sub(cube.div(2))
      .toVar();
    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    });
    mat.positionNode = at;
    // A drop's streak as seen: which way it goes across the view, and how far in a blink.
    const eye = modelViewMatrix.mul(vec4(at, 1)).xyz.toVar();
    const v = modelViewMatrix.mul(vec4(this.past as any, 0)).xyz;
    const deep = max(eye.z.negate(), 0.5);
    const across = v.xy.add(eye.xy.mul(v.z).div(deep)).toVar();
    const flake = h(10).mul(0.06).add(0.05);
    const wide = max(mix(0.01, 0.018, this.big), deep.mul(0.0014));
    const long = min(length(across).mul(HELD).mul(h(10).mul(0.6).add(0.7)), 3)
      .max(wide)
      .mul(TALL)
      .toVar();
    // A card has a few drops side by side, so that a downpour takes no more cards; a narrower one the longer they are.
    const card = max(min(float(0.9).div(long), 1.1), wide.mul(8)).toVar();
    mat.scaleNode = mix(vec2(flake), vec2(card, long), drop);
    mat.rotationNode = (atan as any)(across.x.negate(), across.y).mul(drop);
    mat.colorNode = SNOW_COLOR.mul(this.light);
    const d = length(at).toVarying();
    const faint = mix(float(0.9), mix(0.28, 0.5, this.big), drop).toVarying();
    const isDrop = drop.toVarying();
    const thin = wide
      .mul(SIDE / 2)
      .div(card)
      .toVarying();
    const one = instanceIndex.toFloat().toVarying();
    const col = uv().x.mul(SIDE);
    const which = one.mul(SIDE).add(floor(col)).toVar();
    const down = uv()
      .y.sub(hash(which).mul(1 - 1 / TALL))
      .mul(TALL);
    const aside = hash(which.add(7919)).sub(0.5).mul(0.7);
    const streaks = smoothstep(
      thin,
      thin.mul(0.3),
      abs(fract(col).sub(0.5).add(aside)),
    )
      .mul(smoothstep(0, 0.35, down))
      .mul(smoothstep(1, 0.8, down))
      .mul(hash(which.add(104729)).mul(0.6).add(0.4));
    const dot = smoothstep(0.5, 0.15, length(uv().sub(0.5)));
    mat.opacityNode = mix(dot, streaks, isDrop)
      .mul(smoothstep(cube.mul(0.5), cube.mul(0.32), d).toVarying())
      .mul(smoothstep(mix(1.5, 0.8, drop), mix(5, 3, drop), d).toVarying())
      .mul(this.amount)
      .mul(faint);
    this.mesh = new THREE.Sprite(mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.count = this.n ?? flakes(); // the first frames (warmUp) build its pipeline
    this.mesh.visible = false;
  }

  /** dt: game seconds. cam: the camera, planet-fixed; going: how fast what it looks at goes, over the ground; at: the same in render space; spin: the planet's turn; day 0..1. */
  update(
    dt: number,
    w: Weather & { rain: number },
    cam: Vec3,
    going: Vec3,
    at: THREE.Vector3,
    body: Body,
    spin: number,
    day: number,
    show: boolean,
    falls: Falling = SNOWFALL,
  ) {
    snowColor.value.setHex(falls.color);
    const k = Math.min(1, dt * 0.7);
    const want = Math.max(0, Math.min(1, w.ground));
    SNOW.value =
      Math.abs(want - SNOW.value) < 0.003 || !dt
        ? want
        : SNOW.value + (want - SNOW.value) * k;
    const moved = this.last
      ? Math.hypot(...sub(cam, this.last)) / Math.max(dt, 1e-3)
      : 0; // m/s: past a point they'd only flicker
    this.last = cam;
    const all = w.snow + w.rain;
    const amount =
      Math.max(0, Math.min(1, all)) *
      (1 - THREE.MathUtils.smoothstep(moved, 120, 500));
    this.mesh.visible = show && amount > 0.01;
    if (!this.mesh.visible) return;
    // Down, and along with a wind that comes in gusts and slowly turns.
    const up = norm(cam);
    const east = norm([up[2], 0, -up[0]]);
    const north = cross(up, east);
    const wrap = (x: number, by = L) => ((x % by) + by) % by;
    this.t += dt;
    const gust =
      0.9 +
      1.5 *
        Math.max(
          0,
          Math.sin(this.t * 0.23) + 0.5 * Math.sin(this.t * 0.61 + 1),
        );
    const way = this.t * 0.02;
    const go = add(
      scale(up, -falls.speed),
      add(
        scale(east, gust * Math.cos(way)),
        scale(north, gust * Math.sin(way)),
      ),
    );
    this.drift = [0, 1, 2].map((i) => wrap(this.drift[i] + go[i] * dt)) as Vec3;
    this.drops.value = w.rain / all;
    this.big.value = Math.min(1, w.rain);
    // Big drops fall faster, and the wind takes them along more.
    const fall = add(scale(up, falls.speed - 5 - 5 * w.rain), scale(go, 0.8));
    this.rainDrift = [0, 1, 2].map((i) =>
      wrap(this.rainDrift[i] + fall[i] * dt, L_RAIN),
    ) as Vec3;
    this.rainOff.value.set(
      wrap(this.rainDrift[0] - cam[0], L_RAIN),
      wrap(this.rainDrift[1] - cam[1], L_RAIN),
      wrap(this.rainDrift[2] - cam[2], L_RAIN),
    );
    this.past.value.set(...sub(fall, going));
    this.off.value.set(
      wrap(this.drift[0] - cam[0]),
      wrap(this.drift[1] - cam[1]),
      wrap(this.drift[2] - cam[2]),
    );
    this.amount.value = Math.min(1, amount * 1.5);
    // (Drops are thin, and a snowstorm is thick: up to twice as many.)
    this.mesh.count = Math.max(
      1,
      Math.round(
        (this.n ?? flakes()) *
          amount *
          (1 + Math.max(this.drops.value, 2 * amount - 1)),
      ),
    );
    this.light.value = 0.22 + 0.78 * day;
    this.mesh.position.copy(at);
    setTurn(this.mesh, body, spin);
  }
}
