/** The "packs" and "locker" blocks of a part file: what is wrong with them, if anything. */
const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const plain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** Checks one block: each of its fields by name, or "?" after it if it may be left out. */
function block(
  name: string,
  v: unknown,
  rules: Record<string, [string, (x: number) => boolean]>,
  say: string,
) {
  if (!plain(v)) return [`"${name}" must be ${say}`];
  const bad = Object.keys(v)
    .filter((k) => !(k in rules) && !(`${k}?` in rules))
    .map((k) => `${name}: unknown field "${k}"`);
  for (const [key, [what, ok]] of Object.entries(rules)) {
    const k = key.replace("?", "");
    if (v[k] === undefined && key !== k) continue;
    if (!num(v[k]) || !ok(v[k])) bad.push(`${name}.${k} must be ${what}`);
  }
  return bad;
}
const whole = (most: number) => (x: number) =>
  Number.isInteger(x) && x >= 1 && x <= most;
const some = (most: number) => (x: number) => x > 0 && x <= most;

export function badPacks(raw: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (raw.packs !== undefined)
    out.push(
      ...block(
        "packs",
        raw.packs,
        {
          volume: ["liters, more than 0 and at most 1e5", some(1e5)],
          "stack?": ["a whole number of 1 to 1000", whole(1000)],
        },
        "{ volume, stack }: liters it takes packed, and how many lie in one slot",
      ),
    );
  if (raw.locker !== undefined)
    out.push(
      ...block(
        "locker",
        raw.locker,
        {
          slots: ["a whole number of 1 to 200", whole(200)],
          volume: ["liters, more than 0 and at most 1e6", some(1e6)],
          "mass?": ["kg, more than 0 and at most 1e6", some(1e6)],
        },
        "{ slots, volume, mass }: places, liters and kg it holds",
      ),
    );
  return out;
}
