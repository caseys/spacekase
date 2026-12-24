import type { PartModule } from "./types";

/** Equipment that draws power while it is switched on. */
export const load: PartModule<
  { label: string; watts: number },
  { on: boolean }
> = {
  settings: { label: "Power", watts: 100 },
  check: (d) =>
    d.watts > 0 && d.watts <= 1e5
      ? undefined
      : "watts must be more than 0 and at most 100000",
  state: () => ({ on: true }),
  about: (d) => `${d.label}: ${d.watts} W while on`,
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.on,
      run(_, s, __, on) {
        s.on = !!on;
      },
    },
  },
  work: (d, s) => (s.on ? { power: d.watts, rates: {} } : null),
};
