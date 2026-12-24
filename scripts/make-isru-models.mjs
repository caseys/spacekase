// Writes plugins/isru/models/*.glb: drills that swing out ("deploy"), run down ("reach") and turn ("spin"), ore tanks, processors and scanners.
// Run: node scripts/make-isru-models.mjs
import { writeFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import {
  mergeGeometries,
  mergeVertices,
} from "three/addons/utils/BufferGeometryUtils.js";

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
const mat = (name, color, metalness, roughness) =>
  new THREE.MeshStandardMaterial({ name, color, metalness, roughness });
const M = {
  frame: mat("frame", 0xb4b8be, 0.6, 0.4),
  mount: mat("mount", 0x2a2b2e, 0.3, 0.7),
  body: mat("body", 0xd9a02b, 0.15, 0.55),
  steel: mat("steel", 0x8c929b, 0.8, 0.32),
  shell: mat("shell", 0xdcdbd4, 0.1, 0.5),
  copper: mat("copper", 0x9a623c, 0.85, 0.38),
};
// Origin at the bottom, +Y up the rocket; side parts have the hull's face at x = -srfR and +X out of it.
const box = (w, h, d, x, y, z) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const tube = (r0, r1, y0, y1, n = 24) =>
  new THREE.CylinderGeometry(r1, r0, y1 - y0, n).translate(0, (y0 + y1) / 2, 0);
const at = (g, x, y, z) => g.translate(x, y, z);
const add = (g, m, ...geos) =>
  g.add(
    new THREE.Mesh(
      mergeGeometries(geos.flat().map((x) => (x.index ? x : mergeVertices(x)))),
      m,
    ),
  );
const group = (name, parent, x = 0, y = 0, z = 0) => {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};
const hoop = (R, r, y, n = 48) =>
  new THREE.TorusGeometry(R, r, 8, n).rotateX(Math.PI / 2).translate(0, y, 0);
const round = (n, f) =>
  Array.from({ length: n }, (_, i) => f((i / n) * Math.PI * 2, i));
const pipe = (pts, r) =>
  new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))),
    24,
    r,
    8,
  );
/** A screw's thread round the Y axis, from y0 down to y1, seen from both sides. */
function thread(r0, r1, y0, y1, turns) {
  const n = Math.round(turns * 20),
    pos = [],
    p = (i, r) => {
      const a = (i / 20) * Math.PI * 2;
      return [r * Math.cos(a), y0 + ((y1 - y0) * i) / n, r * Math.sin(a)];
    };
  for (let i = 0; i < n; i++) {
    const a = p(i, r0),
      b = p(i, r1),
      c = p(i + 1, r1),
      d = p(i + 1, r0);
    pos.push(
      ...a,
      ...b,
      ...c,
      ...a,
      ...c,
      ...d,
      ...a,
      ...c,
      ...b,
      ...a,
      ...d,
      ...c,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute(
      new Array((pos.length / 3) * 2).fill(0),
      2,
    ),
  );
  return g;
}
const STEPS = 16,
  times = Array.from({ length: STEPS + 1 }, (_, i) => i / STEPS),
  part = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));
const turn = (o, axis, shut, open, a = 0, b = 1) => {
  const q = (t) =>
    new THREE.Quaternion().setFromAxisAngle(
      axis,
      shut + (open - shut) * part(t, a, b),
    );
  o.quaternion.copy(q(0));
  return new THREE.QuaternionKeyframeTrack(
    `${o.name}.quaternion`,
    times,
    times.flatMap((t) => q(t).toArray()),
  );
};
const slide = (o, shut, open, a = 0, b = 1) => {
  const y = (t) => shut + (open - shut) * part(t, a, b);
  o.position.y = y(0);
  return new THREE.VectorKeyframeTrack(
    `${o.name}.position`,
    times,
    times.flatMap((t) => [o.position.x, y(t), o.position.z]),
  );
};
const Y = new THREE.Vector3(0, 1, 0),
  Z = new THREE.Vector3(0, 0, 1);

async function write(name, root, clips = {}) {
  const animations = Object.entries(clips).map(
    ([n, tracks]) => new THREE.AnimationClip(n, 1, tracks),
  );
  const glb = await new GLTFExporter().parseAsync(root, {
    binary: true,
    animations,
  });
  writeFileSync(
    new URL(`../plugins/isru/models/${name}.glb`, import.meta.url),
    Buffer.from(glb),
  );
  // Where everything is at each end, to check the fold by eye.
  const mixer = new THREE.AnimationMixer(root),
    act = clips.deploy && mixer.clipAction(animations[0]).play();
  for (const t of act ? [0, 1] : [0]) {
    if (act) {
      act.time = t * 0.9999;
      mixer.update(0);
    }
    root.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(root, true);
    console.log(
      name.padEnd(16),
      t ? "open  " : "folded",
      b.min.toArray().map((v) => v.toFixed(2)),
      b.max.toArray().map((v) => v.toFixed(2)),
      `${glb.byteLength >> 10} kB`,
    );
  }
}

/** The longest shaft, m, and how far it goes into the ground: as DEEP in parts.ts. */
const DEEP = 30.3;
/**
 * A drill in a housing at (x, y, z) that swings out along +X and runs down. k: size. Returns its clips.
 * The shaft is a rod of unit length, stretched as the bit goes down.
 */
function drill(root, k, x, y, z) {
  const arm = group("arm", root, x, y, z);
  add(arm, M.frame, box(0.3 * k, 0.05 * k, 0.07 * k, 0.15 * k, 0, 0));
  const head = group("head", arm, 0.3 * k, 0);
  add(head, M.body, box(0.15 * k, 0.24 * k, 0.15 * k, 0, 0.05 * k, 0));
  add(head, M.steel, tube(0.055 * k, 0.055 * k, 0.17 * k, 0.26 * k, 18));
  add(head, M.frame, tube(0.045 * k, 0.045 * k, -0.16 * k, -0.07 * k, 18));
  const shaft = group("shaft", head, 0, -0.1 * k);
  add(shaft, M.steel, tube(0.02 * k, 0.02 * k, -1, 0, 12));
  shaft.scale.y = 0.01;
  const bit = group("bit", head, 0, -0.1 * k),
    L = 0.42 * k;
  add(
    bit,
    M.steel,
    tube(0.022 * k, 0.022 * k, -L, 0, 12),
    thread(0.02 * k, 0.06 * k, -0.04 * k, -L, 5),
    at(
      new THREE.ConeGeometry(0.05 * k, 0.1 * k, 12).rotateX(Math.PI),
      0,
      -L - 0.03 * k,
      0,
    ),
  );
  // The bit's tip starts this far over the part's bottom.
  const tip = y - 0.1 * k - L - 0.08 * k,
    start = -0.1 * k,
    down = DEEP + tip,
    spin = [0, 0.25, 0.5, 0.75, 1],
    ends = [0, 1];
  return {
    deploy: [turn(arm, Y, -Math.PI / 2, 0)],
    reach: [
      new THREE.VectorKeyframeTrack("bit.position", ends, [
        0,
        start,
        0,
        0,
        start - down,
        0,
      ]),
      new THREE.VectorKeyframeTrack("shaft.scale", ends, [
        1,
        0.01,
        1,
        1,
        down + 0.01,
        1,
      ]),
    ],
    spin: [
      new THREE.QuaternionKeyframeTrack(
        "bit.quaternion",
        spin,
        spin.flatMap((t) =>
          new THREE.Quaternion()
            .setFromAxisAngle(Y, -t * Math.PI * 2)
            .toArray(),
        ),
      ),
    ],
  };
}

{
  // Bin: a ribbed box with sloping sides and a lid.
  const root = new THREE.Group(),
    s = 0.35;
  add(root, M.mount, box(0.04, 0.8, 0.4, -s + 0.02, 0.5, 0));
  add(
    root,
    M.body,
    at(
      new THREE.CylinderGeometry(0.44, 0.44, 0.62, 4, 1).rotateY(Math.PI / 4),
      0.02,
      0.6,
      0,
    ),
    at(
      new THREE.CylinderGeometry(0.44, 0.2, 0.26, 4, 1).rotateY(Math.PI / 4),
      0.02,
      0.16,
      0,
    ),
  );
  add(
    root,
    M.frame,
    [0.32, 0.6, 0.88].flatMap((y) => [
      box(0.66, 0.03, 0.03, 0.02, y, 0.32),
      box(0.66, 0.03, 0.03, 0.02, y, -0.32),
      box(0.03, 0.03, 0.66, 0.34, y, 0),
    ]),
    box(0.5, 0.04, 0.5, 0.02, 0.93, 0),
  );
  add(
    root,
    M.mount,
    at(tube(0.1, 0.1, 0, 0.04, 20), 0.02, 0.95, 0),
    at(tube(0.07, 0.1, 0, 0.06, 16), 0.02, 0, 0),
  );
  await write("ore-side", root);
}
for (const [name, R, H, n] of [
  ["ore-S", 0.9, 1.2, 12],
  ["ore-L", 1.85, 1.8, 24],
]) {
  // Ring-framed hopper drums with loading doors.
  const root = new THREE.Group();
  add(root, M.body, tube(R * 0.965, R * 0.965, 0.1, H - 0.1, 64));
  add(
    root,
    M.frame,
    tube(R, R, 0, 0.12, 64),
    tube(R, R, H - 0.12, H, 64),
    hoop(R * 0.965, 0.03, H * 0.5, 64),
    round(n, (a) => box(0.06, H - 0.2, 0.07, R * 0.965, H / 2, 0).rotateY(a)),
  );
  add(
    root,
    M.mount,
    round(4, (a) =>
      box(0.03, H * 0.24, R * 0.42, R * 0.975, H * 0.71, 0).rotateY(
        a + Math.PI / 4,
      ),
    ),
    round(4, (a) =>
      box(0.03, H * 0.1, R * 0.3, R * 0.975, H * 0.25, 0).rotateY(
        a + Math.PI / 4,
      ),
    ),
  );
  await write(name, root);
}
{
  // Small processor: a furnace with a condenser and two bottles.
  const root = new THREE.Group(),
    s = 0.3;
  add(
    root,
    M.mount,
    box(0.04, 1.1, 0.5, -s + 0.02, 0.6, 0),
    box(0.3, 0.05, 0.5, -0.12, 0.1, 0),
  );
  add(
    root,
    M.shell,
    at(tube(0.17, 0.17, 0.14, 0.72, 28), -0.02, 0, -0.06),
    at(
      new THREE.SphereGeometry(0.17, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      -0.02,
      0.72,
      -0.06,
    ),
  );
  add(
    root,
    M.steel,
    hoop(0.172, 0.014, 0.24, 28).translate(-0.02, 0, -0.06),
    hoop(0.172, 0.014, 0.62, 28).translate(-0.02, 0, -0.06),
    [0.2, 0.52].map((y) =>
      at(new THREE.CapsuleGeometry(0.075, 0.16, 6, 18), -0.08, y + 0.12, 0.2),
    ),
  );
  add(
    root,
    M.copper,
    Array.from({ length: 6 }, (_, i) =>
      hoop(0.11, 0.014, 0.94 + i * 0.035, 24).translate(-0.06, 0, 0),
    ),
    pipe(
      [
        [-0.02, 0.88, -0.06],
        [0.02, 0.96, -0.02],
        [0.05, 1.0, 0],
      ],
      0.016,
    ),
    pipe(
      [
        [0.05, 0.95, 0.05],
        [0.02, 0.85, 0.2],
        [-0.08, 0.8, 0.2],
      ],
      0.014,
    ),
  );
  add(
    root,
    M.body,
    at(new THREE.CylinderGeometry(0.09, 0.05, 0.16, 18), 0.13, 0.4, -0.06),
  );
  add(root, M.mount, box(0.1, 0.12, 0.1, -0.2, 0.62, 0.27));
  await write("processor-small", root, drill(root, 1, -0.16, 0.62, 0.36));
}
{
  // Refinery: an open bay of vessels and pipes between two decks.
  const root = new THREE.Group(),
    R = 1.85,
    H = 2;
  add(
    root,
    M.frame,
    tube(R, R, 0, 0.16, 72),
    tube(R, R, H - 0.16, H, 72),
    round(12, (a) => box(0.09, H - 0.3, 0.09, R * 0.95, H / 2, 0).rotateY(a)),
  );
  add(root, M.mount, tube(0.7, 0.7, 0.16, H - 0.16, 40));
  add(
    root,
    M.shell,
    round(3, (a) =>
      at(new THREE.CapsuleGeometry(0.42, 0.7, 10, 28), 1.22, H / 2, 0).rotateY(
        a,
      ),
    ),
  );
  add(
    root,
    M.body,
    round(3, (a) =>
      at(new THREE.CylinderGeometry(0.3, 0.16, 0.6, 24), 1.3, 1.2, 0).rotateY(
        a + Math.PI / 3,
      ),
    ),
  );
  add(
    root,
    M.steel,
    round(3, (a) =>
      [hoop(0.425, 0.025, 0.75, 28), hoop(0.425, 0.025, 1.25, 28)].map((g) =>
        g.translate(1.22, 0, 0).rotateY(a),
      ),
    ).flat(),
    round(3, (a) =>
      at(tube(0.2, 0.2, 0.2, 0.75, 20), 1.35, 0, 0).rotateY(a + Math.PI / 3),
    ),
  );
  add(
    root,
    M.copper,
    round(3, (a) =>
      pipe(
        [
          [1.22, 1.75, 0],
          [1.1, 1.8, -0.4],
          [0.95, 1.7, -0.9],
          [0.66, 1.5, -1.1],
        ],
        0.045,
      ).rotateY(a),
    ),
    round(3, (a) =>
      pipe(
        [
          [1.22, 0.3, 0],
          [1.3, 0.28, 0.45],
          [1.05, 0.35, 0.85],
          [0.7, 0.5, 1.1],
        ],
        0.045,
      ).rotateY(a),
    ),
  );
  add(root, M.mount, box(0.3, 0.3, 0.3, 1.8, 1.55, 0));
  await write("processor-big", root, drill(root, 2.4, 1.92, 1.55, 0));
}

{
  // Generator: a firebox with a hopper on top, a finned radiator and a stack.
  const root = new THREE.Group(),
    s = 0.36;
  add(
    root,
    M.mount,
    box(0.04, 1, 0.56, -s + 0.02, 0.55, 0),
    box(0.4, 0.05, 0.56, -0.12, 0.08, 0),
  );
  add(
    root,
    M.steel,
    box(0.42, 0.46, 0.5, -0.1, 0.34, 0),
    at(tube(0.05, 0.05, 0.5, 1.08, 16), -0.2, 0, 0.18),
  );
  add(
    root,
    M.body,
    at(
      new THREE.CylinderGeometry(0.3, 0.14, 0.34, 4, 1).rotateY(Math.PI / 4),
      -0.1,
      0.74,
      -0.04,
    ),
  );
  add(
    root,
    M.copper,
    Array.from({ length: 7 }, (_, i) =>
      box(0.12, 0.36, 0.012, 0.17, 0.34, -0.2 + i * 0.066),
    ),
  );
  add(
    root,
    M.mount,
    box(0.02, 0.2, 0.26, 0.112, 0.3, 0),
    at(tube(0.065, 0.065, 1.06, 1.1, 16), -0.2, 0, 0.18),
  );
  await write("generator", root);
}
/** A thin dish opening along +X, its middle at the origin. */
const dish = (R, depth) =>
  new THREE.LatheGeometry(
    [
      ...Array.from(
        { length: 11 },
        (_, i) =>
          new THREE.Vector2(
            Math.max(0.001, (R * i) / 10),
            depth * (i / 10) ** 2,
          ),
      ),
      ...Array.from(
        { length: 11 },
        (_, i) =>
          new THREE.Vector2(
            Math.max(0.001, (R * (10 - i)) / 10),
            depth * ((10 - i) / 10) ** 2 - 0.012,
          ),
      ),
    ],
    36,
  ).rotateZ(-Math.PI / 2);
{
  // Scanner: a boom that swings out with a flat radar face and a spectrometer on its end.
  const root = new THREE.Group(),
    s = 0.06;
  add(
    root,
    M.mount,
    box(0.03, 1.1, 0.3, -s + 0.015, 0.6, 0),
    box(0.1, 0.1, 0.12, -s + 0.06, 0.1, 0),
  );
  const arm = group("arm", root, 0.04, 0.1);
  add(
    arm,
    M.frame,
    tube(0.025, 0.02, 0, 0.9, 14),
    at(new THREE.SphereGeometry(0.04, 14, 10), 0, 0, 0),
  );
  const head = group("head", arm, 0, 0.9);
  add(head, M.shell, box(0.04, 0.5, 0.36, 0.05, -0.28, 0));
  add(
    head,
    M.copper,
    Array.from({ length: 5 }, (_, i) =>
      box(0.012, 0.07, 0.32, 0.076, -0.1 - i * 0.09, 0),
    ),
  );
  add(head, M.body, box(0.12, 0.14, 0.14, 0, 0.04, 0));
  add(
    head,
    M.steel,
    at(
      new THREE.CylinderGeometry(0.045, 0.055, 0.08, 20).rotateZ(-Math.PI / 2),
      0.1,
      0.04,
      0,
    ),
  );
  await write("scanner", root, {
    deploy: [turn(arm, Z, 0, -1.45, 0, 0.7), turn(head, Z, 0, -0.12, 0.6, 1)],
  });
}
{
  // Localizer: a spike that runs down to the ground and a small dish that turns up.
  const root = new THREE.Group(),
    s = 0.06;
  add(root, M.mount, box(0.03, 0.8, 0.2, -s + 0.015, 0.45, 0));
  add(root, M.body, box(0.12, 0.3, 0.18, 0.03, 0.3, 0));
  const spike = group("spike", root, 0.05, 0.14);
  add(
    spike,
    M.steel,
    tube(0.012, 0.012, 0, 0.6, 10),
    at(new THREE.ConeGeometry(0.02, 0.1, 10).rotateX(Math.PI), 0, -0.05, 0),
  );
  const mast = group("mast", root, 0.05, 0.46);
  add(mast, M.frame, tube(0.014, 0.014, 0, 0.3, 12));
  const face = group("face", mast, 0, 0.3);
  add(face, M.shell, dish(0.13, 0.04));
  add(
    face,
    M.copper,
    at(
      new THREE.CylinderGeometry(0.01, 0.01, 0.09, 8).rotateZ(-Math.PI / 2),
      0.05,
      0,
      0,
    ),
  );
  await write("localizer", root, {
    deploy: [
      slide(spike, 0.14, -0.4, 0, 0.6),
      turn(mast, Z, 0, -0.35, 0.3, 0.8),
      turn(face, Z, 0, 1.25, 0.5, 1),
    ],
  });
}
