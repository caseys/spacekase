import { kids, nums, val, type Node } from "../cfg.ts";

/** A world a pack describes: its Body block, and where it was. */
export interface Planet {
  /** As the pack names it. */ name: string;
  node: Node;
  /** The cfg file. */ path: string;
  /** It is all air (measure.ts says so, by its size as the pack has it). */ gas?: boolean;
  /** The names of the blocks it stands in, with their conditions (when.ts). */ when: string[];
}

const isKopernicus = (n: Node) =>
  /^[@%+!-]?Kopernicus(?![A-Za-z])/.test(n.name);
/** A new world: Body, also with ModuleManager's conditions after it (Body:NEEDS[…]). */
const isBody = (n: Node) => /^Body(?::|$)/.test(n.name);
/** A change to a world that is there: @Body[Name], %Body[Name]. */
const PATCH = /^[@%]Body\[([^\]]+)\]/;

/** A change to a world by name. */
export interface Patch {
  target: string;
  node: Node;
  when: string[];
}
/**
 * The new worlds in one cfg file, and its changes to worlds that are there already (KSP's own, or the pack's).
 * A change to Jool doesn't change Magnus: it is left out. Others are made by Worlds.settle.
 */
export function findPlanets(root: Node, path: string) {
  const planets: Planet[] = [];
  const patches: Patch[] = [];
  let others = 0;
  for (const k of root.nodes.filter(isKopernicus))
    for (const b of k.nodes) {
      const when = [k.name, b.name];
      const patch = PATCH.exec(b.name);
      if (patch) patches.push({ target: patch[1].trim(), node: b, when });
      else if (/^[@%+!-]Body\b/.test(b.name)) others++;
      else if (isBody(b) && val(b, "name"))
        planets.push({ name: val(b, "name")!.trim(), node: b, path, when });
    }
  return { planets, patches, others };
}

/** A block by name, with or without ModuleManager's mark. */
export const block = (n: Node | undefined, name: string): Node | undefined =>
  kids(n, name)[0] ?? n?.nodes.find((c) => c.name === `%${name}`);
/** The first of these keys that has a number. */
export const first = (n: Node | undefined, ...keys: string[]) => {
  for (const k of keys) {
    const v = nums(val(n, k))[0];
    if (Number.isFinite(v)) return v;
  }
  return undefined;
};
export const yes = (n: Node | undefined, key: string) =>
  /^true$/i.test(val(n, key) ?? "");
export const no = (n: Node | undefined, key: string) =>
  /^false$/i.test(val(n, key) ?? "");

/** Why a world can't come over: said to the player. */
export class Refused extends Error {}
