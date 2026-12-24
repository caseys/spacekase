import * as THREE from "three/webgpu";
import {
  abs,
  color,
  dot,
  float,
  max,
  mix,
  normalView,
  positionView,
  pow,
  smoothstep,
  vec3,
} from "three/tsl";
import { CRATER, VOLCANOES } from "../terrain/vents";
import { cross, norm } from "../sim/vec";

type Node = any;

/**
 * Cinder's ground (terrain recipe "icefire"): pale blue ice on its flats, ash darkening the volcanoes' slopes, and the glow
 * of each crater and of the one stream of lava down its side. dir: unit, planet-fixed; aux: the ice there; fw: metres a
 * pixel covers; d1, d2: the ground's grain. Returns the colour, and the glow (emissive) to add.
 */
export function cinderGround(o: {
  land: Node;
  dir: Node;
  aux: Node;
  fw: Node;
  d1: Node;
  d2: Node;
  R: number;
}): { color: Node; glow: Node } {
  const { dir, aux, fw, R } = o;
  let ash: Node = float(0);
  let hot: Node = float(0);
  for (const v of VOLCANOES) {
    const at = vec3(...v.at);
    // (metres from its middle: the chord, near enough on a cone a few km across)
    const x = dir.sub(at).length().mul(R).toVar();
    ash = max(ash, smoothstep(v.foot * 0.75, v.foot * 0.1, x));
    const crater = smoothstep(CRATER * 0.5, CRATER * 0.2, x);
    const halo = smoothstep(CRATER * 2.2, CRATER * 0.4, x).mul(0.25);
    // The lava: one stream down one side, wandering, thinning as it cools. Seen from far it is wider and fainter, never gone.
    const t = norm(cross(v.at, [0.3, 0.9, -0.2]));
    const n = cross(v.at, t);
    const u = dot(dir, vec3(...t)).mul(R);
    const w = dot(dir, vec3(...n)).mul(R);
    const along = smoothstep(CRATER * 0.35, CRATER * 0.55, u)
      .mul(smoothstep(v.foot * 0.5, v.foot * 0.2, u))
      .mul(smoothstep(v.foot, v.foot * 0.6, x)); // (this side of the world only)
    const width = float(45).mul(
      float(1)
        .sub(u.div(v.foot * 0.6))
        .max(0.2),
    );
    const seen = max(width, fw);
    const off = abs(w.sub(u.div(240).sin().mul(70)));
    const rill = smoothstep(seen, seen.mul(0.3), off)
      .mul(width.div(seen))
      .mul(along);
    hot = max(hot, max(crater, max(halo, rill.mul(0.8))));
  }
  // The ice: frozen steam. Thin by the shores, white with frost; deep over the basins, glacier blue-green, as thick clear ice
  // drinks the red out of the light. Looked at straight down you see into it; at a slant it gives back the sky, paler.
  const cover = aux.mul(2).min(1);
  const deep = aux.mul(2).sub(1).max(0).toVar();
  const grain = o.d1.add(o.d2.mul(0.6));
  const frost = color(0xe8f3f4);
  const clear = mix(color(0x8fd3dc), color(0x2a8aa6), deep.sqrt());
  const veneer = smoothstep(0.15, 0.75, grain.add(float(0.55).sub(deep))); // frost blown over it in drifts
  const into = abs(dot(normalView, positionView.normalize().negate()));
  const slant = pow(float(1).sub(into), 3);
  const ice = mix(mix(clear, frost, veneer.mul(0.75)), frost, slant.mul(0.5));
  const shore = smoothstep(0.2, 0.6, cover).mul(smoothstep(1, 0.75, cover));
  const ground = mix(
    o.land.mul(mix(float(1), float(0.55), ash)),
    ice,
    cover,
  ).mul(float(1).sub(shore.mul(0.25)));
  return {
    color: ground,
    glow: color(new THREE.Color(0xff5a14)).mul(hot.mul(hot).mul(2.6)),
  };
}
