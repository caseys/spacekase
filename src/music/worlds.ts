/**
 * What makes each world and season sound like itself. A world sets the key, pad tone, tempo, scale and
 * drum pattern; a season tints that near the ground. score.ts applies both over the state's mix.
 */
import type { SeasonName } from "../sim/season";

export interface Flavor {
  semi: number; // key, semitones from D
  pad: "fatsawtooth" | "fattriangle" | "fatsquare" | "fatsine";
  bpm: number;
  cut: number;
  bells: number; // multipliers
  scale: string[]; // bells and the orbit chime
  drums: number[]; // eight eighth-notes of velocity: ascent, re-entry and landing
}
export interface Place {
  world: string;
  look: string;
  season: SeasonName | null;
}

const PENTA = ["D4", "E4", "F#4", "A4", "B4", "D5", "E5", "F#5"];
const MINOR = ["D4", "F4", "G4", "A4", "C5", "D5", "F5", "G5"];
const LYDIAN = ["D4", "E4", "G#4", "A4", "C#5", "D5", "E5", "G#5"];
const HOLLOW = ["D4", "A4", "D5", "E5", "A5", "D6"];
const DUSK = ["D4", "Eb4", "G4", "A4", "Bb4", "D5", "Eb5", "G5"];
const WHOLE = ["D4", "E4", "F#4", "G#4", "A#4", "C5", "D5", "E5"];

const HOME: Flavor = {
  semi: 0,
  pad: "fatsawtooth",
  bpm: 1,
  cut: 1,
  bells: 1,
  scale: PENTA,
  drums: [0.9, 0, 0, 0, 0.9, 0, 0, 0],
};
const GREY: Flavor = {
  semi: -5,
  pad: "fatsine",
  bpm: 0.85,
  cut: 0.8,
  bells: 0.6,
  scale: HOLLOW,
  drums: [1, 0, 0, 0, 0, 0, 0.5, 0],
};
const HOT: Flavor = {
  semi: -4,
  pad: "fatsquare",
  bpm: 1.08,
  cut: 0.7,
  bells: 0.5,
  scale: DUSK,
  drums: [1, 0, 0.6, 0.8, 0, 0.6, 0.9, 0],
};
const ICE: Flavor = {
  semi: 5,
  pad: "fattriangle",
  bpm: 0.9,
  cut: 1.5,
  bells: 1.4,
  scale: LYDIAN,
  drums: [0.9, 0, 0, 0.4, 0, 0, 0.6, 0],
};
const DRY: Flavor = {
  semi: -2,
  pad: "fatsawtooth",
  bpm: 0.95,
  cut: 0.85,
  bells: 0.8,
  scale: MINOR,
  drums: [0.9, 0, 0.5, 0, 0.8, 0.4, 0, 0.5],
};
const STRANGE: Flavor = {
  semi: 3,
  pad: "fattriangle",
  bpm: 1.02,
  cut: 1.2,
  bells: 1.2,
  scale: WHOLE,
  drums: [0.9, 0.3, 0, 0.7, 0, 0.3, 0.8, 0],
};
/** Close to a black hole: far down, slow as a heart, and few bells. */
const ABYSS: Flavor = {
  semi: -10,
  pad: "fatsine",
  bpm: 0.55,
  cut: 0.45,
  bells: 0.35,
  scale: ["D4", "Eb4", "A4", "Bb4", "D5", "Eb5", "A5"],
  drums: [1, 0.55, 0, 0, 0, 0, 0, 0],
};
const GIANT: Flavor = {
  semi: -7,
  pad: "fatsawtooth",
  bpm: 0.8,
  cut: 0.75,
  bells: 0.7,
  scale: MINOR,
  drums: [1, 0, 0, 0.7, 1, 0, 0.6, 0.6],
};

const WORLDS: Record<string, Flavor> = {
  Tellus: HOME,
  Selene: GREY,
  Cinder: HOT,
  Pyra: HOT,
  Nimbus: STRANGE,
  Ochre: DRY,
  Magnus: GIANT,
  Rime: ICE,
};
/** Moons without a sound of their own take one from how they look. */
const LOOKS: Record<string, Flavor> = {
  lava: HOT,
  ice: ICE,
  iceocean: ICE,
  terra: HOME,
  cloud: STRANGE,
  moon: GREY,
  dark: GREY,
  desert: DRY,
  gas: GIANT,
  hole: ABYSS,
};
export const flavorOf = (p: Place | null): Flavor =>
  p ? (WORLDS[p.world] ?? LOOKS[p.look] ?? HOME) : HOME;

export interface Tint {
  semi: number;
  bpm: number;
  cut: number;
  bells: number;
  drone: number;
  wind: number;
  octave: number;
  scale?: string[];
}
export const PLAIN: Tint = {
  semi: 0,
  bpm: 1,
  cut: 1,
  bells: 1,
  drone: 1,
  wind: 0,
  octave: 0,
};
export const SEASONS: Record<SeasonName, Tint> = {
  spring: { ...PLAIN, bpm: 1.05, cut: 1.25, bells: 1.7 },
  summer: { ...PLAIN, cut: 1.1, drone: 1.3, bells: 0.8 },
  fall: { ...PLAIN, semi: -2, bpm: 0.9, cut: 0.75, scale: MINOR },
  winter: {
    ...PLAIN,
    bpm: 0.88,
    cut: 1.4,
    bells: 0.7,
    drone: 0.5,
    wind: 0.14,
    octave: 12,
  },
};
