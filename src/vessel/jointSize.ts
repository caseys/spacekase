import { MASS, SIZE, SIZED, WIDTHS } from "./jointWidths";
import { isObj, type Option } from "./versions";

/** What it holds and takes, likewise. */
const HOLD = 2.7;
const WATTS = 1.6;
const round = (x: number) => +x.toPrecision(3);

/** A joint's file with that choice: its own width first. */
export function withSizes(raw: any): any {
  if (!isObj(raw) || !SIZED.test(raw.id) || !isObj(raw.modules)) return raw;
  const own = 2 * raw.rBot;
  const named = Object.keys(raw.modules)[0];
  const joint = raw.modules[named];
  const sized = (w: number): Option => {
    const k = w / own;
    const long = (x: number) => +(x * k).toFixed(3);
    return {
      name: `${w} m`,
      set: {
        h: long(raw.h),
        rTop: w / 2,
        rBot: w / 2,
        srfR: w / 2,
        mass: round(raw.mass * k ** MASS),
        modules: {
          [named]: {
            watts: round(joint.watts * k ** WATTS),
            hold: round(joint.hold * k ** HOLD),
            ...(joint.pivot && { pivot: long(joint.pivot) }),
            ...(joint.reach && { reach: +(joint.reach * k).toFixed(2) }),
          },
        },
      },
    };
  };
  const options: Record<string, Option> = { [`w${own}`]: { name: `${own} m` } };
  for (const w of WIDTHS) options[`w${w}`] ??= sized(w);
  return {
    ...raw,
    versions: { ...raw.versions, [SIZE]: { name: "Size", options } },
  };
}
/** The width an option stands for, m. */
export const widthIn = (option: string) => Number(option.slice(1));
/** A joint of another width than its own is named for that. */
export function sizeNames(
  raw: any,
  picks: Record<string, string>,
): { name?: string; short?: string } {
  if (!SIZED.test(raw.id) || !picks[SIZE]) return {};
  const name = `${raw.name.split(" ")[0]} ${widthIn(picks[SIZE])} m`;
  return { name, short: name };
}
/** The joint of a kind that is nearest to so many m across. */
export function jointOfWidth(
  kind: "hinge" | "turntable" | "piston",
  m: number,
) {
  const off = (w: number) => Math.abs(Math.log(w / m));
  const w = WIDTHS.reduce((a, b) => (off(b) < off(a) ? b : a));
  const listed = { 0.6: "XS", 1.2: "XM", 1.8: "S" }[w];
  return `${kind}.${listed ?? `XM@${SIZE}=w${w}`}`;
}
