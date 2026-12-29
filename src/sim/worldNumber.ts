/** The number of a mod's world (<mod>.<file>): from its name alone, so it is the same in every save and browser, whatever else is there. Far above ours. */
export function numberOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++)
    h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return 2 ** 20 + ((h ^ (h >>> 16)) >>> 2);
}
