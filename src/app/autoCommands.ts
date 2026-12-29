/**
 * autoCommands.ts: the game's commands for the action buttons (src/modules/buttons.ts): what the Auto tab of the builder shows
 * and sets, and Alt+number in flight. They are written on the parts (CraftPart.act) and checked as the Auto tab checks them
 * (src/editor/autoRules.ts): a part can only be given what its menu offers.
 */
import type { Command } from "../plugins/api";
import {
  canDo,
  firstTo,
  missingSteps,
  sameValue,
  type Can,
} from "../modules/acts";
import { BUTTONS, MOST_WAIT, actsOf, cleanLabel } from "../modules/buttons";
import { moduleStates } from "../modules";
import type { ActValue } from "../sim/buttonRuns";
import { partDef } from "../vessel/catalog";
import {
  cloneCraft,
  type Craft,
  type CraftPart,
  type PartAct,
} from "../vessel/craft";
import { EXAMPLES } from "../vessel/stock";
import { savedCraft, saveCraft } from "../editor/designs";
import { deleteAsked } from "./shipCommands";

/** What this needs of main.ts. */
export interface AutoHooks {
  /** The design in the builder, as it is (not to be changed). */
  building: () => Craft;
  /** Put a changed design into the builder (undoable there). */
  rebuild: (c: Craft) => void;
  /** The numbers of the ship flown's buttons that have something to do now. */
  buttons: () => number[];
  /** Press button n, as Alt+n does. */
  press: (n: number) => void;
}

const SHIP = {
  type: "string",
  optional: true,
  description:
    "A saved or stock ship by name. Left out: the design in the builder",
} as const;

const canOf = (p: CraftPart): Can[] => {
  const d = partDef(p.part);
  const has = canDo(d, moduleStates(d, p.mod), p.mode);
  return [...has, ...missingSteps(actsOf(p), has)];
};
/** A design by name, or the builder's. */
function designOf(h: AutoHooks, name: unknown): Craft {
  if (name === undefined) return h.building();
  const c = savedCraft(name as string) ?? EXAMPLES.find((e) => e.name === name);
  if (!c)
    throw new Error(`There is no ship "${name as string}": see list_ships`);
  return c;
}

/** The buttons of a design, by number. */
function read(c: Craft) {
  const out: Record<
    string,
    { name?: string; does: Record<string, unknown>[] }
  > = {};
  const at = (n: number) => (out[n] ??= { does: [] });
  for (const [n, label] of Object.entries(c.labels ?? {}))
    if (cleanLabel(label)) at(+n).name = cleanLabel(label);
  for (const p of c.parts) {
    const can = canOf(p);
    for (const a of actsOf(p))
      at(a.b).does.push({
        part: p.id,
        part_name: partDef(p.part).name,
        action: a.k,
        what: can.find((x) => x.k === a.k)?.label ?? a.k,
        ...(a.to && { to: a.to }),
        ...(a.v !== undefined && { value: a.v }),
        ...(a.wait && { wait: a.wait }),
      });
  }
  return Object.fromEntries(Object.entries(out).sort((x, y) => +x[0] - +y[0]));
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
/** Is v a state this action can be in? Throws why not. */
function checkState(c: Can, v: unknown): ActValue {
  const bad = () =>
    new Error(
      `"${c.label}" can't be ${JSON.stringify(v)}: ${
        c.kind === "switch"
          ? "true or false"
          : c.kind === "slider"
            ? `a number from ${c.slider!.min} to ${c.slider!.max}`
            : `one of: ${Object.keys(c.options ?? {}).join(", ")}`
      }`,
    );
  if (c.kind === "switch" && typeof v === "boolean") return v;
  if (
    c.kind === "slider" &&
    typeof v === "number" &&
    v >= c.slider!.min &&
    v <= c.slider!.max
  )
    return v;
  if (
    c.kind === "choice" &&
    typeof v === "string" &&
    Object.hasOwn(c.options ?? {}, v)
  )
    return v;
  throw bad();
}
/** The acts a design is to have, and its labels: every mistake is a throw, and nothing is changed before all is right. */
function build(c: Craft, buttons: unknown) {
  if (!isObject(buttons))
    throw new Error('"buttons" must be an object by button number');
  const acts = new Map<CraftPart, PartAct[]>();
  const labels: Record<number, string> = {};
  for (const [key, x] of Object.entries(buttons)) {
    const n = +key;
    if (!Number.isInteger(n) || n < 1 || n > BUTTONS)
      throw new Error(
        `Button "${key}": the buttons are numbered 1 to ${BUTTONS}`,
      );
    if (!isObject(x)) throw new Error(`Button ${n} must be {"name", "does"}`);
    if (x.name !== undefined) {
      const label = cleanLabel(x.name);
      if (label) labels[n] = label;
    }
    if (!Array.isArray(x.does))
      throw new Error(`Button ${n} needs "does": a list of {"part", "action"}`);
    for (const row of x.does) {
      if (!isObject(row))
        throw new Error(`Button ${n}: each of "does" must be an object`);
      const p = c.parts.find((q) => q.id === row.part);
      if (!p)
        throw new Error(
          `Button ${n}: the ship has no part ${String(row.part)}`,
        );
      const can = canOf(p);
      const one = can.find((q) => q.k === row.action);
      if (!one)
        throw new Error(
          `Button ${n}: ${partDef(p.part).name} (part ${p.id}) can't do ${JSON.stringify(row.action)}${
            can.length
              ? `; it can: ${can.map((q) => q.k).join(", ")}`
              : ": nothing on it can go on a button"
          }`,
        );
      let to: [ActValue, ActValue] | undefined;
      // A step whose mod isn't here stays as it was.
      if (one.missing) to = actsOf(p).find((a) => a.k === one.k)?.to;
      else if (row.to !== undefined) {
        if (one.kind === "once")
          throw new Error(
            `Button ${n}: "${one.label}" has no two states: leave out "to"`,
          );
        if (!Array.isArray(row.to) || row.to.length !== 2)
          throw new Error(`Button ${n}: "to" is [state in A, state in B]`);
        to = [checkState(one, row.to[0]), checkState(one, row.to[1])];
      } else to = firstTo(one);
      if (
        row.wait !== undefined &&
        !(
          typeof row.wait === "number" &&
          row.wait >= 0 &&
          row.wait <= MOST_WAIT
        )
      )
        throw new Error(`Button ${n}: "wait" is seconds, 0 to ${MOST_WAIT}`);
      const list = acts.get(p) ?? [];
      if (list.some((a) => a.b === n && a.k === row.action))
        throw new Error(
          `Button ${n} has "${row.action as string}" of part ${p.id} twice`,
        );
      list.push({
        b: n,
        k: one.k,
        ...(to && !sameValue(to[0], to[1]) && { to }),
        ...(one.step && { label: one.step }),
        ...(typeof row.wait === "number" && row.wait > 0 && { wait: row.wait }),
      });
      acts.set(p, list);
    }
  }
  for (const p of c.parts) {
    const list = acts.get(p);
    if (list) p.act = list;
    else delete p.act;
  }
  if (Object.keys(labels).length) c.labels = labels;
  else delete c.labels;
}

export function autoCommands(h: AutoHooks): Command[] {
  return [
    {
      name: "read_buttons",
      description:
        'The action buttons of a ship design, as the builder\'s Auto tab shows them: by number, each with its name and what it does ("does": which part, which action, and its states A and B). Part numbers are those of read_ship.',
      readOnly: true,
      anywhere: true,
      input: { ship: SHIP },
      run: ({ ship }) => JSON.stringify(read(designOf(h, ship))),
    },
    {
      name: "set_buttons",
      group: "build",
      description:
        'Set the action buttons of a design, all of them: those given replace what it had. The design in the builder is changed (and can be undone there), or a saved ship is written over. buttons: {"1": {"name": "Lights", "does": [{"part": 3, "action": "lamp", "to": [false, true]}]}}. "action" is as read_buttons gives it; "to" is the state in A and in B (left out: the usual); "wait": seconds after the press before this one starts. Nothing is changed if any part or action is wrong.',
      anywhere: true,
      rate: { perMinute: 6 },
      input: {
        buttons: {
          type: "object",
          description:
            'By number, 1 to 10: {"name", "does": [{"part", "action", "to", "wait"}]}',
        },
        ship: {
          ...SHIP,
          description:
            "A ship of the player's by name. Left out: the design in the builder",
        },
      },
      run: async ({ buttons, ship }, who) => {
        if (ship === undefined) {
          const c = cloneCraft(h.building());
          build(c, buttons);
          h.rebuild(c);
          return "Set in the builder";
        }
        const was = savedCraft(ship as string);
        if (!was)
          throw new Error(
            `The player has no ship "${ship as string}": a stock ship can't be changed, so save a copy first`,
          );
        const c = cloneCraft(was);
        build(c, buttons);
        await deleteAsked(who, c.name, "replace");
        await saveCraft(c);
        return `Set on "${c.name}"`;
      },
    },
    {
      name: "press_button",
      description:
        "Press an action button of the ship flown, as Alt and its number does: it goes to B, and pressed again, back to A.",
      rate: { perMinute: 120 },
      input: {
        button: {
          type: "number",
          min: 1,
          max: BUTTONS,
          description: "The button's number",
        },
      },
      run: ({ button }) => {
        const n = button as number;
        const have = h.buttons();
        if (!Number.isInteger(n) || !have.includes(n))
          throw new Error(
            have.length
              ? `The ship has no button ${n} that does anything now: it has ${have.join(", ")}`
              : "The ship has no buttons that do anything now",
          );
        h.press(n);
        return `Pressed button ${n}`;
      },
    },
  ];
}
