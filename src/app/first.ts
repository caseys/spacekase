import type { Title } from "../ui/firstSplash";
/**
 * What the online part does and says before the game loads (src/online/first.ts, which may be missing: then there are only
 * worlds of one's own, and mods may have code). The rest of it plugs in later, through online.ts.
 */
export interface First {
  /** Before anything else. It may not come back: the page is on its way to another address. */
  start(): Promise<void>;
  /** May mods with code run here? Not where a player can be logged in. */
  runsCode: boolean;
  /** Will the shared world be opened? */
  opensShared(): boolean;
  /** Does this page begin with a title of this browser's own worlds, with nobody asked anything? (title/front.ts shows it before the game.) */
  frontTitle(): boolean;
  /** Is this the address of the shared world alone, which is opened at once? (Its title has a part for before the game: Title.far.) */
  farTitle(): boolean;
  /** Its title screen, in place of the game's own. */
  title: Title;
}
const [found] = Object.values(
  import.meta.glob<{ first: First }>("../online/first.ts", { eager: true }),
);
export const first = found?.first;
