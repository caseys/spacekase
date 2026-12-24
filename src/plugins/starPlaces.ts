import { added as worldsThere, type Added } from "../sim/added";
import { placeStars } from "../sim/galaxy";
import { added } from "./choices";

type Data = Record<string, unknown>;
const worldsIn = (id: string, data: Data): Added[] =>
  Object.entries(data).flatMap(([f, file]) =>
    f.startsWith("worlds/")
      ? [{ id: `${id}.${f.slice(7, -5)}`, mod: id, file }]
      : [],
  );
/**
 * Before a mod is checked and kept: its stars that go round nothing get a place among those of all the other mods, on or
 * off, written into their files. What the mod had before stays where it was.
 */
export function settleStars(id: string, data: Data) {
  const others = [
    ...worldsThere().filter((w) => !w.id.startsWith(`${id}.`)),
    ...Object.entries(added()).flatMap(([k, m]) =>
      k === id ? [] : worldsIn(k, m.data),
    ),
  ];
  const own = worldsIn(id, data);
  for (const x of placeStars(
    own,
    others,
    worldsIn(id, added()[id]?.data ?? {}),
  ))
    data[`worlds/${x.id.slice(id.length + 1)}.json`] = x.file;
}
