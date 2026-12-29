import type { PartModule } from "./types";

interface Settings {
  label: string;
  /** W it takes while on. */ watts: number;
}
interface State {
  on: boolean;
  rate: number;
}
const say = (x: number) =>
  x < 0.095
    ? "next to none"
    : `${x < 10 ? x.toFixed(1) : Math.round(x)}% a day`;

/** A radiation counter: it clicks, and what it is carried through goes into the notebook (src/science/watch.ts). */
export const counter: PartModule<Settings, State> = {
  settings: { label: "Counter", watts: 2 },
  check: (d) =>
    d.watts >= 0 && d.watts <= 1e5 ? undefined : "watts must be 0 to 100000",
  state: () => ({ on: true, rate: 0 }),
  about: () => "Counts radiation, and maps the belts it is carried through",
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.on,
      run(_, s, _env, on) {
        s.on = on;
      },
    },
  },
  readouts: (_, s) =>
    s.on ? [{ label: "Radiation in the open", value: say(s.rate) }] : [],
  tick(_, s, _dt, env) {
    s.rate = s.on && env.flying ? env.radiation : 0;
  },
  work: (d, s) => (s.on ? { power: d.watts, rates: {} } : null),
};
