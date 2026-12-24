/**
 * The worlds of mods, as their files have them. Put here by the page before anything else of the game loads (plugins/worlds.ts),
 * and by a worker from its name: bodies.ts reads them as it loads, so every thread has the same list from the start.
 * Nothing is imported here, on purpose.
 */
export interface Added {
  /** <mod>.<file>: its name for good. */
  id: string;
  /** The mod's name, as players see it. */ mod: string;
  file: unknown;
  /** How many points its height picture has from west to east. */ wide?: number;
  /** Something its file can't tell is wrong with it, such as a picture that can't be read. */ wrong?: string;
}

function fromName(): Added[] {
  const here = globalThis as { window?: unknown; name?: unknown };
  if (here.window || typeof here.name !== "string" || !here.name) return []; // the page, or no browser at all
  return (JSON.parse(here.name) as { worlds?: Added[] }).worlds ?? [];
}
let list: readonly Added[] = fromName();
export const added = () => list;
/** On the page, once, before bodies.ts loads. */
export const addWorlds = (l: readonly Added[]) => {
  list = l;
};
/** For a worker that needs the worlds and nothing else of mods: new Worker(url, { type: "module", name: worldsName() }). In the form of plugins/choices.ts, which some of them load. */
export const worldsName = () =>
  JSON.stringify({ off: false, choices: {}, hosted: {}, worlds: list });
