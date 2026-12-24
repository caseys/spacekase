import { canDo } from "../modules/acts";
import { actsOf, buttonsOf, splitKey } from "../modules/buttons";
import { sameGroup } from "../modules";
import { inB, lit, rowsOf, type Bound } from "../modules/press";
import { isComputer } from "../vessel/breaking";
import { partDef } from "../vessel/catalog";
import type { PartAct } from "../vessel/craft";
import { craft, engineCfg, flown, lightsOn, snap } from "./ctx";
import { send } from "./simLink";

type Usable = (i: number, a: PartAct) => boolean;

/** What is on button n now, each once: the copies and the group of a part do it with it. */
function on(n: number, usable: Usable): Bound[] {
  const out: Bound[] = [];
  const covered = new Set<string>();
  let staged = false;
  flown.parts.forEach((p, i) => {
    for (const act of actsOf(p)) {
      if (act.b !== n || !usable(i, act) || covered.has(`${act.k}:${i}`))
        continue;
      if (act.k === "stage") {
        // (One stage a press, and only the next one.)
        if (
          staged ||
          craft.segments[craft.parts[i].seg].detach !== snap!.stageIdx
        )
          continue;
        staged = true;
      }
      const q = craft.parts[i];
      const d = partDef(q.def);
      const can = canDo(d, snap!.mods?.[i], modeNow(i)).find(
        (c) => c.k === act.k,
      );
      if (!can) continue;
      if (act.k === "engine") can.now = engineCfg.get(i)?.on ?? true;
      if (act.k === "lamp") can.now = lightsOn;
      if (snap!.broken.includes(i) && !isComputer(d)) can.now = undefined;
      out.push({ part: i, act, can });
      const m = splitKey(act.k);
      if (!m) continue;
      craft.parts.forEach((o, j) => {
        if (
          (q.sym && o.sym === q.sym && o.def === q.def) ||
          sameGroup(d, partDef(o.def), m.module)
        )
          covered.add(`${act.k}:${j}`);
      });
    }
  });
  return out;
}
function modeNow(i: number) {
  const at = craft.engines.findIndex((e) => e.part === i);
  const e = craft.engines[at];
  return e?.modes?.[snap!.engMode?.[at] ?? e.mode ?? 0]?.id;
}

/** Presses button n: to B, or back to A if it is there already; one on its way turns round. */
export function pressNow(n: number, usable: Usable) {
  const list = on(n, usable);
  const going = snap!.runs?.[n];
  if (!list.length && going === undefined) return;
  send({
    type: "press",
    n,
    on: going === undefined ? !inB(list) : !going,
    rows: rowsOf(list),
  });
}
/** The ship's buttons, and whether each is lit: in B, or on its way there. Asked for every frame, looked at ten times a second. */
export function buttonsNow(usable: Usable) {
  const now = performance.now();
  if (now - seen.at > 100 || seen.of !== flown)
    seen = {
      at: now,
      of: flown,
      list: buttonsOf(flown.parts, flown.labels, usable).map((b) => ({
        ...b,
        on: snap?.runs?.[b.n] ?? lit(on(b.n, usable)),
      })),
    };
  return seen.list;
}
let seen: {
  at: number;
  of: typeof flown | null;
  list: { n: number; label: string; on: boolean }[];
} = { at: -Infinity, of: null, list: [] };
