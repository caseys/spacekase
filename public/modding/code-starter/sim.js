// Runs where the flight is worked out: forces, fuel, heat. ui.js sees what is in ctx.state.
export default (p) => {
  p.on("start", (_, ctx) => {
    ctx.state.boost = false;
    ctx.state.staged = 0;
  });
  p.on("stage", (_, ctx) => {
    ctx.state.staged++;
  });

  // Sent by the switch in ui.js.
  p.onMessage("boost", (on, ctx) => {
    ctx.state.boost = on;
    ctx.say(on ? "Boost on" : "Boost off");
  });

  // 20% more thrust while boost is on.
  p.override("thrust", (original, _, ctx) =>
    ctx.state.boost ? original() * 1.2 : original(),
  );
};
