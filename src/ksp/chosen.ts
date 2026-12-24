import { PART, hasPart } from "../vessel/catalog";
import { squash } from "./stockParts";
import { versionId } from "../vessel/versions";

/** The version of a part that was chosen in the file, where ours has it. */
export function looked(id: string, looks: string[]): string {
  const v = PART.get(id)?.versions;
  const picks: Record<string, string> = {};
  if (v) {
    for (const s of looks) {
      for (const [c, x] of Object.entries(v)) {
        const o = Object.keys(x.options).find((k) => squash(k) === squash(s));
        if (o && !picks[c]) picks[c] = o;
      }
    }
  }
  const full = v && Object.keys(picks).length ? versionId(id, v, picks) : id;
  return hasPart(full) ? full : id;
}
