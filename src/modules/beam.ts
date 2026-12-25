import type { PartModule } from "./types";

/**
 * The switch of a part that sends power by beam (world/beam.ts). On, what the ship can spare goes to whatever can take a
 * beam and is in sight; nothing is aimed. What the part can send is its own (`beam` of the part), and the sim reads this
 * switch with it (sim/electric.ts).
 */
export const beam: PartModule<{ label: string }, { on: boolean }> = {
  settings: { label: "Beam power" },
  state: () => ({ on: false }),
  about: () => "Beams the power the ship can spare to whatever it sees",
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.on,
      run(_, s, __, on) {
        s.on = on;
      },
    },
  },
};
