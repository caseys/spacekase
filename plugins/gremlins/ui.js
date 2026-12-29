/* global ctx */

const TICK = 5;
// Mean real seconds between gremlins.
const RATES = { off: 0, rare: 600, often: 120 };
const LASTS = 5 * 60;
const MEAN = ["engine", "chute"];
const WHY = [
  "A gremlin is sitting on it",
  "Somebody fed it crumbs",
  "Unplugged, then lost the plug",
  "It is on a break",
  "Teeth marks",
];

let started = false;

ctx.mod.on("begin", () => {
  if (started) return;
  started = true;
  let last = ctx.clock.time;

  const flown = () => ctx.world.ships?.find((s) => s.flying);
  const here = () => {
    const state = ctx.kept.world.broken;
    return state && state.ship === flown()?.name
      ? Object.entries(state.parts)
      : [];
  };
  const rate = () => ctx.kept.settings.rate ?? "rare";

  const show = () =>
    ctx.screen.set("panel", {
      panels: [
        {
          id: "main",
          title: "Gremlins",
          in: ["flight"],
          rows: [
            {
              kind: "choice",
              id: "rate",
              label: "How often",
              value: rate(),
              options: [
                { id: "off", name: "Off" },
                { id: "rare", name: "Rare" },
                { id: "often", name: "Often" },
              ],
            },
            {
              kind: "toggle",
              id: "mean",
              label: "Mean",
              on: !!ctx.kept.settings.mean,
            },
            ...(here().length
              ? here().map(([, p]) => ({
                  kind: "info",
                  text: `${p.name}: ${p.why}`,
                  tone: "bad",
                }))
              : [{ kind: "info", text: "All quiet. Suspicious." }]),
          ],
        },
      ],
    });

  const apply = () => {
    const list = here();
    ctx.physics.set(
      "faults",
      list.length
        ? {
            parts: Object.fromEntries(list.map(([n, p]) => [n, p.kind])),
            why: list.at(-1)[1].why,
          }
        : null,
    );
    ctx.clock.set(
      "warpLimit",
      list.length ? { most: 4, reason: "Gremlins aboard" } : null,
    );
    show();
  };

  const clear = (text) => {
    if (!ctx.kept.world.broken) return;
    delete ctx.kept.world.broken;
    ctx.kept.save();
    apply();
    if (text) ctx.screen.message({ text });
  };

  const strike = () => {
    const ship = flown()?.name;
    if (!ship) return;
    const broken = here();
    const choices = (ctx.ship.parts ?? []).flatMap(({ part, name, faults }) =>
      broken.some(([n]) => n === String(part))
        ? []
        : faults
            .filter((kind) => ctx.kept.settings.mean || !MEAN.includes(kind))
            .map((kind) => ({ n: part, kind, name })),
    );
    if (!choices.length) return;
    const pick = choices[Math.floor(Math.random() * choices.length)];
    const why = WHY[Math.floor(Math.random() * WHY.length)];
    if (ctx.kept.world.broken?.ship !== ship)
      ctx.kept.world.broken = { ship, parts: {} };
    ctx.kept.world.broken.parts[pick.n] = {
      kind: pick.kind,
      name: pick.name,
      why,
      until: ctx.clock.time + LASTS,
    };
    ctx.kept.save();
    apply();
  };

  const onPad = () => ctx.ship.figures?.situation === "on the pad";

  const tick = () => {
    const now = ctx.clock.time;
    const moved = now > last;
    last = now;
    const gone = here().filter(([, p]) => now >= p.until);
    for (const [n] of gone) delete ctx.kept.world.broken.parts[n];
    if (gone.length) ctx.kept.save();
    apply();
    const mean = RATES[rate()];
    if (
      moved &&
      mean &&
      ctx.ship.figures &&
      !onPad() &&
      Math.random() < TICK / mean
    )
      strike();
  };

  ctx.ship.on("launch", () => clear());
  // The list of parts changes, so their numbers can't be trusted.
  for (const news of [
    "dock",
    "undock",
    "broken",
    "tornOff",
    "destroyed",
    "flightEnded",
  ])
    ctx.ship.on(news, () => clear());
  ctx.ship.on("stage", ({ detaches }) => detaches && clear());

  ctx.ship.on("crewActionsFor", () =>
    ctx.ship.set("crewActions", {
      actions: here().length
        ? [{ key: "G", id: "mend", label: "Evict gremlin", gesture: "work" }]
        : [],
    }),
  );
  ctx.ship.set("autoSteps", {
    steps: [{ id: "shoo", label: "Shoo gremlins" }],
  });
  ctx.ship.on("autoStepRun", ({ id }) => {
    if (id === "shoo" && here().length) clear("Gremlins shooed");
  });
  ctx.screen.on("press", ({ id, value }) => {
    if (id === "mend" && here().length) return clear("Gremlin evicted");
    if (id === "rate") ctx.kept.settings.rate = value;
    else if (id === "mean") ctx.kept.settings.mean = !ctx.kept.settings.mean;
    else return;
    ctx.kept.save();
    show();
  });

  setInterval(tick, TICK * 1000);
  apply();
});
