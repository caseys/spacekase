import { KINDS, measure, type Kind, type Spot } from "../science/measures";
import type { PartModule } from "./types";

interface Settings {
  label: string;
  /** What it measures, one or more of KINDS, with commas between. */ reads: string;
  /** W it takes while on. */ watts: number;
  /** Opening the part ("deploy") is what switches it on. */ door: boolean;
}
interface State {
  on: boolean;
  lines: string[];
  /** Where it last measured; null: it is off, shut or without power (what reads it for the notebook has no other way to know the ground there). */ at: Spot | null;
}
export const readsOf = (d: { reads: string }) =>
  d.reads
    .split(",")
    .map((x) => x.trim())
    .filter((x): x is Kind => (KINDS as readonly string[]).includes(x));
/** A line that is a name and a number with its unit. */
const FIGURE = /^([^:]+): ([−-]?\d[\d.,e+-]*(?: \S{1,6})?)$/;
const NAME: Record<Kind, string> = {
  temperature: "Temperature",
  pressure: "Pressure",
  gravity: "Pull",
  quakes: "Ground",
  air: "Air",
  field: "Field",
  goo: "Goo",
  materials: "Materials",
};

/** An instrument: it shows what there is where it is, and that goes into the notebook by itself (src/science/watch.ts). Nothing to press at each new place, and no points. */
export const instrument: PartModule<Settings, State> = {
  settings: { label: "Measure", reads: "temperature", watts: 2, door: false },
  check: (d) =>
    readsOf(d).length !== d.reads.split(",").length
      ? `reads must be of: ${KINDS.join(", ")}`
      : d.watts >= 0 && d.watts <= 1e5
        ? undefined
        : "watts must be 0 to 100000",
  state: () => ({ on: true, lines: [], at: null }),
  launch(_, s) {
    s.lines = [];
    s.at = null;
  },
  about: (d) =>
    `For the notebook: ${readsOf(d)
      .map((k) => (k === "quakes" ? k : NAME[k].toLowerCase()))
      .join(", ")}${d.door ? ". Works once it is open" : ""}`,
  actions: {
    toggle: {
      label: (d) => d.label,
      hide: (d) => d.door,
      on: (_, s) => s.on,
      run(_, s, _env, on) {
        s.on = on;
      },
    },
  },
  // (each line is kept as "name: what it reads"; only a figure is set beside its name, a sentence stays a line)
  readouts: (_, s) =>
    s.lines.map((line) => {
      const [, label, value] = FIGURE.exec(line) ?? [];
      return label ? { label, value } : line;
    }),
  tick(d, s, _dt, env) {
    const fed = !d.watts || env.battery === null || env.battery > 0;
    if (!env.flying || !fed || !(d.door ? env.part.open : s.on)) {
      if (s.lines.length) s.lines = [];
      s.at = null;
      return;
    }
    if (s.at && Math.abs(env.time - s.at.time) < 0.5) return;
    const spot: Spot = {
      body: env.body.id,
      place: [...env.place],
      altitude: env.altitude,
      height: env.height,
      situation: env.situation,
      time: env.time,
    };
    s.at = spot;
    s.lines = readsOf(d).map((k) => `${NAME[k]}: ${measure(k, spot).say}`);
  },
  work: (d, s) => (d.door || s.on ? { power: d.watts, rates: {} } : null),
};
