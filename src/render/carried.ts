import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import type { Mats } from "./partshapes";

// The things people carry (src/vessel/kit.ts), each small and plain enough to tell apart at 60 px. Origin at the bottom, +Y up.
let glass: THREE.Material | null = null;
const clear = () =>
  (glass ??= new THREE.MeshStandardMaterial({
    color: 0xcfe8f2,
    transparent: true,
    opacity: 0.32,
    roughness: 0.05,
    metalness: 0,
  }));
const soft = (w: number, h: number, d: number, r: number) => {
  // A cushion: a capsule squeezed to the width and depth it should have.
  const g = new THREE.CapsuleGeometry(r, h - 2 * r, 6, 16);
  g.scale(w / (2 * r), 1, d / (2 * r));
  return g;
};

/** Builds the model of one of them into g. False: it is not one. */
export function addCarried(g: THREE.Group, d: PartDef, m: Mats): boolean {
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    g.add(o);
    return o;
  };
  const cyl = (r0: number, r1: number, h: number, seg = 24) =>
    new THREE.CylinderGeometry(r1, r0, h, seg);
  switch (d.id) {
    case "own.jet": {
      // A backpack with two tanks, two nozzles below and a hand control on an arm at each side.
      put(soft(0.36, 0.5, 0.2, 0.09).translate(0, 0.37, 0), m.white);
      for (const s of [-1, 1]) {
        put(cyl(0.065, 0.065, 0.42).translate(s * 0.1, 0.38, -0.13), m.steel);
        put(cyl(0.07, 0.04, 0.12).translate(s * 0.1, 0.06, 0.0), m.dark);
        put(
          cyl(0.025, 0.025, 0.3)
            .rotateX(Math.PI / 2)
            .translate(s * 0.2, 0.36, 0.2),
          m.metal,
        );
        put(
          new THREE.SphereGeometry(0.035, 16, 12).translate(
            s * 0.2,
            0.36,
            0.36,
          ),
          m.accent,
        );
      }
      return true;
    }
    case "own.chute": {
      // A pack with two straps and a red handle on a cord.
      put(soft(0.34, 0.42, 0.14, 0.06).translate(0, 0.23, 0), m.white);
      for (const s of [-1, 1])
        put(
          new THREE.BoxGeometry(0.045, 0.42, 0.155).translate(
            s * 0.09,
            0.23,
            0.005,
          ),
          m.foam,
        );
      put(
        new THREE.TorusGeometry(0.035, 0.009, 10, 24).translate(
          0.1,
          0.1,
          0.085,
        ),
        m.accent,
      );
      put(
        cyl(0.004, 0.004, 0.1)
          .rotateZ(Math.PI / 2)
          .translate(0.045, 0.1, 0.082),
        m.dark,
      );
      return true;
    }
    case "own.radio": {
      // A handset: a body with a speaker grille, a knob and an antenna.
      put(soft(0.06, 0.11, 0.03, 0.012).translate(0, 0.055, 0), m.dark);
      put(
        cyl(0.017, 0.017, 0.006)
          .rotateX(Math.PI / 2)
          .translate(0, 0.075, 0.016),
        m.steel,
      );
      put(
        new THREE.BoxGeometry(0.03, 0.012, 0.004).translate(0, 0.035, 0.016),
        m.accent,
      );
      put(cyl(0.004, 0.003, 0.07, 10).translate(0.02, 0.145, 0), m.metal);
      put(cyl(0.008, 0.008, 0.012, 14).translate(-0.02, 0.116, 0), m.steel);
      return true;
    }
    case "own.sample": {
      // A clear tube with a stopper and a rock in it.
      put(cyl(0.02, 0.02, 0.085, 20).translate(0, 0.05, 0), clear());
      put(
        new THREE.SphereGeometry(
          0.02,
          20,
          10,
          0,
          Math.PI * 2,
          Math.PI / 2,
          Math.PI / 2,
        )
          .rotateX(Math.PI)
          .translate(0, 0.0075, 0),
        clear(),
      );
      put(cyl(0.022, 0.022, 0.016, 20).translate(0, 0.098, 0), m.steel);
      put(
        new THREE.IcosahedronGeometry(0.014, 1)
          .scale(1, 0.8, 1)
          .translate(0, 0.025, 0),
        m.copper,
      );
      return true;
    }
    case "kit.repair": {
      // A case with a handle, two latches and a screwdriver clipped on the front.
      put(soft(0.27, 0.16, 0.1, 0.03).translate(0, 0.08, 0), m.white);
      put(
        new THREE.BoxGeometry(0.272, 0.02, 0.102).translate(0, 0.09, 0),
        m.accent,
      );
      put(
        new THREE.TorusGeometry(0.05, 0.009, 10, 24, Math.PI).translate(
          0,
          0.16,
          0,
        ),
        m.steel,
      );
      for (const s of [-1, 1])
        put(
          new THREE.BoxGeometry(0.03, 0.03, 0.01).translate(
            s * 0.08,
            0.1,
            0.052,
          ),
          m.steel,
        );
      put(
        cyl(0.01, 0.01, 0.07, 12)
          .rotateZ(Math.PI / 2)
          .translate(-0.04, 0.045, 0.058),
        m.dark,
      );
      put(
        cyl(0.004, 0.004, 0.06, 8)
          .rotateZ(Math.PI / 2)
          .translate(0.025, 0.045, 0.058),
        m.metal,
      );
      return true;
    }
  }
  return false;
}
