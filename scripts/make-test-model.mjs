// Writes public/models/pod.capsule.glb: a more detailed crew capsule with three LODs and
// attach-node empties, to exercise the model pipeline until hand-made models arrive.
// Run: node scripts/make-test-model.mjs
import { writeFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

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

const R = 0.9,
  L = 2.6;
const hull = new THREE.MeshStandardMaterial({
  name: "hull",
  color: 0xd4d6da,
  metalness: 0.55,
  roughness: 0.35,
});
const shield = new THREE.MeshStandardMaterial({
  name: "shield",
  color: 0x3b2a20,
  roughness: 0.9,
});
const dark = new THREE.MeshStandardMaterial({
  name: "dark",
  color: 0x24262a,
  roughness: 0.6,
  metalness: 0.3,
});
const glass = new THREE.MeshStandardMaterial({
  name: "glass",
  color: 0x0d1a2a,
  roughness: 0.05,
  metalness: 0.9,
});

const profile = (n) => {
  const pts = [
    [0.001, 0],
    [R * 0.98, 0],
    [R, 0.06 * L],
  ];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([R * (0.96 - 0.6 * t), (0.12 + 0.74 * t) * L]);
  }
  pts.push([0.36 * R, L], [0.001, L]);
  return pts.map(([x, y]) => new THREE.Vector2(x, y));
};

function capsule(seg, detail) {
  const g = new THREE.Group();
  g.add(
    new THREE.Mesh(new THREE.LatheGeometry(profile(detail ? 8 : 2), seg), hull),
  );
  const hs = new THREE.Mesh(
    new THREE.CylinderGeometry(R * 0.99, R * 0.95, 0.06, seg),
    shield,
  );
  hs.position.y = 0.0;
  g.add(hs);
  if (detail >= 1) {
    // Windows with frames, a hatch, and four RCS thruster blocks.
    for (const a of [0.35, -0.35]) {
      const w = new THREE.Mesh(
        new THREE.CircleGeometry(0.13, detail > 1 ? 24 : 10),
        glass,
      );
      const f = new THREE.Mesh(
        new THREE.TorusGeometry(0.14, 0.018, 6, detail > 1 ? 24 : 10),
        dark,
      );
      for (const o of [w, f]) {
        const y = 0.55 * L,
          r = R * (0.96 - 0.6 * ((0.55 - 0.12) / 0.74)) + 0.01;
        o.position.set(r * Math.sin(a), y, r * Math.cos(a));
        o.lookAt(o.position.x * 3, y + 0.35, o.position.z * 3);
        g.add(o);
      }
    }
    const hatch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.3, 0.03, detail > 1 ? 24 : 10),
      dark,
    );
    hatch.position.y = L + 0.015;
    g.add(hatch);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2,
        y = 0.8 * L,
        r = R * (0.96 - 0.6 * ((0.8 - 0.12) / 0.74)) + 0.04;
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.12), dark);
      b.position.set(r * Math.cos(a), y, r * Math.sin(a));
      b.rotation.y = -a;
      g.add(b);
    }
  }
  return g;
}

const root = new THREE.Group();
root.name = "pod.capsule";
[
  [64, 2],
  [24, 1],
  [10, 0],
].forEach(([seg, detail], lod) => {
  const g = capsule(seg, detail);
  let k = 0;
  g.traverse((o) => {
    if (o.isMesh) o.name = `capsule_${k++}_LOD${lod}`;
  });
  root.add(...g.children);
});
for (const [name, y] of [
  ["node_top", L],
  ["node_bottom", 0],
]) {
  const e = new THREE.Object3D();
  e.name = name;
  e.position.y = y;
  root.add(e);
}
const glb = await new GLTFExporter().parseAsync(root, { binary: true });
writeFileSync(
  new URL("../public/models/pod.capsule.glb", import.meta.url),
  Buffer.from(glb),
);
console.log("wrote public/models/pod.capsule.glb", glb.byteLength, "bytes");
