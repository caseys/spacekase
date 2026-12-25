/**
 * The phases of a frame for the camera, the eye, the ground and the sky.
 */
import { crewMember } from "../crew/roster";
import { type Vec3, len, dot, scale, norm, add, sub } from "../sim/vec";
import * as THREE from "three/webgpu";
import {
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
  crewView,
  splashes,
  stagePuff,
  control,
  lightsOn,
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
import { inside } from "./viewState";
import { afloat } from "./afloat";
import { type Frame } from "./framePose";
import { flyHint } from "./vrSeat";
import { VrFlare } from "../render/vrSky";
import { QuadTerrain } from "../render/terrain";
import {
  TELLUS,
  WORLDS,
  BODIES,
  bodyPos,
  surfaceVelocity,
  spin,
} from "../sim/bodies";
import { hasGround } from "../world/sites";
import { leastWeather, read as readValues, readLast } from "../gate/page";
import { audio } from "../audio/engine";
import { setWindowShine } from "../render/partmesh";
import { surfaceHeight, MAX_HEIGHT } from "../terrain/height";
import { atBody } from "../sim/axis";
import { cabinFrame } from "./cabin";
import { fovOf, INSIDE } from "../render/insideView";
import { felt } from "./weight";
import { PadWalk } from "../render/vrWalk";
import { boothSound } from "../audio/booth";
import { standBeside } from "../render/vrBeside";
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
import { mapLight, bodyLight, groundBelow } from "../render/worldLight";
import { showDesk } from "./frameCamera";
import { tickSickView } from "./sickView";
import { firstCrew } from "./worldNow";
import { toggleInside } from "./inOut";
import { v3, flying } from "./frameTools";

const SUNSET_COL = new THREE.Color(0xff8a4a);
let vrFlare: VrFlare | null = null;

/** Radius over distance: below SPECK nothing is drawn, from GROUND_AT (~25 px wide) there is terrain, below half that it is freed. */
const SPECK = 0.0005;
const GROUND_AT = 0.01;
function terrainOf(i: number): QuadTerrain {
  let t = terrains.get(i);
  if (!t) {
    terrains.set(i, (t = new QuadTerrain(BODIES[i], renderer)));
    scene.add(t.group);
  }
  return t;
}

/**
 * A phase of the frame. The eye, where it replaces the camera above: in the cockpit, floating inside,
 * a plugin's camera, VR. After it the camera's matrices are final for this frame.
 */
export function frameEye(f: Frame) {
  flying(snap);
  const { now, B, r, t, vesselRoot, evaO, evaS, evaB, rel, padDist } = f;
  // Inside, the eye replaces everything above (and a plugin's camera: it would break the pairing
  // of the two cameras). Set after the sun's colour and strength are a frame old, which is fine.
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
      rocket.shroudOf(cap),
      lightsOn && !snap.power?.dead,
    );
  } else if (float.id && !vr?.on) {
    const fov = fovOf(INSIDE.see, camera.aspect);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    float.push.set(...felt(snap));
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
  if (vr?.on) {
    if (walk == null)
      setWalk(
        new PadWalk(padGear, {
          cabin: () => !!rocket.cabin(),
          board: () => {
            boothSound("button");
            if (inside() || !rocket.cabin()) return;
            toggleInside();
            flyHint(vr);
          },
          press: () => boothSound("button"),
          ship: () => rocket.group,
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
    walk!.set(craft, padAt.pad, wheels);
  } else walk?.group.removeFromParent();
  cockpit.inWorld(sits ? scene : null, sits ?? undefined);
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
          gone < (live.active.flown ? 1_500 : 200))),
    (now - lastFrameTime) / 1000,
  );
  if (!sits) pod?.away();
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
        rel(vesselRoot),
        rocket.group.quaternion,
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
      rel(vesselRoot),
      rocket.group.quaternion,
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
    if (vr.atSite(gone)) {
      // Where they have walked to on the pad, the booth at first.
      setOnFoot(
        !!live.active &&
          !live.active.flown &&
          !launchedHere &&
          intro?.phase !== "loading" &&
          field.rests(snap.mode),
      );
      if (onFoot) {
        const { throttle, side } = vr.sticks;
        const turn = vr.turning(dtVr);
        walk!.update(dtVr, { x: side, y: throttle, turn }, vr.headIn());
        if (walk!.pace) vr.carried = 1;
      }
      vr.standAt(camera, walk!.matrix);
    } else {
      standBeside(vr, camera, rel, B, t, r, vesselRoot, bodyPos(B, t));
    }
  }
  if (vr?.on && !sits && !evaS && !float.id && !cutScenes.watching) {
    const here = onFoot || !!desk?.group.parent;
    wear(
      dtVr,
      here ? firstCrew() : undefined,
      "stand",
      onFoot ? walk!.pace : 0,
    );
  } else if (!vr?.on) wearer.hide();
  if (sits || !vr?.on) inAgain();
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
  WORLDS.forEach((b) => {
    const a = spin(b, t);
    // A body that is only a speck (< ~0.03° wide) needs no terrain work: hidden, not updated.
    const gas = gasGiants.get(b.id);
    const size = b.radius / Math.max(1, len(sub(camWorld, bodyPos(b, t))));
    const specks = size < SPECK && b.id !== B.id;
    if (gas) {
      gas.place(rel(bodyPos(b, t)), a, !specks);
      return;
    }
    if (!hasGround(b.id)) return;
    // Tellus keeps its terrain for good: the sky and the pad use it.
    const keep = b.id === TELLUS.id || b.id === B.id;
    if (!keep && size < GROUND_AT / 2) {
      terrains.get(b.id)?.dispose();
      terrains.delete(b.id);
    }
    const tr =
      keep || size >= GROUND_AT || terrains.has(b.id) ? terrainOf(b.id) : null;
    // In the map a body too small for ground is a plain ball, even the one you're at (its tiles stay loaded).
    const ball = mapMode && size < GROUND_AT;
    distant.place(
      b.id,
      rel(bodyPos(b, t)),
      !specks && (ball || !tr || tr.chunkCount < 6),
    );
    if (!tr) return;
    if (!specks && !ball) {
      tr.update(
        atBody(b, t, sub(lodAt, bodyPos(b, t))),
        atBody(b, t, sub(camWorld, bodyPos(b, t))),
        mapMode,
      );
    }
    tr.place(rel(bodyPos(b, t)), a, !specks && !ball, camera);
  });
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

const FLASH_SKY = new THREE.Color(0.7, 0.8, 1);
/**
 * A phase of the frame. Sky, weather and light: the sky pass, seasons, snow, air specks, the ship's
 * lights, eclipse (the sun's strength), vapour, glare, the backdrop, the lens flare, light bounced off
 * the body.
 */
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
      camera.position.distanceTo(v3(rel(bodyPos(b, t)))) /
      (b.radius + b.atmosphere.top);
    if (d < skyD) {
      skyD = d;
      skyBody = b.id;
    }
  }
  if (skyBody !== skyBodyId) {
    setSkyBodyId(skyBody);
    sky.setBody(BODIES[skyBody]);
  }
  const skyCam = camera.position
    .clone()
    .sub(v3(rel(bodyPos(BODIES[skyBody], t))));
  sky.uSunCol.value.copy(suns.color);
  sky.update(skyCam, sunDir, spin(BODIES[skyBody], t), look, mapMode, warp);
  sky.uFxDist.value = camera.position.length();
  vrSky?.update(v3(rel(bodyPos(BODIES[skyBody], t))), camera.position);
  // Fade the stars in daylight.
  const camT = sub(camWorld, bodyPos(TELLUS, t));
  const camAlt = len(camT) - TELLUS.radius;
  const day = Math.max(
    0,
    Math.min(1, (dot(norm(camT), [sunDir.x, sunDir.y, sunDir.z]) + 0.15) * 4),
  );
  const air = day * Math.max(0, Math.min(1, 1 - camAlt / 60_000));
  // How high the sun stands: 0 at the horizon, 1 from about 45° up.
  const high = THREE.MathUtils.smoothstep(
    dot(norm(camT), [sunDir.x, sunDir.y, sunDir.z]),
    0,
    0.7,
  );
  {
    const a = spin(B, t);
    const cam = atBody(B, t, sub(camWorld, bodyPos(B, t)));
    const up = norm(sub(camWorld, bodyPos(B, t)));
    const y = norm(cam)[1];
    const altitude = len(cam) - B.radius;
    for (const b of WORLDS)
      if (b.seasons) warmthOf(b.name).value = warmth(look, b.name);
    FALL_COLORS.value = fallColors(look, B.name, y);
    const grows = plants(look, B.name, y);
    WILT.value = grows.wilt;
    BARE.value = grows.bare;
    FRESH.value = grows.fresh;
    FLOWERS.value = grows.flowers;
    RESTING.value = resting(
      look,
      B.name,
      y,
      dot(up, [sunDir.x, sunDir.y, sunDir.z]),
    );
    // Snow falls from the clouds: none above them.
    // A mod's weather is at least: never less than the game's own.
    const mod = leastWeather();
    groundLook(readLast("snow_lights"), readLast("ground_sparkle"), B);
    const below = Math.max(0, Math.min(1, (4500 - altitude) / 2000));
    const over = skies(look, B, norm(cam), altitude);
    const rain = Math.max(over.rain, mod.rain);
    // A mod's rain brings its clouds: they gather over where it was last low down.
    const front = mod.rain ** 0.7;
    const here = B.id === skyBody && !!B.atmosphere;
    if (here) sky.gather(below ? norm(cam) : null, front);
    sky.front = here ? Math.max(over.front, front) * below : 0;
    const w = B.atmosphere
      ? {
          rain: rain * below,
          snow: Math.max(over.snow, mod.snow) * below,
          ground: Math.max(snowLying(look, B.name, y), mod.ground),
        }
      : { ...CLEAR, rain: 0 };
    const roofed =
      w.rain + w.snow > 0.01 && f.here?.body === B.id && inShack(f.here, cam);
    const dtW = Math.min(0.1, (now - lastFrameTime) / 1000) * Math.min(1, warp);
    // (Puddles come and go by the world's time, in time warp too.)
    rainOn(
      w.rain,
      Math.min(0.1, (now - lastFrameTime) / 1000) * warp,
      cam,
      sunDir,
      look,
    );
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
      Math.max(
        0,
        Math.min(1, dot(up, [sunDir.x, sunDir.y, sunDir.z]) * 4 + 0.4),
      ),
      !mapMode && warp <= 4 && !roofed,
      falling(look, B.name, y),
    );
    const sunUp = dot(up, [sunDir.x, sunDir.y, sunDir.z]);
    adrift.update(
      dtW,
      look,
      cam,
      camera.position,
      B,
      a,
      atBody(B, t, [sunDir.x, sunDir.y, sunDir.z]),
      Math.max(0, Math.min(1, sunUp * 4 + 0.4)),
      w.rain,
      !mapMode && !infraOn && warp <= 4,
    );
  }
  {
    // Specks that show how we move: the ship, or whoever is outside.
    const a = spin(evaB, t);
    const o = evaS ?? { r, v };
    const cam = atBody(evaB, t, sub(camWorld, bodyPos(evaB, t)));
    const under =
      len(cam) - evaB.radius < MAX_HEIGHT[evaB.id] + 200
        ? surfaceHeight(evaB.id, norm(cam), evaB.radius)
        : 0;
    airSpecks.update(
      Math.min(0.1, (now - lastFrameTime) / 1000),
      evaB,
      cam,
      atBody(evaB, t, sub(o.v, surfaceVelocity(evaB, o.r))),
      a,
      under,
      camera,
      sunDir,
      sun,
      THREE.MathUtils.smoothstep(snap.heat.flux, 40_000, 450_000),
      !mapMode &&
        !infraOn &&
        !browsing &&
        snap.effWarp <= 1 &&
        (!!evaS || snap.mode !== "destroyed"),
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
    lightsOn && !infraOn && !snap.power?.dead,
    1 - air,
    !!snap.gear,
  );
  setWindowShine(v3(norm(r)), sun.intensity / 3.2);
  const own = sub(camWorld, bodyPos(B, t));
  const low = 1 - THREE.MathUtils.smoothstep(len(own) - B.radius, 8e3, 2e4);
  // How far into summer it is where one looks from, 0..1, in the lower air: the sun is stronger then.
  const summer =
    low * Math.max(0, seasonHeat(look, B.name, norm(atBody(B, t, own))[1]));
  {
    // Eclipse: the sun goes out when a body sits between it and the vessel, with a soft,
    // reddened edge where sunlight grazes through the atmosphere (~25 km).
    const vw = add(bodyPos(B, t), r);
    const sd: Vec3 = [sunDir.x, sunDir.y, sunDir.z];
    let lit = 1;
    for (const b of WORLDS) {
      if (b.star || look !== t) continue; // (they stand where they do now, not then)
      const oc = sub(bodyPos(b, t), vw);
      const along = dot(oc, sd);
      if (along <= 0) continue; // the body is behind us, away from the sun
      const perp = len(sub(oc, scale(sd, along)));
      lit *= THREE.MathUtils.smoothstep(
        perp,
        b.radius,
        b.radius + (b.atmosphere ? 25_000 : 1_000),
      );
    }
    sun.intensity =
      3.2 * lit * sunK * (1 + 0.15 * summer) * (1 - 0.45 * sky.front);
    sun.color
      .setHex(0xfff4e6)
      .multiply(suns.color)
      .lerp(SUNSET_COL, lit > 0 && lit < 1 ? (1 - lit) * 0.8 : 0);
  }
  {
    // Speed of sound from a standard-atmosphere temperature; moisture to condense only low down.
    const h = len(r) - B.radius;
    const a = 340.3 * Math.sqrt(Math.max(216.65, 288.15 - 0.0065 * h) / 288.15);
    const mach = B.atmosphere ? len(sub(v, surfaceVelocity(B, r))) / a : 0;
    const humid = B.atmosphere
      ? Math.max(0, Math.min(1, (12_000 - h) / 9_000))
      : 0;
    rocket.updateVapor(snap.stageIdx, mach, humid, day);
  }
  // Glare: the sun or a sunlit body in view keeps the eye "stopped down"; with neither, stars come up.
  const fwd = camera.getWorldDirection(new THREE.Vector3());
  const halfView =
    ((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect);
  const sd: Vec3 = [sunDir.x, sunDir.y, sunDir.z];
  const fw: Vec3 = [fwd.x, fwd.y, fwd.z];
  const ss = THREE.MathUtils.smoothstep;
  let sunHidden = false;
  let bodyGlare = 0;
  for (const b of WORLDS) {
    if (b.star) continue;
    const oc = sub(bodyPos(b, t), camWorld);
    const d = len(oc);
    // Sun behind this body?
    const bb = dot(oc, sd);
    const c = d * d - b.radius * b.radius;
    if (c < 0 || (bb > 0 && bb * bb > c)) sunHidden = true;
    const ar = Math.asin(Math.min(1, b.radius / d));
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(fw, oc) / d)));
    const inView = 1 - ss(ang, halfView * 0.8 + ar * 0.5, halfView + ar);
    const litFrac = 0.5 - (0.5 * dot(oc, sd)) / d; // share of the face toward us that's sunlit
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
  const sunAng = Math.acos(Math.max(-1, Math.min(1, dot(fw, sd))));
  const sunGlare = sunHidden
    ? 0
    : 1 - ss(sunAng, halfView * 0.7, halfView + 0.35);
  backdrop.uUp.value.set(...norm(sub(camWorld, bodyPos(B, t))));
  suns.draw(t, camWorld, camera, f.place, mapMode, 1 - air);
  backdrop.update(
    camWorld,
    camera.position,
    suns,
    1 - air,
    Math.max(0, Math.min(1, 1 - camAlt / 40_000)),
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
    const up = dot(norm(own), [sunDir.x, sunDir.y, sunDir.z]);
    sky.rays.update(
      camera,
      sunDir,
      B.atmosphere && !mapMode && !infraOn && !vr?.on && sun.intensity > 0.05
        ? low *
            THREE.MathUtils.smoothstep(up, -0.04, 0.05) *
            (0.7 + 0.6 * summer) *
            (1 - 0.9 * THREE.MathUtils.smoothstep(sky.front, 0.45, 0.9))
        : 0,
      1 - THREE.MathUtils.smoothstep(up, 0, 0.45),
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
    const b = BODIES[skyBody];
    const mid = v3(rel(bodyPos(b, t)));
    const lit = sky.lightning.update(
      look,
      atBody(b, t, sub(camWorld, bodyPos(b, t))),
      spin(b, t),
      mid,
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
