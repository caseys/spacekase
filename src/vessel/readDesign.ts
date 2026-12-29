import { GUEST, PART, hasPart, isOutside, partDef } from "../vessel/catalog";
import { checkStand, standId } from "../vessel/standIn";
import { NODE_NAME, baseId } from "../vessel/versions";
import {
  compile,
  isGrip,
  keptShell,
  type Compiled,
  type Craft,
  type CraftPart,
} from "../vessel/craft";
import { SHIP_LIMITS } from "./limits";
import { strict } from "./inventory";
import { isValve, letsThrough } from "./feed";
import { fuelUse } from "./tanks";
import { cleanText } from "../text";

/**
 * A design that a stranger sent: rebuilt from only what is needed to show it, and only if every bit of it makes sense.
 * The game works with its own designs without a second look; with these, a wrong number could hang or break the page.
 */
const num = (x: unknown, most: number): x is number =>
  typeof x === "number" && Math.abs(x) <= most;
const TURN = 1000;
const SIZE = 500; // rad; m from the middle: well past anything that can be built
/** Where a grabber's joint is on the one held (CraftPart.grab), if a design says so and it makes sense. */
export function held(g: any): Pick<CraftPart, "grab"> {
  const vec = (v: unknown, most: number): v is [number, number, number] =>
    Array.isArray(v) && v.length === 3 && v.every((x) => num(x, most));
  return vec(g?.at, SIZE) && vec(g.dir, 1.01)
    ? { grab: { at: [...g.at], dir: [...g.dir] } as CraftPart["grab"] }
    : {};
}

/**
 * A part by name in a stranger's design: only what every player has, the game's own and the registry's (also while its mod
 * is off here). The same name in a mod of one's own is not it, so that is no part: such a part comes by fingerprint.
 */
const known = (id: string) => {
  if (id.length > 200) return false;
  const d = PART.get(baseId(id)) ?? GUEST.get(baseId(id));
  return !!d && !isOutside(d) && hasPart(id);
};

/** null: it can't be shown (not a design, or it has parts this game doesn't). allow: which part names are fine (a ship file also takes the player's own mods). */
export function readDesign(
  text: string,
  allow: (id: string) => boolean = known,
): Compiled | null {
  try {
    const c = JSON.parse(text) as Craft;
    const raw = c.parts;
    if (!Array.isArray(raw) || !raw.length || raw.length > SHIP_LIMITS.parts)
      return null;
    // The stand-ins that came with it: for the parts it names by fingerprint, and for nothing else.
    const stands = new Map<string, string>();
    const used = new Set<string>();
    const t = (c as { stand?: unknown }).stand;
    if (t !== undefined) {
      if (
        !t ||
        typeof t !== "object" ||
        Array.isArray(t) ||
        Object.keys(t).length > SHIP_LIMITS.stands
      )
        return null;
      for (const [k, x] of Object.entries(t)) {
        const s = /^[0-9a-f]{64}$/.test(k) ? checkStand(x) : null;
        if (!s) return null;
        stands.set(k, standId(s));
      }
    }
    const parts: CraftPart[] = [];
    const ids = new Set<number>();
    for (const p of raw) {
      const name =
        typeof p?.part === "string"
          ? p.part.startsWith("m:")
            ? stands.get(p.part.slice(2))
            : allow(p.part)
              ? p.part
              : undefined
          : undefined;
      if (name !== undefined && p.part.startsWith("m:"))
        used.add(p.part.slice(2));
      const ok =
        Number.isInteger(p?.id) &&
        !ids.has(p.id) &&
        name !== undefined &&
        typeof p.node === "string" &&
        NODE_NAME.test(p.node) &&
        (p.by === undefined ||
          (typeof p.by === "string" && NODE_NAME.test(p.by))) &&
        Array.isArray(p.pos) &&
        p.pos.length === 3 &&
        p.pos.every((x) => num(x, SIZE)) &&
        num(p.rot, TURN) &&
        num(p.pitch ?? 0, TURN) &&
        num(p.roll ?? 0, TURN) &&
        Number.isInteger(p.stage) &&
        p.stage >= -1 &&
        p.stage <= SHIP_LIMITS.parts &&
        Number.isInteger(p.parent);
      if (!ok) return null;
      // An engine's mode: one of the part's own, or the design isn't taken (a mode of a part that isn't ours to read can't be told, so it goes without).
      if (
        p.mode !== undefined &&
        (typeof p.mode !== "string" ||
          (name === p.part &&
            !partDef(p.part).engine?.modes?.some((m) => m.id === p.mode)))
      ) {
        return null;
      }
      ids.add(p.id);
      parts.push({
        id: p.id,
        part: name,
        parent: p.parent,
        node: p.node,
        ...(p.by !== undefined ? { by: p.by } : {}),
        pos: [...p.pos],
        rot: p.rot,
        pitch: p.pitch ?? 0,
        roll: p.roll ?? 0,
        stage: p.stage,
        sym: 0,
        ...(p.shroud === false ? { shroud: false } : {}),
        ...(typeof p.hot === "boolean" ? { hot: p.hot } : {}),
        ...(p.held === true ? { held: true as const } : {}),
        ...(p.plate === 1 || p.plate === 2 ? { plate: p.plate } : {}),
        ...fuelUse(p, partDef(name)),
        ...(p.feeds === true && letsThrough(partDef(name))
          ? { feeds: true }
          : {}),
        ...(p.valve === true && isValve({ part: name, valve: true })
          ? { valve: true as const }
          : {}),
        ...(typeof p.mode === "string" && name === p.part
          ? { mode: p.mode }
          : {}),
        ...(p.docked === "top" ||
        p.docked === "bottom" ||
        p.docked === "surface" ||
        isGrip(p.docked)
          ? { docked: p.docked }
          : {}), // where two ships are joined
        ...held(p.grab),
        ...keptShell(p.cover, name),
        ...(typeof p.paint === "string" &&
        name === p.part &&
        /^[\w:.-]{1,60}$/.test(p.paint)
          ? { paint: p.paint }
          : {}),
        ...(typeof p.color === "string" && /^#[0-9a-f]{6}$/i.test(p.color)
          ? { color: p.color }
          : {}),
        ...(p.inv !== undefined && name === p.part
          ? { inv: strict(name, p.inv) }
          : {}),
      });
    }
    if (used.size !== stands.size) return null; // one for a part that isn't there
    // All of it hangs, however far along, on the one root: then there are no loops, and nothing is loose.
    const kids = new Map<number, number[]>();
    const roots = parts.filter((p) => p.parent === -1);
    const hung = roots.map((p) => p.id);
    for (const p of parts)
      kids.set(p.parent, [...(kids.get(p.parent) ?? []), p.id]);
    for (const id of hung) hung.push(...(kids.get(id) ?? [])); // (it grows as it goes)
    if (roots.length !== 1 || ids.has(-1) || hung.length !== parts.length)
      return null;
    const made = compile({
      name: cleanText(String(c.name), SHIP_LIMITS.name),
      parts,
      ...(c.told === true ? { told: true as const } : {}),
      // (the ship's paint mode: with none it wears the default)
      ...(typeof c.theme === "string" && /^[\w:.-]{1,60}$/.test(c.theme)
        ? { theme: c.theme }
        : {}),
    });
    return [...made.bottom, ...made.top].every(isFinite) ? made : null;
  } catch {
    return null;
  }
}
