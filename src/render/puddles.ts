import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  cameraPosition,
  dot,
  exp,
  float,
  floor,
  fract,
  hash,
  length,
  materialColor,
  max,
  mix,
  mx_noise_float,
  normalWorldGeometry,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  sin,
  smoothstep,
  step,
  time,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { FLASH } from "./lightning";
import type { Vec3 } from "../sim/vec";
import { settings } from "../quality";
import { skyParts } from "./skyColor";
import { UP } from "./windPush";
import { crewInWater } from "./crewMirror";

/**
 * Rain on the ground near the camera: it darkens, and puddles fill in its hollows while one stays there. A look only, on
 * this player's screen: they start afresh in another place. Off on low.
 */
type Node = any;
/** How wet the ground is, and how hard it rains on it, 0..1. */
export const WET = uniform(0);
const RAIN = uniform(0);
const FINE = uniform(0);
const SUN = uniform(new THREE.Vector3(1, 0, 0));
export const REACH = 140; // m
const SPLASHES = 60; // m, as far as drops are seen to hit
const FILLS = 100; // s of heavy rain
const DRIES = 240; // s
const AWAY = 1500; // m: another place
let at: Vec3 | null = null;
let then = 0; // the time it was, s

/** dt: game seconds; cam: planet-fixed. */
export function rainOn(
  rain: number,
  dt: number,
  cam: Vec3,
  sun: THREE.Vector3,
  t: number,
) {
  // (The clock was set, or a scene is at another time: other weather than there was.)
  const jumped = Math.abs(t - then) > 600 + 5 * dt;
  then = t;
  const far =
    jumped ||
    !at ||
    Math.hypot(cam[0] - at[0], cam[1] - at[1], cam[2] - at[2]) > AWAY;
  if (far) at = cam;
  // (Set here and not built in: the level can change while one plays.)
  RAIN.value = settings.preset === "low" ? 0 : rain;
  FINE.value = settings.preset === "medium" ? 0 : 1;
  SUN.value.copy(sun);
  WET.value =
    settings.preset === "low"
      ? 0
      : far
        ? rain * 0.35 // it was raining before one came
        : Math.max(
            0,
            Math.min(
              1,
              WET.value + dt * (rain > 0.02 ? rain / FILLS : -1 / DRIES),
            ),
          );
}

/** How far a place is wet (x), under a puddle (y) and open to the rain (z), 0..1. c: metres along the ground; level: 1 where it is flat and open. */
export const wetAt = (c: Node, level: Node): Node =>
  Fn(() => {
    const o = vec3(0).toVar();
    const dist = length(positionWorld.sub(cameraPosition));
    If(
      WET.greaterThan(0).and(dist.lessThan(REACH)).and(level.greaterThan(0)),
      () => {
        const near: Node = smoothstep(REACH, REACH * 0.5, dist).mul(level);
        const n: Node = mx_noise_float(c.div(3.4))
          .mul(0.75)
          .add(mx_noise_float(c.div(1.1)).mul(0.25));
        const edge: Node = mix(float(0.7), float(0.2), WET);
        o.assign(
          vec3(
            near.mul(smoothstep(0, 0.25, WET)),
            near.mul(smoothstep(edge, edge.add(0.07), n)),
            near,
          ),
        );
      },
    );
    return o;
  })().toVar();

/** How hard it rains on the ground by the camera, 0..1. */
export const raining = () => RAIN.value;
/** The sky a puddle mirrors, with the rings of the drops that fall in it. bend: which way ripples of its own tip it, along the ground. */
const puddleSky = (c: Node, much: Node, bend?: Node): Node =>
  Fn(() => {
    const o = vec3(0).toVar();
    If(much.greaterThan(0), () => {
      const cell: Node = c.div(0.45).toVar();
      const id: Node = floor(cell).toVar();
      const one: Node = (hash as Node)(dot(id, vec2(1, 157)).add(5e4)).toVar();
      const age: Node = fract(time.mul(1.1).add(one)).toVar();
      const r: Node = length(
        fract(cell).sub(
          vec2(one.mul(0.4).add(0.3), fract(one.mul(7)).mul(0.4).add(0.3)),
        ),
      ).sub(age.mul(0.3));
      const ring: Node = (sin(r.mul(70)) as Node)
        .mul(exp(r.mul(16).pow(2).negate()))
        .mul(age.oneMinus())
        .mul(RAIN);
      const look: Node = normalize(positionWorld.sub(cameraPosition));
      const nv = max(dot(look, UP).negate(), 0);
      const back: Node = normalize(
        bend
          ? reflect(look, UP).add(vec3(bend.x, 0, bend.y))
          : reflect(look, UP),
      ).toVar();
      const p: Node = skyParts(back, UP as Node, SUN as Node);
      const day = smoothstep(-0.08, 0.3, p.sunUp);
      // Under rain clouds it is their grey.
      const sky = mix(p.day.add(p.round), vec3(0.3, 0.35, 0.42), RAIN.min(1))
        .mul(day)
        .add(p.dusk.mul(smoothstep(-0.25, -0.02, p.sunUp)))
        .add(FLASH.mul(0.3));
      // (The rings bend whoever stands by it.)
      const seen = crewInWater(sky, normalize(back.add(ring.mul(0.08))), 0.02);
      o.assign(
        seen
          .mul(pow(nv.oneMinus(), 4).mul(0.8).add(0.1).mul(ring.add(1)))
          .mul(much),
      );
    });
    return o;
  })();

/**
 * Drops as they hit: a speck that flashes and opens into a ring, somewhere else in its cell each time. Drawn by the
 * ground itself, so they lie on it and cost nothing but its nearest pixels while it rains. None on low, one lot on
 * medium, two from high up.
 */
const splashes = (c: Node, open: Node): Node =>
  Fn(() => {
    const o = float(0).toVar();
    const dist = length(positionWorld.sub(cameraPosition));
    If(
      RAIN.greaterThan(0.02)
        .and(dist.lessThan(SPLASHES))
        .and(open.greaterThan(0)),
      () => {
        const lot = (k: number) => {
          const cell: Node = c
            .div(0.32)
            .add(k * 0.47)
            .toVar();
          const id: Node = floor(cell).toVar();
          const seed: Node = dot(id, vec2(1, 157))
            .add(5e4 + k * 7919)
            .toVar();
          const beat: Node = time
            .mul(2.6)
            .add((hash as Node)(seed).mul(9))
            .toVar();
          const age: Node = fract(beat).toVar();
          const go: Node = seed.add(floor(beat).mod(64).mul(31)).toVar();
          const x: Node = (hash as Node)(go).toVar();
          const y: Node = (hash as Node)(go.add(977)).toVar();
          const r: Node = length(
            fract(cell).sub(vec2(x, y).mul(0.6).add(0.2)),
          ).toVar();
          const wide: Node = age.mul(0.3);
          const soft: Node = max(dist.mul(0.006), 0.035);
          const falls = step(
            fract(x.mul(13).add(y)),
            RAIN.mul(0.9)
              .add(0.1)
              .mul(k ? 0.4 : 1),
          );
          o.addAssign(
            smoothstep(soft, 0, r.sub(wide).abs())
              .mul(smoothstep(0.5, 0, age))
              .mul(falls),
          );
        };
        lot(0);
        If(FINE.greaterThan(0), () => lot(1));
        o.mulAssign(open.mul(smoothstep(SPLASHES, SPLASHES * 0.4, dist)));
      },
    );
    return o;
  })();

/** The sky that other water on the ground mirrors: tipped by bend, and as much of it. */
export const skyIn = (bend: Node, much: Node): Node =>
  puddleSky(positionWorld.xz, much, bend);

/** What rain adds to the light of the ground: the sky in its puddles, and the drops as they hit. w: from wetAt. */
export const rainLight = (c: Node, w: Node): Node =>
  puddleSky(c, w.y).add(
    vec3(0.5, 0.55, 0.62).mul(
      splashes(c, w.z)
        .mul(0.8)
        .mul(smoothstep(-0.1, 0.3, dot(UP, SUN)).mul(0.9).add(0.1)),
    ),
  );

/** Rain on what is built. level: 0 where none falls; c: metres along the ground there. Returns wetAt's answer for it. */
export function rainedOn(
  mat: THREE.MeshStandardNodeMaterial,
  level: Node = float(1),
  c: Node = positionLocal.xz,
) {
  const w = wetAt(
    c,
    smoothstep(0.96, 0.99, dot(normalWorldGeometry, UP)).mul(level),
  );
  mat.colorNode = ((mat.colorNode ?? materialColor) as Node)
    .mul(mix(float(1), float(0.62), w.x))
    .mul(mix(float(1), float(0.6), w.y));
  mat.roughnessNode = mix(
    mix((mat.roughnessNode ?? float(mat.roughness)) as Node, float(0.5), w.x),
    float(0.1),
    w.y,
  );
  mat.emissiveNode = rainLight(c, w).add(mat.emissiveNode ?? vec3(0));
  return w;
}
