import * as THREE from "three/webgpu";
import {
  cameraPosition,
  dot,
  equirectUV,
  materialColor,
  modelWorldMatrixInverse,
  normalLocal,
  positionLocal,
  reflect,
  texture,
  vec3,
  vec4,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { roundBox } from "./merge";
import { closeUp, grained } from "./grain";
import type { Capsule } from "./capsuleSpec";

/**
 * The inside view's furnishings: couches, wall padding, consoles, lockers, rails, hatch hardware and
 * the panes. Low-poly, with no pictures on them, merged into one mesh per material so the whole lot is a handful
 * of draws. Cabin scene only: the outside model has none of it.
 */
export interface Couch {
  x: number;
  y: number;
  z: number;
  pedestal: boolean;
}

type V = [number, number, number];

export function cabinFittings(
  C: Capsule,
  couches: Couch[],
  panel: THREE.Object3D,
  trim: THREE.Material,
  metal: THREE.Material,
): { rest: THREE.Mesh[]; /** what holds the panel */ mount: THREE.Mesh[] } {
  const { hullR } = C;
  const wide = couches.length > 1;
  /** Heights are written for the one-seat capsule; this stretches them to the hull. */
  const hy = (y: number) => (y * C.L) / 2.6;
  /** How many times more panels go round the wall. */
  const round = wide ? 1.5 : 1;
  const paint = (
    color: number,
    roughness: number,
    side: THREE.Side = THREE.FrontSide,
    /** The grain it shows close up. */
    grain?: Parameters<typeof grained>[1],
  ) => {
    const of = { color, roughness, metalness: 0.05, side };
    return grain && closeUp()
      ? grained(new THREE.MeshStandardNodeMaterial(of), grain)
      : new THREE.MeshStandardMaterial(of);
  };
  const fabric = paint(0x3d4a5c, 0.95, THREE.FrontSide, "fabric");
  const pad = paint(0xb9b4a8, 0.95, THREE.DoubleSide, "pad");
  const accent = paint(0xc2622e, 0.7);
  const locker = paint(0xc9ccd0, 0.6, THREE.FrontSide, "locker");
  type Parts = Map<THREE.Material, THREE.BufferGeometry[]>;
  const parts: Parts = new Map();
  const held: Parts = new Map();
  const putIn = (to: Parts) => (g: THREE.BufferGeometry, m: THREE.Material) => {
    const flat = g.index ? g.toNonIndexed() : g;
    if (flat !== g) g.dispose();
    let list = to.get(m);
    if (!list) to.set(m, (list = []));
    list.push(flat);
  };
  const put = putIn(parts);
  const hold = putIn(held);
  const at = (g: THREE.BufferGeometry, [x, y, z]: V, rx = 0, ry = 0, rz = 0) =>
    g.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
        new THREE.Vector3(1, 1, 1),
      ),
    );
  const soft = (w: number, h: number, d: number, r = 0.02) =>
    roundBox(w, h, d, 1, r);
  const box = (w: number, h: number, d: number) =>
    new THREE.BoxGeometry(w, h, d);
  const rod = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    r: number,
    m: THREE.Material,
    into = put,
  ) => {
    const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), 8, 1);
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        b.clone().sub(a).normalize(),
      ),
    );
    into(g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), m);
  };
  /** A point on the wall: angle a from −Z toward −X, height y, in from the hull by `in_`. */
  const wall = (a: number, y: number, in_: number) =>
    new THREE.Vector3(
      -(hullR(y) - in_) * Math.sin(a),
      y,
      -(hullR(y) - in_) * Math.cos(a),
    );
  const deck = 0.1 * C.L;

  /** Couches are written for somebody small: how much longer whoever lies in them is, and where their soles were. */
  const LONG = 1.19;
  const SOLES = 0.22;
  const walls = put;
  // Couches: cushions with side bolsters, a winged headrest, leg rests, straps and a metal frame.
  for (const c of couches) {
    const back = c.y - 0.17;
    const { x } = c;
    const z = c.z - SOLES;
    const grow = new THREE.Matrix4()
      .makeTranslation(x, back, z)
      .scale(new THREE.Vector3(LONG, LONG, LONG))
      .multiply(new THREE.Matrix4().makeTranslation(-x, -back, -z));
    /** A piece of the couch; none where the wall is. */
    const put = (g: THREE.BufferGeometry, m: THREE.Material) => {
      g.applyMatrix4(grow).computeBoundingBox();
      const { max } = g.boundingBox!;
      if (Math.hypot(x, max.z) > hullR(max.y) - 0.01) g.dispose();
      else walls(g, m);
    };
    put(at(soft(0.3, 0.06, 0.4), [x, back, z - 0.42]), fabric);
    put(at(soft(0.2, 0.055, 0.17), [x, back - 0.005, z - 0.73]), fabric);
    put(at(soft(0.3, 0.05, 0.22), [x, back + 0.11, z - 0.16], 0.1), fabric);
    put(at(soft(0.28, 0.045, 0.2), [x, back + 0.13, z + 0.06], -0.08), fabric);
    for (const k of [-1, 1]) {
      put(
        at(soft(0.05, 0.11, 0.36), [x + k * 0.175, back + 0.025, z - 0.42]),
        fabric,
      );
      put(
        at(
          soft(0.035, 0.09, 0.14),
          [x + k * 0.115, back + 0.02, z - 0.73],
          0,
          k * 0.2,
        ),
        fabric,
      );
      put(
        at(box(0.035, 0.006, 0.36), [x + k * 0.075, back + 0.033, z - 0.44]),
        accent,
      );
      rod(
        new THREE.Vector3(x + k * 0.19, back - 0.045, z - 0.82),
        new THREE.Vector3(x + k * 0.19, back - 0.045, z - 0.2),
        0.013,
        metal,
        put,
      );
    }
    put(at(box(0.3, 0.006, 0.045), [x, back + 0.035, z - 0.3]), accent);
    if (c.pedestal) {
      rod(
        new THREE.Vector3(x, deck, z - 0.42),
        new THREE.Vector3(x, back - 0.03, z - 0.42),
        0.045,
        metal,
      );
    } else put(at(box(0.28, 0.06, 0.28), [x, back - 0.06, z - 0.42]), metal);
  }

  // Quilted padding on the wall, clear of the windows and the front groove.
  const quilt = (a0: number, a1: number, y0: number, y1: number) => {
    const g = new THREE.PlaneGeometry(1, 1, 4, 4);
    const p = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    for (let i = 0; i < p.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      const puff = Math.pow(
        Math.max(0, Math.sin(Math.PI * u) * Math.sin(Math.PI * v)),
        0.3,
      );
      const q = wall(
        a0 + (a1 - a0) * u,
        y0 + (y1 - y0) * v,
        0.006 + 0.028 * puff,
      );
      p.setXYZ(i, q.x, q.y, q.z);
    }
    g.computeVertexNormals();
    put(g, pad);
  };
  const ring = (y0: number, y1: number, from: number, n: number) => {
    // Clear of the crew hatch, where the row reaches it.
    const { y, hw, hh } = C.hatch;
    if (y0 < y + hh && y1 > y - hh)
      from = Math.max(from, Math.asin(hw / hullR((y0 + y1) / 2)));
    n = Math.round(n * round);
    const step = (2 * Math.PI - 2 * from) / n;
    for (let i = 0; i < n; i++)
      quilt(from + i * step + 0.02, from + (i + 1) * step - 0.02, y0, y1);
  };
  ring(hy(0.4), hy(0.68), 0.02, 12);
  ring(hy(0.71), hy(1.02), 0.02, 12);
  ring(hy(1.64), hy(1.86), 0.78, 9);
  ring(hy(1.89), hy(2.14), 0.78, 9);
  // Between the ports and behind, at window height.
  for (const [a0, a1] of [
    [1.7, 2.3],
    [2.33, Math.PI - 0.02],
    [Math.PI + 0.02, 2 * Math.PI - 2.33],
    [2 * Math.PI - 2.3, 2 * Math.PI - 1.7],
  ]) {
    quilt(a0, a1, hy(1.1), hy(1.56));
  }

  // Armrest consoles either side of the pilot, with a few knobs and lamps (between the couches, if three).
  for (const k of [-1, 1]) {
    const x = k * (wide ? 0.32 : 0.345);
    const y = C.eye[1] - 0.175;
    const z = C.eye[2] + 0.46;
    put(at(soft(0.1, 0.06, 0.34, 0.012), [x, y, z]), trim);
    for (let i = 0; i < 5; i++) {
      put(
        at(new THREE.CylinderGeometry(0.009, 0.011, 0.018, 8), [
          x - k * 0.018,
          y + 0.038,
          z - 0.12 + i * 0.05,
        ]),
        metal,
      );
    }
    for (let i = 0; i < 4; i++) {
      put(
        at(box(0.016, 0.006, 0.026), [
          x + k * 0.022,
          y + 0.033,
          z - 0.1 + i * 0.06,
        ]),
        i % 2 ? accent : locker,
      );
    }
    rod(
      new THREE.Vector3(x, y - 0.03, z + 0.04),
      wide
        ? new THREE.Vector3(x, deck, z + 0.04)
        : wall(k < 0 ? 1.9 : -1.9, 1.02, 0.02),
      0.014,
      metal,
    );
  }

  // Lockers: rounded doors on the wall, each with a latch.
  for (const [a, y, w, h] of [
    [2.75, 0.85, 0.24, 0.2],
    [-2.75, 0.85, 0.24, 0.2],
    // (further back in a narrow cabin: the pilot's boards are beside the seat there)
    [wide ? 2.0 : 2.36, 1.33, 0.2, 0.24],
    [wide ? -2.0 : -2.36, 1.33, 0.2, 0.24],
    [Math.PI, 1.34, 0.3, 0.22],
  ]) {
    const c = wall(a, hy(y), 0.075);
    const turn = a + Math.PI;
    put(at(soft(w, h, 0.09), [c.x, c.y, c.z], 0, turn), locker);
    const latch = wall(a, hy(y) + h * 0.25, 0.125);
    put(
      at(box(w * 0.35, 0.022, 0.016), [latch.x, latch.y, latch.z], 0, turn),
      trim,
    );
  }

  // Grab rails beside the front groove (in a narrow cabin the boards are there), and a cable run round the back.
  if (wide) {
    for (const k of [-1, 1]) {
      const ys = [1.66, 1.82, 1.98, 2.1].map(hy);
      const pts = ys.map((y) => wall(k * 1.02, y, 0.07));
      for (let i = 0; i + 1 < pts.length; i++)
        rod(pts[i], pts[i + 1], 0.012, accent);
      for (const i of [0, pts.length - 1])
        rod(pts[i], wall(k * 1.02, ys[i], 0.01), 0.01, metal);
    }
  }
  for (const [y, r] of wide
    ? [
        [1.06, 0.016],
        [1.59, 0.01],
      ]
    : [[1.06, 0.016]]) {
    put(
      new THREE.TorusGeometry(hullR(hy(y)) - 0.04, r, 6, 40, 2 * Math.PI - 1.4)
        .rotateX(Math.PI / 2)
        .rotateY(Math.PI / 2 - 0.7)
        .translate(0, hy(y), 0),
      trim,
    );
  }

  // Nose hatch hardware: spokes, a hub and the latch dogs round its edge.
  const top = C.L - 0.025;
  for (let i = 0; i < 3; i++)
    put(at(box(0.52, 0.014, 0.022), [0, top, 0], 0, (i * Math.PI) / 3), metal);
  put(
    at(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 16), [0, top - 0.008, 0]),
    accent,
  );
  for (let i = 0; i < 6; i++) {
    const a = (i + 0.5) * (Math.PI / 3);
    put(
      at(
        box(0.07, 0.025, 0.04),
        [0.31 * Math.cos(a), top, -0.31 * Math.sin(a)],
        0,
        a,
      ),
      trim,
    );
  }

  // A rim round the instrument panel (its own axes: the face is −Z) and struts holding it to the wall, low enough to clear the throttle beside it.
  panel.updateMatrix();
  for (const [w, h, x, y] of [
    [0.49, 0.018, 0, 0.176],
    [0.49, 0.018, 0, -0.176],
    [0.018, 0.37, 0.237, 0],
    [0.018, 0.37, -0.237, 0],
  ]) {
    hold(
      at(soft(w, h, 0.055, 0.007), [x, y, -0.006]).applyMatrix4(panel.matrix),
      trim,
    );
  }
  for (const k of [-1, 1]) {
    rod(
      new THREE.Vector3(k * 0.23, -0.13, 0.02).applyMatrix4(panel.matrix),
      wall(Math.PI + k * 0.4, panel.position.y - 0.06, 0.02),
      0.014,
      metal,
      hold,
    ); // (past the feet: there are boards beside the panel)
  }

  /** Baked shade: darker close to the hull and the deck. A wall pad lies on the hull: only its rim, which touches. */
  const shade = (g: THREE.BufferGeometry, onWall: boolean) => {
    const p = g.getAttribute("position");
    const color = new Float32Array(p.count * 3);
    const [touch, open] = onWall ? [0.006, 0.022] : [0.02, 0.08];
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const room = Math.min(
        THREE.MathUtils.inverseLerp(
          touch,
          open,
          hullR(y) - Math.hypot(p.getX(i), p.getZ(i)),
        ),
        THREE.MathUtils.inverseLerp(0.02, 0.08, y - deck),
      );
      color.fill(
        0.6 + 0.4 * THREE.MathUtils.clamp(room, 0, 1),
        i * 3,
        i * 3 + 3,
      );
    }
    g.setAttribute("color", new THREE.BufferAttribute(color, 3));
  };
  const shaded = new Set<THREE.Material>([fabric, pad, accent, locker]);
  for (const m of shaded) m.vertexColors = true;

  const meshes = (of: Parts) =>
    [...of].map(([m, list]) => {
      const merged = mergeGeometries(list);
      for (const g of list) g.dispose();
      if (shaded.has(m)) shade(merged, m === pad);
      m.shadowSide = THREE.DoubleSide;
      return new THREE.Mesh(merged, m);
    });
  return { rest: meshes(parts), mount: meshes(held) };
}

/**
 * What the panes mirror: the cabin's own lights, painted once by direction (capsule axes). Soft glows only: the panel's screens, drawn here, read as a broken head-up display. A flat pane
 * throws the pilot's sight back toward +Z (the panel and couches), a side port back across the cabin.
 */
let mirrored: THREE.CanvasTexture | null = null;
function reflection() {
  if (mirrored) return mirrored;
  const W = 512;
  const H = 256;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#05060a";
  g.fillRect(0, 0, W, H);
  /** Where a direction lands on the painting, and again a turn either side (the seam). */
  const around = (dir: V, draw: () => void) => {
    const d = new THREE.Vector3(...dir).normalize();
    const x = (Math.atan2(d.z, d.x) / (2 * Math.PI) + 0.5) * W;
    const y = (0.5 - Math.asin(d.y) / Math.PI) * H;
    for (const at of [x - W, x, x + W]) {
      g.save();
      g.translate(at, y);
      draw();
      g.restore();
    }
  };
  const glow = (dir: V, radius: number, color: string, squash = 1) =>
    around(dir, () => {
      g.scale(1, squash);
      const fade = g.createRadialGradient(0, 0, 0, 0, 0, radius);
      fade.addColorStop(0, color);
      fade.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = fade;
      g.beginPath();
      g.arc(0, 0, radius, 0, 2 * Math.PI);
      g.fill();
    });
  glow([0, -0.1, 1], 90, "rgba(120,100,80,0.35)");
  for (const k of [-1, 1]) {
    glow([k, 0.25, 0.1], 26, "rgba(255,200,140,0.6)"); // lamps on the far wall
    glow([k * 0.9, -0.3, 0.4], 46, "rgba(150,150,170,0.3)", 0.5);
  }
  glow([0, 0.1, -1], 30, "rgba(255,225,185,0.95)"); // the dome overhead
  mirrored = new THREE.CanvasTexture(c);
  mirrored.colorSpace = THREE.SRGBColorSpace;
  // Looked up by direction, not as an env map: round it goes, and no mipmaps, which would draw a line where it joins.
  mirrored.wrapS = THREE.RepeatWrapping;
  mirrored.generateMipmaps = false;
  mirrored.minFilter = THREE.LinearFilter;
  return mirrored;
}

/**
 * The panes as seen from inside: only their reflections, added over the world (the cabin target's
 * alpha is left alone, so the windows stay clear). The material's colour sets how strongly they show.
 * Worked out in the cabin's own axes, however it stands in the world, and as off things near by: the painting
 * is what the resting eye would see on a ball round it that holds the cabin, so it shifts as the head moves.
 */
export function cabinGlazing(C: Capsule) {
  const glass = C.glassGeometry();
  const rest = new THREE.Vector3(...C.eye);
  // (the panes are all inside the ball, so a reflected ray always meets it ahead)
  let r = C.R + Math.hypot(C.eye[0], C.eye[2]);
  const at = glass.getAttribute("position");
  const p = new THREE.Vector3();
  for (let i = 0; i < at.count; i++)
    r = Math.max(r, p.fromBufferAttribute(at, i).distanceTo(rest) + 0.05);
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  const ray = reflect(
    positionLocal.sub(eye).normalize(),
    normalLocal.normalize(),
  );
  const from = positionLocal.sub(vec3(...C.eye));
  const b = dot(from, ray);
  const t = b
    .mul(b)
    .sub(dot(from, from))
    .add(r * r)
    .sqrt()
    .sub(b);
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  material.colorNode = texture(
    reflection(),
    equirectUV(from.add(ray.mul(t)).div(r)),
  ).rgb.mul(materialColor);
  return new THREE.Mesh(glass, material);
}
