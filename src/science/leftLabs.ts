import { skill } from "../crew/skill";
import type { FlightSave } from "../sim/protocol";
import type { ModuleStates } from "../modules/types";
import { partDef } from "../vessel/catalog";
import { attachedAt, type Compiled } from "../vessel/craft";
import type { Sample } from "../progress/jobs";
import {
  doneIn,
  labOn,
  labSpeedOf,
  scientistsOf,
  takeSamples,
} from "./samples";

type Left = Pick<
  FlightSave,
  "stageIdx" | "lost" | "broken" | "mods" | "power" | "t"
> & { crew?: Pick<NonNullable<FlightSave["crew"]>, "aboard"> };

/**
 * What the parts of a ship nobody flies keep by t, with its labs worked on up to then: by who and what is aboard, as a lab may
 * have lost its scientist or its airlock when ships parted. Without a lab it is what was saved; that itself is never changed.
 */
export function labsTo(
  c: Compiled,
  s: Left,
  t: number,
  dead = !!s.power?.dead,
): Record<number, ModuleStates> {
  const mods = s.mods ?? {};
  const works = (i: number) =>
    attachedAt(c, c.parts[i].seg, s.stageIdx) &&
    !s.lost?.includes(i) &&
    !s.broken?.includes(i);
  const labs = c.parts.flatMap((p, i) => {
    const d = partDef(p.def).modules?.lab;
    return d && mods[i]?.lab ? [{ i, d }] : [];
  });
  if (!labs.length) return mods;
  const all = structuredClone(mods);
  const held = Object.entries(all).flatMap(([i, m]) =>
    works(+i) ? [[+i, m] as const] : [],
  );
  const aboard = s.crew?.aboard ?? [];
  const now = labSpeedOf(
    c.parts.filter((_, i) => works(i)).map((p) => p.def),
    scientistsOf(aboard, works),
    Math.max(0, ...aboard.map((a) => skill(a, "scientist"))),
  );
  for (const { i, d } of labs) {
    const l = all[i].lab;
    l.speed = dead || !works(i) ? 0 : Math.min(l.speed, now);
    labOn(
      l as Parameters<typeof labOn>[0],
      d as { room: number; days: number },
      t,
      (n) => takeSamples(held, n, true),
    );
  }
  return all;
}
/** Everything its labs are done with by t. */
export const doneBy = (
  c: Compiled,
  s: Left,
  t: number,
  dead: boolean,
): Sample[] => Object.values(labsTo(c, s, t, dead)).flatMap(doneIn);
