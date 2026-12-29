// Writes public/models/gen.reactor.glb: a small fission reactor for a lander's side, with its radiator.
// Run: node scripts/make-reactor-model.mjs
import { writeFileSync } from "node:fs";
import * as THREE from "three";
import { pack } from "./pack.mjs";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// GLTFExporter reads Blobs with FileReader, which Node lacks.
globalThis.FileReader = class {
  readAsArrayBuffer(b) {
    b.arrayBuffer().then((r) => {
      this.result = r;
      this.onloadend?.();
    });
  }
  readAsDataURL(b) {
    b.arrayBuffer().then((r) => {
      this.result = `data:${b.type};base64,${Buffer.from(r).toString("base64")}`;
      this.onloadend?.();
    });
  }
};

const frame = new THREE.MeshStandardMaterial({
  name: "frame",
  color: 0xb4b8be,
  metalness: 0.6,
  roughness: 0.4,
});
const accent = new THREE.MeshStandardMaterial({
  name: "accent",
  color: 0xd9542c,
  metalness: 0.15,
  roughness: 0.45,
});
const mount = new THREE.MeshStandardMaterial({
  name: "mount",
  color: 0x2a2b2e,
  metalness: 0.3,
  roughness: 0.7,
});

const panel = new THREE.MeshStandardMaterial({
  name: "panel",
  color: 0xe6e8ea,
  metalness: 0.1,
  roughness: 0.55,
});

// Origin at the bottom, +Y up the rocket, +X out of the hull, whose face is at x = -0.4 (see src/vessel/parts/gen.reactor.json).
const can = (r, h, y, seg = 20) =>
  new THREE.CylinderGeometry(r, r, h, seg).translate(0, y, 0);
const box = (w, h, d, x, y, z) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const add = (g, m) => root.add(new THREE.Mesh(mergeGeometries(g), m));
const root = new THREE.Group();
root.name = "gen.reactor";

// The core at the bottom, its shield over it, and the converters above.
add([can(0.3, 0.55, 0.3), can(0.14, 0.45, 1.2, 12)], mount);
add([can(0.36, 0.1, 0.63), can(0.2, 0.12, 1.48)], frame);
add([can(0.31, 0.06, 0.16), can(0.31, 0.06, 0.44)], accent);
// The bracket to the hull.
add(
  [box(0.14, 0.08, 0.3, -0.35, 0.3, 0), box(0.24, 0.06, 0.18, -0.29, 1.2, 0)],
  frame,
);
// The radiator: white leaves round the mast, none toward the hull, each with its pipes.
const leaves = [],
  pipes = [];
for (const a of [-2, -1, 0, 1, 2]) {
  const turn = (a * Math.PI) / 4;
  leaves.push(box(0.46, 0.95, 0.018, 0.4, 1.2, 0).rotateY(turn));
  for (const y of [0.85, 1.2, 1.55])
    pipes.push(box(0.48, 0.02, 0.028, 0.39, y, 0).rotateY(turn));
}
add(leaves, panel);
add(pipes, frame);

new GLTFExporter().parse(
  root,
  async (glb) => {
    writeFileSync(
      new URL("../public/models/gen.reactor.glb", import.meta.url),
      await pack(glb),
    );
    const b = new THREE.Box3().setFromObject(root, true);
    console.log(
      b.min.toArray().map((v) => v.toFixed(2)),
      b.max.toArray().map((v) => v.toFixed(2)),
    );
  },
  (e) => {
    throw e;
  },
  { binary: true },
);
