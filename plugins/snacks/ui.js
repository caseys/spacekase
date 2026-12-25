/* global ctx */

const HOUR = 3600;
const HUNGRY = 6 * HOUR;
const GRUMPY = 24 * HOUR;

let started = false;

ctx.mod.on("begin", () => {
  if (started) return;
  started = true;
  const item = `${ctx.mod.id}.snack`;
  const people = () => ctx.ship.carried?.people ?? [];
  const ate = () => (ctx.kept.world.ate ??= {});

  const rows = () => {
    const now = ctx.clock.time;
    if (typeof now !== "number") return [];
    let fresh = false;
    const list = people().map(({ who }) => {
      if (ate()[who] === undefined) {
        ate()[who] = now;
        fresh = true;
      }
      const since = Math.max(0, now - ate()[who]);
      const hours = Math.floor(since / HOUR);
      const minutes = Math.floor(since / 60) % 60;
      const row = {
        kind: "value",
        label: who,
        value: hours ? `${hours} h ${minutes} min` : `${minutes} min`,
      };
      if (since >= GRUMPY) return { ...row, value: "Grumpy", tone: "bad" };
      return since >= HUNGRY ? { ...row, tone: "warn" } : row;
    });
    if (fresh) ctx.kept.save();
    return list;
  };

  const show = () =>
    ctx.screen.set("panel", {
      panels: [
        {
          id: "main",
          title: "Snacks",
          in: ["flight"],
          rows: [
            { kind: "info", text: "Since last snack" },
            ...rows(),
            { kind: "button", id: "hand", label: "Hand out snacks" },
          ],
        },
      ],
    });

  const handOut = async () => {
    for (const { who, things } of people()) {
      if (things.some((t) => t.id === item && t.count > 0)) continue;
      try {
        await ctx.ship.giveItem({ item, to: who, count: 1 });
      } catch (error) {
        ctx.screen.message({ text: `${who}: ${error.message ?? error}` });
      }
    }
  };

  ctx.screen.on("press", ({ id }) => {
    if (id === "hand") handOut();
  });
  ctx.ship.on("itemUsed", ({ id, who }) => {
    if (id !== item || typeof ctx.clock.time !== "number") return;
    ate()[who] = ctx.clock.time;
    ctx.kept.save();
    show();
  });
  ctx.ship.on("carried", show);
  setInterval(show, 5000);
  show();
});
