/** One's own ships (rename, remove, aim at, the ships menu and list) and the launch sites. */
import { marksOf, type Vessel, ownSite } from "../world/store";
import { type Vec3, add, len, sub } from "../sim/vec";
import { atBody, atWorld } from "../sim/axis";
import {
  news,
  appMode,
  editor,
  partMenu,
  earning,
  live,
  flown,
  camera,
  crewView,
  setSpeedMode,
  mapMode,
  others,
  browsing,
  picker,
  setTargetAgency,
  infraOn,
  autoDock,
  targetShip,
  setTargetPart,
  setTargetShip,
  BY_BASE,
  setTarget,
  placing,
  setPickedShip,
  pickedShip,
  targetPart,
  setPlacingNow,
} from "./ctx";
import { evaSnap } from "./evaControls";
import {
  whereIs,
  shipName,
  unloadIdle,
  takesMaterial,
  targetButton,
  unloadsAt,
  scrapOf,
  scrap,
  MOST_OTHERS,
} from "./othersView";
import { online } from "./online";
import {
  ask,
  askName,
  list,
  type Row,
  type Foot,
  askAgency,
} from "../ui/worlds";
import { WORLDS, BODIES, bodyPos } from "../sim/bodies";
import { roomOn, siteById, sites, surfaceOf } from "../terrain/sites";
import { showMsg } from "./simLink";
import { story } from "./story";
import { savedCrafts } from "../editor/designs";
import { ships as shipChoice } from "../ui/shipPicker";
import { clubGlider, FIELD, STOCK } from "../vessel/stock";
import type { Craft } from "../vessel/craft";
import {
  shipAim,
  portPair,
  startDocking,
  stopDocking,
  lineUp,
} from "./docking";
import { updateApproaches } from "./targeting";
import { type MenuRow } from "../ui/partMenu";
import { MATERIAL, left } from "../world/stock";
import { fmtKg } from "../vessel/resources";
import { setAccent, setBody, setSecond } from "../render/partmesh";
import { PLAIN } from "../ui/livery";
import { isBehind } from "../render/bodyOrbits";
import { fmtDist } from "../ui/hud";
import { relW, toScreen } from "./nodePanel";
import { lies, recover, removeLabel } from "./safe";
import { renameMark } from "../vessel/dock";
import { recovered, ended } from "../gate/asks";
import { partDef } from "../vessel/catalog";
import { docks } from "../vessel/pointSize";
import { safeText } from "../vessel/partFile";
import { deckAt } from "../render/pads";
import { shipFrom } from "./shack";
import { standsBy } from "./launching";
import { clearDebris } from "./wrecks";
import { isDebris } from "../world/debrisCaps";
import { latLon, noSite } from "../world/sites";
import {
  flyAgain,
  routeOf,
  dropRoutes,
  flightList,
  flightSays,
  leavingFrom,
} from "./routes";
import { stuck, flyOn, switchTo } from "./switching";
import {
  barText,
  openMap,
  openInfra,
  closeInfra,
  infraSite,
} from "./builderMap";
import { tellSites, look } from "./openWorld";
import { toggleMenu } from "./gameMenu";
import { marker } from "./frameHud";
import {
  worldTime,
  ownSites,
  siteName,
  keepSite,
  siteChoice,
  needSite,
} from "./worldNow";

// ---- One's own ships: rename, remove, aim at, the ships menu and list ----
export const aboard = (v: Vessel) => {
  const n =
    (v.state.crew?.aboard.length ?? 0) + (v.state.crew?.out.length ?? 0);
  return n ? `${n} crew` : "no crew";
};
async function renameShip(v: Vessel) {
  const n = await askName("Rename the ship", v.name, "Rename");
  if (!n) return;
  const was = v.name;
  live.rename(v.id, n);
  if (v === live.active) renameMark(flown, was, v.name);
  live.keep();
}
async function removeShip(v: Vessel) {
  const stranded = removeLabel(v) === "Send for them";
  if (lies(v) && !stranded) return recover(v);
  const verb = stranded ? "Send for them" : "Remove";
  const n = await ask(
    stranded ? `Send for ${v.name}?` : `Remove ${v.name} from the world?`,
    `${stranded ? "A rescue party brings them back to the space centre." : "The ship is gone for good, and its crew are back at the space centre."} This can't be undone.`,
    [verb, "Cancel"],
  );
  if (n !== 0 || (live.active === v && appMode === "flight")) return;
  // Fetched people bring nothing back: crashing on purpose must not pay.
  await dropShip(v, false);
  if (appMode === "editor") editor.show();
}

/** ending: the flight ends here, so the news says so. False: a mod refused the recovery, and it is still there. */
export async function dropShip(v: Vessel, home: boolean, ending = false) {
  const back = await recovered(v, home, earning);
  if (back === null) return false;
  ended(v, home, ending, back);
  live.drop(v.id, { t: worldTime(), why: home ? "Recovered" : "Removed" });
  if (back)
    news.push(`${v.name} is home: ${back.toLocaleString("en")} credits back`);
  // Going back would bring it home twice.
  live.world.revert = null;
  if (pickedShip === v.id) setPickedShip(null);
  await look();
  void live.save();
  return true;
}
export function aimAt(id: string | null, part: number | null = null) {
  setTargetAgency(null);
  setTarget(null);
  setTargetShip(id);
  setTargetPart(id === null ? null : part);
  updateApproaches();
  const i = id === null ? null : live.idle.get(id);
  if (shipAim()) setSpeedMode("target"); // near enough to see: the flight panel turns to it
  showMsg(
    id !== null
      ? `Target: ${shipName(id)}${part !== null && i?.craft ? `, ${partDef(i.craft.parts[part].def).short.toLowerCase()}` : ""}`
      : "Target cleared",
  );
}

/** Rows to aim at the part under the pointer, if it is one worth aiming at. */
function aimRows(v: Vessel, part: number | null): MenuRow[] {
  const c = live.idle.get(v.id)?.craft;
  const d = part !== null && c ? partDef(c.parts[part].def) : null;
  if (browsing || !d || (!docks(d) && d.kind !== "pod")) return [];
  const on = targetShip === v.id && targetPart === part;
  return [
    {
      kind: "button",
      label: on
        ? "Clear target"
        : `Target this ${docks(d) ? "docking port" : "command pod"}`,
      act: () => {
        partMenu.hide();
        if (on) aimAt(null);
        else aimAt(v.id, part);
      },
    },
  ];
}
export function shipsMenu(
  ids: string[],
  x: number,
  y: number,
  part: number | null = null,
) {
  const vs = ids.flatMap((id) => live.idle.get(id)?.v ?? []);
  if (vs.length > 1) {
    partMenu.show(x, y, () => ({
      title: `${vs.length} ships`,
      sub: "",
      rows: vs.map((v) => ({
        kind: "button" as const,
        label: v.name,
        act: () => shipsMenu([v.id], x, y),
      })),
    }));
    return;
  }
  const v = vs[0];
  if (!v) return;
  setPickedShip(v.id);
  const then = (f: () => void) => () => {
    partMenu.hide();
    f();
  };
  partMenu.show(x, y, () => ({
    title: v.name,
    sub: aboard(v),
    rows: [
      { kind: "info", text: whereIs(v) },
      ...flightSays(v).map((text): MenuRow => ({ kind: "info", text })),
      ...aimRows(v, part),
      ...(v.auto && live.falling(live.idle.get(v.id)!, worldTime())
        ? [
            {
              kind: "info" as const,
              text: "You can take over once it coasts",
            },
          ]
        : [
            {
              kind: "button" as const,
              label: v.auto ? "Take over" : "Switch to",
              act: then(() => void switchTo(v.id)),
            },
          ]),
      ...(browsing ? [] : [targetButton(v.id)]),
      ...(portPair(v.id)
        ? [
            {
              kind: "button" as const,
              label: "Line up to dock",
              act: then(() => lineUp(v.id)),
            },
            {
              kind: "button" as const,
              label: autoDock === v.id ? "Stop docking" : "Dock automatically",
              act: then(() =>
                autoDock === v.id
                  ? stopDocking("You have the controls")
                  : startDocking(v.id),
              ),
            },
          ]
        : []),
      ...(unloadsAt(v) && (v.state.stores?.[MATERIAL] ?? 0) > 0.5
        ? [
            {
              kind: "button" as const,
              label: `Unload ${fmtKg(v.state.stores![MATERIAL])} at ${unloadsAt(v)!.name}`,
              act: then(() => {
                const b = unloadsAt(v);
                if (b) unloadIdle(v, b);
              }),
            },
          ]
        : []),
      ...(scrapOf(v)
        ? [
            {
              kind: "button" as const,
              label: "Take apart",
              act: then(() => void scrap(v)),
            },
          ]
        : []),
      // (somebody on their own goes by their name)
      ...(v.person
        ? []
        : [
            {
              kind: "button" as const,
              label: "Rename",
              act: then(() => void renameShip(v)),
            },
          ]),
      {
        kind: "button",
        label: removeLabel(v),
        act: then(() => void removeShip(v)),
      },
    ],
  }));
}
/** One of the game's ready-made ships is for this agency to have. In the shared world, only what one has learned and the base takes (money aside), and the club's glider; while a story is told, the one for its next step. */
function forUs(c: Craft): boolean {
  if (story?.home.on()) return c.name === story.home.forStep().name;
  if (!online?.playing() || !earning.on || c.name === clubGlider().name)
    return true;
  const { say, short } = earning.needs(c);
  return say.length <= (short ? 1 : 0);
}
/** Where progress is earned: the longest runway of the base launched from takes one of the game's planes. */
function hasRoom(c: Craft): boolean {
  const { runs } = STOCK.find((s) => s.craft.name === c.name) ?? {};
  if (!earning.on || !runs) return true;
  const way = needSite() ? undefined : siteById(live.world.site).strips[0]?.way;
  return !!way && FIELD * Math.max(...runs[surfaceOf(way)]) <= roomOn(way);
}
/** The page's picker shows this one of the game's: to launch, only what the runway takes too; to work on in the builder, any that is for us. */
export const gameShip = (c: Craft) =>
  forUs(c) && (!!picker?.opening || hasRoom(c));
/** The ships to choose from where the page's picker isn't: the player's own, and those of the game's. In the builder they are to work on, at the booth to launch. */
export function shipsOffered() {
  const all = savedCrafts();
  return shipChoice(
    Object.keys(all)
      .sort()
      .map((n) => all[n]),
    (c) => (earning.on ? earning.needs(c) : null),
    earning.on,
  ).filter(
    (s) =>
      s.own || (forUs(s.craft) && (appMode === "editor" || hasRoom(s.craft))),
  );
}
export function shipList() {
  list(`Ships in ${live.world.name}`, NO_SHIPS, ...shipRows(shipList), true);
}
export const NO_SHIPS = "No ships yet. Whatever you launch stays here.";

/** The ships in this world; again: show them anew after a change. */
export function shipRows(again: () => void): [Row[], Foot[]] {
  const flying = appMode === "flight" ? live.active : null;
  const why = flying ? stuck() : null;
  return [
    live.all.map((v): Row => {
      const i = live.idle.get(v.id);
      const dead =
        i && !i.craft ? "It has parts of a mod that isn't on" : undefined;
      return {
        title: v.auto ? `↻ ${v.name}` : v.name,
        sub: [whereIs(v), aboard(v), ...flightSays(v)].join(" · "),
        on: v === live.active,
        acts: [
          ...(v === flying
            ? []
            : [
                {
                  label: "Fly",
                  act: () =>
                    void (v === live.active ? flyOn() : switchTo(v.id)),
                  off: dead ?? why ?? undefined,
                },
              ]),
          ...(v.person
            ? []
            : [
                {
                  label: "Rename",
                  player: true, // (typed)
                  act: () => void renameShip(v).then(again),
                },
              ]),
          ...(v !== flying && scrapOf(v)
            ? [{ label: "Take apart", act: () => void scrap(v).then(again) }]
            : []),
          ...(v === flying
            ? []
            : [
                {
                  label: removeLabel(v),
                  act: () => void removeShip(v).then(again),
                },
              ]),
        ],
      };
    }),
    [
      {
        label: "Import ship",
        file: true,
        act: () => {
          toggleMenu(false);
          picker?.openFiles();
        },
      },
      ...(online?.playing()
        ? [
            {
              label: "Other agencies",
              player: true,
              act: () => online?.agencyList(),
            },
          ]
        : []),
    ],
  ];
}

// ---- Launch sites, and the agency they belong to ----

export function html(s: string) {
  return safeText(s).replace(/&/g, "&amp;");
}

/** Whose launch site it is (null: nobody's). */
export function agencyOf(id: string) {
  return ownSites().some((s) => s.id === id)
    ? live.world.agency
    : (others.agencies.get(others.sites.get(id)?.agency ?? "") ?? null);
}
export function drawSites(t: number, camWorld: Vec3) {
  if (!mapMode) return;
  const pxPerRad = innerHeight / 2 / Math.tan((camera.fov * Math.PI) / 360);
  const taken = new Set<string>();
  const own: [number, number][] = [];
  const dots = new Set(
    WORLDS.filter(
      (B) =>
        (B.radius / Math.max(1, len(sub(camWorld, bodyPos(B, t))))) * pxPerRad <
        12,
    ).map((B) => B.id),
  ); // planets too small for it
  for (const s of sites()) {
    if (dots.has(s.body)) continue;
    const at = deckAt(s, t);
    const a = agencyOf(s.id);
    // One's own come first. Of the rest, those there is room for: there may be thousands.
    const p = toScreen(relW(at));
    const spot = p ? `${Math.round(p[0] / 60)},${Math.round(p[1] / 40)}` : "";
    const theirs = others.sites.has(s.id);
    if (
      theirs &&
      (!p ||
        taken.has(spot) ||
        taken.size >= MOST_OTHERS ||
        p[0] < 0 ||
        p[1] < 0 ||
        p[0] > innerWidth ||
        p[1] > innerHeight)
    ) {
      continue;
    }
    taken.add(spot);
    const bare =
      theirs &&
      p &&
      own.some((o) => Math.abs(o[0] - p[0]) < 70 && Math.abs(o[1] - p[1]) < 34); // only the mark: its name would be in the way
    if (!theirs && p) own.push(p);
    marker(
      `site${s.id}`,
      `site${s.id === live.world.site ? " on" : ""}${isBehind(s.body, at, t, camWorld) ? " behind" : ""}${theirs ? " other" : ""}`,
      `<i style="--site:${a?.color || "#8899aa"}"></i>${
        bare
          ? ""
          : `<span>${html(s.name)}${a ? `<small>${html(a.name)}</small>` : ""}${
              theirs
                ? ""
                : leavingFrom(s.id)
                    .slice(0, 1)
                    .map((x) => `<small>${html(x)}</small>`)
                    .join("")
            }</span>`
      }`,
      relW(at),
      true,
    );
  }
}

/** The story's marks on the ground, as last drawn: where on their world, so the headset's map can show them later on. */
const groundMarks: { id: string; name: string; body: number; fixed: Vec3 }[] =
  [];
/** Those marks at time t, for the map (chart.ts). */
export const storyMarks = (t: number) =>
  groundMarks.map((m) => ({
    ...m,
    at: add(bodyPos(BODIES[m.body], t), atWorld(BODIES[m.body], t, m.fixed)),
  }));

/** What the story has out there, and its marks: what is on the ground once it is known where. What it has in orbit is marked as ships are. */
export function drawStory(t: number, from: Vec3) {
  const eva = mapMode ? undefined : evaSnap();
  const marks = story?.frame({
    t,
    from,
    mapMode,
    eva: eva ? { body: eva.body, r: eva.r } : null,
    place: (o, at) => o.position.set(...relW(at)),
  });
  groundMarks.length = 0;
  for (const m of marks ?? [])
    if (!m.ship)
      groundMarks.push({
        ...m,
        fixed: atBody(BODIES[m.body], t, sub(m.at, bodyPos(BODIES[m.body], t))),
      });
  for (const { id, name, at, far, body, ship } of [
    ...(marks ?? []),
    ...shipFrom(eva, t),
  ]) {
    if (ship) {
      marker(
        id,
        "ship near",
        `<i></i><span>${html(name)} · ${fmtDist(far)}</span>`,
        relW(at),
        true,
      );
    } else {
      marker(
        id,
        `site${mapMode && isBehind(body, at, t, from) ? " behind" : ""}`,
        `<i style="--site:#ffc46b"></i><span>${html(name)}${mapMode ? "" : `<small>${fmtDist(far)}</small>`}</span>`,
        relW(at),
        true,
      );
    }
  }
}

/** The sites, the agency or the choice between them changed. */
export function sitesChanged() {
  tellSites();
  live.keep();
  picker?.showSite(siteName(), siteChoice());
  editor.showSite(siteName());
  if (browsing) barText();
}
export function chooseSite(id: string) {
  const out = infraOn && id !== infraSite();
  if (out) closeInfra();
  live.world.site = id;
  sitesChanged();
  if (picker?.open) {
    picker.close(); // (another base offers other ships)
    picker.again();
  }
  if (out) return void openInfra();
  if (browsing) barText(`Launching from ${siteById(id).name}`);
}
async function renameSite(id: string) {
  const s = live.world.sites.find((x) => x.id === id)!;
  const n = await askName("Rename the launch site", s.name, "Rename");
  if (n) {
    s.name = n;
    sitesChanged();
  }
}

/** Why a site has to stay (undefined: it can go). */
export function siteHeld(id: string): string | undefined {
  const s = siteById(id);
  if (s.id === live.world.sites[0].id)
    return "Every world keeps its first site";
  const w = live.world.revert;
  const r =
    w &&
    ((appMode === "flight" && !browsing) ||
      live.all.some((v) => v.id === w.vessel))
      ? w
      : null; // else there is no way back to it
  // (debris that is free to go is no reason: dropSite takes it)
  const v =
    live.all.find((v) => standsBy(v, s, BY_BASE) && !live.clearable(v)) ??
    (r
      ? [...r.launch.vessels, ...marksOf(r).flatMap((m) => m.vessels)]
      : []
    ).find((v) => !isDebris(v) && standsBy(v, s, BY_BASE));
  if (v) return `${v.name} stands there`;
  const f = live.all.find(
    (x) =>
      x.auto &&
      routeOf(x.auto) &&
      [routeOf(x.auto)!.from, routeOf(x.auto)!.to].includes(id),
  );
  if (f) return `${f.name} is on its way`;
  if (r?.site === id) return "The flight under way can still go back to it";
  return undefined;
}
async function removeSite(id: string) {
  if (
    siteHeld(id) ||
    (await ask(
      `Remove ${siteById(id).name}?`,
      "The pad and tower go, and the ground is as it was.",
      ["Remove", "Cancel"],
      { player: true },
    )) !== 0 ||
    siteHeld(id)
  ) {
    return;
  }
  dropSite(id);
}
export function dropSite(id: string) {
  const s = siteById(id);
  clearDebris((v) => standsBy(v, s, BY_BASE));
  live.world.sites = live.world.sites.filter((s) => s.id !== id);
  crewView.dropPlaques([id]);
  dropRoutes([id]);
  keepSite();
  sitesChanged();
}
async function editAgency() {
  const a = live.world.agency;
  const n = await askAgency(
    "Your space agency",
    "Its name shows at your launch sites. Its colors are also the livery of your ships and towers.",
    a.name,
    { ...PLAIN, ...a, color: a.color },
  );
  if (!n) return;
  a.name = n.name;
  if (n.color !== a.color) {
    setAccent(n.color);
    editor.showAccent(n.color);
  }
  if (n.second !== a.second) setSecond(n.second);
  if (n.body !== a.body) setBody(n.body);
  live.keep();
}
export function siteMenu(id: string, x: number, y: number) {
  const s = siteById(id);
  const then = (f: () => void) => () => {
    partMenu.hide();
    f();
  };
  const where = {
    kind: "info" as const,
    text: `${BODIES[s.body].name}, ${latLon(s.up)}`,
  };
  if (!ownSites().some((o) => o.id === id)) {
    return partMenu.show(x, y, () => ({
      title: s.name,
      sub: agencyOf(id)?.name ?? "Nobody's",
      rows: [where, ...(browsing ? [] : [targetButton(`site:${id}`)])],
    }));
  }
  const held = siteHeld(id);
  partMenu.show(x, y, () => ({
    title: s.name,
    sub: agencyOf(id)?.name ?? "",
    rows: [
      where,
      ...(browsing ? [] : [targetButton(`site:${id}`)]),
      ...(takesMaterial(s)
        ? [
            {
              kind: "info" as const,
              text: `${fmtKg(left(live.world.stock?.[id], s.built))} of material to build with`,
            },
          ]
        : []),
      ...leavingFrom(id).map((text): MenuRow => ({ kind: "info", text })),
      live.world.site === id
        ? { kind: "info", text: "New ships launch from here" }
        : {
            kind: "button",
            label: "Launch from here",
            act: then(() => chooseSite(id)),
          },
      ...(flyAgain()
        ? [
            {
              kind: "button" as const,
              label: "Supply runs",
              act: then(() => flightList()),
            },
          ]
        : []),
      { kind: "button", label: "Rename", act: then(() => void renameSite(id)) },
      ...(held
        ? []
        : [
            {
              kind: "button" as const,
              label: "Remove",
              act: then(() => void removeSite(id)),
            },
          ]),
    ],
  }));
}
export function siteList() {
  list(
    `Launch sites of ${live.world.agency.name}`,
    "None yet. Choose a place on the map for the first.",
    ownSites().map((s): Row => ({
      title: s.name,
      sub: `${BODIES[s.body].name}, ${latLon(s.dir)}`,
      on: s.id === live.world.site,
      acts: [
        ...(s.id === live.world.site
          ? []
          : [{ label: "Launch from here", act: () => chooseSite(s.id) }]),
        {
          label: "Rename",
          player: true, // (typed: an agent has rename_site)
          act: () => void renameSite(s.id).then(siteList),
        },
        {
          label: "Remove",
          player: true,
          off: siteHeld(s.id),
          act: () => void removeSite(s.id).then(siteList),
        },
      ],
    })),
    [
      {
        label: "New site",
        primary: true,
        player: true, // (pointed at on the map)
        act: () => {
          if (infraOn) closeInfra();
          void newSite();
        },
      },
      ...(flyAgain()
        ? [{ label: "Supply runs", act: () => flightList() }]
        : []),
      {
        label: "Agency",
        player: true,
        act: () => void editAgency().then(siteList),
      },
    ],
    true,
  );
}

// ---- A new launch site: choosing the place on the map ----
export async function newSite() {
  const no = online?.cantBuildSite();
  if (no) return showMsg(no);
  if (!browsing) await openMap();
  if (browsing) setPlacing(true);
}
export function setPlacing(on: boolean) {
  if (placing === on) return;
  setPlacingNow(on);
  partMenu.hide();
  document.body.classList.toggle("placing", on);
  barText();
}
export function addSite(
  body: number,
  at: { dir: Vec3; height: number },
  name: string,
): string {
  const id = ownSite(live.world, { name, body, ...at });
  sitesChanged();
  return id;
}

/** In a world of one's own a site can go on any world with ground. Online, a base elsewhere begins with going there. */
export function noSiteOn(body: number) {
  return noSite(body, flyAgain());
}
