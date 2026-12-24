import { VR, type VrView } from "../render/vr";
import { webgpuVrHere } from "../render/vrBackend";
import { keepVr, vrPrefs } from "../render/vrPrefs";
import { addSettings, choice, onOff, type Setting } from "./quickSettings";
import { SHARP_STEPS, sharpPicked } from "../render/vrSharp";
import { graphicsSettings } from "./graphicsSettings";
import { modSettings } from "./modSettings";

/** The groups, by the same names in the headset, on the cockpit's screens and in the menu. */
const COMFORT = "VR comfort";
const GRAPHICS = "Graphics";
/** What was chosen when the page was loaded, for what only changes with the next load. */
const loadedHigh = vrPrefs.look === "high";
const loaded = {
  multiview: vrPrefs.multiview,
  webgpuTrial: vrPrefs.webgpuTrial,
};
const later = (key: keyof typeof loaded) => () =>
  vrPrefs[key] === loaded[key] ? "" : "Needs a restart";

/** The headset's view, for a row that changes what is on show in it (from the page's menu too). */
let shown: VrView | null = null;

/** How VR is. vr: the headset while it is on; without one (the menu on the page) there is no refresh rate to pick. */
function list(vr?: VrView): Setting[] {
  const tell = (text: string) => vr?.tell(text);
  const rates = vr?.rates ?? [];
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
    {
      id: "vrLook",
      group: GRAPHICS,
      name: "Quality",
      value: () => vrPrefs.look.toUpperCase(),
      // (High has finer planet maps, built once)
      note: () =>
        (vrPrefs.look === "high") === loadedHigh ? "" : "Restart to finish",
      step: (way) => {
        const all = ["low", "medium", "high"] as const;
        const at = all.indexOf(vrPrefs.look) + way;
        keepVr({ look: all[(at + all.length) % all.length] });
        if (shown?.busy) shown.relook(); // (else it is taken up on the way in)
      },
    },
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
        (k) => keepVr({ sharp: k }),
      ),
      long: true,
      about: [
        "How much of the headset's own resolution is drawn. A change takes effect the next time you enter VR.",
      ],
    },
    onOff(
      "vrShadows",
      GRAPHICS,
      "Shadows",
      () => vrPrefs.shadows,
      (on) => keepVr({ shadows: on }),
    ),
    ...(vr && rates.length > 1
      ? [
          {
            id: "vrRate",
            group: GRAPHICS,
            name: "Refresh rate",
            value: () => `${Math.round(vr.rate)} Hz`,
            step: (way: 1 | -1) => {
              const at = rates.findIndex((r) => r >= vr.rate - 0.5);
              const to =
                rates[
                  ((at < 0 ? rates.length - 1 : at) + way + rates.length) %
                    rates.length
                ]; // round: a press on the row only goes up
              keepVr({ hz: to });
              void vr.setRate(to);
            },
          },
        ]
      : []),
    {
      ...onOff(
        "vrMultiview",
        GRAPHICS,
        "Faster drawing (trial)",
        () => vrPrefs.multiview,
        (on) => {
          keepVr({ multiview: on });
          tell("This needs a restart");
        },
      ),
      note: later("multiview"),
    },
    ...(webgpuVrHere()
      ? [
          {
            ...onOff(
              "vrWebgpu",
              GRAPHICS,
              "WebGPU (experimental, broken)",
              () => vrPrefs.webgpuTrial,
              (on) => {
                keepVr({ webgpuTrial: on });
                tell("This needs a restart");
              },
            ),
            note: later("webgpuTrial"),
            about: [
              "A newer way of drawing VR. On a Quest 3 it doesn't work yet: VR fails to start. It then switches itself off; reload the page.",
            ],
          },
        ]
      : []),
    ...modSettings(),
  ];
}

/**
 * The graphics and VR settings. While the headset is on, its own stand where the screen's do; on the page of a browser
 * that can go there, under them.
 */
export function vrSettings(vr: VrView | null) {
  shown = vr;
  const on = () => !!vr?.busy;
  graphicsSettings(on, !VR);
  if (!VR) return;
  addSettings(() => {
    if (vr && on()) return list(vr);
    let headed = false;
    return list().map((s) => {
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
