import type { PartAct } from "../vessel/craft";

/**
 * Action buttons: the player puts part actions on numbered buttons, which are pressed together (Alt+number in flight, or the
 * row on the screen). The actions are kept on the parts (CraftPart.act), so they follow a part when it is copied, moved,
 * docked, welded or staged away, and the design's own check never has to know about them.
 */
export const BUTTONS = 10;
/** The button an Alt+key press means, by `e.code` (Option's characters on a Mac don't matter); null: not one. */
export const buttonOfCode = (code: string) => {
  const m = /^Digit(\d)$/.exec(code);
  return m ? +m[1] || BUTTONS : null;
};
export const moduleKey = (module: string, action: string) =>
  `module:${module}:${action}`;
/** What a module action's key says: its module and action (null: not one). */
export function splitKey(k: string): { module: string; action: string } | null {
  const [kind, module, action, ...rest] = k.split(":");
  return kind === "module" && module && action && !rest.length
    ? { module, action }
    : null;
}
/** A mod's step (modules/acts.ts): "<mod>.<id>". */
export const isModStep = (k: string) => /^[\w-]+\.[\w-]+$/.test(k);
/** As the v of 'mode': the mode after the one it runs in, round and round. */
export const NEXT_MODE = "*";
/** In a menu of modes: none of them, but whichever suits the air. */
export const AUTO = "*auto";
/** Which of an engine's modes a button's v means, by number (-1: none such). now: the one it runs in. */
export const modeOf = (
  modes: readonly { id: string }[] | undefined,
  v: unknown,
  now: number,
) =>
  !modes
    ? -1
    : v === NEXT_MODE
      ? (now + 1) % modes.length
      : modes.findIndex((m) => m.id === v);
/** 'mode': an engine runs in the mode whose id is v. */
const BUILT_IN = new Set(["engine", "lamp", "chute", "stage", "mode"]);

/** An act as a file may have it: only what the game can make sense of, else null (files come from anywhere). */
export function readAct(a: unknown): PartAct | null {
  const x = a as Partial<PartAct> | null;
  if (
    !x ||
    typeof x !== "object" ||
    !Number.isInteger(x.b) ||
    x.b! < 1 ||
    x.b! > BUTTONS ||
    typeof x.k !== "string" ||
    x.k.length > 120
  ) {
    return null;
  }
  if (!BUILT_IN.has(x.k) && !splitKey(x.k) && !isModStep(x.k)) return null;
  if (
    x.v !== undefined &&
    !(typeof x.v === "number"
      ? Number.isFinite(x.v)
      : typeof x.v === "string" && x.v.length <= 120)
  ) {
    return null;
  }
  return {
    b: x.b!,
    k: x.k,
    ...(x.v !== undefined ? { v: x.v } : {}),
    ...twoStates(x),
  };
}
/** The longest a row waits, s. */
export const MOST_WAIT = 600;
/** What it is in A and B, its wait and a mod step's label, as a file may have them: what makes no sense is left out. */
export function twoStates(x: {
  to?: unknown;
  wait?: unknown;
  label?: unknown;
}): Pick<PartAct, "to" | "wait" | "label"> {
  const fine = (v: unknown) =>
    typeof v === "boolean" ||
    (typeof v === "number" && Number.isFinite(v)) ||
    (typeof v === "string" && v.length <= 60);
  const to = Array.isArray(x.to) && x.to.length === 2 && x.to.every(fine);
  const wait =
    typeof x.wait === "number" && x.wait > 0 ? Math.min(MOST_WAIT, x.wait) : 0;
  return {
    ...(to && { to: [...(x.to as unknown[])] as PartAct["to"] }),
    ...(wait && { wait }),
    ...(typeof x.label === "string" &&
      x.label.length <= 40 && { label: x.label }),
  };
}
export const actsOf = (p: { act?: unknown }): PartAct[] =>
  (Array.isArray(p.act) ? p.act : []).flatMap((a) => readAct(a) ?? []);
/** The button an action is on, for a part (null: none). */
export const buttonOf = (p: { act?: unknown }, k: string) =>
  actsOf(p).find((a) => a.k === k)?.b ?? null;

/** From a part's menu: put an action of these parts on button b (null: take it off). Moves the first of them if it is on several (the Auto tab puts it there). */
export function setAct(
  parts: { act?: PartAct[] }[],
  k: string,
  b: number | null,
  v?: number | string,
) {
  for (const p of parts) {
    const was = actsOf(p).find((a) => a.k === k);
    const rest = actsOf(p).filter(
      (a) => a.k !== k || (a.b !== was?.b && a.b !== b),
    );
    // A button that steps through an engine's modes still does when it is moved to another number.
    const to = was?.v === NEXT_MODE ? NEXT_MODE : v;
    if (b !== null)
      rest.push({
        ...twoStates(was ?? {}),
        b,
        k,
        ...(to !== undefined ? { v: to } : {}),
      });
    if (rest.length) p.act = rest;
    else delete p.act;
  }
}
/** The buttons of a ship's parts that have something on them, by number, with the label the player gave. */
export function buttonsOf(
  parts: { act?: unknown }[],
  labels: Record<number, string> | undefined,
  usable: (i: number, a: PartAct) => boolean,
): { n: number; label: string }[] {
  const out: { n: number; label: string }[] = [];
  const on = new Set<number>();
  parts.forEach((p, i) => {
    for (const a of actsOf(p)) if (!on.has(a.b) && usable(i, a)) on.add(a.b);
  });
  for (let n = 1; n <= BUTTONS; n++)
    if (on.has(n)) out.push({ n, label: cleanLabel(labels?.[n]) });
  return out;
}
export const cleanLabel = (s: unknown) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 12) : "";
