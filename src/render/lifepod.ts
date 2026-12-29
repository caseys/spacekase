import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { setPoser } from "./models";
import { panesOf } from "./seatRoom";

/**
 * The Chrysalis survival pod: a dark canister on the side of a hull, out of which a ribbed, pearly skin fills like a
 * seed pod; and the pod itself once it has let go. Nothing here looks as if anybody on Tellus made it, but for the latches.
 */
const TAU = Math.PI * 2;
const RIBS = 9;
let shared: ReturnType<typeof make> | null = null;
function make() {
  return {
    case: new THREE.MeshStandardMaterial({
      color: 0x20262b,
      roughness: 0.55,
      metalness: 0.6,
    }),
    latch: new THREE.MeshStandardMaterial({
      color: 0xc8892c,
      roughness: 0.4,
      metalness: 0.7,
    }),
    skin: new THREE.MeshPhysicalMaterial({
      color: 0x2b4a55,
      roughness: 0.38,
      metalness: 0.45,
      iridescence: 1,
      iridescenceIOR: 1.8,
      iridescenceThicknessRange: [220, 520],
    }),
    seam: new THREE.MeshStandardMaterial({
      color: 0x0b2b29,
      emissive: 0x35d9c2,
      emissiveIntensity: 0.55,
      roughness: 0.5,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: 0x1c1408,
      emissive: 0xffb65a,
      emissiveIntensity: 0.7,
      roughness: 0.2,
      metalness: 0.3,
    }),
  };
}
const mats = () => (shared ??= make());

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
/** How far the skin stands out at an angle round and a height (-1 bottom .. 1 top): gores, gathered at both ends. */
const swell = (a: number, y: number) =>
  1 +
  0.055 * Math.abs(Math.sin((a * RIBS) / 2)) * (1 - y * y) -
  0.045 * (1 - y * y);
/** An egg of skin r wide and up high either way from its middle, with a glowing seam in each fold. */
function egg(to: THREE.Object3D, r: number, up: number) {
  const m = mats();
  const skin = new THREE.SphereGeometry(1, RIBS * 8, 28);
  const p = skin.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = r * swell(Math.atan2(z, x), y);
    p.setXYZ(i, x * k, y * up, z * k);
  }
  skin.computeVertexNormals();
  mesh(to, skin, m.skin);
  for (let n = 0; n < RIBS; n++) {
    const a = (n / RIBS) * TAU;
    const pts = Array.from({ length: 17 }, (_, i) => {
      const t = (i / 16) * Math.PI - Math.PI / 2;
      const y = Math.sin(t);
      const k = r * swell(a, y) * Math.cos(t) * 1.004;
      return new THREE.Vector3(Math.cos(a) * k, y * up, Math.sin(a) * k);
    });
    mesh(
      to,
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, r * 0.012, 5),
      m.seam,
    );
  }
}

/** The packed pod: its axis up the part's +Y, its back (-X) on the hull. The "inflate" clip fills the skin out of its face. */
function canister(g: THREE.Group, d: PartDef) {
  const m = mats();
  const r = d.rBot;
  const y = d.h / 2;
  mesh(
    g,
    new THREE.CapsuleGeometry(r, d.h - 2 * r, 6, 20).translate(0, y, 0),
    m.case,
  );
  for (const at of [0.28, 0.72]) {
    mesh(
      g,
      new THREE.TorusGeometry(r + 0.004, 0.018, 6, 28)
        .rotateX(Math.PI / 2)
        .translate(0, d.h * at, 0),
      m.latch,
    );
  }
  mesh(
    g,
    new THREE.BoxGeometry(0.03, d.h * 0.44, 0.035).translate(r, y, 0),
    m.seam,
  );
  const bag = new THREE.Group();
  const R = 0.72;
  bag.position.set(r, y, 0);
  bag.visible = false;
  bag.scale.setScalar(0.02); // hidden things still count to a part's size, as its picture is framed
  g.add(bag);
  const body = new THREE.Group();
  body.position.x = R * 0.92;
  bag.add(body);
  egg(body, R, R * 1.1);
  setPoser(g, {
    inflate: (at) => {
      bag.visible = at > 0;
      bag.scale.setScalar(Math.max(0.02, at));
    },
  });
}

/** The pod on its own, standing on its lower end, its hatch toward -Z. */
function sealed(g: THREE.Group, d: PartDef) {
  const m = mats();
  const r = d.rBot * 0.96;
  const up = d.h / 2;
  const body = new THREE.Group();
  body.position.y = up;
  g.add(body);
  egg(body, r, up);
  const hatch = d.crew!.hatch;
  const z = -r * 0.97;
  // A window for each seat, where its eye looks out (seatRoom.ts).
  const { frame, glass } = panesOf(d);
  for (const f of frame) mesh(g, f, m.case);
  for (const x of glass) mesh(g, x, m.glass);
  mesh(
    g,
    new THREE.TorusGeometry(0.36, 0.055, 8, 32).translate(0, hatch[1], z),
    m.case,
  );
  mesh(
    g,
    new THREE.CircleGeometry(0.34, 32)
      .rotateY(Math.PI)
      .translate(0, hatch[1], z - 0.005),
    m.case,
  );
  mesh(
    g,
    new THREE.CircleGeometry(0.13, 24)
      .rotateY(Math.PI)
      .translate(0, hatch[1] + 0.1, z - 0.012),
    m.glass,
  );
  for (const x of [-0.45, 0.45]) {
    mesh(
      g,
      new THREE.CapsuleGeometry(0.02, 0.6, 3, 8).translate(
        x,
        hatch[1],
        -r * 0.93,
      ),
      m.latch,
    ); // to hold on by
  }
  mesh(
    g,
    new THREE.SphereGeometry(0.06, 12, 8).translate(0, d.h + 0.02, 0),
    m.glass,
  );
}

/** Draw a survival pod's shape. False: the part is something else. */
export function addPod(g: THREE.Group, d: PartDef): boolean {
  if (d.shape !== "lifepod" && d.shape !== "lifebag") return false;
  (d.shape === "lifepod" ? canister : sealed)(g, d);
  return true;
}
