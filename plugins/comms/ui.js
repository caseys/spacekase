/* global ctx */
// Communications: who can hear whom, and what that means for a ship flown. Runs in a wall, as any added mod would: `ctx` only.
// A probe takes no orders without a signal to the ground (directly, or through relays or a crewed ship), its antennas open by
// themselves when it has been cut off for a while, and the map shows the links. The antenna's own part is parts.ts (module).

/** Cut off this long, game seconds, a probe opens its antennas by itself. */
const ALONE = 60;
/** The forecast looks at this interval, s, and then closer where it changes. */
const STEP = 60;
/** Changes told of, at most. */
const TOLD = 4;
/** Looks between two pauses, so that the game goes on being drawn. */
const AT_ONCE = 40;

let stations = true;
let net = null;
let heard = null;
let lostAt = 0;
let workedOut = -Infinity;
let shown = false;
let ready = false;
/** The coming change in the signal is looked up this far ahead, s, when it is soon. */
const SOON = 60;
/** How far ahead a blackout's end is looked for, s. */
const FAR = 12 * 3600;
/** Seconds the blackout lasts from when it was last worked out, or null when not known (it burns, or won't end). */
let lengthNow = null;
let owe = false;
let scanning = false;
let lookedAt = -Infinity;
let toldAt = -Infinity;
const announced = new Set();

const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const selfId = "self";

/** How far a ship's radios reach, m: the best of those that are open. 0: none work. */
function rangeOf(s) {
  if (!s.powered) return 0;
  return (s.parts ?? []).reduce(
    (best, p) =>
      p.state[p.modules["comms.antenna"]?.gate || "deploy"]?.at < 1
        ? best
        : Math.max(best, p.modules["comms.antenna"]?.range ?? 0),
    0,
  );
}

/** The bodies as they are at time t, for hiding one thing behind another. */
const bodiesAt = (t) =>
  ctx.world.bodies.map((b) => ({
    id: b.id,
    radius: b.radius,
    position: ctx.world.positionAt(b, t),
  }));

/** Everything with a radio at time t: the ground (Tellus all round, or the sites), and the ships that have one. */
function nodesOf(t, bodies, ships) {
  const out = [];
  const home = ctx.world.bodies.find((b) => b.name === "Tellus");
  if (stations && home) {
    out.push({
      id: "tellus",
      name: "Tellus",
      at: bodies.find((b) => b.id === home.id).position,
      range: Infinity,
      ground: true,
      round: { body: home.id, radius: home.radius },
    });
  }
  for (const s of ctx.world.sites) {
    if (!stations || s.body !== home?.id) {
      out.push({
        id: `site ${s.id}`,
        name: s.name,
        thing: s,
        at: ctx.world.positionAt(s, t),
        range: Infinity,
        ground: true,
      });
    }
  }
  for (const s of ships) {
    out.push({
      id: s.flying ? selfId : s.id,
      name: s.name,
      thing: s,
      at: ctx.world.positionAt(s, t),
      range: rangeOf(s),
      ground: false,
    });
  }
  return out;
}
/** The ships worth a node: those with a radio, and the one flown. */
const radioShips = () =>
  ctx.world.ships.filter((s) => s.flying || rangeOf(s) > 0);

/** Is there a planet or moon between them? */
function hidden(a, b, bodies) {
  const d = [b.at[0] - a.at[0], b.at[1] - a.at[1], b.at[2] - a.at[2]];
  const dd = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  if (!dd) return false;
  return bodies.some((o) => {
    if (o.id === a.round?.body || o.id === b.round?.body) return false;
    const k = Math.max(
      0,
      Math.min(
        1,
        ((o.position[0] - a.at[0]) * d[0] +
          (o.position[1] - a.at[1]) * d[1] +
          (o.position[2] - a.at[2]) * d[2]) /
          dd,
      ),
    );
    // A little under its surface, so ground lower than the mean doesn't hide what stands on it.
    return (
      apart(o.position, [
        a.at[0] + d[0] * k,
        a.at[1] + d[1] * k,
        a.at[2] + d[2] * k,
      ]) <
      o.radius * 0.998
    );
  });
}

function link(a, b, bodies) {
  const reach = Math.min(a.range, b.range);
  const d = Math.max(
    0,
    apart(a.at, b.at) - (a.round?.radius ?? 0) - (b.round?.radius ?? 0),
  ); // each has to reach the other
  if (d > reach || !reach || hidden(a, b, bodies)) return null;
  return { a, b, strength: 1 - (d / reach) ** 2 };
}

/** Who can hear whom, and the way from the flown ship to the ground with the strongest weakest link. */
function network(nodes, bodies) {
  const links = [];
  nodes.forEach((a, i) =>
    nodes.slice(i + 1).forEach((b) => {
      if (a.ground && b.ground) return;
      const l = link(a, b, bodies);
      if (l) links.push(l);
    }),
  );
  const best = new Map([[selfId, { s: 1, hops: 0, via: null, from: null }]]);
  const done = new Set();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (;;) {
    let id = null;
    for (const [k, v] of best) {
      if (
        !done.has(k) &&
        (id === null ||
          v.s > best.get(id).s ||
          (v.s === best.get(id).s && v.hops < best.get(id).hops))
      ) {
        id = k;
      }
    }
    if (id === null) return { nodes: byId, links, path: null };
    done.add(id);
    const here = best.get(id);
    if (byId.get(id)?.ground) {
      const path = [];
      for (let k = here; k.via; k = best.get(k.from)) path.unshift(k.via);
      return { nodes: byId, links, path };
    }
    for (const l of links) {
      const to = l.a.id === id ? l.b.id : l.b.id === id ? l.a.id : null;
      if (to === null || done.has(to)) continue;
      const s = Math.min(here.s, l.strength);
      const was = best.get(to);
      if (!was || s > was.s || (s === was.s && here.hops + 1 < was.hops)) {
        best.set(to, { s, hops: here.hops + 1, via: l, from: id });
      }
    }
  }
}

const told = () =>
  ctx.world.ships &&
  ctx.world.bodies &&
  ctx.world.sites &&
  ctx.ship.figures &&
  Number.isFinite(ctx.clock.time);
const flown = () => ctx.world.ships.find((s) => s.flying);
const crewed = () => !!flown()?.crewed;
const weakest = (n) => Math.min(...n.path.map((l) => l.strength));

/** Worked out anew a few times a second, and also when asked behind another tab, where no frames are drawn. */
function netNow() {
  const now = performance.now();
  if (!net || now - workedOut > 240) {
    workedOut = now;
    const t = ctx.clock.time;
    const bodies = bodiesAt(t);
    net = network(nodesOf(t, bodies, radioShips()), bodies);
  }
  return net;
}
const reset = () => {
  net = null;
  heard = null;
};

/** What the screen shows of it, set when it changes: a few times a second while a flight goes on. */
function refresh() {
  if (!ready || !told()) return say(false);
  const fig = ctx.ship.figures;
  if (!fig || fig.situation === "destroyed" || !flown()) return say(false);
  const on = !!netNow().path;
  const crew = crewed();
  if (on !== heard) {
    if (!on) {
      lostAt = ctx.clock.time;
      lengthNow = null;
    }
    // Not under fast time warp, where it comes and goes with every orbit, nor of a ship that stands on the ground. A pilot aboard hears no Capcom.
    if (
      !crew &&
      fig.situation !== "on the pad" &&
      fig.situation !== "on the ground" &&
      (heard !== null || !on) &&
      ctx.clock.warp <= 100
    ) {
      if (on) capcom("Signal back. Good to hear you!");
      else if (ctx.clock.time - toldAt < 150)
        owe = false; // (said just before)
      else if (looker())
        owe = true; // (said once its length is worked out)
      else capcom("Signal lost. A burn set to Auto still goes ahead");
    }
    heard = on;
  }
  if (!on && !crew && fig.pressure === 0 && ctx.clock.time - lostAt > ALONE)
    openUp();
  say(true);
}

/** What Capcom says: shown as the game shows its own, from Capcom (a recorded voice for each line comes later). */
const capcom = (text) => void ctx.screen.message({ text, from: "Capcom" });
const words = (s) => {
  if (s < 90) return `${Math.round(s)} seconds`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minutes`;
  const h = Math.floor(m / 60);
  return `${h} hour${h > 1 ? "s" : ""}${m % 60 ? ` ${m % 60} minutes` : ""}`;
};

/** How strong the signal will be at a time (0 none), as the ship coasts now; null once it has come down. A function only while it coasts. */
function looker() {
  const fig = ctx.ship.figures;
  if (
    !told() ||
    !fig ||
    !flown() ||
    fig.situation !== "coasting" ||
    fig.throttle > 0
  )
    return null;
  const ships = radioShips();
  return (t) => {
    const bodies = bodiesAt(t);
    const nodes = nodesOf(t, bodies, ships);
    const me = nodes.find((n) => n.id === selfId);
    if (!me || bodies.some((b) => apart(me.at, b.position) < b.radius))
      return null;
    const { path } = network(nodes, bodies);
    return path ? weakest({ path }) : 0;
  };
}

/** Seconds after `from` that the signal next comes or goes, within `within` s; null: it doesn't (or the ship comes down). */
async function ahead(look, from, within) {
  const had = look(from) > 0;
  let t = from;
  for (let n = 1; ; n++) {
    const next = from + n * STEP;
    if (next > from + within) return null;
    const x = look(next);
    if (x === null) return null;
    if (x > 0 !== had) {
      let lo = t;
      let hi = next;
      while (hi - lo > 1) {
        const mid = (lo + hi) / 2;
        if ((look(mid) ?? 0) > 0 === had) lo = mid;
        else hi = mid;
      }
      return hi - from;
    }
    t = next;
    if (n % AT_ONCE === 0) await new Promise((r) => setTimeout(r));
  }
}

/** A few seconds apart: how long the blackout lasts, and Capcom's word before one begins. Worked out from the orbit, so it is the same each time. */
async function watch() {
  if (scanning || !ready || !told() || !flown()) return;
  const now = performance.now();
  if (now - lookedAt < 3000) return;
  lookedAt = now;
  const look = looker();
  if (!look) {
    lengthNow = null;
    return;
  }
  scanning = true;
  try {
    const t0 = ctx.clock.time;
    if (!(look(t0) > 0)) {
      const back = await ahead(look, t0, FAR);
      lengthNow = back === null ? null : Math.round(back / 60) * 60;
      if (owe && !crewed()) {
        owe = false;
        capcom(
          back === null
            ? "Signal lost. We'll be listening!"
            : `Signal lost. See you in ${words(back)}!`,
        );
      }
    } else {
      lengthNow = null;
      if (!crewed() && ctx.clock.warp <= 100) {
        const soon = await ahead(look, t0, SOON);
        if (soon !== null) {
          const key = Math.round((t0 + soon) / 60);
          if (!announced.has(key)) {
            announced.add(key);
            toldAt = ctx.clock.time;
            const back = await ahead(look, t0 + soon + 1, FAR);
            capcom(
              `Signal lost in ${words(soon)}. ${back === null ? "We'll be listening!" : `See you in ${words(back)}!`}`,
            );
          }
        }
      }
    }
  } finally {
    scanning = false;
  }
}

/** Closed antennas would leave a probe cut off for good. */
function openUp() {
  const me = flown();
  if (!me?.powered) return;
  const shut = me.parts.filter(
    (x) =>
      x.modules["comms.antenna"] &&
      x.state[x.modules["comms.antenna"].gate || "deploy"] &&
      !x.state[x.modules["comms.antenna"].gate || "deploy"].open,
  );
  for (const x of shut)
    void ctx.ship
      .usePart({
        part: x.index,
        control:
          x.modules[x.modules["comms.antenna"].gate || "deploy"]?.label ??
          "Open",
        value: "on",
      })
      .catch(() => {});
  if (shut.length)
    void ctx.screen.message({
      text: "Cut off: the probe is opening its antennas",
    });
}

function readouts() {
  if (!net.path) {
    const me = flown();
    return [
      {
        label: "SIGNAL",
        value: "None",
        low: !crewed(),
        note:
          me && !rangeOf(me)
            ? me.powered
              ? "antenna closed"
              : "no power"
            : lengthNow
              ? `back in about ${later(lengthNow)}`
              : "",
        title: crewed()
          ? "Nothing from the ground. The crew fly on their own"
          : "The probe takes no orders until it has a signal",
      },
    ];
  }
  const s = weakest(net);
  const via = net.path.length - 1;
  const way = net.path
    .map((l) => [l.a, l.b])
    .flat()
    .filter(
      (n, i, all) =>
        n.id !== selfId && all.findIndex((x) => x.id === n.id) === i,
    )
    .map((n) => n.name);
  return [
    {
      label: "SIGNAL",
      value: `${Math.max(1, Math.round(s * 100))}%`,
      level: s,
      note: via ? `${via} relay${via > 1 ? "s" : ""}` : "direct",
      title: `To the ground by way of ${way.join(", ")}`,
    },
  ];
}

/** The links as last worked out, between where things are now (their places worked out here, so at any warp they stay on the ships). */
function lines() {
  const t = ctx.clock.time;
  const now = new Map();
  for (const n of net.nodes.values())
    now.set(n.id, n.thing ? ctx.world.positionAt(n.thing, t) : n.at);
  const mine = new Set(net.path ?? []);
  return net.links.flatMap((l) => {
    const from = now.get(l.a.id);
    const to = now.get(l.b.id);
    return from && to
      ? [
          {
            from,
            to,
            color: 0x39ff5a,
            opacity: mine.has(l) ? 1 : 0.35,
            dashed: true,
          },
        ]
      : [];
  });
}

/** Holds a value, but only when it is not what is held already. */
const held = new Map();
function hold(part, name, is) {
  const text = JSON.stringify(is);
  if (held.get(name) === text) return;
  held.set(name, text);
  ctx[part].set(name, is);
}

/** Says what the screen shows (false: nothing, with no flight). */
function say(flying) {
  if (!flying) {
    if (!shown) return;
    shown = false;
    hold("screen", "readings", null);
    hold("screen", "mapLines", null);
    hold("ship", "blackout", null);
    lengthNow = null;
    return;
  }
  shown = true;
  hold("screen", "readings", { rows: readouts() });
  hold("screen", "mapLines", { lines: lines() });
  // The game decides what it means: a crewless ship takes no orders, a crewed one flies as ever (src/sim/blackout.ts).
  hold(
    "ship",
    "blackout",
    !net || net.path ? null : lengthNow ? { length: lengthNow } : {},
  );
}

// ---- Looking ahead -------------------------------------------------------------------------------------------------
const later = (s) => {
  const m = Math.round(s / 60);
  if (s < 90) return `${Math.round(s)} s`;
  return m < 60
    ? `${m} min`
    : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
};
const strength = (x) => `${Math.max(1, Math.round(x * 100))}%`;

/** When the flown ship gets and loses its signal over the hours to come, in words. */
async function forecast(hours) {
  const fig = ctx.ship.figures;
  if (!told() || !fig || !flown()) throw new Error("No ship is being flown");
  const standing =
    fig.situation === "on the pad" || fig.situation === "on the ground";
  if (!standing && (fig.situation !== "coasting" || fig.throttle > 0))
    throw new Error(
      "It can only look ahead when the ship stands still or coasts in space",
    );
  const t0 = ctx.clock.time;
  const ships = radioShips();
  /** How strong it is then: 0 is none, and null once the ship has come down. */
  const look = (t) => {
    const bodies = bodiesAt(t);
    const nodes = nodesOf(t, bodies, ships);
    const me = nodes.find((n) => n.id === selfId);
    if (!me) return null;
    if (!standing && bodies.some((b) => apart(me.at, b.position) < b.radius))
      return null;
    const { path } = network(nodes, bodies);
    return path ? weakest({ path }) : 0;
  };
  const first = look(t0);
  if (first === null) throw new Error("No ship is being flown");
  const lines = [
    first ? `There is a signal now: ${strength(first)}` : "No signal now",
  ];
  const me = flown();
  if (!first && me) {
    const reach = rangeOf(me);
    lines[0] += reach
      ? `: its antennas reach ${Math.round(reach / 1000).toLocaleString("en")} km`
      : me.powered
        ? ": no antenna is open"
        : ": no power";
  }
  let had = first > 0;
  let t = t0;
  let end = "";
  for (let n = 1; lines.length <= TOLD; n++) {
    const next = t0 + n * STEP;
    if (next > t0 + hours * 3600) {
      end = `${lines.length > 1 ? "No other change" : "No change"} within ${hours} h`;
      break;
    }
    const x = look(next);
    if (x === null) {
      end = `In ${later(next - t0)} the ship comes down`;
      break;
    }
    if (x > 0 !== had) {
      let lo = t;
      let hi = next;
      while (hi - lo > 1) {
        const mid = (lo + hi) / 2;
        if ((look(mid) ?? 0) > 0 === had) lo = mid;
        else hi = mid;
      }
      had = !had;
      lines.push(`${had ? "Signal back" : "Signal lost"} in ${later(hi - t0)}`);
    }
    t = next;
    if (n % AT_ONCE === 0) await new Promise((r) => setTimeout(r));
  }
  if (end) lines.push(end);
  lines.push(
    "As the ship coasts now, with the antennas that are open and without the burns planned",
  );
  return lines.join("\n");
}

// ---- Start ---------------------------------------------------------------------------------------------------------
async function choices() {
  try {
    stations = JSON.parse(await ctx.mod.options()).stations !== false;
  } catch {
    // (kept as it was)
  }
}

ctx.mod.command("forecast", ({ hours }) => forecast(hours ?? 12), {
  description:
    "When the ship loses its signal to the ground and gets it back, over the hours to come. Only while it stands still or coasts in space.",
  readOnly: true,
  input: {
    hours: {
      type: "number",
      optional: true,
      min: 1,
      max: 48,
      description: "How far to look ahead: 12 if left out",
    },
  },
});
ctx.mod.command(
  "signal",
  () => {
    if (!told() || !flown()) throw new Error("No ship is being flown");
    return String(netNow().path ? Math.round(weakest(net) * 100) : 0);
  },
  {
    description:
      "Strength of the flown ship's signal to the ground, %, 0 is none",
    readOnly: true,
  },
);

ctx.mod.on("begin", async () => {
  await choices();
  ready = true;
  ctx.hangar.on("hangar", () => {
    reset();
    say(false);
  });
  ctx.ship.on("launch", () => {
    reset();
    void choices();
    refresh();
  });
  // (the switch in the Mods list is asked again now and then)
  setInterval(choices, 5000);
  setInterval(refresh, 250);
  setInterval(() => void watch(), 1000);
});
