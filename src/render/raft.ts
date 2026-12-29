/**
 * The life raft (parts raft.pack and raft.open): a valise on the side of a hull, and the raft itself, a ring of orange
 * tube round a floor. One just thrown clear of a wreck blows itself up in its own good time: nothing, then in fits and
 * starts, one side first, sagging, and at last into shape.
 */
import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { setPoser } from "./models";

const TAU = Math.PI * 2;
/** s from the wreck until it is full. */
export const INFLATE = 9;
let born = 0;
let mats: ReturnType<typeof make> | null = null;
const make = () => ({
  tube: new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.65 }),
  band: new THREE.MeshStandardMaterial({
    color: 0xf4f1e8,
    roughness: 0.5,
    emissive: 0x333122,
  }),
  floor: new THREE.MeshStandardMaterial({ color: 0x23323f, roughness: 0.9 }),
});

/** The next raft built is one that has just come clear: it starts as a packet. */
export const inflateNext = () => (born = performance.now());
/** One is still filling: nobody has clambered in yet. */
export const inflating = () => performance.now() - born < INFLATE * 1000;

const mesh = (
  to: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
) => {
  const o = new THREE.Mesh(geo, mat);
  o.castShadow = o.receiveShadow = true;
  to.add(o);
  return o;
};
const ease = (x: number) => Math.min(1, Math.max(0, x));
/** How full a side is, t s after: nothing, a jerk, a pause, another, past full, and settled. */
const FITS: [number, number][] = [
  [0, 0.12],
  [2, 0.12],
  [2.3, 0.35],
  [3.4, 0.33],
  [3.7, 0.62],
  [5.2, 0.5],
  [5.8, 0.85],
  [6.9, 0.78],
  [7.4, 1.15],
  [8, 0.95],
  [INFLATE, 1],
];
function full(t: number) {
  const k = FITS.findIndex(([at]) => at > t);
  if (k < 0) return 1;
  if (k === 0) return FITS[0][1];
  const [a, x] = FITS[k - 1];
  const [b, y] = FITS[k];
  return x + (y - x) * ease((t - a) / (b - a));
}

/** A floor and a ring of tube round it, in six pieces so that one side can fill before the other. */
function ring(body: THREE.Object3D, r: number, m: ReturnType<typeof make>) {
  const floor = mesh(
    body,
    new THREE.CylinderGeometry(r, r, 0.06, 32).translate(0, 0.08, 0),
    m.floor,
  );
  const sides = Array.from({ length: 6 }, (_, i) => {
    const side = new THREE.Group();
    side.rotation.y = (i / 6) * TAU;
    body.add(side);
    const arc = TAU / 6 + 0.04;
    mesh(
      side,
      new THREE.TorusGeometry(r, 0.18, 12, 12, arc)
        .rotateX(Math.PI / 2)
        .translate(0, 0.2, 0),
      m.tube,
    );
    mesh(
      side,
      new THREE.TorusGeometry(r, 0.035, 6, 12, arc)
        .rotateX(Math.PI / 2)
        .translate(0, 0.38, 0),
      m.band,
    );
    return side;
  });
  return { floor, sides };
}

/** Draw a raft's shape. False: the part is something else. */
export function addRaft(g: THREE.Group, d: PartDef): boolean {
  if (d.shape !== "raftpack" && d.shape !== "raft") return false;
  const m = (mats ??= make());
  if (d.shape === "raftpack") {
    mesh(
      g,
      new THREE.CapsuleGeometry(d.rBot * 0.9, d.h - d.rBot, 6, 16).translate(
        0,
        d.h / 2,
        0,
      ),
      m.tube,
    );
    for (const y of [0.3, 0.7]) {
      mesh(
        g,
        new THREE.TorusGeometry(d.rBot * 0.92, 0.015, 6, 24)
          .rotateX(Math.PI / 2)
          .translate(0, d.h * y, 0),
        m.floor,
      );
    }
    // Still on the hull, it fills out of the valise's face, with the same fits and starts.
    const out = new THREE.Group();
    out.position.set(d.rBot, d.h / 2, 0);
    out.visible = false;
    out.scale.setScalar(0.02); // hidden things still count to a part's size, as its picture is framed
    g.add(out);
    const held = new THREE.Group();
    held.position.x = 1.1;
    out.add(held);
    ring(held, 0.92, m);
    setPoser(g, {
      inflate: (at) => {
        out.visible = at > 0;
        out.scale.setScalar(Math.max(0.02, full(at * INFLATE) * ease(at * 4)));
      },
    });
    return true;
  }
  const body = new THREE.Group();
  g.add(body);
  const { floor, sides } = ring(body, d.rBot - 0.18, m);
  const since = inflating() ? born : 0; // drawn late, it is as full as it is by then
  floor.onBeforeRender = () => {
    const now = performance.now() / 1000;
    const t = since ? now - since / 1000 : INFLATE;
    sides.forEach((side, i) => {
      // Round from the first side, the far one last.
      const k = full(t - Math.min(i, 6 - i) * 0.35 * ease((INFLATE - t) / 2));
      side.scale.set(0.2 + 0.8 * k, k, 0.2 + 0.8 * k);
    });
    floor.scale.setScalar(0.2 + 0.8 * full(t - 0.5));
    // Never quite still: on water it rides, elsewhere it merely wobbles.
    body.rotation.set(
      0.025 * Math.sin(now * 1.7),
      0,
      0.025 * Math.sin(now * 1.3 + 1),
    );
    body.position.y = 0.02 * Math.sin(now * 1.9);
  };
  return true;
}
