/* global ctx */
// Reach: spends the ship's delta-v leg by leg on the trip chosen. Runs in a wall, as any added mod would: `ctx` only.
const TRIPS = [
  { id: "orbit", name: "Low orbit", legs: ["up"] },
  { id: "round", name: "Round Selene", legs: ["up", "out", "in", "home"] },
  {
    id: "land",
    name: "Land on Selene",
    legs: ["up", "out", "in", "down", "back", "home"],
  },
];
/** Each leg's name and what it costs, m/s, by the game's own figures: null until it told them, or where it has none. */
let legs = null;
function figures({ bodies }) {
  const by = (name) => bodies?.find((b) => b.name === name);
  const [home, selene] = [by("Tellus"), by("Selene")];
  if (!home || !selene) return;
  const { leave, enter } = selene.trip_cost ?? {};
  legs = {
    up: { name: "Tellus to low orbit", need: home.to_orbit },
    out: { name: "To Selene", need: leave },
    in: { name: "Selene orbit", need: enter },
    down: { name: "Land", need: selene.land_cost },
    back: { name: "Back up", need: selene.to_orbit },
    home: { name: "Home", need: enter },
  };
}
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
  const way = trip.legs.map((l) => legs?.[l]);
  if (!way.every((l) => Number.isFinite(l?.need)))
    return [...out, { kind: "info", text: "No figures for this trip yet" }];
  let left = d.delta_v;
  let short = false;
  for (const l of way) {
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
  const total = way.reduce((s, l) => s + l.need, 0);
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
        "The figures are for a trip flown well, with nothing to spare.",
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
  // (they stay as they are while the game runs)
  const told = (is) => {
    figures(is);
    if (!legs) return;
    heard();
    show();
  };
  const heard = ctx.world.on("bodies", told);
  // (refused while the game is loading: then the news brings them)
  ctx.world.read({ what: "bodies" }).then(told, () => {});
  ctx.hangar.on("design", show);
  ctx.screen.on("press", (e) => {
    if (e.id !== "trip") return;
    ctx.kept.settings.trip = e.value;
    ctx.kept.save();
    show();
  });
  show();
});
