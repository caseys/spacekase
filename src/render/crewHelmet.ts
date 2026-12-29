import * as THREE from "three/webgpu";

/**
 * The shape of a crew helmet, about the middle of the head (+Y up, +Z ahead): a shell that is fuller behind and juts a
 * little at brow and chin, open in front in the shape of a face rather than a circle. Everything on it (frame, visor,
 * stripes, straps) is laid on the same surface. fine: how many times more pieces, for pictures.
 */
const { sin, cos, abs, sign, max, PI, exp } = Math;
const BACK = new THREE.Vector3(0, 0.06, -1).normalize();
const dirAt = (a: number, e: number) =>
  new THREE.Vector3(sin(a) * cos(e), sin(e), cos(a) * cos(e));

/** How far out the shell is in a direction (unit). */
export function shellR(d: THREE.Vector3): number {
  const base =
    1 /
    Math.sqrt(
      (d.x / 0.224) ** 2 +
        (d.y / 0.232) ** 2 +
        (d.z / (d.z < 0 ? 0.246 : 0.228)) ** 2,
    );
  const front = max(0, d.z);
  const near = exp(-((d.x / 0.62) ** 2));
  return (
    base +
    front *
      near *
      (0.013 * exp(-(((d.y - 0.64) / 0.17) ** 2)) +
        0.016 * exp(-(((d.y + 0.72) / 0.2) ** 2)))
  );
}
/** The edge of the opening, round from the wearer's left (+X) over the brow: broad over the eyes, drawn in at the jaw. */
function edge(t: number): THREE.Vector3 {
  const c = cos(t);
  const s = sin(t);
  const p = 0.74;
  const x = sign(c) * abs(c) ** p;
  const y = sign(s) * abs(s) ** p;
  return dirAt(
    x * (0.99 - 0.2 * max(0, -y) ** 1.5),
    y > 0 ? y * 0.6 - 0.035 * (1 - abs(x)) : y * 0.74,
  );
}
/** From the edge toward the back of the head by an angle (below 0: into the opening). */
function away(d: THREE.Vector3, by: number): THREE.Vector3 {
  const axis = new THREE.Vector3().crossVectors(d, BACK).normalize();
  return d.clone().applyAxisAngle(axis, by);
}
/** A surface n round (closed) and m along. */
function sweep(
  n: number,
  m: number,
  at: (i: number, j: number) => THREE.Vector3,
  shut = true,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const w = shut ? n : n + 1;
  for (let j = 0; j <= m; j++)
    for (let i = 0; i < w; i++) pos.push(...at(i / n, j).toArray());
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * w + i;
      const b = j * w + ((i + 1) % w);
      idx.push(a, b, a + w, b, b + w, a + w);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const onShell = (d: THREE.Vector3, out = 0) =>
  d.multiplyScalar(shellR(d) + out);

/** Turned inside out: for sheets that came out facing the head. */
function flip(g: THREE.BufferGeometry) {
  const i = g.index!.array;
  for (let k = 0; k < i.length; k += 3) {
    const t = i[k];
    i[k] = i[k + 1];
    i[k + 1] = t;
  }
  g.computeVertexNormals();
  return g;
}
/** The shell, from the frame back; and its lining, seen past the face. */
export const shell = (fine: number) => flip(hull(fine, 0));
export const lining = () => hull(1, -0.009);
function hull(fine: number, out: number) {
  const m = 9 * fine;
  return sweep(32 * fine, m, (u, j) => {
    const d = edge(u * 2 * PI);
    return onShell(away(d, d.angleTo(BACK) * (j / m) * 0.9999), out);
  });
}
/** A band laid along the edge of the opening: its section as [along the shell from the edge, out from it], m, going round. */
function along(fine: number, section: [number, number][]) {
  const k = section.length;
  return sweep(40 * fine, k, (u, j) => {
    const [t, out] = section[j % k];
    return onShell(away(edge(u * 2 * PI), t / 0.23), out);
  });
}
export const frame = (fine: number) =>
  along(fine, [
    [0.019, -0.004],
    [0.017, 0.005],
    [0.011, 0.0095],
    [0.002, 0.0095],
    [-0.006, 0.005],
    [-0.008, -0.004],
  ]);
/** The dark seal between the frame and the glass. */
export const seal = (fine: number) =>
  along(fine, [
    [-0.003, -0.002],
    [-0.0075, 0.002],
    [-0.013, 0.0005],
    [-0.015, -0.007],
    [-0.004, -0.012],
  ]);
/** The visor. */
export function visor(fine: number) {
  const m = 5 * fine;
  const mid = dirAt(0, -0.04);
  return flip(
    sweep(32 * fine, m, (u, j) => {
      const d = mid
        .clone()
        .lerp(edge(u * 2 * PI), max(0.001, j / m))
        .normalize();
      return onShell(d, -0.005);
    }),
  );
}
/** A bent streak of light high on one side of the visor, for pictures. */
export const streak = () =>
  sweep(
    16,
    6,
    (u, j) => {
      const a = -0.86 + u * 0.3 + (j / 6) * 0.05;
      const w = 0.11 * sin(u * PI) ** 0.6;
      return onShell(dirAt(a, 0.12 + 0.36 * u + w * (j / 3 - 1)), -0.003);
    },
    false,
  );
/** A raised stripe over the top, from the brow to the nape: half as wide as `half`, and `high`. */
export function stripe(fine: number, half: number, high: number) {
  const from = 0.71;
  const to = 2.9;
  const section: [number, number][] = [
    [-1, -0.003],
    [-0.94, 0.75],
    [-0.75, 1],
    [0.75, 1],
    [0.94, 0.75],
    [1, -0.003],
  ];
  const k = section.length - 1;
  const n = 16 * fine;
  return flip(
    sweep(
      n,
      k,
      (u, j) => {
        const e = from + (to - from) * u;
        const [x, out] = section[j];
        const taper = half * (1 - 0.35 * u);
        const end = Math.min(1, 12 * Math.min(u, 1 - u) + 0.02);
        return onShell(
          new THREE.Vector3((x * taper) / 0.23, sin(e), cos(e)).normalize(),
          out > 0 ? out * high * end : out,
        );
      },
      false,
    ),
  );
}
/** A strap round the helmet, tipped up in front: e, how high it is there. */
export function strap(fine: number, e: number, wide: number, thick: number) {
  const k = 6;
  return sweep(36 * fine, k, (u, j) => {
    const a = u * 2 * PI;
    const b = (j / k) * 2 * PI;
    const lift = e * (0.5 + 0.5 * cos(a)) ** 0.8 - 0.1 * (0.5 - 0.5 * cos(a));
    return onShell(dirAt(a, lift + (sin(b) * wide) / 0.23), cos(b) * thick);
  });
}
/** Sticking plaster on the brow, over their left temple: a strip long × wide m, turned by so much, out from the shell. */
export function plaster(turn: number, long: number, wide: number, out: number) {
  const mid = dirAt(0.72, 0.86);
  const u = new THREE.Vector3(0, 1, 0).cross(mid).normalize();
  const v = mid.clone().cross(u);
  const [c, k] = [cos(turn), sin(turn)];
  const R = shellR(mid);
  return sweep(
    10,
    4,
    (i, j) => {
      const a = ((i - 0.5) * long) / R;
      const b = ((j / 4 - 0.5) * wide) / R;
      const d = mid
        .clone()
        .addScaledVector(u, a * c - b * k)
        .addScaledVector(v, a * k + b * c);
      return onShell(d.normalize(), out);
    },
    false,
  );
}
