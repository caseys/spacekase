const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const names = (v: unknown) =>
  Array.isArray(v) &&
  v.length <= 40 &&
  v.every((x) => typeof x === "string" && x);
/** What is wrong with a part's "rotors". */
export function badRotors(
  v: unknown,
  way: (v: unknown) => string | undefined,
): string | undefined {
  const rpm = (x: unknown) => num(x) && Math.abs(x) <= 5000;
  if (!Array.isArray(v) || !v.length || v.length > 8)
    return "must be a list of 1 to 8 pieces that turn";
  for (const x of v) {
    if (!isObj(x) || typeof x.piece !== "string" || !x.piece)
      return 'need a "piece" each: the name of a piece of the model';
    const extra = Object.keys(x).find(
      (k) => !["piece", "axis", "rpm", "fast"].includes(k),
    );
    if (extra) return `have an unknown field "${extra}"`;
    const wrong = way(x.axis);
    if (wrong) return `"axis" ${wrong}`;
    if (!rpm(x.rpm)) return '"rpm" must be a number, 5000 at most';
    const f = x.fast;
    if (
      f !== undefined &&
      !(isObj(f) && names(f.show) && names(f.hide) && rpm(f.rpm))
    )
      return '"fast" must be { show: [pieces], hide: [pieces], rpm }';
  }
  return undefined;
}
