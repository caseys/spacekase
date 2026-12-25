/**
 * The map and the launch site, from the builder. main.ts hands in what it takes (wireBuilderMap).
 */
import { askedAbout, before } from "../gate/before";
import { register } from "./presence";
import {
  type Craft,
  type Compiled,
  compile,
  cloneCraft,
  missingParts,
} from "../vessel/craft";
import { type StartAt, type FlightSave, type DockWith } from "../sim/protocol";
import {
  setOrbitView,
  programPanel,
  canvas,
  snap,
  appMode,
  editor,
  partMenu,
  earning,
  live,
  baseView,
  camera,
  mapMode,
  mapFocus,
  chase,
  infra,
  setSimGen,
  simGen,
  setSnap,
  browsing,
  setCamTween,
  picker,
  setZoomIn,
  baseFov,
  infraOn,
  placing,
  toPicker,
  notebook,
  setBrowsing,
  setToPicker,
  setPickedShip,
  setInfraOn,
  setBaseHost,
  setInfra,
  baseHost,
} from "./ctx";
import { send } from "./simLink";
import { online } from "./online";
import { siteById, HOME, fromPad } from "../terrain/sites";
import { loadCurrentCraft } from "../editor/editor";
import { BODIES, bodyPos } from "../sim/bodies";
import { focusBody } from "./targeting";
import { shipList, siteList, setPlacing, noSiteOn } from "./ownShips";
import { type Vec3, norm, add } from "../sim/vec";
import { worksOf, raiseFor, raiseEntry, worksWanted } from "../progress/ledger";
import { billToPay } from "../progress/parts";
import { FIRSTS } from "../progress/steps";
import { story } from "./story";
import { viewOver, cantLevel } from "../world/sites";
import { onAnyPad } from "./launching";
import { EXAMPLES } from "../vessel/stock";
import { atWorld } from "../sim/axis";
import { setCamQSet } from "./viewState";
import { type Built } from "../terrain/base";
import { type Means } from "../world/building";
import { takesMaterial, engineerAt, booksAt, balanceAt } from "./othersView";
import { left } from "../world/stock";
import { type BaseHost } from "../editor/baseRules";
import { InfraTab } from "../editor/infraTab";
import { clearGround, tellSites, look, alone } from "./openWorld";
import { toggleMap } from "./keyboard";
import { worldTime, needSite, homeOnly } from "./worldNow";
import { showLoading } from "./inOut";

/** What it takes of main.ts. */
export interface BuilderMapHooks {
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
  ) => void;
  setApp: (m: "flight" | "editor") => void;
}
let main: BuilderMapHooks;
let mapBar!: HTMLDivElement;
export function barText(say?: string) {
  mapBar.querySelector("span")!.textContent =
    say ??
    (placing
      ? needSite()
        ? "Your first launch site: tap flat ground. Near the sea is nice, any will do"
        : "Tap the ground where you want the pad"
      : live.idle.size
        ? "Pick a ship to fly, or a launch site"
        : "No ships yet: what you launch shows up here");
  mapBar.querySelectorAll("button")[2].textContent = placing
    ? "Cancel"
    : toPicker
      ? "Back to ships"
      : "Builder";
}
export function openMap() {
  return alone(async () => {
    if (browsing || appMode !== "editor") return;
    partMenu.hide();
    const c = loadCurrentCraft();
    await live.shelve();
    setBrowsing(true);
    setToPicker(!!picker?.open);
    setPlacing(homeOnly()); // before the first site the map is for choosing it
    barText();
    document.body.classList.add("browsing");
    main.launch(
      c,
      compile(c),
      { start: "pad", t: live.world.t, site: live.world.site },
      false,
    );
    send({ type: "setWarp", rate: 0 });
    void look();
    while (!snap) await new Promise((r) => setTimeout(r, 16));
    if (!mapMode) toggleMap();
    // The globe turns about its middle, not about the pad the view looks out from.
    focusBody(siteById(live.world.site).body);
    chase.dist = BODIES[mapFocus].radius * 6;
    if (placing) toFriend();
  });
}

/** Choosing the first launch site, the map goes down to where a friend has theirs, else to Home island. Any other place is as good. */
function toFriend() {
  const f = online?.friendBase(noSiteOn);
  const at = f ?? HOME;
  focusBody(at.body);
  setOrbitView(viewOver(at.body, norm(at.dir), worldTime()));
  if (!f) return;
  barText(`${f.name} is here. Choose a spot near them if you like`);
}

/** Out of the map or the Infra tab, to the builder. */
export function closeView() {
  if (infraOn) closeInfra();
  else if (browsing) closeMap(false);
}
export function closeMap(back = true) {
  if (!browsing || !snap) return;
  setBrowsing(false);
  setPlacing(false);
  document.body.classList.remove("browsing");
  if (mapMode) toggleMap();
  setZoomIn(null);
  setPickedShip(null);
  partMenu.hide();
  setSimGen(simGen + 1);
  setSnap(null); // that flight was only a place to look from
  live.unshelve();
  main.setApp("editor");
  if (toPicker && back) picker!.again();
  setToPicker(false);
}

// ---- The launch site, from the builder ----

/** Like the map, this looks out from a craft on the pad with the clock stopped; here it isn't even drawn. */
export let infraWait = 0;
export const setInfraWait = (v: typeof infraWait) => (infraWait = v);
export let infraCalm = 0; // s the ground has been ready; the view is dark until then
export const setInfraCalm = (v: typeof infraCalm) => (infraCalm = v);
export function openInfra() {
  return alone(async () => {
    if (browsing || appMode !== "editor") return;
    partMenu.hide();
    await live.shelve();
    const site = siteById(live.world.site);
    const there = onAnyPad(site);
    const theirs = there && live.craftOf(there.v);
    const mine = loadCurrentCraft();
    const c =
      theirs && !missingParts(theirs).length
        ? theirs
        : mine.parts.length
          ? mine
          : cloneCraft(EXAMPLES[0]); // the tower fits what stands there
    setBrowsing(setInfraOn(true));
    infraCalm = infraWait = 0;
    document.body.classList.add("browsing", "infra");
    main.launch(
      c,
      compile(c),
      { start: "pad", t: live.world.t, site: site.id },
      false,
    );
    if (mapMode) toggleMap();
    setZoomIn(null);
    setCamTween(null);
    send({ type: "setWarp", rate: 0 });
    void look();
    editor.showInfra(infra.root, infra.handBar, infra.viewBar);
    showLoading(true);
    camera.fov = INFRA_FOV;
    camera.updateProjectionMatrix();
    infra.open();
    while (!snap) await new Promise((r) => setTimeout(r, 16));
  });
}

/** The middle of the view: a place on the ground, anywhere round the pad. */
export function infraFocus(t: number): Vec3 {
  const s = siteById(live.world.site);
  const B = BODIES[s.body];
  return add(
    bodyPos(B, t),
    atWorld(
      B,
      t,
      fromPad(s, [B.radius + s.ground, infra.look.n, -infra.look.e]),
    ),
  );
}
const INFRA_FOV = 26; // narrow, from far off: nearly a plan drawn at an angle
export function closeInfra() {
  if (!infraOn || !snap) return;
  infra.close();
  setBrowsing(setInfraOn(false));
  document.body.classList.remove("browsing", "infra");
  showLoading(false);
  camera.fov = baseFov;
  camera.updateProjectionMatrix();
  setCamQSet(false);
  partMenu.hide();
  setSimGen(simGen + 1);
  setSnap(null);
  live.unshelve();
  clearGround();
  main.setApp("editor");
}
export function buildAt(id: string, list: Built[]) {
  booksAt(id); // what stood there has worked up to now
  live.world.sites.find((s) => s.id === id)!.built = list;
  tellSites();
  live.keep();
}

/** What there is to build with at a base (null: it takes no material). */
export function meansAt(id: string): Means | null {
  const s = live.world.sites.find((x) => x.id === id);
  return s && takesMaterial(s)
    ? { left: left(live.world.stock?.[id], s.built), engineer: engineerAt(s) }
    : null;
}

export function wireBuilderMap(hooks: BuilderMapHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startBuilderMap() {
  register({ name: "infra", is: () => infraOn, leave: closeInfra });
  register({
    name: "sites",
    is: () => browsing && placing,
    leave: () => setPlacing(false),
  });
  register({ name: "map", is: () => browsing, leave: closeView });
  mapBar = document.createElement("div");
  mapBar.id = "mapbar";
  {
    const b = (text: string, act: () => void) => {
      const e = document.createElement("button");
      e.textContent = text;
      e.onclick = act;
      return e;
    };
    mapBar.append(
      document.createElement("span"),
      b("Ships", () => shipList()),
      b("Launch sites", () => siteList()),
      b("Builder", () => {
        if (placing && !toPicker && !homeOnly()) setPlacing(false);
        else closeMap();
      }),
      notebook.whenFull(b("Notebook", () => notebook.show())),
    );
  }
  document.body.append(mapBar);
  const mapFunds = document.createElement("div");
  mapFunds.id = "mapfunds";
  mapFunds.append(programPanel.button());
  document.body.append(mapFunds);

  /** The base at the launch site, for the Infra tab and the headset's table. */
  setBaseHost({
    built: () => siteById(live.world.site).built ?? [],
    build: (list) => buildAt(live.world.site, list),
    mayBuild: (kind) =>
      askedAbout("before_build")
        ? before("before_build", {
            site: siteById(live.world.site).name,
            kinds: [kind],
          }).then((r) => (r.ok ? null : r.say))
        : null,
    cantLevel: (b, list) => cantLevel(siteById(live.world.site), b, list),
    material: () => meansAt(live.world.site),
    base: () => {
      if (!earning.on) return null;
      const x = earning.program.now;
      const id = live.world.site;
      const goal = earning.goal;
      const bill =
        goal && !missingParts(goal).length ? billToPay(goal) : undefined;
      const aim = story?.aim();
      const want = worksWanted(
        x,
        id,
        [...(bill?.steps ?? []), ...((aim ? FIRSTS[aim].takes : null) ?? [])],
        bill,
      );
      return {
        works: worksOf(x, id),
        next: (work) => {
          const to = raiseFor(x, id, work);
          return to && { ...to, need: want.has(work) };
        },
      };
    },
    raise: (work) => {
      const e = raiseEntry(
        earning.program.now,
        worldTime(),
        live.world.site,
        work,
      );
      const why = e ? earning.add(e) : "It goes no further";
      if (!why) {
        tellSites();
        live.settle();
      }
      return why;
    },
  } satisfies BaseHost);
  setInfra(
    new InfraTab(
      {
        ...baseHost,
        balance: () => balanceAt(live.world.site),
        canvas,
        camera,
        toast: (m) => editor.say(m),
        leave: () => closeInfra(),
        ui: () => editor.root,
      },
      baseView,
    ),
  );
}
