/**
 * The phases of a frame for the camera, the eye, the ground and the sky.
 */
import { crewMember } from "../crew/roster";
import {
  type Vec3,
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
  stayInside,
  baseView,
  desk,
  field,
  launchedHere,
  wearer,
  wear,
  backdrop,
  gasGiants,
  nearOcean,
  rings,
  auroras,
  distant,
  cityLayer,
  skyLight,
  vrSky,
  skyBodyId,
  setSkyBodyId,
  snowfall,
  adrift,
  shorebirds,
  soarers,
  airSpecks,
  bodyOrbits,
  lastFrameTime,
  padGear,
  renderer,
  snap,
  intro,
  evaId,
  float,
  pod,
  onFoot,
  vr,
  rocket,
  vrMap,
  cockpit,
  walk,
  bigPad,
  menu,
  sky,
  sun,
  scene,
  craft,
  live,
  terrains,
  pad,
  padSpot,
  sunDir,
  camera,
  hidden,
  crewView,
  splashes,
  stagePuff,
  control,
  cutScenes,
  swapping,
  padAt,
  browsing,
  mapMode,
  mapHome,
  mapFocus,
  target,
  infraOn,
  shots,
  keys,
  setOnFoot,
  setWalk,
  suns,
  flare,
} from "./ctx";
import { evaDo, evaBoard, vrOutside, shack } from "./evaControls";
import { planetFrame } from "./evaPlace";
import { camOrbits, inside } from "./viewState";
import { afloat } from "./afloat";
import { type Frame } from "./framePose";
import { setWatches, watches, seesSelf, setSeesSelf } from "./vrSeat";
import { Q } from "../quality";
import { VrFlare } from "../render/vrSky";
import {
  TELLUS,
  WORLDS,
  BODIES,
  bodyPos,
  surfaceVelocity,
  spin,
  thinTo,
  soundSpeed,
  GONE,
} from "../sim/bodies";
import { twilight } from "../sim/power";
import { hasGround } from "../world/sites";
import { leastWeather, read as readValues, readLast } from "../gate/page";
import { audio } from "../audio/engine";
import { setWindowShine } from "../render/partmesh";
import { surfaceHeight, groundHeight, MAX_HEIGHT } from "../terrain/height";
import { meshes } from "../render/vrClimb";
import { atBody, fixedToWorld } from "../sim/axis";
import { shineOn } from "../render/lampPool";
import { cabinFrame } from "./cabin";
import { fovOf, INSIDE } from "../render/insideView";
import { felt } from "./weight";
import { PadWalk, padLand } from "../render/vrWalk";
import { boothSound } from "../audio/booth";
import { VrChoice } from "./partChoice";
import { Beside, type Flown } from "../render/vrBeside";
import { inAgain, outFrame } from "./goOut";
import { contactFrame } from "../render/contact";
import { tellSea } from "./seaWaves";
import {
  warmthOf,
  FALL_COLORS,
  WILT,
  BARE,
  FRESH,
  FLOWERS,
  RESTING,
  CLEAR,
} from "../render/snowfall";
import {
  warmth,
  fallColors,
  plants,
  resting,
  snowLying,
  falling,
  seasonHeat,
} from "../sim/season";
import { skies } from "../sim/weather";
import { nature } from "../audio/nature";
import { rainOn } from "../render/puddles";
import { inShack } from "../terrain/shack";
import { groundLook } from "../render/snowLights";
import { VR } from "../render/vrLog";
import { dayAir } from "../render/skyColor";
import { mapLight, bodyLight, groundBelow } from "../render/worldLight";
import { chaseTurn, chaseWay, showDesk } from "./frameCamera";
import { defaultView } from "./defaultView";
import { northHere } from "../sim/north";
import { tickSickView } from "./sickView";
import { firstCrew } from "./worldNow";
import { toggleInside } from "./inOut";
import { v3, flying } from "./frameTools";
import { lightsNow } from "./switched";
import {
  forgetWorld,
  groundAhead,
  groundWaits,
  isBuilt,
  lookAhead,
  staysFor,
  SPECK,
  terrainOf,
} from "./worldReady";

/** The view from outside the ship in a headset, and how hands have pulled it. */
let beside: Beside | undefined;
let picked: VrChoice | undefined;
/** The same of their own astronaut: nearer, and the model their hands pull is a bigger one. */
let own: Beside | undefined;
/** Which way it looks, level (world). */
let heading: Vec3 = [0, 0, 0];
/** How far behind them it is, and how far over their middle, m. */
const [BACK, OVER] = [3.5, 0.9];
const sight = new THREE.Raycaster();
/** faces: the way it looks as it is first taken. */
function behindThem(
  { B, t, rel }: Frame,
  them: Vec3,
  up: Vec3,
  faces: Vec3,
  dt: number,
): Flown {
  const centre = bodyPos(B, t);
  const s = vr!.sticks;
  return {
    // (a push of one takes the view behind them again)
    sticks: !!(
      s.throttle ||
      s.side ||
      s.turn ||
      s.lift ||
      s.yaw ||
      s.pitch ||
      s.roll
    ),
    behind(first) {
      if (first) heading = faces;
      const turn = new THREE.Vector3(...heading).applyAxisAngle(
        new THREE.Vector3(...up),
        vr!.turning(dt),
      );
      const flat = sub(turn.toArray(), scale(up, dot(turn.toArray(), up)));
      heading = norm(flat);
      return {
        eye: add(them, add(scale(heading, -BACK), scale(up, OVER))),
        ahead: heading,
      };
    },
    clear(eye) {
      // Short of whatever of the ship or the pad is between them.
      const from = v3(rel(them));
      const to = v3(rel(eye)).sub(from);
      const far = to.length();
      sight.set(from, to.normalize());
      sight.far = far + 0.25;
      const solid = meshes([rocket.group, padGear.group, bigPad]);
      const hit = sight.intersectObjects(solid, false)[0];
      if (hit)
        eye = add(
          them,
          scale(sub(eye, them), Math.max(0, hit.distance - 0.25) / far),
        );
      const d = norm(sub(eye, centre));
      const ground =
        B.radius + groundHeight(B.id, atBody(B, t, d), B.radius) + 0.4;
      const low = ground - len(sub(eye, centre));
      if (low <= 0) return eye;
      // A bank over their head: they are down in something, so in to them; else up over it.
      if (ground > len(sub(them, centre)) + 1)
        return add(
          them,
          add(scale(heading, -BACK * 0.15), scale(up, OVER * 0.7)),
        );
      return add(eye, scale(d, low));
    },
  };
}
/** What can be pointed at while that view is up: the ship's parts, and the pane of the one chosen. */
export const viewTargets = () =>
  beside?.on && picked && snap?.mode !== "destroyed" ? picked.targets : [];
/** The axes of the headset's chase view, a frame ago. */
const behindQ = new THREE.Quaternion();
/** What the view from outside takes of the flight: chase is the flat screen's, from as far and as high. */
function flownNow({ B, r, vesselCentre }: Frame, dt: number): Flown {
  flying(snap);
  const s = vr!.sticks;
  return {
    sticks: !!(s.throttle || s.side || s.yaw || s.pitch || s.roll),
    behind(first) {
      const up = norm(r);
      if (first)
        behindQ.setFromUnitVectors(
          new THREE.Vector3(0, 0, -1),
          v3(norm(northHere(up))),
        );
      const axes = chaseTurn(
        behindQ,
        up,
        ...chaseWay(B, r, snap!.v, snap!.q, camOrbits),
        first,
        dt * Math.max(1, snap!.effWarp),
      );
      const { el, dist } = defaultView("path", camOrbits);
      const off = new THREE.Vector3(0, Math.sin(el), Math.cos(el))
        .multiplyScalar(dist)
        .applyQuaternion(axes);
      const along = new THREE.Vector3(0, 0, -1).applyQuaternion(axes);
      along.addScaledVector(v3(up), -along.dot(v3(up))).normalize();
      return { eye: add(vesselCentre, off.toArray()), ahead: along.toArray() };
    },
  };
}
/** A hand closes while that view is up: it has hold of the view. */
export const grabView = (hand: THREE.Matrix4, place: () => THREE.Matrix4) =>
  own?.on
    ? own.grab(hand, place)
    : beside?.on
      ? beside.grab(hand, place)
      : null;

/** kg/m³: with air thinner than this the stars are no longer faded by day, 60 km up at home. */
const FADES_STARS = 0.00005;
const SUNSET_COL = new THREE.Color(0xff8a4a);
let vrFlare: VrFlare | null = null;

/** Radius over distance: below SPECK (worldReady.ts) nothing is drawn, from GROUND_AT (~25 px wide) there is terrain, below half that it is freed. */
const NO_HILLS: THREE.Mesh[] = [];
const GROUND_AT = 0.01;
/** Out of the map, the one world drawn with its ground: the one that looks biggest (from GROUND_AT). -1: none. */
let near = -1;

/**
 * A phase of the frame. The eye, where it replaces the camera above: in the cockpit, floating inside,
 * a plugin's camera, VR. After it the camera's matrices are final for this frame.
 */
export function frameEye(f: Frame) {
  flying(snap);
  const { now, B, r, t, vesselRoot, evaO, evaS, evaB, rel, padDist } = f;
  // Inside, the eye replaces everything above (and a plugin's camera: it would break the pairing
  // of the two cameras). Set after the sun's colour and strength are a frame old, which is fine.
  if (float.id) float.push.set(...felt(snap));
  if (inside()) {
    const cap = rocket.cabin()!;
    cockpit.use(rocket.cabinDef(), cap);
    cockpit.worn = !!vr?.on;
    if (!vr?.on)
      cockpit.steer(keys, Math.min(0.1, (now - lastFrameTime) / 1000));
    cockpit.pilot(
      Math.min(0.1, (now - lastFrameTime) / 1000),
      snap.crew.aboard,
      rocket.cabinPart(),
      control,
      snap.stress > 0.6 ? "panic" : snap.thrust > 0 ? "happy" : "calm",
    );
    cabinFrame(Math.min(0.1, (now - lastFrameTime) / 1000), snap, B);
    cockpit.place(
      camera,
      cap,
      sunDir,
      sun,
      skyLight,
      rocket.shroudOf(cap),
      lightsNow() && !snap.power?.dead,
    );
  } else if (float.id && !vr?.on) {
    const fov = fovOf(INSIDE.see, camera.aspect);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    float.update(
      Math.min(0.1, (now - lastFrameTime) / 1000),
      camera,
      menu.open ? new Set() : keys,
    );
  } else if (!infraOn) {
    // the newest mod's camera for this view (the map's, or flight's)
    const c = readValues("camera")
      .reverse()
      .find((v) => !!v.map === mapMode);
    if (c) {
      camera.position.set(...c.position);
      camera.quaternion.set(...c.rotation);
      if (c.fov !== camera.fov) {
        camera.fov = c.fov;
        camera.updateProjectionMatrix();
      }
    }
  }
  if (vrMap?.on) return; // (the player isn't here)
  const sits = vr?.on && inside() ? rocket.cabin() : null;
  const dtVr = Math.min(0.1, (now - lastFrameTime) / 1000);
  setOnFoot(false);
  if (beside) beside.on = false;
  if (own) own.on = false;
  if (sits || float.id) setSeesSelf(false);
  if (sits || evaId || float.id) {
    setWatches(false);
    beside?.reset();
  }
  if (vr?.on) {
    if (walk == null)
      setWalk(
        new PadWalk(padGear, {
          cabin: () => !!rocket.cabin(),
          board: () => {
            boothSound("button");
            if (inside() || !rocket.cabin()) return;
            if (seesSelf()) {
              setSeesSelf(false);
              return setWatches(true); // (in, and still outside: by the ship)
            }
            toggleInside();
          },
          press: () => boothSound("button"),
          ship: () => rocket.group,
          deck: () => [bigPad],
          place: () => vr!.place.matrixWorld,
        }),
      );
    const wheels = field.follow(live.active, launchedHere, craft, B, snap);
    if (wheels) field.matrix(walk!.group.matrix, B, t, rel);
    else
      walk!.group.matrix
        .multiplyMatrices(pad.matrix, padSpot.matrix)
        .multiply(padGear.group.matrix);
    if (!walk!.group.parent) scene.add(walk!.group);
    walk!.group.updateMatrixWorld(true);
    walk!.set(
      craft,
      padAt.pad,
      wheels,
      wheels ? field.land(B) : padLand(padAt),
    );
  } else walk?.group.removeFromParent();
  cockpit.inWorld(sits ? scene : null, sits ?? undefined, vr?.on);
  const gone = field.far(B, t, r, padDist); // from where it started
  showDesk(
    !!vr?.on &&
      !sits &&
      !evaId &&
      !float.id &&
      (swapping ||
        (!!live.active &&
          intro?.phase !== "loading" &&
          vr.onSite &&
          !watches() &&
          gone < (live.active.flown ? 1_500 : 200))),
    (now - lastFrameTime) / 1000,
  );
  if (!sits) pod?.away();
  /** What somebody outside holds on to by hand: where its middle is, and how it is turned. */
  const heldBy = (): [Vec3, THREE.Quaternion] => {
    if (!vrOutside.onLand) return [rel(vesselRoot), rocket.group.quaternion];
    const on = planetFrame(evaB, t, rel);
    return [
      rel(bodyPos(evaB, t)),
      new THREE.Quaternion().setFromRotationMatrix(on),
    ];
  };
  if (cutScenes.stand(vr, camera) || shots.director.stand(vr, camera))
    wearer.hide();
  else if (sits) {
    wear(
      dtVr,
      cockpit.sitter ?? firstCrew(),
      "hang",
      0,
      pod!.frame(dtVr, camera, sits),
    );
  } else if (vr?.on && evaS && seesSelf()) {
    vrOutside.reset();
    const them = add(bodyPos(evaB, t), evaS.r);
    wearer.hide();
    vr.balls = true;
    (own ??= new Beside(BACK, [0.25, 0.04, 1], true)).stand(
      vr,
      camera,
      rel,
      evaB,
      t,
      evaS.r,
      them,
      bodyPos(evaB, t),
      behindThem(
        { ...f, B: evaB },
        them,
        norm(evaS.r),
        qRotate(evaS.q, [0, 0, 1]),
        dtVr,
      ),
      dtVr,
      scene,
    );
  } else if (vr?.on && evaS && vrOutside.loose(evaO!)) {
    wear(
      dtVr,
      crewMember(evaO!.id),
      "hang",
      0,
      vrOutside.drift(
        dtVr,
        evaO!,
        vr,
        camera,
        rel(add(bodyPos(evaB, t), evaS.r)),
        ...heldBy(),
      ),
      crewView.pushOf(evaO!.id),
    );
  } else if (vr?.on && evaS) {
    const { feet, up, ahead, speed } = vrOutside.place(
      dtVr,
      evaO!,
      evaS,
      vr,
      rel(add(bodyPos(evaB, t), evaS.r)),
      ...heldBy(),
    );
    vr.stand(camera, rel(add(bodyPos(evaB, t), feet)), up, ahead);
    wear(
      dtVr,
      crewMember(evaO!.id),
      speed === null ? "hang" : "stand",
      speed ?? 0,
      undefined,
      crewView.pushOf(evaO!.id),
    );
  } else if (vr?.on && float.id) {
    afloat!.update(dtVr, camera);
    wear(dtVr, crewMember(float.id), "hang", 0, afloat!.body);
  } else if (vr?.on) {
    if (vr.atSite(gone) && !watches()) {
      // Where they have walked to on the pad, the booth at first.
      setOnFoot(
        !!live.active &&
          !live.active.flown &&
          !launchedHere &&
          intro?.phase !== "loading" &&
          field.rests(snap.mode),
      );
      if (onFoot && seesSelf()) {
        const { throttle, side, run, jump } = vr.sticks;
        // (where they look: the camera is not yet the headset's at this point of a frame)
        const ahead = new THREE.Vector3(0, 0, -1)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), vr.headIn().yaw)
          .transformDirection(vr.place.matrixWorld);
        walk!.fromOutside(
          dtVr,
          { x: side, y: throttle, run: !!run, jump: !!jump },
          ahead,
        );
        const m = walk!.matrix;
        const stance = walk!.stance();
        // (scene to world)
        const none = rel([0, 0, 0]);
        const them = sub(stance.p, none);
        const faces = new THREE.Vector3(0, 0, -1).transformDirection(m);
        (own ??= new Beside(BACK, [0.25, 0.04, 1], true)).stand(
          vr,
          camera,
          rel,
          B,
          t,
          r,
          them,
          bodyPos(B, t),
          behindThem(f, them, norm(r), faces.toArray(), dtVr),
          dtVr,
          scene,
        );
      } else if (onFoot) {
        walk!.fromInside();
        const { throttle, side, run, jump } = vr.sticks;
        const turn = vr.turning(dtVr);
        walk!.update(
          dtVr,
          { x: side, y: throttle, turn, run: !!run, jump: !!jump },
          vr.headIn(),
        );
        if (walk!.pace || Math.abs(walk!.climb.fall) > 1) vr.carried = 1;
      }
      if (!own?.on) {
        vr.standAt(camera, walk!.matrix);
        if (vr.rehomed) walk!.resettle = true;
      }
    } else {
      // (not while they are on their way in: frameShips.ts keeps them outside)
      if (!stayInside) setSeesSelf(false);
      (beside ??= new Beside()).stand(
        vr,
        camera,
        rel,
        B,
        t,
        r,
        vesselRoot,
        bodyPos(B, t),
        flownNow(f, dtVr),
        dtVr,
        scene,
      );
    }
  }
  if (!own?.on) own?.reset();
  if (vr?.on && beside?.on && snap.mode !== "destroyed")
    vr.wristPane = (picked ??= new VrChoice()).frame();
  else picked?.close();
  if (vr?.on && !sits && !evaS && !float.id && !cutScenes.watching) {
    const here = !own?.on && (onFoot || !!desk?.group.parent);
    vr.balls = !here; // (watching from outside: no body has their hands)
    wear(
      dtVr,
      here ? firstCrew() : undefined,
      "stand",
      onFoot ? walk!.pace : 0,
    );
  } else if (!vr?.on) wearer.hide();
  if (sits || !vr?.on || own?.on) inAgain();
  else if (evaO || onFoot)
    outFrame(
      evaO,
      camera.position,
      norm(r),
      (evaO ? vrOutside : walk!).climb.holding,
      () => (evaO ? evaBoard() : walk!.enter()),
      evaDo,
    );
  cutScenes.eyes(dtVr);
  shots.director.eyes(dtVr);
  camera.updateMatrixWorld();
  tickSickView();
  audio.listen(camera.matrixWorld.elements, !!vr?.on); // sounds stay where they are as the view turns
}

/**
 * A phase of the frame. Terrain detail, which follows the camera, and the bodies: gas giants, distant
 * balls, stars, orbits, cities, the ocean.
 */
export function frameGround(f: Frame) {
  flying(snap);
  const { B, t, vesselCentre, focus, rel, place } = f;
  // Terrain detail follows the camera (in each body's planet-fixed frame). In the map it stays
  // around the vessel: the far map camera would free every fine tile, and leaving the map would
  // then rebuild hundreds of them (seconds of stutter).
  const camWorld = add(focus, [
    camera.position.x,
    camera.position.y,
    camera.position.z,
  ]);
  // The launch site is looked at through a long lens: its ground is as fine as from close by, or it wouldn't be level.
  const lodAt = mapMode
    ? vesselCentre
    : infraOn
      ? add(
          focus,
          scale(
            [camera.position.x, camera.position.y, camera.position.z],
            0.25,
          ),
        )
      : camWorld;
  // Under a pixel long in the map: don't draw its hundred-odd parts.
  rocket.group.visible =
    !infraOn && (!mapMode || len(sub(camWorld, vesselCentre)) < 50_000);
  const sizeOf = (b: (typeof WORLDS)[number]) =>
    b.radius / Math.max(1, len(sub(camWorld, bodyPos(b, t))));
  // Every other world is a ball: leaving one for another, the one behind turns into a ball as the one ahead grows bigger.
  // (The one there was keeps it until another is a little bigger, or the two would trade it back and forth.)
  let most = GROUND_AT;
  let nearest = -1;
  let close: number | null = null;
  for (const b of WORLDS) {
    if (gasGiants.has(b.id) || !hasGround(b.id)) continue;
    const s = sizeOf(b) * (b.id === near ? 1.05 : 1);
    if (s < most) continue;
    // (Till all of it is built it stays a ball. The one they are at is, or has a screen of its own over it: worldReady.ts.)
    if (b.id === near || b.id === B.id || isBuilt(b.id))
      [most, nearest] = [s, b.id];
    else close = b.id;
  }
  near = nearest;
  WORLDS.forEach((b) => {
    const a = spin(b, t);
    // A body that is only a speck (< ~0.03° wide) needs no terrain work: hidden, not updated.
    const gas = gasGiants.get(b.id);
    const size = sizeOf(b);
    const specks = size < SPECK && b.id !== B.id;
    // (Else the last world's hills would stay, as after a jump.)
    if ((gas || !hasGround(b.id)) && b.id === B.id)
      hidden.land(NO_HILLS, v3(rel(bodyPos(b, t))));
    if (gas) {
      gas.place(rel(bodyPos(b, t)), a, !specks, suns.share);
      return;
    }
    if (!hasGround(b.id)) return;
    // Tellus keeps its terrain for good: the sky and the pad use it.
    const keep = b.id === TELLUS.id || b.id === B.id;
    if (!keep && size < GROUND_AT / 2 && !staysFor(b.id)) {
      terrains.get(b.id)?.dispose();
      terrains.delete(b.id);
      forgetWorld(b.id);
    }
    // In the map a body too small for ground is a plain ball, even the one you're at (its tiles stay loaded). Out of it,
    // all but the nearest are: their tiles are neither built nor drawn (Tellus's are made all the same: the sky uses them).
    const ball = mapMode ? size < GROUND_AT : b.id !== near;
    const tr = mapMode
      ? keep || size >= GROUND_AT || terrains.has(b.id)
        ? terrainOf(b.id)
        : null
      : (!ball && !groundWaits(b.id)) || b.id === TELLUS.id
        ? terrainOf(b.id)
        : (terrains.get(b.id) ?? null);
    // (Home has no ball in the map, nor one under its ground while that loads.)
    const home = b.id === TELLUS.id;
    distant.place(
      b.id,
      rel(bodyPos(b, t)),
      a,
      !specks && (home ? ball && !mapMode : ball || !tr || tr.chunkCount < 6),
    );
    if (!tr) {
      // (Else the last world's hills would stay.)
      if (b.id === B.id) hidden.land(NO_HILLS, v3(rel(bodyPos(b, t))));
      return;
    }
    if (!specks && !ball) {
      tr.update(
        atBody(b, t, sub(lodAt, bodyPos(b, t))),
        atBody(b, t, sub(camWorld, bodyPos(b, t))),
        mapMode,
      );
    } else tr.takeIn(); // tiles asked for before it became a ball
    tr.place(rel(bodyPos(b, t)), a, !specks && !ball, camera);
    if (b.id === B.id)
      hidden.land(
        mapMode || infraOn || ball ? NO_HILLS : tr.meshes,
        v3(rel(bodyPos(b, t))),
      );
  });
  lookAhead(snap, f.now, close);
  groundAhead(B.id, near, t, rel);
  rings.update(t, camWorld, rel);
  auroras.update(t, camWorld, rel);
  bodyOrbits.update(
    t,
    camWorld,
    (camera.fov * Math.PI) / 180,
    innerHeight,
    place,
    mapMode,
    target,
    mapHome ? snap.body : mapFocus,
  );
  cityLayer.update(
    atBody(TELLUS, t, sub(camWorld, bodyPos(TELLUS, t))),
    rel(bodyPos(TELLUS, t)),
    spin(TELLUS, t),
    true,
    !vr?.on, // (what rooms cost in a headset is not measured)
    sky.front,
  );
  splashes.update(
    t,
    B,
    rel(bodyPos(B, t)),
    spin(B, t),
    sun,
    camera.position,
    craft.area[snap.stageIdx],
    mapMode,
    !vr?.on && Q().padWater === "liquid",
    snap.mode === "destroyed" && !snap.crew.out.length,
  );
  contactFrame(
    rocket.group,
    crewView.group,
    { body: B, centre: rel(bodyPos(B, t)), t },
    craft.area[snap.stageIdx],
  );
  nearOcean.follow(B, TELLUS, t, f.look, camWorld, rel, camera, (id) =>
    splashes.ripples(id),
  );
  tellSea(nearOcean, t);
  // For the later phases.
  f.camWorld = camWorld;
}

/** How far the light of a street lamp reaches, m, and how strong it is. */
const STREET = { reach: 40, power: 2000, color: 0xffc27a };
/** At night the lamps of runways, roads and streets shine on the ship flown and on whoever is outside. */
function passLamps({ B, t, camWorld, focus, rel }: Frame) {
  const up = v3(norm(sub(camWorld, bodyPos(B, t))));
  const { reach, color } = STREET;
  const power =
    STREET.power *
    (1 - THREE.MathUtils.smoothstep(up.dot(sunDir), -0.04, 0.06));
  const ground = B.id === TELLUS.id && power > 0 ? terrains.get(B.id) : null;
  const a = spin(B, t);
  const there = [
    ...(rocket.group.visible ? [rocket.group.position] : []),
    ...crewView.about().map((g) => g.position),
  ];
  for (const p of there.slice(0, 4)) {
    const lamps = baseView.lampsNear(p);
    if (ground) {
      const at = atBody(B, t, sub(add(focus, [p.x, p.y, p.z]), bodyPos(B, t)));
      const hung = [
        ...cityLayer.lampsNear(p, reach),
        ...ground.lampsNear(at, reach).map((l) => ({
          at: v3(rel(add(bodyPos(B, t), fixedToWorld(B, l.at, a)))),
          key: l.key,
        })),
      ];
      lamps.push(...hung.map((l) => ({ ...l, color, power, reach })));
    }
    shineOn(p, up, lamps);
  }
}

const FLASH_SKY = new THREE.Color(0.7, 0.8, 1);
/** a less b, in an array that is used again: for sums that keep nothing of it. */
const way: Vec3 = [0, 0, 0];
function from(a: Vec3, b: Vec3) {
  for (let i = 0; i < 3; i++) way[i] = a[i] - b[i];
  return way;
}
const skyMid = new THREE.Vector3();
const skyCam = new THREE.Vector3();
const ahead = new THREE.Vector3();

/** m up: above it the weather is under the camera, and none of it falls there. */
const DRY = 4500;
/** The season and the weather where the camera is. They change over hours and tens of km, so they are only worked out again some way on or later. */
const clime = {
  body: -1,
  t: NaN,
  at: [0, 0, 0] as Vec3,
  /** The calendar a mod has set. */
  date: undefined as number | undefined,
  heat: 0,
  lying: 0,
  falls: undefined as ReturnType<typeof falling>,
  front: 0,
  rain: 0,
  snow: 0,
};
/** cam: the camera, planet-fixed; toSun: over the ground there, 1 straight up. */
function climate(B: Frame["B"], t: number, cam: Vec3, toSun: number) {
  const date = readLast("calendar")?.through;
  const r = len(cam);
  const up = r - B.radius;
  // (A second of the world's clock: in time warp that is sooner, up to every frame. From high up less of it can be told.)
  if (
    clime.body === B.id &&
    Math.abs(t - clime.t) < 1 &&
    clime.date === date &&
    len(from(cam, clime.at)) < (up > DRY ? up / 50 : 25)
  )
    return;
  Object.assign(clime, { body: B.id, t, at: cam, date });
  const y = cam[1] / r;
  for (const b of WORLDS)
    if (b.seasons) warmthOf(b.name).value = warmth(t, b.name);
  FALL_COLORS.value = fallColors(t, B.name, y);
  const grows = plants(t, B.name, y);
  WILT.value = grows.wilt;
  BARE.value = grows.bare;
  FRESH.value = grows.fresh;
  FLOWERS.value = grows.flowers;
  RESTING.value = resting(t, B.name, y, toSun);
  clime.heat = seasonHeat(t, B.name, y);
  clime.lying = snowLying(t, B.name, y);
  clime.falls = falling(t, B.name, y);
  const { front, rain, snow } = skies(t, B, norm(cam), up);
  Object.assign(clime, { front, rain, snow });
}
/**
 * A phase of the frame. Sky, weather and light: the sky pass, seasons, snow, air specks, the ship's
 * lights, eclipse (the sun's strength), vapour, glare, the backdrop, the lens flare, light bounced off
 * the body.
 */
/** Each world with air: how far the camera is from it, in its air's heights (frameSky). */
const airD = new Map<number, number>();
export function frameSky(f: Frame) {
  flying(snap);
  const { now, B, r, v, t, look, evaS, evaB, sunK, rel, camWorld } = f;
  const warp = f.lookWarp;
  // The sky pass follows whichever atmospheric body the camera is closest to (in atmosphere-heights).
  let skyBody = skyBodyId;
  let skyD = Infinity;
  for (const b of WORLDS) {
    if (!b.atmosphere) continue;
    const d =
      len(from(bodyPos(b, t), camWorld)) / (b.radius + b.atmosphere.top);
    airD.set(b.id, d);
    if (d < skyD) {
      skyD = d;
      skyBody = b.id;
    }
  }
  // A far ball draws its air's edge, save where the sky draws that air itself (the full sky pass, or the plain sky's rim in
  // backdrop.ts, at every headset level): there it fades out as the world comes as near as the sky's, so as not to draw it
  // twice, and in again as it falls behind. By distance alone: nothing pops as the sky's world changes over.
  for (const [id, d] of airD)
    distant.edgeOf(id, THREE.MathUtils.smoothstep(d / skyD, 1, 1.5));
  distant.uLight.value = Math.min(1, suns.share);
  if (skyBody !== skyBodyId) {
    setSkyBodyId(skyBody);
    sky.setBody(BODIES[skyBody]);
  }
  const airy = BODIES[skyBody];
  skyMid.set(...rel(bodyPos(airy, t)));
  skyCam.copy(camera.position).sub(skyMid);
  sky.uSunCol.value.copy(suns.color);
  sky.uShadows.value = infraOn ? 0 : 1;
  sky.unseen = !!vr?.on;
  sky.update(skyCam, sunDir, spin(airy, t), look, mapMode, warp);
  sky.uFxDist.value = camera.position.length();
  backdrop.uMid.value.copy(skyMid);
  vrSky?.update(renderer, airy, t, skyMid, camera.position);
  const toSun: Vec3 = [sunDir.x, sunDir.y, sunDir.z];
  // Fade the stars in daylight.
  const camT = from(camWorld, bodyPos(TELLUS, t));
  const camR = len(camT);
  const camAlt = camR - TELLUS.radius;
  const sunT = dot(camT, toSun) / camR;
  const day = Math.max(0, Math.min(1, (sunT + 0.15) * 4));
  const air =
    day * Math.max(0, Math.min(1, 1 - camAlt / thinTo(TELLUS, FADES_STARS)));
  // How high the sun stands: 0 at the horizon, 1 from about 45° up.
  const high = THREE.MathUtils.smoothstep(sunT, 0, 0.7);
  // The camera from the middle of the world it is at, and in that world's own frame.
  const own = sub(camWorld, bodyPos(B, t));
  const cam = atBody(B, t, own);
  const altitude = len(cam) - B.radius;
  const up = norm(own);
  const sunUp = dot(up, toSun);
  {
    const a = spin(B, t);
    sky.thermals.place(B, look, cam);
    climate(B, look, cam, sunUp);
    // Snow falls from the clouds: none above them.
    // A mod's weather is at least: never less than the game's own.
    const mod = leastWeather();
    groundLook(readLast("snow_lights"), readLast("ground_sparkle"), B);
    const below = Math.max(0, Math.min(1, (DRY - altitude) / 2000));
    const rain = Math.max(clime.rain, mod.rain);
    // A mod's rain brings its clouds: they gather over where it was last low down.
    const front = mod.rain ** 0.7;
    const here = B.id === skyBody && !!B.atmosphere;
    if (here) sky.gather(below ? norm(cam) : null, front);
    sky.front = here && !infraOn ? Math.max(clime.front, front) * below : 0;
    const w = B.atmosphere
      ? {
          rain: rain * below,
          snow: Math.max(clime.snow, mod.snow) * below,
          ground: Math.max(clime.lying, mod.ground),
        }
      : { ...CLEAR, rain: 0 };
    const roofed = f.here?.body === B.id && inShack(f.here, cam);
    const dtW = Math.min(0.1, (now - lastFrameTime) / 1000) * Math.min(1, warp);
    // (Puddles come and go by the world's time, in time warp too.)
    rainOn(
      w.rain,
      Math.min(0.1, (now - lastFrameTime) / 1000) * warp,
      cam,
      sunDir,
      look,
    );
    const day = Math.max(0, Math.min(1, sunUp * 4 + 0.4));
    snowfall.update(
      dtW,
      w,
      cam,
      // (The ship's own speed, not the camera's swings.)
      B === evaB && evaS
        ? atBody(B, t, sub(evaS.v, surfaceVelocity(B, evaS.r)))
        : atBody(B, t, sub(v, surfaceVelocity(B, r))),
      camera.position,
      B,
      a,
      day,
      !mapMode && warp <= 4 && !roofed,
      clime.falls,
    );
    const sun = atBody(B, t, toSun);
    const outside = !mapMode && !infraOn && warp <= 4 && !roofed;
    adrift.update(
      dtW,
      look,
      sky.thermals.air,
      cam,
      camera.position,
      B,
      a,
      sun,
      day,
      w.rain,
      outside,
    );
    shorebirds.update(
      dtW,
      cam,
      camera.position,
      B,
      a,
      sun,
      day,
      w.rain,
      outside,
    );
    soarers.update(
      dtW,
      sky.thermals.air,
      cam,
      camera.position,
      B,
      a,
      sun,
      day,
      outside,
    );
  }
  {
    // Specks that show how we move: the ship, or whoever is outside.
    const a = spin(evaB, t);
    const o = evaS ?? { r, v };
    const cam = atBody(evaB, t, sub(camWorld, bodyPos(evaB, t)));
    const going = atBody(evaB, t, sub(o.v, surfaceVelocity(evaB, o.r)));
    const show =
      !mapMode &&
      !infraOn &&
      !browsing &&
      snap.effWarp <= 1 &&
      (!!evaS || snap.mode !== "destroyed");
    // (They only show at the speeds below, specks.ts: the ground isn't looked up for nothing.)
    const pace = len(going);
    const seen = airSpecks.mesh.visible || (pace > 0.2 && pace < 180);
    const under =
      show && seen && len(cam) - evaB.radius < MAX_HEIGHT[evaB.id] + 200
        ? surfaceHeight(evaB.id, norm(cam), evaB.radius)
        : 0;
    airSpecks.update(
      Math.min(0.1, (now - lastFrameTime) / 1000),
      evaB,
      cam,
      going,
      a,
      under,
      camera,
      sunDir,
      sun,
      THREE.MathUtils.smoothstep(snap.heat.flux, 40_000, 450_000),
      show,
    );
  }
  stagePuff.update(
    Math.min(0.1, (now - lastFrameTime) / 1000) * Math.min(1, snap.effWarp),
    inside() ? rocket.cabin() : null,
    rocket.cabinDef(),
    sun.intensity / 3.2,
  );
  rocket.updateLights(
    camera,
    lightsNow() && !infraOn && !snap.power?.dead,
    1 - air,
    !!snap.gear,
  );
  if (!infraOn && !mapMode) passLamps(f);
  // The hulls' sky fill is by the air of the world one is at, whichever it is.
  const top = thinTo(B, FADES_STARS);
  const thick = top ? Math.max(0, Math.min(1, 1 - altitude / top)) : 0;
  const skyFill = Math.max(0, Math.min(1, (sunUp + 0.15) * 4)) * thick;
  setWindowShine(v3(norm(r)), sun.intensity / 3.2, skyFill, thick);
  const low = 1 - THREE.MathUtils.smoothstep(altitude, 8e3, 2e4);
  // How far into summer it is where one looks from, 0..1, in the lower air: the sun is stronger then.
  const summer = low * Math.max(0, clime.heat);
  {
    // Eclipse: the sun goes out when a body sits between it and the vessel, with a soft,
    // reddened edge where sunlight grazes through the atmosphere (~25 km).
    const vw = add(bodyPos(B, t), r);
    let lit = 1;
    for (const b of WORLDS) {
      if (b.star || look !== t || infraOn) continue; // (they stand where they do now, not then)
      const oc = from(bodyPos(b, t), vw);
      const along = dot(oc, toSun);
      if (along <= 0) continue; // the body is behind us, away from the sun
      for (let i = 0; i < 3; i++) oc[i] -= toSun[i] * along;
      const perp = len(oc);
      lit *= THREE.MathUtils.smoothstep(perp, b.radius, b.radius + twilight(b));
    }
    sun.intensity =
      3.2 * lit * sunK * (1 + 0.15 * summer) * (1 - 0.45 * sky.front);
    sun.color
      .setHex(0xfff4e6)
      .multiply(suns.color)
      .lerp(SUNSET_COL, lit > 0 && lit < 1 ? (1 - lit) * 0.8 : 0);
  }
  {
    // Moisture to condense only low down.
    const h = len(r) - B.radius;
    const mach = B.atmosphere
      ? len(sub(v, surfaceVelocity(B, r))) / soundSpeed(B, h)
      : 0;
    const humid = B.atmosphere
      ? Math.max(0, Math.min(1, (12_000 - h) / 9_000))
      : 0;
    rocket.updateVapor(snap.stageIdx, mach, humid, day);
  }
  // Glare: the sun or a sunlit body in view keeps the eye "stopped down"; with neither, stars come up.
  const fwd = camera.getWorldDirection(ahead);
  const halfView =
    ((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect);
  const fw: Vec3 = [fwd.x, fwd.y, fwd.z];
  const ss = THREE.MathUtils.smoothstep;
  let sunHidden = false;
  let bodyGlare = 0;
  for (const b of WORLDS) {
    if (b.star) continue;
    const oc = from(bodyPos(b, t), camWorld);
    const d = len(oc);
    // Sun behind this body?
    const bb = dot(oc, toSun);
    const c = d * d - b.radius * b.radius;
    if (c < 0 || (bb > 0 && bb * bb > c)) sunHidden = true;
    const ar = Math.asin(Math.min(1, b.radius / d));
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(fw, oc) / d)));
    const inView = 1 - ss(ang, halfView * 0.8 + ar * 0.5, halfView + ar);
    const litFrac = 0.5 - (0.5 * dot(oc, toSun)) / d; // share of the face toward us that's sunlit
    const fill = Math.min(1, (ar / halfView) ** 2 * 2 + 0.25);
    bodyGlare = Math.max(
      bodyGlare,
      inView *
        fill *
        litFrac *
        (b.look === "terra" || b.look === "cloud" || b.look === "gas"
          ? 1
          : 0.7),
    );
  }
  const sunAng = Math.acos(Math.max(-1, Math.min(1, dot(fw, toSun))));
  const sunGlare = sunHidden
    ? 0
    : 1 - ss(sunAng, halfView * 0.7, halfView + 0.35);
  backdrop.uUp.value.set(...up);
  // The plain sky is that of the world whose air it is; the full one draws its own (render/sky.ts).
  const over = from(camWorld, bodyPos(airy, t));
  const overR = len(over);
  const sunny = Math.max(0, Math.min(1, (dot(over, toSun) / overR + 0.15) * 4));
  const plain = dayAir(airy, overR - airy.radius, sunny);
  distant.uDark.value = 1 - plain.hides; // as the plain sky's stars: a ball hides what is behind it as much
  suns.draw(t, camWorld, camera, f.place, mapMode, 1 - air);
  backdrop.update(
    camWorld,
    camera.position,
    suns,
    VR || sky.isCheap ? 1 - plain.hides : 1 - air,
    plain.light,
    Math.max(0, Math.min(1, 1 - camAlt / thinTo(TELLUS, GONE))),
    camera.fov,
    Math.max(sunGlare, bodyGlare),
  );
  const sunSeen =
    !suns.size ||
    sunHidden ||
    shack.inside ||
    (inside() && cockpit.sunBlocked())
      ? 0
      : 1;
  if (vr?.on) {
    flare.hide();
    if (!vrFlare) scene.add((vrFlare = new VrFlare()).mesh);
    vrFlare.update(
      Math.min(0.1, (now - lastFrameTime) / 1000),
      camera,
      sunDir,
      sunSeen,
      1 - air,
    );
  } else {
    if (vrFlare) vrFlare.mesh.visible = false;
    flare.update(camera, sunDir, sunSeen * (1 + 0.5 * summer), 1 - air);
  }
  {
    // More of them in summer, and most where the clouds break; under rain clouds the sun is gone.
    sky.rays.update(
      camera,
      sunDir,
      B.atmosphere && !mapMode && !infraOn && !vr?.on && sun.intensity > 0.05
        ? low *
            THREE.MathUtils.smoothstep(sunUp, -0.04, 0.05) *
            (0.7 + 0.6 * summer) *
            (1 - 0.9 * THREE.MathUtils.smoothstep(sky.front, 0.45, 0.9))
        : 0,
      1 - THREE.MathUtils.smoothstep(sunUp, 0, 0.45),
    );
  }
  // (In a headset the cabin keeps its own light, whatever the page's map was doing.)
  if (mapMode && !vr?.on) mapLight(sun, skyLight, sunDir);
  else
    bodyLight(
      sun,
      skyLight,
      sunDir,
      B,
      r,
      air,
      high,
      groundBelow(B, atBody(B, t, r), look),
    );
  {
    const lit = sky.lightning.update(
      look,
      atBody(airy, t, sub(camWorld, bodyPos(airy, t))),
      spin(airy, t),
      skyMid,
      camera.position,
      warp > 4,
      mapMode && !vr?.on,
    );
    // (The sky it lights fills in the shaded sides.)
    if (lit) {
      skyLight.color.lerp(FLASH_SKY, Math.min(0.8, lit * 0.4));
      skyLight.intensity += lit * 0.25;
    }
    if (warp <= 1) nature.struck(sky.lightning.struck);
  }
}
