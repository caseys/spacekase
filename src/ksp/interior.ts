import { Matrix4, Quaternion, Vector3 } from "three/webgpu";
import { Euler } from "three/webgpu";
import { kids, nums, val, vals, type Node } from "./cfg.ts";
import type { Converted, Source } from "./convert.ts";
import { instrumentsOf } from "./instruments.ts";

/**
 * What a KSP part is like inside: its INTERNAL is a room of its own, with props (switches, dials, seats) put about in it. It
 * is converted as if it were a part, and stood where KSP draws it in the part it belongs to.
 */
export interface Inside {
  /** Where the model stands in the part's axes, and how. */
  at: number[];
  turn: number[];
  /** The room in it: how far one can go from the part's axis, and from where to where along it, m. */
  r: number;
  low: number;
  high: number;
  /** Where its crew sit (their hips), the pilot first, and which way is up and ahead for them. */
  seats?: { at: number[]; up: number[]; face: number[] }[];
  /** It has instruments of its own (render/instruments.ts), so ours stay out. */ live?: true;
}
const round = (v: number, d = 4) => Number(v.toFixed(d)) || 0;
/** KSP draws every inside lying on its back: its "up" to the part's back, its front to the part's nose. In our axes. */
const LIES = new Quaternion(0, -Math.SQRT1_2, Math.SQRT1_2, 0);
/** What only says where KSP's own outline of a cabin is to be cut away. */
const MASK = /\/OverlayMasks\//i;

const bare = (
  name: string,
  values: [string, string][],
  nodes: Node[] = [],
): Node => ({
  name,
  values,
  nodes,
});
/** A turn as a file has it: four numbers, or degrees round z, x and y in that order. */
function lie(s: string | undefined) {
  const v = nums(s);
  const r = Math.PI / 180;
  return v.length === 4
    ? new Quaternion(v[0], v[1], v[2], v[3])
    : v.length === 3
      ? new Quaternion().setFromEuler(
          new Euler(v[0] * r, v[1] * r, v[2] * r, "YXZ"),
        )
      : new Quaternion();
}
const three = (s: string | undefined, or: number) => {
  const v = nums(s);
  return v.length === 3 ? new Vector3(...v) : new Vector3(or, or, or);
};
/** A model in a prop, stood where the prop is. */
function placed(m: Node, p: Node, i: number): Node {
  const turn = lie(val(p, "rotation"));
  const size = three(val(p, "scale"), 1);
  const at = three(val(m, "position"), 0)
    .multiply(size)
    .applyQuaternion(turn)
    .add(three(val(p, "position"), 0));
  const both = turn.multiply(lie(val(m, "rotation")));
  return bare("MODEL", [
    ["model", val(m, "model") ?? ""],
    ...vals(m, "texture").map((t): [string, string] => ["texture", t]),
    ["position", at.toArray().join()],
    ["rotation", both.toArray().join()],
    [
      "scale",
      size
        .multiply(three(val(m, "scale"), 1))
        .toArray()
        .join(),
    ],
    ["prop", `prop ${i}`],
  ]);
}
/** The room with its props, as one part. null: nothing in it has a model. */
async function asPart(room: Node, src: Source, strings: string[]) {
  const props = src.props ?? new Map<string, Node>();
  const models = kids(room, "MODEL").filter(
    (m) => !MASK.test(val(m, "model") ?? ""),
  );
  if (!models.length) return null;
  const paths = (n: Node | undefined) =>
    kids(n, "MODEL").map((m) => val(m, "model") ?? "");
  const things = [{ node: room, models: paths(room) }];
  for (const p of kids(room, "PROP")) {
    const called = (val(p, "name") ?? "").toLowerCase();
    if (called.startsWith("navball")) continue; // it stands out, and stands still: the game's own does its work
    const it = props.get(called);
    if (!it) continue;
    for (const m of kids(it, "MODEL")) models.push(placed(m, p, things.length));
    things.push({ node: it, models: paths(it) });
  }
  const fitted = await instrumentsOf(things, src.rpm ?? [], strings, src);
  const part = bare(
    "PART",
    [
      ["name", `${val(room, "name") ?? "room"}`],
      ["rescaleFactor", "1"],
      ["attachRules", "1,0,1,1,0"],
      ["inside", "1"],
      ...[...(fitted?.pieces ?? [])].map((p): [string, string] => ["piece", p]),
      ...(fitted
        ? [["live", JSON.stringify(fitted.live)] as [string, string]]
        : []),
    ],
    models,
  );
  return { part, fitted };
}

/** The inside of a part, if it has one and the pack has it. was: how the part itself was turned to our axes. */
async function insideOf(
  part: Node,
  was: { at: number[]; turn: number[] },
  src: Source,
  convert: (n: Node) => Promise<Converted>,
): Promise<{ model: Uint8Array; inside: Inside; notes: string[] } | null> {
  const name = val(kids(part, "INTERNAL")[0], "name")?.toLowerCase();
  const room = name && src.rooms?.get(name);
  const computer = kids(part, "MODULE").find(
    (m) => val(m, "name") === "RasterPropMonitorComputer",
  );
  const strings = (val(computer, "storedStrings") ?? "").split("|");
  const made = room && (await asPart(room, src, strings));
  if (!made) return null;
  const { part: fake, fitted } = made;
  const { part: own, model, span, where } = await convert(fake);
  const one = new Vector3(1, 1, 1);
  const of = (o: { at: number[]; turn: number[] }) =>
    new Matrix4().compose(new Vector3(...o.at), new Quaternion(...o.turn), one);
  const m = of(was)
    .multiply(new Matrix4().makeRotationFromQuaternion(LIES))
    .multiply(of(own.origin).invert());
  const lo = new Vector3(Infinity, Infinity, Infinity);
  const hi = lo.clone().negate();
  for (let i = 0; i < 8; i++) {
    const v = new Vector3(
      span[i & 1].x,
      span[(i >> 1) & 1].y,
      span[i >> 2].z,
    ).applyMatrix4(m);
    lo.min(v);
    hi.max(v);
  }
  const named = kids(room, "MODULE")
    .filter((s) => val(s, "name") === "InternalSeat")
    .flatMap((s) => where(val(s, "seatTransformName") ?? "") ?? []);
  const seats = named.map((s) => {
    const its = m.clone().multiply(s);
    const way = (x: number, y: number, z: number) =>
      new Vector3(x, y, z)
        .transformDirection(its)
        .toArray()
        .map((v) => round(v, 3));
    return {
      at: new Vector3()
        .setFromMatrixPosition(its)
        .toArray()
        .map((v) => round(v)),
      up: way(0, 1, 0),
      face: way(0, 0, 1),
    };
  });
  const at = new Vector3();
  const q = new Quaternion();
  m.decompose(at, q, new Vector3());
  return {
    model,
    notes: fitted?.notes ?? [],
    inside: {
      ...(fitted ? { live: true as const } : {}),
      at: at.toArray().map((x) => round(x)),
      turn: q.toArray().map((x) => round(x, 6)),
      // corners of a round room are outside it
      // and one that isn't in the middle of its part has room on one side only
      r: round(
        Math.max(
          0.35,
          Math.min(hi.x, -lo.x, hi.z, -lo.z),
          0.15 * (hi.x - lo.x + hi.z - lo.z),
        ),
      ),
      low: round(lo.y),
      high: round(hi.y),
      ...(seats.length ? { seats } : {}),
    },
  };
}
/** Gives a part its inside, if there is one. */
export async function bringInside(
  it: Converted,
  part: Node | undefined,
  src: Source,
  convert: (n: Node) => Promise<Converted>,
) {
  if (!part) return;
  try {
    const room = await insideOf(part, it.part.origin, src, convert);
    if (!room) return;
    it.inside = room.model;
    it.part.inside = { model: `${it.id}.in.glb`, ...room.inside };
    it.notes.push(...room.notes);
  } catch (e) {
    it.notes.push(`Its inside is left out: ${(e as Error).message}`);
  }
}
