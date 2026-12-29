import { mayNeed } from "../app/applying";
import { byHand, fitSetting } from "../app/deviceTest";
import { VR, type VrView } from "../render/vr";
import { oneRead } from "../render/crewShadow";
import { backendChoice, webgpuVrHere } from "../render/vrBackend";
import { named } from "../app/graphicsFit";
import {
  chose,
  followLevel,
  keepVr,
  LEVEL_HAS,
  vrLook,
  VR_LOOKS,
  vrPrefs,
  vrDrawing,
  vrShadows,
  wantsWarp,
  pickStraight,
  straightPicked,
  type Drawing,
  type VrLook,
} from "../render/vrPrefs";
import {
  addSettings,
  choice,
  onOff,
  settingsChanged,
  type Setting,
} from "./quickSettings";
import { SHARP_STEPS, sharpPicked, sharpness } from "../render/vrSharp";
import { graphicsSettings } from "./graphicsSettings";
import { modSettings } from "./modSettings";

/** The groups, by the same names in the headset, on the cockpit's screens and in the menu. */
const COMFORT = "Comfort";
const GRAPHICS = "Graphics";
/** The choice, as this browser can take it. */
const drawing = (): Drawing => {
  const d = vrDrawing();
  return d !== "webgpu" || webgpuVrHere()
    ? d
    : vrPrefs.warp
      ? "warp"
      : "single";
};
/** What draws is made with the page: a change between these comes with the next load. */
const made = () => (vrDrawing() === "warp" ? "single" : vrDrawing());
/** As the page was loaded. */
const loaded = made();
/** The Drawing went by the level before it was last picked: Cancel hands it back. */
let unpicked = false;
function handBack() {
  if (!unpicked) return;
  vrPrefs.drawing = "single"; // (as it is loaded when not picked)
  followLevel("drawing");
}
/** The sharpness picked last that didn't wait for anything. */
let sharpRan = sharpPicked();
/** A higher sharpness was picked than the session is made for. (On Auto it just comes with the next one.) */
const sharper = (vr?: VrView) =>
  !!vr?.on && !!sharpPicked() && sharpness() > vr.sharp;

/** How it is played in there. */
function comfort(vr?: VrView): Setting[] {
  return [
    onOff(
      "vrEdges",
      COMFORT,
      "Dark edges when moving",
      () => vrPrefs.edges,
      (on) => keepVr({ edges: on }),
    ),
    {
      id: "vrTurn",
      group: COMFORT,
      name: "Turning",
      value: () => (vrPrefs.turn ? `${vrPrefs.turn}°` : "SMOOTH"),
      step: (way) => {
        const all = [0, 30, 45];
        const at = all.indexOf(vrPrefs.turn);
        keepVr({ turn: all[(at + way + all.length) % all.length] });
      },
    },
    onOff(
      "vrSitting",
      COMFORT,
      "Play sitting",
      () => vrPrefs.sitting,
      (on) => {
        keepVr({ sitting: on });
        vr?.recenter();
      },
    ),
    onOff(
      "vrSwap",
      COMFORT,
      "Swap sticks",
      () => vrPrefs.swap,
      (on) => keepVr({ swap: on }),
    ),
    onOff(
      "vrRumble",
      COMFORT,
      "Rumble",
      () => vrPrefs.rumble,
      (on) => keepVr({ rumble: on }),
    ),
  ];
}

/** Said under a value that goes by the level. */
const AUTO = "Auto";
/** What is drawn now: a higher sharpness that was chosen comes with the next session. */
const drawn = (vr?: VrView) =>
  vr?.on ? Math.min(vr.sharp, sharpness()) : sharpness();

/**
 * What the headset draws. vr: the headset while it is on; without one (the menu on the page) the rates are those it last
 * offered. A value is what is drawn now, with "Auto" under it while the level decides.
 */
function graphics(vr?: VrView): Setting[] {
  const rates = vr?.rates ?? vrPrefs.rates;
  /** The rate now (0: the headset hasn't said). */
  const hz = () => vrPrefs.hz || (vr ? vr.rate : LEVEL_HAS[vrLook()].hz);
  return [
    choice(
      "vrLook",
      GRAPHICS,
      "Quality",
      () =>
        (Object.keys(VR_LOOKS) as VrLook[]).map((l): [VrLook, string] => [
          l,
          named(l),
        ]),
      vrLook,
      (level) => {
        keepVr({ level });
        byHand(); // (built on Apply in there, else on the way in)
      },
    ),
    fitSetting(GRAPHICS),
    {
      ...choice(
        "vrSharp",
        GRAPHICS,
        "VR sharpness",
        () =>
          SHARP_STEPS.map((k): [number, string] => [
            k,
            k ? `${Math.round(k * 100)}%` : "Auto",
          ]),
        sharpPicked,
        (k) => {
          if (!sharper(vr)) sharpRan = sharpPicked();
          keepVr({ sharp: k });
          byHand();
        },
      ),
      long: true,
      more: true,
      told: true,
      value: () => `${Math.round(drawn(vr) * 100)}%`,
      note: () => (sharpPicked() ? "" : AUTO),
      about: ["How much of the headset's own resolution is drawn."],
    },
    {
      ...onOff(
        "vrShadows",
        GRAPHICS,
        "Shadows",
        () => vrShadows(),
        (on) => {
          keepVr({ shadows: on });
          // (set to what the level has: it goes by the level again)
          if (on === LEVEL_HAS[vrLook()].shadows) followLevel("shadows");
          byHand();
        },
      ),
      more: true,
      told: true,
      note: () => (chose("shadows") ? "" : AUTO),
    },
    ...(!vr || rates.length > 1
      ? [
          {
            id: "vrRate",
            group: GRAPHICS,
            name: "Refresh rate",
            more: true as const,
            told: true as const,
            value: () => (hz() ? `${Math.round(hz())} Hz` : "AUTO"),
            note: () => (!vrPrefs.hz && hz() ? AUTO : ""),
            step: (way: 1 | -1) => {
              if (!rates.length) return; // (never been in: not known yet)
              const all = [0, ...rates]; // (0: Auto)
              const at = all.findIndex((r) => r >= vrPrefs.hz - 0.5);
              keepVr({ hz: all.at((at + way) % all.length) }); // round: a press on the row only goes up
              vr?.takeRate();
            },
          },
        ]
      : []),
    {
      ...onOff(
        "vrEase",
        GRAPHICS,
        "Drop sharpness when late",
        () => vrPrefs.ease,
        (on) => keepVr({ ease: on }),
      ),
      note: () => (vr && vrPrefs.ease ? vr.ease.told : ""),
      about: [
        "When the graphics chip can't keep up, the picture is a little less sharp for 2 seconds, twice a minute at most. Then it is always back to full.",
      ],
    },
    {
      ...choice(
        "vrDrawing",
        GRAPHICS,
        "Drawing",
        (): [Drawing, string][] => [
          ["multi", "WebGL multipass"],
          ["single", "WebGL single pass"],
          ["warp", "WebGL single pass + Space Warp"],
          ...(webgpuVrHere()
            ? ([["webgpu", "WebGPU multipass"]] as [Drawing, string][])
            : []),
        ],
        drawing,
        (to) => {
          // (nothing of it waits: what it goes back to is what there is now)
          if (made() === loaded && !(vr?.on && wantsWarp() !== vr.warps))
            unpicked = !chose("drawing");
          keepVr(
            to === "warp" || to === "single"
              ? { drawing: to, warp: to === "warp" }
              : { drawing: to },
          );
        },
      ),
      long: true,
      note: () =>
        drawing() === "multi" ? "" : (backendChoice?.multipass ?? ""),
      told: true,
      about: [
        "Space Warp: the game draws half as many pictures and the headset makes up the ones between. Hands lag a little more, and smoke, flames and glass may smear.",
        'It has to be switched on in the headset\'s browser too: open chrome://flags, set "WebXR Space Warp" to Enabled and restart the browser.',
        ...(webgpuVrHere()
          ? [
              "WebGPU is a newer way of drawing VR. On a Quest 3 it doesn't work yet: VR fails to start. It then switches itself off.",
            ]
          : []),
      ],
    },
  ];
}

/** All of VR's own, for the page. */
const all = (vr?: VrView) => [
  ...comfort(vr),
  ...graphics(vr),
  ...modSettings(),
];

/**
 * The graphics and VR settings. While the headset is on, its own stand where the screen's do; on the page of a browser
 * that can go there, under them.
 */
export function vrSettings(vr: VrView | null) {
  const on = () => !!vr?.busy;
  graphicsSettings(on, !VR, () => (vr && on() ? graphics(vr) : []));
  addSettings(() => [
    onOff(
      "vr-straight",
      "Development",
      "Straight into the headset",
      straightPicked,
      pickStraight,
    ),
    onOff(
      "one-read-shadow",
      "Development",
      "One-read shadows",
      oneRead.on,
      oneRead.set,
    ),
    onOff(
      "vr-foveation",
      "Development",
      "Foveation off",
      () => vrPrefs.foveationOff,
      (foveationOff) => {
        keepVr({ foveationOff });
        vr?.foveate();
      },
    ),
  ]);
  mayNeed(
    () => oneRead.on() !== oneRead.loaded() && "reload",
    () => {
      oneRead.set(oneRead.loaded());
      settingsChanged();
    },
  );
  if (!VR) return;
  mayNeed(
    () => made() !== loaded && "reload",
    () => {
      // (single pass is with or without Space Warp, as it was chosen last)
      handBack();
      if (made() !== loaded)
        keepVr({
          drawing:
            loaded !== "single" ? loaded : vrPrefs.warp ? "warp" : "single",
        });
      settingsChanged();
    },
  );
  mayNeed(
    () => !!vr?.on && (wantsWarp() !== vr.warps || sharper(vr)) && "vr",
    () => {
      // (first: Space Warp may only be wanted because of a level that waits)
      if (vrLook() !== vr!.taken) keepVr({ level: vr!.taken });
      if (wantsWarp() !== vr!.warps) handBack();
      if (wantsWarp() !== vr!.warps)
        keepVr({ drawing: vr!.warps ? "warp" : "single", warp: vr!.warps });
      if (sharper(vr!)) keepVr({ sharp: sharpRan });
      settingsChanged();
    },
  );
  mayNeed(
    () => !!vr?.on && vrLook() !== vr.taken && "here",
    () => {
      keepVr({ level: vr!.taken });
      settingsChanged();
    },
    () => {
      vr!.relook();
      settingsChanged();
    },
  );
  addSettings(() => {
    // (its graphics stand among the screen's, given above)
    if (vr && on()) return [...comfort(vr), ...modSettings()];
    let headed = false;
    return all().map((s) => {
      const first = !headed && s.group === GRAPHICS;
      headed ||= first;
      return {
        ...s,
        page: true as const,
        head: first ? "In the headset" : undefined,
      };
    });
  });
}
