import type { MenuRow } from "../ui/partMenu";
import { nodeOf, partDef } from "../vessel/catalog";
import { byOf, type Craft, type CraftPart } from "../vessel/craft";
import { SCALE_MAX, SCALE_MIN, scaleOf, unscaled } from "../vessel/scaleName";
import { SIZES } from "./partSize";

const FIT = "fit";
const MOST_STEPS = 5;
/** Within this share of a step, the slider lands on the step. */
const NEAR = 0.03;
const round = (s: number) => Math.round(s * 1000) / 1000;
const metres = (m: number) => `${+m.toFixed(2)} m`;

/** How many times as big the part must be to be as wide at its hanging end as the point it hangs from, or undefined. */
export function fitOf(p: CraftPart, craft: Craft): number | undefined {
  const on = craft.parts.find((q) => q.id === p.parent);
  if (!on || p.node === "surface") return undefined;
  const there = nodeOf(partDef(on.part), p.node);
  const own = nodeOf(partDef(unscaled(p.part)), byOf(p));
  if (!there || !own || there.sized === false || own.sized === false)
    return undefined;
  const s = there.size / own.size;
  return s >= SCALE_MIN && s <= SCALE_MAX ? round(s) : undefined;
}

/**
 * The Size row of a part's menu: steps (the standard stack diameters nearest its size, and the one that fits where it hangs),
 * a slider that lands on a step when it is near one, and a button for the whole stack it carries.
 */
export function sizeRows(
  ps: CraftPart[],
  craft: Craft,
  set: (s: number) => void,
  along: boolean,
  toggle: () => void,
): MenuRow[] {
  const p = ps[0];
  if (!ps.every((q) => unscaled(q.part) === unscaled(p.part))) return [];
  const d = partDef(p.part);
  const own = partDef(unscaled(p.part));
  const width =
    2 * Math.max(own.rTop, own.rBot, own.box ? Math.max(...own.box) : 0);
  if (!(width > 0) || d.hidden || d.thing) return [];
  const s = scaleOf(p.part);
  const fit = fitOf(p, craft);
  const all = new Map<number, string>([[1, ""]]);
  for (const m of SIZES) all.set(round(m / width), "");
  const steps = [...all.keys()]
    .filter((k) => k >= SCALE_MIN && k <= SCALE_MAX && k !== fit)
    .sort((a, b) => Math.abs(Math.log(a / s)) - Math.abs(Math.log(b / s)))
    .slice(0, MOST_STEPS - (fit ? 1 : 0))
    .sort((a, b) => a - b);
  const at = (k: number) => metres(width * k);
  const options = [
    ...(fit ? [{ id: FIT, name: `Fit ${+(width * fit).toFixed(2)}` }] : []),
    ...steps.map((k) => ({
      id: String(k),
      name: String(+(width * k).toFixed(2)),
    })),
  ];
  const stepped = steps.includes(s) || s === fit;
  if (!stepped)
    options.push({ id: String(s), name: +(width * s).toFixed(2) + "" });
  const snap = (v: number) => {
    const near = [...steps, ...(fit ? [fit] : [])].find(
      (k) => Math.abs(k / v - 1) <= NEAR,
    );
    return near ?? round(v);
  };
  return [
    { kind: "heading", text: `Size ×${+s.toFixed(2)} · ${at(s)}` },
    {
      kind: "choice",
      label: "Size (m across)",
      value: fit && s === fit ? FIT : String(s),
      options,
      set: (id) => set(id === FIT ? fit! : Number(id)),
    },
    {
      kind: "slider",
      label: "Fine size",
      value: s,
      min: SCALE_MIN,
      max: SCALE_MAX,
      step: 0.05,
      show: (v) => `×${+v.toFixed(2)} · ${at(snap(v))}`,
      set: () => {},
      done: (v) => {
        if (snap(v) !== s) set(snap(v));
      },
    },
    {
      kind: "toggle",
      label: "Size the parts below with it",
      on: along,
      act: toggle,
    },
  ];
}
