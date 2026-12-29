// @ts-nocheck: a tool to measure with, not part of the game
/**
 * The circuit of circuit.ts in the real game: a hidden browser, the mouse and the keys, and the words of the screen. Two things
 * come from the game's state, because a person has eyes for them: how far it banks (the ball shows it), and beside the strip
 * (field=) where the field is.
 *   PLAYS=folder GAME=address sh scripts/turn.sh node test/fly/run.mjs circuitHands <player> <plane> <style> [field=m] [warp=1]
 * One flight. A line at the end, pictures and a log of every look in the player's folder.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BODIES } from "/src/sim/bodies";
import { HOME, setSites } from "/src/terrain/sites";
import { aboutStock } from "/src/vessel/stock";
import { toShipFile } from "/src/vessel/shipFile";
import { ALL, eyes, figures } from "./circuit";
import { BEAT, Pilot, STYLES } from "./pilot.mjs";

const [player, name, style = "careful", ...more] = process.argv.slice(3);
const opt = Object.fromEntries(more.map((x) => x.split("=")));
const dir = join(process.env.PLAYS ?? join(homedir(), "playtests"), player);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const play = (...words) =>
  spawnSync(process.execPath, ["server/play.mjs", player, ...words], {
    encoding: "utf8",
  }).stdout;

/** In the career ("career" among the options), the way in is play.mjs's own, by its presses; what is flown there is flown by hand. */
const career = "career" in opt;
/** Through the first screens to the ship. */
const enter = () => {
  for (let i = 0; i < 4; i++) {
    const said = play("enter");
    if (!said.startsWith("Not yet")) return console.log(said.slice(0, 300));
  }
};
console.log(play("open", career ? "career" : "hands").slice(0, 300));
if (career) enter();
const { port } = JSON.parse(readFileSync(join(dir, "browser.json"), "utf8"));
const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(
  (t) => t.type === "page",
);
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((ok) => (ws.onopen = ok));
let id = 0;
const waits = new Map();
let picked = null; // the page's file field, asked for
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === "Page.fileChooserOpened") picked = m.params.backendNodeId;
  waits.get(m.id)?.(m.result);
  waits.delete(m.id);
};
const send = (method, params = {}) =>
  new Promise((ok) => {
    waits.set(++id, ok);
    ws.send(JSON.stringify({ id, method, params }));
  });
const run = async (expression) =>
  (
    await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
  )?.result?.value;
let shots = 0;
async function shot(what) {
  const { data } = await send("Page.captureScreenshot", {
    format: "jpeg",
    quality: 70,
    clip: { x: 0, y: 0, width: 1440, height: 900, scale: 0.7 },
  });
  const f = join(dir, `shots/${String(++shots).padStart(2, "0")}-${what}.jpg`);
  writeFileSync(f, Buffer.from(data, "base64"));
  return f;
}
const click = async (x, y) => {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button: type === "mouseMoved" ? "none" : "left",
      clickCount: 1,
    });
    await pause(60);
  }
};
/** Press what has these words (or is called that), where it is on the screen. */
async function press(words, exact = true) {
  const at = await run(`(() => {
    const w = ${JSON.stringify(words.toLowerCase())};
    const of = (e) => [e.innerText, e.title, e.ariaLabel].map((x) => (x || "").trim().toLowerCase());
    const e = [...document.querySelectorAll("button, a, [role=button], [role=menuitem]")].filter((e) => e.checkVisibility() && !e.disabled)
      .filter((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !top || e.contains(top) || top.contains(e) || r.bottom > innerHeight || r.top < 0; })
      .find((e) => of(e).some((x) => ${exact} ? x === w : x.startsWith(w)));
    if (!e) return null;
    e.scrollIntoView({ block: "nearest" });
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
  if (!at) return false;
  await click(...at);
  await pause(400);
  return true;
}
const KEY = {
  Space: [" ", 32],
  ShiftLeft: ["Shift", 16],
  ControlLeft: ["Control", 17],
  Period: [".", 190],
  Comma: [",", 188],
};
const key = (down, code) => {
  const [k, n] = KEY[code] ?? [code[3].toLowerCase(), code.charCodeAt(3)];
  return send("Input.dispatchKeyEvent", {
    type: down ? "keyDown" : "keyUp",
    code,
    key: k,
    windowsVirtualKeyCode: n,
  });
};
const tap = async (code) => {
  await key(true, code);
  await pause(70);
  await key(false, code);
};
/** The page's snapshots of the ship, as the eyes see it (the worker's messages, listened to). */
const EYES = `(() => {
  try { localStorage.setItem("spacerace.fps.v1", "30"); } catch {}
  const W = window.Worker;
  window.Worker = class extends W {
    constructor(...a) {
      super(...a);
      this.addEventListener("message", ({ data: s }) => {
        if (s && s.r && s.q && s.v && "stageIdx" in s) window.__eyes = { body: s.body, t: s.t, r: [...s.r], q: [...s.q], lost: s.lost?.length ?? 0, broken: s.broken?.length ?? 0, flat: Object.values(s.wheels ?? {}).filter((w) => w.flat).length, hull: s.strength ?? 1, dead: s.mode === "destroyed", crew: s.crew?.aboard?.length };
      });
    }
  };
})()`;
/** What stands on the screen. */
const LOOK = `(() => {
  const on = (e) => e && e.checkVisibility();
  const all = (q) => [...document.querySelectorAll(q)].filter(on).map((e) => e.innerText.replace(/\\s+/g, " ").trim());
  return {
    ball: document.body.innerText.match(/HDG (\\d+)°\\s+PIT ([-−]?\\d+)°/)?.slice(1).map((x) => +x.replace("−", "-")) ?? null,
    big: all("#navCluster .nc-big"),
    subs: all("#navCluster .nc-sub"),
    thr: all("#navCluster .nc-thr-pct")[0] ?? "",
    pedal: all("#navCluster .nc-pedal")[0] ?? "",
    gear: all("#navCluster .nc-gear")[0] ?? "",
    cards: all("#cards .card"),
    said: [...document.querySelectorAll("#msg.on")].map((e) => e.innerText.replace(/\\s+/g, " ").trim()),
    eyes: window.__eyes ?? null,
  };
})()`;
const num = (x) => {
  const m = /(-?[\d,]+(?:\.\d+)?) ?(km)?/.exec(x ?? "");
  return m ? +m[1].replaceAll(",", "") * (m[2] ? 1000 : 1) : NaN;
};

/** The panel's "Runway" row, as wayIn has it (terrain/sites.ts). */
function wayOf(row) {
  if (!row || /beside/i.test(row))
    return row ? { away: -1, turn: null, down: null } : null;
  const parts = row.replace(/^runway/i, "").split("·");
  if (parts.length < 2) return null; // (it was just being written)
  const away = /below/i.test(parts[0]) ? -1 : num(parts[0]);
  if (/later/i.test(parts[1])) return { away, turn: null, down: null };
  const turn = /ahead/i.test(parts[1])
    ? 0
    : num(parts[1]) * (parts[1].includes("◀") ? -1 : 1);
  const down = !parts[2]
    ? null
    : /path/i.test(parts[2])
      ? 0
      : num(parts[2]) * (parts[2].includes("▲") ? -1 : 1);
  return { away, turn, down };
}
export async function main() {
  await send("Page.enable"); // (without it the script is taken and never run)
  await send("Page.addScriptToEvaluateOnNewDocument", { source: EYES });
  await send("Page.reload");
  await pause(9000);
  if (career) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    enter();
    await run(`__tools.get("take_turns").execute({ on: false })`);
  }
  await run(`window.__pace?.(0)`);
  await press("Yes, help me");
  if (opt.explore) return explore();
  await fly();
}
/** Presses one thing after another and takes a picture of each. */
async function explore() {
  for (const step of opt.explore.split("|")) {
    if (/^\d+,\d+$/.test(step)) await click(...step.split(",").map(Number));
    else if (step.startsWith("key ")) await tap(step.slice(4));
    else if (step !== "look") console.log(step, await press(step, false));
    await pause(1500);
    console.log(await shot(step.replace(/\W+/g, "_").slice(0, 20)));
  }
  console.log(JSON.stringify(await run(LOOK)).slice(0, 3500));
  console.log(play("close"));
}

/** The ship of this name onto the runway, through the ship chooser. */
async function choose() {
  // (what one begins with stands on the runway already)
  if (career && name === "Finch") {
    // (the story begins indoors: this takes one out to the glider)
    console.log("Fly again", await press("Fly again"));
    await pause(6000);
    return aboutStock(ALL.find((s) => s.craft.name === name));
  }
  const cards = () =>
    run(
      `[...document.querySelectorAll(".pk-card")].some((e) => e.checkVisibility())`,
    );
  for (const step of [
    "Menu",
    "Recover",
    "Recover: to the builder",
    "File",
    "Open",
  ]) {
    if (await cards()) break;
    console.log(step, await press(step));
    await pause(step.includes(":") ? 5000 : 1200);
  }
  if (!(await cards())) {
    await shot("lost");
    const all = `[...document.querySelectorAll("button")].filter((e) => e.checkVisibility()).map((e) => e.innerText || e.title || e.ariaLabel).join(" | ")`;
    console.log("No ships to choose from. Buttons:", await run(all));
  }
  // The club's planes aren't offered in a world of one's own: opened from a file, as a friend's would be.
  const { craft, only } = ALL.find((s) => s.craft.name === name);
  if (only === "earned") {
    const f = join(dir, `${name}.json`);
    writeFileSync(f, toShipFile(craft));
    await send("Page.setInterceptFileChooserDialog", { enabled: true });
    console.log("Open", await press("Open"), await press("Files"));
    await pause(1000);
    await send("DOM.enable");
    await send("DOM.setFileInputFiles", { files: [f], backendNodeId: picked });
    await pause(3000);
  }
  console.log(name, await press(name, false));
  await pause(1500);
  // (the card's words: its name, and what it is)
  const about = await run(
    `[...document.querySelectorAll(".pk-card")].find((e) => e.innerText.trim().startsWith(${JSON.stringify(name)}))?.innerText ?? ""`,
  );
  await shot("chosen");
  console.log("Launch", await press("Launch"));
  await pause(3000);
  return only === "earned"
    ? aboutStock(ALL.find((s) => s.craft.name === name))
    : about;
}
async function fly() {
  const kind = career ? "grass" : "runway";
  setSites([
    { ...HOME, built: [{ id: "strip0", kind, n: 0, e: -160, turn: 0 }] },
  ]);
  const about = await choose();
  const plane = figures(about ?? "");
  if (!plane.land) {
    console.log(
      JSON.stringify({ name, style, whole: null, why: "never got into it" }),
    );
    return play("close");
  }
  plane.brakes = name === "Swallow"; // (seen on it: two panels on its back)
  await pause(6000);
  await run(`document.activeElement?.blur()`);
  const field = +(opt.field ?? 0);
  const p = new Pilot(plane, STYLES[style], {
    field,
    long: career ? 400 : 2000,
  });
  const log = join(dir, "flight.jsonl");
  appendFileSync(
    log,
    JSON.stringify({ name, style, field, about, plane }) + "\n",
  );
  await shot("start");
  const heard = new Map();
  const held = new Set();
  let ahead = null;
  let was = "";
  let seen = 0;
  let warped = false;
  let long = -99;
  let o = null;
  let touch = null;
  let crew = null; // how many set out
  let idle = 0;
  const began = Date.now();
  while (Date.now() - began < 25 * 60_000) {
    const t0 = Date.now();
    const s = await run(LOOK);
    if (!s?.ball || !s.eyes || !s.big[0]) {
      if (++idle > 40) {
        console.log("Nothing to go by:", JSON.stringify(s)?.slice(0, 900));
        break;
      }
      await pause(250);
      continue;
    }
    idle = 0;
    for (const x of s.said)
      if (x && !heard.has(x)) {
        heard.set(x, s.eyes.t);
        appendFileSync(log, JSON.stringify({ t: s.eyes.t, said: x }) + "\n");
        if (/You're long/.test(x)) long = s.eyes.t;
      }
    const sub = (w) => s.subs.find((x) => x.toLowerCase().startsWith(w)) ?? "";
    const vert = sub("vert");
    const radar = sub("radar");
    ahead ??= s.ball[0];
    crew ??= s.eyes.crew;
    const see = eyes(BODIES[s.eyes.body], s.eyes.t, s.eyes.r, s.eyes.q);
    const up = /\d/.test(radar) ? num(radar) : NaN;
    o = {
      t: s.eyes.t,
      v: num(s.big[0]),
      vs: num(vert) * (vert.includes("▼") ? -1 : 1),
      up: Number.isNaN(up) ? num(s.big[1]) : up,
      hdg: ((s.ball[0] - ahead + 540) % 360) - 180,
      pit: s.ball[1],
      bank: see.bank,
      rolls: /^(brake|parked)$/i.test(s.pedal), // (the pedal is there on its wheels only)
      gear: /up/i.test(s.gear) ? false : /down/i.test(s.gear) ? true : null,
      thr: num(s.thr) / 100,
      way: wayOf(sub("runway")),
      along: see.along,
      right: see.right,
      on: see.on,
      land: sub("land") ? num(sub("land")) : undefined,
      long: s.eyes.t - long < 4,
    };
    const { hold, press: taps } = p.look(o);
    if (p.phase === "down") touch ??= { ...o };
    const speed = warped ? +opt.warp : 1;
    appendFileSync(
      log,
      JSON.stringify({ p: p.phase, ...o, hold, taps, ms: Date.now() - t0 }) +
        "\n",
    );
    for (const k of taps) await tap(k);
    const ends = [];
    for (const [k, secs] of Object.entries(hold)) {
      if (!held.has(k)) await key(true, k);
      held.add(k);
      // (held from one look to the next, it isn't let go between them)
      if (secs < BEAT) ends.push([k, (secs * 1000) / speed]);
    }
    for (const k of [...held])
      if (!(k in hold)) {
        held.delete(k);
        await key(false, k);
      }
    const t1 = Date.now();
    for (const [k, ms] of ends.sort((a, b) => a[1] - b[1])) {
      await pause(Math.max(0, t1 + ms - Date.now()));
      held.delete(k);
      await key(false, k);
    }
    if (p.phase !== was || (/final|in/.test(p.phase) && o.t - seen > 15)) {
      was = p.phase;
      seen = o.t;
      await shot(p.phase);
      const far = /back|away|across|glide/.test(p.phase) && opt.warp;
      if (far && !warped) {
        await tap("Period");
        warped = true;
      } else if (!far && warped) {
        await tap("Comma");
        warped = false;
      }
    }
    if (p.phase === "stopped" || /destroyed/i.test(s.said.join(" "))) break;
    await pause(Math.max(0, t0 + (BEAT * 1000) / speed - Date.now()));
  }
  for (const k of held) await key(false, k);
  await pause(3500);
  await shot("end");
  const s = await run(LOOK);
  const words = [...heard.keys()].join(" | ");
  const hurt =
    /[^|]*(burst|fold|torn|dented|crush|destroyed|lost|broke|crack|spent|thrown)[^|]*/i.exec(
      words,
    )?.[0];
  // Down and at rest on the strip; or, meant for a field, beside it.
  const e = s?.eyes;
  const there = !!touch && touch.on === !field && o.on === !field;
  const sound =
    !!e && !e.dead && !e.lost && !e.broken && !e.flat && e.hull === 1;
  const end = {
    name,
    style,
    field,
    phase: p.phase,
    rounds: p.rounds,
    whole: p.phase === "stopped" && there && sound && !hurt && e.crew === crew,
    there,
    hurt,
    lost: e?.lost,
    broken: e?.broken,
    flat: e?.flat,
    hull: e?.hull,
    dead: e?.dead,
    crew: [e?.crew, crew],
    card: s?.cards.join(" / "),
    last: o && {
      v: o.v,
      along: Math.round(o.along),
      right: Math.round(o.right),
    },
    touch,
  };
  appendFileSync(log, JSON.stringify(end) + "\n");
  if (opt.sheet) appendFileSync(opt.sheet, JSON.stringify(end) + "\n");
  console.log(JSON.stringify(end));
  play("close");
}
