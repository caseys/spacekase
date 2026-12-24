/* global ctx */
// A crewed ship needs a parachute. Uncrewed ships launch freely.
ctx.mod.on("begin", () => {
  ctx.ship.before("launch", (a) => {
    if (a.crew.length && !a.parts.some((p) => p.kind === "chute"))
      return { refuse: "A crew needs a parachute" };
  });
});
