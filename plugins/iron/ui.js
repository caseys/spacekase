/* global ctx */

const FACTOR = 1.5;
const ENDS = {
  recovered: "Home. Paid and everything.",
  crashed: "Crashed. The ground won.",
  burnt: "Burnt. Too warm.",
  "blew up": "Blew up. Thoroughly.",
  "broke up": "Broke up. In several directions.",
  left: "Left there. It knows what it did.",
  destroyed: "Lost. Details unclear.",
};

let started = false;

ctx.mod.on("begin", () => {
  if (started) return;
  started = true;
  let cleared = false;
  const on = (rule) => ctx.kept.settings[rule] !== false;
  const ends = () => (ctx.kept.world.ends ??= {});

  const show = () => {
    const counts = Object.entries(ends());
    ctx.screen.set("panel", {
      panels: [
        {
          id: "main",
          title: "Iron flight",
          in: ["flight", "builder"],
          rows: [
            {
              kind: "toggle",
              id: "noRevert",
              label: "No going back",
              on: on("noRevert"),
            },
            {
              kind: "toggle",
              id: "dear",
              label: "Parts cost half again",
              on: on("dear"),
            },
            {
              kind: "toggle",
              id: "cleared",
              label: "Docking cleared",
              on: cleared,
            },
            { kind: "heading", text: "Flights" },
            ...(counts.length
              ? counts.map(([why, n]) => ({
                  kind: "value",
                  label: why,
                  value: String(n),
                }))
              : [{ kind: "info", text: "None yet" }]),
          ],
        },
      ],
    });
  };

  const rules = () => {
    ctx.ship.set(
      "noRevert",
      on("noRevert") ? { reason: "Iron flight. No going back." } : null,
    );
    ctx.hangar.set("prices", on("dear") ? { parts: { all: FACTOR } } : null);
  };

  ctx.screen.on("press", ({ id }) => {
    if (id === "cleared") cleared = !cleared;
    else if (id === "noRevert" || id === "dear") {
      ctx.kept.settings[id] = !on(id);
      ctx.kept.save();
      rules();
    } else return;
    show();
  });

  ctx.ship.before("dock", ({ ship }) => {
    const crewed = ctx.world.ships?.find((s) => s.name === ship)?.crewed;
    if (crewed && !cleared) return { refuse: "Docking not cleared" };
  });

  ctx.ship.on("flightEnded", ({ how, why }) => {
    const end = why ?? how;
    ends()[end] = (ends()[end] ?? 0) + 1;
    ctx.kept.save();
    cleared = false;
    ctx.screen.message({ text: ENDS[end] ?? end });
    show();
  });

  rules();
  show();
});
