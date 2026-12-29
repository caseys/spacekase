import { Vector3, type Matrix4 } from "three/webgpu";
import { val, vals, type Node } from "./cfg.ts";
import { slug, type Switch } from "./switches.ts";

const round = (v: number, d = 4) => Number(v.toFixed(d)) || 0;
/** A wheel's radius, from what its file says (KSP's radius, as the game scales it) or, when it doesn't (a Firespitter wheel is its collider), half the longer of the height and depth of the wheel's own points. */
export function wheelRadius(
  said: number | undefined,
  rescale: number,
  pts: readonly Vector3[],
) {
  if (said !== undefined && Number.isFinite(said)) return said * rescale;
  if (!pts.length) return 0.3 * rescale;
  const [y0, y1, z0, z1] = pts.reduce(
    (a, v) => [
      Math.min(a[0], v.y),
      Math.max(a[1], v.y),
      Math.min(a[2], v.z),
      Math.max(a[3], v.z),
    ],
    [Infinity, -Infinity, Infinity, -Infinity],
  );
  return Math.max(y1 - y0, z1 - z0) / 2;
}
export interface Point {
  at: number[];
  dir: number[];
  size?: number;
}
/** Takes out the points that only other versions have, and calls the one at each end by its usual name ("top01" is the top of a tank whose versions are not equally long). face: a docking port's, its top here whatever it is called. */
export function settle(
  nodes: Map<string, Vector3>,
  looks: Map<string, { dir: Vector3; size?: number }>,
  switches: readonly Switch[],
  picks: readonly number[],
  face?: string,
) {
  for (const [k, x] of switches.entries()) {
    const has = new Set(vals(x.options[picks[k]].node, "node"));
    for (const o of x.options)
      for (const n of vals(o.node, "node"))
        if (!has.has(n)) {
          nodes.delete(n);
          looks.delete(n);
        }
  }
  const renamed = new Map<string, string>(); // KSP's name -> the one it has now
  const rename = (n: string, to: string) => {
    const at = nodes.get(n);
    const look = looks.get(n);
    if (!at) return;
    renamed.set(n, to);
    nodes.delete(n);
    looks.delete(n);
    nodes.set(to, at);
    if (look) looks.set(to, look);
  };
  if (face && !nodes.has("top")) rename(face, "top");
  for (const [end, up] of [
    ["top", 1],
    ["bottom", -1],
  ] as const) {
    if (nodes.has(end)) continue;
    const all = [...nodes].filter(
      ([n, at]) =>
        n.toLowerCase().startsWith(end) &&
        Math.hypot(at.x, at.z) < 0.01 &&
        (looks.get(n)?.dir.y ?? 0) * up > 0.99,
    );
    if (all.length !== 1) continue;
    rename(all[0][0], end);
  }
  return renamed;
}
/**
 * The points of a part's own, up, down, sideways or slanting, turned with the part. used: those that are its top and bottom
 * here. A part that goes on the side of others lies on its back, so what was its top and bottom are points like the rest.
 */
export function pointsOf(
  nodes: ReadonlyMap<string, Vector3>,
  looks: ReadonlyMap<string, { dir: Vector3; size?: number }>,
  turn: Matrix4,
  used: { top: boolean; bottom: boolean },
  note: (s: string) => void,
  names?: Map<string, string>, // filled: each point's name in the part file, by its name in KSP's
): Record<string, Point> {
  const own: Record<string, Point> = {};
  const taken = new Set(["top", "bottom", "surface"]);
  for (const [k, v] of nodes) {
    const end = k === "top" || k === "bottom";
    if (end && used[k]) {
      names?.set(k, k);
      continue;
    }
    const dir = (
      looks.get(k)?.dir.clone() ??
      (end ? new Vector3(0, k === "top" ? 1 : -1, 0) : undefined)
    )
      ?.transformDirection(turn)
      .normalize();
    if (!dir) {
      note(`Its attachment point "${k}" is left out: it has no direction`);
      continue;
    }
    const called = end ? `stack-${k}` : k.replace(/[^\w-]+/g, "-");
    const size = looks.get(k)?.size;
    const name = slug(called, taken).slice(0, 40);
    names?.set(k, name);
    own[name] = {
      at: v
        .clone()
        .applyMatrix4(turn)
        .toArray()
        .map((x) => round(x)),
      dir: dir.toArray().map((x) => round(x, 3)),
      ...(size ? { size: round(size) } : {}),
    };
  }
  return own;
}

/**
 * A KSP part's docking points, by our names: each ModuleDockingNode docks by the point it names (referenceAttachNode), its top
 * or bottom or a point of its own. A hub with a port on each side lists them all; a plain port, only its docking face.
 */
export function portsFor(
  docks: Node[],
  renamed: ReadonlyMap<string, string>,
  names: ReadonlyMap<string, string>,
) {
  const all = docks.flatMap((m) => {
    const r = val(m, "referenceAttachNode");
    const to = r && names.get(renamed.get(r) ?? r);
    return to ? [to] : [];
  });
  // A port of one of KSP's standard sizes is one of ours (vessel/parts/dock.*.json), whatever the part measures: so it takes ours, and any mod's of that size.
  const size = docks
    .flatMap((m) => (val(m, "nodeType") ?? "").split(/[\s,]+/))
    .map((t) => PORTS[t])
    .find((x) => x);
  return {
    ...(all.length && { ports: [...new Set(all)] }),
    ...(size && { portSize: size }),
  };
}
/**
 * The faces of docking ports that name no attach point, but a piece of the model that looks out of the face: the point of the part
 * that is there already, or one of its own. place: where a piece of that name is, and which way it looks. p: the part, changed.
 */
export function facesFor(
  p: Record<string, any>,
  docks: Node[],
  place: (piece: string) => { at: Vector3; dir: Vector3 } | undefined,
) {
  for (const m of docks) {
    const piece = val(m, "nodeTransformName");
    const face = !val(m, "referenceAttachNode") && piece && place(piece);
    // (a piece squashed flat looks nowhere)
    if (!face || !(face.dir.length() > 0.5) || !(face.at.length() >= 0))
      continue;
    const there: [string, number[], number[]][] = [
      ...(p.top ? [["top", [0, p.h, 0], [0, 1, 0]] as any] : []),
      ...(p.bottom ? [["bottom", [0, 0, 0], [0, -1, 0]] as any] : []),
      ...Object.entries<Point>(p.nodes ?? {}).map(([k, x]) => [k, x.at, x.dir]),
    ];
    const near = Math.max(0.1, p.rTop / 2);
    let name = there.find(
      ([, at, dir]) =>
        new Vector3(...at).distanceTo(face.at) < near &&
        new Vector3(...dir).dot(face.dir) > 0.9,
    )?.[0];
    if (!name) {
      if (there.length >= MOST_FACES) continue;
      name = slug("dock", new Set(["surface", ...there.map(([k]) => k)]));
      p.nodes = {
        ...p.nodes,
        [name]: {
          at: face.at.toArray().map((x) => round(x)),
          dir: face.dir.toArray().map((x) => round(x, 3)),
        },
      };
    }
    p.ports = [...new Set([...(p.ports ?? []), name])];
  }
}
/** The most points a part has that is given one more. */
const MOST_FACES = 30;
const PORTS: Record<string, number> = { size0: 0.36, size1: 0.6, size2: 1.2 };
