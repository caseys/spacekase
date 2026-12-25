// Writes plugins/holidays/models/*.glb.
// Run: node scripts/make-holiday-models.mjs "<Kenney Holiday Kit 2.0 folder>"   (CC0: kenney.nl/assets/holiday-kit)
// Needs ImageMagick (magick), to read the kit's palette. Colors go into the vertices; what should shine gets a
// material called "glow". Origin at the bottom, +Y up, the front facing +Z (parts: +X, out of the hull).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { smooth } from "./smooth.mjs";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

globalThis.FileReader = class {
  // GLTFExporter reads Blobs with it, and Node has none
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
const KIT = path.join(process.argv[2] ?? "", "Models/GLB format");
const PNG = path.join(KIT, "Textures/colormap.png");
const [W, H] = execFileSync("magick", ["identify", "-format", "%w %h", PNG])
  .toString()
  .split(" ")
  .map(Number);
const PIX = execFileSync("magick", [PNG, "-depth", "8", "rgba:-"], {
  maxBuffer: 1 << 28,
});

/** Triangles with a color each, and whether they shine. */
class Soup {
  t = [];
  geo(g, color, glow = false) {
    const n = g.index ? g.toNonIndexed() : g,
      p = n.attributes.position,
      c = new THREE.Color(color);
    for (let i = 0; i < p.count; i += 3)
      this.t.push({
        v: [0, 1, 2].map((k) =>
          new THREE.Vector3().fromBufferAttribute(p, i + k),
        ),
        c,
        glow,
      });
    return this;
  }
  add(s, m = new THREE.Matrix4()) {
    for (const t of s.t)
      this.t.push({ ...t, v: t.v.map((v) => v.clone().applyMatrix4(m)) });
    return this;
  }
  at(x, y, z, size = 1, turn = 0) {
    return new Soup().add(
      this,
      new THREE.Matrix4()
        .makeRotationY(turn)
        .scale(new THREE.Vector3(size, size, size))
        .setPosition(x, y, z),
    );
  }
  /** Shine what has one of these looks. */
  shine(test) {
    for (const t of this.t)
      if (test(t.c.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace)))
        t.glow = true;
    return this;
  }
  box() {
    return new THREE.Box3().setFromPoints(this.t.flatMap((t) => t.v));
  }
  mesh(name = "") {
    const g = new THREE.Group();
    g.name = name;
    const make = (list, mat, colors) => {
      const b = new THREE.BufferGeometry();
      b.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          list.flatMap((t) => t.v.flatMap((v) => v.toArray())),
          3,
        ),
      );
      if (colors)
        b.setAttribute(
          "color",
          new THREE.Float32BufferAttribute(
            list.flatMap((t) => [0, 1, 2].flatMap(() => t.c.toArray())),
            3,
          ),
        );
      b.computeVertexNormals();
      g.add(new THREE.Mesh(b, mat));
    };
    const plain = this.t.filter((t) => !t.glow && !t.felt);
    const felt = this.t.filter((t) => t.felt);
    if (plain.length) make(plain, PLAIN, true);
    if (felt.length) make(felt, FELT, true);
    for (const hex of new Set(
      this.t.filter((t) => t.glow).map((t) => t.c.getHex()),
    ))
      make(
        this.t.filter((t) => t.glow && t.c.getHex() === hex),
        shiny(hex),
        false,
      );
    return g;
  }
}
const PLAIN = new THREE.MeshStandardMaterial({
  name: "plain",
  vertexColors: true,
  roughness: 0.65,
  side: THREE.DoubleSide,
});
/** The red of a hat: a little light of its own, or it turns to dark red at dusk. */
const FELT = new THREE.MeshStandardMaterial({
  name: "felt",
  vertexColors: true,
  roughness: 0.65,
  side: THREE.DoubleSide,
  emissive: 0xc8202c,
  emissiveIntensity: 0.4,
});
const SHINY = new Map();
const shiny = (hex) => {
  if (!SHINY.has(hex))
    SHINY.set(
      hex,
      new THREE.MeshStandardMaterial({
        name: "glow",
        color: hex,
        emissive: hex,
        emissiveIntensity: 1,
        roughness: 0.5,
      }),
    );
  return SHINY.get(hex);
};

/** One of the kit's models, as colored triangles. */
function kit(name) {
  const b = readFileSync(path.join(KIT, `${name}.glb`)),
    l = b.readUInt32LE(12),
    j = JSON.parse(b.subarray(20, 20 + l)),
    bin = b.subarray(28 + l);
  const T = {
      5121: Uint8Array,
      5123: Uint16Array,
      5125: Uint32Array,
      5126: Float32Array,
    },
    N = { SCALAR: 1, VEC2: 2, VEC3: 3 };
  const acc = (i) => {
    const a = j.accessors[i],
      v = j.bufferViews[a.bufferView],
      o = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0),
      A = T[a.componentType],
      n = a.count * N[a.type];
    return new A(bin.buffer.slice(o, o + n * A.BYTES_PER_ELEMENT));
  };
  const s = new Soup();
  const walk = (i, up) => {
    const n = j.nodes[i],
      m = new THREE.Matrix4()
        .compose(
          new THREE.Vector3(...(n.translation ?? [0, 0, 0])),
          new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])),
          new THREE.Vector3(...(n.scale ?? [1, 1, 1])),
        )
        .premultiply(up);
    if (n.mesh !== undefined)
      for (const p of j.meshes[n.mesh].primitives) {
        const pos = acc(p.attributes.POSITION),
          uv = acc(p.attributes.TEXCOORD_0),
          idx = acc(p.indices);
        for (let k = 0; k < idx.length; k += 3) {
          const f = [idx[k], idx[k + 1], idx[k + 2]],
            u = (uv[f[0] * 2] + uv[f[1] * 2] + uv[f[2] * 2]) / 3,
            v = (uv[f[0] * 2 + 1] + uv[f[1] * 2 + 1] + uv[f[2] * 2 + 1]) / 3;
          const o =
            (Math.min(H - 1, Math.floor(v * H)) * W +
              Math.min(W - 1, Math.floor(u * W))) *
            4;
          s.t.push({
            v: f.map((x) =>
              new THREE.Vector3(
                pos[x * 3],
                pos[x * 3 + 1],
                pos[x * 3 + 2],
              ).applyMatrix4(m),
            ),
            c: new THREE.Color().setRGB(
              PIX[o] / 255,
              PIX[o + 1] / 255,
              PIX[o + 2] / 255,
              THREE.SRGBColorSpace,
            ),
            glow: false,
          });
        }
      }
    for (const c of n.children ?? []) walk(c, m);
  };
  for (const r of j.scenes[j.scene ?? 0].nodes) walk(r, new THREE.Matrix4());
  return s;
}

const save = (name, root, animations = []) =>
  new Promise((ok, no) =>
    new GLTFExporter().parse(
      root,
      (glb) => {
        writeFileSync(
          new URL(`../plugins/holidays/models/${name}.glb`, import.meta.url),
          /^gift/.test(name) ? Buffer.from(glb) : smooth(Buffer.from(glb)),
        );
        const b = new THREE.Box3().setFromObject(root, true);
        console.log(
          name.padEnd(16),
          `${(glb.byteLength / 1024).toFixed(0)} KB`.padEnd(8),
          b.min
            .toArray()
            .map((v) => v.toFixed(2))
            .join(" "),
          "..",
          b.max
            .toArray()
            .map((v) => v.toFixed(2))
            .join(" "),
        );
        ok();
      },
      no,
      { binary: true, animations, onlyVisible: false },
    ),
  );
const cyl = (r1, r2, h, n, x = 0, y = 0, z = 0) =>
  new THREE.CylinderGeometry(r1, r2, h, n).translate(x, y + h / 2, z);
const ball = (r, x, y, z, d = 1) =>
  new THREE.IcosahedronGeometry(r, d).translate(x, y, z);
const box = (w, h, d, x, y, z) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);
/** Turned so its front faces out of the hull (+X), its back on x = back. */
const onHull = (s, size, back) => {
  const t = s.at(0, 0, 0, size, Math.PI / 2),
    b = t.box();
  return t.at(back - b.min.x, -b.min.y, 0);
};

// ---- Scenery: one look each, made a metre tall by the game --------------------------------------------
const lit = ({ h, s, l }) =>
  s > 0.35 &&
  l > 0.3 &&
  !(h > 0.22 && h < 0.48) &&
  !(h > 0.03 && h < 0.09 && l < 0.62); // ornaments: not leaves, not wood
const tree = kit("tree-decorated").shine(lit);
for (const t of tree.t)
  if (t.glow) {
    const { h } = t.c.getHSL({ h: 0, s: 0, l: 0 });
    if (t.v[0].y > 1.85) t.c.set(0xffd24a);
    else if (h > 0.6 && h < 0.97) t.c.set(0xff4a3d);
    else t.c.set(0xffc45a);
  } // a gold star, red baubles, gold garlands
await save("tree", tree.mesh());
const far = new Soup().geo(
  new THREE.ConeGeometry(0.28, 0.95, 5).translate(0, 0.5, 0),
  0x1f6b45,
);
for (let i = 0; i < 7; i++) {
  const a = i * 2.4,
    y = 0.14 + i * 0.105,
    r = 0.28 * (1 - (y - 0.025) / 0.95) + 0.01;
  far.geo(
    new THREE.OctahedronGeometry(0.035).translate(
      Math.cos(a) * r,
      y,
      Math.sin(a) * r,
    ),
    [0xff5a4a, 0xffc94a, 0x9a7bff][i % 3],
    true,
  );
}
await save(
  "tree-far",
  far
    .geo(new THREE.OctahedronGeometry(0.05).translate(0, 1, 0), 0xffd24a, true)
    .mesh(),
);
await save("cane", kit("candy-cane-red").mesh());
await save("snowman", kit("snowman-hat").mesh());
await save(
  "gifts",
  kit("present-a-cube")
    .at(-0.2, 0, 0)
    .add(kit("present-b-round").at(0.28, 0, 0.12))
    .add(kit("present-b-rectangle").at(0.02, 0, -0.42, 1, 0.5))
    .mesh(),
);
await save(
  "lantern-post",
  kit("lantern")
    .shine(({ h, s, l }) => h > 0.06 && h < 0.18 && s > 0.4 && l > 0.4)
    .mesh(),
);

// ---- Candles: each flame is a piece of its own, so the "light" clip can light them in order -----------
const flame = (size) =>
  new Soup()
    .geo(
      new THREE.ConeGeometry(0.4, 1.5, 6).translate(0, 1.15, 0),
      0xffc24a,
      true,
    )
    .geo(
      new THREE.ConeGeometry(0.4, 0.5, 6)
        .rotateX(Math.PI)
        .translate(0, 0.15, 0),
      0xffc24a,
      true,
    )
    .at(0, 0, 0, size)
    .mesh();
/** body, with flames at these places, lit in the order given. All of it turned out of the hull, with a shelf to stand on. */
async function candles(name, body, flames, size, flameSize, shelf) {
  const root = new THREE.Group(),
    turn = new THREE.Group();
  root.name = name;
  turn.name = "front";
  turn.rotation.y = Math.PI / 2;
  turn.scale.setScalar(size);
  turn.position.y = 0.06;
  turn.add(body.mesh("body"));
  root.add(
    turn,
    new Soup()
      .geo(box(shelf[0], 0.05, shelf[1], 0, 0.03, 0), 0x4a4d55)
      .geo(
        box(0.05, 0.3, shelf[1] * 0.5, -shelf[0] / 2 + 0.025, -0.1, 0),
        0x4a4d55,
      )
      .mesh("shelf"),
  );
  const n = flames.length,
    times = Array.from({ length: 2 * n + 1 }, (_, i) => i / (2 * n)),
    off = 0.001;
  const tracks = flames.map(([x, y], i) => {
    const f = new THREE.Group();
    f.name = `flame${i}`;
    f.position.set(x, y, 0);
    f.scale.setScalar(off);
    f.add(flame(flameSize));
    turn.add(f);
    return new THREE.VectorKeyframeTrack(
      `${f.name}.scale`,
      times,
      times.flatMap((t) => {
        const k = t >= (2 * i + 1) / (2 * n) - 1e-6 ? 1 : off;
        return [k, k, k];
      }),
    );
  });
  await save(name, root, [new THREE.AnimationClip("light", 1, tracks)]);
}
{
  // A Hanukkah menorah (hanukkiah): eight candles in a row and the shamash, which lights them, standing higher.
  const gold = 0xd9a436,
    s = new Soup(),
    flames = [],
    Y = 0.95;
  s.geo(cyl(0.2, 0.3, 0.08, 10), gold)
    .geo(cyl(0.1, 0.2, 0.06, 10, 0, 0.08), gold)
    .geo(cyl(0.035, 0.05, Y + 0.02, 8, 0, 0.12), gold)
    .geo(ball(0.075, 0, 0.3, 0), gold);
  const cup = (x, y) => {
    s.geo(cyl(0.065, 0.035, 0.07, 8, x, y), gold).geo(
      cyl(0.028, 0.028, 0.24, 7, x, y + 0.06),
      0xf4f7ff,
    );
    flames.push([x, y + 0.31]);
  };
  cup(0, Y + 0.14); // the shamash first
  for (let k = 4; k >= 1; k--) {
    const r = k * 0.16;
    s.geo(
      new THREE.TorusGeometry(r, 0.026, 6, 14, Math.PI)
        .rotateZ(Math.PI)
        .translate(0, Y, 0),
      gold,
    );
  }
  for (const k of [-4, -3, -2, -1, 1, 2, 3, 4]) cup(k * 0.16, Y); // then left to right
  await candles("menorah", s, flames, 1, 0.08, [0.62, 1.1]);
}
await candles(
  "kinara",
  kit("kwanzaa-kinara"),
  [0, -0.375, 0.375, -0.25, 0.25, -0.125, 0.125].map((x) => [x, 0.46]),
  1.7,
  0.05,
  [0.5, 1.5],
); // the black one first, then red and green in turn, from the outside in

// ---- Other parts ----------------------------------------------------------------------------------------
{
  // A dreidel with its four letters: nun, gimel, he, shin, reading round from right to left.
  const s = new Soup(),
    wood = 0x2f6fd0,
    h = 0.34,
    ink = 0xffe9b0;
  s.geo(box(2 * h, 0.62, 2 * h, 0, 0.82, 0), wood)
    .geo(
      new THREE.ConeGeometry(h * Math.SQRT2, 0.5, 4)
        .rotateX(Math.PI)
        .rotateY(Math.PI / 4)
        .translate(0, 0.26, 0),
      wood,
    )
    .geo(cyl(0.06, 0.06, 0.4, 8, 0, 1.12), ink);
  const L = {
    // strokes: x, y, width, height, lean
    nun: [
      [0.02, 0.17, 0.16, 0.06],
      [0.08, 0, 0.06, 0.4],
      [-0.03, -0.17, 0.28, 0.06],
    ],
    gimel: [
      [0, 0.17, 0.16, 0.06],
      [0.06, 0.02, 0.06, 0.36],
      [0.09, -0.15, 0.06, 0.14, 0.3],
      [-0.05, -0.14, 0.22, 0.06, 0.5],
    ],
    he: [
      [0, 0.17, 0.36, 0.06],
      [0.15, 0, 0.06, 0.4],
      [-0.13, -0.07, 0.06, 0.26],
    ],
    shin: [
      [0, -0.17, 0.36, 0.06],
      [0.17, 0.01, 0.06, 0.38],
      [0, 0.03, 0.06, 0.34],
      [-0.17, 0.01, 0.06, 0.38],
    ],
  };
  ["nun", "gimel", "he", "shin"].forEach((k, i) => {
    for (const [x, y, w, hh, lean = 0] of L[k])
      s.geo(
        new THREE.BoxGeometry(w, hh, 0.03)
          .rotateZ(lean)
          .translate(x, 0.84 + y, h + 0.01)
          .rotateY((-i * Math.PI) / 2),
        ink,
      );
  });
  await save("dreidel", s.at(0, 0, 0, 0.9, Math.PI / 2).mesh());
}
await save(
  "wreath",
  onHull(
    kit("wreath-decorated").shine(
      ({ h, s, l }) => s > 0.35 && l > 0.35 && h > 0.6 && h < 0.95,
    ),
    1.6,
    -0.1,
  ).mesh(),
);
await save("candy-cane", onHull(kit("candy-cane-red"), 4, -0.1).mesh());
await save("gift", onHull(kit("present-a-cube"), 1.6, -0.1).mesh());
await save("kikombe", onHull(kit("kwanzaa-kikombe"), 1.8, -0.1).mesh());
await save(
  "snowflake",
  onHull(
    kit("snowflake-a").add(
      new Soup().add(
        kit("snowflake-a"),
        new THREE.Matrix4().makeRotationY(Math.PI),
      ),
    ),
    2.4,
    -0.1,
  )
    .shine(() => true)
    .mesh(),
);
await save(
  "lantern",
  onHull(kit("lantern-hanging").at(0, 0, 0, 1, 0), 1.6, -0.1)
    .shine(({ h, s, l }) => h > 0.06 && h < 0.18 && s > 0.4 && l > 0.4)
    .mesh(),
);

// ---- The hat ----------------------------------------------------------------------------------------------
function hat() {
  // brim radius 1
  const s = new Soup(),
    red = 0xc8202c,
    white = 0xf7f7f2;
  s.geo(
    new THREE.TorusGeometry(0.98, 0.2, 8, 20)
      .rotateX(Math.PI / 2)
      .translate(0, 0.16, 0),
    white,
  );
  let last = null;
  for (let i = 0; i <= 7; i++) {
    // rings that lean over as they go up
    const f = i / 7,
      r = 0.98 * (1 - f) + 0.08,
      y = 0.16 + 1.75 * Math.sin(f * 1.7) * 0.95,
      x = 1.15 * f ** 2.4,
      tilt = -1.5 * f ** 2;
    const ring = Array.from({ length: 16 }, (_, k) => {
      const a = (k / 16) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)
        .applyAxisAngle(new THREE.Vector3(0, 0, 1), tilt)
        .add(new THREE.Vector3(x, y, 0));
    });
    if (last)
      for (let k = 0; k < 16; k++) {
        const a = last[k],
          b = last[(k + 1) % 16],
          c = ring[(k + 1) % 16],
          d = ring[k],
          col = new THREE.Color(red);
        s.t.push(
          { v: [a, d, c], c: col, glow: false, felt: true },
          { v: [a, c, b], c: col, glow: false, felt: true },
        );
      }
    last = ring;
    if (i === 7) s.geo(ball(0.27, x + 0.12, y - 0.1, 0), white);
  }
  return s;
}
await save("hat", hat().mesh());
await save("hat-part", hat().at(0, 0, 0, 0.6).mesh());

// ---- Santa and his sleigh, about 2 m wide, facing +Z. The reindeer go in front one by one (ui.ts) ----------
{
  const s = new Soup(),
    red = 0xb71f2a,
    gold = 0xe0b040,
    white = 0xf7f7f2,
    skin = 0xe8b08c,
    black = 0x1c1c20;
  const side = new THREE.Shape(); // z to the right, y up
  side.moveTo(-1.5, 0.55);
  side.lineTo(0.9, 0.55);
  side.quadraticCurveTo(1.7, 0.6, 1.75, 1.5);
  side.quadraticCurveTo(1.5, 1.2, 1.1, 1.15);
  side.lineTo(0.2, 1.05);
  side.quadraticCurveTo(-0.5, 1.0, -0.8, 1.35);
  side.quadraticCurveTo(-1.2, 1.95, -1.75, 2.0);
  side.quadraticCurveTo(-1.45, 1.2, -1.5, 0.55);
  s.geo(
    new THREE.ExtrudeGeometry(side, {
      depth: 1.5,
      bevelEnabled: false,
      curveSegments: 5,
    })
      .rotateY(-Math.PI / 2)
      .translate(0.75, 0, 0),
    red,
  );
  for (const x of [-0.7, 0.7]) {
    s.geo(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(
          [
            [-1.9, 0.12],
            [-1, 0.06],
            [0.6, 0.06],
            [1.7, 0.12],
            [2.35, 0.55],
            [2.25, 1.0],
            [1.95, 0.95],
          ].map(([z, y]) => new THREE.Vector3(x, y, z)),
        ),
        18,
        0.05,
        5,
      ),
      gold,
    );
    for (const z of [-1.1, 0, 1.1])
      s.geo(box(0.06, 0.5, 0.06, x, 0.32, z), gold);
    s.geo(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(
          [
            [-1.75, 2.02],
            [-0.8, 1.38],
            [0.2, 1.08],
            [1.1, 1.18],
            [1.75, 1.52],
          ].map(([z, y]) => new THREE.Vector3(x * 1.07, y, z)),
        ),
        14,
        0.05,
        5,
      ),
      gold,
    );
    s.geo(
      new THREE.TubeGeometry(
        new THREE.LineCurve3(
          new THREE.Vector3(x * 0.6, 1.15, 1.6),
          new THREE.Vector3(x * 0.6, 1.0, 10.5),
        ),
        1,
        0.022,
        4,
      ),
      0x6a3a22,
    ); // reins
  }
  s.geo(ball(0.8, 0, 1.75, -1.15, 1).scale(0.95, 1, 0.9), 0x6b4630); // the sack
  for (const [x, y, z, c] of [
    [-0.3, 2.5, -1.1, 0x2f8f5b],
    [0.3, 2.45, -1.2, 0x3a6fd0],
    [0.02, 2.6, -0.95, 0xe6b23a],
  ])
    s.geo(box(0.42, 0.42, 0.42, x, y, z), c).geo(
      box(0.44, 0.44, 0.1, x, y, z),
      white,
    );
  const santa = new Soup();
  santa
    .geo(ball(0.52, 0, 0.5, 0, 2), red)
    .geo(
      new THREE.TorusGeometry(0.5, 0.07, 5, 16)
        .rotateX(Math.PI / 2)
        .translate(0, 0.42, 0),
      black,
    )
    .geo(box(0.18, 0.15, 0.06, 0, 0.42, 0.54), gold);
  santa
    .geo(ball(0.29, 0, 1.12, 0.04, 2), skin)
    .geo(ball(0.27, 0, 0.98, 0.17, 1), white)
    .geo(ball(0.06, 0, 1.13, 0.34, 1), 0xe07a6a);
  for (const x of [-0.1, 0.1])
    santa.geo(ball(0.035, x, 1.22, 0.3, 0), black).geo(
      ball(0.06, x * 1.1, 1.05, 0.34, 0)
        .scale(1.3, 1, 1)
        .translate(-x * 0.33, 0, 0),
      white,
    );
  for (const x of [-1, 1]) {
    const arm = (a, b, r, c) =>
      santa.geo(
        new THREE.TubeGeometry(
          new THREE.LineCurve3(
            new THREE.Vector3(...a),
            new THREE.Vector3(...b),
          ),
          1,
          r,
          7,
        ),
        c,
      );
    if (x < 0) {
      arm([-0.4, 0.75, 0.1], [-0.85, 1.35, 0.15], 0.13, red);
      santa.geo(ball(0.15, -0.9, 1.45, 0.15, 1), white);
    } // waving
    else {
      arm([0.4, 0.75, 0.1], [0.3, 0.5, 0.75], 0.13, red);
      santa.geo(ball(0.14, 0.28, 0.48, 0.85, 1), black);
    }
  }
  santa.add(hat().at(0, 1.27, 0.02, 0.29, 0.5));
  s.add(santa.at(0, 0.95, 0.1, 1.05));
  await save("sleigh", s.mesh());
}
{
  // Facing +Z, 1.7 m at the antlers; the leader's nose shines.
  const r = kit("reindeer"),
    red = ({ h, s, l }) =>
      (h < 0.02 || h > 0.96) && s > 0.55 && l > 0.35 && l < 0.75;
  const b = r.box(),
    size = 1.75 / (b.max.y - b.min.y),
    head = r.t.filter((t) =>
      red(t.c.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace)),
    );
  const z = head.reduce((a, t) => a + t.v[0].z, 0) / Math.max(1, head.length);
  console.log("reindeer nose", head.length, z.toFixed(2));
  const turned = r.at(0, 0, 0, size, z < 0 ? Math.PI : 0);
  await save("reindeer", turned.mesh());
  await save("reindeer-leader", new Soup().add(turned).shine(red).mesh());
}
