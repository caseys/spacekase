/**
 * What makes a module lived in and worked in: the small things on the walls. All of it goes into the room's own
 * two meshes, so it costs nothing more to draw. Each thing is built flat against a wall: +X into the wall, Y along
 * the room, Z across.
 */
import { faceAt, racked } from "./racks";
import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { Bag, C, polar, rod, TAU, type Geo } from "./bag";

const RED = 0xc0392b;
const YELLOW = 0xe8b923;
const WHITE = 0xf2efe6;
const WOOD = 0xb07a45;
const PINK = 0xd97f9b;
const WATER = 0x3b9fd8;

const box = (deep: number, high: number, wide: number) =>
  new THREE.BoxGeometry(deep, high, wide);
const ball = (r: number) => new THREE.SphereGeometry(r, 12, 8);
/** A disc or a short drum facing the room. */
const drum = (r: number, deep: number, sides = 20) =>
  new THREE.CylinderGeometry(r, r, deep, sides).rotateZ(TAU / 4);
const hoop = (r: number, tube: number) =>
  new THREE.TorusGeometry(r, tube, 6, 24).rotateY(TAU / 4);

/** A place on the wall: `set` puts a shape there, `out` m off the wall, `z` across, `up` above. */
type Spot = (g: Geo, out?: number, z?: number, up?: number) => Geo;
const spot =
  (W: number, a: number, y: number): Spot =>
  (g, out = 0.02, z = 0, up = 0) =>
    g.translate(W - out, y + up, z).rotateY(a);

function extinguisher(at: Spot, lit: Bag) {
  lit.add(RED, at(new THREE.CapsuleGeometry(0.055, 0.2, 6, 12), 0.07));
  lit.add(C.dark, at(box(0.04, 0.04, 0.07), 0.07, 0, 0.17));
  for (const up of [-0.07, 0.07])
    lit.add(C.trim, at(box(0.13, 0.02, 0.13), 0.065, 0, up));
}
function vent(at: Spot, lit: Bag) {
  lit.add(C.trim, at(box(0.02, 0.17, 0.24), 0.02));
  for (let i = -2; i <= 2; i++)
    lit.add(C.dark, at(box(0.006, 0.014, 0.2), 0.033, 0, i * 0.028));
}
/** A soft stowage bag, strapped down. */
function cargo(at: Spot, lit: Bag, glow: Bag, color: number) {
  lit.add(color, at(box(0.13, 0.24, 0.32), 0.08));
  for (const z of [-0.08, 0.08])
    lit.add(C.dark, at(box(0.136, 0.25, 0.025), 0.081, z));
  lit.add(WHITE, at(box(0.006, 0.05, 0.09), 0.148, 0, 0.04));
  glow.add(YELLOW, at(box(0.006, 0.012, 0.06), 0.152, 0, 0.02));
}
/** A card with lines on it, on a clip: a checklist, a drawing, a calendar. */
function card(at: Spot, lit: Bag, glow: Bag, ink: number) {
  lit.add(WHITE, at(box(0.008, 0.2, 0.15), 0.035));
  lit.add(C.trim, at(box(0.02, 0.025, 0.06), 0.045, 0, 0.1));
  for (let i = 0; i < 4; i++)
    glow.add(
      ink,
      at(box(0.002, 0.012, 0.1 - (i % 3) * 0.02), 0.041, 0, 0.05 - i * 0.035),
    );
}
/** A coiled tether on its hook. */
function coil(at: Spot, lit: Bag, color: number) {
  for (const [r, out] of [
    [0.11, 0.05],
    [0.1, 0.07],
    [0.115, 0.09],
  ])
    lit.add(color, at(hoop(r, 0.012), out));
  lit.add(C.trim, at(drum(0.022, 0.12, 8), 0.06, 0, 0.1));
  lit.add(C.trim, at(box(0.03, 0.08, 0.025), 0.08, 0, -0.14));
}

/** Pouches of food on a strip, a water tap, and a guitar for the evenings. */
function home(d: PartDef, W: number, lit: Bag, glow: Bag) {
  const h = d.h;
  const galley = spot(W, TAU / 4, h * 0.72);
  lit.add(C.locker, galley(box(0.05, 0.34, 0.52), 0.035));
  [RED, YELLOW, C.green, WATER, PINK, WHITE].forEach((color, i) => {
    const z = ((i % 3) - 1) * 0.12;
    const up = i < 3 ? 0.07 : -0.07;
    lit.add(color, galley(box(0.03, 0.1, 0.08), 0.072, z, up));
    lit.add(C.dark, galley(box(0.008, 0.012, 0.085), 0.09, z, up + 0.05));
  });
  lit.add(C.trim, galley(box(0.07, 0.1, 0.09), 0.08, 0.22, -0.02));
  glow.add(WATER, galley(ball(0.012), 0.12, 0.22, -0.02));
  // The guitar: two round halves, a neck and strings.
  const g = spot(W, TAU / 4, h * 0.1);
  lit.add(WOOD, g(drum(0.14, 0.07), 0.06, 0, -0.04));
  lit.add(WOOD, g(drum(0.105, 0.069), 0.06, 0, 0.13));
  lit.add(C.dark, g(drum(0.042, 0.008), 0.097, 0, 0.05));
  lit.add(C.dark, g(box(0.03, 0.36, 0.036), 0.08, 0, 0.36));
  lit.add(WOOD, g(box(0.03, 0.09, 0.065), 0.08, 0, 0.57));
  for (const z of [-0.01, 0.01])
    glow.add(WHITE, g(box(0.002, 0.6, 0.003), 0.103, z, 0.22));
  // A drawing from home, and somebody's sock.
  const wall = spot(W, TAU / 4 - 0.25, h * 0.88);
  lit.add(WHITE, wall(box(0.008, 0.18, 0.24), 0.03));
  glow.add(YELLOW, wall(drum(0.03, 0.002), 0.036, 0.06, 0.04));
  glow.add(C.green, wall(box(0.002, 0.04, 0.22), 0.036, 0, -0.06));
  glow.add(RED, wall(box(0.002, 0.07, 0.04), 0.037, -0.04, -0.02));
  glow.add(
    RED,
    wall(box(0.002, 0.035, 0.035).rotateX(TAU / 8), 0.037, -0.04, 0.03),
  );
  const sock = spot(W, TAU / 4 + 0.35, h * 0.54);
  lit.add(PINK, sock(new THREE.CapsuleGeometry(0.035, 0.09, 4, 8), 0.06));
  lit.add(PINK, sock(box(0.05, 0.055, 0.09), 0.06, 0.04, -0.07));
  lit.add(WHITE, sock(box(0.075, 0.025, 0.075), 0.06, 0, 0.07));
  // And a little something growing.
  const bed = spot(W, TAU / 4 + 0.3, h * 0.3);
  lit.add(C.locker, bed(box(0.1, 0.09, 0.3), 0.07));
  for (let k = 0; k < 9; k++)
    lit.add(
      C.green,
      bed(
        ball(0.035 + (k % 3) * 0.008),
        0.08 + (k % 2) * 0.03,
        (k - 4) * 0.033,
        0.08 + (k % 3) * 0.025,
      ),
    );
}
/** A tank of small fish, a microscope and a laptop on their arms. */
function science(d: PartDef, W: number, lit: Bag, glow: Bag) {
  const h = d.h;
  const tank = spot(W, 0, h * 0.6);
  lit.add(C.dark, tank(box(0.09, 0.28, 0.4), 0.05));
  glow.add(0x14506e, tank(box(0.004, 0.23, 0.35), 0.098));
  [
    [-0.09, 0.04, YELLOW],
    [0.05, -0.02, RED],
    [0.11, 0.06, YELLOW],
  ].forEach(([z, up, color]) => {
    glow.add(color, tank(ball(0.022).scale(0.4, 0.7, 1.3), 0.106, z, up));
    glow.add(color, tank(box(0.004, 0.03, 0.022), 0.106, z - 0.035, up));
  });
  for (let i = 0; i < 6; i++)
    glow.add(
      C.green,
      tank(
        box(0.004, 0.05 + (i % 3) * 0.02, 0.012),
        0.104,
        -0.15 + i * 0.055,
        -0.085,
      ),
    );
  const scope = spot(W, TAU / 2, h * 0.45);
  lit.add(C.trim, scope(box(0.18, 0.025, 0.2), 0.1, 0, -0.12));
  lit.add(WHITE, scope(box(0.05, 0.2, 0.05), 0.06, 0, -0.02));
  lit.add(WHITE, scope(box(0.12, 0.045, 0.05), 0.1, 0, 0.08));
  lit.add(
    C.dark,
    scope(new THREE.CylinderGeometry(0.02, 0.026, 0.13, 10), 0.15, 0, 0.09),
  );
  glow.add(C.lamp, scope(ball(0.014), 0.15, 0, -0.09));
  const laptop = spot(W, TAU / 2, h * 0.66);
  lit.add(C.trim, laptop(box(0.12, 0.018, 0.02), 0.08));
  lit.add(C.dark, laptop(box(0.025, 0.19, 0.28), 0.14, 0, 0.09));
  glow.add(C.screen, laptop(box(0.003, 0.16, 0.25), 0.155, 0, 0.09));
  for (let i = 0; i < 4; i++)
    glow.add(
      WHITE,
      laptop(box(0.002, 0.01, 0.16 - i * 0.02), 0.158, -0.02, 0.14 - i * 0.03),
    );
  lit.add(C.dark, laptop(box(0.17, 0.014, 0.28), 0.22, 0, -0.01));
}
/** Bags on their way somewhere, and what every crossing has. */
function crossing(d: PartDef, W: number, lit: Bag, glow: Bag) {
  const h = d.h;
  const a = (3 * TAU) / 8;
  const b = (7 * TAU) / 8;
  cargo(spot(W, a, h * 0.22), lit, glow, WHITE);
  cargo(spot(W, a, h * 0.76), lit, glow, C.bag);
  cargo(spot(W, b, h * 0.26), lit, glow, C.locker);
  extinguisher(spot(W, b, h * 0.66), lit);
  vent(spot(W, a, h * 0.5), lit);
  // A clock: the station's time, going round sixteen dawns a day.
  const clock = spot(W, TAU / 8, h * 0.84);
  lit.add(C.dark, clock(drum(0.085, 0.03), 0.03));
  glow.add(C.screen, clock(hoop(0.072, 0.005), 0.048));
  glow.add(WHITE, clock(box(0.002, 0.055, 0.008), 0.05, 0, 0.026));
  glow.add(WHITE, clock(box(0.002, 0.008, 0.042), 0.05, 0.02));
}
/** Striped edging round the way out, tethers, a checklist and a belt of tools. */
function outfitting(d: PartDef, W: number, lit: Bag, glow: Bag) {
  const h = d.h;
  // (each piece lies on the curved wall where it is)
  for (let i = 0; i < 24; i++) {
    const t = (i / 24) * TAU;
    const x = 0.57 * Math.cos(t);
    lit.add(
      i % 2 ? C.dark : YELLOW,
      box(0.15, 0.045, 0.02)
        .rotateZ(t + TAU / 4)
        .translate(
          x,
          1.1 + 0.57 * Math.sin(t),
          -Math.sqrt((W - 0.02) ** 2 - x * x),
        ),
    );
  }
  coil(spot(W, (5 * TAU) / 8, h * 0.62), lit, YELLOW);
  coil(spot(W, (7 * TAU) / 8, h * 0.62), lit, C.rail);
  card(spot(W, (5 * TAU) / 8, h * 0.36), lit, glow, C.dark);
  const belt = spot(W, (7 * TAU) / 8, h * 0.34);
  lit.add(C.bag2, belt(box(0.03, 0.06, 0.34), 0.04));
  [-0.12, -0.04, 0.05, 0.12].forEach((z, i) => {
    lit.add(
      C.trim,
      belt(box(0.025, 0.14 + (i % 2) * 0.05, 0.022), 0.065, z, -0.06),
    );
    lit.add(
      i % 2 ? RED : YELLOW,
      belt(box(0.035, 0.06, 0.035), 0.065, z, 0.03),
    );
  });
}
/** A cupola: a rail of things to look with, and loops to hook one's feet under. */
function lookout(d: PartDef, lit: Bag, glow: Bag) {
  // Its floor is the node's end of it, y = SKIN; the windows rise from there.
  const W = d.rTop - 0.07;
  for (let i = 0; i < 3; i++) {
    const a = (i * TAU) / 3 + 0.5;
    const p = polar(W - 0.19, a - 0.16, 0.09);
    const q = polar(W - 0.19, a + 0.16, 0.09);
    const up = (v: typeof p): typeof p => [v[0], 0.135, v[2]];
    lit.add(
      C.rail,
      rod(p, up(p), 0.01),
      rod(up(p), up(q), 0.014),
      rod(up(q), q, 0.01),
    );
  }
  // A card of what to look for below, and a sticky note.
  const low = spot(W, TAU / 12, 0.14);
  lit.add(YELLOW, low(box(0.008, 0.07, 0.07), 0.035));
  glow.add(C.dark, low(box(0.002, 0.008, 0.045), 0.041, 0, 0.01));
  glow.add(C.dark, low(box(0.002, 0.008, 0.03), 0.041, 0, -0.012));
}

export function furnishings(d: PartDef, lit: Bag, glow: Bag, ways: number) {
  const W = d.rTop - 0.07;
  const h = d.h;
  if (d.shape === "cupola") return lookout(d, lit, glow);
  if (d.shape === "airlock") return outfitting(d, W, lit, glow);
  if (d.shape === "node") return crossing(d, W, lit, glow);
  if (racked(d)) {
    // On the faces of the racks (a room with ways through its sides has no face to spare).
    if (ways) return;
    const f = faceAt(d.rTop - 0.07) - 0.09;
    if (d.shape === "lab") return science(d, f, lit, glow);
    extinguisher(spot(f, TAU / 4 + 0.45, h * 0.2), lit);
    return home(d, f, lit, glow);
  }
}
