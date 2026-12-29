/**
 * A long room as a real station's is: equipment racks on four sides of a square way through, and in a cabin, places
 * to sleep, each with its window. In each face's own axes: x out from the room's middle, y up it, z across.
 */
import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { Bag, C, rod, TAU, type Geo } from "./bag";

/** Rooms lined with racks (not those a mod brings ready-made). */
export const racked = (d: PartDef) =>
  !d.inside && (d.shape === "lab" || d.shape === "habitat");

/** From the middle of a room of radius W to the face of its racks. */
export const faceAt = (W: number) => W * 0.56;

type Put = (g: Geo, x: number, y: number, z: number) => Geo;
const turned =
  (a: number): Put =>
  (g, x, y, z) =>
    g.translate(x, y, z).rotateY(a);
const box = (deep: number, h: number, w: number) =>
  new THREE.BoxGeometry(deep, h, w);
const BAGS = [C.bag, C.bag2, C.locker, C.green];

/** A sleeping place: how wide to each side, from where up to where, of a room h long with its racks at f. */
const berth = (f: number, h: number) => ({
  half: f * 0.62,
  y0: h * 0.14,
  y1: h * 0.83,
});
/** A cabin's three sides with windows. */
const SLEEPS = [0, 2, 3];

/**
 * The nearest place to p (the room's axes) inside one of a cabin's sleeping places, which one floats into right up
 * to the window; none in another room. keep: how far a body stays from what is solid; ways: as racks() takes them.
 */
export function inBerths(
  d: PartDef,
  W: number,
  h: number,
  p: THREE.Vector3,
  keep: number,
  ways: number[],
) {
  if (!racked(d) || d.shape !== "habitat") return [];
  const f = faceAt(W);
  const { half, y0, y1 } = berth(f, h);
  const to = (v: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, v));
  const up = new THREE.Vector3(0, 1, 0);
  return SLEEPS.map((i) => (i * TAU) / 4)
    .filter((a) => !ways.some((w) => Math.cos(w - a) > Math.SQRT1_2))
    .map((a) => {
      const q = p.clone().applyAxisAngle(up, -a);
      q.set(
        to(q.x, f - keep - 0.05, W - keep),
        to(q.y, y0 + keep, y1 - keep),
        to(q.z, keep - half, half - keep),
      );
      return q.applyAxisAngle(up, a);
    });
}

/** One rack, h tall and w wide, its face at x = f. */
function rack(
  lit: Bag,
  glow: Bag,
  at: Put,
  f: number,
  y: number,
  h: number,
  w: number,
  kind: number,
) {
  lit.add(C.trim, at(box(0.3, h - 0.02, w - 0.02), f + 0.16, y, 0));
  lit.add(C.wall, at(box(0.02, h - 0.07, w - 0.07), f + 0.005, y, 0));
  const n = (u: number) => u * (w - 0.14);
  const u = (v: number) => y + v * (h - 0.12);
  if (kind === 0) {
    // A computer: a screen, keys, a column of lamps.
    lit.add(
      C.dark,
      at(box(0.03, h * 0.5, w * 0.62), f - 0.01, u(0.18), n(-0.14)),
    );
    glow.add(
      C.screen,
      at(box(0.006, h * 0.42, w * 0.54), f - 0.028, u(0.18), n(-0.14)),
    );
    lit.add(C.dark, at(box(0.05, 0.02, w * 0.6), f - 0.02, u(-0.2), n(-0.14)));
    for (let i = 0; i < 5; i++)
      glow.add(
        i % 3 ? C.led : C.lamp,
        at(box(0.006, 0.022, 0.022), f - 0.008, u(0.36 - i * 0.14), n(0.36)),
      );
  } else if (kind === 1) {
    // Drawers, each with its pull and label.
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 2; c++) {
        const [yy, zz] = [u(0.32 - r * 0.32), n(c ? 0.25 : -0.25)];
        lit.add(C.locker, at(box(0.02, h * 0.25, w * 0.4), f - 0.008, yy, zz));
        lit.add(C.dark, at(box(0.03, 0.018, w * 0.14), f - 0.025, yy, zz));
        lit.add(C.pad, at(box(0.004, 0.025, 0.05), f - 0.02, yy + 0.045, zz));
      }
  } else if (kind === 2) {
    // Bags of stores under straps.
    for (let r = 0; r < 2; r++)
      for (let c = 0; c < 2; c++)
        lit.add(
          BAGS[(r * 2 + c) % 4],
          at(
            new THREE.CapsuleGeometry(0.07, w * 0.22, 4, 10)
              .rotateX(TAU / 4)
              .scale(0.8, (h * 0.34) / 0.14, 1),
            f - 0.04,
            u(r ? -0.23 : 0.23),
            n(c ? 0.25 : -0.25),
          ),
        );
    for (const zz of [-0.25, 0.25])
      lit.add(C.pad, at(box(0.012, h * 0.86, 0.03), f - 0.1, y, n(zz)));
  } else {
    // A glovebox or oven: a window with two ports.
    lit.add(C.dark, at(box(0.05, h * 0.55, w * 0.7), f - 0.02, u(0.14), 0));
    glow.add(0x2a5560, at(box(0.006, h * 0.4, w * 0.56), f - 0.05, u(0.14), 0));
    for (const zz of [-0.16, 0.16])
      lit.add(
        C.pad,
        at(
          new THREE.TorusGeometry(0.07, 0.018, 8, 20).rotateY(TAU / 4),
          f - 0.055,
          u(0.06),
          zz,
        ),
      );
    for (let i = -2; i <= 2; i++)
      glow.add(
        i % 2 ? C.led : C.screen,
        at(box(0.006, 0.025, 0.025), f - 0.008, u(-0.3), i * 0.07),
      );
  }
  // A hand rail across the foot of each.
  lit.add(
    C.rail,
    at(box(0.025, 0.022, w * 0.7), f - 0.06, y - h / 2 + 0.04, 0),
  );
}

/** A face of racks from y0 to y1. */
function wall(
  lit: Bag,
  glow: Bag,
  a: number,
  f: number,
  y0: number,
  y1: number,
  seed: number,
) {
  const at = turned(a);
  const w = f; // two abreast fill the face
  const rows = Math.max(1, Math.round((y1 - y0) / 0.7));
  const h = (y1 - y0) / rows;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < 2; c++) {
      const kind = (seed + r * 3 + c * 5 + ((r * c) % 2)) % 4;
      rack(
        lit,
        glow,
        (g, x, y, z) => at(g, x, y, z + (c ? w / 2 : -w / 2)),
        f,
        y0 + (r + 0.5) * h,
        h,
        w,
        kind,
      );
    }
}

/** Somewhere to sleep, from y0 to y1: walls back to the hull, the bag, and what one has from home. */
function bunk(
  lit: Bag,
  glow: Bag,
  a: number,
  f: number,
  W: number,
  h: number,
  who: number,
) {
  const { half, y0, y1 } = berth(f, h);
  const at = turned(a);
  const deep = W - f - 0.02;
  const mid = (y0 + y1) / 2;
  for (const s of [-1, 1])
    lit.add(C.pad, at(box(deep, y1 - y0, 0.03), f + deep / 2, mid, s * half));
  for (const y of [y0, y1])
    lit.add(C.pad, at(box(deep, 0.03, 2 * half), f + deep / 2, y, 0));
  // The frame of its opening, and the curtain drawn to one side.
  for (const s of [-1, 1])
    lit.add(
      C.rail,
      at(box(0.04, y1 - y0 + 0.04, 0.04), f, mid, s * (half + 0.01)),
    );
  for (let i = 0; i < 4; i++)
    lit.add(
      BAGS[who % 4],
      at(
        new THREE.CylinderGeometry(0.028, 0.028, y1 - y0 - 0.06, 8),
        f + 0.03,
        mid,
        -half + 0.05 + i * 0.045,
      ),
    );
  // The bag, standing, strapped to the wall, with a pillow.
  lit.add(
    BAGS[(who + 1) % 4],
    at(
      new THREE.CapsuleGeometry(0.2, 0.95, 8, 16).scale(0.55, 1, 1),
      W - 0.16,
      y0 + 0.75,
      -half * 0.35,
    ),
  );
  lit.add(
    C.wall,
    at(
      new THREE.SphereGeometry(0.13, 14, 10).scale(0.5, 0.8, 1.2),
      W - 0.14,
      y0 + 1.55,
      -half * 0.35,
    ),
  );
  // A calendar, two pictures, a shelf and a reading lamp.
  const x = W - 0.12;
  const z = half * 0.5;
  lit.add(C.wall, at(box(0.02, 0.28, 0.24), x, mid + 0.02, z));
  lit.add(0xc8503c, at(box(0.006, 0.06, 0.24), x - 0.013, mid + 0.13, z));
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 5; c++)
      lit.add(
        C.dark,
        at(
          box(0.004, 0.022, 0.022),
          x - 0.012,
          mid + 0.05 - r * 0.055,
          z - 0.08 + c * 0.04,
        ),
      );
  for (const [dy, dz, sky] of [
    [-0.3, -0.07, 0x7ab8e0],
    [-0.34, 0.11, 0xe8c070],
  ]) {
    lit.add(C.trim, at(box(0.02, 0.17, 0.15), x, mid + dy, z + dz));
    glow.add(sky, at(box(0.004, 0.13, 0.11), x - 0.013, mid + dy, z + dz));
    lit.add(
      C.bag2,
      at(
        new THREE.SphereGeometry(0.025, 8, 6).scale(0.2, 1, 1),
        x - 0.018,
        mid + dy - 0.005,
        z + dz,
      ),
    );
  }
  lit.add(C.trim, at(box(0.1, 0.02, half * 0.8), W - 0.17, y0 + 0.35, z));
  glow.add(C.lamp, at(box(0.05, 0.02, 0.14), f + 0.1, y1 - 0.04, z));
}

/** The four faces of a long room, and the light strips and rails in its corners. */
export function racks(
  lit: Bag,
  glow: Bag,
  W: number,
  h: number,
  cabin: boolean,
  /** The ways through the wall, as angles: those faces are left open. */
  ways: number[],
) {
  const f = faceAt(W);
  const y0 = 0.22;
  const y1 = h - 0.22;
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4;
    if (ways.some((w) => Math.cos(w - a) > Math.SQRT1_2)) continue;
    // (a cabin's windows are on three sides: those are where one sleeps)
    if (cabin && i !== 1) bunk(lit, glow, a, f, W, h, i);
    else wall(lit, glow, a, f, y0, y1, i);
    // What closes a face off above and below its racks, out to the hull.
    for (const y of [y0 - 0.02, y1 + 0.02])
      lit.add(C.dark, turned(a)(box(0.3, 0.03, 2 * f), f + 0.16, y, 0));
    const c = a + TAU / 8;
    const out = f * Math.SQRT2 - 0.05;
    const corner = (x: number, y: number) =>
      [x * Math.cos(c), y, -x * Math.sin(c)] as [number, number, number];
    lit.add(C.rail, rod(corner(out - 0.07, y0), corner(out - 0.07, y1), 0.017));
    glow.add(
      C.lamp,
      turned(c)(box(0.015, (y1 - y0) * 0.8, 0.05), out, h / 2, 0),
    );
    lit.add(C.trim, turned(c)(box(0.05, y1 - y0, 0.09), out + 0.04, h / 2, 0));
  }
}
