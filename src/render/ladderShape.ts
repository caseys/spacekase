import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { setPoser } from "./models";

/** The most rungs: a short one has as many as fit on it. */
const RUNGS = 12;
const PITCH = 0.25;
const SIDE = 0.16;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A telescopic ladder: a short housing on the hull, and as it opens (its deploy module) the two rails slide down out of it
 * and the rungs spread along them, folded together in the housing at first. The part is h tall (the housing); the rails reach
 * its ladder's length below its top.
 */
export function addTelescopicLadder(
  g: THREE.Group,
  d: PartDef,
  m: { dark: THREE.Material; metal: THREE.Material },
) {
  const top = d.h;
  const reach = d.ladder!.len;
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    g.add(o);
    return o;
  };
  mesh(
    new THREE.BoxGeometry(d.srfR, top, SIDE * 2 + 0.08).translate(
      -d.srfR / 2,
      top / 2,
      0,
    ),
    m.dark,
  );
  // Unit-long rails hanging from the top, stretched as it opens.
  const rails = [-SIDE, SIDE].map((z) => {
    const r = mesh(
      new THREE.BoxGeometry(0.028, 1, 0.028).translate(0, -0.5, z),
      m.metal,
    );
    r.position.y = top;
    r.name = "slides"; // (named, or it is merged with the rest and can't move: merge.ts)
    return r;
  });
  const rungs = Array.from(
    { length: Math.min(RUNGS, Math.round(reach / PITCH)) },
    () => {
      const r = mesh(new THREE.BoxGeometry(0.024, 0.024, SIDE * 2), m.metal);
      r.name = "slides";
      r.userData.bar = { half: SIDE, r: 0.012 }; // (for a hand: handFit.ts)
      return r;
    },
  );
  const pose = (at: number) => {
    for (const r of rails) r.scale.y = lerp(top, reach, at);
    rungs.forEach((r, k) => {
      const folded =
        0.1 + ((top - 0.2) * (rungs.length - 1 - k)) / (rungs.length - 1);
      r.position.y = lerp(folded, top - 0.2 - k * PITCH, at);
    });
  };
  pose(0);
  setPoser(g, { deploy: pose });
}
