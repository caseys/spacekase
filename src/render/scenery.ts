import * as THREE from "three/webgpu";
import {
  attribute,
  float,
  fract,
  hash,
  sin,
  time,
  varying,
  vertexColor,
} from "three/tsl";
import {
  hostedData,
  inWorld,
  notLoaded,
  optionOn,
  pluginFiles,
} from "../plugins/manifests";
import type { ScatterPool } from "./gpuScatter";
import { modelOf } from "./models";
import { SCATTER_RANGE, type PoolMaker } from "./scatterMesh";
import { shadowed } from "./treeShadow";

/**
 * Scenery from plugins: /plugins/<id>/scenery/<name>.json. A model that stands in place of some of what grows or
 * lies on the ground, so it follows the game's own rules for where (forests, off the pad, none in the sea). A switch of its
 * own shows from the next tiles that load; the ground already drawn keeps what it has.
 */
interface File {
  model: string;
  instead: string[];
  share: number;
  size?: number;
  far?: string;
  beyond?: number;
  option?: string;
}
interface Scenery {
  key: string;
  plugin: string;
  file: File;
  lods: THREE.BufferGeometry[];
  tall: boolean;
}
const ALL: Scenery[] = [];
/** Or no model, but other colors for the leaves of some of the trees: { "recolor": ["tree"], "colors": ["#b3261c"], "share": 0.5 }. */
const LEAVES: { recolor: string[]; colors: string[]; share: number }[] = [];
export const leafColors = (kind: string) =>
  LEAVES.filter((l) => l.recolor.includes(kind));
const TREES = ["tree", "pine"];
const KINDS = [
  ...TREES,
  "shrub",
  "rock",
  "boulder",
  "mushroom",
  "spire",
  "plume",
  "icespike",
  "icetower",
  "crystal",
  "crystaltree",
  "cactus",
];

/** One geometry, standing on the ground and one metre tall, with its colors (and what glows) per vertex. */
function bake(model: THREE.Object3D): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const glow: number[] = [];
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const n3 = new THREE.Matrix3();
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry.index
      ? mesh.geometry.toNonIndexed()
      : mesh.geometry;
    const m = (
      Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    ) as THREE.MeshStandardMaterial;
    if (m.map) {
      console.warn(
        "Scenery models take their colors from materials and vertices: the image on",
        mesh.name || "a mesh",
        "is not used",
      );
    }
    const { position: p, color: k } = g.attributes;
    let { normal: n } = g.attributes;
    if (!n) {
      g.computeVertexNormals();
      n = g.attributes.normal;
    }
    n3.getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
      pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(n3).normalize();
      nor.push(v.x, v.y, v.z);
      if (k) c.fromBufferAttribute(k, i).multiply(m.color);
      else c.copy(m.color);
      col.push(c.r, c.g, c.b);
      glow.push(/^glow/i.test(m.name) ? 1 : 0);
    }
  });
  if (!pos.length) throw new Error("its model is empty");
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("glow", new THREE.Float32BufferAttribute(glow, 1));
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const h = b.max.y - b.min.y;
  g.translate(0, -b.min.y, 0).scale(1 / h, 1 / h, 1 / h);
  return g;
}

/** Every file is kept, whatever is on now: its switch is asked about when a tile's plants are dressed (dress). Read the files, after the models are in (preloadModels) and before the first terrain. */
export function loadScenery() {
  for (const f of pluginFiles<any>({
    ...import.meta.glob<any>("/plugins/*/scenery/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("scenery"),
  })) {
    const raw = f.value ?? {};
    const bad: string[] = [];
    if (raw.recolor !== undefined) {
      const { recolor, colors, share, option } = raw;
      if (
        !Array.isArray(recolor) ||
        !recolor.length ||
        recolor.some((k: unknown) => !TREES.includes(k as string))
      ) {
        bad.push(`"recolor" must be a list of: ${TREES.join(", ")}`);
      }
      if (
        !Array.isArray(colors) ||
        !colors.length ||
        colors.length > 8 ||
        colors.some((c: unknown) => !/^#[0-9a-f]{6}$/i.test(String(c)))
      ) {
        bad.push('"colors" must be 1 to 8 colors like #b3261c');
      }
      if (!(typeof share === "number" && share > 0 && share <= 1)) {
        bad.push('"share" must be more than 0 and at most 1');
      }
      if (bad.length) notLoaded(f.path, bad.join("; "));
      else if (option === undefined || optionOn(f.plugin, option))
        LEAVES.push({ recolor, colors, share });
      continue;
    }
    const pos = (k: string) => {
      if (raw[k] !== undefined && !(typeof raw[k] === "number" && raw[k] > 0))
        bad.push(`"${k}" must be more than 0`);
    };
    for (const k of Object.keys(raw)) {
      if (
        ![
          "model",
          "far",
          "beyond",
          "instead",
          "share",
          "size",
          "option",
        ].includes(k)
      ) {
        bad.push(`unknown field "${k}"`);
      }
    }
    if (
      !Array.isArray(raw.instead) ||
      !raw.instead.length ||
      raw.instead.some((k: unknown) => !KINDS.includes(k as string))
    ) {
      bad.push(`"instead" must be a list of: ${KINDS.join(", ")}`);
    }
    if (!(typeof raw.share === "number" && raw.share > 0 && raw.share <= 1)) {
      bad.push('"share" must be more than 0 and at most 1');
    }
    pos("size");
    pos("beyond");
    const model = (k: string) => {
      const m = typeof raw[k] === "string" ? modelOf(f.plugin, raw[k]) : null;
      if (!m) bad.push(`"${k}": there is no model "${raw[k]}"`);
      return m;
    };
    const near = model("model");
    const far = raw.far !== undefined ? model("far") : null;
    try {
      if (bad.length) throw new Error(bad.join("; "));
      ALL.push({
        key: `${f.id}*`,
        plugin: f.plugin,
        file: raw,
        lods: [bake(near!), ...(far ? [bake(far)] : [])],
        tall: raw.instead.some((k: string) => TREES.includes(k)),
      });
    } catch (e) {
      notLoaded(f.path, (e as Error).message);
    }
  }
}

const STONES = ["rock", "boulder"];
/** Pools for the scenery that stands in for any of these kinds: one for its plants, and one for each stone, to be drawn as that stone is. */
export function sceneryPools(
  make: PoolMaker,
  kinds: string[],
): Record<string, ScatterPool> {
  const out: Record<string, ScatterPool> = {};
  for (const s of ALL) {
    const on = s.file.instead.filter((k) => kinds.includes(k));
    if (!on.length) continue;
    const stones = on.filter((k) => STONES.includes(k));
    const others = on.filter((k) => !STONES.includes(k));
    const plants = others.length > 0;
    if (plants) {
      SCATTER_RANGE[s.key] = Math.max(...others.map((k) => SCATTER_RANGE[k]));
      if (s.tall) shadowed(s.key);
    }
    for (const stone of [...(plants ? [undefined] : []), ...stones]) {
      const key = s.key + (stone ?? "");
      if (stone) SCATTER_RANGE[key] = SCATTER_RANGE[stone];
      const p = make.pool(
        key,
        s.lods,
        !!stone || !s.tall,
        s.lods.length > 1 ? [s.file.beyond ?? 200] : undefined,
        stone ?? (others.every((k) => k === "shrub") ? "shrub" : undefined),
      );
      const mat = new THREE.MeshLambertNodeMaterial();
      // Lights: steady color with a slow twinkle, each patch of the model in its own time.
      const g = varying(attribute("glow", "float"));
      const at = varying(
        hash(
          fract(
            attribute("position", "vec3")
              .dot(attribute("position", "vec3").yzx.add(3.7))
              .mul(9),
          )
            .mul(50)
            .floor(),
        ),
      );
      mat.emissiveNode = vertexColor()
        .mul(g)
        .mul(float(0.9).add(sin(time.mul(2.2).add(at.mul(40))).mul(0.5)));
      make.finish(p, mat, null, 0.06);
      out[key] = p;
    }
  }
  return out;
}

export interface Scattered {
  kind: string;
  matrices: Float32Array;
  was?: string;
}
/**
 * A tile's plants and rocks, some handed over to scenery. Which ones goes by each one's own height, which is the
 * same on every tile that has it, so nothing changes as the ground's detail does.
 */
export function dress(tile: Scattered[]): Scattered[] {
  if (!ALL.length) return tile;
  return tile.flatMap((s) => {
    const mine = ALL.filter(
      (x) =>
        x.file.instead.includes(s.kind) &&
        inWorld(x.plugin) &&
        (x.file.option === undefined || optionOn(x.plugin, x.file.option)),
    );
    if (!mine.length) return [s];
    const out: number[][] = mine.map(() => []);
    const rest: number[] = [];
    const m = s.matrices;
    for (let o = 0; o < m.length; o += 16) {
      let u = (Math.hypot(m[o + 4], m[o + 5], m[o + 6]) * 997) % 1;
      const k = mine.findIndex((x) => (u -= x.file.share) < 0);
      if (k < 0) {
        for (let i = 0; i < 16; i++) rest.push(m[o + i]);
        continue;
      }
      // Even in every direction (rocks and shrubs are squashed), and as big as asked for.
      const size = mine[k].file.size ?? 1;
      const h = Math.hypot(m[o + 4], m[o + 5], m[o + 6]);
      for (let i = 0; i < 16; i++) {
        const c = i >> 2;
        const w =
          c < 3
            ? Math.hypot(m[o + c * 4], m[o + c * 4 + 1], m[o + c * 4 + 2]) || 1
            : 1;
        out[k].push(c < 3 && i % 4 < 3 ? (m[o + i] / w) * h * size : m[o + i]);
      }
    }
    return [
      { ...s, matrices: new Float32Array(rest) },
      ...mine.map((x, k) => ({
        kind: STONES.includes(s.kind) ? x.key + s.kind : x.key,
        was: s.kind,
        matrices: new Float32Array(out[k]),
      })),
    ].filter((x) => x.matrices.length);
  });
}
