import * as THREE from "three/webgpu";

/** Half its width, m: a little more than the hole in the fuselage under it. */
const WIDE = 0.43;
/** Where its sides meet the hull, and how high its roof is above that, m: at these places along it. */
const FOOT = 0.4;
const RISE: [y: number, high: number][] = [
  [0, 0.17],
  [0.14, 0.3],
  [0.3, 0.52],
  [0.45, 0.62],
  [0.8, 0.66],
  [1.2, 0.65],
  [1.36, 0.58],
  [1.55, 0.4],
  [1.74, 0.23],
  [1.9, 0.16],
];
const curve = new THREE.CatmullRomCurve3(
  RISE.map(([y, z]) => new THREE.Vector3(0, y, z)),
);
const along = curve.getPoints(90);
const rise = (y: number) => {
  const k = along.findIndex((p) => p.y >= y);
  const i = k < 0 ? along.length - 1 : Math.max(1, k);
  const a = along[i - 1];
  const b = along[i];
  return THREE.MathUtils.mapLinear(y, a.y, b.y, a.z, b.z);
};
/** A point of the roof: y along the fuselage, t from one side (0) over the top to the other (π). out: m above it. */
const at = (y: number, t: number, out = 0) => {
  const soft = (v: number) => Math.sign(v) * Math.abs(v) ** 0.75; // squarer than an ellipse
  return new THREE.Vector3(
    soft(Math.cos(t)) * (WIDE + out),
    y,
    -FOOT - soft(Math.sin(t)) * (rise(y) + out),
  );
};
/** A piece of the roof. inward: seen from inside. */
function sheet(
  y0: number,
  y1: number,
  t0: number,
  t1: number,
  out = 0,
  inward = false,
) {
  const nx = Math.max(2, Math.ceil((t1 - t0) * 12));
  const ny = Math.max(2, Math.ceil((y1 - y0) * 16));
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const y = y0 + ((y1 - y0) * j) / ny;
      const t = t0 + ((t1 - t0) * i) / nx;
      pos.push(...at(y, t, out).toArray());
      uv.push((t * 0.6) / 3.8, y / 2);
      if (i === nx || j === ny) continue;
      const a = j * (nx + 1) + i;
      const b = a + nx + 1;
      idx.push(
        ...(inward
          ? [a, b, a + 1, a + 1, b, b + 1]
          : [a, a + 1, b, a + 1, b + 1, b]),
      );
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
type Pane = [y0: number, y1: number, t0: number, t1: number];
const PI = Math.PI;
/** Its windows: one each side, and the windscreen in one piece, with no post across the way ahead. */
const PANES: Pane[] = [
  [0.5, 1.14, 0.3, 0.98],
  [0.5, 1.14, PI - 0.98, PI - 0.3],
  [1.24, 1.72, 0.3, PI - 0.3],
];
/** The roof round them, in strips. */
const SKIN: Pane[] = [
  [0, 0.5, 0, PI],
  [1.14, 1.24, 0, PI],
  [1.72, 1.9, 0, PI],
  [0.5, 1.14, 0, 0.3],
  [0.5, 1.14, 0.98, PI - 0.98],
  [0.5, 1.14, PI - 0.3, PI],
  [1.24, 1.72, 0, 0.3],
  [1.24, 1.72, PI - 0.3, PI],
];
/** A frame round a window. */
function frame([y0, y1, t0, t1]: Pane) {
  const p: THREE.Vector3[] = [];
  const n = 10;
  const side = (f: (k: number) => [number, number]) => {
    for (let i = 0; i < n; i++) p.push(at(...f(i / n), 0.004));
  };
  side((k) => [y0, t0 + (t1 - t0) * k]);
  side((k) => [y0 + (y1 - y0) * k, t1]);
  side((k) => [y1, t1 - (t1 - t0) * k]);
  side((k) => [y1 - (y1 - y0) * k, t0]);
  return new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(p, true, "catmullrom", 0.1),
    64,
    0.012,
    8,
    true,
  );
}

/** The raised roof of a closed cockpit, over the hole in its fuselage. Dark glass from outside; from the seat one sees through. */
export const roof = () => ({
  skin: SKIN.map((s) => sheet(...s)),
  // (not at its ends, where it lies on the hull; its strips overlap a little, so that no light comes between them)
  lining: SKIN.map(([y0, y1, t0, t1]) =>
    sheet(
      Math.max(0.3, y0 - 0.008),
      Math.min(1.74, y1 + 0.008),
      Math.max(0, t0 - 0.012),
      Math.min(PI, t1 + 0.012),
      -0.02,
      true,
    ),
  ),
  panes: PANES.map((p) => sheet(...p)),
  frames: PANES.map(frame),
});
export const tinted = () =>
  new THREE.MeshStandardMaterial({
    color: 0x14212d,
    transparent: true,
    opacity: 0.82,
    roughness: 0.06,
    metalness: 0.35,
    depthWrite: false,
  });
