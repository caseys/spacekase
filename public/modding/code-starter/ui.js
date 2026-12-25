/* global ctx */
// A panel, a button in a part's menu, and a question before launch. No import, no export: `ctx` is in reach.
let boost = false;

// The panel: rows as data. Set it again whenever what it says changes.
function show() {
  const rows = [
    { kind: "toggle", id: "boost", label: "Boost engines", on: boost },
    {
      kind: "toggle",
      id: "solo",
      label: "Solo flights only",
      on: !!ctx.kept.settings.solo,
    },
    {
      kind: "value",
      label: "Launches",
      value: String(ctx.kept.world.launches ?? 0),
    },
  ];
  ctx.screen.set("panel", {
    panels: [
      { id: "main", title: "Code starter", in: ["flight", "builder"], rows },
    ],
  });
}

function setBoost(on) {
  boost = on;
  // A value holds until it is taken back with null, or the mod is switched off.
  ctx.physics.set("thrust", boost ? { factor: 1.2 } : null);
  show();
}

ctx.mod.on("begin", () => {
  show();

  // Every press of a row with an `id` comes back here, from the panel and from the part's menu.
  ctx.screen.on("press", ({ id }) => {
    if (id === "boost") setBoost(!boost);
    if (id === "solo") {
      ctx.kept.settings.solo = !ctx.kept.settings.solo;
      ctx.kept.save();
      show();
    }
  });

  // An engine's menu opens: one more row, below the game's own.
  ctx.ship.on("partMenuFor", ({ index, part }) => {
    if (!part.engine) return;
    const row = { kind: "toggle", id: "boost", label: "Boost", on: boost };
    ctx.ship.set("partMenu", { rows: { [index]: [row] } });
  });

  // Asked before a launch: give back a reason to refuse, or nothing to let it go.
  ctx.ship.before("launch", ({ crew }) => {
    if (!ctx.kept.settings.solo) return;
    if (crew.length > 1) return { refuse: "Solo flights only" };
  });

  ctx.ship.on("launch", () => {
    ctx.kept.world.launches = (ctx.kept.world.launches ?? 0) + 1;
    ctx.kept.save();
    show();
  });
});
