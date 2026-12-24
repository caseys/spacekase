import { BODIES, TELLUS } from "../sim/bodies";

const LS_WHERE = "spacerace.stageplace.v1";
/** What the stages' figures are for: a world by id, and in its air or not. */
export const loadWhere = (): { body: number; vacuum: boolean } => {
  try {
    const w = JSON.parse(localStorage.getItem(LS_WHERE) ?? "");
    if (BODIES[w.body] && !BODIES[w.body].star)
      return { body: w.body, vacuum: w.vacuum === true };
  } catch {
    /* none kept */
  }
  return { body: TELLUS.id, vacuum: false };
};
export const keepWhere = (w: { body: number; vacuum: boolean }) => {
  try {
    localStorage.setItem(LS_WHERE, JSON.stringify(w));
  } catch {
    /* private mode, or full */
  }
};
