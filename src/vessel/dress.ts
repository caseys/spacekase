import { isObj } from "./versions";

const isList = (v: unknown, n: number, most: number) =>
  Array.isArray(v) &&
  v.length === n &&
  v.every((x) => Number.isFinite(x) && Math.abs(x) <= most);

const isTurn = (v: any) =>
  isList(v, 4, 1.01) && Math.abs(Math.hypot(...v) - 1) < 0.01;
const isInside = (x: any) =>
  isObj(x) &&
  /^[\w.-]+\.glb$/.test(String(x.model)) &&
  isList(x.at, 3, 1000) &&
  isTurn(x.turn) &&
  isList([x.r, x.low, x.high], 3, 1000) &&
  x.r > 0 &&
  x.high > x.low &&
  (x.seats === undefined ||
    (Array.isArray(x.seats) &&
      x.seats.length <= 50 &&
      x.seats.every(
        (s: any) =>
          isList(s?.at, 3, 1000) &&
          [s.up, s.face].every(
            (v) => isList(v, 3, 1.01) && Math.hypot(...v) > 0.9,
          ),
      )));

/** What is wrong with how a part file has surfaces swapped ("looks") and pieces moved ("lie"), and with what it is like inside. */
export function badDress(raw: any): string[] {
  const bad: string[] = [];
  const { looks, lie, inside } = raw;
  if (inside !== undefined && !(isInside(inside) && raw.crew))
    bad.push(
      '"inside" must be { model, at: [x, y, z], turn: [x, y, z, w], r, low, high }, on a part with "crew"',
    );
  if (
    looks !== undefined &&
    !(
      isObj(looks) &&
      Object.keys(looks).length <= 100 &&
      Object.values(looks).every((v) => typeof v === "string" && v)
    )
  )
    bad.push('"looks" must be names of materials, each with the one it gets');
  if (
    lie !== undefined &&
    !(
      isObj(lie) &&
      Object.keys(lie).length <= 200 &&
      Object.values(lie).every(
        (x: any) =>
          isList(x?.at, 3, 1000) && isTurn(x.turn) && isList(x.size, 3, 1000),
      )
    )
  )
    bad.push(
      '"lie" must be pieces of the model, each { at: [x, y, z], turn: [x, y, z, w], size: [x, y, z] }',
    );
  if ((looks || lie) && !raw.model)
    bad.push('"looks" and "lie" need a "model"');
  return bad;
}
