import type { PartModule } from "./types";

interface Settings {
  below: number;
}
interface State {
  on: boolean;
}

/** A parachute's own switch: the flight opens it on the way down, once it is low and slow enough not to tear or break the ship (sim/chutes.ts). */
export const autoOpen: PartModule<Settings, State> = {
  settings: { below: 5000 },
  check: (d) => (d.below > 0 ? undefined : "below must be more than 0"),
  state: () => ({ on: false }),
  actions: {
    toggle: {
      label: () => "Open by itself",
      on: (_, s) => s.on,
      run(_, s, __, on) {
        s.on = on;
      },
      section: "setup",
      note: (d, s) =>
        s.on
          ? `On the way down, under ${d.below / 1000} km and slow enough not to tear or break the ship`
          : undefined,
    },
  },
};
