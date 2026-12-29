import * as THREE from "three/webgpu";
import {
  changed,
  levelAA,
  levelRatio,
  LEVELS,
  levelName,
  MOST_PEAK,
  MSAA_OK,
  putBack,
  resChoices,
  setAA,
  setColor,
  setFps,
  setMode,
  setPart,
  setPeak,
  setRes,
  takeUp,
  waits,
  autoLimit,
  frameLimit,
  settings,
  graphicsChanged,
  type AA,
  type Part,
  type Preset,
} from "../quality";
import { rateFor, ratesOf, type Limit } from "./pace";
import { applyVivid, hdrMatters, vividMatters } from "../render/vivid";
import { mayNeed } from "../app/applying";
import { shareSetting } from "../app/deviceTest";
import { normalSetting } from "./normalSetting";
import {
  addSettings,
  choice,
  settingsChanged,
  type Setting,
} from "./quickSettings";

const GRAPHICS = "Graphics";
const levels = (): [Preset, string][] => LEVELS.map((l) => [l, levelName(l)]);

/** The screen's refresh rate, Hz (0: not yet measured): the frame limits offered go by it. */
let screenHz = 0;
export const setScreenHz = (hz: number) => {
  screenHz = hz;
};

let open = false;
const under = (s: Setting): Setting => ({
  ...s,
  more: true,
  shown: () => open && (s.shown?.() ?? true),
});
/** A change by hand of what takes long to build: kept, and taken up with Apply. */
function chose(store: () => void) {
  store();
  settingsChanged();
}
const part = (id: Part, name: string) =>
  under(
    choice(
      id,
      GRAPHICS,
      name,
      levels,
      () => settings.parts[id] ?? settings.mode,
      (l) => chose(() => setPart(id, l, true)),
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
/** 0..1 along the slider for how bright HDR goes, each step as many times brighter as the last. */
const hdrLevel = () => Math.log(settings.peak) / Math.log(MOST_PEAK);
function setHdr(to: number) {
  setPeak(MOST_PEAK ** Math.min(1, Math.max(0, to)));
  applyVivid();
}
const AA_NAMES: [AA, string, string][] = [
  ["fxaa", "FXAA", "A little soft, and quickest"],
  ["smaa", "SMAA", "Smooths the finished picture"],
  ["msaa", "MSAA", "Clean edges"],
  ["both", "Both", "The cleanest edges, and slower"],
];

/**
 * The screen's own picture; a headset has its own (ui/vrSettings.ts): `away` says it is on, and `worn` gives its rows then,
 * which stand where the screen's do.
 */
export function graphicsSettings(
  away: () => boolean,
  rateShown: boolean,
  worn: () => Setting[],
) {
  mayNeed(
    () => !away() && waits() && "here",
    () => {
      putBack();
      settingsChanged();
    },
    () => {
      takeUp();
      settingsChanged();
    },
  );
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
      (l) => chose(() => setMode(l, true)),
    ),
    note: () => (changed() ? "Changed below" : ""),
  };
  const list: Setting[] = [
    level,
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
    part("plants", "Plants and grass"),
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
    {
      id: "hdr",
      group: GRAPHICS,
      name: "HDR brightness",
      ends: ["Off", "Brightest"],
      value: () =>
        settings.peak > 1 ? `${Math.round(hdrLevel() * 100)}%` : "OFF",
      level: hdrLevel,
      slide: setHdr,
      step: (way) => setHdr(Math.round(hdrLevel() * 10 + way) / 10),
      shown: () => hdrMatters() && settings.color === "auto",
    },
  ];
  addSettings(() => {
    // (Bumps are the worlds' own, in a headset too.)
    return [...list.map(flat), ...worn(), normalSetting()];
  });
  addSettings(() => [shareSetting("Development")]);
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
