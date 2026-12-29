/**
 * The airlock's warning lamps: while the air is being pumped out or let in, the white lights go out and red and yellow
 * beacons sweep the walls. All of it is worked out in the shaders: no lights of the scene.
 */
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  atan,
  attribute,
  dot,
  float,
  length,
  max,
  mix,
  normalLocal,
  positionLocal,
  time,
  uniform,
  vec3,
} from "three/tsl";
import { Bag, C, onWall, polar, TAU } from "./bag";

/** How far it is on for whoever floats there, for the body they see. */
export const wearer = { alarm: 0 };
/** How far the alarm is on in each room, 0..1. */
export const alarm = uniform(0).onObjectUpdate(
  ({ object }) => (object?.userData.alarm as number | undefined) ?? 0,
);

const RED = 0xff2a1a;
const YELLOW = 0xffd21e;
const SPIN = 5.5; // rad/s
/** Two to a wall between the lamps, high and low: turned opposite ways, red across from red. */
const spots = (W: number, h: number) =>
  [(3 * TAU) / 8, (7 * TAU) / 8].flatMap((a, i) =>
    [h - 0.28, 0.3].map((y, k) => ({
      a,
      y,
      at: polar(W - 0.07, a, y),
      color: (i + k) % 2 ? YELLOW : RED,
      way: k ? -1 : 1,
    })),
  );
/** The angle of v about the wall's own direction at a, as a beacon's mirror turns. */
const about = (v: THREE.Node<"vec3">, a: number) =>
  atan(v.x.mul(Math.sin(a)).add(v.z.mul(Math.cos(a))), v.y);

/** What the beacons throw on a wall of this room. */
export function alarmLight(W: number, h: number) {
  const p = positionLocal;
  let light: THREE.Node<"vec3"> = vec3(0.13, 0.025, 0.015);
  for (const s of spots(W, h)) {
    const to = p.sub(vec3(...s.at));
    const far = length(to);
    const beam = max(
      about(to, s.a)
        .sub(time.mul(SPIN * s.way))
        .cos(),
      0,
    ).pow(5);
    const c = new THREE.Color(s.color);
    light = light.add(
      vec3(c.r, c.g, c.b)
        .mul(beam.mul(1.5).add(0.05))
        .div(far.mul(far).add(0.7)),
    );
  }
  return light;
}

let domes: THREE.Material | null = null;
/** Dark glass until the alarm; then a bright side that goes round. */
function glass() {
  if (domes) return domes;
  const m = new THREE.MeshBasicNodeMaterial();
  // (each dome's own wall and way round are in its vertices)
  const s = attribute("spin", "vec2");
  const n = normalLocal;
  const turned = atan(n.x.mul(s.x.sin()).add(n.z.mul(s.x.cos())), n.y);
  const beam = max(turned.sub(time.mul(s.y)).cos(), 0).pow(3);
  m.colorNode = attribute("color", "vec3").mul(
    mix(float(0.3), beam.mul(1.6).add(0.45), alarm),
  );
  return (domes = m);
}

/** Their bases go with the room's lit mesh; the glass is one mesh of its own. */
export function beacons(W: number, h: number, lit: Bag) {
  const all = spots(W, h).map((s) => {
    lit.add(C.dark, onWall(W - 0.02, s.a, s.y, 0.04, 0.14, 0.14));
    const one = new Bag();
    one.add(
      s.color,
      new THREE.SphereGeometry(0.055, 16, 10).translate(...s.at),
    );
    const g = one.mesh(glass()).geometry;
    const n = g.getAttribute("position").count;
    const spin = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) spin.set([s.a, SPIN * s.way], i * 2);
    return g.setAttribute("spin", new THREE.BufferAttribute(spin, 2));
  });
  const mesh = new THREE.Mesh(mergeGeometries(all), glass());
  for (const g of all) g.dispose();
  return mesh;
}

/** A colour as the alarm shows it: only how bright it is, so that blue turns red as readily as white. */
export const bleached = (color: THREE.Node<"vec3">) =>
  vec3(dot(color, vec3(0.3, 0.55, 0.15)).add(0.12));
/** Lit by the beacons on a thing that may move, its own axes `at`: the sweep goes round it, red to yellow. */
export function alarmTint(color: THREE.Node<"vec3">) {
  const at = positionLocal;
  const beam = max(atan(at.y, at.x).sub(time.mul(SPIN)).cos(), 0).pow(3);
  const red = new THREE.Color(RED);
  const yellow = new THREE.Color(YELLOW);
  return bleached(color).mul(
    mix(
      vec3(red.r, red.g, red.b).mul(0.55),
      vec3(yellow.r, yellow.g, yellow.b),
      beam,
    ),
  );
}
