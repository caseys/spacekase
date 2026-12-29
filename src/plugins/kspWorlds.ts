import { added as others } from "../sim/added";
import { MOST_PICTURES } from "../terrain/pictures";
import { heightsOf } from "./heightPng";
import { tryWorlds } from "../sim/bodies";
import { settleStars } from "./starPlaces";

type Made = { key: string; file: Record<string, unknown> }[];
/** How wide the height pictures of a pack may be, for all of them to have room beside those of the mods that are on. */
export function widthFor(mod: string, worlds: Made): number {
  const used = others()
    .filter((w) => !w.id.startsWith(`${mod}.`))
    .reduce((n, w) => n + (w.wide ?? 0) ** 2, 0);
  const sizes = worlds.flatMap(({ file }) => heightsOf(file)?.widest ?? []);
  let wide = 2048;
  const all = () => sizes.reduce((n, s) => n + Math.min(s, wide) ** 2, used);
  while (wide > 256 && all() > MOST_PICTURES) wide /= 2;
  return wide;
}
/**
 * The game's own check of the worlds of a KSP pack, against ours and those of the other mods that are on: the same as for
 * any mod (install.ts). By world, why it can't be loaded; none for those that can.
 */
export function refused(
  mod: string,
  worlds: Made,
  wide: number,
): Map<string, string> {
  const data = Object.fromEntries(
    worlds.map((w) => [`worlds/${w.key}.json`, w.file as unknown]),
  );
  settleStars(mod, data);
  const own = worlds.map((w) => ({
    id: `${mod}.${w.key}`,
    mod,
    file: data[`worlds/${w.key}.json`],
    wide: Math.min(wide, heightsOf(w.file)?.widest ?? wide),
  }));
  const rest = others().filter((w) => !w.id.startsWith(`${mod}.`));
  const out = new Map<string, string>();
  for (const v of tryWorlds([...rest, ...own]).verdicts)
    if (v.wrong && v.id.startsWith(`${mod}.`))
      out.set(v.id.slice(mod.length + 1), v.wrong);
  return out;
}
