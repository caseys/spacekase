import { kids, nums, val, type Node } from "./cfg.ts";
import { OURS_FIRST, STOCK_PARTS, squash } from "./stockParts.ts";
import { PART, partDef } from "../vessel/catalog";
import { add, lockerOf, packsOf, type Item } from "../vessel/inventory";
import { powerOf } from "../vessel/power";

/**
 * What a person wears in KSP is a part there, and may lie in a locker of a ship's file. Here a person's own things are
 * the game's (src/crew): these are the places to say which of KSP's names are which
 * (KSP's name, lower case: ours). Until a name is mapped, it is told in the report as not read.
 */
export const PERSONAL: Record<string, string | null> = {
  evaparachute: "own.chute",
  evajetpack: "own.jet",
  evarepairkit: "kit.repair",
};

/** KSP's name of a part in a list of stored ones: `partName`, or the name of the part written out inside it. */
const nameOf = (s: Node) => {
  const inside = kids(s, "PART")[0];
  const raw = val(s, "partName") ?? val(inside, "name") ?? val(inside, "part");
  return (raw ?? "")
    .trim()
    .split(/[,\s]/)[0]
    .replace(/_\d{4,}$/, "");
};
const idFor = (name: string) =>
  `ksp.${name.replace(/[^\w.-]/g, "").slice(0, 70)}`;

/** What lies in the lockers of a part, and in lockers that lie in there; KIS has its own word for a thing. */
const thingsIn = (block: Node, deep = 0): Node[] =>
  kids(block, "MODULE")
    .filter((m) =>
      /^Module(Inventory(Part)?|KISInventory)$/.test(val(m, "name") ?? ""),
    )
    .flatMap((m) => [
      ...kids(m, "STOREDPARTS").flatMap((s) => kids(s, "STOREDPART")),
      ...kids(m, "ITEM"),
    ])
    .flatMap((s) => [
      s,
      ...(deep < 3
        ? kids(s, "PART").flatMap((p) => thingsIn(p, deep + 1))
        : []),
    ]);
/**
 * What a thing by itself keeps (vessel/items.ts): how much charge it has, and a parachute that was
 * opened. told: what else was in it, which nothing in a locker keeps here.
 */
function keptOf(s: Node, id: string, told: (t: string) => void): Item["kept"] {
  const p = kids(s, "PART")[0];
  if (!p) return undefined;
  const room = powerOf(partDef(id))?.store ?? 0;
  let charge: number | undefined;
  for (const r of kids(p, "RESOURCE")) {
    const [now, most] = ["amount", "maxAmount"].map((k) => nums(val(r, k))[0]);
    const name = val(r, "name") ?? "";
    if (!(most > 0)) continue;
    if (name === "ElectricCharge" && room)
      charge = Math.round((room * now) / most);
    else if (now < most)
      told(`${name} in it is as it comes from the shop, not ${now}`);
  }
  const canopy = kids(p, "MODULE").map((m) => val(m, "persistentState") ?? "");
  const used = canopy.some((x) => x === "CUT" || x.endsWith("DEPLOYED"));
  return !charge && !used
    ? undefined
    : { ...(charge && { charge }), ...(used && { used }) };
}

/**
 * The things a .craft file has in the locker of one part (`STOREDPARTS` of its inventory module), as a list for it.
 * ours: our part for a name of KSP's, or undefined. One we don't have stays in the list as an unknown thing; one that is
 * a person's own is left for them. notes: what didn't come over, one line each.
 */
export function storedOf(
  block: Node,
  part: string,
  mods: Map<string, string>,
  notes: string[],
): Item[] {
  const ours = (name: string) => {
    const key = squash(name);
    const m = OURS_FIRST.test(key) ? undefined : mods.get(key);
    const s = STOCK_PARTS.get(key);
    return m ?? (s && PART.has(s) ? s : undefined);
  };
  const out = { items: [] as Item[], notes: [] as string[] };
  const lock = lockerOf(part);
  const stored = thingsIn(block).slice(0, 200);
  if (stored.length && !lock) {
    notes.push(
      `${partDef(part).name}: things stored in it were left out, its part here has no locker`,
    );
    return [];
  }
  for (const s of stored) {
    const name = nameOf(s);
    const n = Math.max(
      1,
      Math.min(1000, Math.floor(nums(val(s, "quantity"))[0] || 1)),
    );
    if (!name) continue;
    const key = name.toLowerCase();
    const own = Object.hasOwn(PERSONAL, key) ? PERSONAL[key] : undefined;
    if (own === null) {
      out.notes.push(`${name} ×${n}: a person's own here, not read yet`);
      continue;
    }
    const id = own ?? ours(name);
    if (id && lock && packsOf(id)) {
      const kept =
        n === 1 && !own
          ? keptOf(s, id, (t) => out.notes.push(`${name}: ${t}`))
          : undefined;
      const r = add(lock, out.items, id, n, kept);
      out.items = r.items;
      if (r.added < n)
        out.notes.push(`${name}: ${n - r.added} didn't fit and were left out`);
    } else if (out.items.length < 64) {
      out.items.push({ id: idFor(name), n });
      out.notes.push(
        id
          ? `${name} ×${n}: can't be packed here, kept as an unknown thing`
          : `${name} ×${n}: not here, kept as an unknown thing`,
      );
    }
  }
  notes.push(...out.notes.map((t) => `${partDef(part).name}: ${t}`));
  return out.items;
}
