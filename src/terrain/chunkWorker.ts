/// <reference lib="webworker" />
import "../plugins/buildings";
import {
  CHUNK_N,
  ChunkRequest,
  ChunkResult,
  FACES,
  OF_H,
  OF_ROAD,
  cubeDir,
  edgeRing,
} from "./cube";
import { hasBeaches, isOcean, noise3, sampleTerrain } from "./height";
import {
  CLUMP,
  EVEN,
  FAR_KINDS,
  LARGER,
  PLANTS,
  RULES,
  WOODED,
  WOOD,
  WOOD_TIERS,
  rng,
  woodNumber,
  yawOf,
} from "./scatter";
import { inTown } from "./cityLayout";
import { townTrees } from "./townTrees";
import { beside, paint } from "./roads";
import { impactAt, setImpacts } from "./impacts";
import { cross, dot, scale, sub, type Vec3 } from "../sim/vec";
import {
  OUT,
  isBuiltOn,
  onStrip,
  placed,
  setSites,
  siteDistance,
  underShack,
} from "./sites";

const RING = edgeRing();

/** Signed distance to where field A crosses 0 (value ÷ gradient), m, ±2 km; D: unit directions, both on a grid of row length m. */
function coastDist(
  A: Float64Array,
  D: Float64Array,
  k: number,
  m: number,
  R: number,
) {
  let aa = 0;
  let ab = 0;
  let bb = 0;
  for (let c = 0; c < 3; c++) {
    const a = (D[(k + m) * 3 + c] - D[(k - m) * 3 + c]) * R;
    const b = (D[(k + 1) * 3 + c] - D[(k - 1) * 3 + c]) * R;
    aa += a * a;
    ab += a * b;
    bb += b * b;
  }
  const da = A[k + m] - A[k - m];
  const db = A[k + 1] - A[k - 1];
  const g = Math.sqrt(
    Math.max(
      0,
      (da * da * bb - 2 * da * db * ab + db * db * aa) / (aa * bb - ab * ab),
    ),
  );
  return Math.max(-2000, Math.min(2000, A[k] / Math.max(g, 1e-7)));
}

self.onmessage = (ev: MessageEvent<ChunkRequest>) => {
  const {
    id,
    body,
    R,
    face,
    level,
    ix,
    iy,
    tier,
    scatter: mult,
    scatterLevels,
    stones,
    culled,
    preview,
    sites,
    impacts,
    roadsFrom,
  } = ev.data;
  setSites(sites);
  setImpacts(impacts);
  const N = CHUNK_N;
  const n = N + 1;
  const m = N + 3; // m: grid plus a border ring for normals
  const size = 2 / 2 ** level;
  const s0 = -1 + ix * size;
  const t0 = -1 + iy * size;
  const P = new Float64Array(m * m * 3);
  const D = new Float64Array(m * m * 3);
  const beaches = hasBeaches(body);
  const H = new Float64Array(m * m);
  const A = new Float64Array(m * m);
  const dug = new Float32Array(m * m);
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      const d = cubeDir(
        face,
        s0 + (size * (i - 1)) / N,
        t0 + (size * (j - 1)) / N,
      );
      const smp = sampleTerrain(body, d, R);
      const hd = isOcean(body) ? Math.max(smp.h, 0) : smp.h; // oceans render at sea level
      const k = i * m + j;
      H[k] = smp.h;
      A[k] = smp.aux;
      dug[k] = smp.dug ?? 0;
      D.set(d, k * 3);
      P.set([d[0] * (R + hd), d[1] * (R + hd), d[2] * (R + hd)], k * 3);
      if (i > 0 && j > 0 && i < m - 1 && j < m - 1) {
        minH = Math.min(minH, hd);
        maxH = Math.max(maxH, hd);
      }
    }
  }
  const cd = cubeDir(face, s0 + size / 2, t0 + size / 2);
  const center: [number, number, number] = [cd[0] * R, cd[1] * R, cd[2] * R];
  const nv = n * n + RING.length;
  const position = new Float32Array(nv * 3);
  const normal = new Float32Array(nv * 3);
  const pdir = new Float32Array(nv * 3);
  const hdat = new Float32Array(nv * OF_H);
  const at = (i: number, j: number, c: number) =>
    P[((i + 1) * m + (j + 1)) * 3 + c];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const k = (i + 1) * m + (j + 1);
      const o = i * n + j;
      const ax = at(i + 1, j, 0) - at(i - 1, j, 0);
      const ay = at(i + 1, j, 1) - at(i - 1, j, 1);
      const az = at(i + 1, j, 2) - at(i - 1, j, 2);
      const bx = at(i, j + 1, 0) - at(i, j - 1, 0);
      const by = at(i, j + 1, 1) - at(i, j - 1, 1);
      const bz = at(i, j + 1, 2) - at(i, j - 1, 2);
      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      position[o * 3] = P[k * 3] - center[0];
      position[o * 3 + 1] = P[k * 3 + 1] - center[1];
      position[o * 3 + 2] = P[k * 3 + 2] - center[2];
      normal[o * 3] = nx;
      normal[o * 3 + 1] = ny;
      normal[o * 3 + 2] = nz;
      pdir[o * 3] = D[k * 3];
      pdir[o * 3 + 1] = D[k * 3 + 1];
      pdir[o * 3 + 2] = D[k * 3 + 2];
      hdat[o * OF_H] = H[k];
      hdat[o * OF_H + 2] = dug[k];
      // Where there are beaches: metres up them from the waterline (aux is a smooth field, 0 at the coast), for the surf (render/shore.ts).
      hdat[o * OF_H + 1] = beaches ? coastDist(A, D, k, m, R) : A[k];
    }
  }
  const road = new Float32Array(nv * OF_ROAD);
  const isRoad =
    body === 0 &&
    paint(road, pdir, n, cd, (R * Math.PI * size) / 4, roadsFrom.map(placed));
  /** One of its numbers between three corners. */
  const ofRoad = (v: number[], w: number[], c: number) =>
    w[0] * road[v[0] * OF_ROAD + c] +
    w[1] * road[v[1] * OF_ROAD + c] +
    w[2] * road[v[2] * OF_ROAD + c];
  // Skirts: edge vertices pushed down, hiding cracks between detail levels.
  const drop = ((R * Math.PI * size) / 4) * 0.03 + 15;
  RING.forEach((g, r) => {
    const o = n * n + r;
    for (let c = 0; c < 3; c++) {
      position[o * 3 + c] = position[g * 3 + c] - pdir[g * 3 + c] * drop;
      normal[o * 3 + c] = normal[g * 3 + c];
      pdir[o * 3 + c] = pdir[g * 3 + c];
    }
    hdat[o * OF_H] = hdat[g * OF_H];
    hdat[o * OF_H + 1] = hdat[g * OF_H + 1];
    hdat[o * OF_H + 2] = hdat[g * OF_H + 2];
    for (let c = 0; c < OF_ROAD; c++)
      road[o * OF_ROAD + c] = road[g * OF_ROAD + c];
  });
  // Scatter: candidates on a world-fixed grid in face coordinates (so a rock is the same
  // rock whichever tile level shows it), kept by the rule's mask, placed on the mesh triangles.
  const scatter: ChunkResult["scatter"] = [];
  const far: number[] = [];
  if (mult > 0) {
    const faceM = (Math.PI / 2) * R; // metres across a face, roughly
    for (const [ri, rule] of RULES.entries()) {
      const kind = FAR_KINDS.indexOf(rule.kind);
      const stone = stones[rule.kind];
      const last =
        stone ??
        (culled && kind >= 0 && !EVEN.has(rule.kind)
          ? rule.tier
          : Math.min(rule.tier, scatterLevels - 1));
      const afar = tier > last;
      if (rule.body !== body || (afar && (tier > WOOD_TIERS || kind < 0)))
        continue;
      const clump = afar && tier > rule.tier;
      // (For their shadows, and for where they are out of range before their tile gives way to a coarser one.)
      const past = kind >= 0 && !afar;
      if (rule.preview && !preview?.includes(rule.kind)) continue;
      const large = clump && tier === WOOD_TIERS;
      const dens = clump
        ? rule.density / (large ? 2 * CLUMP : CLUMP)
        : rule.density * Math.max(1, mult);
      const share = mult / Math.max(1, mult);
      const keep = kind < 0 ? share : Math.max(share, WOODED);
      const cellM = 1 / Math.sqrt(dens);
      let ds = (cellM / faceM) * 2;
      // (A world from a mod, whose rules have keys, is thinned to fit instead of left bare.)
      if (rule.key !== undefined) ds = Math.max(ds, size / 240);
      const c0 = Math.floor((s0 + 1) / ds);
      const c1 = Math.floor((s0 + size + 1) / ds);
      const d0 = Math.floor((t0 + 1) / ds);
      const d1 = Math.floor((t0 + size + 1) / ds);
      if ((c1 - c0 + 1) * (d1 - d0 + 1) > 60_000) continue;
      const out: number[] = [];
      for (let ci = c0; ci <= c1; ci++) {
        for (let cj = d0; cj <= d1; cj++) {
          const r = rng(
            Math.imul(ci, 73856093) ^
              Math.imul(cj, 19349663) ^
              Math.imul(face * 31 + (rule.key ?? ri), 83492791),
          );
          const s = -1 + (ci + r()) * ds;
          const t = -1 + (cj + r()) * ds;
          if (s < s0 || s >= s0 + size || t < t0 || t >= t0 + size) continue;
          const luck = r();
          if (luck > keep) continue;
          const u = ((s - s0) / size) * N;
          const v = ((t - t0) / size) * N;
          const i = Math.min(N - 1, Math.floor(u));
          const j = Math.min(N - 1, Math.floor(v));
          const fu = u - i;
          const fv = v - j;
          // Interpolate on the same triangle the mesh draws (diagonal (i+1,j)–(i,j+1)).
          const V = (a: number, b: number) => a * n + b;
          const lerp3 = (
            arr: Float32Array,
            base: number[],
            w: number[],
            c: number,
          ) =>
            w[0] * arr[base[0] * 3 + c] +
            w[1] * arr[base[1] * 3 + c] +
            w[2] * arr[base[2] * 3 + c];
          const [verts, w] =
            fu + fv <= 1
              ? [
                  [V(i, j), V(i + 1, j), V(i, j + 1)],
                  [1 - fu - fv, fu, fv],
                ]
              : [
                  [V(i + 1, j + 1), V(i, j + 1), V(i + 1, j)],
                  [fu + fv - 1, 1 - fu, 1 - fv],
                ];
          let hh =
            w[0] * hdat[verts[0] * OF_H] +
            w[1] * hdat[verts[1] * OF_H] +
            w[2] * hdat[verts[2] * OF_H];
          let aux =
            w[0] * hdat[verts[0] * OF_H + 1] +
            w[1] * hdat[verts[1] * OF_H + 1] +
            w[2] * hdat[verts[2] * OF_H + 1];
          const px = lerp3(position, verts, w, 0);
          const py = lerp3(position, verts, w, 1);
          const pz = lerp3(position, verts, w, 2);
          let ux = lerp3(normal, verts, w, 0);
          let uy = lerp3(normal, verts, w, 1);
          let uz = lerp3(normal, verts, w, 2);
          const ul = Math.hypot(ux, uy, uz) || 1;
          ux /= ul;
          uy /= ul;
          uz /= ul;
          let dx = lerp3(pdir, verts, w, 0);
          let dy = lerp3(pdir, verts, w, 1);
          let dz = lerp3(pdir, verts, w, 2);
          let steep = 1 - Math.abs(ux * dx + uy * dy + uz * dz);
          // (where rocks and boulders lie goes by the ground itself, not this tile's mesh: each level has the same ones)
          if (stone) {
            const e = 8 / faceM; // 4 m
            const [o, a, b] = [
              [s, t],
              [s + e, t],
              [s, t + e],
            ].map(([p, q]) => {
              const d = cubeDir(face, p, q);
              const g = sampleTerrain(body, d, R);
              const up = R + (isOcean(body) ? Math.max(g.h, 0) : g.h);
              return { d, g, at: scale(d, up) };
            });
            [dx, dy, dz] = o.d;
            hh = o.g.h;
            aux = o.g.aux;
            const n = cross(sub(a.at, o.at), sub(b.at, o.at));
            steep = 1 - Math.abs(dot(n, o.d)) / Math.hypot(...n);
          }
          // Clumping: plants grow in patches and rocks gather in fields (noise over ~40–120 m).
          const cl = PLANTS.has(rule.kind)
            ? Math.min(
                1,
                Math.max(
                  0,
                  0.45 +
                    1.3 * noise3((dx * R) / 40, (dy * R) / 40, (dz * R) / 40),
                ),
              )
            : Math.min(
                1,
                Math.max(
                  0.15,
                  0.4 +
                    1.2 *
                      noise3(
                        (dx * R) / 120 + 9,
                        (dy * R) / 120,
                        (dz * R) / 120,
                      ),
                ),
              );
          // (what grew where a hole is now is gone)
          if (
            PLANTS.has(rule.kind) &&
            w[0] * hdat[verts[0] * OF_H + 2] +
              w[1] * hdat[verts[1] * OF_H + 2] +
              w[2] * hdat[verts[2] * OF_H + 2] >
              0.25
          )
            continue;
          const site = siteDistance(body, [dx, dy, dz], R);
          const here = Math.min(
            1,
            rule.mask(hh, aux, steep, site, dx, dy, dz) * cl * 1.4 +
              (impacts.length && !PLANTS.has(rule.kind)
                ? (impactAt(body, [dx, dy, dz], R, noise3)?.stones ?? 0)
                : 0),
          );
          if (luck > here * keep) continue;
          // Keep the pad, its ramp (~57 m out) and the trench exits (~52 m) clear (tall plants: further).
          if (
            site < (rule.clear ?? 75) ||
            (site < OUT + 40 && isBuiltOn(body, [dx, dy, dz], R)) ||
            (body === 0 && inTown([dx, dy, dz])) ||
            onStrip(
              body,
              [dx, dy, dz],
              R,
              rule.clear ? 30 : 0,
              rule.clear ? 330 : 0,
            ) ||
            underShack(body, [dx, dy, dz], R) ||
            (isRoad &&
              ofRoad(verts, w, 1) > 0.99 &&
              Math.abs(ofRoad(verts, w, 0)) <
                ofRoad(verts, w, 3) + (rule.clear ? 8 : 1.5))
          ) {
            continue;
          }
          // Basis: up = ground normal (grass and shrubs stand up radially), random yaw.
          const upr = PLANTS.has(rule.kind) ? [dx, dy, dz] : [ux, uy, uz];
          const ref = Math.abs(upr[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
          let ax = ref[1] * upr[2] - ref[2] * upr[1];
          let ay = ref[2] * upr[0] - ref[0] * upr[2];
          let az = ref[0] * upr[1] - ref[1] * upr[0];
          const al = Math.hypot(ax, ay, az);
          ax /= al;
          ay /= al;
          az /= al;
          const bx = upr[1] * az - upr[2] * ay;
          const by = upr[2] * ax - upr[0] * az;
          const bz = upr[0] * ay - upr[1] * ax;
          const any = r() * Math.PI * 2;
          const sc = rule.size[0] + (rule.size[1] - rule.size[0]) * r() ** 2;
          const yaw = kind < 0 ? any : yawOf(sc);
          const cy = Math.cos(yaw);
          const sy = Math.sin(yaw);
          // Right-handed: Z = X × up (a mirrored basis turns the meshes inside out).
          const X = [ax * cy + bx * sy, ay * cy + by * sy, az * cy + bz * sy];
          const Z = [ax * sy - bx * cy, ay * sy - by * cy, az * sy - bz * cy];
          const sink = PLANTS.has(rule.kind) ? 0.05 * sc : 0.3 * sc;
          if (afar || past) {
            const what = past ? WOOD.past : clump ? WOOD.clump : WOOD.one;
            far.push(
              px - upr[0] * sink,
              py - upr[1] * sink,
              pz - upr[2] * sink,
              woodNumber(kind, what, large ? sc * LARGER : sc),
            );
          }
          if (afar) continue;
          const sq = 0.6 + 0.4 * r(); // rocks: squashed
          const ys = PLANTS.has(rule.kind) ? sc : sc * sq;
          out.push(
            X[0] * sc,
            X[1] * sc,
            X[2] * sc,
            0,
            upr[0] * ys,
            upr[1] * ys,
            upr[2] * ys,
            0,
            Z[0] * sc,
            Z[1] * sc,
            Z[2] * sc,
            0,
            px - upr[0] * sink,
            py - upr[1] * sink,
            pz - upr[2] * sink,
            1,
          );
        }
      }
      if (out.length)
        scatter.push({ kind: rule.kind, matrices: new Float32Array(out) });
    }
    // The trees in the streets of a town, from further off than those in the woods: rows of them are seen from above.
    if (body === 0 && tier <= scatterLevels + 1) {
      const woods = scatter.find((x) => x.kind === "tree");
      const all = woods ? [...woods.matrices] : [];
      const had = all.length;
      const kind = FAR_KINDS.indexOf("tree");
      townTrees(all, { face, s0, t0, size }, center, R, Math.min(1, mult));
      for (let o = had; o < all.length; o += 16) {
        const tall = Math.hypot(all[o + 4], all[o + 5], all[o + 6]);
        far.push(
          ...all.slice(o + 12, o + 15),
          woodNumber(kind, WOOD.past, tall),
        );
      }
      const matrices = new Float32Array(all);
      if (woods) woods.matrices = matrices;
      else if (all.length > had) scatter.push({ kind: "tree", matrices });
    }
  }
  // The lamps, poles and wires beside the roads: at every quality, for they are only drawn close by.
  if (isRoad && tier <= 2) {
    const kinds = new Map<string, number[]>();
    const { n: fn, u: fu, v: fv } = FACES[face];
    const within = (d: Vec3) => {
      const s = (Math.atan(dot(d, fu) / dot(d, fn)) * 4) / Math.PI - s0;
      const t = (Math.atan(dot(d, fv) / dot(d, fn)) * 4) / Math.PI - t0;
      return s >= 0 && t >= 0 && s < size && t < size;
    };
    beside(
      cd,
      (R * Math.PI * size) / 5,
      roadsFrom.map(placed),
      (d) =>
        siteDistance(0, d, R) < 75 ||
        isBuiltOn(0, d, R) ||
        inTown(d) ||
        onStrip(0, d, R, 30, 330) ||
        underShack(0, d, R),
      (kind, x, y, z, at) => {
        if (!within(at)) return;
        let out = kinds.get(kind);
        if (!out) kinds.set(kind, (out = []));
        out.push(...x, 0, ...y, 0, ...z, 0, ...sub(at, center), 1);
      },
    );
    for (const [kind, all] of kinds)
      scatter.push({ kind, matrices: new Float32Array(all) });
  }
  // Bounding sphere (box centre, max distance), so the main thread needn't scan the vertices.
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let o = 0; o < nv * 3; o += 3) {
    x0 = Math.min(x0, position[o]);
    x1 = Math.max(x1, position[o]);
    y0 = Math.min(y0, position[o + 1]);
    y1 = Math.max(y1, position[o + 1]);
    z0 = Math.min(z0, position[o + 2]);
    z1 = Math.max(z1, position[o + 2]);
  }
  const bx = (x0 + x1) / 2;
  const by = (y0 + y1) / 2;
  const bz = (z0 + z1) / 2;
  let br2 = 0;
  for (let o = 0; o < nv * 3; o += 3) {
    br2 = Math.max(
      br2,
      (position[o] - bx) ** 2 +
        (position[o + 1] - by) ** 2 +
        (position[o + 2] - bz) ** 2,
    );
  }
  const woods = new Float32Array(far);
  const res: ChunkResult = {
    id,
    center,
    position,
    normal,
    pdir,
    hdat,
    road,
    minH,
    maxH,
    bsphere: [bx, by, bz, Math.sqrt(br2)],
    scatter,
    woods,
  };
  (self as DedicatedWorkerGlobalScope).postMessage(res, [
    position.buffer,
    normal.buffer,
    pdir.buffer,
    hdat.buffer,
    road.buffer,
    ...scatter.map((x) => x.matrices.buffer),
    woods.buffer,
  ]);
};
