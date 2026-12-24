// Writes plugins/comms/models/*.glb: a whip antenna and two dishes, each with a "deploy" animation.
// Run: node scripts/make-comms-models.mjs
import { writeFileSync } from "node:fs";
import * as THREE from "three";
import { smooth } from "./smooth.mjs";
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
const mat = (name, color, metalness, roughness) =>
  new THREE.MeshStandardMaterial({ name, color, metalness, roughness });
const frame = mat("frame", 0xb4b8be, 0.6, 0.4),
  mount = mat("mount", 0x2a2b2e, 0.3, 0.7),
  white = mat("dish", 0xe9e8e2, 0.05, 0.5),
  gold = mat("mesh", 0xc9a23a, 0.9, 0.35);

// Origin at the bottom, +Y up the rocket, +X out of the hull, whose face is at x = -srfR.
const HULL = -0.06,
  box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const rod = (r0, r1, y0, y1, n = 12) =>
  new THREE.CylinderGeometry(r1, r0, y1 - y0, n).translate(0, (y0 + y1) / 2, 0);
const add = (g, m, ...geos) =>
  g.add(
    new THREE.Mesh(
      mergeGeometries(geos.map((x) => (x.index ? x.toNonIndexed() : x))),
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
/** A thin paraboloid opening along +Y, from angle a for w round: r0..r1 wide, f its focal length, seen from both sides. */
function bowl(r0, r1, f, a, w, n, m = 8) {
  const pos = [],
    at = (i, j, up) => {
      const r = r0 + ((r1 - r0) * i) / m,
        t = a + (w * j) / n;
      return [r * Math.cos(t), (r * r) / (4 * f) + up, -r * Math.sin(t)];
    };
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++)
      for (const [up, flip] of [
        [0.006, false],
        [-0.006, true],
      ]) {
        const q = [
            at(i, j, up),
            at(i + 1, j, up),
            at(i + 1, j + 1, up),
            at(i, j + 1, up),
          ],
          o = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
        for (const k of o) pos.push(...q[k]);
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
  times = Array.from({ length: STEPS + 1 }, (_, i) => i / STEPS);
const part = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));
/** moves: [object, axis, closed, open, from, to]: turned about axis, between those moments of the clip. */
const turning = (moves) =>
  moves.map(([o, axis, shut, open, a = 0, b = 1]) => {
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
  });
const sliding = (moves) =>
  moves.map(([o, shut, open, a = 0, b = 1]) => {
    const y = (t) => shut + (open - shut) * part(t, a, b);
    o.position.y = y(0);
    return new THREE.VectorKeyframeTrack(
      `${o.name}.position`,
      times,
      times.flatMap((t) => [o.position.x, y(t), o.position.z]),
    );
  });
const Z = new THREE.Vector3(0, 0, 1);

async function write(file, root, tracks) {
  const clip = new THREE.AnimationClip("deploy", 1, tracks);
  const glb = await new GLTFExporter().parseAsync(root, {
    binary: true,
    animations: [clip],
  });
  writeFileSync(
    new URL(`../plugins/comms/models/${file}`, import.meta.url),
    smooth(Buffer.from(glb)),
  );
  // Where everything is at each end, to check the fold by eye.
  const mixer = new THREE.AnimationMixer(root),
    act = mixer.clipAction(clip).play();
  for (const at of [0, 1]) {
    act.time = at * 0.9999;
    mixer.update(0);
    root.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(root, true);
    console.log(
      file,
      at ? "open  " : "folded",
      b.min.toArray().map((v) => v.toFixed(2)),
      b.max.toArray().map((v) => v.toFixed(2)),
      `${glb.byteLength >> 10} kB`,
    );
  }
}

{
  // Whip: lies up the hull, swings out, then slides to its full length.
  const root = new THREE.Group();
  root.name = "comms.whip";
  add(
    root,
    mount,
    box(0.03, 0.92, 0.12, HULL + 0.015, 0.5, 0),
    box(0.08, 0.1, 0.1, HULL + 0.05, 0.08, 0),
  );
  const arm = group("arm", root, 0.02, 0.08);
  add(
    arm,
    frame,
    rod(0.02, 0.02, 0, 0.8),
    new THREE.SphereGeometry(0.032, 12, 8),
  );
  const mid = group("mid", arm);
  add(mid, frame, rod(0.013, 0.013, 0, 0.8));
  const tip = group("tip", mid);
  add(
    tip,
    frame,
    rod(0.007, 0.005, 0, 0.8, 8),
    new THREE.SphereGeometry(0.016, 10, 8).translate(0, 0.8, 0),
  );
  const ring = group("ring", arm, 0, 0.78);
  add(ring, gold, new THREE.CylinderGeometry(0.028, 0.028, 0.05, 14));
  await write("whip.glb", root, [
    ...turning([[arm, Z, 0, -1.25, 0, 0.5]]),
    ...sliding([
      [mid, 0.02, 0.76, 0.45, 0.85],
      [tip, 0.02, 0.76, 0.55, 1],
    ]),
  ]);
}
/** The horn at the focus, on three legs from the bowl at radius r. */
function feed(g, f, r) {
  const y = (r * r) / (4 * f),
    legs = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5,
      from = new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)),
      to = new THREE.Vector3(0.03 * Math.cos(a), f, 0.03 * Math.sin(a)),
      d = to.clone().sub(from);
    legs.push(
      new THREE.CylinderGeometry(0.007, 0.007, d.length(), 6)
        .applyQuaternion(
          new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            d.clone().normalize(),
          ),
        )
        .translate(...from.add(to).multiplyScalar(0.5).toArray()),
    );
  }
  add(g, frame, ...legs);
  add(
    g,
    mount,
    new THREE.CylinderGeometry(0.05, 0.035, 0.08, 16).translate(0, f, 0),
  );
}
{
  // Dish: flat against the hull, face out; the arm swings it clear, and it turns its face to the sky.
  const root = new THREE.Group();
  root.name = "comms.dish";
  add(
    root,
    mount,
    box(0.03, 0.5, 0.3, HULL + 0.015, 0.28, 0),
    box(0.1, 0.12, 0.06, HULL + 0.06, 0.1, -0.1),
    box(0.1, 0.12, 0.06, HULL + 0.06, 0.1, 0.1),
  );
  const arm = group("arm", root, 0.03, 0.1);
  add(
    arm,
    frame,
    rod(0.022, 0.018, 0, 0.66),
    new THREE.CylinderGeometry(0.03, 0.03, 0.2, 14).rotateX(Math.PI / 2),
  );
  const head = group("head", arm, 0.0, 0.66),
    f = 0.3;
  add(
    head,
    mount,
    new THREE.CylinderGeometry(0.1, 0.07, 0.05, 20).translate(0, 0.03, 0),
    new THREE.SphereGeometry(0.04, 12, 8),
  );
  const dish = group("bowl", head, 0, 0.06);
  add(dish, white, bowl(0.04, 0.6, f, 0, Math.PI * 2, 48));
  add(
    dish,
    frame,
    new THREE.TorusGeometry(0.6, 0.012, 6, 48)
      .rotateX(Math.PI / 2)
      .translate(0, 0.36 / (4 * f), 0),
  );
  feed(dish, f, 0.34);
  await write(
    "dish.glb",
    root,
    turning([
      [arm, Z, 0, -1.2, 0, 0.6],
      [head, Z, -Math.PI / 2, 0.75, 0.35, 1],
    ]),
  );
}
{
  // Umbrella: a closed bud up the hull; the arm leans it out, and twelve ribs fall open.
  const root = new THREE.Group();
  root.name = "comms.dish-big";
  add(
    root,
    mount,
    box(0.03, 0.6, 0.34, HULL + 0.015, 0.32, 0),
    box(0.44, 0.1, 0.06, HULL + 0.22, 0.12, -0.12),
    box(0.44, 0.1, 0.06, HULL + 0.22, 0.12, 0.12),
  );
  const arm = group("arm", root, 0.34, 0.12);
  add(
    arm,
    frame,
    rod(0.035, 0.03, 0, 0.45),
    new THREE.CylinderGeometry(0.04, 0.04, 0.26, 14).rotateX(Math.PI / 2),
  );
  const head = group("head", arm, 0, 0.45),
    f = 0.7,
    R0 = 0.14,
    R1 = 1.5,
    N = 12;
  add(
    head,
    mount,
    new THREE.CylinderGeometry(R0 + 0.02, 0.08, 0.1, 24),
    new THREE.CylinderGeometry(0.03, 0.03, 0.2, 12).translate(0, 0.1, 0),
  );
  feed(head, f, 0.1);
  const ribs = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2,
      spoke = group(`spoke${i}`, head),
      rib = group(`rib${i}`, spoke, R0, 0.05),
      w = (Math.PI * 2) / N;
    spoke.rotation.y = a;
    const drop = (R0 * R0) / (4 * f);
    add(rib, gold, bowl(R0, R1, f, -w / 2, w, 3).translate(-R0, -drop, 0));
    const pts = Array.from({ length: 7 }, (_, k) => {
      const r = R0 + ((R1 - R0) * k) / 6;
      return new THREE.Vector3(r - R0, (r * r) / (4 * f) - drop - 0.012, 0);
    });
    add(
      rib,
      frame,
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.012, 6),
    );
    ribs.push([rib, Z, 1.02, 0, 0.4, 1]);
  }
  await write(
    "dish-big.glb",
    root,
    turning([[arm, Z, 0, -0.9, 0, 0.45], [head, Z, 0, 0.3, 0.2, 0.6], ...ribs]),
  );
}
