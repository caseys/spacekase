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
  craft,
  fleet,
  mapMode,
  mapHome,
  mapFocus,
  others,
  browsing,
  queue,
  target,
  adding,
  letGoOfBurn,
  infraOn,
} from "./ctx";
import * as THREE from "three/webgpu";
import { send } from "./simLink";
import { atBody } from "../sim/axis";
import { flyAt } from "./takeOver";
import { moonHidden } from "../render/bodyOrbits";
import { radiationLines } from "../science/notebook";
import { FIELDS } from "../science/radiation";
import { kindOf } from "./targets";
import { inAu, SYSTEMS } from "../ui/starArrows";
import { askName } from "../ui/worlds";
import { latLon, findRoom, nextName } from "../world/sites";
import { toggleTarget, focusBody, focusAndTarget, addNode } from "./targeting";
import { relW, toScreen, pathTimeAt, pathOf } from "./nodePanel";
import { onShip, pumpable, alike, partMenuFor } from "./partMenus";
import { crewMenu } from "./evaMenus";
import { othersMenu } from "./othersView";
import {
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

/** Where on the paths a burn could go: the time, and how many burns come before it. */
function placeOnPath(x: number, y: number): { t: number; i: number } | null {
  let best: { t: number; i: number } | null = null;
  let d = 14;
  for (let i = queue[0]?.begun ? 1 : 0; i <= queue.length; i++) {
    const h = pathTimeAt(x, y, d, ...pathOf(i));
    if (h && !(queue[i] && h.t > queue[i].t)) {
      best = { t: h.t, i };
      d = h.d;
    }
  }
  return best;
}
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
  menu.show(x, y, () =>
    snap && snap.mode !== "destroyed" && onShip(i) ? partMenuFor(i) : null,
  );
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
  if (snap.mode === "destroyed") return;
  // On a spacewalk too: the part under the ray. The person's own menu (Climb in, Let go) is a right-click on them.
  const hit = rocket.pickAny(ray);
  if (!hit) {
    if (menuAt(ray, e.clientX, e.clientY)) return;
    if (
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
  partMenu.show(e.clientX, e.clientY, () =>
    "part" in hit
      ? partMenuFor(hit.part, hit.on?.parent?.name === "hatch")
      : coverMenu(hit.cover),
  );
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
    if (d >= bd || moonHidden(b, d, pxPerRad, t, target, mapFocus)) continue;
    const p = toScreen(at);
    const R = (b.radius / d) * pxPerRad;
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
    if (!b.star || b.hole) {
      rows.push(
        ...radiationLines(radiation.book, b).map((text): MenuRow => ({
          kind: "info",
          text,
        })),
      );
      if (FIELDS[b.name] && radiation.book.page(b)?.shells) {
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
async function placeAt(x: number, y: number) {
  const hit = bodyUnder(x, y);
  if (!hit || hit.dot) return barText(hit ? "Zoom in on it first" : undefined);
  const no = noSiteOn(hit.id);
  if (no) return barText(no);
  const B = BODIES[hit.id];
  const spot = globePoint(hit.id, x, y);
  if (!spot) return barText();
  const room = findRoom(B.id, spot);
  if (typeof room === "string") return barText(`${room}. Tap somewhere else`);
  const first = needSite();
  const story = homeOnly() && !earning.program.now.done.size;
  const name = await askName(
    `New launch site on ${B.name}, ${latLon(room.dir)}`,
    nextName(ownSites(), B.id),
    "Build it",
  );
  if (!name || !browsing) return;
  const id = addSite(B.id, room, name);
  // Somebody nobody knows of yet may be there already: the first ship waits until it is certain (else it has been said why).
  if (!(await live.keptSite(id)))
    return barText("Somebody is there already. Tap somewhere else");
  setPlacing(false);
  chooseSite(id);
  if (toPicker || first) closeMap(); // built and chosen: on with the launch
  if (story) void opening?.fly();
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
    canvas.addEventListener("pointermove", (e) => {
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
      const free = !queue.length || adding;
      const tt = hit?.dot
        ? null
        : free
          ? placeOnPath(e.clientX, e.clientY)
          : pathTimeAt(e.clientX, e.clientY, 14);
      if (tt === null) {
        if (hit) bodyMenu(hit.id, e.clientX, e.clientY);
        return;
      }
      if ("i" in tt) addNode(tt.t, tt.i);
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
