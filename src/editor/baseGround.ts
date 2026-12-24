import * as THREE from "three/webgpu";
import { freeObjects } from "../render/free";
import { paletteOf } from "../render/worldColors";
import { BODIES } from "../sim/bodies";
import { norm, type Vec3 } from "../sim/vec";
import { CELL, layOut } from "../terrain/base";
import { noise3, sampleTerrain } from "../terrain/height";
import { PLANTS, RULES } from "../terrain/scatter";
import { fromPad, siteDistance, type Placed } from "../terrain/sites";

/** Cells along and across. */
const NX = 160;
const NZ = 90;
/** Plants, at most, and from how small a kind they are seen on a model, m. */
const MOST = 900;
const TALL = 4;
/** The roads lie this much over it, m, so that the two don't flicker. */
const UNDER = 0.35;
/** What grows, in one color each: a crown or a spike is all there is to see of it. */
const GROWS: Record<string, number> = {
  tree: 0x3f6a2c,
  pine: 0x2b4a2a,
  mushroom: 0xb07a5a,
  spire: 0x8a5a38,
  plume: 0xb98a9a,
  icespike: 0xd6ecf8,
  icetower: 0xc4e2f2,
  crystal: 0x7a4ad0,
  crystaltree: 0x8a6ae0,
  cactus: 0x5f7a3c,
};
const sm = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Metres north and east of the pad of a place on the table, -1..1 along it and across. */
export type Spread = (u: number, v: number) => [n: number, e: number];

/** The ground round a site as a model has it (x north, y up from its level, z east, m): worked out a few ms at a time. */
export class BaseGround {
  readonly group = new THREE.Group();
  private work: Generator<void, THREE.Object3D[]> | null = null;
  private readonly soil = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });

  get busy() {
    return !!this.work;
  }
  /** Begin on a new piece; the last one stays until it is done. */
  make(site: Placed, spread: Spread) {
    this.work = this.lay(site, spread);
  }
  /** Go on with it for so many ms. True: there is a new one. */
  step(ms: number): boolean {
    const until = performance.now() + ms;
    while (this.work && performance.now() < until) {
      const got = this.work.next();
      if (!got.done) continue;
      this.work = null;
      this.clear();
      this.group.add(...got.value);
      return true;
    }
    return false;
  }
  clear() {
    const old = [...this.group.children];
    this.group.clear();
    for (const o of old) if (o instanceof THREE.Mesh) o.geometry.dispose();
    freeObjects(...old);
  }

  private *lay(site: Placed, spread: Spread) {
    const { body } = site;
    const B = BODIES[body];
    const R = B.radius;
    const L = R + site.ground;
    const dirOf = (n: number, e: number): Vec3 =>
      norm(fromPad(site, [Math.sqrt(L * L - n * n - e * e), n, -e]));
    const high = (n: number, e: number, h: number) =>
      (B.ocean ? Math.max(h, 0) : h) - site.ground - (n * n + e * e) / (2 * R);
    const w = NZ + 1;
    const pos = new Float32Array((NX + 1) * w * 3);
    const hs = new Float32Array((NX + 1) * w * 2);
    const idx: number[] = [];
    for (let i = 0; i <= NX; i++) {
      for (let j = 0; j <= NZ; j++) {
        const at = i * w + j;
        const [n, e] = spread((2 * i) / NX - 1, (2 * j) / NZ - 1);
        const { h, aux } = sampleTerrain(body, dirOf(n, e), R);
        pos.set([n, high(n, e, h) - UNDER, e], at * 3);
        hs.set([h, aux], at * 2);
        if (i < NX && j < NZ)
          idx.push(at, at + 1, at + w, at + 1, at + w + 1, at + w);
      }
      yield;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const up = g.getAttribute("normal");
    const tint = this.tints(site);
    const col = new Float32Array(pos.length);
    for (let i = 0; i < pos.length / 3; i++) {
      const c = tint(
        pos[i * 3],
        pos[i * 3 + 2],
        hs[i * 2],
        hs[i * 2 + 1],
        1 - Math.abs(up.getY(i)),
      );
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    yield;
    const land = new THREE.Mesh(g, this.soil);
    land.receiveShadow = true;
    return [land, ...(yield* this.grow(site, spread, dirOf, high))];
  }

  /** The color of the ground, near to what terrain.ts gives it. */
  private tints(site: Placed) {
    const B = BODIES[site.body];
    const c = new THREE.Color();
    const of = (x: number) => new THREE.Color(x);
    const field = (n: number, e: number, far: number) =>
      noise3(n / far, site.dir[0] * 7, e / far);
    if (B.look !== "terra") {
      const p = paletteOf(B);
      const [light, dark, rock] = [of(p.light), of(p.dark), of(p.rock)];
      return (n: number, e: number, _h: number, aux: number, steep: number) =>
        c
          .copy(light)
          .lerp(dark, Math.max(0, Math.min(1, aux + 0.2 * field(n, e, 60))))
          .lerp(rock, sm(0.08, 0.3, steep));
    }
    const [grass, dry, sand, rock, snow, sea, shoal] = [
      0x456329, 0x75703f, 0xc2b280, 0x6b625a, 0xf1f4f7, 0x16507a, 0x2a8c96,
    ].map(of);
    return (n: number, e: number, h: number, _a: number, steep: number) =>
      B.ocean && h <= 0
        ? c.copy(sea).lerp(shoal, sm(-40, -2, h))
        : c
            .copy(grass)
            .lerp(
              dry,
              0.7 * sm(-0.1, 0.6, field(n, e, 90) + 0.4 * field(n, e, 23)),
            )
            .lerp(sand, 1 - sm(5, 16, h))
            .lerp(rock, sm(0.08, 0.25, steep))
            .lerp(snow, sm(1500, 2100, h));
  }

  /** What grows there and is tall enough to be seen, as crowns and spikes. */
  private *grow(
    site: Placed,
    spread: Spread,
    dirOf: (n: number, e: number) => Vec3,
    high: (n: number, e: number, h: number) => number,
  ): Generator<void, THREE.Object3D[]> {
    const { body } = site;
    const R = BODIES[body].radius;
    const built = layOut(site.built ?? []);
    const [a, b, c] = [spread(-1, -1), spread(1, -1), spread(-1, 1)];
    const area =
      Math.hypot(b[0] - a[0], b[1] - a[1]) *
      Math.hypot(c[0] - a[0], c[1] - a[1]);
    const out: THREE.Object3D[] = [];
    let seed = 7;
    const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const m = new THREE.Matrix4();
    for (const r of RULES) {
      if (r.body !== body || r.preview || !PLANTS.has(r.kind)) continue;
      const color = GROWS[r.kind];
      if (!color || r.size[1] < TALL) continue;
      const round = r.kind === "tree" || r.kind === "mushroom";
      const shape = round
        ? new THREE.IcosahedronGeometry(0.36, 0).translate(0, 0.55, 0)
        : new THREE.ConeGeometry(0.24, 1, 5).translate(0, 0.5, 0);
      const all = new THREE.InstancedMesh(
        shape,
        new THREE.MeshStandardMaterial({
          color,
          roughness: 1,
          flatShading: true,
        }),
        MOST,
      );
      let k = 0;
      const tries = Math.min(area * r.density, MOST * 4);
      for (let i = 0; i < tries && k < MOST; i++) {
        if (i % 40 === 39) yield;
        const [n, e] = spread(dice() * 2 - 1, dice() * 2 - 1);
        const luck = dice();
        const tall = r.size[0] + dice() ** 2 * (r.size[1] - r.size[0]);
        const d = dirOf(n, e);
        const far = siteDistance(body, d, R);
        if (far < (r.clear ?? 75)) continue;
        const [y, x] = [Math.round(n / CELL), Math.round(e / CELL)];
        if (
          [-3, 0, 3].some((p) =>
            [-3, 0, 3].some((q) => built.covers(y + p, x + q)),
          )
        )
          continue;
        const { h, aux } = sampleTerrain(body, d, R);
        const clump =
          0.5 + 1.3 * noise3((d[0] * R) / 90, (d[1] * R) / 90, (d[2] * R) / 90);
        if (luck > r.mask(h, aux, 0, far, ...d) * clump) continue;
        m.makeScale(tall, tall, tall).setPosition(n, high(n, e, h), e);
        all.setMatrixAt(k++, m);
      }
      all.count = k;
      all.castShadow = true;
      all.frustumCulled = false;
      if (k) out.push(all);
      yield;
    }
    return out;
  }
}
