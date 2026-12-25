// Soft blob shadows under trees. Every tree near the camera is drawn as a blurry ellipse (its crown,
// cast along the sun) into one top-down texture; the ground reads it with a single lookup, so it
// follows the terrain for free. The trees stand still and the sun creeps, so the texture is redrawn only
// when the camera has moved a good way or new tiles have arrived, not every frame.
import * as THREE from "three/webgpu";
import {
  abs,
  cross,
  dot,
  float,
  instanceIndex,
  length,
  max,
  positionGeometry,
  select,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  Vec3,
  add,
  cross as vcross,
  dot as vdot,
  len,
  norm,
  scale,
  sub,
} from "../sim/vec";
import { Q } from "../quality";
import { vnoise } from "./shore";
import type { ScatterGPU, ScatterPool } from "./gpuScatter";
import { RULES } from "../terrain/scatter";
import { fixedToWorld, worldToFixed } from "../sim/axis";
import type { Body } from "../sim/bodies";

type Node = any;

/** Crown of each kind, per metre of height: centre height, radius. */
const CROWN: Record<string, [number, number]> = {
  tree: [0.62, 0.5],
  pine: [0.42, 0.3],
  mushroom: [0.6, 0.38],
  plume: [0.65, 0.34],
  spire: [0.4, 0.09],
  cactus: [0.5, 0.18],
  crystaltree: [0.55, 0.22],
  icetower: [0.45, 0.2],
  crystal: [0.35, 0.18],
  icespike: [0.3, 0.12],
};
/** Another kind with the same crown as one of these. */
export const blobLike = (kind: string, as: string) => {
  CROWN[kind] = CROWN[as];
};
export const castsBlob = (kind: string) => kind in CROWN;
const DARK = 0.55; // how much of the ground's light a crown takes
/**
 * m a texel may be on a world: a third of the crown's radius of the slightest thing that grows there, or its shadow is lost
 * between them. So the map reaches less far where all is slender (cacti) than among woods. (Not for what mods add.)
 */
const texelOn = (body: number) =>
  Math.min(
    ...RULES.filter((x) => x.body === body && !x.preview).map((x) =>
      x.kind in CROWN && !x.kind.includes(".")
        ? (CROWN[x.kind][1] * (x.size[0] + x.size[1])) / 6
        : Infinity,
    ),
  );

export const blobMap = new THREE.RenderTarget(16, 16, {
  depthBuffer: false,
  generateMipmaps: true,
  minFilter: THREE.LinearMipmapLinearFilter,
  magFilter: THREE.LinearFilter,
  format: THREE.RedFormat,
  type: THREE.UnsignedByteType,
  colorSpace: THREE.NoColorSpace,
});
const center = uniform(new THREE.Vector3());
const ax = uniform(new THREE.Vector3(1, 0, 0));
const az = uniform(new THREE.Vector3(0, 0, 1));
const half = uniform(1);
const strength = uniform(0);
const sun = uniform(new THREE.Vector2()); // where a 1 m pole's shadow falls, in the map's axes

const mapPos = (p: Node) => {
  const d = p.sub(center);
  return vec2(dot(d, ax), dot(d, az));
};
/** Light left on the ground at render-space p, 1 (open) down to ~0.45 under a crown. vertex: read in a vertex shader. */
export function treeShade(p: Node, vertex = false): Node {
  const q = mapPos(p).div(half).toVar(); // −1..1 across the map
  const t = texture(blobMap.texture, q.mul(vec2(0.5, -0.5)).add(0.5));
  const s = (vertex ? t.level(float(0)) : t).r;
  const edge = smoothstep(1, 0.8, max(abs(q.x), abs(q.y))); // fades out, never a hard border
  const here = smoothstep(4000, 3000, abs(dot(p.sub(center), cross(ax, az))));
  return float(1).sub(s.mul(edge).mul(here).mul(strength).mul(DARK));
}

export class TreeShadows {
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(); // unused by the quads: they place themselves
  private readonly draws: { mesh: THREE.Mesh; pool: ScatterPool }[] = [];
  private at: {
    c: Vec3;
    x: Vec3;
    z: Vec3;
    sun: Vec3;
    n: number;
    t: number;
  } | null = null;

  private readonly texel: number;
  constructor(
    private readonly g: ScatterGPU,
    pools: Record<string, ScatterPool>,
    body: number,
  ) {
    this.texel = texelOn(body);
    for (const [kind, pool] of Object.entries(pools)) {
      const crown = CROWN[kind];
      if (!crown) continue;
      const [ch, cr] = crown;
      const i = pool.instance(instanceIndex);
      // The quad, along the shadow: from a little behind the trunk to past the crown's far end.
      const H = i.height;
      const L = length(sun);
      const dir = L.greaterThan(1e-3).select(
        sun.div(max(L, 1e-3)),
        vec2(1, 0),
      ) as Node;
      const r = H.mul(cr);
      const rl = r.mul(L.mul(L).mul(0.8).add(1).sqrt());
      const at = L.mul(H).mul(ch);
      const u = positionGeometry.x.mul(0.5).add(0.5);
      const x: Node = u.mul(at.add(rl).add(r)).sub(r);
      const y: Node = positionGeometry.y.mul(r);
      const m = mapPos(i.pos)
        .add(dir.mul(x))
        .add(vec2(dir.y.negate(), dir.x).mul(y))
        .div(half);
      const mat = new THREE.MeshBasicNodeMaterial({
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: THREE.DoubleSide,
      });
      mat.vertexNode = select(
        i.shown,
        vec4(m.x, m.y, 0.5, 1),
        vec4(2, 2, 2, 1),
      );
      mat.blending = THREE.CustomBlending; // overlapping crowns darken, never past full
      mat.blendSrc = THREE.OneFactor;
      mat.blendDst = THREE.OneMinusSrcColorFactor;
      const v: Node = varying(
        vec4(x.sub(at).div(rl), y.div(r), x.div(H), y.div(H)),
      );
      const seed: Node = varying(i.seed);
      const rag = vnoise(
        v.xy.mul(2.2).add(vec2(seed.mul(7.3), seed.mul(3.1))),
        1,
      )
        .r.sub(0.5)
        .mul(0.4);
      const leaf = smoothstep(1, 0.6, length(v.xy).add(rag));
      const trunk = smoothstep(0.035, 0.01, abs(v.w))
        .mul(smoothstep(-0.02, 0.02, v.z))
        .mul(0.7)
        .mul(v.x.lessThan(0).select(1, 0));
      mat.colorNode = vec3(max(leaf, trunk));
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      quad.frustumCulled = false;
      (quad as unknown as { count: number }).count = 1;
      this.scene.add(quad);
      this.draws.push({ mesh: quad, pool });
    }
  }

  /** After the tile table is set for this frame. sunW: world direction to the sun. */
  update(
    camPF: Vec3,
    bodyRel: Vec3,
    body: Body,
    spin: number,
    R: number,
    sunW: Vec3,
  ) {
    const up = norm(camPF);
    const s = worldToFixed(body, sunW, spin);
    const sinE = vdot(up, s);
    const n = this.draws.reduce((a, d) => a + d.pool.version, 0);
    const now = performance.now();
    const big = Q().ocean >= 3;
    const size = big ? 2048 : 1024;
    const h = Math.min(big ? 1300 : 700, (size / 2) * this.texel);
    strength.value = this.draws.length
      ? Math.max(0, Math.min(1, (sinE - 0.03) / 0.15))
      : 0;
    if (!strength.value) return;
    const foot = scale(up, R);
    const a = this.at;
    // New tiles are worth a redraw at most a few times a second.
    const stale =
      !a ||
      blobMap.width !== size ||
      half.value !== h || // (another world's)
      len(sub(foot, a.c)) > h * 0.12 ||
      vdot(a.sun, s) < 0.99999 ||
      (a.n !== n && now - a.t > 300);
    if (stale) {
      const x = norm(vcross(Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], up));
      this.at = { c: foot, x, z: vcross(x, up), sun: s, n, t: now };
    }
    const m = this.at!;
    center.value.set(...add(bodyRel, fixedToWorld(body, m.c, spin)));
    ax.value.set(...fixedToWorld(body, m.x, spin));
    az.value.set(...fixedToWorld(body, m.z, spin));
    if (!stale) return;
    half.value = h;
    const k = -1 / Math.max(sinE, 0.35); // a low sun doesn't throw blobs across the county
    sun.value.set(vdot(s, m.x) * k, vdot(s, m.z) * k);
    if (blobMap.width !== size) blobMap.setSize(size, size);
    let any = false;
    for (const d of this.draws) {
      const c = d.pool.resident;
      d.mesh.visible = c > 0;
      (d.mesh as unknown as { count: number }).count = Math.max(1, c);
      any ||= c > 0;
    }
    const r = this.g.renderer;
    const old = r.getRenderTarget();
    const col = r.getClearColor(new THREE.Color());
    const al = r.getClearAlpha();
    r.setRenderTarget(blobMap);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    if (any) {
      const ac = r.autoClear;
      r.autoClear = false;
      r.render(this.scene, this.cam);
      r.autoClear = ac;
    }
    r.setRenderTarget(old);
    r.setClearColor(col, al);
  }
  dispose() {
    for (const d of this.draws) {
      d.mesh.geometry.dispose();
      (d.mesh.material as THREE.Material).dispose();
    }
    strength.value = 0;
  }
}
