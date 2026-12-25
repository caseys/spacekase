import { ensureResource } from "../vessel/resources";
import { fmtW } from "../vessel/power";
import type { PartModule } from "./types";

interface Settings {
  label: string;
  /** The resource it keeps. */ store: string;
  /** W it takes while any of it is aboard. */ watts: number;
  /** s it holds on its own charge with no power. */ holds: number;
}
interface State {
  /** s of hold left. */ left: number;
  /** How well its power comes, 0 to 1: kept by the game. */ working: number;
  /** It held some last time, so its power has been asked for. */ held: boolean;
  warned: boolean;
}

/**
 * Keeps something that can't be let touch the walls (antimatter). It needs power as long as there is any aboard; without,
 * it holds on its own for a while, and then what it kept is lost and the part breaks. A ship nobody flies has no `tick`,
 * so it only pays.
 */
export const contain: PartModule<Settings, State> = {
  // 600 s: our own figure, time enough to get the sun back or start a generator
  settings: { label: "Containment", store: "antimatter", watts: 0, holds: 600 },
  check(d) {
    if (!d.label || d.label.length > 60 || /[<>"]/.test(d.label))
      return "label must be text, 60 letters at most";
    if (!ensureResource(d.store)) return `nothing is called "${d.store}"`;
    return d.watts > 0 && d.watts <= 1e9 && d.holds > 0 && d.holds <= 1e9
      ? undefined
      : "watts and holds must be more than 0";
  },
  state: (d) => ({ left: d.holds, working: 1, held: false, warned: false }),
  launch(d, s) {
    Object.assign(s, contain.state(d));
  },
  about: (d) =>
    `${d.label}: takes ${fmtW(d.watts)} while it holds ${d.store.replace(/[-_]+/g, " ")}`,
  readouts: (d, s) =>
    s.left < d.holds
      ? [`${d.label} holds on its own for ${Math.ceil(s.left)} s`]
      : [],
  work: (d, _, env) =>
    (env.stores[d.store] ?? 0) > 0
      ? { power: d.watts, rates: {}, note: d.label }
      : null,
  tick(d, s, dt, env) {
    if (!env.flying) return;
    // nothing to hold, or only just: the power for it hasn't been asked for yet
    if (!((env.stores[d.store] ?? 0) > 0) || !s.held) {
      s.held = (env.stores[d.store] ?? 0) > 0;
      if (!s.held) Object.assign(s, { left: d.holds, warned: false });
      return;
    }
    // (works leave the ship a reserve of its battery: it holds on that, and runs down only once the battery is flat)
    const fed = !env.flat;
    s.left = Math.max(0, Math.min(d.holds, s.left + (fed ? dt : -dt)));
    if (s.left >= d.holds) s.warned = false;
    if (s.left <= 0) {
      env.fail?.(d.store, `${d.label} failed: what it held is gone`);
      Object.assign(s, { left: d.holds, held: false, warned: false });
    } else if (s.left < d.holds / 2 && !s.warned) {
      s.warned = true;
      env.warn?.(
        `${d.label} is running out: give it power within ${Math.ceil(s.left)} s`,
      );
    }
  },
};
