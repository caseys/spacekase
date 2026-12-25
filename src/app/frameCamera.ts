/**
 * The phase of a frame that places the camera, and the desk at the pad and the opening move with it. main.ts hands in what it takes (wireFrameCamera).
 */
import { stickFor } from "../render/vrButtons";
import {
  type Vec3,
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
  setCamTween,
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
  camTween,
  setJolt,
  jolt,
  shots,
  mobileUI,
  evaId,
  renderer,
} from "./ctx";
import { hullGrab, shack } from "./evaControls";
import { send, releaseMsg, onFlight, showMsg, cutOff } from "./simLink";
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
} from "./viewState";
import { type Frame } from "./framePose";
import { PadBooth } from "../render/vrBooth";
import { cockpitAct } from "../audio/cockpit";
import { chooseSite, shipsOffered } from "./ownShips";
import { toBooth, flyHint } from "./vrSeat";
import { rollOut } from "./switching";
import { ask } from "../ui/worlds";
import { isMobile } from "../ui/mobile";
import {
  BODIES,
  bodyPos,
  AU_M,
  surfaceVelocity,
  pressureRatio,
} from "../sim/bodies";
import { tremor } from "../render/tremor";
import { defaultView } from "./defaultView";
import { surfaceHeight, MAX_HEIGHT } from "../terrain/height";
import { atBody, atWorld } from "../sim/axis";
import { closestTo } from "../render/bodyOrbits";
import { mapFrame, mapAngles } from "../render/mapPlane";
import { setInfraCalm, infraCalm, setInfraWait, infraWait } from "./builderMap";
import { elements } from "../sim/kepler";
import { northHere } from "../sim/north";
import { sasShown, driversView } from "./controls";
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

let walkHinted = false;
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
            flyHint(vr);
            return;
          }
          void ask(
            `Launch ${flown.name} from here?`,
            "Nobody can sit in this one. You fly it from the pad: left stick for the throttle, right stick to steer.",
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
    if (!walkHinted && !live.active?.flown)
      vr!.tell(
        `${stickFor("throttle")}: walk. ${stickFor("roll")}: turn`,
        8_000,
      );
    walkHinted = true;
  }
  desk!.update(dt);
}
function stepIntro(dt: number) {
  if (!intro) return;
  intro.t += dt;
  if (intro.phase === "loading") {
    intro.calm =
      homeGround.loading || !homeGround.atlas.ready.value ? 0 : intro.calm + dt;
    Object.assign(chase, intro.from);
    if (intro.calm > 0.5 || intro.t > 25) {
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
  const to = defaultView("surface");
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

/** s before the view follows somebody on foot again. */
let walkFree = 0;
const chaseQ = new THREE.Quaternion();
const _along = new THREE.Vector3();
const _over = new THREE.Vector3();
const _wasOver = new THREE.Vector3();
/**
 * Chase: the axes with the way it is going ahead and the sky above. Hardly moving, ahead is level, the way it last was; going
 * straight up or down, above is what it was, so the view never flips over.
 */
function chaseTurn(up: Vec3, going: Vec3, first: boolean, dt: number) {
  if (first) chaseQ.copy(camQ);
  const sky = v3(up);
  _along.set(0, 0, -1).applyQuaternion(chaseQ);
  _wasOver.set(0, 1, 0).applyQuaternion(chaseQ);
  if (len(going) > 2) _along.copy(v3(norm(going)));
  else {
    _along.addScaledVector(sky, -_along.dot(sky));
    if (_along.length() < 0.05) _along.copy(v3(norm(northHere(up))));
    _along.normalize();
  }
  _over.copy(sky).addScaledVector(_along, -sky.dot(_along));
  const steep = Math.max(0, 1 - _over.length() / 0.3);
  _wasOver.addScaledVector(_along, -_wasOver.dot(_along));
  _over.addScaledVector(_wasOver, steep).normalize();
  const side = new THREE.Vector3().crossVectors(_along, _over);
  const to = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(side, _over, _along.clone().negate()),
  );
  return chaseQ.slerp(to, 1 - Math.exp(-dt * 3)).clone();
}

/** Where the picture's middle is put, eased: see makeRoom. */
const roomNow = { up: 0, left: 0, less: 1 };
/**
 * On a phone the controls and an open page have part of the screen: what the camera looks at goes to the middle of the
 * rest, smaller if there is little of it.
 */
function makeRoom(dt: number) {
  const on =
    isMobile() && !vr?.on && !inside() && !float.id && !infraOn && !browsing;
  const to =
    on && !document.body.classList.contains("eva")
      ? mobileUI.dock.room
      : { up: 0, left: 0, less: 1 };
  const k = on ? 1 - Math.exp(-dt * 7) : 1;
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
 * frames (surface, orbit, chase, locked, inertial), the driving view, shake, and kept out of the ground.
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
    // The middle of what the panel leaves free, not of the window.
    const phone = document.body.classList.contains("mobile");
    const px =
      (2 * chase.dist * Math.tan((camera.fov * Math.PI) / 360)) / innerHeight;
    camera.position.add(
      new THREE.Vector3(phone ? 0 : -146, phone ? -0.18 * innerHeight : 0, 0)
        .multiplyScalar(px)
        .applyQuaternion(camera.quaternion),
    );
    const ground = terrains.get(padSite.body);
    setInfraCalm(
      !ground || ground.loading || !homeGround.atlas.ready.value
        ? 0
        : infraCalm + Math.min(0.1, (now - camLast) / 1000),
    );
    setInfraWait(infraWait + Math.min(0.1, (now - camLast) / 1000));
    if (
      loadScreen.style.visibility === "visible" &&
      (infraCalm > 0.5 || infraWait > 25)
    )
      showLoading(false);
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
    const orbiting =
      !!el0 &&
      el0.periapsis > evaB.radius + MAX_HEIGHT[evaB.id] + 2_000 &&
      len(fr) - evaB.radius > MAX_HEIGHT[evaB.id] + 15_000;
    const frame =
      camMode === "auto" || (evaS && camMode !== "locked")
        ? orbiting
          ? "orbit"
          : "surface"
        : camMode;
    const switched = frame !== camFrame;
    if (switched) {
      setCamFrame(frame);
      // Orbit: behind the vessel and ~26° above the orbit plane, so the path reads as a curve, not an
      // edge-on line with a corner, and the planet sits off to the side. Surface: level-ish.
      setCamTween(
        frame === "orbit"
          ? { az: Math.PI / 2, el: 0.45, t: 1.6 }
          : frame === "surface"
            ? { az: chase.az, el: 0.15, t: 1.6 }
            : frame === "locked" || frame === "chase"
              ? { az: Math.PI, el: 0.2, t: 1.6 }
              : null,
      );
    }
    let fu: Vec3;
    let fn: Vec3;
    const h = cross(fr, fv);
    if (frame === "orbit" && len(h) > 1) {
      fu = norm(h);
      fn = up;
    } else if (frame === "inertial") {
      fu = [0, 1, 0];
      fn = [1, 0, 0];
    } else {
      fu = up;
      fn = norm(northHere(up));
    }
    // Slerp the whole frame so switching never snaps or degenerates.
    const U = v3(fu);
    const Nn = v3(fn);
    const E = new THREE.Vector3().crossVectors(Nn, U);
    // Locked: the vessel's own axes (up = its nose), so the view turns and rolls with it.
    const qT =
      frame === "locked"
        ? rocket.group.quaternion.clone()
        : frame === "chase"
          ? chaseTurn(
              up,
              snap.drive
                ? scale(qRotate(driversView(q), [0, 1, 0]), 10)
                : orbiting
                  ? fv
                  : sub(fv, surfaceVelocity(evaB, fr)),
              switched,
              dtFrame * Math.max(1, snap.warp),
            )
          : new THREE.Quaternion().setFromRotationMatrix(
              new THREE.Matrix4().makeBasis(E, U, Nn.clone().negate()),
            );
    // Follow the frame exactly (in orbit it turns with the vessel, fast under time warp); only a
    // switch between frames is eased, by an offset that decays to nothing.
    if (!camQSet) {
      camQ.copy(qT);
      setCamQSet(true);
    }
    // (and to another ship taken in place)
    if (switched || camGlide.coming)
      camOff.copy(camQ).multiply(qT.clone().invert());
    camOff.slerp(IDENTITY_Q, 1 - Math.exp(-dtFrame * 2.5));
    camQ.copy(camOff).multiply(qT);
    if (camTween) {
      if (chase.dragging) setCamTween(null);
      else {
        const k = 1 - Math.exp(-dtFrame * 3);
        const da = Math.atan2(
          Math.sin(camTween.az - chase.az),
          Math.cos(camTween.az - chase.az),
        );
        chase.az += da * k;
        chase.el += (camTween.el - chase.el) * k;
        if ((camTween.t -= dtFrame) <= 0) setCamTween(null);
      }
    }
    // Driving: behind the rover, round its corners with it; dragged elsewhere it stays there for a while, against the rover.
    // A plane the same, on its wheels and in plane mode (unless it points nearly straight up or down).
    const flat =
      !!snap.plane &&
      (snap.plane.rolls || sasShown() === "plane") &&
      Math.abs(dot(nose, fu)) < 0.9;
    const goes = snap.drive
      ? Math.abs(snap.drive.speed)
      : flat
        ? len(sub(v, surfaceVelocity(B, r)))
        : 0;
    if ((snap.drive || flat) && frame === "surface" && !evaS && !cockpit.on) {
      const f = qRotate(snap.drive ? driversView(q) : q, [0, 1, 0]);
      const behind = Math.atan2(dot(f, cross(fn, fu)), dot(f, fn)) + Math.PI;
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
      frame === "surface" &&
      !walkFree &&
      !vr?.on &&
      !welder.on
    ) {
      const f = qRotate(evaO.q, [0, 0, 1]);
      const behind = Math.atan2(dot(f, cross(fn, fu)), dot(f, fn)) + Math.PI;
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
        });
      }
    }
    // (not in a headset: there the view is the player's own)
    if (!vr?.on) tremor.shake(camera, dtFrame);
    // Two hulls that met.
    setJolt(jolt * 0.93 ** (dtFrame * 60));
    if (jolt > 0.01) {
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
    if (snap.thrust > 0 && chase.dist < 120 && !evaS) {
      const near = 1 - chase.dist / 120;
      const pa = pressureRatio(B, alt);
      const amp =
        0.045 *
        Math.min(1, snap.thrust / (snap.mass * 15)) *
        near *
        near *
        (0.4 + 0.6 * pa) *
        (alt - MAX_HEIGHT[B.id] < 300 ? 2 : 1);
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
    if (snap.stress > 0.5 && snap.mode === "flight" && !evaS) {
      const f = Math.min(1.6, (snap.stress - 0.5) / 0.5);
      if (snap.stress > 0.7) sparks.flakes(2 + 0.2 * chase.dist, f);
      const amp = f * f * (0.03 + 0.004 * chase.dist);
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
  cameraKeys();
}
