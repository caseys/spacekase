/// <reference lib="webworker" />
import { compile } from "../vessel/craft";
import { shock } from "./gusts";
import { EXAMPLES } from "../vessel/stock";
import { isOnline, playOnline } from "../plugins/choices";
import { goLive } from "../plugins/live";
import { setSites } from "../terrain/sites";
import { setTowers } from "./surroundings";
import { setDepots } from "./pumps";
import { isOrder, locksControl } from "./blackout";
import { LEAP, local, steer, timeAt, type Beat } from "./beat";
import { useLevel } from "./bodies";
import { Flight } from "./flight";
import { answered, asksTo } from "../gate/modules";
import { sendValue } from "./valueMsg";
import { clearValues } from "./values";
import { setFeeds } from "../vessel/feedSwitch";
import { setFuelUse } from "../vessel/tankSwitch";
import type { AdriftMsg, SavedMsg, Snapshot, ToSim } from "./protocol";
import { add, conj, len, qmul, scale, sub, type Quat, type Vec3 } from "./vec";

const TICK_HZ = 60;
let flight = new Flight(compile(EXAMPLES[0]));
let gen = 0;
let beat: Beat | null = null;
let off = 0;
let frozen = false;
/** In comms blackout (the page says so with its controls): a crewless ship takes no orders. */
let dark = false;
/**
 * Since when (real ms) a loaded flight waits to hear what is near it: it may stand on another ship or a relic, and would
 * fall into it meanwhile. The page says so with the first frame it draws; one that draws none is not waited for long.
 */
let unmet: number | null = null;
const WAITS = 10_000;

// A part module given as data asks its mod for `work` on the page: the ask goes there, the answer comes back as "work".
asksTo((w) =>
  self.postMessage({
    type: "plugin",
    plugin: "modules",
    name: "work_wanted",
    data: w,
  }),
);

self.onmessage = (ev: MessageEvent<ToSim>) => {
  const m = ev.data;
  if (dark && isOrder(m) && locksControl(true, flight.crew.aboard.length > 0))
    return;
  switch (m.type) {
    case "setWarp":
      flight.warp = m.rate;
      break;
    case "freeze":
      frozen = m.on;
      break;
    case "shock":
      Object.assign(shock, { hard: m.strength, until: flight.t + m.s });
      break;
    case "input": {
      const { type: _t, ...input } = m;
      dark = !!input.dark;
      if (dark && locksControl(true, flight.crew.aboard.length > 0))
        Object.assign(input, {
          pitch: 0,
          yaw: 0,
          roll: 0,
          tx: 0,
          ty: 0,
          tz: 0,
        });
      flight.setInput(input);
      break;
    }
    case "stage":
      if (m.direct) flight.stageDirect();
      else flight.stageNext();
      break;
    case "pad":
      flight.launch.padAct(m.act);
      break;
    case "reset":
      gen = m.gen;
      shock.until = -Infinity;
      flight.crowd.clear();
      flight.crowd.loose.clear();
      if ("save" in m) {
        flight.restore(m.save, m.say);
        unmet = performance.now();
      } else {
        flight.reset(m.start, m.t, m.site, m.spot, m.fill);
        unmet = null;
      }
      if ("save" in m && m.joined) flight.modules.joined(m.joined, m.who);
      break;
    case "moveTo":
      flight.moveTo(m.site, m.spot);
      break;
    case "sites":
      setSites(m.sites);
      break;
    case "depots":
      setDepots(m.depots);
      break;
    case "towers":
      setTowers(m.towers);
      break;
    case "level":
      useLevel(m.level, m.earn);
      break;
    case "save":
      self.postMessage({
        type: "saved",
        id: m.id,
        save: flight.mode === "destroyed" ? null : flight.save(),
        depot: flight.pumps.unreported(),
      } satisfies SavedMsg);
      break;
    case "limit":
      flight.limit = m.limit;
      break;
    case "setCraft":
      clearValues(); // the page sends what holds to each new flight
      flight = new Flight(m.craft);
      break;
    case "restage":
      flight.restage(m.craft);
      break;
    case "stopSpin":
      flight.stopSpin();
      break;
    case "gear":
      flight.wheels.toggleGear();
      break;
    case "rcs":
      flight.toggleRcs();
      break;
    case "warpTo":
      flight.warpTo(m.t);
      break;
    case "skipTo":
      flight.skipTo(m.t);
      break;
    case "beat":
      ({ beat, off } = m);
      break;
    case "follow":
      follow(m.of);
      break;
    case "adopt":
      flight.restore(m.save, "");
      past.length = 0;
      pull = null;
      // Ahead to where the page that runs it is now (a few ticks).
      for (let n = 0; beat && n < 30; n++) {
        if (flight.t + stepReal / 2 >= timeAt(beat, local() + off)) break;
        flight.tick(stepReal);
      }
      break;
    case "module":
      flight.modules.moduleAct(m.part, m.module, m.action, m.on, m.value);
      break;
    case "press":
      flight.buttons.pressed(m.n, m.on, m.rows);
      break;
    case "stow":
      if (!(m.id && flight.crew.pocket(m.id, m.sample)))
        flight.modules.stow(m.sample);
      break;
    case "carry":
      flight.crew.carry(m);
      break;
    case "hose":
      flight.crew.tell({
        type: "poured",
        what: m.what,
        amount: Math.sign(m.amount) * flight.docked.shift(m.what, m.amount),
        token: m.token,
      });
      break;
    case "spend":
      flight.crew.spend(m);
      break;
    case "grant":
      flight.crew.grant(m);
      break;
    case "target":
      flight.target = m.at;
      break;
    case "beam":
      flight.power.beam = m.w || undefined;
      break;
    case "grid":
      if (flight.mode === "landed" || !m.grid)
        flight.power.join(m.grid ?? undefined, m.part);
      break;
    case "fill":
      flight.pumps.fill(m.on, m.into);
      break;
    case "transfer":
      flight.pumps.transfer(m.from, m.to, m.on);
      break;
    case "load":
      flight.pumps.load(m.resource, m.kg, m.from);
      break;
    case "dump":
      flight.pumps.dump(m.resource, m.to, m.kg);
      break;
    case "online":
      playOnline();
      break;
    case "value":
      sendValue(m);
      break;
    case "work":
      answered(m);
      break;
    case "addMod":
      goLive(m.id, m.mod);
      break;
    case "evaInput": {
      const { type: _t, id, ...i } = m;
      flight.crew.setInput(id, i);
      break;
    }
    case "posts":
      flight.crew.setPosts(m.body, m.list);
      break;
    case "eva":
      if (m.act === "vent") {
        const { crew } = flight;
        crew.cabin.opens("", false, crew.aboard.length > 1);
      } else flight.crew.act(m.id, m.act);
      break;
    case "stand":
      flight.crew.stand(m.id, m.at, m.face);
      break;
    case "train":
      flight.crew.train(m.id, m.level);
      if (m.rad !== undefined) flight.unwell.setRad(m.id, m.rad);
      break;
    case "mend":
      flight.crew.mendInside(m.id, m.part);
      break;
    case "seat":
      flight.crew.move(m.id, m.part, m.seat);
      break;
    case "board":
      flight.crew.seatGuests(m.part, m.people);
      break;
    case "unboard":
      flight.crew.putOff(m.ids);
      break;
    case "join":
      flight.crew.join(m);
      break;
    case "float":
      flight.crew.float(m.id, m.part);
      break;
    case "hit":
      flight.wear.hit(m);
      break;
    case "near":
      flight.crowd.up = m.up;
      flight.crowd.set(m.list, flight.t);
      flight.crowd.domes.set(m.domes);
      if (unmet !== null) {
        unmet = null;
        flight.mayHang();
      }
      break;
    case "poses":
      flight.crowd.poses(m.list);
      break;
    case "sea":
      flight.sea.waves = m.waves;
      break;
    case "caps":
      flight.crowd.loose.setCaps(m.caps);
      break;
    case "hulls":
      flight.joints.shapes(m.hulls);
      flight.crowd.forget();
      break;
    case "bumped":
      flight.meeting.bumped(m.bump);
      break;
    case "moor":
      flight.docked.moor(m.dock, m.orbit, m.q, m.push);
      break;
    case "give":
      flight.docked.give(m.to, m.what, m.amount, m.deal);
      break;
    case "get":
      flight.docked.get(m.parcel);
      break;
    case "settled":
      flight.docked.settled(m.given, m.waiting);
      break;
    case "engine":
      flight.engines.setEngine(m.part, m.on, m.limit);
      break;
    case "feeds":
      setFeeds(flight.def, m.part, m.on);
      break;
    case "fuelUse":
      if (setFuelUse(flight.def, m.part, m)) flight.tanks.touch();
      break;
    case "engineMode":
      flight.engines.setMode(m.part, m.mode);
      break;
    case "chute":
      if (m.cut) flight.chutes.cutChute(m.part);
      else flight.chutes.deployChute(m.part);
      break;
  }
};

/** How fast its time runs: in a meeting, whatever keeps it with the others'. */
function pace(): number {
  if (!beat || flight.warp !== 1 || flight.mode === "destroyed") return 1;
  const want = timeAt(beat, local() + off - acc);
  // After a pause, or somebody else's nonsense. Nobody is moved that far without being asked.
  if (!(Math.abs(want - flight.t) <= LEAP)) {
    beat = null;
    self.postMessage({ type: "adrift" } satisfies AdriftMsg);
    return 1;
  }
  const go = steer(
    flight.t,
    want,
    flight.mode === "rails" || flight.mode === "landed",
  );
  return go.jump !== null && !flight.skipTo(go.jump) ? 2 : go.rate;
}

// ---- Ahead of another page that runs this ship (src/online/rideAlong.ts) ----
interface Was {
  t: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  w: Vec3;
}
/** What it was in the last second, by its time, as it has been put right since. */
const past: Was[] = [];
let following = false;
/** How far it is still off the other, to be taken away little by little. */
let pull: { dr: Vec3; dv: Vec3; da: Vec3; dw: Vec3 } | null = null;
/** Off by more than this, it is put there at once. */
const FAR = { r: 20, v: 2, a: 0.17 };
/** The share of what is left taken away each tick: most of it within 0.2 s. */
const EASE = 0.15;
/** The turn from a to b, as an axis whose length is the angle, about the world's axes. */
function turnOf(a: Quat, b: Quat): Vec3 {
  let e = qmul(b, conj(a));
  if (e[3] < 0) e = e.map((x) => -x) as Quat;
  const s = Math.hypot(e[0], e[1], e[2]);
  if (s < 1e-9) return [0, 0, 0];
  return scale([e[0], e[1], e[2]], (2 * Math.atan2(s, e[3])) / s);
}
function follow(of: Extract<ToSim, { type: "follow" }>["of"]) {
  following = !!of;
  if (!of) {
    past.length = 0;
    pull = null;
    return;
  }
  if (
    of.mode !== flight.mode ||
    of.body !== flight.body.id ||
    of.mode === "landed" ||
    of.mode === "destroyed" ||
    of.docked
  )
    return;
  // What it was at that time here.
  let mine = past[0];
  for (const p of past)
    if (Math.abs(p.t - of.t) < Math.abs(mine.t - of.t)) mine = p;
  if (!mine || Math.abs(mine.t - of.t) > 0.05) return;
  const d = {
    dr: sub(of.r, mine.r),
    dv: sub(of.v, mine.v),
    da: turnOf(mine.q, of.q),
    dw: sub(of.w, mine.w),
  };
  if (len(d.dr) > FAR.r || len(d.dv) > FAR.v || len(d.da) > FAR.a) {
    move(d, 1);
    pull = null;
  } else pull = d;
}
/** Moved by a share of d, and what it was along with it. */
function move(d: NonNullable<typeof pull>, f: number) {
  if (flight.mode === "landed" || flight.mode === "destroyed") return;
  const dr = scale(d.dr, f);
  const dv = scale(d.dv, f);
  const da = scale(d.da, f);
  const dw = scale(d.dw, f);
  const a = len(da);
  const R: Quat =
    a > 1e-9
      ? [...scale(da, Math.sin(a / 2) / a), Math.cos(a / 2)]
      : [0, 0, 0, 1];
  flight.nudge(dr, dv, R, dw);
  for (const p of past) {
    p.r = add(p.r, dr);
    p.v = add(p.v, dv);
    p.q = qmul(R, p.q);
    p.w = add(p.w, dw);
  }
}
function remember() {
  if (!following) return;
  if (pull) {
    move(pull, EASE);
    pull = {
      dr: scale(pull.dr, 1 - EASE),
      dv: scale(pull.dv, 1 - EASE),
      da: scale(pull.da, 1 - EASE),
      dw: scale(pull.dw, 1 - EASE),
    };
    if (len(pull.dr) < 1e-4 && len(pull.da) < 1e-6) pull = null;
  }
  const { t, r, v, q, w } = flight;
  past.push({ t, r: [...r], v: [...v], q: [...q] as Quat, w: [...w] });
  if (past.length > TICK_HZ) past.shift();
}

/** What the page was last told while the game stood still, and when. */
let told = "";
let toldAt = -Infinity;
/** ms after which it is told again, though nothing has changed: what waits for something, or is told on to a passenger, goes by snapshots. */
const AGAIN = 100;
/** Tells the page how things are. A game that stands still says the same over and over: then only now and again. (Not in the shared world: the page draws the other players as snapshots come.) */
function tell() {
  const s: Snapshot = { ...flight.snapshot(), gen };
  const still = (unmet !== null || flight.effWarp === 0) && !isOnline();
  if (still) {
    const now = performance.now();
    const is = JSON.stringify(s);
    // News is told however much it is like the last.
    const news =
      s.events.length || s.bumps.length || s.clashes.length || s.gone?.length;
    if (is === told && !news && now - toldAt < AGAIN) return;
    told = is;
    toldAt = now;
  } else told = "";
  self.postMessage(s);
}

let last = performance.now();
let acc = 0;
const stepReal = 1 / TICK_HZ;
/** The most ticks at a time. A computer that can't keep up gets slow motion, not a burst of ticks and then nothing to see; a meeting's beat makes up for it by itself (pace). */
const MOST_TICKS = 3;

setInterval(
  () => {
    const now = performance.now();
    if (frozen && unmet !== null) unmet = now; // nothing is told while it stands still: the wait starts when it goes on
    if (unmet !== null && now - unmet > WAITS) unmet = null;
    if (!frozen && unmet === null) acc += Math.min(0.25, (now - last) / 1000);
    last = now;
    acc = Math.min(acc, MOST_TICKS * stepReal);
    let stepped = false;
    while (acc >= stepReal) {
      acc -= stepReal;
      flight.tick(stepReal * pace());
      remember();
      stepped = true;
    }
    if (stepped || (unmet !== null && !frozen)) tell();
  },
  1000 / TICK_HZ / 2,
);
