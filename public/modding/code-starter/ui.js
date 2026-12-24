// Runs in the page: menus, sounds, messages, what is drawn.
export default (p) => {
  // Called when something happens.
  p.on("liftoff", (_, ctx) => ctx.message("Off we go"));

  // Called when something comes true.
  p.when("altitude > 10000", (_, ctx) => ctx.message("10 km up"));

  // Changes what the game does: two more rows in an engine's menu.
  p.override("partMenu", (original, { part }, ctx) => {
    if (!part.engine) return original();
    const on = !!ctx.state.boost;
    return [
      ...original(),
      {
        kind: "toggle",
        label: "Boost",
        on,
        act: () => ctx.send("boost", !on),
      },
      { kind: "info", text: `Stages fired: ${ctx.state.staged ?? 0}` },
    ];
  });
};
