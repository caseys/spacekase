/**
 * Parts whose job goes with their area: a solar panel makes power by the face it holds to the sun, a fin steers by its plate.
 * A restyled one gets its stand-in's numbers times how much bigger its model is, so a large panel makes more than a small one.
 */
export type Box = [number, number, number];

/** How big a part is along each axis, from the glb of a part of ours (its meshes' own bounds; undefined if it can't be read). */
export async function glbBox(file: string): Promise<Box | undefined> {
  try {
    const r = await fetch(`/models/${file}`);
    if (!r.ok) return undefined;
    const b = await r.arrayBuffer();
    const d = new DataView(b);
    const json = JSON.parse(
      new TextDecoder().decode(new Uint8Array(b, 20, d.getUint32(12, true))),
    );
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const m of json.meshes ?? [])
      for (const p of m.primitives) {
        const a = json.accessors[p.attributes.POSITION];
        if (!a?.min || !a?.max) continue;
        for (let i = 0; i < 3; i++) {
          lo[i] = Math.min(lo[i], a.min[i]);
          hi[i] = Math.max(hi[i], a.max[i]);
        }
      }
    return Number.isFinite(lo[0])
      ? [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]
      : undefined;
  } catch {
    return undefined;
  }
}

/** The face of a box: its two longest sides. */
export const face = (b: Box) => {
  const s = [...b].sort((x, y) => y - x);
  return s[0] * s[1];
};

const by = (o: Record<string, any> | undefined, k: string, n: number) => {
  if (typeof o?.[k] === "number") o[k] = +(o[k] * n).toPrecision(5);
};

/** Scales a panel's power (and weight) by how much more face its model has than its stand-in's. */
export function sizedPanel(p: Record<string, any>, made: Box, stand: Box) {
  if (p.power?.source !== "sun") return;
  const n = Math.min(8, Math.max(0.25, face(made) / face(stand)));
  by(p.power, "make", n);
  by(p, "mass", n);
}

/** Scales a fin's plate: span by the width of the model, chord by its height. */
export function sizedFin(
  p: Record<string, any>,
  stand: Record<string, any>,
  span: number,
) {
  const f = p.fin;
  if (!f || !(f.span > 0) || !(span > 0.05)) return;
  const s = Math.min(6, Math.max(0.2, span / stand.fin.span));
  const c = Math.min(6, Math.max(0.2, p.h / stand.h));
  by(f, "span", s);
  for (const k of ["tip", "sweep"]) by(f, k, c);
  by(f, "area", s * c);
}
