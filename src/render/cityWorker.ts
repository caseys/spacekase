/** Lays a city out, so that flying in on one doesn't cost the page a frame. */
import { cityLayout, type CityLayout } from "../terrain/cityLayout";
import type { City } from "../terrain/height";

/** What the page builds a city from: its street trees come with the ground (townTrees.ts). */
export type Laid = Omit<CityLayout, "trees">;

self.onmessage = (e: MessageEvent<City>) => {
  const { buildings, roads, plots, nBuildings, nRoads } = cityLayout(e.data);
  const L: Laid = { buildings, roads, plots, nBuildings, nRoads };
  self.postMessage(
    { seed: e.data.seed, L },
    { transfer: [buildings.buffer, roads.buffer, plots.buffer] },
  );
};
