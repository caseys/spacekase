import { PLACES } from "../app/places";
import type { Manifest } from "./manifests";
import { REGISTRY } from "./modRegistry";

const KEYS = new Set([
  "$schema",
  "support",
  "id",
  "name",
  "version",
  "enabled",
  "api",
  "needs",
  "after",
  "replaces",
  "online",
  "can",
  "runs",
  "options",
  "files",
  "author",
  "description",
]);
/** What a mod may ask to do, beyond look, own and show (the gate's groups, src/gate/table.ts). */
export const ASKABLE = ["fly", "physics", "build", "delete", "files"];
const DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const words = (v: unknown) =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** The mods it stands in for, by name: "Communications". "": none. */
export const standsFor = (m: { replaces?: string[] }) =>
  (m.replaces ?? []).map((id) => REGISTRY.get(id)?.name ?? id).join(" and ");
/** What a mod does beyond looking and showing, as its `can` lists it: the gate refuses it anything else. "": nothing. For the Mods list, and when one with code is added. */
export function doesWhat(m: { can?: string[]; replaces?: string[] }): string {
  const can = (m.can ?? []).filter((g) => ASKABLE.includes(g));
  const instead = standsFor(m);
  const says = can.length
    ? `It can: ${can.map((g) => ({ fly: "fly the ship and send its crew out", physics: "change physics", build: "build and change your ships and bases, hire crew, and spend what you earned", delete: "delete ships and launch sites", files: "download files" })[g as "fly"]).join(", ")}.`
    : "";
  return [instead && `It replaces ${instead}.`, says].filter(Boolean).join(" ");
}

/**
 * What is wrong with a plugin.json, in words: `bad` keeps it from loading, `odd` is only told (a key the game doesn't know,
 * maybe misspelt). The same rules as public/modding/plugin.schema.json.
 */
export function checkManifest(m: Manifest): { bad: string[]; odd: string[] } {
  const bad: string[] = [];
  const x = m as unknown as Record<string, unknown>;
  if (!Number.isInteger(m.api)) bad.push('"api" must be a whole number');
  for (const k of ["name", "version"] as const)
    if (typeof x[k] !== "string" || !x[k].trim())
      bad.push(`"${k}" must be some words`);
  for (const k of ["author", "description"] as const)
    if (x[k] !== undefined && typeof x[k] !== "string")
      bad.push(`"${k}" must be words`);
  for (const k of ["enabled", "online"] as const)
    if (x[k] !== undefined && typeof x[k] !== "boolean")
      bad.push(`"${k}" must be true or false`);
  if (
    x.can !== undefined &&
    !(words(x.can) && x.can.every((g) => ASKABLE.includes(g)))
  )
    bad.push(`"can" must be a list of these: ${ASKABLE.join(", ")}`);
  if (
    x.runs !== undefined &&
    !(
      words(x.runs) &&
      x.runs.length > 0 &&
      x.runs.every((g) => (PLACES as readonly string[]).includes(g))
    )
  )
    bad.push(`"runs" must be a list of these: ${PLACES.join(", ")}`);
  for (const k of ["needs", "after", "replaces", "files"] as const)
    if (x[k] !== undefined && !words(x[k]))
      bad.push(`"${k}" must be a list of names in quotes`);
  if (m.options !== undefined) {
    if (!Array.isArray(m.options)) bad.push('"options" must be a list');
    else
      m.options.forEach((o, i) => {
        const at = `"options" ${i + 1}`;
        if (!o || typeof o.id !== "string" || typeof o.name !== "string")
          bad.push(`${at} needs an "id" and a "name"`);
        else if (o.on !== undefined && typeof o.on !== "boolean")
          bad.push(`${at}: "on" must be true or false`);
        else if (
          o.season !== undefined &&
          !(
            words(o.season) &&
            o.season.length === 2 &&
            o.season.every((d) => DAY.test(d))
          )
        )
          bad.push(`${at}: "season" must be two days like ["12-01", "01-06"]`);
      });
  }
  const odd = Object.keys(x)
    .filter((k) => !KEYS.has(k))
    .map((k) => `"${k}" in plugin.json means nothing to the game`);
  return { bad, odd };
}
