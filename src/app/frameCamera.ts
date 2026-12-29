/**
 * The phase of a frame that places the camera, and the desk at the pad and the opening move with it. main.ts hands in what it takes (wireFrameCamera).
 */

import {
  type Vec3,
  type Quat,
  cross,
  len,
  dot,
  scale,
  norm,
  add,
  sub,
  qRotate,
} from "../sim/vec";
import * as THREE from "three/webgpu";
import {
  desk,
  setDesk,
  field,
  setLaunchedHere,
  homeGround,
  loadScreen,
  boot,
  snap,
  intro,
  float,
  vr,
  welder,
  rocket,
  cockpit,
  walk,
  menu,
  changing,
  craft,
  padSite,
  live,
  flown,
  setSwapping,
  editor,
  terrains,
  camera,
  sparks,
  control,
  chase,
  infra,
  cutScenes,
  simGen,
  browsing,
  setIntro,
  mapMode,
  setMapTween,
  setOrbitView,
  zoomIn,
  setZoomIn,
  mapHome,
  mapFocus,
  infraOn,
  mapTween,
  orbitView,
  keys,
  wheel,
  patches,
  setJolt,
  jolt,
  speedRef,
  shots,
  mobileUI,
  evaId,
  renderer,
} from "./ctx";
import { hullGrab, shack } from "./evaControls";
import {
  send,
  releaseMsg,
  onFlight,
  showMsg,
  cutOff,
  loadFailed,
} from "./simLink";
import { viewOf } from "../modules/camera";
import { partDef } from "../vessel/catalog";
import {
  inside,
  setCamSlide,
  camLast,
  setCamLast,
  camMode,
  camFrame,
  setCamFrame,
  camQSet,
  camQ,
  setCamQSet,
  camOff,
  IDENTITY_Q,
  driveCam,
  setDriveCam,
  camGlide,
  camSlide,
  camOrbits,
  setCamOrbits,
} from "./viewState";
import { type Camera } from "./flightCommands";
import { shipAim } from "./docking";
import { type Frame } from "./framePose";
import { PadBooth } from "../render/vrBooth";
import { cockpitAct } from "../audio/cockpit";
import { chooseSite, shipsOffered } from "./ownShips";
import { toBooth } from "./vrSeat";
import { rollOut } from "./switching";
import { ask } from "../ui/worlds";
import {
  columned,
  columnWidth,
  panelsAway,
  pictured,
  sheetRoom,
} from "../ui/column";
import { isMobile } from "../ui/mobile";
import {
  BODIES,
  bodyPos,
  AU_M,
  surfaceVelocity,
  pressureRatio,
  type Body,
} from "../sim/bodies";
import { Onset, shaking, tremor } from "../render/tremor";
import { defaultView } from "./defaultView";
import { surfaceHeight, MAX_HEIGHT } from "../terrain/height";
import { atBody, atWorld } from "../sim/axis";
import { closestTo } from "../render/bodyOrbits";
import { mapFrame, mapAngles } from "../render/mapPlane";
import { setInfraCalm, infraCalm } from "./builderMap";
import { groundPieces } from "../render/atlas";
import { GROUND_HUNG, Hung } from "../ui/bootWait";
import { elements } from "../sim/kepler";
import { northHere } from "../sim/north";
import { poleOf } from "../sim/pole";
import { sasShown, driversView, flownView } from "./controls";
import { toScreen } from "./nodePanel";
import { siteName, ownSites } from "./worldNow";
import { toggleInside, showLoading, pictureHeld } from "./inOut";
import { flying, v3 } from "./frameTools";

// ---- Looking through a camera part (modules/camera.ts) ----
/** The parts whose camera was on last frame, the one looked through, and the view from outside as it was before. */
let lit = new Set<number>();
let litGen = -1;
let eyePart: number | null = null;
let outside: { az: number; el: number; dist: number; fov: number } | null =
  null;
/** The zoom the wheel asked for, ahead of the sim's answer. */
let asked = { fov: 0, at: 0 };

const cameraOf = (part: number) => {
  // A ship that can't be heard sends no picture either: the view is from outside until it can, and nobody is left looking through an eye they can't switch off.
  if (cutOff !== null) return null;
  const d = craft.parts[part] && partDef(craft.parts[part].def).modules?.camera;
  const s = snap?.mods?.[part]?.camera;
  return d && s ? viewOf(d as any, s as any) : null;
};
/** Still on the ship, to be seen? (What was let go or broken off is no eye.) */
const fitted = (part: number) => {
  for (let o = rocket.partMesh(part) ?? null; o; o = o.parent) {
    if (o === rocket.group) return true; // (the map hides the whole ship)
    if (!o.visible) return false;
  }
  return false;
};
/** The part to look through now: the one switched on last. null: none, or something else has the view. */
function pickCamera(): number | null {
  if (litGen !== simGen) {
    litGen = simGen;
    lit = new Set();
    eyePart = null;
    // (another ship: its view from outside is its own, only the lens goes back)
    if (outside) {
      camera.fov = outside.fov;
      camera.updateProjectionMatrix();
      outside = null;
    }
  }
  const on = craft.parts.flatMap((_, i) => (cameraOf(i) ? [i] : []));
  const fresh = on.find((i) => !lit.has(i));
  lit = new Set(on);
  if (fresh !== undefined) eyePart = fresh;
  if (eyePart === null || !lit.has(eyePart)) eyePart = on.at(-1) ?? null;
  const taken =
    mapMode ||
    infraOn ||
    browsing ||
    !!vr?.on ||
    cockpit.on ||
    !!float.id ||
    !!evaId ||
    cutScenes.watching ||
    shots.director.watching ||
    snap!.mode === "destroyed" ||
    !!snap!.power?.dead;
  return taken || eyePart === null || !fitted(eyePart) ? null : eyePart;
}
/** The eye is the part's, or, after it, the view from outside is put back as it was. */
function lookThrough(part: number | null) {
  const view = part === null ? null : cameraOf(part);
  if (!view) {
    if (!outside) return;
    const { fov, ...seen } = outside;
    outside = null;
    if (!mapMode && !infraOn) Object.assign(chase, seen); // (the map has its own)
    camera.fov = fov;
    camera.updateProjectionMatrix();
    return;
  }
  if (!outside) {
    outside = { az: chase.az, el: chase.el, dist: chase.dist, fov: camera.fov };
    showMsg("Looking through the camera. Esc to leave");
  }
  const mesh = rocket.partMesh(part!)!;
  mesh.updateWorldMatrix(true, false);
  camera.position.set(...view.at).applyMatrix4(mesh.matrixWorld);
  camera.up.set(...view.up).transformDirection(mesh.matrixWorld);
  camera.lookAt(
    new THREE.Vector3(...view.dir)
      .transformDirection(mesh.matrixWorld)
      .add(camera.position),
  );
  const fov = performance.now() - asked.at < 300 ? asked.fov : view.fov;
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}
const tellCamera = (part: number, action: string, value: number | string) =>
  send({ type: "module", part, module: "camera", action, on: true, value });
/** The wheel zooms and Esc leaves, while looking through: before the view from outside and the menu hear them. */
function cameraKeys() {
  window.addEventListener(
    "wheel",
    (e) => {
      if (!outside || eyePart === null) return;
      if (e.target !== renderer.domElement) return; // (a list on screen scrolls as ever)
      const view = cameraOf(eyePart);
      if (!view) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      const from = now - asked.at < 300 ? asked.fov : view.fov;
      const fov = Math.max(
        view.fovMin,
        Math.min(view.fovMax, from * Math.exp(e.deltaY * 0.0015)),
      );
      asked = { fov, at: now };
      tellCamera(eyePart, "zoom", fov);
    },
    { capture: true, passive: false },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.code !== "Escape" || !outside || menu.open) return;
      e.preventDefault();
      e.stopPropagation();
      // every one that is on, or the one before would take over
      for (const i of lit) {
        const views = partDef(craft.parts[i].def).modules!.camera.views;
        if (views.length > 1) tellCamera(i, "look", "off");
        else
          send({
            type: "module",
            part: i,
            module: "camera",
            action: "look",
            on: false,
          });
      }
      lit = new Set();
      eyePart = null;
    },
    { capture: true },
  );
}

/** What it takes of main.ts. */
export interface FrameCameraHooks {
  goHangar: () => Promise<void>;
}
let main: FrameCameraHooks;

export function showDesk(on: boolean, dt: number) {
  if (!on) {
    if (desk?.group.parent) desk.close();
    return;
  }
  if (desk == null)
    setDesk(
      new PadBooth({
        ships: shipsOffered,
        standing: () =>
          snap &&
          padSite.id === live.world.site &&
          live.active &&
          !live.active.flown
            ? {
                name: flown.name,
                where: field.where,
                cabin: !!rocket.cabin(),
              }
            : null,
        sound: (of) => cockpitAct(of === "glass" ? "page" : of),
        site: () => siteName() ?? "",
        get nextSite() {
          const own = ownSites();
          const at = own.findIndex((s) => s.id === live.world.site);
          return own.length > 1
            ? () => chooseSite(own[(at + 1) % own.length].id)
            : null;
        },
        roll: async (s) => {
          if (changing) return;
          setSwapping(padSite.id === live.world.site); // (another site's ground has to load first)
          toBooth(true);
          editor.load(s.craft);
          try {
            await rollOut(s.craft);
            for (
              const t = performance.now();
              !snap && performance.now() - t < 8000;
            ) {
              await new Promise((r) => setTimeout(r, 50)); // its first frame comes a little later
            }
          } finally {
            setSwapping(false);
          }
          if (!snap) vr!.leave("no ship to see");
        },
        board: () => {
          if (rocket.cabin()) {
            toggleInside();
            return;
          }
          void ask(
            `Launch ${flown.name} from here?`,
            "Nobody can sit in this one. You fly it from the pad.",
            ["Launch", "Not yet"],
          ).then((n) => {
            if (n !== 0 || !live.active || live.active.flown) return;
            setLaunchedHere(true);
            send({ type: "stage" });
          });
        },
        builder: () => void main.goHangar(),
      }),
    );
  vr!.onHome ??= (eyes) => desk?.fit(eyes);
  if (!desk!.group.parent) {
    walk!.booth.add(desk!.group);
    desk!.fit(vr!.eyesAt);
  }
  desk!.update(dt);
}
const groundHung = new Hung(GROUND_HUNG);
function stepIntro(dt: number) {
  if (!intro) return;
  intro.t += dt;
  if (intro.phase === "loading") {
    intro.calm =
      homeGround.loading || !homeGround.atlas.ready.value ? 0 : intro.calm + dt;
    Object.assign(chase, intro.from);
    if (groundHung.step(dt, groundPieces.came))
      loadFailed("the ground did not come");
    if (intro.calm > 0.5) {
      groundHung.reset();
      intro.phase = "fly";
      intro.t = 0;
      showLoading(false);
    }
    return;
  }
  if (chase.dragging) {
    setIntro(null);
    releaseMsg();
    return;
  }
  const to = defaultView("auto");
  const k = Math.min(1, intro.t / 4.5);
  const e = k * k * (3 - 2 * k);
  chase.az = intro.from.az + (to.az - intro.from.az) * e;
  chase.el = intro.from.el + (to.el - intro.from.el) * e;
  chase.dist = intro.from.dist * Math.pow(to.dist / intro.from.dist, e);
  if (k >= 1) {
    setIntro(null);
    releaseMsg();
  }
}

/** A view with its own axes: Auto has two. */
type Side = Exclude<Camera, "auto"> | "ground" | "orbit";
/** Where each was left, to go back to it: this flight's. */
const angles = new Map<Side, { az: number; el: number }>();
/** Which it was, whom it was about, and which world, a frame ago. */
let sideWas: Side = "ground";
let about = "";
let aboutBody = -1;
/** In orbit: 1 if the orbit's axis is on the north side, -1 if not. Kept while the orbit is tilted, or the view would turn over. */
let northward = 1;
/** The stars view: the axes Auto had when it was taken. */
const starsQ = new THREE.Quaternion();
/** The camera's own turn within the axes of its view. */
const standing = ({ az, el }: { az: number; el: number }) =>
  new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(
      new THREE.Vector3(
        Math.cos(el) * Math.sin(az),
        Math.sin(el),
        -Math.cos(el) * Math.cos(az),
      ),
      new THREE.Vector3(),
      new THREE.Vector3(0, 1, 0),
    ),
  );
/** Axes for a view: up, and what is ahead (unit, at right angles). */
const axes = (up: THREE.Vector3, ahead: THREE.Vector3) =>
  new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3().crossVectors(ahead, up),
      up,
      ahead.clone().negate(),
    ),
  );

/** s before the view follows somebody on foot again. */
let walkFree = 0;
const chaseQ = new THREE.Quaternion();
const _along = new THREE.Vector3();
const _over = new THREE.Vector3();
/** rad: chase never looks up the way it goes more steeply than this, or down it more steeply than that. */
const [CLIMBS, DIVES] = [0.35, 1];
/**
 * Chase, on the screen and in a headset: the axes with the way it is going ahead and the sky above, so the view never
 * rolls. Hardly moving, or going straight up or down, ahead stays as it was. It is never so steep that the view is down
 * in the exhaust: a climbing rocket is seen from beside it, and a nose held below the way takes the view up with it.
 * turn: the axes a frame ago, which it moves on. nose: null where nothing comes out behind.
 */
export function chaseTurn(
  turn: THREE.Quaternion,
  up: Vec3,
  going: Vec3,
  nose: Vec3 | null,
  first: boolean,
  dt: number,
) {
  const sky = v3(up);
  _along.set(0, 0, -1).applyQuaternion(turn);
  let tilt = 0;
  if (len(going) > 2) {
    const way = v3(norm(going));
    const climbs = THREE.MathUtils.clamp(way.dot(sky), -1, 1);
    tilt = Math.asin(climbs);
    way.addScaledVector(sky, -climbs);
    if (way.length() > 0.2) _along.copy(way);
  }
  _along.addScaledVector(sky, -_along.dot(sky));
  if (_along.length() < 0.05) _along.copy(v3(norm(northHere(up))));
  _along.normalize();
  if (nose) {
    const n = v3(nose);
    if (n.dot(_along) > 0.1)
      tilt = Math.min(
        tilt,
        Math.asin(THREE.MathUtils.clamp(n.dot(sky), -1, 1)),
      );
  }
  tilt = THREE.MathUtils.clamp(tilt, -DIVES, CLIMBS);
  _along.multiplyScalar(Math.cos(tilt)).addScaledVector(sky, Math.sin(tilt));
  _over.copy(sky).addScaledVector(_along, -sky.dot(_along)).normalize();
  const side = new THREE.Vector3().crossVectors(_along, _over);
  const to = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(side, _over, _along.clone().negate()),
  );
  // (taken anew it is there at once: the switch itself is eased)
  return turn.slerp(to, first ? 1 : 1 - Math.exp(-dt * 3)).clone();
}
/** What chase goes by: the way it is going, and the nose its exhaust is opposite. */
export function chaseWay(
  B: Body,
  r: Vec3,
  v: Vec3,
  q: Quat,
  orbiting: boolean,
): [going: Vec3, nose: Vec3 | null] {
  if (snap!.drive) return [scale(qRotate(driversView(q), [0, 1, 0]), 10), null];
  const going = orbiting ? v : sub(v, surfaceVelocity(B, r));
  return [going, qRotate(q, [0, 1, 0])];
}

/** What shakes the view of a ship from outside: its engines, and the load on its hull. */
const rumbles = new Onset();
const strains = new Onset();
/** Where the picture's middle is put, eased: see makeRoom. */
const roomNow = { up: 0, left: 0, less: 1 };
/**
 * The column at the left has part of the window: what the camera looks at goes to the middle of the rest.
 * On a phone the sheet, or the controls and an open page, have part of the screen: what the camera looks at goes to the
 * middle of the rest, smaller if there is little of it.
 */
function makeRoom(dt: number) {
  if (document.body.classList.contains("burn-drag")) return; // (not under the finger)
  if (pictured()) {
    // At once, and the eased place is kept for the frame after the picture.
    if (camera.view?.enabled) camera.clearViewOffset();
    return;
  }
  const sheet = columned() && !vr?.on ? sheetRoom() : null;
  const on =
    isMobile() && !vr?.on && !inside() && !float.id && !infraOn && !browsing;
  const column = vr?.on ? 0 : columnWidth();
  const to = sheet
    ? { ...sheet, less: infraOn ? 1 : sheet.less } // (the launch site is zoomed by its own buttons)
    : on && !column && !panelsAway() && !document.body.classList.contains("eva")
      ? mobileUI.dock.room
      : { up: 0, left: -column / 2, less: 1 };
  const k = on || sheet || !isMobile() ? 1 - Math.exp(-dt * 7) : 1;
  roomNow.up += (to.up - roomNow.up) * k;
  roomNow.left += (to.left - roomNow.left) * k;
  roomNow.less += (to.less - roomNow.less) * k;
  const { up, left, less } = roomNow;
  const still = Math.abs(up) < 0.3 && Math.abs(left) < 0.3 && less < 1.003;
  if (still) {
    if (camera.view?.enabled) camera.clearViewOffset();
    return;
  }
  const W = innerWidth;
  const H = innerHeight;
  const x = ((1 - less) * W) / 2 + left * less;
  const y = ((1 - less) * H) / 2 + up * less;
  const was = camera.view;
  if (
    was?.enabled &&
    was.fullWidth === W &&
    was.fullHeight === H &&
    Math.abs(was.offsetX - x) < 0.05 &&
    Math.abs(was.offsetY - y) < 0.05 &&
    Math.abs(was.width - W * less) < 0.05
  )
    return;
  camera.setViewOffset(W, H, x, y, W * less, H * less);
}

/**
 * A phase of the frame. The camera from outside: the map, the launch site, or the chase view with its
 * frames (auto, ship, path, stars), the driving view, shake, and kept out of the ground.
 */
export function frameCamera(f: Frame) {
  flying(snap);
  const { now, B, r, v, q, t, nose, evaO, evaS, evaB, focus, alt, padUp } = f;
  const { vesselRoot } = f;
  const eye = pickCamera();
  boot.step(Math.min(0.1, (now - camLast) / 1000), intro ?? infraOn, snap); // (whatever view is up)
  chase.flipAz = mapMode;
  makeRoom(Math.min(0.1, (now - camLast) / 1000));
  chase.holdGround(browsing, BODIES[mapFocus].radius, camera.fov);
  if (!float.id) chase.steer(keys, Math.min(0.1, (now - camLast) / 1000));
  if (mapMode) {
    chase.keepOff(mapHome ? 2_000 : closestTo(BODIES[mapFocus]));
    chase.maxDist = 20 * AU_M;
    if (mapTween && (chase.dragging || mapFocus !== snap.body || mapHome))
      setMapTween(false);
    // The map lies in the plane of the world it is on, and turns slowly as you go from one to the next.
    const frame = mapFrame(
      BODIES[mapHome ? snap.body : mapFocus],
      Math.min(0.1, (now - camLast) / 1000),
    );
    if (mapTween) {
      // Swing round (and in) until the vessel is between the camera and the body: dead centre.
      const { az, el } = mapAngles(frame, norm(snap.r));
      const k = 1 - Math.exp(-Math.min(0.1, (now - camLast) / 1000) * 4);
      const da = Math.atan2(Math.sin(az - chase.az), Math.cos(az - chase.az));
      chase.az += da * k;
      chase.el += (el - chase.el) * k;
      chase.dist = Math.exp(
        Math.log(chase.dist) +
          (Math.log(chase.minDist) - Math.log(chase.dist)) * k,
      );
    }
    if (orbitView && (chase.dragging || mapHome === !!orbitView.ground))
      setOrbitView(null);
    if (orbitView) {
      const dt = Math.min(0.1, (now - camLast) / 1000);
      const k = 1 - Math.exp(-dt * 2.5);
      const da = Math.atan2(
        Math.sin(orbitView.az - chase.az),
        Math.cos(orbitView.az - chase.az),
      );
      chase.az += da * k;
      chase.el += (orbitView.el - chase.el) * k;
      chase.dist = Math.exp(
        Math.log(chase.dist) +
          (Math.log(orbitView.dist) - Math.log(chase.dist)) * k,
      );
      if ((orbitView.t -= dt) <= 0) setOrbitView(null);
    }
    const dtFrame = Math.min(0.1, (now - camLast) / 1000);
    setCamLast(now);
    chase.apply(camera, frame.up, frame.north);
    wheel.hide();
    if (!browsing) shots.frame(dtFrame); // (one that plays leaves the map first)
  } else if (infraOn) {
    Object.assign(chase, { az: infra.az, el: infra.el, dist: infra.dist });
    chase.apply(
      camera,
      v3(padUp),
      v3(atWorld(BODIES[padSite.body], t, padSite.north)),
    );
    const ground = terrains.get(padSite.body);
    setInfraCalm(
      !ground || ground.loading || !homeGround.atlas.ready.value
        ? 0
        : infraCalm + Math.min(0.1, (now - camLast) / 1000),
    );
    if (loadScreen.style.visibility === "visible") {
      if (infraCalm > 0.5) {
        groundHung.reset();
        showLoading(false);
      } else if (
        groundHung.step(
          Math.min(0.1, (now - camLast) / 1000),
          groundPieces.came,
        )
      )
        loadFailed("the ground did not come");
    }
    setCamLast(now);
    wheel.hide();
  } else {
    chase.minDist = evaS ? 1.3 : 4;
    chase.maxDist = 1e7;
    const dtFrame = Math.min(0.1, (now - camLast) / 1000);
    setCamLast(now);
    stepIntro(dtFrame);
    if (zoomIn) {
      if (chase.dragging) setZoomIn(null);
      else {
        const k = Math.min(1, (zoomIn.t += dtFrame) / 1.8);
        const e = 1 - (1 - k) ** 3;
        chase.dist = zoomIn.from * Math.pow(zoomIn.to / zoomIn.from, e);
        if (k >= 1) setZoomIn(null);
      }
    }
    const fr = evaS ? evaS.r : r;
    const fv = evaO ? evaO.v : snap.v; // what the view follows
    const up = norm(fr);
    const el0 = evaO ? elements(evaO.r, evaO.v, evaB.mu) : patches[0]?.el;
    const whom = evaS ? evaO!.id : "";
    // In orbit while its path stays over the surface. A little over it to begin with: not to and fro in a small burn.
    const stays = camOrbits && about === whom && aboutBody === evaB.id;
    const h = cross(fr, fv);
    const orbiting =
      !!el0 && len(h) > 1 && el0.periapsis > evaB.radius + (stays ? 0 : 1_000);
    setCamOrbits(orbiting);
    const frame = evaS && camMode !== "ship" ? "auto" : camMode;
    const auto = orbiting ? "orbit" : "ground";
    // (a view being turned by hand is not taken from under it)
    const held = chase.dragging && camFrame === "auto" && sideWas !== auto;
    const side: Side = frame !== "auto" ? frame : held ? sideWas : auto;
    const switched = side !== sideWas;
    const was = camQ.clone().multiply(standing(chase)); // the camera, a frame ago
    if (switched || !camQSet || aboutBody !== evaB.id)
      northward = dot(h, poleOf(evaB)) < 0 ? -1 : 1;
    const north = norm(northHere(up));
    const own =
      side === "orbit" || (side !== "ground" && orbiting)
        ? axes(v3(scale(norm(h), northward)), v3(norm(cross(h, up))))
        : axes(v3(up), v3(north));
    if (side === "stars" && (switched || !camQSet)) starsQ.copy(own);
    const qT =
      frame === "ship"
        ? axes(
            v3(qRotate(flownView(q), [0, 0, -1])),
            v3(qRotate(flownView(q), [0, 1, 0])),
          )
        : frame === "path"
          ? chaseTurn(
              switched ? chaseQ.copy(camQ) : chaseQ,
              up,
              ...chaseWay(evaB, fr, fv, q, orbiting),
              switched,
              dtFrame * Math.max(1, snap.effWarp),
            )
          : frame === "stars"
            ? starsQ
            : own;
    // Follow the frame exactly (in orbit it turns with the vessel, fast under time warp); only a
    // switch is eased, by an offset that decays to nothing: to another view, ship or world.
    if (!camQSet) {
      camQ.copy(qT);
      camOff.identity();
      setCamQSet(true);
    } else if (switched || camGlide.coming || aboutBody !== evaB.id) {
      // (coming back in, the view of the ship is put back as it was: evaLeave)
      if (switched && (whom === about || evaS)) {
        if (whom === about) angles.set(sideWas, { az: chase.az, el: chase.el });
        let to = angles.get(side);
        if (frame === "stars" || whom !== about) {
          // It stays where it is: held to the stars, and behind somebody who has gone outside.
          const at = v3([0, 0, 1])
            .applyQuaternion(was)
            .applyQuaternion(qT.clone().invert());
          to = {
            az: Math.atan2(at.x, -at.z),
            el: Math.asin(Math.max(-1, Math.min(1, at.y))),
          };
        }
        const { az, el } = to ?? defaultView(frame, orbiting);
        Object.assign(chase, { az, el });
      }
      camOff
        .copy(was)
        .multiply(standing(chase).invert())
        .multiply(qT.clone().invert());
    }
    setCamFrame(frame);
    sideWas = side;
    about = whom;
    aboutBody = evaB.id;
    camOff.slerp(IDENTITY_Q, 1 - Math.exp(-dtFrame * 2.5));
    camQ.copy(camOff).multiply(qT);
    const level = side === "ground";
    // Driving: behind the rover, round its corners with it; dragged elsewhere it stays there for a while, against the rover.
    // A plane the same, on its wheels and in plane mode (unless it points nearly straight up or down).
    const flat =
      !!snap.plane &&
      (snap.plane.rolls || sasShown() === "plane") &&
      Math.abs(dot(nose, up)) < 0.9;
    const goes = snap.drive
      ? Math.abs(snap.drive.speed)
      : flat
        ? len(sub(v, surfaceVelocity(B, r)))
        : 0;
    if ((snap.drive || flat) && level && !evaS && !cockpit.on) {
      const f = qRotate(snap.drive ? driversView(q) : q, [0, 1, 0]);
      const behind =
        Math.atan2(dot(f, cross(north, up)), dot(f, north)) + Math.PI;
      const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      if (driveCam) chase.az += wrap(behind - driveCam.behind);
      setDriveCam({
        behind,
        moved: chase.dragging || !!driveCam?.moved,
        free: chase.dragging ? 4 : Math.max(0, (driveCam?.free ?? 0) - dtFrame),
      });
      if (!driveCam!.free && (goes > 0.5 || (flat && !driveCam!.moved))) {
        chase.az += wrap(behind - chase.az) * (1 - Math.exp(-dtFrame * 1.5));
      }
    } else setDriveCam(null);
    // On foot: walking, the view swings round behind them; turned by hand it stays so for a moment. They walk by where the
    // view looks, so walking sideways goes round in a curve, and backing toward the view doesn't turn it.
    walkFree = chase.dragging ? 1.5 : Math.max(0, walkFree - dtFrame);
    if (
      evaO &&
      (evaO.mode === "ground" || evaO.mode === "swim") &&
      level &&
      !walkFree &&
      !vr?.on &&
      !welder.on
    ) {
      const f = qRotate(evaO.q, [0, 0, 1]);
      const behind =
        Math.atan2(dot(f, cross(north, up)), dot(f, north)) + Math.PI;
      chase.az +=
        Math.sin(behind - chase.az) * Math.min(1, len(evaO.gv)) * dtFrame * 1.1;
    }
    const of = evaS ? evaO!.id : `${simGen} ${snap.stageIdx} ${snap.gear}`;
    const slid = pictureHeld() ? 0 : dtFrame;
    const low = (snap.gear ? craft.bottom : craft.bottomStowed)[snap.stageIdx];
    const mid = (craft.top[snap.stageIdx] + low) / 2;
    const stack = { gen: simGen, nose, mid, low };
    camGlide.step(of, craft, focus, t, slid, vesselRoot, evaS ? null : stack);
    if (evaS && !vr?.on) hullGrab.aim(rocket.group, chase, camQ);
    camGlide.apply(chase, camera, camQ);
    if (evaS && !vr?.on && !camGlide.sliding)
      hullGrab.clear(rocket.group, camera.position, camera.up, dtFrame);
    if (evaS) shack.indoors(evaO!, t, evaS.r, camera.position);
    if (inside() || float.id) camGlide.cut();
    {
      const half =
        (craft.top[snap.stageIdx] -
          (snap.gear ? craft.bottom : craft.bottomStowed)[snap.stageIdx]) /
        2;
      // Cmd+wheel: the view's centre slides along the vessel, from tail to nose.
      setCamSlide(Math.max(-half, Math.min(half, camSlide)));
      if (camSlide && !evaS) camera.position.add(v3(scale(nose, camSlide)));
      camera.updateMatrixWorld();
      const sc = toScreen([0, 0, 0]);
      const tip = toScreen(scale(nose, half));
      const tail = toScreen(scale(nose, -half));
      if (cockpit.on || float.id || evaS || eye !== null) wheel.hide();
      else {
        wheel.frameUpdate({
          live: !menu.open && (snap.mode === "flight" || snap.mode === "rails"),
          center: sc,
          shipPx: sc && tip ? Math.hypot(tip[0] - sc[0], tip[1] - sc[1]) : 0,
          ends: tip && tail ? [tip, tail] : null,
          q,
          toCam: norm([
            camera.position.x,
            camera.position.y,
            camera.position.z,
          ]),
          project: (o) => toScreen(o),
          r,
          v: snap.v,
          orbiting,
          held: control.sas === "target" ? (control.targetQ ?? null) : null,
          aim:
            snap.ground || snap.pad || panelsAway() || pictured()
              ? null
              : {
                  steering:
                    !!(control.pitch || control.yaw || control.roll) ||
                    control.sas === "target",
                  half,
                  reach: Math.max(half * 1.8, chase.dist * 0.2),
                  going:
                    speedRef === "target"
                      ? (shipAim()?.drift ?? null)
                      : speedRef === "surface"
                        ? sub(v, surfaceVelocity(B, r))
                        : v,
                },
        });
      }
    }
    // (not in a headset: there the view is the player's own)
    if (!vr?.on) tremor.shake(camera, dtFrame);
    // Two hulls that met.
    setJolt(jolt * 0.93 ** (dtFrame * 60));
    if (jolt > 0.01 && shaking() !== "off") {
      const k = jolt * Math.min(1, 60 / Math.max(10, chase.dist));
      camera.position.add(
        new THREE.Vector3(
          Math.random() - 0.5,
          Math.random() - 0.5,
          Math.random() - 0.5,
        ).multiplyScalar(k * 1.2),
      );
    }
    // Engine rumble: a few centimetres of smooth buzz when close to a firing vehicle, more in thick
    // air and on the pad. No new graphics: the view itself vibrates a little.
    const rumble = evaS
      ? 0
      : rumbles.of(
          snap.thrust > 0
            ? Math.min(1, snap.thrust / (snap.mass * 15)) *
                (0.4 + 0.6 * pressureRatio(B, alt)) *
                (alt - MAX_HEIGHT[B.id] < 300 ? 2 : 1)
            : 0,
          dtFrame,
        );
    if (rumble && chase.dist < 120) {
      const near = 1 - chase.dist / 120;
      const amp = 0.045 * rumble * near * near;
      const s = now / 1000;
      camera.position.add(
        new THREE.Vector3(
          Math.sin(s * 71) + Math.sin(s * 113 + 1.3),
          Math.sin(s * 83 + 0.7) + Math.sin(s * 127 + 2.1),
          Math.sin(s * 97 + 2.9) + Math.sin(s * 59 + 0.4),
        ).multiplyScalar(amp),
      );
    }
    // Airframe stress: from half the limit the view shakes, violently near and over it, so there's
    // time to straighten up or throttle back before it breaks (the sim allows ~1 s over the limit).
    const over =
      snap.mode === "flight" && !evaS
        ? Math.max(0, Math.min(1.6, (snap.stress - 0.5) / 0.5))
        : 0;
    if (over && snap.stress > 0.7) sparks.flakes(2 + 0.2 * chase.dist, over);
    const strain = evaS ? 0 : strains.of(over * over, dtFrame);
    if (strain) {
      const amp = strain * (0.03 + 0.004 * chase.dist);
      const s = now / 1000;
      camera.position.add(
        new THREE.Vector3(
          Math.sin(s * 37) + Math.sin(s * 61 + 1.1),
          Math.sin(s * 43 + 0.5) + Math.sin(s * 67 + 2.3),
          Math.sin(s * 53 + 2.7) + Math.sin(s * 29 + 0.9),
        ).multiplyScalar(amp),
      );
    }
    cutScenes.view(dtFrame);
    shots.frame(dtFrame);
    // Keep the camera out of the ground.
    const camB = add(sub(focus, bodyPos(evaB, t)), [
      camera.position.x,
      camera.position.y,
      camera.position.z,
    ]);
    const cr = len(camB);
    // (well over the highest ground there is nothing to keep it out of, and no height to look up)
    if (cr < evaB.radius + MAX_HEIGHT[evaB.id] + 200) {
      const gr =
        evaB.radius +
        surfaceHeight(evaB.id, norm(atBody(evaB, t, camB)), evaB.radius) +
        (evaS ? 0.3 : 2);
      if (cr < gr) camera.position.addScaledVector(v3(norm(camB)), gr - cr);
    }
  }
  lookThrough(eye); // (last: it takes the place of all of the above)
}

export function wireFrameCamera(hooks: FrameCameraHooks) {
  main = hooks;
  onFlight(() => void setLaunchedHere(false), "here");
  onFlight(() => angles.clear(), "here");
  cameraKeys();
}
