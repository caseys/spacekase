/* global ctx */
// In place of Communications: a ship hears the ground when its best open antenna reaches Tellus.
// `replaces` in plugin.json stops our code; `needs` keeps our antennas, which this reads.

const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** How far the ship's open antennas reach, m. 0: none works. */
function reachOf(ship) {
  if (!ship.powered) return 0;
  let best = 0;
  for (const p of ship.parts ?? []) {
    const antenna = p.modules["comms.antenna"];
    if (!antenna) continue;
    // One that folds counts once it is all the way open.
    const fold = p.state[antenna.gate || "deploy"];
    if (!fold || fold.at >= 1) best = Math.max(best, antenna.range);
  }
  return best;
}

/** The signal now: how strong, 0 to 1, and the line it goes by. Null with no flight. */
function signal() {
  const ship = ctx.world.ships?.find((s) => s.flying);
  const home = ctx.world.bodies?.find((b) => b.name === "Tellus");
  const t = ctx.clock.time;
  if (!ship || !home || !ctx.ship.figures || !Number.isFinite(t)) return null;
  const from = ctx.world.positionAt(ship, t);
  const to = ctx.world.positionAt(home, t);
  const reach = reachOf(ship);
  const far = Math.max(0, apart(from, to) - home.radius);
  return { strength: far < reach ? 1 - (far / reach) ** 2 : 0, from, to };
}

function show() {
  const now = signal();
  const on = !!now && now.strength > 0;
  // 1. What it means for the ship: with nobody aboard, no signal is no orders. The game sees to that.
  ctx.ship.set("blackout", now && !on ? {} : null);
  // 2. What the player reads beside the staging panel.
  const value = on ? `${Math.max(1, Math.round(now.strength * 100))}%` : "None";
  const row = { label: "SIGNAL", value, level: now?.strength, low: !on };
  ctx.screen.set("readings", now && { rows: [row] });
  // 3. What the map draws.
  const line = on && { from: now.from, to: now.to, color: 0x59d2ff };
  ctx.screen.set("mapLines", line ? { lines: [line] } : null);
}

ctx.mod.on("begin", () => setInterval(show, 250));

// 4. What an AI agent can ask, under the same name as ours.
ctx.mod.command(
  "signal",
  () => String(Math.round((signal()?.strength ?? 0) * 100)),
  { description: "Strength of the ship's signal, %", readOnly: true },
);
