// Writes plugins/holidays/models/village.glb: Santa's village, laid out round its tree.
// Run: node scripts/make-christmas-village.mjs "<folder with the .glb files named below>"   (each from https://polyfork.dev/cdn/<name>.glb)
// Then: npx @gltf-transform/cli@4 meshopt village.glb village.glb --level medium   (7.8 MB to 1.1)
// The models are Polyfork's, CC BY 4.0: whatever is used here is credited in plugins/holidays/CREDITS.md.
// What stands once is one mesh for each material; what is repeated is one mesh, placed many times. +Y up, metres, the tree at the origin.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

globalThis.self ??= globalThis;
globalThis.FileReader = class {
  // GLTFExporter reads Blobs with it, and Node has none
  readAsArrayBuffer(b) {
    b.arrayBuffer().then((r) => {
      this.result = r;
      this.onloadend?.();
    });
  }
};
const DIR = process.argv[2] ?? "";

const key = (m) =>
  [
    m.name === "bulb-glow" || m.emissiveIntensity * m.emissive.getHex() > 0,
    m.color.getHex(),
    m.emissive.getHex(),
    m.emissiveIntensity,
  ].join();
const materials = new Map();
/** What shines, by its colour: window and lamp glass, the bulbs, and the gold of the tree's star. */
const SHINES = [0xffefc2, 0xff3b2f, 0x2ee860, 0x2f9bff, 0xffb300, 0xe8b85c];
const shines = SHINES.map((hex) => {
  const c = new THREE.Color(hex);
  const m = new THREE.MeshStandardMaterial({
    name: "glow",
    color: c,
    emissive: c,
    emissiveIntensity: 1.2,
    roughness: 0.5,
  });
  return { c, m };
});
/** The triangles of a geometry that shine, by material, and the rest of it. */
function apart(geo, material) {
  const color = geo.attributes.color;
  const lists = new Map();
  for (let i = 0; i < geo.index.count; i += 3) {
    const t = [0, 1, 2].map((k) => geo.index.getX(i + k));
    const at = [color.getX(t[0]), color.getY(t[0]), color.getZ(t[0])];
    const s = shines.find(({ c }) =>
      c.toArray().every((x, k) => Math.abs(x - at[k]) < 0.012),
    );
    const m = s?.m ?? material;
    lists.set(m, [...(lists.get(m) ?? []), ...t]);
  }
  return [...lists].map(([m, list]) => {
    const g = geo.clone().setIndex(list);
    return [m, g];
  });
}
/** A model as one geometry for each material, standing as its first clip begins (people are drawn from their bones). */
async function load(name) {
  const b = readFileSync(path.join(DIR, `${name}.glb`));
  const g = await new GLTFLoader().parseAsync(
    b.buffer.slice(b.byteOffset, b.byteOffset + b.length),
    "",
  );
  const idle =
    g.animations.find((a) => /idle|stand/i.test(a.name)) ?? g.animations[0];
  if (idle) {
    const mixer = new THREE.AnimationMixer(g.scene);
    mixer.clipAction(idle).play();
    mixer.setTime(0.01);
  }
  g.scene.updateMatrixWorld(true);
  const out = new Map();
  const v = new THREE.Vector3();
  g.scene.traverse((o) => {
    if (!o.isMesh) return;
    const from = o.geometry;
    const n = from.attributes.position.count;
    const geo = new THREE.BufferGeometry();
    const at = new Float32Array(n * 3);
    for (let i = 0; i < n; i++)
      o.getVertexPosition(i, v)
        .applyMatrix4(o.matrixWorld)
        .toArray(at, i * 3);
    geo.setAttribute("position", new THREE.BufferAttribute(at, 3));
    const color = new Uint8Array(n * 4).fill(255);
    const c = from.attributes.color;
    for (let i = 0; c && i < n; i++)
      ["getX", "getY", "getZ"].forEach(
        (k, j) => (color[i * 4 + j] = Math.round(255 * Math.min(1, c[k](i)))),
      );
    geo.setAttribute("color", new THREE.BufferAttribute(color, 4, true));
    geo.setIndex(from.index ?? [...Array(n).keys()]);
    if (o.isSkinnedMesh || !from.attributes.normal) geo.computeVertexNormals();
    else
      geo.setAttribute(
        "normal",
        from.attributes.normal
          .clone()
          .applyNormalMatrix(
            new THREE.Matrix3().getNormalMatrix(o.matrixWorld),
          ),
      );
    const k = key(o.material);
    if (!materials.has(k)) {
      const m = o.material.clone();
      m.vertexColors = true;
      m.name = k.startsWith("true") ? "glow" : "plain";
      materials.set(k, m);
    }
    for (const [m, part] of apart(geo, materials.get(k))) {
      const id = m === materials.get(k) ? k : m.uuid;
      materials.set(id, m);
      out.set(id, [...(out.get(id) ?? []), part]);
    }
  });
  return new Map([...out].map(([k, l]) => [k, mergeGeometries(l)]));
}

/** Where each stands: m east and south of the tree, and which way it faces (its +Z), radians; "in": towards the tree. */
const face = (x, z) => Math.atan2(-x, -z);
const ONCE = [
  ["village-christmas-tree-54277a", 0, 0, 0, 1.5],
  ["santa-s-workshop-58f43b", 0, -27],
  ["reindeer-stable-ea3fc0", -23, -15],
  ["christmas-lights-shop-62612d", 23, -15],
  ["candy-shop-39a917", -24, 3],
  ["ornament-shop-de2663", 24, 3],
  ["hot-cocoa-stand-884f36", -17, 17],
  ["gingerbread-house-8b9049", 17, 16, undefined, 5],
  ["candy-cane-arch-c17ce3", 0, 26],
  ["north-pole-sign-post-a91f4d", 4.5, 21],
  ["letters-to-santa-mailbox-f223e5", -4.5, 21],
  ["santa-s-sleigh-f1a047", -11, -15, 0.9],
  ["wrapped-present-pile-b2ddd9", -8.2, -16],
  ["wrapped-present-pile-b2ddd9", 3.4, 3.4, 0.7, 1.3],
  ["wrapped-present-pile-b2ddd9", -3.6, 2.6, 2, 1.3],
  ["kids-snow-fort-c31153", 12, 7, 2],
  ["snowman-18c02d", 9, 11, 0.3, 1.2],
  ["santa-0e0332", 1.5, 12, 0.1],
  ["mrs-claus-e8be40", -0.6, 11.6, 0.2],
  ["elf-toymaker-6f2ad7", 6, -14, 0.4],
  ["elf-carrying-presents-d2dda9", -6, -11, -1.2],
  ["reindeer-20ef93", -15, -7, 1.2],
  ["reindeer-20ef93", -13, -9.5, 2.2],
];
const ring = (n, r, skip = () => false) =>
  [...Array(n).keys()]
    .map((i) => [((i + 0.5) / n) * Math.PI * 2, i])
    .filter(([a]) => !skip(a))
    .map(([a, i]) => {
      const out = r + 4 * Math.sin(i * 2.7);
      return [Math.sin(a) * out, Math.cos(a) * out, i * 1.9, i];
    });
const LAMPS = ring(8, 14.5);
const OFTEN = [
  ["garland-lamp-post-af02f0", LAMPS.map(([x, z]) => [x, z, 0, 1.15])],
  [
    "front-yard-fir-tree-0a278d",
    ring(24, 37, (a) => a < 0.3 || a > 5.98).map(([x, z, turn, i]) => [
      x,
      z,
      turn,
      1.6 + 0.5 * Math.sin(i * 4.1),
    ]),
  ],
];

const village = new THREE.Group();
village.name = "village";
const merged = new Map();
const put = (x, z, turn, size) =>
  new THREE.Matrix4()
    .makeRotationY(turn)
    .scale(new THREE.Vector3(size, size, size))
    .setPosition(x, 0, z);
for (const [name, x, z, turn = face(x, z), size = 1] of ONCE)
  for (const [k, g] of await load(name))
    merged.set(k, [
      ...(merged.get(k) ?? []),
      g.applyMatrix4(put(x, z, turn, size)),
    ]);
for (const [k, l] of merged)
  village.add(new THREE.Mesh(mergeGeometries(l), materials.get(k)));
for (const [name, places] of OFTEN)
  for (const [k, g] of await load(name))
    for (const [x, z, turn, size] of places) {
      const m = new THREE.Mesh(g, materials.get(k));
      m.applyMatrix4(put(x, z, turn, size));
      village.add(m);
    }
{
  // The snow it stands on: a low mound, its edge under the ice.
  const R = 58;
  const rings = new THREE.LatheGeometry(
    [
      [0, 0],
      [45, 0],
      [51, -0.35],
      [56, -1.2],
      [R, -2.2],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    72,
  );
  const snow = new THREE.Mesh(
    rings,
    new THREE.MeshStandardMaterial({
      name: "snow",
      color: 0xf1f6fb,
      roughness: 0.9,
      side: THREE.DoubleSide,
    }),
  );
  snow.name = "snow";
  village.add(snow);
}
{
  // The light that lies on the snow round the lamps, the tree and the doors: the mod adds it to what is there ("light").
  const pools = [
    ...LAMPS.map(([x, z]) => [x, z, 7]),
    [0, 0, 13],
    ...ONCE.slice(1, 8).map(([, x, z]) => [x * 0.78, z * 0.78, 8]),
    [0, 24, 7],
  ].map(([x, z, r], i) => {
    const g = new THREE.RingGeometry(0.01, r, 32, 6)
      .rotateX(-Math.PI / 2)
      .translate(x, 0.12 + 0.006 * i, z);
    const at = g.attributes.position;
    const color = new Uint8Array(at.count * 4).fill(255);
    const warm = new THREE.Color(0xffb060);
    for (let k = 0; k < at.count; k++) {
      const out = Math.min(1, Math.hypot(at.getX(k) - x, at.getZ(k) - z) / r);
      const much = 0.55 * (1 - out) ** 2;
      warm.toArray().forEach((v, j) => (color[k * 4 + j] = 255 * v * much));
    }
    g.setAttribute("color", new THREE.BufferAttribute(color, 4, true));
    g.deleteAttribute("uv");
    return g;
  });
  village.add(
    new THREE.Mesh(
      mergeGeometries(pools),
      new THREE.MeshStandardMaterial({ name: "light", vertexColors: true }),
    ),
  );
}
let count = 0;
village.traverse((o) => {
  if (o.isMesh) count += o.geometry.index.count / 3;
});
const glb = await new GLTFExporter().parseAsync(village, { binary: true });
writeFileSync(
  new URL("../plugins/holidays/models/village.glb", import.meta.url),
  Buffer.from(glb),
);
console.log(
  `village.glb: ${village.children.length} meshes, ${count} triangles, ${(glb.byteLength / 1e6).toFixed(1)} MB`,
);
