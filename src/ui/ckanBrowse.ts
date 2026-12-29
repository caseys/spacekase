import { ckanIndex, ckanMod } from "../ksp/ckan";
import { modIndex } from "../ksp/modIndex";
import type { OnOffer } from "./findMods";

/**
 * KSP mods from CKAN's public list, for the open game: its button opens the author's link, and the zip is dropped on the list of
 * mods. Those that have something for here (ksp/modIndex.ts), the most downloaded first; a search finds all the others too.
 */
export async function ckanOffers(
  page: (mod: { id: string; name: string; page: string }) => void,
): Promise<OnOffer[]> {
  const [{ versions }, known] = await Promise.all([
    ckanIndex().catch(() => {
      throw new Error("The list can't be reached right now");
    }),
    modIndex().catch(() => []),
  ]);
  const bare = (id: string, name: string, n: number, far?: true): OnOffer => ({
    id,
    from: "CKAN",
    name,
    about: "",
    by: "",
    version: "",
    downloads: -n, // (only their order is known)
    far,
    async whole() {
      const m = await ckanMod(id);
      if (!m) return null;
      const get = m.urls.length
        ? {
            label: "Download ↗",
            act: () => page({ id, name: m.name, page: m.urls[0] }),
          }
        : undefined;
      const { about, by, version, size, licence: license } = m;
      return { ...bare(id, m.name, n), about, by, version, size, license, get };
    },
  });
  const here = known.filter((m) => !m.lent && versions[m.id]);
  const ids = new Set(known.map((m) => m.id));
  const rest = Object.keys(versions).filter((id) => !ids.has(id));
  return [
    ...here.map((m, i) => bare(m.id, m.name, i)),
    ...rest.map((id, i) => bare(id, id, i, here.length ? true : undefined)),
  ];
}
