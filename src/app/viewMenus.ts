/**
 * A right-click (or two-finger click) on the view: another ship's menu, the menu of the view itself, of the ground, and
 * of a body in the map. main.ts hands in what it takes (wireViewMenus).
 */
import { type Body, WORLDS, BODIES, bodyPos } from "../sim/bodies";
import { type MapOverlay } from "../render/mapOverlay";
import { type Vec3, len, dot, scale, sub, add, norm } from "../sim/vec";
import { type MenuRow, PartMenu } from "../ui/partMenu";
import {
  canvas,
  camera,
  pad,
  cockpit,
  crewView,
  othersFleet,
  beltsOn,
  setBeltsOn,
  overlayOn,
  setOverlayOn,
  setTankMenus,
  tankMenus,
  opening,
  chosen,
  radiation,
  notebook,
  toPicker,
  welder,
  placing,
  padGear,
  snap,
  rocket,
  appMode,
  earning,
  live,
  partMenu,
  debris,
  wreck,
  craft,
  fleet,
  mapMode,
  mapHome,
  mapFocus,
  bodyOrbits,
  others,
  browsing,
  target,
  letGoOfBurn,
  infraOn,
} from "./ctx";
import * as THREE from "three/webgpu";
import { send } from "./simLink";
import { atBody } from "../sim/axis";
import { flyAt } from "./takeOver";
import { moonHidden } from "../render/bodyOrbits";
import { radiationLines } from "../science/notebook";
import { kindOf } from "./targets";
import { inAu, SYSTEMS } from "../ui/starArrows";
import { askName } from "../ui/worlds";
import {
  latLon,
  findRoom,
  ridgeAhead,
  nextName,
  hasGround,
  cantPut,
} from "../world/sites";
import { earns } from "../progress/program";
import { canPlace, groundTaken } from "./place";
import { placeHere } from "./switching";
import { toggleTarget, focusBody, focusAndTarget, addNode } from "./targeting";
import {
  relW,
  toScreen,
  pathTimeAt,
  spotOnPath,
  hoverPath,
  holdDot,
} from "./nodePanel";
import { onShip, pumpable, alike, partMenuFor, closeTanks } from "./partMenus";
import { crewMenu } from "./evaMenus";
import { markSpot } from "./ground";
import { canRecover, inStory, recover, toShack } from "./safe";
import { autosRow, othersMenu } from "./othersView";
import {
  aimAt,
  shipsMenu,
  chooseSite,
  setPlacing,
  addSite,
  noSiteOn,
} from "./ownShips";
import { barText, closeMap } from "./builderMap";
import { worldTime, ownSites, needSite, homeOnly } from "./worldNow";

/** What it takes of main.ts. */
export interface ViewMenusHooks {
  overlayOf: (b: Body) => MapOverlay | null;
  infraMenu: (title?: string) => {
    title: string;
    sub: string;
    rows: MenuRow[];
  };
}
let main: ViewMenusHooks;

function openTank(i: number, x: number, y: number) {
  const seg = craft.parts[i].pool;
  setTankMenus(
    tankMenus.filter((m) => {
      if (craft.parts[m.part].pool === seg) m.menu.hide();
      return m.menu.isOpen;
    }),
  );
  if (tankMenus.length >= 4) tankMenus.shift()!.menu.hide();
  const menu = new PartMenu(true);
  const taken = tankMenus.map((m) => m.menu.root.getBoundingClientRect());
  tankMenus.push({ menu, part: i });
  // Clear of the ones already open.
  for (const b of taken) {
    if (Math.abs(b.left - x) < 270 && y + 8 < b.bottom + 8 && y + 190 > b.top) {
      if (b.right + 290 < innerWidth) x = b.right;
      else if (b.left > 290) x = b.left - 285;
      else y = b.bottom;
    }
  }
  menu.show(x, y, () => {
    if (!snap || snap.mode === "destroyed" || !onShip(i)) return null;
    const m = partMenuFor(i);
    return { ...m, rows: [...m.rows, ...recoverRows()] };
  });
}

/** See-through for a shell and every shell overlapping it (an engine shroud sits inside the fairing's base). */
function setGhostAround(ci: number, on: boolean) {
  const box = (i: number) =>
    new THREE.Box3().setFromObject(rocket.covers[i].mesh);
  const b0 = box(ci);
  rocket.covers.forEach((_, j) => {
    if (j === ci || box(j).intersectsBox(b0)) rocket.setCoverGhost(j, on);
  });
}
function coverMenu(ci: number) {
  const cv = rocket.covers[ci];
  const k = craft.segments[cv.seg].detach;
  const ghost = rocket.coverGhost.has(ci);
  const rows: MenuRow[] = [
    {
      kind: "toggle",
      label: "See-through",
      on: ghost,
      act: () => setGhostAround(ci, !ghost),
    },
  ];
  if (cv.kind === "fairing" && k >= 0) {
    rows.push({ kind: "info", text: `Jettisons at stage ${k + 1}` });
    if (k === snap!.stageIdx) {
      rows.push({
        kind: "button",
        label: "Jettison now (next stage)",
        act: () => send({ type: "stage" }),
      });
    }
  }
  return {
    title: cv.kind === "fairing" ? "Payload fairing" : "Engine shroud",
    sub: "",
    rows,
  };
}

/** The menu of the other ship there, one's own or not. False: there is none. */
function menuAt(ray: THREE.Raycaster, x: number, y: number): boolean {
  const own = fleet.pick(ray);
  const theirs = own
    ? undefined
    : others.idle.get(othersFleet.pick(ray)?.ship ?? "");
  if (own) shipsMenu([own.ship], x, y, own.part);
  else if (theirs) othersMenu([theirs], x, y);
  return !!own || !!theirs;
}

/** The ray from the camera through a point of the screen. */
function rayAt(x: number, y: number) {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(
    new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1),
    camera,
  );
  ray.camera = camera;
  return ray;
}

/** The menu of what is at a point of the flight view: a right-click, or a finger held there. */
function viewMenu(e: { clientX: number; clientY: number }) {
  if (appMode !== "flight" || mapMode || infraOn || cockpit.on || !snap) return;
  const ray = rayAt(e.clientX, e.clientY);
  const who = crewView.pick(ray);
  if (who) {
    partMenu.show(e.clientX, e.clientY, () => crewMenu(who));
    return;
  }
  if (snap.mode === "destroyed") {
    if (debris.meets(ray, wreck.group)) wreckMenu(e.clientX, e.clientY);
    return;
  }
  // On a spacewalk too: the part under the ray. The person's own menu (Climb in, Let go) is a right-click on them.
  const hit = rocket.pickAny(ray);
  if (!hit) {
    padGear.group.updateWorldMatrix(true, true); // (a ray meets what is hidden too)
    if (menuAt(ray, e.clientX, e.clientY)) return;
    if (canRecover() && debris.meets(ray, wreck.group))
      partMenu.show(e.clientX, e.clientY, () => ({
        title: live.active!.name,
        sub: "A piece of it",
        rows: recoverRows(),
      }));
    else if (
      snap.pad &&
      pad.visible &&
      ray.intersectObject(padGear.group, true).length
    ) {
      partMenu.show(e.clientX, e.clientY, () => main.infraMenu("Launch tower"));
    } else partMenu.hide();
    return;
  }
  if (
    "part" in hit &&
    pumpable(hit.part) &&
    craft.parts.some(
      (p, k) =>
        p.pool !== craft.parts[hit.part].pool &&
        pumpable(k) &&
        alike(hit.part, k),
    )
  ) {
    partMenu.hide();
    return openTank(hit.part, e.clientX, e.clientY);
  }
  partMenu.show(e.clientX, e.clientY, () => {
    const m =
      "part" in hit
        ? partMenuFor(hit.part, hit.on?.parent?.name === "hatch")
        : coverMenu(hit.cover);
    return { ...m, rows: [...m.rows, ...recoverRows()] };
  });
}
/** Last in the menu of one's ship, while it can be recovered. */
const recoverRows = (): MenuRow[] =>
  canRecover()
    ? [
        {
          kind: "button",
          label: "Recover",
          act: () => {
            partMenu.hide();
            closeTanks();
            void recover();
          },
        },
      ]
    : [];
/** Of what is left after a crash: nothing to recover. In the story it still leads home. */
function wreckMenu(x: number, y: number) {
  partMenu.show(x, y, () => ({
    title: "Wreckage",
    sub: "",
    rows: inStory()
      ? [
          {
            kind: "button",
            label: "Recover",
            act: () => {
              partMenu.hide();
              void toShack();
            },
          },
        ]
      : [{ kind: "info", text: "Nothing is left of it to recover" }],
  }));
}

/** The planet or moon at a screen point in the map: on its disc, or near enough to its dot. The nearest one if several.
 *  dot: so small that an orbit round it can't be picked apart from it. */
function bodyUnder(x: number, y: number): { id: number; dot: boolean } | null {
  if (!snap) return null;
  const t = snap.t;
  const pxPerRad = innerHeight / 2 / Math.tan((camera.fov * Math.PI) / 360);
  let best: { id: number; dot: boolean } | null = null;
  let bd = Infinity;
  for (const b of WORLDS) {
    const at = relW(bodyPos(b, t));
    const d = Math.max(
      1,
      len(sub(at, [camera.position.x, camera.position.y, camera.position.z])),
    );
    const p = toScreen(at);
    const R = (b.radius / d) * pxPerRad;
    // (what the map hardly shows is no dot to press)
    if (
      d >= bd ||
      moonHidden(b, d, pxPerRad, t, target, mapFocus) ||
      (R < 12 && bodyOrbits.levelOf(b.id) < 0.2)
    )
      continue;
    if (p && Math.hypot(p[0] - x, p[1] - y) < Math.max(20, R)) {
      best = { id: b.id, dot: R < 12 };
      bd = d;
    }
  }
  return best;
}

/** Where a screen point is on a planet's globe, planet-fixed and unit length; null if it misses. */
function globePoint(i: number, x: number, y: number): Vec3 | null {
  const B = BODIES[i];
  const t = worldTime();
  const o = camera.position;
  const ray = new THREE.Vector3(
    (x / innerWidth) * 2 - 1,
    1 - (y / innerHeight) * 2,
    0.5,
  )
    .unproject(camera)
    .sub(o)
    .normalize();
  const c = sub([o.x, o.y, o.z], relW(bodyPos(B, t)));
  const u: Vec3 = [ray.x, ray.y, ray.z];
  const k = dot(c, u);
  const disc = k * k - dot(c, c) + B.radius * B.radius;
  return disc < 0
    ? null
    : norm(atBody(B, t, add(c, scale(u, -k - Math.sqrt(disc)))));
}
export function bodyMenu(i: number, x: number, y: number) {
  const b = BODIES[i];
  const place = globePoint(i, x, y);
  partMenu.show(x, y, () => {
    const rows: MenuRow[] = [
      mapFocus === i && !mapHome
        ? { kind: "info", text: "In focus" }
        : {
            kind: "button",
            label: "Set focus",
            act: () => {
              partMenu.hide();
              focusBody(i);
            },
          },
    ];
    if (snap && i !== snap.body) {
      rows.push({
        kind: "button",
        label: target === i ? "Clear target" : "Set as target",
        act: () => {
          partMenu.hide();
          toggleTarget(i);
        },
      });
    }
    if (place && !browsing && hasGround(i))
      rows.push({
        kind: "button",
        label: "Target this place",
        act: () => {
          partMenu.hide();
          aimAt(`spot:${markSpot(i, place).id}`);
        },
      });
    if (place && !b.star && hasGround(i) && canPlace() && !earns(live.world)) {
      rows.push({
        kind: "button",
        label: "Place a ship here",
        act: () => {
          partMenu.hide();
          const no = cantPut(i, place, groundTaken(i), true);
          if (no) return barText(no);
          void placeHere(i, place);
        },
      });
    }
    if (!b.star || b.hole) {
      rows.push(
        ...radiationLines(radiation.book, b).map((text): MenuRow => ({
          kind: "info",
          text,
        })),
      );
      if (b.field && radiation.book.page(b)?.shells) {
        rows.push({
          kind: "toggle",
          label: "Show the belts",
          on: beltsOn,
          act: () => {
            setBeltsOn(!beltsOn);
            localStorage.setItem("spacerace.belts", beltsOn ? "on" : "off");
          },
        });
      }
      rows.push({
        kind: "button",
        label: "Notebook",
        act: () => {
          partMenu.hide();
          notebook.show(i);
        },
      });
    }
    if (b.star && !homeOnly()) {
      const here = b.spot ?? [0, 0, 0];
      rows.push({ kind: "info", text: "Go to another star" });
      for (const s of SYSTEMS)
        if (s !== b)
          rows.push({
            kind: "button",
            label: `${s.name} · ${inAu(len(sub(s.spot ?? [0, 0, 0], here)))}`,
            act: () => {
              partMenu.hide();
              focusBody(s.id);
            },
          });
    }
    const autos = autosRow();
    if (autos) rows.push(autos);
    const o = main.overlayOf(b);
    if (o) {
      if (overlayOn && place && o.about)
        rows.push(
          ...o.about(place).map((text): MenuRow => ({ kind: "info", text })),
        );
      rows.push({
        kind: "toggle",
        label: o.name,
        on: overlayOn,
        act: () => {
          setOverlayOn(!overlayOn);
          localStorage.setItem(
            "spacerace.mapOverlay",
            overlayOn ? "on" : "off",
          );
        },
      });
    }
    return {
      title: b.name,
      sub: kindOf(b),
      rows,
    };
  });
}
/**
 * A new launch site where there is room, named: kept and chosen, and the first one online begins the story. The page's
 * map and the headset's globe both make one so. null: made; else why not. built: it is chosen, the story not yet begun.
 */
export async function makeSite(
  body: number,
  room: { dir: Vec3; height: number },
  name: string,
  built?: () => void,
): Promise<string | null> {
  const story = homeOnly() && !earning.program.now.done.size;
  const id = addSite(body, room, name);
  // Somebody nobody knows of yet may be there already: the first ship waits until it is certain (else it has been said why).
  if (!(await live.keptSite(id)))
    return "Somebody is there already. Tap somewhere else";
  setPlacing(false);
  chooseSite(id);
  built?.();
  if (story) void opening?.fly();
  return null;
}
async function placeAt(x: number, y: number) {
  const hit = bodyUnder(x, y);
  if (!hit || hit.dot) return barText(hit ? "Zoom in on it first" : undefined);
  const no = noSiteOn(hit.id);
  if (no) return barText(no);
  const B = BODIES[hit.id];
  const spot = globePoint(hit.id, x, y);
  if (!spot) return barText();
  const room = findRoom(B.id, spot, homeOnly());
  if (typeof room === "string") return barText(`${room}. Tap somewhere else`);
  const first = needSite();
  const name = await askName(
    `New launch site on ${B.name}, ${latLon(room.dir)}${ridgeAhead(B.id, room.dir) ? ". Mountains: hard for gliders" : ""}`,
    nextName(ownSites(), B.id),
    "Build it",
  );
  if (!name || !browsing) return;
  const why = await makeSite(B.id, room, name, () => {
    if (toPicker || first) closeMap(); // built and chosen: on with the launch
  });
  if (why) barText(why);
}

export function wireViewMenus(hooks: ViewMenusHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startViewMenus() {
  {
    let down: { x: number; y: number } | null = null;
    let hold = 0;
    let held = false;
    // iOS sends no contextmenu for a long press, so it is timed here (Android does send one: once is enough).
    canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      clearTimeout(hold);
      if (held) return;
      const at = mapMode && !placing && bodyUnder(e.clientX, e.clientY);
      if (at) bodyMenu(at.id, e.clientX, e.clientY);
      else viewMenu(e);
    });
    // A press that just closed a menu does only that.
    canvas.addEventListener("pointerdown", (e) => {
      clearTimeout(hold);
      held = false;
      down =
        e.isPrimary &&
        e.button === 0 &&
        performance.now() - partMenu.closedAt > 60
          ? { x: e.clientX, y: e.clientY }
          : null;
      // Only where there is a menu to open: elsewhere a slow tap stays a tap (the map, the welding tool).
      if (
        down &&
        e.pointerType !== "mouse" &&
        appMode === "flight" &&
        !mapMode &&
        !infraOn &&
        !cockpit.on &&
        !welder.on
      ) {
        hold = window.setTimeout(() => {
          if (!down) return;
          held = true;
          down = null; // letting go is then not also a tap
          viewMenu(e);
          navigator.vibrate?.(12);
        }, 500);
      }
    });
    canvas.addEventListener("pointerleave", () => hoverPath(null));
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") {
        const free = mapMode && !placing && !e.buttons;
        hoverPath(
          free && !bodyUnder(e.clientX, e.clientY)?.dot
            ? [e.clientX, e.clientY]
            : null,
        );
      }
      if (
        down &&
        e.pointerType !== "mouse" &&
        Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10
      ) {
        clearTimeout(hold);
      }
    });
    canvas.addEventListener("pointercancel", () => {
      clearTimeout(hold);
      down = null;
    });
    canvas.addEventListener("pointerup", (e) => {
      clearTimeout(hold);
      if (!down || !snap) return;
      // A click may wobble a little, with a mouse too.
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10;
      down = null;
      if (moved) return;
      if (!mapMode) {
        if (appMode !== "flight" || cockpit.on) return;
        if (welder.on) return welder.click(e);
        const ray = rayAt(e.clientX, e.clientY);
        const hit = rocket.pickAny(ray);
        if (!hit) menuAt(ray, e.clientX, e.clientY);
        else if ("part" in hit) chosen.tab.toggle(hit.part);
        return;
      }
      if (placing) return void placeAt(e.clientX, e.clientY);
      letGoOfBurn();
      const hit = bodyUnder(e.clientX, e.clientY);
      const spot = hit?.dot ? null : spotOnPath(e.clientX, e.clientY);
      // A finger covers the path: its tap leaves a dot there first, and a tap on that adds the burn.
      const mouse = e.pointerType === "mouse";
      holdDot(mouse ? null : spot);
      // (on another ship's path there is nothing to add)
      if (mouse && spot && "i" in spot) addNode(spot.t, spot.i);
      else if (hit && (mouse || !spot)) bodyMenu(hit.id, e.clientX, e.clientY);
    });
    canvas.addEventListener("dblclick", (e) => {
      const ray = rayAt(e.clientX, e.clientY);
      if (!cockpit.on && !welder.on) flyAt(ray);
      const hit = mapMode && bodyUnder(e.clientX, e.clientY);
      if (hit && (hit.dot || pathTimeAt(e.clientX, e.clientY, 14) === null)) {
        partMenu.hide();
        focusAndTarget(hit.id);
      }
    });
  }
}
