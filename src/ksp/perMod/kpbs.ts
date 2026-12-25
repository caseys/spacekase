import { list, pieces, val, type Node } from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";
import { readable } from "../words.ts";

/**
 * Kerbal Planetary Base Systems' switches of pieces, as B9's. Its converters need nothing here: their recipes are KSP's own
 * fields, which works.ts reads by them.
 */
function plain(m: Node): Node[] | undefined {
  switch (val(m, "name")) {
    case "ModuleKPBSModelSwitch": {
      // one of its pieces at a time
      const shows = list(val(m, "transformNames"), ",");
      // Its names for them may be one key of its translations, which says nothing here: then each goes by its piece's.
      const said = val(m, "transformVisibleNames") ?? "";
      const called = said.startsWith("#") ? [] : list(said, ",");
      return shows.length < 2
        ? []
        : [
            pieces(
              "Version",
              shows.map((x, i) => [called[i] ?? readable(x), [x]]),
            ),
          ];
    }
    case "ModuleKPBSMeshToggle":
      return [
        pieces("Pieces", [
          ["With them", list(val(m, "transformNames"), ",")],
          ["Without them", []],
        ]),
      ];
    default:
      return undefined;
  }
}

export const kpbs: ModSupport = { plain };
