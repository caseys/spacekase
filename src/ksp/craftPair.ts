import { facing, nodesOf, type PartDef } from "../vessel/catalog";
import { squash } from "./stockParts";

const dirOf = (s?: string) =>
  s === undefined ? 0 : /^top/i.test(s) ? 1 : /^bottom/i.test(s) ? -1 : 0;
/** Which of the parent's points and which of the child's go together. */
export const pair = (
  pd: PartDef,
  cd: PartDef,
  pks: string | undefined,
  cks: string | undefined,
  dy: number,
  taken: (point: string) => boolean,
): [string, string] | null => {
  const pl = nodesOf(pd).filter(([nm]) => !taken(nm));
  const cl = nodesOf(cd);
  const want = dirOf(pks) || -dirOf(cks) || (dy <= 0 ? -1 : 1);
  const pn =
    (pks && pl.find(([nm]) => squash(nm) === squash(pks))) ||
    pl.find(([, x]) => facing(x) === want);
  if (!pn) return null;
  const f = -facing(pn[1]);
  const cn =
    (cks && cl.find(([nm]) => squash(nm) === squash(cks))) ||
    (f ? cl.find(([, x]) => facing(x) === f) : cl[0]);
  return cn ? [pn[0], cn[0]] : null;
};
