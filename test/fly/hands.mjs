// Flies a rocket to orbit in the running game with what a person has: server/play.mjs "by hand" (mouse, keys, the screen).
// The pilot reads the words and figures on the screen and does what Mission Control says there, in the way of somebody:
//   sh scripts/turn.sh node test/fly/hands.mjs <player> "<ship>" <somebody> [home]
// PLAYS (where runs are kept) and GAME (the game's address) as for play.mjs. Not a judge of itself: how the ship is comes
// from the game after each order (log.jsonl), and is printed at the end. home: goes on until it is down.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Time stands still while the pilot reads the picture, so what a person needs to take a call in is waited out: react, s of the
 * game's time from reading a call to the first key of the answer (and what an order itself takes, half a second or more).
 * tip: how far it is leaned over, against what was said. wait: s more until the turn is made, and SAS set or the engine cut where it is over 2. stage: s until a dry stage is let go. slow: s more now and then. */
const PEOPLE = {
  careful: { react: 0.8, tip: 1, wait: 1, stage: 1 },
  late: { react: 1.5, tip: 1, wait: 12, stage: 2 },
  steep: { react: 1, tip: 0.5, wait: 2, stage: 2 },
  flat: { react: 1, tip: 1.6, wait: 2, stage: 2 },
  slow: { react: 1.5, tip: 1, wait: 3, stage: 9 },
  distracted: { react: 1.5, tip: 1.3, wait: 3, stage: 4, slow: 9 },
  map: { react: 1, tip: 1.2, wait: 2, stage: 2, map: true },
};
const [name, ship, who = "careful", home] = process.argv.slice(2);
const me = PEOPLE[who];
if (!name || !me)
  throw new Error(`Who flies? ${Object.keys(PEOPLE).join(", ")}`);
const dir = join(process.env.PLAYS ?? join(homedir(), "playtests"), name);
mkdirSync(join(dir, "shots"), { recursive: true });
const note = (x) => {
  console.log(x);
  appendFileSync(join(dir, "pilot.txt"), `${x}\n`);
};
let shot = "";
let kept = 0;
/** One order, as a player gives it. */
function hand(...words) {
  if (shot) rmSync(shot, { force: true });
  let out;
  try {
    out = execFileSync(
      "node",
      ["server/play.mjs", name, ...words.map(String)],
      { encoding: "utf8", timeout: 130_000 },
    );
  } catch (e) {
    out = `NOT DONE: ${e.stdout || e.message}`;
  }
  shot = /^\/.*\.png/m.exec(out)?.[0] ?? "";
  if (out.includes("NOT DONE")) note(out.trim());
}
/** Keeps the picture of the last order. */
const keep = (what) => {
  if (!shot) return;
  renameSync(
    shot,
    join(dir, "shots", `k${String(++kept).padStart(2, "0")}-${what}.png`),
  );
  shot = "";
};
/** Asks the page: what is written on the screen, and for setting up the flight. */
async function page(expression) {
  const { port } = JSON.parse(readFileSync(join(dir, "browser.json"), "utf8"));
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(
    tabs.find((t) => t.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = no;
  });
  const { result } = await new Promise((ok) => {
    ws.onmessage = (m) => ok(JSON.parse(m.data));
    ws.send(
      JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: { expression, returnByValue: true, awaitPromise: true },
      }),
    );
  });
  ws.close();
  return result?.result?.value;
}
/** Where something with these words stands, in the pixels of the picture. */
const SCALE = 0.85;
const place = async (words) => {
  const at =
    await page(`(() => { const w = ${JSON.stringify(words)}.toLowerCase();
    const e = [...document.querySelectorAll("button, [role=button], [role=tab], a")].find((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width && top && e.contains(top) && (e.innerText || e.title || e.ariaLabel || "").trim().toLowerCase().startsWith(w); });
    if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  return at?.map((x) => Math.round(x * SCALE));
};
const press = async (words) => {
  const at = await place(words);
  if (at) hand("click", ...at);
  else note(`  (no "${words}" to press)`);
  return !!at;
};
/** The words on the screen, and the figures a pilot goes by. */
async function look() {
  const text = (await page("document.body.innerText")) ?? "";
  const line = (re) => re.exec(text)?.[1];
  const num = (s) => (s ? +s.replaceAll(",", "") : NaN);
  const m = /ALTITUDE\s+([\d,.]+)\s*(k?m)/.exec(text);
  const says = (/MISSION CONTROL\s+([^\n]+)/i.exec(text)?.[1] ?? "").trim();
  return {
    text,
    says,
    met: line(/MET\s+([\d:]+)/) ?? "?",
    pitch: num(line(/PIT\s+(-?\d+)/)),
    heading: num(line(/HDG\s+(\d+)/)),
    throttle: num(line(/THR\s+(\d+)%/)),
    altitude: num(m?.[1]) * (m?.[2] === "km" ? 1000 : 1),
    dv: num(line(/Δv m\/s\s+([\d,]+)/)),
    twr: num(line(/TWR\s+([\d.]+)/)),
    next: line(/MASS t\s+[\d.,]+\s+([A-Z ]+)/)?.trim() ?? "",
  };
}
const truth = () =>
  readFileSync(join(dir, "log.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l))
    .findLast((x) => x.text && /\bt\+/.test(x.text))?.text ?? "";

let s;
let said = "";
let last = "";
const told = new Set();
const has = (re) => re.test(said);
/** Looks on, and hears what is said meanwhile. */
async function wait(sec) {
  hand("wait", sec);
  s = await look();
  if (!s.says) last = ""; // (gone from the screen: the same words again are a new call)
  if (s.says && s.says !== last) {
    last = s.says;
    said = s.says;
    told.add(said);
    note(`${s.met} ${show()} MC: ${said}`);
    keep("mc");
    hand("wait", me.react);
    s = await look(); // (what is said meanwhile is heard next time)
  } else said = "";
}
const show = () =>
  `${(s.altitude / 1000).toFixed(1)} km pit ${s.pitch} hdg ${s.heading} thr ${s.throttle} dv ${s.dv} twr ${s.twr} [${s.next}]`;
const act = (what) => note(`${s.met} ${show()} > ${what}`);
/** Leans over east until the nose stands so far above the horizon. */
async function lean(to) {
  act(`lean to pitch ${to}`);
  for (let i = 0; i < 25 && s.pitch > to + 1; i++) {
    hand("key", "KeyD", s.pitch - to > 12 ? 0.8 : 0.3);
    s = await look();
  }
}
const pause = () => me.wait + (me.slow && Math.random() < 0.4 ? me.slow : 0);

async function fly() {
  hand("open", "hands");
  if (ship !== "Pathfinder I" || process.env.PICK) {
    // (setting up: the ships of the career aren't in the sandbox's own list)
    note(
      await page(
        `__tools.get("go_to_pad").execute({ name: ${JSON.stringify(ship)} }).then((a) => a.content.at(-1).text)`,
      ),
    );
    hand("wait", 5);
  }
  await press("Yes, help me");
  s = await look();
  await wait(8);
  await press("Orbit");
  keep("pad");
  act("launch");
  hand("key", "Space");
  let dry = 0;
  let cut = false;
  let turned = false;
  let off = 0;
  let n = 0;
  let flew = false;
  let warp = 0;
  for (; n < 700; n++) {
    await wait(warp ? 1 : 2);
    flew ||= s.altitude > 500;
    if (/destroyed/i.test(s.text) || (flew && /on the ground/i.test(s.text)))
      return "lost";
    if (/^Periapsis is above/.test(said)) {
      hand("key", "KeyX");
      act("cut: orbit");
      await wait(3);
      keep("orbit");
      return "orbit";
    }
    if (has(/45 degrees by|^Level by/) && !turned) {
      if (pause() > 1) await wait(pause());
      turned = true;
    }
    // From the first call until the cut: half over at 20 km, level at 115, in the way of who flies.
    if (turned && !cut) {
      const km = s.altitude / 1000;
      const over =
        km < 20 ? 2.4 * (km - 1.5) : Math.min(90, 45 + 0.474 * (km - 20));
      const to = 90 - Math.max(3, Math.min(90, Math.round(over * me.tip)));
      if (s.pitch > to + 4) await lean(to);
    }
    if (has(/^We're late on that turn/)) {
      await lean(s.pitch - 8);
    } else if (
      has(/^(?!Time to burn).*(SAS to prograde|follow her own path)/)
    ) {
      if (pause() > 2) await wait(pause());
      hand("key", "Digit2");
      act("prograde");
    } else if (has(/^A little further over/)) {
      hand("key", "KeyD", 1.5);
      act("a little further");
    } else if (has(/^Too flat, too low/)) {
      hand("key", "Digit1");
      hand("key", "KeyA", 0.3, 2);
      act("nose up, in taps");
    } else if (has(/^We're too flat/)) {
      hand("key", "Digit1");
      hand("key", "KeyA", 1.5);
      act("nose up a little");
    } else if (has(/^Don't cut yet/)) {
      hand("key", "Digit1");
      await lean(8);
    } else if (has(/Cut the engine/)) {
      if (me.wait > 2) await wait(3);
      hand("key", "KeyX");
      act("cut");
      cut = true;
    } else if (has(/Close the map/)) {
      hand("key", "KeyM");
      act("map closed");
    } else if (has(/^Coasting/) && me.map) {
      await circularize();
    } else if (has(/^We're late, and falling/)) {
      hand("key", "Digit1");
      hand("key", "KeyZ");
      act("nose up, full throttle");
      for (let i = 0; i < 20 && s.pitch < 18; i++) {
        hand("key", "KeyA", 0.3);
        s = await look();
      }
    } else if (has(/^Climbing again/)) {
      hand("key", "Digit2");
      act("prograde");
    } else if (has(/^Time for the burn we planned/)) {
      hand("key", "Digit4");
      hand("key", "KeyZ");
      act("maneuver, full throttle");
    } else if (
      has(/Circularization burn, now|^Time to burn|^Time for the burn/)
    ) {
      hand("key", "Digit2");
      hand("key", "KeyZ");
      act("full throttle");
    }
    // The long coast in space: time warp, until the burn is near.
    if (cut && !warp && s.altitude > 122_000 && !told.has("near")) {
      hand("key", "Period", 0.08, 2);
      warp = 2;
      act("time warp");
    }
    if (
      has(
        /coming right up|coming up|Circularization burn|^Time to burn|^Time for the burn/,
      )
    ) {
      told.add("near");
      if (warp) hand("key", "Comma", 0.08, warp);
      warp = 0;
    }
    // A stage run dry: the push is gone, with the throttle up.
    const thrust = s.throttle > 0 && s.twr > 0.02;
    off = turned && !thrust && s.throttle > 0 ? off + 1 : 0;
    // Nothing left to burn and no orbit: that was it, and somebody else can have the turn.
    if (turned && s.dv === 0 && s.altitude > 1000) return "out of propellant";
    if (
      has(/^Propellant depleted|^Those on the sides|^What.s below is empty/) ||
      off > 1
    ) {
      if (++dry && me.stage > 1) await wait(me.stage);
      act(`stage: ${s.next}`);
      hand("key", "Space");
      off = 0;
    }
    if (n % 10 === 0) act("...");
  }
  return "too long";
}
/** Through the map, as the coast call says. */
async function circularize() {
  hand("key", "KeyM");
  await wait(2);
  keep("map");
  words();
  if (!(await press("Circularize at Ap"))) return;
  await wait(2);
  keep("planned");
  words();
  await press("Auto burn");
  await wait(2);
  keep("auto");
}

const words = () => note(s.text.replaceAll("\n", " | "));
/** The low point of the orbit, m, as the Orbit tab has it. */
const low = () => {
  const m = /\bPe\w*\s+(-?[\d.,]+)\s*(k?m)/i.exec(s.text);
  return m ? +m[1].replaceAll(",", "") * (m[2] === "km" ? 1000 : 1) : NaN;
};
/** Down again: brake until the low point is in the air, let go of all but the capsule, and wait for the call for the parachute. */
async function comeHome() {
  words();
  hand("key", "Digit3");
  await wait(12);
  hand("key", "KeyZ");
  for (let i = 0; i < 60 && !(low() < 25_000); i++) await wait(1);
  hand("key", "KeyX");
  act(`braked, low point ${low()}`);
  keep("braked");
  await wait(6);
  for (let i = 0; i < 6 && s.next.startsWith("DROP"); i++) {
    act(`let go: ${s.next}`);
    hand("key", "Space");
    await wait(3);
  }
  hand("key", "Digit3");
  words();
  let warp = 1;
  for (let i = 0; i < 400; i++) {
    const high = s.altitude > 105_000;
    if (high && warp < 4) {
      hand("key", "Period");
      warp++;
    }
    while (!high && !(told.has("canopy") && s.altitude > 2_500) && warp > 1) {
      hand("key", "Comma");
      warp--;
    }
    // (hanging under the open parachute from high up takes a quarter of an hour)
    const hangs = told.has("canopy") && s.altitude > 2_500;
    if (hangs && warp < 3) {
      hand("key", "Period", 0.08, 3 - warp);
      warp = 3;
    }
    await wait(high ? 5 : 3);
    if (has(/^Good canopy/)) told.add("canopy");
    if (i % 5 === 0) act(`... ${/WARP\s+(\S+)/.exec(s.text)?.[1]}`);
    if (has(/^Entry interface/)) hand("key", "Digit3");
    if (has(/^Now! Open that/)) {
      hand("key", "Space");
      act("parachute");
    }
    if (/destroyed/i.test(s.text)) return "lost on the way home";
    // (down, the view is the cabin's, and the panel with the figures is gone)
    if (
      has(/^(Touchdown|Splashdown)/i) ||
      /on the ground|afloat|Get out/i.test(s.text)
    ) {
      keep("home");
      return "home";
    }
  }
  return "still coming home";
}

let end = "error";
try {
  end = await fly();
  note(truth());
  if (end !== "orbit") keep("end");
  else if (home) {
    end = `orbit, ${await comeHome()}`;
    note(truth());
  }
  words();
} catch (e) {
  note(e.stack);
} finally {
  hand("close");
}
note(`${name}: ${ship}, ${who}: ${end}`);
