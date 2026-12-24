// Rounds off the shading of a .glb whose faces are all drawn flat, without changing its shape or size: at each corner, faces
// joined by an edge that bends less than `angle` degrees share one direction, so a real edge stays sharp.
// Used by the make-*-models scripts. On its own: node scripts/smooth.mjs [--angle 48] file.glb ...
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function smooth(glb, angle = 48) {
  const out = Buffer.from(glb),
    l = out.readUInt32LE(12),
    j = JSON.parse(out.subarray(20, 20 + l)),
    base = 28 + l,
    min = Math.cos((angle * Math.PI) / 180);
  const at = (i) => {
    const a = j.accessors[i],
      v = j.bufferViews[a.bufferView];
    return {
      a,
      n: a.count,
      from: base + (v.byteOffset ?? 0) + (a.byteOffset ?? 0),
      step: v.byteStride,
    };
  };
  const done = new Set();
  for (const m of j.meshes)
    for (const p of m.primitives) {
      const P = at(p.attributes.POSITION),
        N = at(p.attributes.NORMAL),
        I = p.indices === undefined ? null : at(p.indices);
      if (done.has(p.attributes.NORMAL)) continue;
      done.add(p.attributes.NORMAL);
      if (P.a.componentType !== 5126 || N.a.componentType !== 5126)
        throw new Error("positions and normals have to be floats");
      const read = (A, i) =>
        [0, 4, 8].map((o) => out.readFloatLE(A.from + i * (A.step ?? 12) + o));
      const size = I && { 5121: 1, 5123: 2, 5125: 4 }[I.a.componentType],
        idx = I
          ? Array.from({ length: I.n }, (_, i) =>
              out.readUIntLE(I.from + i * size, size),
            )
          : Array.from({ length: P.n }, (_, i) => i);
      const pos = Array.from({ length: P.n }, (_, i) => read(P, i)),
        key = pos.map((v) => v.map((x) => Math.round(x * 1e4)).join());
      const meet = new Map(),
        of = new Map(); // meet: the faces at each corner. of: a face each vertex belongs to
      for (let t = 0; t < idx.length; t += 3) {
        const f = [idx[t], idx[t + 1], idx[t + 2]],
          sub = (a, b) => a.map((x, i) => x - b[i]),
          u = sub(pos[f[1]], pos[f[0]]),
          v = sub(pos[f[2]], pos[f[0]]);
        const c = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
          ],
          area = Math.hypot(...c);
        if (area < 1e-12) continue;
        const face = {
          n: c.map((x) => x / area),
          keys: f.map((i) => key[i]),
          w: f.map((i, k) => {
            const a = sub(pos[f[(k + 1) % 3]], pos[i]),
              b = sub(pos[f[(k + 2) % 3]], pos[i]);
            return (
              area *
              Math.acos(
                Math.max(
                  -1,
                  Math.min(
                    1,
                    (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) /
                      (Math.hypot(...a) * Math.hypot(...b)),
                  ),
                ),
              )
            ); // big faces count for more: they stay flat, and the narrow ones beside them turn
          }),
        };
        f.forEach((i) => {
          of.set(i, face);
          const l = meet.get(key[i]);
          if (l) l.push(face);
          else meet.set(key[i], [face]);
        });
      }
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      for (const [i, face] of of) {
        const here = meet.get(key[i]),
          group = new Set([face]); // across every edge at this corner that bends less than `angle`
        for (const a of group)
          for (const b of here)
            if (
              !group.has(b) &&
              dot(a.n, b.n) > min &&
              a.keys.some((k) => k !== key[i] && b.keys.includes(k))
            )
              group.add(b);
        const s = [0, 0, 0];
        for (const f of group)
          for (let k = 0; k < 3; k++)
            s[k] += f.n[k] * f.w[f.keys.indexOf(key[i])];
        const L = Math.hypot(...s);
        if (L > 1e-12)
          s.forEach((x, k) =>
            out.writeFloatLE(x / L, N.from + i * (N.step ?? 12) + k * 4),
          );
      }
    }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2),
    i = args.indexOf("--angle"),
    angle = i < 0 ? 48 : Number(args.splice(i, 2)[1]);
  for (const f of args) writeFileSync(f, smooth(readFileSync(f), angle));
}
