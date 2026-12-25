/** The radio on the mission board (consoles.ts): what is heard, how loud, and what is let through. src/audio/radio.ts works it. */
import type { Drafted, Item } from "./consoles";
import { GREEN, SAND } from "./consoles";

/** How tall its plate is, mm. */
export const RADIO_H = 156;
/** Its things, from 165 mm down the board. H: the board's height, mm. */
export const radioPlate = ({ at, plate, key }: Drafted, H: number): Item[] => [
  plate(165, RADIO_H, "RADIO", SAND, {
    sym: "radio",
    grille: [90, 211 - H / 2, 30, 56],
  }),
  {
    kind: "dial",
    ...at(18.5, 181, 60, 60),
    r: 0.028,
    title: "SIGNAL",
    read: "signal",
    marks: [
      [0, "0"],
      [0.5, "5"],
      [1, "9"],
    ],
  },
  {
    kind: "knob",
    ...at(106, 205, 0, 0),
    label: "VOLUME",
    act: "volume",
    read: "volume",
    ends: ["LO", "HI"],
  },
  {
    kind: "knob",
    ...at(170, 205, 0, 0),
    label: "SQUELCH",
    act: "squelch",
    read: "squelch",
    ends: ["OPEN", "SHUT"],
  },
  key(
    18.5,
    249,
    72,
    30,
    "RADIO",
    "voice",
    SAND,
    { lay: "side", sym: "radio" },
    "voice",
  ),
  key(96, 249, 40, 30, "HEARD", undefined, SAND, undefined, "heard"),
  key(141, 249, 40, 30, "HOME", undefined, GREEN, undefined, "home"),
  key(186, 249, 35, 30, "ANT", undefined, GREEN, undefined, "antennas"),
  // Lit while the ship can be recovered where it is.
  key(
    18.5,
    283,
    202.5,
    30,
    "RECOVER SHIP",
    "recover",
    SAND,
    undefined,
    "recover",
  ),
];
