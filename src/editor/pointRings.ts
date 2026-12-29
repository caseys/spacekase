import * as THREE from "three/webgpu";
import { qRotate, type Vec3 } from "../sim/vec";
import {
  nodeOf,
  nodesOf,
  partDef,
  sizeMiss,
  type PartDef,
  type PartNode,
} from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";
import { partQ } from "../vessel/dock";
import { signal } from "../render/vivid";
import { joinsNow } from "../vessel/joins";

/** Attach points drawn as rings: at the point's own size, facing its own way. */
const Z = new THREE.Vector3(0, 0, 1);
const looks = {
  fits: { color: 0x00ff4c, opacity: 1 },
  faint: { color: 0x9fb4c8, opacity: 0.35 },
  on: { color: 0xffffff, opacity: 1 },
};
type Look = keyof typeof looks;
const mats = new Map<string, THREE.LineBasicMaterial>();
/** hidden: where the ship is in front of the ring: dimmer and fainter (the one the part is on stays whole). */
const mat = (k: Look, hidden: boolean) => {
  const key = `${k}${hidden}`;
  let m = mats.get(key);
  if (!m) {
    // A point that fits stays findable inside or behind a part (an engine plate's are inside it); the others nearly go.
    const dim = !hidden || k === "on" ? 1 : k === "fits" ? 0.45 : 0.12;
    m = signal(
      new THREE.LineBasicMaterial({
        color: looks[k].color,
        opacity: looks[k].opacity * dim,
        depthTest: !hidden,
        depthWrite: false,
        transparent: true,
      }),
    );
    mats.set(key, m);
  }
  return m;
};
const circle = (() => {
  const n = 72;
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push(Math.cos(a), Math.sin(a), 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
})();

const solids = new Map<Look, THREE.MeshBasicMaterial>();
const solid = (k: Look) => {
  let m = solids.get(k);
  if (!m) {
    m = signal(
      new THREE.MeshBasicMaterial({
        ...looks[k],
        transparent: true,
        depthWrite: false,
      }),
    ); // as strong as a wide-colour screen shows it
    solids.set(k, m);
  }
  return m;
};

/**
 * A ring of radius r at `at`, facing `dir` (craft space): where it can be seen a band about 3 pixels wide (5 for the one the
 * part goes on), where the ship is in front a faint 1-pixel line. px: how wide a pixel is there, in metres.
 */
export function pointRing(
  at: Vec3,
  dir: Vec3,
  r: number,
  look: Look,
  px: number,
) {
  const g = new THREE.Group();
  const line = new THREE.Line(circle, mat(look, true));
  line.scale.setScalar(r);
  line.renderOrder = 11;
  const band = new THREE.Mesh(
    new THREE.TorusGeometry(r, px * (look === "on" ? 2.5 : 1.5), 6, 64),
    solid(look),
  );
  band.renderOrder = 12;
  g.add(line, band);
  g.position.set(...at);
  g.quaternion.setFromUnitVectors(Z, new THREE.Vector3(...dir).normalize());
  return g;
}

/** A point's name as a player reads it: engine1 → Engine 1, bottom02 → Bottom 2, sideLeft → Side left. */
export const pointName = (n: string) => {
  const w = n
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])(\d)/gi, "$1 $2")
    .replace(/\b0+(\d)/g, "$1")
    .trim()
    .toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

let label: HTMLDivElement | null = null;
/** The name of the point the held part is on, beside it on the screen (x, y: pixels); null hides it. */
export function showPointName(
  p: { x: number; y: number; name: string } | null,
) {
  if (!label) {
    label = document.createElement("div");
    label.style.cssText =
      "position:fixed;pointer-events:none;z-index:30;padding:3px 8px;border-radius:6px;font:600 12px system-ui;color:#fff;background:rgba(10,16,24,.82);border:1px solid rgba(255,255,255,.25);transform:translate(14px,-50%)";
    document.body.append(label);
  }
  label.hidden = !p;
  if (!p) return;
  label.textContent = p.name;
  label.style.left = `${p.x}px`;
  label.style.top = `${p.y}px`;
}

/** How wide a pixel is at `at`, in metres. */
export const pxAt = (cam: THREE.PerspectiveCamera, at: Vec3) =>
  (2 *
    Math.tan((cam.fov * Math.PI) / 360) *
    cam.position.distanceTo(new THREE.Vector3(...at))) /
  innerHeight;
/** The held part (d), hung by its point `by`, fits point x: about the same size. */
export const fitsBy = (x: PartNode, d: PartDef, by: string | null) =>
  !!by && sizeMiss(x, nodeOf(d, by)!) < 0.35;

/** Every free point of the ship as a ring: bright if the held part fits it, white where it goes (lit, and snap with its name); each join a small white one. */
export function drawPoints(
  group: THREE.Group,
  parts: CraftPart[],
  o: {
    free: (t: CraftPart, node: string) => boolean;
    at: (t: CraftPart, node: string) => Vec3;
    by: (x: PartNode) => string | null;
    held: PartDef;
    lit: Set<string>;
    snap: string;
    cam: THREE.PerspectiveCamera;
    screen: (v: Vec3) => { x: number; y: number };
  },
) {
  let named: { x: number; y: number; name: string } | null = null;
  for (const t of parts) {
    for (const [node, x] of nodesOf(partDef(t.part))) {
      if (!o.free(t, node)) continue;
      const key = `${t.id}:${node}`;
      const at = o.at(t, node);
      const look =
        o.snap === key || o.lit.has(key)
          ? "on"
          : fitsBy(x, o.held, o.by(x))
            ? "fits"
            : "faint";
      group.add(
        pointRing(at, qRotate(partQ(t), x.dir), x.size, look, pxAt(o.cam, at)),
      );
      if (o.snap === key) named = { ...o.screen(at), name: pointName(node) };
    }
  }
  // Where a part is joined to a second one: a small white ring in the middle of the faces that meet.
  const by = new Map(parts.map((p) => [p.id, p]));
  for (const j of joinsNow({ parts })) {
    const t = by.get(j.a)!;
    const x = nodeOf(partDef(t.part), j.an)!;
    const at = o.at(t, j.an);
    group.add(
      pointRing(
        at,
        qRotate(partQ(t), x.dir),
        0.3 * x.size,
        "on",
        pxAt(o.cam, at),
      ),
    );
  }
  showPointName(named);
}
