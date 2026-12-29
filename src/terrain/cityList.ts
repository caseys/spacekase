import type { Vec3 } from "../sim/vec";

/** What the cities inland are called, in the order they are found in (height.ts). */
export const INLAND = [
  "Meridian",
  "Candlewick",
  "Thistledown",
  "Barley Cross",
  "Elderfold",
  "Tumbledown",
  "Marrowby",
  "Copperhill",
  "Dapple",
  "Kettlebrook",
  "Owlsend",
  "Pennyfield",
  "Sundervale",
  "Applegarth",
];
/** Cities on a coast: the middle of each (on land, near the water), and how far it goes, m. Places looked for by hand: if the continents change, so must these. (Each way is one the continents are looked up at: height.ts, lookedUp.) */
export const PORTS: [name: string, middle: Vec3, r: number][] = [
  ["Gullhaven", [0.99, 0.13895, 0.0245], 2600], // the land nearest to the home island
  ["Saltmarket", [0.95231, -0.19672, -0.23326], 2900],
  ["Lantern Bay", [0.92804, 0.17182, -0.3305], 2800],
  ["Pelican Row", [0.84953, 0.50605, -0.14907], 2200],
  ["Old Mooring", [0.79228, -0.03012, -0.60942], 3200],
  ["Driftwood", [0.71168, -0.63385, 0.3029], 1900],
  ["Cockleshore", [0.29278, 0.18398, 0.93831], 2700],
  ["Far Quay", [0.08719, 0.23728, -0.96752], 2500],
  ["Brinewell", [-0.17452, -0.14918, 0.97329], 3000],
  ["Windlass", [-0.41541, -0.57045, -0.70854], 2300],
  ["Herringbone", [-0.6276, 0.14498, 0.76491], 2800],
  ["Last Light", [-0.83222, -0.4733, 0.28879], 2100],
];
