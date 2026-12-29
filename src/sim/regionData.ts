import type { Region } from "./regionTypes";

/**
 * The regions of the game's own worlds, by name: the first rule that fits wins, and the last has no condition. Heights are
 * in m; "sea" means under the water. A world with none (a star, a gas giant) has no ground to tell apart.
 */
const sea = (name: string): Region => ({ name, sea: true });
const poles = (name: string, from: number): Region[] => [
  { name, lat: [from, 90] },
  { name, lat: [-90, -from] },
];
const high = (name: string, m: number): Region => ({
  name,
  height: [m, 1e6],
});
const low = (name: string, m: number): Region => ({ name, height: [-1e6, m] });
const rest = (name: string): Region => ({ name });

export const OWN_REGIONS: Record<string, Region[]> = {
  Tellus: [
    sea("The Salt Reach"),
    ...poles("Frostmarch", 66),
    high("Cragspine Highlands", 1500),
    rest("Meadowmark"),
  ],
  Selene: [
    low("Mare Serena", -400),
    { name: "Earthward Highlands", lon: [90, -90] },
    rest("Farside Highlands"),
  ],
  Cinder: [high("Cinder Crown", 220), rest("Soot Flats")],
  Pyra: [
    low("Ember Basins", -300),
    high("Basalt Spires", 2200),
    rest("Cooled Plains"),
  ],
  Nimbus: [
    high("Cloudtop Heights", 1500),
    ...poles("Mistcaps", 60),
    rest("Wool Plains"),
  ],
  Ochre: [
    low("Rust Canyons", -1000),
    high("Tawny Tablelands", 4000),
    rest("Dune Sea"),
  ],
  Rime: [
    high("Glasshead Ridges", 1800),
    low("Blue Crackfields", 400),
    rest("Frost Flats"),
  ],
  Lumen: [low("Silver Plains", -400), rest("Pale Uplands")],
  Pulvis: [high("Powder Ridge", 200), rest("Dust Basin")],
  Scoria: [high("Slag Heights", 200), rest("Clinker Flats")],
  Ignis: [
    low("Molten Sinks", -300),
    high("Furnace Peaks", 2200),
    rest("Blackrock Fields"),
  ],
  Glacies: [sea("The Tidal Sea"), rest("Shellplate")],
  Thalassa: [
    sea("Deepwater"),
    ...poles("Coldrim", 66),
    high("Greenspine", 1800),
    rest("Lowland Greens"),
  ],
  Nebula: [high("Highmist", 1500), rest("Hush Plains")],
  Umbra: [low("Black Plains", -400), rest("Gloam Uplands")],
  Errant: [high("Wanderer's Rise", 200), rest("Stray Flats")],
  Pax: [high("Quiet Ridge", 200), rest("Still Basin")],
  Gelu: [high("Gelid Spires", 1800), rest("Hoar Flats")],
  Frigus: [high("Shiver Crests", 1800), rest("Whiteout Plains")],
  Nix: [high("Night Rise", 200), rest("Coal Flats")],
};
