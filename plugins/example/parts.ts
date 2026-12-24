import type { PartsPlugin } from "../../src/plugins/api";

export default (p: PartsPlugin) => {
  // A module with a slider and a choice in its menu, that hears touchdowns. Part files use it as "example.dial".
  p.module("dial", {
    settings: {},
    state: () => ({ level: 50, unit: "kpa", last: "" }),
    actions: {
      level: {
        label: () => "Level",
        slider: {
          min: 0,
          max: 100,
          step: 5,
          unit: "%",
          value: (d, s) => s.level,
        },
        run: (d, s, env, v) => {
          s.level = v;
        },
      },
      unit: {
        label: () => "Unit",
        choice: {
          options: { kpa: "kPa", atm: "atm" },
          value: (d, s) => s.unit,
        },
        run: (d, s, env, v) => {
          s.unit = v;
        },
      },
    },
    readouts: (d, s) => (s.last ? [s.last] : []),
    on: {
      touchdown: (d, s, env, e) => {
        s.last = `Touched down at ${e.speed.toFixed(1)} m/s, ${Math.round(env.pressure * 100)}% of sea-level air`;
      },
    },
  });
};
