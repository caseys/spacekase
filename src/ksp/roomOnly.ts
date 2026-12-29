import { Vector3 } from "three/webgpu";
import { val, type Node } from "./cfg.ts";
import type { Converted, Source } from "./convert.ts";
import { bringInside } from "./interior.ts";
import { standIn } from "./restyle.ts";

/**
 * A mod that only gives one of KSP's own parts another inside: our part that stands in for it, as it is, with that inside.
 * KSP stands a part's inside by the part's middle, so it stands by ours.
 */
export async function convertRoomOnly(
  node: Node,
  name: string,
  key: string,
  src: Source,
  convert: (n: Node) => Promise<Converted>,
): Promise<Converted> {
  const part = await standIn(name);
  if (!part) throw new Error("None of our parts stands in for it");
  const it: Converted = {
    id: key,
    part: { ...part, origin: { at: [0, part.h / 2, 0], turn: [0, 0, 0, 1] } },
    model: new Uint8Array(),
    notes: [],
    lost: [],
    needs: [],
    span: [new Vector3(), new Vector3()],
    where: () => undefined,
  };
  delete it.part.id;
  const title = val(node, "title");
  if (title) it.part.name = title;
  await bringInside(it, node, src, convert);
  if (!it.inside) throw new Error("Its inside isn't in this zip");
  delete it.part.origin;
  const seats = it.part.inside.seats?.length;
  if (seats) it.part.crew = { ...part.crew, seats };
  return it;
}
