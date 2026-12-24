import type { PartModule } from "./types";

interface Settings {
  label: string;
  seconds: number;
  startOn: boolean;
  group: string;
  onSound: string;
  offSound: string;
  /** W it takes while on. */ watts: number;
}
interface State {
  on: boolean;
  at: number;
} // at: 0 off .. 1 on

/** Lights that can be switched: what the part's "glow" says moves with it fades up and down. Parts with the same group switch together. */
export const lights: PartModule<Settings, State> = {
  settings: {
    label: "Lights",
    seconds: 0.5,
    startOn: false,
    group: "",
    onSound: "",
    offSound: "",
    watts: 0,
  },
  check: (d) =>
    d.seconds >= 0 && d.seconds <= 60
      ? d.watts >= 0 && d.watts <= 1e5
        ? undefined
        : "watts must be 0 to 100000"
      : "seconds must be 0 to 60",
  state: (d) => ({ on: d.startOn, at: d.startOn ? 1 : 0 }),
  about: (d) => `${d.label}${d.watts ? `, ${d.watts} W while on` : ""}`,
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.on,
      run(d, s, env, on) {
        if (s.on === on) return;
        s.on = on;
        const sound = on ? d.onSound : d.offSound;
        if (sound) env.play(sound);
      },
    },
  },
  tick(d, s, dt) {
    s.at =
      d.seconds > 0
        ? s.on
          ? Math.min(1, s.at + dt / d.seconds)
          : Math.max(0, s.at - dt / d.seconds)
        : +s.on;
  },
  work: (d, s) =>
    d.watts > 0 && s.at > 0 ? { power: d.watts, rates: {} } : null,
  pose: (_, s) => ({ lights: s.at }),
};
