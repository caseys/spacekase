// Writes public/models/solar.panel.glb and solar.array.glb: folding solar panels with a "deploy" animation.
// Run: node scripts/make-solar-model.mjs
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
const cells = new THREE.MeshStandardMaterial({
  name: "cells",
  color: 0x14285c,
  metalness: 0.5,
  roughness: 0.22,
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

// Origin at the bottom, +Y up the rocket, +X out of the hull, whose face is at x = -srfR (see src/vessel/parts/solar.panel.json).
const box = (w, h, d, x, y, z) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);
function make(id, { HULL, LEAVES, L, W, T, GAP, NX, NZ, STRIPE }) {
  const root = new THREE.Group();
  root.name = id;
  root.add(
    new THREE.Mesh(
      mergeGeometries([
        box(0.03, L + 0.1, W * 0.6, HULL + 0.015, L / 2 + 0.1, 0),
        box(0.09, 0.12, 0.08, HULL + 0.06, 0.1, -W * 0.29),
        box(0.09, 0.12, 0.08, HULL + 0.06, 0.1, W * 0.29),
      ]),
      mount,
    ),
  );

  // Folded, the leaves stand in a stack against the hull; open, they reach out along +X in one line.
  // Each hinge turns the other way from the last, like a paper fan.
  let at = root;
  const hinges = [];
  for (let i = 0; i < LEAVES; i++) {
    const h = new THREE.Group();
    h.name = `hinge${i}`;
    if (i) h.position.set(L, i % 2 ? -GAP : GAP, 0);
    else h.position.set(0, 0.1, 0);
    const leaf = [box(L - 0.04, T * 0.6, W, L / 2, 0, 0)];
    for (const z of [-1, 1])
      leaf.push(box(L - 0.02, T, 0.025, L / 2, 0, z * (W / 2)));
    for (const x of [0.02, L - 0.02]) leaf.push(box(0.025, T, W, x, 0, 0));
    leaf.push(
      new THREE.CylinderGeometry(0.014, 0.014, W * 0.9, 10).rotateX(
        Math.PI / 2,
      ),
    );
    h.add(new THREE.Mesh(mergeGeometries(leaf), frame));
    const cw = (L - 0.1) / NX,
      cd = (W - 0.07) / NZ,
      quads = [];
    for (let a = 0; a < NX; a++)
      for (let b = 0; b < NZ; b++)
        for (const up of [1, -1])
          quads.push(
            new THREE.PlaneGeometry(cw - 0.012, cd - 0.012)
              .rotateX((-up * Math.PI) / 2)
              .translate(
                0.05 + cw * (a + 0.5),
                up * (T * 0.3 + 0.002),
                -W / 2 + 0.035 + cd * (b + 0.5),
              ),
          );
    h.add(new THREE.Mesh(mergeGeometries(quads), cells));
    if (STRIPE)
      h.add(
        new THREE.Mesh(
          mergeGeometries(
            [-1, 1].map((z) =>
              box(L - 0.02, T * 1.3, 0.07, L / 2, 0, z * (W / 2 + 0.035)),
            ),
          ),
          accent,
        ),
      );
    at.add(h);
    at = h;
    hinges.push({
      h,
      folded: i === 0 ? Math.PI / 2 : i % 2 ? -Math.PI : Math.PI,
    });
  }
  const STEPS = 12,
    times = Array.from({ length: STEPS + 1 }, (_, i) => i / STEPS),
    Z = new THREE.Vector3(0, 0, 1);
  const clip = new THREE.AnimationClip(
    "deploy",
    1,
    hinges.map(
      ({ h, folded }) =>
        new THREE.QuaternionKeyframeTrack(
          `${h.name}.quaternion`,
          times,
          times.flatMap((t) =>
            new THREE.Quaternion()
              .setFromAxisAngle(Z, folded * (1 - t))
              .toArray(),
          ),
        ),
    ),
  );
  for (const { h, folded } of hinges) h.quaternion.setFromAxisAngle(Z, folded);

  new GLTFExporter().parse(
    root,
    async (glb) => {
      writeFileSync(
        new URL(`../public/models/${id}.glb`, import.meta.url),
        await pack(glb),
      );
      // Where everything is at each end, to check the fold by eye.
      for (const open of [false, true]) {
        for (const { h, folded } of hinges)
          h.quaternion.setFromAxisAngle(Z, open ? 0 : folded);
        root.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(root, true);
        console.log(
          id,
          open ? "open  " : "folded",
          b.min.toArray().map((v) => v.toFixed(2)),
          b.max.toArray().map((v) => v.toFixed(2)),
        );
      }
    },
    (e) => {
      throw e;
    },
    { binary: true, animations: [clip] },
  );
}
make("solar.panel", {
  HULL: -0.06,
  LEAVES: 4,
  L: 1.1,
  W: 0.84,
  T: 0.02,
  GAP: 0.034,
  NX: 5,
  NZ: 4,
});
make("solar.array", {
  HULL: -0.08,
  LEAVES: 7,
  L: 1.75,
  W: 3,
  T: 0.025,
  GAP: 0.04,
  NX: 6,
  NZ: 10,
});
make("solar.wing", {
  HULL: -0.08,
  LEAVES: 6,
  L: 1.8,
  W: 2.2,
  T: 0.025,
  GAP: 0.04,
  NX: 8,
  NZ: 9,
  STRIPE: true,
});
