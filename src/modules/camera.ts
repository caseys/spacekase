import type { ModuleAction, PartModule } from "./types";

type Three = [number, number, number];
/** One place to look from, in the part's own axes. fov: the picture's height in degrees, fovMin the most it zooms in. */
export interface CameraView {
  name: string;
  at: Three;
  dir: Three;
  up: Three;
  fov: number;
  fovMin: number;
  fovMax: number;
}
interface Settings {
  label: string;
  views: CameraView[];
  /** W it takes while looked through. */ watts: number;
}
interface State {
  /** Which view is looked through; -1: none. */ view: number;
  /** The zoom asked for, degrees; 0: the view's own. */ fov: number;
}

/** The view looked through, and how wide it sees; null: none. */
export const viewOf = (d: Settings, s: State) => {
  const v = d.views[s.view];
  return v
    ? { ...v, fov: Math.max(v.fovMin, Math.min(v.fovMax, s.fov || v.fov)) }
    : null;
};

const look = (s: State, view: number) => {
  if (s.view !== view) s.fov = 0;
  s.view = view;
};

const fine = (a: unknown) =>
  Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
const degrees = (x: number) => x >= 0.1 && x <= 160;

/** A camera: the screen shows what it sees. The page draws it (app/frameCamera.ts); here is only which view, and what it takes. */
export const camera: PartModule<Settings, State> = {
  settings: {
    label: "Look through",
    views: [
      {
        name: "Out",
        at: [0.1, 0.1, 0],
        dir: [1, 0, 0],
        up: [0, 1, 0],
        fov: 60,
        fovMin: 20,
        fovMax: 80,
      },
    ],
    watts: 3,
  },
  check: (d) =>
    !Array.isArray(d.views) || !d.views.length || d.views.length > 12
      ? "views must be a list of 1 to 12"
      : !d.views.every(
            (v) =>
              typeof v?.name === "string" &&
              fine(v.at) &&
              fine(v.dir) &&
              fine(v.up) &&
              [v.fov, v.fovMin, v.fovMax].every(degrees) &&
              v.fovMin <= v.fovMax,
          )
        ? "each view needs a name, at, dir, up, fov, fovMin and fovMax"
        : d.watts >= 0 && d.watts <= 1e4
          ? undefined
          : "watts must be 0 to 10000",
  state: () => ({ view: -1, fov: 0 }),
  launch: (_, s) => look(s, -1),
  about: (d) =>
    `Look through it in flight${d.views.length > 1 ? `, ${d.views.length} views` : ""}`,
  actionsOf(d) {
    const one: ModuleAction<Settings, State> = {
      label: (d) => d.label,
      on: (_, s) => s.view >= 0,
      run: (_, s, __, on) => look(s, on ? 0 : -1),
    };
    const many: ModuleAction<Settings, State> = {
      label: (d) => d.label,
      choice: {
        options: (d) => ({
          off: "Off",
          ...Object.fromEntries(d.views.map((v, i) => [String(i), v.name])),
        }),
        value: (_, s) => (s.view >= 0 ? String(s.view) : "off"),
      },
      run: (_, s, __, v) => look(s, v === "off" ? -1 : +v),
    };
    return {
      look: d.views.length > 1 ? many : one,
      zoom: {
        label: () => "Field of view",
        hide: (d, s) => {
          const v = d.views[s.view];
          return !v || v.fovMin === v.fovMax;
        },
        slider: {
          min: 0.5,
          max: 160,
          most: (d) => Math.max(...d.views.map((v) => v.fovMax)),
          step: 0.5,
          unit: "°",
          value: (d, s) => viewOf(d, s)?.fov ?? 60,
        },
        run(d, s, _, fov) {
          s.fov = fov;
          if (viewOf(d, s)) s.fov = viewOf(d, s)!.fov;
        },
      },
    };
  },
  work: (d, s) =>
    s.view >= 0 && d.watts > 0 ? { power: d.watts, rates: {} } : null,
};
