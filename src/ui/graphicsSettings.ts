import * as THREE from "three/webgpu";
import {
  changed,
  levelAA,
  levelRatio,
  LEVELS,
  MSAA_OK,
  PRESETS,
  resChoices,
  setAA,
  setColor,
  setFps,
  setMode,
  setPart,
  setRes,
  autoLimit,
  frameLimit,
  settings,
  graphicsChanged,
  type AA,
  type Part,
  type Preset,
} from "../quality";
import { rateFor, ratesOf, type Limit } from "./pace";
import { vividMatters } from "../render/vivid";
import { normalSetting } from "./normalSetting";
import { addSettings, choice, type Setting } from "./quickSettings";

const GRAPHICS = "Graphics";
const word = (s: string) => s[0].toUpperCase() + s.slice(1);
const levels = (): [Preset, string][] => LEVELS.map((l) => [l, word(l)]);

/** What the Auto button does (main.ts), and what it last said. */
let measure: (() => Promise<string>) | null = null;
let said = "";
let measuring = false;
export const setAutoLevel = (f: () => Promise<string>) => {
  measure = f;
};
function auto() {
  if (measuring || !measure) return;
  measuring = true;
  said = "Measuring…";
  graphicsChanged();
  void measure()
    .catch(() => "That didn't work. Nothing was changed.")
    .then((result) => {
      said = result;
      measuring = false;
      graphicsChanged();
    });
}

/** The screen's refresh rate, Hz (0: not yet measured): the frame limits offered go by it. */
let screenHz = 0;
export const setScreenHz = (hz: number) => {
  screenHz = hz;
};

/** What the game was started with, for the things that are built once. */
const started = { mode: settings.mode, plants: settings.parts.plants };
/** Whether the level picked differs in something built once: planet maps, smoke, wrecks, smooth edges in the cockpit. */
function halfTaken() {
  const is = PRESETS[settings.mode];
  const was = PRESETS[started.mode];
  return (
    (["atlasRes", "smokeN", "wreckFire", "wreckSmoke"] as const).some(
      (k) => is[k] !== was[k],
    ) || is.msaa > 0 !== was.msaa > 0
  );
}

let open = false;
const under = (s: Setting): Setting => ({
  ...s,
  more: true,
  shown: () => open && (s.shown?.() ?? true),
});
const part = (id: Part, name: string) =>
  under(
    choice(
      id,
      GRAPHICS,
      name,
      levels,
      () => settings.parts[id] ?? settings.mode,
      (l) => setPart(id, l),
    ),
  );

const ratio = (r: number) => `${+r.toFixed(2)}×`;
/** The resolutions there are, and the level's own where it is none of them. */
function resolutions(): [typeof settings.res, string, string?][] {
  const of = resChoices().map((r): [typeof settings.res, number] => [
    r,
    Number(r),
  ]);
  const own = levelRatio();
  const at = of.findIndex(([, r]) => r === own);
  if (at >= 0) of[at] = ["auto", own];
  else of.push(["auto", own]);
  return of.sort((a, b) => a[1] - b[1]).map(([v, r]) => [v, ratio(r)]);
}
const AA_NAMES: [AA, string, string][] = [
  ["fxaa", "FXAA", "A little soft, and quickest"],
  ["smaa", "SMAA", "Smooths the finished picture"],
  ["msaa", "MSAA", "Clean edges"],
  ["both", "Both", "The cleanest edges, and slower"],
];

/** The screen's own picture; a headset has its own (ui/vrSettings.ts), and `away` says it is on. */
export function graphicsSettings(away: () => boolean, rateShown: boolean) {
  const flat = (s: Setting): Setting => ({
    ...s,
    shown: () => !away() && (s.shown?.() ?? true),
  });
  const level: Setting = {
    ...choice(
      "quality",
      GRAPHICS,
      "Quality",
      levels,
      () => settings.mode,
      (l) => {
        if (!measuring) setMode(l);
      },
    ),
    note: () =>
      halfTaken() ? "Restart to finish" : changed() ? "Changed below" : "",
  };
  const list: Setting[] = [
    level,
    {
      id: "auto",
      group: GRAPHICS,
      name: "Auto",
      page: true,
      button: true,
      value: () => "",
      step: auto,
      note: () => said,
    },
    {
      id: "details",
      group: GRAPHICS,
      name: "Details",
      fold: true,
      value: () => (open ? "ON" : "OFF"),
      step: () => {
        open = !open;
        graphicsChanged();
      },
    },
    under(
      choice(
        "res",
        GRAPHICS,
        "Resolution",
        resolutions,
        () => {
          const r = settings.res;
          return r !== "auto" && Number(r) === levelRatio() ? "auto" : r;
        },
        setRes,
      ),
    ),
    under(
      choice(
        "aa",
        GRAPHICS,
        "Anti-aliasing",
        () => AA_NAMES.filter(([v]) => MSAA_OK || v === "fxaa" || v === "smaa"),
        () => (settings.aa === "auto" ? levelAA() : settings.aa),
        (v) => setAA(v === levelAA() ? "auto" : v),
      ),
    ),
    part("shadows", "Shadows"),
    part("clouds", "Clouds"),
    {
      ...part("plants", "Plants and grass"),
      note: () =>
        settings.parts.plants === started.plants ? "" : "Restart to finish",
    },
    {
      ...choice<Limit>(
        "fps",
        GRAPHICS,
        "", // (named below, once the screen is known)
        () => {
          const usual = rateFor(screenHz, autoLimit());
          return ratesOf(screenHz).map((r) => [
            r === usual ? "auto" : r === screenHz ? "max" : r,
            String(Math.round(r)),
          ]);
        },
        () => {
          const r = rateFor(screenHz, frameLimit());
          return r === rateFor(screenHz, autoLimit())
            ? "auto"
            : r === screenHz
              ? "max"
              : r;
        },
        setFps,
      ),
      page: true,
      shown: () => rateShown && screenHz > 0,
      get name() {
        return `Frame limit · ${screenHz} Hz screen`;
      },
    },
    {
      ...choice<typeof settings.color>(
        "color",
        GRAPHICS,
        "Color",
        () => [
          ["auto", "Vivid", "Stronger colors, and a brighter sun and flames"],
          ["standard", "Standard", "As on an ordinary screen"],
        ],
        () => settings.color,
        setColor,
      ),
      shown: vividMatters,
    },
  ];
  addSettings(() => [...list, normalSetting()].map(flat));
}

/** What the graphics settings come to on this screen. */
export function gfxInfo(renderer: THREE.WebGPURenderer) {
  const gpu = (renderer.backend as { isWebGPUBackend?: boolean })
    .isWebGPUBackend
    ? "WebGPU"
    : "WebGL2";
  const px = renderer.getDrawingBufferSize(new THREE.Vector2());
  return `${gpu} · quality ${settings.mode}\n${px.x} × ${px.y} (${+renderer.getPixelRatio().toFixed(2)}×)`;
}
