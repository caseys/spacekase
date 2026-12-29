import * as THREE from "three/webgpu";
import { float, sin, time, uniform, vertexColor } from "three/tsl";
import { onSwitches } from "../plugins/choices";
import {
  hostedData,
  inWorld,
  notLoaded,
  optionOn,
  pluginFiles,
} from "../plugins/manifests";
import { CAPSULES } from "./capsuleSpec";
import { modelOf } from "./models";
import { PARTS, usual, type PartDef } from "../vessel/catalog";

/**
 * Decorations: /plugins/<id>/decor/<name>.json, no code. Either one of the mod's models hung in a standard place on
 * every part that has that place, or strings of lights wound round. They weigh nothing and are only for show. The
 * places are worked out from each part's shape, so parts made later have them too.
 */
/** tip: over the point of a nose cone. hatch: on the door of a crewed part. side: halfway up the front. */
const PLACES = ["tip", "hatch", "side"] as const;
type PlaceName = (typeof PLACES)[number];
interface Hung {
  plugin: string;
  needs: string[];
  model: string;
  at: PlaceName;
  on: string[] | null;
  size: number;
  lift: number;
  turn: number;
}
interface Lights {
  plugin: string;
  needs: string[];
  colors: string[];
  on: string[];
}
const HUNG: Hung[] = [];
const LIGHTS: Lights[] = [];
/** Where lights go if a file doesn't say. */
const LIT = ["tank", "solid", "adapter", "fairing"];

/** Read the files, after the models are in (preloadModels). */
export function loadDecor() {
  for (const f of pluginFiles<any>({
    ...import.meta.glob<any>("/plugins/*/decor/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("decor"),
  })) {
    const raw = f.value ?? {};
    const bad: string[] = [];
    for (const k of Object.keys(raw)) {
      if (
        ![
          "model",
          "at",
          "lights",
          "on",
          "size",
          "lift",
          "turn",
          "option",
        ].includes(k)
      ) {
        bad.push(`unknown field "${k}"`);
      }
    }
    if (raw.on !== undefined && (!Array.isArray(raw.on) || !raw.on.length)) {
      bad.push('"on" must be a list of part kinds or ids');
    } else {
      for (const w of raw.on ?? []) {
        if (!PARTS.some((d) => d.id === w || d.kind === w))
          bad.push(`"on": there is no part or kind "${w}"`);
      }
    }
    for (const k of ["size", "lift", "turn"]) {
      if (
        raw[k] !== undefined &&
        !(typeof raw[k] === "number" && Math.abs(raw[k]) <= 360)
      ) {
        bad.push(`"${k}" must be a number`);
      }
    }
    if (raw.size !== undefined && !(raw.size > 0))
      bad.push('"size" must be more than 0');
    if (raw.lights !== undefined) {
      if (
        !Array.isArray(raw.lights) ||
        !raw.lights.length ||
        raw.lights.length > 12 ||
        raw.lights.some((c: unknown) => !/^#[0-9a-f]{6}$/i.test(String(c)))
      ) {
        bad.push('"lights" must be 1 to 12 colors like #ff3b30');
      }
    } else {
      if (!PLACES.includes(raw.at))
        bad.push(`"at" must be one of: ${PLACES.join(", ")}`);
      if (typeof raw.model !== "string" || !modelOf(f.plugin, raw.model)) {
        bad.push(`"model": there is no model "${raw.model}"`);
      }
    }
    if (bad.length) {
      notLoaded(f.path, bad.join("; "));
      continue;
    }
    // Every one is kept, whatever is on now: the switches it names are asked about when a part is drawn (and again when one changes).
    const needs = [raw.option ?? []].flat().map(String);
    if (raw.lights)
      LIGHTS.push({
        plugin: f.plugin,
        needs,
        colors: raw.lights,
        on: raw.on ?? LIT,
      });
    else {
      HUNG.push({
        plugin: f.plugin,
        needs,
        model: raw.model,
        at: raw.at,
        on: raw.on ?? null,
        size: raw.size ?? (raw.at === "tip" ? 1 : 0.6),
        lift: raw.lift ?? 0,
        turn: ((raw.turn ?? 0) * Math.PI) / 180,
      });
    }
  }
}
/** Is every switch a decoration names on, right now? */
const wanted = (x: { plugin: string; needs: string[] }) =>
  inWorld(x.plugin) && x.needs.every((o) => optionOn(x.plugin, o));
/** Decorated parts, weakly: when a switch changes each is dressed again (what is hung shows or hides, the lights are wound anew). */
const dressed = new Set<WeakRef<THREE.Object3D>>();
const redo = new WeakMap<THREE.Object3D, () => void>();
const track = (g: THREE.Object3D, again: () => void) => {
  redo.set(g, again);
  dressed.add(new WeakRef(g));
  if (dressed.size > most) {
    for (const r of dressed) if (!r.deref()) dressed.delete(r);
    most = Math.max(500, dressed.size * 2);
  }
};
let most = 500; // then those that are gone are cleared out
onSwitches(() => {
  for (const r of dressed) {
    const g = r.deref();
    const again = g && redo.get(g);
    if (again) again();
    else dressed.delete(r);
  }
});
const has = (on: string[] | null, d: PartDef) =>
  !on || on.includes(usual(d)) || on.includes(d.kind);

/** A nose cone's radius at t of its height (partshapes.ts). */
const noseR = (d: PartDef, t: number) => d.rBot * (1 - t ** 1.6) ** 0.6;
/**
 * A standard place on a part: the matrix that puts a model there. At a tip models stand upright, and size 1 fits one a
 * meter in radius round the cone; elsewhere they are made like side parts (+X out of the wall, from their own height 0
 * up) and size is how high they are, in meters.
 */
function place(d: PartDef, h: Hung, box: THREE.Box3): THREE.Matrix4 | null {
  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  if (h.at === "tip") {
    if (d.kind !== "nose") return null;
    const t = 0.58;
    const k = noseR(d, t) * h.size;
    return new THREE.Matrix4().compose(
      at.set(0, d.h * t + h.lift * k, 0),
      q.setFromAxisAngle(up, h.turn),
      new THREE.Vector3(k, k, k),
    );
  }
  let lean: number;
  let y: number;
  let r: number;
  if (h.at === "hatch") {
    if (!d.crew || d.crew.sit || d.inflates) return null;
    const cone = CAPSULES[d.id] ? (d.rBot - d.rTop) / d.h : 0;
    y = d.crew.hatch[1];
    r = Math.abs(d.crew.hatch[2]);
    lean = Math.atan(cone);
  } else {
    if (!(d.top && d.bottom) && d.kind !== "solid") return null;
    y = d.h / 2;
    r = (d.rTop + d.rBot) / 2;
    lean = Math.atan((d.rBot - d.rTop) / d.h);
  }
  const size = box.getSize(new THREE.Vector3());
  const k = h.size / size.y;
  // +X to the front (−Z), leaning back with the wall; its back on the wall, its middle at that height.
  q.setFromAxisAngle(up, Math.PI / 2)
    .multiply(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), lean),
    )
    .multiply(
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        h.turn,
      ),
    );
  const mid = box.getCenter(new THREE.Vector3());
  const off = new THREE.Vector3(-box.min.x + h.lift, -mid.y, -mid.z)
    .multiplyScalar(k)
    .applyQuaternion(q);
  return new THREE.Matrix4().compose(
    at.set(0, y, -r).add(off),
    q,
    new THREE.Vector3(k, k, k),
  );
}

/** How fast the bulbs twinkle (rad/s) and how much. */
const pace = uniform(2.6);
const depth = uniform(0.45);
/** Slow and soft in the builder, which then needs few frames for it. */
export function calmLights(on: boolean) {
  pace.value = on ? 1 : 2.6;
  depth.value = on ? 0.25 : 0.45;
}
/** Two sets of bulbs, every other one, that twinkle in turn. */
let bulbs: THREE.Material[] | null = null;
const bulbMats = () =>
  (bulbs ??= [0, 1].map((i) => {
    const m = new THREE.MeshBasicNodeMaterial({ name: "bulbs" });
    m.colorNode = vertexColor().mul(
      float(0.95).add(sin(time.mul(pace).add(uniform(i * Math.PI))).mul(depth)),
    );
    return m;
  }));
/** There are lights on it that twinkle. */
export function twinkles(g: THREE.Object3D): boolean {
  const m = (g as THREE.Mesh).material as THREE.Material | undefined;
  return (!!m && !!bulbs?.includes(m)) || g.children.some(twinkles);
}
const strings = new Map<string, THREE.BufferGeometry[]>();
/** Bulbs wound round something h high whose radius at height y is r(y). side: only those on that side (±1: x), for half a shell. */
function stringOf(
  key: string,
  colors: string[],
  h: number,
  r: (y: number) => number,
  side = 0,
) {
  let s = strings.get(key);
  if (s) return s;
  const R = r(h / 2);
  const turns = Math.max(2, Math.round(h / Math.max(1.4, R * 1.1)));
  const n = Math.min(160, Math.round((turns * 2 * Math.PI * R) / 0.75));
  const size = Math.min(0.1, 0.045 + R * 0.03);
  const bulb = new THREE.OctahedronGeometry(size, 1).attributes.position;
  const c = new THREE.Color();
  s = [0, 1].map((half) => {
    const pos: number[] = [];
    const col: number[] = [];
    for (let i = half; i < n; i += 2) {
      const f = (i + 0.5) / n;
      const a = f * turns * Math.PI * 2;
      const y = h * (0.06 + 0.8 * f);
      const out = r(y) + size * 0.7;
      const x = Math.cos(a) * out;
      const z = Math.sin(a) * out;
      if (side && Math.sign(x) !== side) continue;
      c.set(colors[i % colors.length]);
      for (let k = 0; k < bulb.count; k++) {
        pos.push(x + bulb.getX(k), y + bulb.getY(k) * 1.3, z + bulb.getZ(k));
        col.push(c.r, c.g, c.b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(
        pos.map(() => 0.577),
        3,
      ),
    );
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return g;
  });
  strings.set(key, s);
  return s;
}
const lightsOn = (d: PartDef) =>
  LIGHTS.filter((l) => has(l.on, d) && wanted(l)).flatMap((l) => l.colors);

/** Dress a freshly built part. */
export function decorate(g: THREE.Object3D, d: PartDef) {
  const holds: { hold: THREE.Object3D; h: Hung; on: THREE.Object3D }[] = [];
  for (const h of HUNG) {
    if (!has(h.on, d)) continue;
    const m = modelOf(h.plugin, h.model)!;
    const at = place(d, h, new THREE.Box3().setFromObject(m));
    if (!at) continue;
    const hold = new THREE.Group(); // (the model may have a placing of its own)
    // On a door that swings (hatchSwing.ts) it swings along.
    const door =
      h.at === "hatch"
        ? (g.getObjectByName("hatch") ?? g.getObjectByName("roof"))
        : undefined;
    const from = new THREE.Matrix4();
    for (let o = door; o && o !== g; o = o.parent ?? undefined) {
      o.updateMatrix();
      from.premultiply(o.matrix);
    }
    at.premultiply(from.invert());
    hold.applyMatrix4(at);
    hold.add(m);
    holds.push({ hold, h, on: door ?? g });
  }
  const wound =
    d.h > 1 && Math.min(d.rTop, d.rBot) > 0.3 && d.kind !== "fairing";
  let bulbsOn: THREE.Object3D[] = [];
  const dress = () => {
    for (const { hold, h, on } of holds) {
      if (wanted(h)) on.add(hold);
      else on.remove(hold); // not hidden: it would still be hit and measured
    }
    bulbsOn.forEach((b) => g.remove(b));
    const colors = wound ? lightsOn(d) : [];
    bulbsOn = colors.length
      ? stringOf(
          `${d.id} ${colors.join()}`,
          colors,
          d.h,
          (y) => d.rBot + (d.rTop - d.rBot) * (y / d.h),
        ).map((s, i) => new THREE.Mesh(s, bulbMats()[i]))
      : [];
    for (const b of bulbsOn) g.add(b);
  };
  dress();
  if (holds.length || (wound && LIGHTS.length)) track(g, dress);
}
/** Lights on a fairing's two halves (first +X, then −X): each half keeps its own when they part. */
export function decorateShell(
  halves: THREE.Object3D[],
  d: PartDef,
  h: number,
  r: (y: number) => number,
) {
  halves.forEach((m, k) => {
    let bulbsOn: THREE.Object3D[] = [];
    const dress = () => {
      bulbsOn.forEach((b) => m.remove(b));
      const colors = lightsOn(d);
      bulbsOn = colors.length
        ? stringOf(
            `${d.id} ${h.toFixed(2)} ${r(h / 2).toFixed(2)} ${k} ${colors.join()}`,
            colors,
            h,
            r,
            k ? -1 : 1,
          ).map((s, i) => new THREE.Mesh(s, bulbMats()[i]))
        : [];
      for (const b of bulbsOn) m.add(b);
    };
    dress();
    if (LIGHTS.length) track(m, dress);
  });
}
