/**
 * auto.ts: the steps a mod gives the action buttons (the Auto tab), as data.
 *
 * What it is for: a mod says which steps there are; the player puts them on a button beside what parts do, and when one
 * runs (news `autoStep`) that mod alone also hears `autoStepRun`. A saved ship keeps the step as "<mod>.<id>" with its
 * label, so without the mod it is shown as missing and passed over.
 * What it owns: the value `auto_steps`, the news `autoStepRun`, and what the buttons are told of the steps (modules/acts.ts).
 */
import { stepsFrom, type ModStep } from "../modules/acts";
import { inWorld, installed } from "../plugins/manifests";
import { onSimEvent } from "../sim/events";
import { add, tell, valuesOf } from "./door";
import { typedList, type NewsOf, type ValuesOf } from "./shape";
import type { Entry } from "./table";

/** A step as a mod gives it. */
interface Given {
  id: string;
  label: string;
  about?: string;
  value?: { min: number; max: number; start: number; unit?: string };
}
const MOST = 20;

const word = (v: unknown, most: number) =>
  typeof v === "string" && v.trim().length > 0 && v.length <= most;
/** Why the steps won't do, or null. */
function wrong(steps: Given[]): string | null {
  if (steps.length > MOST) return `At most ${MOST} steps`;
  const ids = new Set<string>();
  for (const s of steps) {
    if (typeof s?.id !== "string" || !/^[\w-]{1,30}$/.test(s.id))
      return "A step's id is up to 30 letters, digits, - and _";
    if (ids.has(s.id)) return `Two steps have the id "${s.id}"`;
    ids.add(s.id);
    if (!word(s.label, 40)) return `${s.id}: a label of 1 to 40 letters`;
    if (s.about !== undefined && !word(s.about, 200))
      return `${s.id}: about is up to 200 letters`;
    const v = s.value;
    if (v === undefined) continue;
    if (
      ![v?.min, v?.max, v?.start].every(Number.isFinite) ||
      !(v.min < v.max && v.start >= v.min && v.start <= v.max)
    )
      return `${s.id}: value needs min below max, and start between them`;
    if (v.unit !== undefined && !word(v.unit, 8))
      return `${s.id}: a unit is up to 8 letters`;
  }
  return null;
}

/** All the steps there are now, of the mods that have a place in this world. */
const steps = (): ModStep[] =>
  [...valuesOf("auto_steps")]
    .filter(([id]) => inWorld(id))
    .flatMap(([id, is]) =>
      (is as { steps: Given[] }).steps.map((s) => ({
        key: `${id}.${s.id}`,
        from: installed.get(id)?.name ?? id,
        label: s.label,
        value: s.value,
      })),
    );
stepsFrom(steps);

let changed = () => {};
/** The Auto tab draws itself again when a mod's steps come or go. */
export const onSteps = (f: () => void) => {
  changed = f;
};

const autoSteps = {
  name: "auto_steps",
  kind: "value",
  group: "fly",
  rate: "change",
  in: {
    steps: typedList<Given>(
      "Up to 20 steps: { id, label, about?, value?: { min, max, start, unit? } }. With a value the player sets it for A and for B; without, the step runs going to B only",
    ),
  },
  about:
    'Steps of your own for the action buttons: they show in the Auto tab under your mod\'s name, beside what a part does. When one runs you hear news "autoStepRun". A saved ship keeps them; without the mod they are passed over.',
} as const satisfies Entry;
add(autoSteps, (is: { steps: Given[] } | null) => {
  if (is) {
    if (!Array.isArray(is.steps)) throw new Error("steps must be a list");
    const no = wrong(is.steps);
    if (no) throw new Error(no);
  }
  queueMicrotask(() => changed()); // (the door keeps the value once this returns)
});

const autoStepRun = {
  name: "autoStepRun",
  kind: "news",
  group: "look",
  in: {
    id: { type: "string", description: "Your step's id" },
    button: { type: "number", description: "The button, 1 to 10" },
    value: {
      type: "number",
      optional: true,
      description: "What it is set to, for a step with a value",
    },
  },
  about: "An action button came to a step of yours. Only your mod hears it.",
} as const satisfies Entry;
add(autoStepRun);

declare module "./types" {
  interface Values extends ValuesOf<typeof autoSteps> {}
  interface News extends NewsOf<typeof autoStepRun> {}
}

// (The news `autoStep` tells every mod that a button came to a step; this one tells the step's own mod.)
onSimEvent((e) => {
  if (e.type !== "autoStep" || !e.action.includes(".")) return;
  const step = steps().find((s) => s.key === e.action);
  if (!step) return; // (its mod is gone)
  const dot = e.action.indexOf(".");
  const v = step.value;
  const to = Number(e.value);
  tell(
    "autoStepRun",
    {
      id: e.action.slice(dot + 1),
      button: e.button,
      // (A ship from a file may hold anything.)
      ...(v && {
        value: Number.isFinite(to)
          ? Math.max(v.min, Math.min(v.max, to))
          : v.start,
      }),
    },
    e.action.slice(0, dot),
  );
});
