import * as THREE from "three/webgpu";
import { painted } from "./merge";
import type { PartDef, PartNode } from "../vessel/catalog";
import { endFace } from "./endCaps";
import { ends, outOf } from "./frameShapes";
import { setPoser } from "./models";
import { disc, hoop, wall, type Bag, type Mats } from "./partshapes";
import { strongly } from "./vivid";

/** The status lamps: lit, not shaded (shared, so every hub's lamps are one draw). */
let LAMP: THREE.Material | null = null;
const lamp = () =>
  (LAMP ??= strongly(new THREE.MeshBasicMaterial({ color: 0x35ff7a })));

/**
 * A station hub whose every mount is a docking port, each at its own size: the round body, and at each mount a collar sunk
 * into it, the hatch in a bright ring, three gold guide petals leaning in over the passage, latches between them, and two
 * green lamps that say it is free. Merged by material: a handful of draws for the whole hub.
 */
export function dockHub(d: PartDef, m: Mats, bag: Bag) {
  const far = d.h / 2;
  const ball = far * 0.93;
  bag.add(m.white, new THREE.SphereGeometry(ball, 32, 20).translate(0, far, 0));
  for (const n of ends(d))
    port(n, far - Math.sqrt(Math.max(0.01, ball ** 2 - n.size ** 2)), m, bag);
}

/** A short piece of the stack with one docking port on its side: plain mounts at the ends. */
export function dockInline(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  bag.add(m.white, wall(R, R, 0.04, d.h - 0.04));
  for (const y of [0.04, d.h - 0.04])
    bag.add(m.dark, hoop(R * 1.01, y - 0.04, y + 0.02));
  bag.add(m.cap, endFace(disc(R * 0.98, 0).translate(0, d.h, 0), "plate"));
  bag.add(m.cap, endFace(disc(R * 0.98, 0).rotateX(Math.PI), "plate"));
  for (const n of Object.values(d.nodes ?? {})) port(n, 0.08, m, bag);
}

/** A port that is the whole part, facing up: its nose cover is separate (noseCover), as it moves. */
export function dockShield(d: PartDef, m: Mats, bag: Bag) {
  const top: PartNode = { at: [0, d.h, 0], dir: [0, 1, 0], size: d.rTop };
  port(top, d.h - 0.02, m, bag);
  bag.add(m.cap, endFace(disc(d.rTop * 0.98, 0).rotateX(Math.PI), "plate"));
}

/** How far each petal of the nose cover folds back, radians: out flat, below the face that meets the other port. */
const FOLD = 2.6;
/** The cover over that port: a dome in three petals, each hinged on the collar's rim. */
export function noseCover(g: THREE.Group, d: PartDef, m: Mats) {
  const R = d.rTop * 1.02;
  const skin = (r: number, rise: number) =>
    Array.from({ length: 9 }, (_, i) => {
      const t = (i / 8) * (Math.PI / 2);
      return new THREE.Vector2(
        Math.max(0.001, r * Math.cos(t)),
        rise * Math.sin(t),
      );
    });
  const third = (pts: THREE.Vector2[]) =>
    new THREE.LatheGeometry(
      pts,
      16,
      -Math.PI / 3 + 0.01,
      (Math.PI * 2) / 3 - 0.02,
    ).translate(0, 0, -R);
  const outer = third(skin(R, R * 0.65));
  // The inside, its profile run the other way so that it faces in.
  const inner = third(skin(R - 0.03, R * 0.65 - 0.03).reverse());
  const petals = [0, 1, 2].map((i) => {
    const hinge = new THREE.Group();
    hinge.position.set(0, d.h + 0.07, R);
    for (const [geo, mat] of [
      [outer, m.white],
      [inner, m.dark],
    ] as const) {
      const o = new THREE.Mesh(geo, mat);
      o.castShadow = o.receiveShadow = true;
      hinge.add(o);
    }
    const round = new THREE.Group().add(hinge);
    round.rotation.y = (i * Math.PI * 2) / 3;
    g.add(round);
    return hinge;
  });
  setPoser(g, {
    deploy: (at) => petals.forEach((p) => (p.rotation.x = at * FOLD)),
  });
}

/** One docking port at mount n: a collar sunk `deep` into the body, the hatch in a bright ring, three gold guide petals, latches and lamps. */
function port(n: PartNode, deep: number, m: Mats, bag: Bag) {
  const R = n.size;
  const out = (g: THREE.BufferGeometry) => outOf(g, n);
  // The mount, as on the plain hub, at this port's size.
  bag.add(m.metal, out(wall(R * 0.94, R * 0.94, -deep - 0.02, 0)));
  bag.add(m.dark, out(hoop(R * 0.985, -0.07 * R, 0)));
  bag.add(m.accent, out(hoop(R * 0.95, -0.16 * R, -0.1 * R)));
  bag.add(m.cap, out(disc(R * 0.98, -0.004)));
  // The collar, a little proud, and the hatch in its bright ring.
  bag.add(m.metal, out(wall(R * 0.97, R * 0.97, -0.02, 0.07)));
  bag.add(m.accent, out(hoop(R * 0.985, 0.0, 0.035)));
  bag.add(
    m.dark,
    out(
      endFace(
        new THREE.CircleGeometry(R * 0.6, 32)
          .rotateX(-Math.PI / 2)
          .translate(0, 0.006, 0),
        "hatch",
      ),
    ),
  );
  bag.add(m.metal, out(hoop(R * 0.62, 0.0, 0.03)));
  const tall = Math.max(0.12, R * 0.22);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    // A guide petal: a thin gold plate leaning in, solid, so it shows from every side.
    bag.add(
      m.gold,
      out(
        new THREE.BoxGeometry(R * 0.5, tall, 0.03)
          .translate(0, tall / 2, 0)
          .rotateX(-0.45)
          .translate(0, 0.02, R * 0.8)
          .rotateY(a),
      ),
    );
    // A latch between two petals.
    const b = a + Math.PI / 3;
    bag.add(
      m.metal,
      out(
        new THREE.BoxGeometry(0.06, 0.05, 0.1)
          .rotateY(-b)
          .translate(Math.sin(b) * R * 0.88, 0.09, Math.cos(b) * R * 0.88),
      ),
    );
  }
  // Two lamps on the collar's rim, either side.
  for (const a of [Math.PI / 2, -Math.PI / 2])
    bag.add(
      lamp(),
      out(
        painted(
          new THREE.SphereGeometry(0.045, 8, 6).translate(
            Math.sin(a) * R,
            0.04,
            Math.cos(a) * R,
          ),
        ),
      ),
    );
}
