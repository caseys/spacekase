/* global ctx */
// Reach: spends the ship's delta-v leg by leg on the trip chosen. Runs in a wall, as any added mod would: `ctx` only.
const UP = { name: "Tellus to low orbit", need: 4400 };
const TRIPS = [
  { id: "orbit", name: "Low orbit", legs: [UP] },
  {
    id: "round",
    name: "Round Selene",
    legs: [
      UP,
      { name: "To Selene", need: 1300 },
      { name: "Selene orbit", need: 420 },
      { name: "Home", need: 420 },
    ],
  },
  {
    id: "land",
    name: "Land on Selene",
    legs: [
      UP,
      { name: "To Selene", need: 1300 },
      { name: "Selene orbit", need: 420 },
      { name: "Land", need: 850 },
      { name: "Back up", need: 850 },
      { name: "Home", need: 420 },
    ],
  },
];
const fmt = (n) => Math.round(n).toLocaleString("en-US");

function rows() {
  const trip = TRIPS.find((t) => t.id === ctx.kept.settings.trip) ?? TRIPS[1];
  const out = [
    {
      kind: "choice",
      id: "trip",
      label: "Trip",
      value: trip.id,
      options: TRIPS.map((t) => ({ id: t.id, name: t.name })),
    },
  ];
  const d = ctx.hangar.design;
  if (!d || !d.stages)
    return [...out, { kind: "info", text: "Nothing built yet" }];
  let left = d.delta_v;
  let short = false;
  for (const l of trip.legs) {
    const got = Math.min(left, l.need);
    left -= got;
    const done = got >= l.need;
    short ||= !done;
    out.push({
      kind: "value",
      label: l.name,
      value: `${fmt(got)} / ${fmt(l.need)}`,
      level: got / l.need,
      tone: done ? "good" : got > 0 ? "warn" : "bad",
    });
  }
  const total = trip.legs.reduce((s, l) => s + l.need, 0);
  out.push({
    kind: "value",
    label: short ? "Falls short" : "All the way home",
    value: `${fmt(d.delta_v)} / ${fmt(total)} m/s`,
    tone: short ? "bad" : "good",
  });
  const first = d.stages[0];
  if (first && first.thrust_to_weight_sea < 1)
    out.push({
      kind: "info",
      text: `Too little thrust at liftoff: ${first.thrust_to_weight_sea.toFixed(2)}`,
      tone: "bad",
    });
  for (const t of d.problems.slice(0, 2))
    out.push({ kind: "info", text: t, tone: "warn" });
  return out;
}

let shown = "";
function show() {
  const panels = [
    {
      id: "reach",
      title: "Reach",
      in: ["builder"],
      about: [
        "Spends the ship's delta-v leg by leg on the trip chosen, and shows where the fuel runs out.",
        "Figures are rough: Tellus ground to low orbit 4,400 m/s, low orbit to Selene 1,300, into orbit round Selene 420, landing 850, back up 850, home from Selene orbit 420.",
      ],
      rows: rows(),
    },
  ];
  const now = JSON.stringify(panels);
  if (now === shown) return;
  shown = now;
  ctx.screen.set("panel", { panels });
}

ctx.mod.on("begin", () => {
  ctx.hangar.on("design", show);
  ctx.screen.on("press", (e) => {
    if (e.id !== "trip") return;
    ctx.kept.settings.trip = e.value;
    ctx.kept.save();
    show();
  });
  show();
});
