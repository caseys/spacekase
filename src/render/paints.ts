import { shineAs } from "./shine";
import * as THREE from "three/webgpu";
import { strongly } from "./vivid";
import { pluginImage } from "../plugins/files";
import {
  hostedData,
  inWorld,
  notLoaded,
  pluginFiles,
} from "../plugins/manifests";
import { baseId, isObj } from "../vessel/versions";
import { PARTS, usual, type PartDef } from "../vessel/catalog";
import { safeText } from "../vessel/partFile";

/**
 * Paints: /plugins/<id>/paints/<name>.json, data and images only. A paint gives some of a part's surfaces
 * (its materials, by name) a new color, finish or image.
 *
 * Without a "for" it is a theme: it fits every part that has a surface it knows, those made after it included, and the
 * builder can paint the whole ship with it. "parts" makes exceptions for some kinds of part.
 *
 * On the game's own shapes an image wraps round the part: its left and right edges meet at the back, its middle is the
 * front (a capsule's hatch side), its top is the part's top. With a "size" it keeps that height in meters instead, and
 * repeats. A part with its own model uses that model's texture coordinates. Where a theme's image has nothing to wrap
 * round (a fin, an engine, a model), its main color is used.
 */
interface Surface {
  color?: string;
  image?: string;
  roughness?: number;
  metalness?: number;
  repeat?: [number, number];
}
type Surfaces = Record<string, Surface>;
interface Image {
  map: THREE.Texture;
  main: string;
  aspect: number;
}
interface Paint {
  id: string;
  name: string;
  for: string[] | null;
  size: number | null;
  surfaces: Surfaces;
  parts: Record<string, Surfaces>;
  images: Map<Surface, Image>;
}

/** What a theme that doesn't name a surface paints it as. */
const LIKE: Record<string, string> = {
  hull: "skin",
  stripes: "band",
  canopy: "band",
};
/** Kinds an image can be wrapped round. */
const ROUND = new Set([
  "tank",
  "solid",
  "nose",
  "adapter",
  "fairing",
  "pod",
  "decoupler",
]);
const round = (d: PartDef) =>
  !d.model && (ROUND.has(d.kind) || (d.kind === "part" && d.top && d.bottom));

/** The game's own: picked and worn as paints are, but they build the tanks of one fuel in another shape. */
const STYLES = [
  {
    id: "core.two-tanks",
    name: "Two tanks",
    shape: "twotanks",
    fuel: "kerolox",
  },
  {
    id: "core.classic-rocket",
    name: "Classic rocket",
    shape: "classicrocket",
    fuel: "kerolox",
  },
  {
    id: "core.shuttle-tank",
    name: "Shuttle tank",
    shape: "shuttletank",
    fuel: "hydrolox",
  },
  {
    id: "core.open-struts",
    name: "Open struts",
    shape: "openstruts",
    fuel: "hydrolox",
  },
] as const;
const canStyle = (s: (typeof STYLES)[number], d: PartDef) =>
  d.kind === "tank" &&
  d.fuel === s.fuel &&
  !d.shape &&
  !d.model &&
  d.rTop === d.rBot;
const styled = new WeakMap<PartDef, Map<string, PartDef>>();
/** The part as its paint has it built: another shape if that is a style, else as it is. */
export function inStyle(d: PartDef, id: string | undefined): PartDef {
  const s = STYLES.find((s) => s.id === id);
  if (!s || !canStyle(s, d)) return d;
  let of = styled.get(d);
  if (!of) styled.set(d, (of = new Map()));
  let as = of.get(s.id);
  if (!as) of.set(s.id, (as = { ...d, shape: s.shape })); // (kept: shapes are baked once for each)
  return as;
}

const PAINTS = new Map<string, Paint>();
const isPart = (w: unknown) => PARTS.some((d) => d.id === w || d.kind === w);
/** Read the paints and load their images, so a painted part never shows bare first. */
export async function loadPaints() {
  const loader = new THREE.TextureLoader();
  await Promise.all(
    pluginFiles<any>({
      ...import.meta.glob<any>("/plugins/*/paints/*.json", {
        eager: true,
        import: "default",
      }),
      ...hostedData("paints"),
    }).map(async (f) => {
      const raw = f.value ?? {};
      const bad: string[] = [];
      const images = new Map<Surface, Image>();
      if (typeof raw.name !== "string") bad.push('"name" must be text');
      if (raw.for !== undefined) {
        if (!Array.isArray(raw.for) || !raw.for.length) {
          bad.push(
            '"for" must be a list of part kinds or ids (leave it out to fit every part)',
          );
        } else
          for (const w of raw.for)
            if (!isPart(w)) bad.push(`"for": there is no part or kind "${w}"`);
      }
      if (
        raw.size !== undefined &&
        !(typeof raw.size === "number" && raw.size >= 0.2 && raw.size <= 100)
      ) {
        bad.push('"size" must be meters, from 0.2 to 100');
      }
      const parts = isObj(raw.parts)
        ? (raw.parts as Record<string, Surfaces>)
        : {};
      if (raw.parts !== undefined && !isObj(raw.parts))
        bad.push('"parts" must give surfaces by part kind or id');
      for (const [w, s] of Object.entries(parts)) {
        if (!isPart(w)) bad.push(`"parts": there is no part or kind "${w}"`);
        if (!isObj(s)) bad.push(`parts.${w} must name surfaces`);
      }
      const all = [raw.surfaces ?? {}, ...Object.values(parts)].flatMap((s) =>
        Object.entries<Surface>(s ?? {}),
      );
      if (!all.length) bad.push('"surfaces" must name at least one surface');
      await Promise.all(
        all.map(async ([name, s]) => {
          if (!isObj(s)) {
            bad.push(`${name} must be { "color", "image" ... }`);
            return;
          }
          const unknown = Object.keys(s).filter(
            (k) =>
              !["color", "image", "roughness", "metalness", "repeat"].includes(
                k,
              ),
          );
          if (unknown.length)
            bad.push(`${name}: unknown ${unknown.join(", ")}`);
          if (!s.color && !s.image)
            bad.push(`${name} needs a "color" or an "image"`);
          if (s.color && !/^#[0-9a-f]{6}$/i.test(s.color))
            bad.push(`${name}.color must be like #ff8800`);
          for (const k of ["roughness", "metalness"] as const) {
            if (
              s[k] !== undefined &&
              !(typeof s[k] === "number" && s[k] >= 0 && s[k] <= 1)
            ) {
              bad.push(`${name}.${k} must be from 0 to 1`);
            }
          }
          if (
            s.repeat &&
            !(
              Array.isArray(s.repeat) &&
              s.repeat.length === 2 &&
              s.repeat.every((n) => Number.isInteger(n) && n > 0)
            )
          ) {
            bad.push(`${name}.repeat must be two whole numbers: around, up`);
          }
          if (!s.image || bad.length) return;
          const from = pluginImage(f.plugin, s.image);
          if (!from) {
            bad.push(`${name}.image: there is no "${s.image}" beside it`);
            return;
          }
          try {
            const url = await from;
            const t = await loader.loadAsync(url);
            t.colorSpace = THREE.SRGBColorSpace;
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.anisotropy = 8;
            if (s.repeat) t.repeat.set(...s.repeat);
            const im = t.image;
            images.set(s, {
              map: t,
              main: mainColor(im),
              aspect: im.width / im.height,
            });
          } catch {
            bad.push(`${name}.image: "${s.image}" could not be read`);
          }
        }),
      );
      if (bad.length) notLoaded(f.path, bad.join("; "));
      else {
        PAINTS.set(f.id, {
          id: f.id,
          name: safeText(raw.name),
          for: raw.for ?? null,
          size: raw.size ?? null,
          surfaces: raw.surfaces ?? {},
          parts,
          images,
        });
      }
    }),
  );
}
/** The color there is most of in an image. */
function mainColor(im: HTMLImageElement) {
  const n = 48;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(im, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data;
  const bins = new Map<number, number[]>();
  for (let i = 0; i < px.length; i += 4) {
    const k = (px[i] >> 5) * 64 + (px[i + 1] >> 5) * 8 + (px[i + 2] >> 5);
    const b = bins.get(k) ?? [0, 0, 0, 0];
    b[0]++;
    for (let j = 0; j < 3; j++) b[j + 1] += px[i + j];
    bins.set(k, b);
  }
  const most = [...bins.values()].reduce((a, b) => (b[0] > a[0] ? b : a));
  return `#${most
    .slice(1)
    .map((v) =>
      Math.round(v / most[0])
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** A part's surfaces by name; partmesh.ts, which builds them, says. */
let surfacesOf: (d: PartDef) => Iterable<string> = () => [];
const known = new Map<string, string[]>();
export const tellSurfaces = (f: typeof surfacesOf) => {
  surfacesOf = f;
};
/** These parts' models have come: they have other surfaces now. */
export const forgetSurfaces = (parts: Set<string>) => {
  for (const id of [...known.keys()])
    if (parts.has(baseId(id))) known.delete(id);
};
const surfaceNames = (d: PartDef) => {
  let s = known.get(d.id);
  if (!s) known.set(d.id, (s = [...surfacesOf(d)]));
  return s;
};

/** How a paint does one surface of a part: for that very part if it says, then its kind, then any. */
function surfaceFor(p: Paint, d: PartDef, name: string): Surface | null {
  for (const n of p.for || !LIKE[name] ? [name] : [name, LIKE[name]]) {
    const s = p.parts[usual(d)]?.[n] ?? p.parts[d.kind]?.[n] ?? p.surfaces[n];
    if (s) return s;
  }
  return null;
}
const fits = (p: Paint, d: PartDef) =>
  p.for
    ? p.for.includes(usual(d)) || p.for.includes(d.kind)
    : surfaceNames(d).some((n) => surfaceFor(p, d, n));
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);
/** Not those of a mod that stays out of this world, except one worn already. */
const offered = (p: Paint, worn?: string) =>
  p.id === worn || inWorld(p.id.split(".")[0]);
/** The paints and styles every one of these parts can wear. */
export const paintsFor = (parts: PartDef[], worn?: string) =>
  [
    ...STYLES.filter((s) => parts.every((d) => canStyle(s, d))),
    ...[...PAINTS.values()].filter(
      (p) => offered(p, worn) && parts.every((d) => fits(p, d)),
    ),
  ].sort(byName);
/** Those for a whole ship: a style goes on the tanks that can have it. */
export const themes = (worn?: string) =>
  [
    ...STYLES,
    ...[...PAINTS.values()].filter((p) => !p.for && offered(p, worn)),
  ].sort(byName);
export const paintFits = (id: string, d: PartDef) => {
  const s = STYLES.find((s) => s.id === id);
  if (s) return canStyle(s, d);
  const p = PAINTS.get(id);
  return !!p && fits(p, d);
};

function dye(
  m: THREE.MeshStandardMaterial,
  p: Paint,
  s: Surface,
  wrap: boolean,
) {
  const im = p.images.get(s);
  m.map = im && wrap ? im.map : null;
  m.color.set(s.color ?? "#ffffff");
  if (im && !wrap) m.color.multiply(new THREE.Color(im.main));
  if (s.roughness !== undefined) m.roughness = s.roughness;
  if (s.metalness !== undefined) m.metalness = s.metalness;
  return strongly(m);
}
/** Painted copies of materials, kept: the same paint on many parts is one material. */
const painted = new Map<THREE.Material, Map<Surface, THREE.Material[]>>();
function paintedCopy(
  p: Paint,
  s: Surface,
  base: THREE.MeshStandardMaterial,
  wrap: boolean,
) {
  let of = painted.get(base);
  if (!of) painted.set(base, (of = new Map()));
  let two = of.get(s);
  if (!two) of.set(s, (two = []));
  return (two[+wrap] ??= dye(shineAs(base.clone(), base), p, s, wrap));
}

/**
 * Paint a freshly built part (not yet placed). A paint that's gone, or doesn't fit, leaves it as it is.
 * shell: a fairing or shroud, as high and wide as that, whose material is nobody else's.
 */
export function applyPaint(
  g: THREE.Object3D,
  d: PartDef,
  id: string | undefined,
  shell?: { h: number; r: number },
) {
  const p = id ? PAINTS.get(id) : undefined;
  if (!p || (!shell && !fits(p, d)) || (shell && p.for && !fits(p, d))) return;
  // A paint for certain parts knows what its image goes on; a theme's only goes where it can be wrapped.
  const can = !!p.for || !!shell || round(d);
  const h = shell?.h ?? d.h;
  const r = shell?.r ?? Math.max(d.rTop, d.rBot);
  g.updateMatrixWorld(true);
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const all = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const how = all.map((m) => surfaceFor(p, d, m.name));
    if (!how.some(Boolean)) return;
    const next = all.map((m, i) =>
      how[i]
        ? shell
          ? dye(m as THREE.MeshStandardMaterial, p, how[i], can)
          : paintedCopy(p, how[i], m as THREE.MeshStandardMaterial, can)
        : m,
    );
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
    const im =
      can && !d.model
        ? how.map((s) => s && p.images.get(s)).find(Boolean)
        : null;
    if (im) {
      mesh.geometry = wrapped(
        mesh.geometry,
        mesh.matrixWorld,
        p.size
          ? Math.max(1, Math.round((2 * Math.PI * r) / (p.size * im.aspect)))
          : 1,
        1 / (p.size ?? h),
      );
    }
  });
}

/** A copy of a shape with texture coordinates wrapped round the part's axis (whole times), and up its height (per meter). */
function wrapped(
  from: THREE.BufferGeometry,
  at: THREE.Matrix4,
  times: number,
  up: number,
) {
  const g = from.index ? from.toNonIndexed() : from.clone();
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    const u: number[] = [];
    const onAxis: number[] = [];
    for (let j = 0; j < 3; j++) {
      v.fromBufferAttribute(pos, i + j).applyMatrix4(at);
      if (Math.hypot(v.x, v.z) < 1e-4) onAxis.push(j);
      u[j] = 0.5 + Math.atan2(-v.x, -v.z) / (2 * Math.PI);
      uv[(i + j) * 2 + 1] = v.y * up;
    }
    const off = [0, 1, 2].filter((j) => !onAxis.includes(j));
    // A triangle across the back, where the edges meet: carry on past the right edge, not back over the whole image.
    if (
      off.length &&
      Math.max(...off.map((j) => u[j])) - Math.min(...off.map((j) => u[j])) >
        0.5
    ) {
      for (const j of off) if (u[j] < 0.5) u[j] += 1;
    }
    for (const j of onAxis)
      u[j] = off.length ? off.reduce((a, k) => a + u[k], 0) / off.length : 0.5;
    for (let j = 0; j < 3; j++) uv[(i + j) * 2] = 0.5 + (u[j] - 0.5) * times; // the middle of the image stays in front
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}
