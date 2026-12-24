import * as THREE from "three/webgpu";
import { RING } from "../terrain/ring";
import { Kit, METAL, type Lamp, type Way } from "./buildings";
import { disc, placed, slab, wedge, type XZ } from "./heavyPad";
import {
  BLU,
  CON,
  CON2,
  CON3,
  PAINT,
  PALE,
  ROUGH,
  SOOT,
  STL,
  WHT,
  YEL,
  blk,
  fine,
  lampPost,
  lerp,
  pipe,
} from "./launchPads";

/** The ring pad as it is drawn: the measures of terrain/ring.ts, in the gear's frame (x north, y up from the deck, z east). */
type P3 = [number, number, number];
const GREY = 0x8a9298;
const PLATE = { rough: 0.5, metal: 0.2 };

export function ringPad(): Way {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const { y: S, apron, bay } = RING;
  const Y = apron.y;
  const C: XZ = [0, apron.z];
  slab(k, [disc(apron.r, C, fine() ? 72 : 28)], [-1, Y], CON2, CON);
  slab(k, [disc(24, [0, 0], fine() ? 48 : 20)], [Y, Y + 0.03], SOOT, 0x7d7870);
  spray(k, Y);
  ring(k, Y);
  platform(k, Y);
  ways(k);
  // The transport's way in, two pale tracks on tarmac, and marks where it stops.
  const edge = -Math.sqrt(apron.r ** 2 - (bay.z - apron.z) ** 2) + 1;
  blk(k, [bay.end, edge], [-1, Y], [bay.z - 10, bay.z + 10], 0x5c5f61);
  for (const s of [-6, 6])
    blk(
      k,
      [bay.end, bay.x],
      [Y, Y + 0.03],
      [bay.z + s - 2.4, bay.z + s + 2.4],
      0xa39b88,
    );
  for (const [s, t] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ]) {
    const [x, z] = [-28 + s * 9.5, bay.z + t * 9.5];
    blk(k, [x - 1.6, x + 1.6], [Y, Y + 0.06], [z - 0.25, z + 0.25], YEL);
    blk(k, [x - 0.25, x + 0.25], [Y, Y + 0.06], [z - 1.6, z + 1.6], YEL);
  }
  for (const [x, z] of [
    [-50, bay.z - bay.half - 3],
    [-50, bay.z + bay.half + 3],
    [30, 38],
    [-30, 38],
  ])
    lampPost(k, lamps, x, z, 0, 12, 30);
  const posts = lamps.length;
  lamps.push([0, S - 4, 0, 26], [0, S - 3, -24, 18]);
  return {
    geo: k.done(lamps).translate(0, -S, 0),
    lamps: lamps.slice(0, posts).map(([x, y, z, r]): Lamp => [x, y - S, z, r]),
  };
}
/** The steel floor under the ring that sprays water. */
function spray(k: Kit, Y: number) {
  slab(k, [disc(12.5, [0, 0], 12)], [Y, Y + 0.5], STL, 0x4d545b);
  if (!fine()) return;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 2 * Math.PI;
    const end: P3 = [Math.cos(a) * 12, Y + 0.52, Math.sin(a) * 12];
    k.bar([0, Y + 0.52, 0], end, 0.18, PALE, METAL);
  }
  for (const r of [4, 8])
    k.add(
      new THREE.TorusGeometry(r, 0.14, 6, 40)
        .rotateX(Math.PI / 2)
        .translate(0, Y + 0.55, 0),
      PALE,
      METAL,
    );
}
/** The ring on its six legs, which lean in, each in a white jacket with a water pipe beside it. */
function ring(k: Kit, Y: number) {
  const S = RING.y;
  for (let i = 0; i < 6; i++) {
    const at = (r: number, y: number, more = 0.5): P3 => {
      const a = ((i + more) / 6) * 2 * Math.PI;
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    };
    const foot = at(12.4, Y);
    pipe(k, foot, at(9.6, S - 2.2), 1.25, WHT, PAINT, 20);
    k.tube(2.1, 1.9, 1.4, foot[0], Y, foot[2], CON3, ROUGH, 20);
    k.bar(at(11.1, S - 7.5), at(9.7, S - 2.6, 1.5), 0.5, STL, METAL);
    pipe(k, at(14.2, Y), at(11.2, S - 2), 0.28, BLU, METAL, 10);
  }
  const n = fine() ? 48 : 20;
  const round = (r: number) =>
    disc(r, [0, 0], n).map((p) => new THREE.Vector2(...p));
  const shape = new THREE.Shape(round(RING.r));
  shape.holes.push(new THREE.Path(round(RING.hole)));
  k.add(
    new THREE.ExtrudeGeometry(shape, { depth: 2.37, bevelEnabled: false })
      .rotateX(-Math.PI / 2)
      .translate(0, S - 2.4, 0),
    GREY,
    PLATE,
  );
  k.add(
    new THREE.TorusGeometry(RING.r + 0.1, 0.4, 8, n)
      .rotateX(Math.PI / 2)
      .translate(0, S - 1.2, 0),
    BLU,
    METAL,
  );
}
/** The platform the tower goes up from, as high as the ring: a steel floor on white legs, with a rail where nothing leads on. */
function platform(k: Kit, Y: number) {
  const S = RING.y;
  const { x: X, z0, z1 } = RING.deck;
  const { ramp, stairs } = RING;
  k.box(2 * X, 0.5, z1 - z0, 0, S - 0.54, (z0 + z1) / 2, GREY, PLATE);
  for (const z of [z0 + 0.6, (z0 + z1) / 2 - 1, z1 - 3.5])
    k.bar([-X, S - 1, z], [X, S - 1, z], 0.8, STL, METAL);
  for (const x of [-X + 0.8, X - 0.8]) {
    k.bar([x, S - 1, z0], [x, S - 1, z1], 0.8, STL, METAL);
    for (const z of [z0 + 0.6, (z0 + z1) / 2 - 1, z1 - 3.5]) {
      pipe(k, [x, Y, z], [x, S - 1, z], 0.7, WHT, PAINT, 16);
      k.box(2.4, 0.8, 2.4, x, Y, z, CON3, ROUGH);
    }
    k.bar([x, 1.5, z0 + 0.6], [x, S - 1.5, (z0 + z1) / 2 - 1], 0.3, WHT, PAINT);
    k.bar([x, S - 1.5, (z0 + z1) / 2 - 1], [x, 1.5, z1 - 3.5], 0.3, WHT, PAINT);
  }
  const E = X - 0.15;
  rail(k, [-E, z1], [-E, z0]);
  rail(k, [-E, z0], [-stairs.half, z0]);
  rail(k, [stairs.half, z0], [E, z0]);
  rail(k, [E, z0], [E, ramp.z - ramp.half]);
  rail(k, [E, ramp.z + ramp.half], [E, z1]);
}
/** A yellow handrail on the platform. */
function rail(k: Kit, [x0, z0]: XZ, [x1, z1]: XZ) {
  const S = RING.y;
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 2.5));
  for (const y of fine() ? [0.55, 1.1] : [1.1])
    k.bar([x0, S + y, z0], [x1, S + y, z1], 0.08, YEL, PAINT);
  for (let i = 0; i <= n; i++) {
    const [x, z] = [lerp(x0, x1, i / n), lerp(z0, z1, i / n)];
    k.bar([x, S, z], [x, S + 1.1, z], 0.08, YEL, PAINT);
  }
}
/** The two ways up: a ramp to drive, on trestles, and the crew's stairs. */
function ways(k: Kit) {
  const S = RING.y;
  const { deck, ramp, stairs } = RING;
  // (told as going out along +z from the platform's edge)
  const slope = (run: number, half: number) => {
    const at = (t: number, over: number, x: number): P3 => [
      x,
      S * (1 - t) + over,
      run * t,
    ];
    for (const s of [-1, 1]) {
      const x = s * half;
      k.bar(at(0, -0.35, x), at(1, -0.35, x), 0.7, STL, METAL);
      k.bar(at(0, 1.1, x), at(1, 1.1, x), 0.08, YEL, PAINT);
      const n = fine() ? Math.round(run / 3) : 4;
      for (let i = 0; i <= n; i++)
        k.bar(at(i / n, 0, x), at(i / n, 1.1, x), 0.08, YEL, PAINT);
    }
    for (let z = 7; S * (1 - z / run) > 2.5; z += 8) {
      const y = S * (1 - z / run) - 0.6;
      for (const s of [-1, 1])
        k.bar(
          [s * (half - 0.4), 0, z],
          [s * (half - 0.4), y, z],
          0.6,
          WHT,
          PAINT,
        );
      k.bar(
        [0.4 - half, y - 0.3, z],
        [half - 0.4, y - 0.3, z],
        0.6,
        STL,
        METAL,
      );
    }
    return at;
  };
  placed(k, deck.x, ramp.z, Math.PI / 2, () => {
    const run = ramp.foot - deck.x;
    const at = slope(run, ramp.half);
    const floor: [number, number][] = [
      [0, S],
      [run, 0],
      [run, -0.6],
      [0, S - 0.5],
    ];
    wedge(k, floor, ramp.half, 0x5c5f61);
    for (let i = 0; fine() && i < 9; i++)
      k.bar(
        at((i + 0.25) / 9, -0.06, 0),
        at((i + 0.7) / 9, -0.06, 0),
        0.2,
        0xe9e9e4,
        ROUGH,
      );
  });
  placed(k, 0, deck.z0, Math.PI, () => {
    const run = deck.z0 - stairs.foot;
    slope(run, stairs.half);
    const n = fine() ? 72 : 14;
    for (let i = 0; i < n; i++) {
      const y = S * (1 - (i + 0.5) / n);
      const z = (run * (i + 0.5)) / n;
      const deep = (run / n) * 0.55;
      blk(
        k,
        [-stairs.half, stairs.half],
        [y - 0.08, y],
        [z - deep, z + deep],
        GREY,
        PLATE,
      );
    }
  });
}
