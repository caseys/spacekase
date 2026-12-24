import { Matrix4, Vector3 } from "three/webgpu";
import type { Flame } from "../vessel/flames.ts";
import { val, type Node } from "./cfg.ts";
import { flamesOf } from "./flames.ts";

type V = [number, number, number];
interface Point {
  hidden?: boolean;
  o: { name?: string };
  world: Matrix4;
}
const round = (v: number) => +v.toFixed(3) || 0;
/** KSP's thrusters blow along the Y (or Z) of the point they are at; ours along -Y. */
export const ALONG_Y = new Matrix4().makeRotationX(Math.PI);
const ALONG_Z = new Matrix4().makeRotationX(Math.PI / 2);
/** Where a part's thrusters are and which way each pushes it, and the flames of one, if it brings some. undefined: they aren't there. */
export function jetsOf(
  m: Node,
  modules: Node[],
  every: (f: (o: Point) => void) => void,
  turn: Matrix4,
  templates: ReadonlyMap<string, Node> | undefined,
): { dirs: V[]; at: V[]; flames?: Flame[] } | undefined {
  const z = /true/i.test(val(m, "useZaxis") ?? "");
  const name = val(m, "thrusterTransformName") ?? "RCSthruster";
  const dirs: V[] = [];
  const at: V[] = [];
  every((o) => {
    if (o.hidden || o.o.name !== name || dirs.length >= 64) return;
    const here = turn.clone().multiply(o.world);
    // The jet goes along its Y (or Z), so it pushes the other way.
    const d = new Vector3(0, z ? 0 : 1, z ? 1 : 0)
      .transformDirection(here)
      .negate();
    dirs.push(d.toArray().map(round) as V);
    at.push(
      new Vector3().setFromMatrixPosition(here).toArray().map(round) as V,
    );
  });
  if (!dirs.length) return undefined;
  const { flames } = flamesOf(
    { name: "MODULE", values: [], nodes: [] },
    [],
    modules,
    templates,
    () => [z ? ALONG_Z : ALONG_Y],
    turn.getMaxScaleOnAxis(),
    true,
  );
  return { dirs, at, ...(flames ? { flames } : {}) };
}
