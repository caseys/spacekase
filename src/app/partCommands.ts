/**
 * partCommands.ts: the game's commands for the parts of the ship being flown. What a part can do is what its
 * menu offers the player (partMenuFor in main.ts), so this reads the rows of that menu and uses them: a part
 * of a mod, and what a mod adds to a menu, work by themselves.
 */
import type { Command } from "../plugins/api";
import type { Snapshot } from "../sim/protocol";
import type { Chip } from "../modules";
import { limitSays, type MenuRow } from "../ui/partMenu";
import { craft } from "./ctx";
import { onShip } from "./partMenus";

/** The menu of a part, by its place in the ship's list. */
export type PartMenuOf = (part: number) => { title: string; rows: MenuRow[] };
export type Told = Extract<MenuRow, { kind: "info" | "heading" | "value" }>;
export type Control = Exclude<
  MenuRow,
  Told | { kind: "bind" | "buttons" | "node" }
>;
const isTold = (r: MenuRow): r is Told =>
  r.kind === "info" || r.kind === "heading" || r.kind === "value";
/** A limiter with only a lower end is set by that one, as how far that way. */
const asSet = (r: MenuRow): MenuRow => {
  if (r.kind !== "slider" || !r.limit?.lowOnly || !r.limit.low) return r;
  const { low } = r.limit;
  return {
    ...r,
    min: 0,
    value: -low.value,
    set: (v: number) => low.set(-v),
    limit: {},
  };
};
/** Buttons side by side are a button each here. */
export const apart = (rows: MenuRow[]): (Told | Control)[] =>
  rows.flatMap((r): (Told | Control)[] => {
    if (r.kind === "bind" || r.kind === "node") return [];
    // (a heading with no words is only a line in the menu)
    if (r.kind === "heading" && !r.text.trim()) return [];
    // (a chip is a switch, by its whole name)
    if (r.kind === "buttons")
      return r.items.map((x) =>
        "name" in x
          ? { kind: "toggle", label: (x as Chip).name, on: !!x.on, act: x.act }
          : { kind: "button", ...x },
      );
    // (what is behind a row's "i" is told here as a note under it: a command or a cabin's screen has no "i")
    if ((r.kind === "choice" || r.kind === "value") && r.about)
      return [r, ...r.about.map((text): Told => ({ kind: "info", text }))];
    return [asSet(r) as Told | Control];
  });
export const isControl = (r: Told | Control): r is Control => !isTold(r);
const alike = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** A slider with no range of its own goes from 0 to 1 and is shown in percent. */
const scaleOf = (r: Extract<Control, { kind: "slider" }>) =>
  r.min === undefined || r.max === undefined
    ? { min: 0, max: 100, unit: "%", by: 100 }
    : {
        // (a limiter that goes below 0 is set here at its upper end only)
        min: r.limit ? Math.max(0, r.min) : r.min,
        max: r.max,
        unit: r.unit ?? "",
        by: 1,
      };
/** A control and how it stands, in a few words. */
function inWords(r: Control): string {
  switch (r.kind) {
    case "button":
      return `"${r.label}" button`;
    case "toggle":
    case "check":
      return `"${r.label}" ${r.on ? "on" : "off"}`;
    case "slider": {
      const { min, max, unit, by } = scaleOf(r);
      const said = (v: number) => `${+(v * by).toPrecision(4)}${unit}`;
      // (a value given to it sets the upper end)
      const now = r.limit
        ? limitSays(said, r, r.value, r.limit.low?.value)
        : said(r.value);
      return `"${r.label}" ${now} (${min} to ${max})`;
    }
    case "choice": {
      const now = r.options.find((o) => o.id === r.value)?.name ?? r.value;
      return `"${r.label}" ${now} (of: ${r.options.map((o) => o.name).join(", ")})`;
    }
    default:
      return `"${r.label}" ${r.value}`;
  }
}
/** One row as a name and how it stands, for a small screen. */
export function lineOf(r: Told | Control): { label: string; value: string } {
  switch (r.kind) {
    case "info":
    case "heading":
      return { label: r.text, value: "" };
    case "button":
      return { label: r.label, value: "" };
    case "toggle":
    case "check":
      return { label: r.label, value: r.on ? "on" : "off" };
    case "slider": {
      const { unit, by } = scaleOf(r);
      const said = (v: number) => `${+(v * by).toPrecision(3)}${unit}`;
      return {
        label: r.label,
        value: r.limit
          ? limitSays(said, r, r.value, r.limit.low?.value)
          : said(r.value),
      };
    }
    case "choice":
      return {
        label: r.label,
        value: r.options.find((o) => o.id === r.value)?.name ?? r.value,
      };
    default:
      return { label: r.label, value: r.value };
  }
}
/** Presses a control once: a switch flips, a slider steps 10% on and wraps, a choice goes to the next. False: nothing to press. */
export function step(r: Told | Control): boolean {
  if (r.kind === "toggle" && r.disabled) return false;
  if (r.kind === "button" || r.kind === "toggle" || r.kind === "check") r.act();
  else if (r.kind === "slider") {
    const { min, max, by } = scaleOf(r);
    const span = (max - min) / by;
    const lo = min / by;
    let v = r.value + span / 10;
    // (it wraps: a cabin's screen only steps up, and this is its one way back down)
    if (v > max / by + span * 1e-6) v = lo;
    r.set(v);
    r.done?.(v);
  } else if (r.kind === "choice" && r.options.length) {
    const at = r.options.findIndex((o) => o.id === r.value);
    r.set(r.options[(at + 1) % r.options.length].id);
  } else return false;
  return true;
}
/** Uses a control; gives what to say of it. Throws what is wrong with the value. */
function use(r: Control, value: string | undefined): string {
  if (r.kind === "button") {
    r.act();
    return `Pressed "${r.label}"`;
  }
  const given = value?.trim() ?? "";
  if (r.kind === "toggle" || r.kind === "check") {
    const on = given === "" ? !r.on : given.toLowerCase() === "on";
    if (given && !on && given.toLowerCase() !== "off")
      throw new Error(`"${r.label}" is a switch: its value is "on" or "off"`);
    // (one that takes no press stays as it is, whatever is asked)
    if (r.kind === "toggle" && r.disabled)
      return `"${r.label}" was ${r.on ? "on" : "off"} already`;
    const to = on ? "on" : "off";
    if (on === r.on) return `"${r.label}" was ${to} already`;
    r.act();
    return `"${r.label}" switched ${to}`;
  }
  if (!given) throw new Error(`"${r.label}" needs a value: ${inWords(r)}`);
  if (r.kind === "slider") {
    const { min, max, unit, by } = scaleOf(r);
    const x = Number(given);
    if (!(x >= min && x <= max))
      throw new Error(`"${r.label}" goes from ${min} to ${max}${unit}`);
    r.set(x / by);
    r.done?.(x / by);
  } else if (r.kind === "choice") {
    const o =
      r.options.find((x) => x.id === given) ??
      r.options.find((x) => alike(x.name, given));
    if (!o)
      throw new Error(
        `"${r.label}" is one of: ${r.options.map((x) => x.name).join(", ")}`,
      );
    r.set(o.id);
  } else if (r.kind === "color") {
    if (!/^#[0-9a-f]{6}$/i.test(given))
      throw new Error(`"${r.label}" is a colour, such as #ffcc00`);
    r.set(given);
  } else r.set(given.slice(0, r.max));
  return `"${r.label}" set to ${given}`;
}

/** A thrust limit set under what the engine can throttle down to: what it gives all the same. */
function floorSays(part: number, control: string, value: unknown) {
  const e = craft.engines.find((x) => x.part === part);
  const min = e?.throttleable ? (e.throttleMin ?? 0) : 0;
  const set = Number(value);
  if (control !== "Thrust limit" || !e || !(set > 0 && set / 100 < min))
    return "";
  const share = Math.round(min * 100);
  return `. The engine can't go below ${share}%: lit, it gives ${share}% of full thrust (${+((e.thrustVac * min) / 1000).toFixed(1)} kN${e.air ? "" : " vac"}), not ${set}%`;
}

export function partCommands(
  menu: PartMenuOf,
  flown: () => Snapshot,
): Command[] {
  const has = (part: number) => !!craft.parts[part] && onShip(part);
  const menuOf = (part: number) => {
    if (!has(part))
      throw new Error(`The ship has no part ${part}: see read_parts`);
    return menu(part);
  };
  return [
    {
      name: "read_parts",
      description:
        "What the parts of the ship being flown can do, as in their menus: drills, antennas, solar panels, engines, seats and so on, each with its number, its controls and how they stand. With a part's number: all there is to read about that one too.",
      readOnly: true,
      input: {
        part: {
          type: "number",
          optional: true,
          min: 0,
          description: "Only this part",
        },
      },
      run: ({ part }) => {
        flown();
        if (typeof part === "number") {
          const { title, rows } = menuOf(part);
          return [
            `${part} ${title}`,
            ...apart(rows).map((r) =>
              isControl(r)
                ? inWords(r)
                : r.kind === "value"
                  ? `${r.label}: ${r.value}${r.level === undefined || r.value.includes("%") ? "" : ` (${Math.round(r.level * 100)}%)`}`
                  : r.text,
            ),
          ].join("\n");
        }
        const lines = craft.parts.flatMap((_, i) => {
          if (!has(i)) return [];
          const { title, rows } = menu(i);
          const all = apart(rows);
          const can = all.filter(isControl).map(inWords);
          // (two figures of an engine's menu that a pilot must have before lighting it)
          const told = all.flatMap((r) =>
            r.kind === "value" &&
            (r.label === "Starts left" || r.label === "Throttles down to")
              ? `${r.label}: ${r.value}`
              : [],
          );
          const says = [...can, ...told];
          return says.length ? `${i} ${title}: ${says.join("; ")}` : [];
        });
        return lines.join("\n") || "No part of this ship has controls";
      },
    },
    {
      name: "use_part",
      rate: { perMinute: 600 },
      description:
        "Use a control of a part, as the player does in its menu: start a drill, open an antenna, fold a solar panel, limit an engine. See read_parts for the parts and their controls. Copies of a part placed in symmetry mostly act together.",
      input: {
        part: { type: "number", min: 0, description: "The part's number" },
        control: {
          type: "string",
          description: 'The control\'s name, such as "Drill"',
        },
        value: {
          type: "string",
          optional: true,
          description:
            '"on" or "off" for a switch (left out: it is flipped), a number for a slider ("50"), the name of one of a list. Not for a button.',
        },
      },
      run: ({ part, control, value }) => {
        flown();
        const { title, rows } = menuOf(part as number);
        const all = apart(rows).filter(isControl);
        const found = all.filter((r) => alike(r.label, control as string));
        if (!found.length)
          throw new Error(
            all.length
              ? `${title} has no "${control as string}". It has: ${all.map(inWords).join("; ")}`
              : `${title} has no controls`,
          );
        const said = use(found[0], value as string | undefined);
        return `${title}: ${said}${floorSays(part as number, found[0].label, value)}`;
      },
    },
  ];
}
