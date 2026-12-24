/** Lays a city out, so that flying in on one doesn't cost the page a frame. */
import { cityLayout } from "../terrain/cityLayout";
import type { City } from "../terrain/height";

self.onmessage = (e: MessageEvent<City>) => {
  const L = cityLayout(e.data);
  self.postMessage(
    { seed: e.data.seed, L },
    {
      transfer: [L.buildings.buffer, L.roads.buffer, L.plots.buffer],
    },
  );
};
