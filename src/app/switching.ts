/**
 * Leaving a ship and taking another, and the way to the pad and back. main.ts hands in what it takes (wireSwitching).
 *
 * A ship that is drawn whole, or is part of the one flown (docking, undocking), is taken in place: no loading picture,
 * effects stay, and the view slides over.
 */
import {
  type Craft,
  type Compiled,
  compile,
  cloneCraft,
  fitted,
  honest,
  wasOf,
  missingParts,
  type CCrew,
} from "../vessel/craft";
import { type Pod, crewMember, isGuest, seatAll } from "../crew/roster";
import { type StartAt, type FlightSave, type DockWith } from "../sim/protocol";
import {
  swapping,
  startAt,
  setWheelsUp,
  snap,
  intro,
  evaId,
  float,
  vr,
  setStayInside,
  menu,
  appMode,
  editor,
  earning,
  live,
  mapMode,
  chase,
  setSimGen,
  simGen,
  setSnap,
  browsing,
  queue,
  targetShip,
  setTargetPart,
  setTargetShip,
  news,
  setTarget,
  setHopping,
  setQueue,
  setQueueVer,
  queueVer,
  fleet,
  infraOn,
  zoomIn,
} from "./ctx";
import { send, showMsg, type Begins } from "./simLink";
import { theFrame } from "./framePose";
import {
  backToSafe,
  keepSafe,
  wireSafe,
  removeLabel,
  putBack,
  unlessShared,
} from "./safe";
import { startsSeated } from "./vrSeat";
import { inside, setWarp, setCamQSet, camGlide, camSlide } from "./viewState";
import { whereIs, pushed, shipName, engineerAt } from "./othersView";
import { online } from "./online";
import { titleScreen } from "../plugins/title";
import { savedCrafts } from "../editor/designs";
import { ask } from "../ui/worlds";
import { installed } from "../plugins/manifests";
import {
  siteById,
  type Placed,
  type Spot,
  offSpot,
  spotsOf,
  PAD,
} from "../terrain/sites";
import { BODIES, bodyPos } from "../sim/bodies";
import { haveModels } from "../render/models";
import { type Idle, crewed } from "../world/live";
import { defaultView } from "./defaultView";
import { showSpots } from "../ui/spots";
import { askPredictor, newNode, unsettle } from "./targeting";
import { type Track, carryOn } from "../sim/idle";
import { type Vec3, add, scale, sub } from "../sim/vec";
import { type When, launchTime } from "./launching";
import { voice } from "../audio/voice";
import { type Vessel, type Before, type Mark } from "../world/store";
import { atBody } from "../sim/axis";
import { fmtTime } from "../ui/hud";
import {
  fateFor,
  recaller,
  putAway,
  takeLate,
  toMark,
  type Fate,
} from "./leaving";
import { dropShip, newSite } from "./ownShips";
import { leftAlone } from "../world/castaways";
import { setEvaWant } from "./evaControls";
import { unfound } from "./evaMenus";
import { elements } from "../sim/kepler";
import { takeOverBy, isNear } from "./takeOver";
import { renamed } from "../vessel/catalog";
import { askLaunch } from "../gate/asks";
import { readyAt, chosenSpot } from "./launchSpot";
import { asBuilt } from "../vessel/asBuilt";
import { spotReady, unhurt } from "./padRepair";
import { placeShip, addPlaceSettings } from "./place";
import { closeView } from "./builderMap";
import { tellSites, look, alone, pauseWorld, noteFlight } from "./openWorld";
import { toggleMenu } from "./gameMenu";
import { toggleMap } from "./keyboard";
import { saveOf, worldTime, needSite } from "./worldNow";

/** What it takes of main.ts. */
export interface SwitchingHooks {
  withCrew: (c: Craft, pods?: Pod[]) => Compiled;
  launch: (
    c: Craft,
    made: Compiled,
    from:
      | { start: StartAt; t: number; site: string; spot?: string | undefined }
      | {
          save: FlightSave;
          say: string;
          joined?: "dock" | "undock" | undefined;
          who?: DockWith | undefined;
        },
    padIntro: boolean,
    begins?: Begins,
  ) => void;
  /** Holds the picture as it is until the next flight is drawn (app/inOut.ts). False: it can't be drawn just now. */
  holdPicture: () => boolean;
  setApp: (m: "flight" | "editor") => void;
  goHangar: () => Promise<void>;
}
let main: SwitchingHooks;

/** Have what this ship is drawn from here before it is flown; it says so if that takes a while. */
async function ready(c: Craft) {
  const say = setTimeout(
    () => showMsg(`Getting the parts of ${c.name} ready`),
    400,
  );
  await haveModels(c.parts.map((p) => p.part)).finally(() => clearTimeout(say));
}

// ---- Leaving a ship and taking another: stuck, letGo, resume, flyOn, switchTo ----

/** Why the ship being flown can't be left to itself just now (null: it can). */
export function stuck(but?: string): string | null {
  if (!snap) return "Still loading";
  if (snap.mode === "destroyed") return null;
  if (snap.thrust > 0) return "Cut the engines before you leave this ship";
  if (snap.pad && snap.pad.held && snap.pad.seq >= 0)
    return "Countdown in progress";
  if (snap.ground && snap.mode === "flight")
    return "Wait until the ship has come to rest";
  if (pushed(snap))
    return "You can leave a ship on the ground, or coasting above the air";
  const off =
    snap.mode === "landed" &&
    snap.crew.out.find(
      (o) =>
        o.id !== but &&
        !isGuest(o.id) &&
        (o.mode === "free" || o.mode === "tumble"),
    );
  return off
    ? `${crewMember(off.id)?.name ?? "Someone"} is still in the air`
    : null;
}
export const fateOf = (v: Vessel) =>
  fateFor(v, live.world.revert, pathFrom, !!snap?.drive);
const pathFrom = (save: FlightSave) =>
  askPredictor<Track>({ kind: "track", save });
let leaving!: {
  putBack: (v: Vessel) => Promise<Vessel>;
  fateOf: (v: Vessel) => Promise<Fate>;
  whereIs: (v: Vessel) => string;
  worldBack: (b: Before) => void;
  resume: (
    v: Vessel,
    say: string,
    joined?: "dock" | "undock",
    who?: DockWith,
  ) => void;
};
export let recall!: {
  first(): Promise<boolean>;
  toBuilder(): Promise<void>;
  tell(): Promise<void>;
};

/** The target goes with the ship that is left. */
function forget() {
  setTarget(null);
  setTargetShip(null);
  setTargetPart(null);
}

/** Nobody flies the present ship any more. False: the player would rather stay with it. The world may have gone back: look ships up again. */
export async function letGo(): Promise<boolean> {
  await pauseWorld();
  const v = live.active;
  if (!v) {
    forget();
    return true;
  }
  if (appMode === "editor") {
    const put = await putAway(v, live, leaving);
    if (put) forget();
    return put;
  }
  if (v.state.mode === "flight" && !snap?.drive) {
    // what is on wheels stops by itself
    const n = await ask(
      `${v.name} is still in the air`,
      "Leave it now and nobody is at the controls: it will most likely be lost.",
      [`Back to ${v.name}`, "Leave it"],
    );
    if (n !== 1) {
      setWarp(0);
      return false;
    }
  }
  live.leave();
  forget();
  return true;
}

/** Said once for each part that has a stand-in: its name, and its mod's where that is known. */
const told = new Set<string>();
function tellStandIns(c: Craft) {
  const all = [...c.parts, ...(c.loose ?? []).flatMap((l) => l.parts)];
  const names = [...new Set(all.flatMap((p) => wasOf(p) ?? []))].filter(
    (n) => !told.has(n),
  );
  if (!names.length) return;
  const each = names.map((n) => {
    told.add(n);
    const mod = installed.get(n.split(".", 1)[0])?.name;
    return mod ? `${n} (${mod})` : n;
  });
  void ask(
    "Parts that aren't here",
    `${c.name} is missing ${each.join(", ")}. Plain blocks stand in: the real parts are back when their mod is.`,
    ["OK"],
  );
}

/**
 * Could a ship about this world be taken in place? Not if the picture is of somewhere else (the builder, the map, a view
 * on its way from it, the launch's camera move), nor from a wreck, which would be gone.
 */
const inSight = (body: number) =>
  appMode === "flight" &&
  !!snap &&
  snap.mode !== "destroyed" &&
  snap.body === body &&
  !mapMode &&
  !browsing &&
  !infraOn &&
  !intro &&
  !zoomIn &&
  !swapping;

/** The view goes over to the ship in state s from where the last picture had it. Not in a headset, whose view is the player's own. */
function takeView(s: FlightSave) {
  camGlide.cut();
  if (vr?.on || inside() || float.id) return;
  const f = theFrame;
  // The ship's root at the moment of that picture, and what the view looked at, seen from it.
  const root = add(bodyPos(f.B, f.t), add(s.r, scale(s.v, f.t - s.t)));
  const looked = add(f.focus, scale(f.nose, f.evaS ? 0 : camSlide));
  camGlide.come(sub(looked, root));
}

/** The ship is being flown from where it is. */
export function resume(
  v: Vessel,
  say: string,
  joined?: "dock" | "undock",
  who?: DockWith,
) {
  const c = live.craftOf(v)!;
  // Nothing to go back to with this one: then no checkpoint is taken (or promised) in orbit either.
  if (live.world.revert?.vessel !== v.id) {
    live.world.revert = null;
    v.state = { ...v.state, orbited: true };
  }
  live.begin(v);
  void keepSafe(v);
  // There is nothing to fly by a beacon but the people round it; nor where all of them have got out.
  const lost = leftAlone(c, v.state)?.id;
  const wasInside = !!joined && inside();
  const here =
    inSight(v.state.body) &&
    (!!joined || !!fleet.partsOf(v.id)) &&
    main.holdPicture();
  if (here) takeView(v.state);
  main.launch(
    c,
    crewed(compile(c), v.state),
    { save: v.state, say, joined, who },
    false,
    here ? "here" : "elsewhere",
  );
  if (lost) setEvaWant(lost);
  setStayInside(wasInside || startsSeated(vr));
  tellStandIns(c);
  // The target is this ship's own: none, if it has no plan.
  const p = v.plan;
  voice.resume(v.id, p?.trip ?? null);
  const aimed = p?.ship != null && shipName(p.ship) !== null ? p.ship : null;
  if (aimed !== targetShip) setTargetPart(null);
  setTarget(p && p.target !== null && BODIES[p.target] ? p.target : null);
  setTargetShip(aimed);
  if (p) {
    if (p.hop && v.state.mode !== "landed") {
      setHopping({
        ...p.hop,
        key: "",
        why: "",
        on: true,
        up: true,
        asked: 0,
        gen: -1,
      });
    }
    setQueue(
      p.nodes.map((n) => {
        const m = { ...newNode(n, n.kind, n.recipe), hand: n.hand };
        return n.post
          ? {
              ...m,
              begun: true,
              fresh: false,
              D: n.post.dv,
              post: {
                ...n.post,
                el: elements(n.post.r, n.post.v, BODIES[n.post.body].mu),
              },
            }
          : { ...m, fresh: n.t > v.state.t };
      }),
    );
    setQueueVer(queueVer + 1);
    if (queue.length) unsettle(0);
  }
  void look();
}

/** On with the ship last flown. */
export function flyOn() {
  const to = takeLate(live.active);
  if (to) return to === "safe" ? backToSafe() : goBack(to);
  return alone(async () => {
    const v = live.active;
    if (!v) return;
    if (!live.craftOf(v) || missingParts(live.craftOf(v)!).length) {
      return void showMsg(`${v.name} has parts of a mod that isn't on`);
    }
    await ready(live.craftOf(v)!);
    Object.assign(chase, defaultView("surface"));
    setCamQSet(false);
    resume(v, `Back on ${v.name}`);
  });
}
export function switchTo(id: string) {
  closeView();
  if (live.active?.id === id)
    return appMode === "editor" ? flyOn() : Promise.resolve();
  return alone(async () => {
    let i = live.idle.get(id);
    const why = appMode === "flight" ? stuck() : null;
    if (!i) return;
    if (why) return void showMsg(why);
    if (!i.craft)
      return void showMsg(`${i.v.name} has parts of a mod that isn't on`);
    if (live.falling(i, worldTime())) {
      return void showMsg(
        i.v.auto
          ? `${i.v.name} is flying itself: take over once it coasts`
          : `${i.v.name} is coming down: it is too late to take over`,
      );
    }
    const near = appMode === "flight" && isNear(id);
    if (!(await letGo())) return;
    i = live.idle.get(id);
    if (!i) return void showMsg("That ship isn't there any more");
    // Nobody flies the one left now: it would be drawn twice until resume(), so the picture is held from here.
    if (inSight(i.v.state.body) && fleet.partsOf(id)) main.holdPicture();
    await ready(live.craftOf(i.v)!);
    const t = live.world.t;
    i.v.state = carryOn(
      i.v.state,
      i.track ??
        (i.v.state.mode === "landed"
          ? null
          : await askPredictor<Track>({ kind: "track", save: i.v.state })),
      t,
    );
    if (mapMode) toggleMap();
    resume(i.v, `Now flying ${i.v.name}`);
    if (!near) {
      Object.assign(chase, defaultView("surface"));
      setCamQSet(false);
    }
    void live.save();
  });
}
export async function comingDown(i: Idle, at: number) {
  const B = BODIES[i.track!.patches[i.track!.patches.length - 1].body];
  const s = Math.max(0, at - worldTime());
  const what = `${i.v.name} reaches ${B.atmosphere ? `the air of ${B.name}` : `the surface of ${B.name}`} in ${fmtTime(s)}`;
  if (stuck()) return showMsg(`${what}. You can't leave this ship now`);
  if (
    (await ask(
      "A ship is coming down",
      `${what}. With nobody at the controls it will most likely be lost.`,
      [`Fly ${i.v.name}`, "Leave it"],
    )) === 0
  ) {
    void switchTo(i.v.id);
  }
}

// ---- To the pad, and back to it ----

/** As alone(), for what leads to a ship: in VR, back to the page if it didn't. */
const toShip = (go: () => Promise<void>) => {
  const done = alone(go);
  if (vr) {
    void Promise.resolve(done).then(() => {
      if (appMode !== "flight" && titleScreen.covers)
        vr!.leave("no ship to see");
    });
  }
  return done;
};

/** when: the time of day, if it is chosen already. */
export function rollOut(c: Craft, when?: When) {
  c = renamed(cloneCraft(c));
  if (needSite()) return newSite();
  vr?.go();
  return toShip(async () => {
    const no = online?.cantLaunch(c);
    if (no) return showMsg(no);
    const paid = earning.on ? earning.needs(c) : null;
    if (paid?.say.length)
      return showMsg(`${c.name} can't be launched. ${paid.say.join(". ")}`);
    if (await askLaunch(c, when, paid?.price ?? 0)) return;
    const instead = swapping && !!live.active && !live.active.flown;
    if (live.active && !live.active.flown) {
      await pauseWorld();
      earning.home(live.active);
      live.drop(live.active.id);
    } // it never left: this one takes its place
    const was = live.active;
    if (!(await letGo())) return;
    setSimGen(simGen + 1);
    setSnap(null); // the last flight no longer keeps the clock
    /** Called off: the builder, with the last ship still there to fly on. */
    const off = () => {
      const last = was && live.idle.get(was.id)?.v;
      if (swapping && last) return resume(last, `Back on ${last.name}`);
      if (last) live.begin(last);
      if (appMode !== "editor") main.setApp("editor");
    };
    const site = siteById(live.world.site);
    if (!(await readyAt(site, c, engineerAt(site), (t) => news.push(t))))
      return off();
    await look();
    // (asked already for the one whose place this takes)
    const t = await launchTime(site, when ?? (instead ? "now" : undefined));
    if (t === null) return off();
    if (t !== live.world.t) {
      live.world.t = t;
      await look();
    }
    vr?.go(); // again, if a question brought the player back to the page
    if (await begin(c, "pad", site.id, chosenSpot(site, c)))
      showMsg(`A sponsor pays for ${c.name}`);
  });
}

/** A new ship at the start of its flight, at the world's present time. True: a sponsor paid for it. */
export async function begin(
  was: Craft,
  start: StartAt,
  site: string,
  spot?: Spot,
) {
  const { craft: c, say } = asBuilt(fitted(was));
  if (say) showMsg(say);
  await ready(c);
  const before = live.before();
  const it = cloneCraft(c);
  main.launch(
    it,
    main.withCrew(it, seatAll(it)),
    { start, t: live.world.t, site, spot },
    start === "pad",
  );
  setStayInside(startsSeated(vr));
  tellStandIns(c);
  const v = live.add(it.name, it, (await saveOf())!);
  v.flown = start !== "pad";
  const bought = earning.on ? earning.pay(v, site) : null;
  if (bought?.why) console.error(`"${v.name}" wasn't paid for: ${bought.why}`);
  live.world.revert = unlessShared({
    vessel: v.id,
    site,
    ...(spot !== undefined && { spot }),
    craft: honest(it),
    launch: before,
    marks: [],
    ...(typeof start === "object" ? { placed: start } : {}),
  });
  await keepSafe(v);
  void look();
  void live.save();
  navigator.storage?.persist?.().catch(() => {}); // or the browser may clear it out after a while
  return !!bought?.sponsor;
}

/** Take the ship to another pad or runway of its base. One that is damaged is repaired first. */
async function startFrom(s: Placed, p: Spot) {
  if (!(await spotReady(s, p, engineerAt(s), (t) => news.push(t)))) return;
  send({ type: "moveTo", site: s.id, spot: p });
  live.world.revert!.spot = p;
  setWheelsUp(true);
  setCamQSet(false);
  void noteFlight();
}

/** A ship that hasn't left can start from another pad or runway of its base. */
export function drawSpots() {
  const v = live.active;
  const s = siteById(live.world.revert?.site);
  const here =
    snap &&
    v &&
    !v.flown &&
    appMode === "flight" &&
    !browsing &&
    !mapMode &&
    !evaId &&
    !inside() &&
    !float.id &&
    !vr?.on &&
    !intro &&
    !swapping &&
    live.world.revert?.vessel === v.id &&
    s.id === live.world.revert.site &&
    s.body === snap.body &&
    !snap.crew.out.length &&
    (snap.pad?.seq ?? -1) < 0;
  if (!here) return showSpots(null);
  const at = atBody(BODIES[s.body], snap!.t, snap!.r);
  const near = (p: Spot, q: Vec3) =>
    offSpot(s, p, q, BODIES[s.body].radius) < 25;
  const all = spotsOf(s);
  const on = all.find((p) => p !== PAD && near(p, at)) ?? PAD;
  showSpots({
    site: s,
    on,
    taken: all.filter(
      (p) =>
        p !== on &&
        [...live.idle.values()].some(
          ({ v: { state } }) =>
            state.mode === "landed" &&
            state.body === s.body &&
            near(p, state.pf!),
        ),
    ),
    go: (p) => void startFrom(s, p),
  });
}

/** Put straight into orbit (src/app/place.ts). */
let placeHooks!: {
  alone: (f: () => Promise<void>) => Promise<void>;
  letGo: () => Promise<boolean>;
  noFlight: () => void;
  look: () => Promise<void>;
  begin: (
    was: Craft,
    start: StartAt,
    site: string,
    spot?: string,
  ) => Promise<boolean>;
  saved: () => Record<string, Craft>;
  showMsg: (said: string) => void;
};
export const place = (first?: string) => placeShip(placeHooks, first);

/** As a passenger in another agency's ship: a copy of it here, with one of ours in that seat, never paid for or kept. */
export async function rideIn(
  c: Craft,
  crew: CCrew[],
  save: FlightSave,
  host: string,
) {
  await ready(c);
  main.launch(c, { ...main.withCrew(c, []), crew }, { save, say: "" }, false);
  live.add(c.name, c, save).guest = host;
}

/** The whole world as it was then, with nobody flying. */
function worldBack(b: Before) {
  online?.wentBack();
  setSimGen(simGen + 1);
  setSnap(null);
  live.back(b);
  // The ship gone back with starts again with nothing planned.
  delete live.idle.get(live.world.revert?.vessel ?? "")?.v.plan;
  forget();
  unfound(b.t);
  unhurt(b.t);
  if (earning.on) {
    tellSites();
    live.settle();
  } // a base may be what it was before it was raised
}
export function goBack(to: "launch" | Mark) {
  return alone(async () => {
    const r = live.world.revert;
    const b = r && (to === "launch" ? r.launch : to);
    if (!r || !b) return;
    worldBack(b);
    if (to === "launch") {
      await begin(
        r.craft,
        r.placed ?? startAt,
        r.site ?? live.world.sites[0].id,
        r.spot,
      );
      showMsg(
        startAt === "pad" && !r.placed
          ? "Back on the launch pad"
          : "Back to the orbit start",
      );
      return;
    }
    const v = live.idle.get(r.vessel)!.v;
    await ready(live.craftOf(v)!);
    toMark(r, v, to);
    resume(v, `Back to: ${to.label}`);
    void live.save();
  });
}

export function wireSwitching(hooks: SwitchingHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startSwitching() {
  wireSafe({
    path: pathFrom,
    alone: alone,
    pauseWorld: pauseWorld,
    ready,
    resume,
    toBuilder: main.goHangar,
    recover: (v, left) => {
      const home = !left && removeLabel(v) === "Recover";
      return dropShip(v, home, true);
    },
    launch: (c) => {
      if (c) editor.load(c);
      editor.launchNow();
    },
  });
  leaving = {
    putBack,
    fateOf,
    whereIs: (v: Vessel) => whereIs(v),
    worldBack,
    resume,
  };
  recall = recaller(live, {
    ...leaving,
    flying: () => appMode === "flight",
    goHangar: main.goHangar,
    menu,
  });
  takeOverBy(switchTo);
}

/** And what runs further on. */
export function startSwitching2() {
  placeHooks = {
    alone,
    letGo,
    noFlight: () => {
      setSimGen(simGen + 1);
      setSnap(null);
    },
    look: look,
    begin,
    saved: savedCrafts,
    showMsg,
  };
  addPlaceSettings(placeHooks, () => toggleMenu(false));
}
