import { partDef } from "../vessel/catalog";
import { letsThrough } from "../vessel/feed";
import { kids, val, type Node } from "./cfg";

const MOST = 200;
/** Held, but not what our tanks drain: a lock or an order on these changes nothing here. */
const NOT_FUEL = /^(ElectricCharge|IntakeAir|IntakeAtm|Ablator|SolidFuel)$/;
interface Laid {
  part: string;
  feeds?: boolean;
  valve?: true;
  pri?: number;
  lock?: true;
}
const PRI_MAX = 9;
const on = (s: string | undefined) => /^true$/i.test((s ?? "").trim());
const off = (s: string | undefined) => /^false$/i.test((s ?? "").trim());
/**
 * KSP's fuel routing, as ours has it: a decoupler that lets fuel through (vessel/feed.ts). It is switched on where the part's own
 * crossfeed is on (ModuleToggleCrossfeed: `crossfeedStatus = True`; a docking port's ModuleDockingNode: `crossfeed = True`), and where a fuel line (a pipe from the part it is fixed to,
 * to the one it reaches) leads from what hangs on a decoupler to the rest of the ship. Returns what is not kept, for the player.
 * here: what each part is, by the number in KSP's name for it, its PART block and name, and what it hangs on.
 */
export function layFuelLines(
  blocks: Node[],
  here: ReadonlyMap<string, { p: Laid; up?: string; b?: Node; name?: string }>,
): string[] {
  const up = (n: string | undefined) => {
    const out: Laid[] = [];
    for (let x = here.get(n ?? ""); x && out.length <= here.size;) {
      out.push(x.p);
      x = x.up === undefined ? undefined : here.get(x.up);
    }
    return out;
  };
  const number = (s: string | undefined) => /(\d+)\s*$/.exec(s ?? "")?.[1];
  const lines = blocks
    .filter((b) =>
      /^fuelline(_|\d|$)/.test((val(b, "part") ?? "").toLowerCase()),
    )
    .slice(0, MOST);
  let left = 0;
  for (const b of lines) {
    const from = up(number(val(b, "srfN")?.split(",")[1]));
    const there = up(number(val(kids(b, "PARTDATA")[0], "tgt")));
    if (!from.length || !there.length || from.at(-1) !== there.at(-1)) {
      left++; // not of one piece
      continue;
    }
    for (const p of from) {
      if (there.includes(p)) break; // (within one stage piece the tanks share already)
      if (letsThrough(partDef(p.part))) {
        p.feeds = true; // the nearest decoupler only: the line pipes what hangs on it, not all below
        break;
      }
    }
  }
  const some: string[] = [];
  for (const { p, b, name } of here.values()) {
    if (!b || !name) continue;
    if (
      letsThrough(partDef(p.part)) &&
      kids(b, "MODULE").some(
        (m) =>
          (val(m, "name") === "ModuleToggleCrossfeed" &&
            on(val(m, "crossfeedStatus"))) ||
          (val(m, "name") === "ModuleDockingNode" && on(val(m, "crossfeed"))),
      )
    )
      p.feeds = true;
    // A docking port in the stack is as its own switch stood in the file, shut too (CraftPart.valve): without the word it
    // would share with whatever is built on it, as a ship from before does. A file that says neither is left so.
    const port = kids(b, "MODULE").find(
      (m) => val(m, "name") === "ModuleDockingNode",
    );
    const said = val(port ?? b, "crossfeed");
    if (port && partDef(p.part).kind === "dock" && (on(said) || off(said)))
      p.valve = true;
    if (!(partDef(p.part).prop > 0)) continue;
    const tanks = kids(b, "RESOURCE").filter(
      (r) => !NOT_FUEL.test(val(r, "name") ?? ""),
    );
    const shut = tanks.filter(
      (r) => off(val(r, "flowState")) && +(val(r, "amount") ?? 0) > 0, // (an empty one locked is nothing kept back: a plane's emptied oxidizer)
    ).length;
    if (shut) p.lock = true;
    if (shut && shut < tanks.length) some.push(name);
    const pri = Math.trunc(+(val(b, "resPri") ?? 0));
    if (tanks.length && pri) p.pri = Math.max(-PRI_MAX, Math.min(PRI_MAX, pri));
  }
  const tally = (list: string[]) => {
    const m = new Map<string, number>();
    for (const s of list) m.set(s, (m.get(s) ?? 0) + 1);
    return [...m].map(([s, c]) => (c > 1 ? `${s} ×${c}` : s));
  };
  return [
    ...tally(some).map((s) => `Tank locked whole, only some fuels were: ${s}`),
    ...(left ? [`Fuel line left out: ${left}`] : []),
  ];
}
/** The number KSP gives a part, from its `name_number`. */
export const numberOf = (token: string) =>
  /_(\d+)(?:_.*)?$/.exec(token)?.[1] ?? "";
