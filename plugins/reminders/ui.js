/* global ctx */
// Reminders: your own list, kept with the world, said back at a moment of the flight or as an alarm. Runs in a wall, as any
// added mod would: `ctx` only.

/** What has a time: where to read it in the figures, and what to say. */
const TIMED = [
  { id: "wait", name: "After a while…", text: "Time", lead: 0 },
  { id: "burn", name: "Next burn starts", text: "Burn starts", lead: 60 },
  {
    id: "apo",
    name: "Highest point of the orbit",
    text: "Highest point",
    lead: 30,
  },
  {
    id: "peri",
    name: "Lowest point of the orbit",
    text: "Lowest point",
    lead: 30,
  },
  {
    id: "body",
    name: "Reaching another world",
    text: "Reaching another world",
    lead: 30,
  },
  { id: "close", name: "Closest approach", text: "Closest approach", lead: 60 },
];
const timeTo = (k) => {
  const f = ctx.ship.figures;
  if (!f) return null;
  const v =
    k === "burn"
      ? f.to_burn
      : k === "apo"
        ? f.to_apoapsis
        : k === "peri"
          ? f.to_periapsis
          : k === "body"
            ? f.to_next_body
            : k === "close"
              ? f.closest_in
              : null;
  return typeof v === "number" && v > 0 ? v : null;
};
/** "90m", "2h 30m", "1d", or plain seconds. */
const UNIT = { s: 1, m: 60, h: 3600, d: 86400 };
const parse = (t) => {
  let sum = 0;
  let any = false;
  for (const m of t.toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*([smhd]?)/g)) {
    sum += Number(m[1]) * UNIT[m[2] || "s"];
    any = true;
  }
  return any && sum > 0 ? sum : null;
};
const WHEN = [
  { id: "", name: "Only on the list" },
  { id: "space", name: "Leaving the air" },
  { id: "apo", name: "At the highest point" },
  { id: "fuel", name: "Stage nearly empty" },
  { id: "down", name: "At touchdown" },
];

let when = ""; // for the next one added
let wait = ""; // how long, for "After a while…"
const said = new Set(); // once a flight
const items = () => (ctx.kept.world.items ??= []);
const keep = () => ctx.kept.save();

function say(id) {
  const now = items().filter((it) => it.on === id && !it.done && !said.has(it));
  if (!now.length) return;
  for (const it of now) said.add(it);
  ctx.screen.message({ text: now.map((it) => it.text).join(" · ") });
}

let shown = "";
function show() {
  const rows = [
    {
      kind: "text",
      id: "add",
      label: "Add",
      value: "",
      hint: "Open the solar panels",
      clear: true,
      max: 60,
    },
    {
      kind: "choice",
      id: "when",
      label: "When",
      value: when,
      options: [
        ...WHEN,
        ...TIMED.filter((t) => t.id === "wait" || timeTo(t.id) !== null),
      ],
    },
  ];
  if (when === "wait")
    rows.push({
      kind: "text",
      id: "wait",
      label: "In",
      value: wait,
      hint: "5m, 2h 30m, 1d",
      max: 20,
    });
  items().forEach((it, i) =>
    rows.push({
      kind: "check",
      id: `tick${i}`,
      remove: `drop${i}`,
      label: it.text,
      on: it.done,
      note: it.on && WHEN.find((w) => w.id === it.on)?.name,
    }),
  );
  const panels = [
    {
      id: "list",
      title: "Reminders",
      in: ["flight", "map", "builder"],
      about: [
        "Your own list, kept with this world. Type a line and press Enter.",
        "Choose a moment first, and the line is also shown when a flight gets there, once each flight, until you tick it off.",
        "Choose a time (next burn, highest point, closest approach or after a while) and it is an alarm: time warp slows down before it, and you are told, also by a notification when this tab is in the background.",
      ],
      rows,
    },
  ];
  const text = JSON.stringify(panels);
  if (text === shown) return;
  shown = text;
  ctx.screen.set("panel", { panels });
}

/** An alarm, for a moment that has a time. */
function alarm(text) {
  const k = TIMED.find((t) => t.id === when);
  const secs = k.id === "wait" ? parse(wait) : timeTo(k.id);
  if (secs === null) {
    ctx.screen.message({
      text:
        k.id === "wait"
          ? "Say how long: 90s, 5m, 2h 30m"
          : "That has no time yet: plan it first",
    });
    return;
  }
  ctx.clock
    .addAlarm({
      text: text.trim() || k.text,
      in_seconds: secs,
      warn_seconds: Math.min(k.lead, secs),
    })
    .catch((e) => ctx.screen.message({ text: e.message }));
}

ctx.mod.on("begin", () => {
  ctx.ship.on("launch", () => said.clear());
  ctx.ship.on("airOut", () => say("space"));
  ctx.ship.on("touchdown", () => say("down"));
  // "Climb at or under 0" and "fuel under 10", each said when it comes true, once a flight. (On the pad the first is true at
  // once, and told there: only what comes in the air counts.)
  const held = { apo: false, fuel: false };
  ctx.ship.on("launch", () => {
    held.apo = held.fuel = false;
  });
  ctx.ship.on("figures", (s) => {
    if (s) {
      const apo = s.climb <= 0;
      if (apo && !held.apo && s.ground > 100) say("apo");
      held.apo = apo;
      const low = s.fuel < 10;
      if (low && !held.fuel) say("fuel");
      held.fuel = low;
    }
    show(); // (the times that can be chosen change with the figures)
  });
  ctx.screen.on("press", (e) => {
    const list = items();
    if (e.id === "add") {
      if (TIMED.some((t) => t.id === when)) alarm(String(e.value ?? ""));
      else {
        list.push({
          text: String(e.value ?? "").trim(),
          done: false,
          on: when || undefined,
        });
        keep();
      }
    } else if (e.id === "when") when = String(e.value ?? "");
    else if (e.id === "wait") wait = String(e.value ?? "");
    else if (e.id.startsWith("tick") && list[+e.id.slice(4)]) {
      const it = list[+e.id.slice(4)];
      it.done = !it.done;
      keep();
    } else if (e.id.startsWith("drop") && list[+e.id.slice(4)]) {
      list.splice(+e.id.slice(4), 1);
      keep();
    }
    show();
  });
  show();
});
