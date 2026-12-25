import type { PartModule } from "./types";

interface Settings {
  label: string;
  /** m/s it carries the ship at full throttle. */ speed: number;
  /** W it takes at full throttle. */ watts: number;
  group: string;
}
interface State {
  on: boolean;
  working: number;
}

/**
 * A warp field: with it on, the throttle sets how fast the ship is carried the way the part points. Its own speed stays
 * what it was, so it comes out of the field on the orbit it went in with, somewhere else. Only in space; it runs on
 * electricity alone. Several on one ship add up.
 */
export const warp: PartModule<Settings, State> = {
  settings: { label: "Warp field", speed: 2e8, watts: 5e4, group: "" },
  check: (d) =>
    d.speed > 0 && d.speed <= 1e9
      ? d.watts >= 0 && d.watts <= 1e9
        ? undefined
        : "watts must be 0 to 1e9"
      : "speed must be more than 0, at most 1e9",
  state: () => ({ on: false, working: 0 }),
  about: (d) =>
    `${d.label}: carries the ship at up to ${Math.round(d.speed / 1000)} km/s, in space`,
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.on,
      run(_, s, __, on) {
        s.on = on;
      },
    },
  },
  work(d, s, env) {
    if (!s.on) return null;
    if (env.situation !== "flying" || env.airDensity > 0)
      return "Only in space";
    return env.throttle > 0
      ? { power: d.watts * env.throttle, rates: {} }
      : "Throttle up to go";
  },
  push: (d, s, env) =>
    s.on &&
    s.working > 0 &&
    env.throttle > 0 &&
    env.situation === "flying" &&
    env.airDensity === 0
      ? { carry: [0, d.speed * env.throttle * s.working, 0] }
      : null,
};
