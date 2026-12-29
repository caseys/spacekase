import { BODIES, BOTTLED } from "../sim/bodies";
import { regionAt } from "../sim/regions";
import type { PartModule } from "./types";

/** air: a bottle that opens in the air, or in orbit where it finds dust. ground: a scoop that takes what the ship stands or floats on. */
interface Settings {
  label: string;
  take: string;
}
interface State {
  full: boolean;
  /** Why the last try took nothing. */ note: string;
  /** air, dust, soil, sea */ kind: string;
  /** The world's name, and its number. */ from: string;
  body: number;
  /** Where, planet-fixed and unit; how high above the sea, m; when, s. */ dir: number[];
  h: number;
  t: number;
  /** The named place the ground or water is in, if the world has them. */
  region: string;
}
const WORDS: Record<string, string> = {
  air: "air",
  dust: "dust from orbit",
  soil: "ground",
  sea: "sea water",
};
/** A little over this fast, against the speed of a circular orbit here, and clear of the air, is an orbit. */
const ORBITING = 0.8;
const air = (e: { pressure: number }) => e.pressure > BOTTLED;
/** What it would take here (null: nothing: not here). */
function kindHere(
  d: Settings,
  e: {
    flying: boolean;
    situation: string;
    pressure: number;
    orbitSpeed: number;
    g: number;
    radius: number;
    altitude: number;
  },
): string | null {
  if (!e.flying) return null;
  if (d.take === "ground")
    return e.situation === "landed"
      ? "soil"
      : e.situation === "afloat"
        ? "sea"
        : null;
  if (air(e)) return "air";
  return e.orbitSpeed >= ORBITING * Math.sqrt(e.g * (e.radius + e.altitude))
    ? "dust"
    : null;
}
/** A sample bottle or scoop: one thing in it, with where and when. The flight's watch (progress/watch.ts) keeps what is in it with the ship, for jobs. */
export const sample: PartModule<Settings, State> = {
  settings: { label: "Bottle", take: "air" },
  check: (d) =>
    d.take === "air" || d.take === "ground"
      ? undefined
      : 'take must be "air" or "ground"',
  state: () => ({
    full: false,
    note: "",
    kind: "",
    from: "",
    body: -1,
    dir: [0, 0, 0],
    h: 0,
    t: 0,
    region: "",
  }),
  // Every flight starts with it empty: what it holds is of the last one.
  launch: (_, s) => {
    s.full = false;
    s.kind = "";
    s.note = "";
    s.region = "";
  },
  about: (d) =>
    d.take === "ground"
      ? "Takes a scoop of ground, or of sea water"
      : "Takes a bottle of air, or in orbit of what drifts there",
  actions: {
    open: {
      label: (d) => (d.take === "ground" ? "Scoop" : "Open the bottle"),
      hide: (_, s) => s.full,
      note: (_, s) => s.note,
      run(d, s, env) {
        const kind = kindHere(d, env);
        if (!kind) {
          s.note =
            d.take === "ground"
              ? "Only on the ground, or afloat"
              : env.flying && !air(env)
                ? "Too thin for a bottle of air, and dust is only found in orbit"
                : env.flying
                  ? ""
                  : "Only in flight";
          return;
        }
        Object.assign(s, {
          note: "",
          full: true,
          kind,
          from: env.body.name,
          body: env.body.id,
          dir: [...env.place],
          h: Math.round(env.altitude),
          t: env.time,
          region:
            kind === "soil" || kind === "sea"
              ? (regionAt(
                  BODIES[env.body.id],
                  env.place,
                  kind === "sea" ? -1 : env.altitude,
                ) ?? "")
              : "",
        });
      },
    },
    empty: {
      label: () => "Pour it out",
      hide: (_, s) => !s.full,
      run(_, s) {
        s.full = false;
        s.kind = "";
        s.note = "";
      },
    },
  },
  readouts: (_, s) =>
    !s.full
      ? []
      : [
          `${WORDS[s.kind] ?? s.kind}, from ${s.kind === "dust" ? "orbit round" : s.h >= 500 ? `${(s.h / 1000).toFixed(s.h < 10_000 ? 1 : 0)} km over` : "the surface of"} ${s.from}`,
        ],
};
