/**
 * What a flight shows is drawn once before it is seen, so that its shaders are built by then: the ship, the effects and the
 * cabin, at the title, behind the loading view and after another level is chosen. What of a world is: worldReady.ts.
 */
import * as THREE from "three/webgpu";
import { gearNow } from "./cockpitReadouts";
import {
  adrift,
  airSpecks,
  appMode,
  baseView,
  beltGlow,
  camera,
  cityLayer,
  cockpit,
  crewView,
  distant,
  dust,
  footmarks,
  homeGround,
  leakSpray,
  live,
  menu,
  nearOcean,
  padFx,
  padWreck,
  renderer,
  rocket,
  scene,
  shorebirds,
  sky,
  skyLight,
  smoke,
  snap,
  snowfall,
  soarers,
  sparks,
  splashes,
  stagePuff,
  stageWreck,
  sun,
  venting,
  vr,
  wreck,
} from "./ctx";
import type { Frame } from "./framePose";
import { withAlarm } from "./masterAlarm";
import {
  cabinMissing,
  screenComes,
  seesCabin,
  waitsReady,
  withWorld,
  worldAsks,
} from "./worldReady";
import { antialias, Q } from "../quality";
import type { Ahead } from "../render/ahead";
import { crewMirrorFrame } from "../render/crewMirror";
import { castAsDebris } from "../render/debris";
import {
  releasePlasma,
  releasePlume,
  releaseVapor,
  takePlasma,
  takePlume,
  takeVapor,
} from "../render/effectPool";
import { freeObjects } from "../render/free";
import { beamWarmers } from "../render/beam";
import type { Plume } from "../render/plume";
import { applySharedLights } from "../render/sharedLights";
import { VR } from "../render/vr";
import type { Ask } from "../render/vrWarm";
import { scorchWarmers } from "../render/wreck";
import { gfxInfo } from "../ui/graphicsSettings";

let shaders: Ahead;
let applyPixelRatio: () => void;
/** Called once by main.ts, at its place in the order there. */
export function startWarming(h: {
  shaders: Ahead;
  applyPixelRatio: () => void;
}) {
  ({ shaders, applyPixelRatio } = h);
  lookBuilt = shaderLook();
  bakedBuilt = baked();
}

/**
 * First frame of a flight: draw everything the vessel will ever show (plumes, canopies, lamps, RCS
 * puffs, heat glow, its scorched wreck) once, so their shaders build now, behind the loading view,
 * not at ignition, staging, chute or crash. The real frame is drawn over it straight after.
 */
export let warmPending = false;
export const setWarmPending = (v: boolean) => {
  if (v) wornBuilt = false; // (what a headset has built was for what was there before)
  warmPending = v;
};
/** Kept until the next launch warms its own: they hold the crash shaders' pipelines alive. */
let warmers: THREE.Group | null = null;
/** They are what a headset's shaders were last built from: its first picture takes the same. */
let warmersAsked = false;
/** build: only have the headset's shaders built from it (vr.warmed), ahead of the draw that does the rest. */
export function warmVessel(build?: Ask) {
  if (!build) warmPending = false;
  // (Each piece in its own look: so it is drawn whenever its stage is taken apart, and so it burns.)
  rocket.apart();
  const shown = new Map<THREE.Object3D, boolean>();
  for (const g of [
    rocket.group,
    crewView.group,
    ...(vr?.on ? [] : [wreck.group]), // (in a headset, with the other effects below)
  ]) {
    g.traverse((o) => {
      shown.set(o, o.visible);
      o.visible = true;
    });
  }
  const same = !build && !!vr?.on && warmersAsked ? warmers : null;
  const warm = same ?? new THREE.Group();
  if (!same) warm.add(...scorchWarmers(rocket.group));
  scene.add(warm);
  if (vr?.on) {
    // (Smoke, sparks, a wreck and the boards have shaders of the eyes' own too, and so have the shadows of
    // parts torn off: tearOff makes all that is solid cast one.)
    const roots = effectRoots();
    for (const g of roots) {
      g.traverse((o) => {
        shown.set(o, o.visible);
        o.visible = true;
      });
    }
    const uncast = castAsDebris(rocket.group);
    const boards = same ? [] : vr.boards();
    if (!same) {
      const beam = beamWarmers([rocket.group, crewView.group]);
      warm.userData.free = beam.free;
      warm.add(...boards, ...homeGround.seeds(), beam.group);
    }
    sun.shadow.needsUpdate = true;
    // (The eyes have shaders of their own, and so has the cabin when it stands in the world.)
    const all: THREE.Object3D[] = [
      rocket.group,
      crewView.group,
      warm,
      ...roots,
    ];
    const cabin = seesCabin() ? rocket.cabin() : null;
    const culled: THREE.Object3D[] = [];
    if (cabin) {
      cockpit.use(rocket.cabinDef(), cabin);
      if (snap) cockpit.equip(gearNow(snap));
      cockpit.inWorld(scene, cabin);
      all.push(cockpit.scene);
    }
    // (built ahead, it can as well be all there is, so that nothing stalls when the head turns to it)
    for (const g of build ? [scene] : all) {
      g.traverse((o) => {
        if (o.frustumCulled) {
          o.frustumCulled = false;
          culled.push(o);
        }
      });
    }
    withAlarm(() => {
      if (build) build();
      else vr!.render(scene);
    });
    for (const o of culled) o.frustumCulled = true;
    uncast();
    if (cabin) cockpit.inWorld(null, undefined, true);
  } else {
    // (From a seat in the cabin the hatch is behind them, and would be built as they step out.)
    const culled: THREE.Object3D[] = [];
    for (const g of [rocket.group, crewView.group, warm])
      g.traverse((o) => {
        if (!o.frustumCulled) return;
        o.frustumCulled = false;
        culled.push(o);
      });
    if (seesCabin()) warmCabin();
    // (How they are drawn for what mirrors them: a stall else as the first one steps out.)
    const people = crewView.about();
    const by = people[0]?.position.clone().addScalar(1);
    if (by)
      crewMirrorFrame({
        renderer,
        sun,
        sky: skyLight,
        people,
        ship: { a: by, b: by, r: 0 },
        camera: camera.position,
        up: by,
        wet: false,
      });
    sky.render();
    for (const o of culled) o.frustumCulled = true;
  }
  scene.remove(warm);
  const old = warmers;
  if (old && old !== warm) {
    const free = () => {
      old.userData.free?.();
      freeObjects(old);
    };
    if (vr) vr.whenBuilt(scene, free);
    else free();
  }
  warmers = warm;
  warmersAsked = !!build;
  shown.forEach((v, o) => (o.visible = v));
  return true;
}
/** The same for the cabin, once they are in it: whoever looks on from outside needs none of that. */
export function warmCabin() {
  cockpit.use(rocket.cabinDef(), rocket.cabin());
  if (snap) cockpit.equip(gearNow(snap));
  withAlarm(() => cockpit.warm());
  cockpit.warmCamera(scene, sun, camera.matrixWorld);
}
/** Drawn only to have its shaders built (ahead.ts): to be done again in earnest. */
function askVessel() {
  warmVessel();
  warmPending = true;
  sky.forget();
}
const effectRoots = (): THREE.Object3D[] => [
  wreck.group,
  stageWreck.group,
  smoke.mesh,
  dust.mesh,
  sparks.mesh,
  beltGlow.mesh,
  venting.mesh,
  leakSpray.mesh,
  airSpecks.mesh,
  stagePuff.mesh,
  ...splashes.group.children,
  snowfall.mesh,
  ...adrift.group.children,
  shorebirds.mesh,
  ...soarers.meshes,
  footmarks.group,
  padFx.mesh,
  padWreck.group,
  distant.group,
  nearOcean.group,
  ...homeGround.close,
  ...baseView.distant,
];
/**
 * The effects, to have their shaders built: otherwise the first ignition (per propellant), first re-entry and first crash each
 * stall a frame or more compiling. draw: everything is shown just long enough to be drawn once.
 */
function takeEffects() {
  nearOcean.ahead();
  const tmp = new THREE.Group();
  const warmed: Plume[] = [];
  for (const kind of [
    "kerolox",
    "methalox",
    "hydrolox",
    "hypergolic",
    "solid",
  ] as const) {
    const pl = takePlume(kind);
    pl.update(1, 1, 0.6);
    tmp.add(pl.mesh);
    warmed.push(pl);
  }
  const wv = takeVapor();
  const wp = takePlasma();
  const wc = cityLayer.warm();
  const ground = homeGround.warm();
  tmp.add(wv.mesh, wp.group, wc, ...homeGround.seeds());
  return {
    ground,
    draw(picture: () => void) {
      tmp.position
        .copy(camera.position)
        .addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 50);
      scene.add(tmp);
      const shown = new Map<THREE.Object3D, boolean>();
      for (const root of [tmp, ...effectRoots()]) {
        root.traverse((o) => {
          shown.set(o, o.visible);
          o.visible = true;
        });
      }
      camera.updateMatrixWorld();
      // (With the lamps' shadows too, or all that is lit would be built again right after.)
      applySharedLights();
      picture();
      shown.forEach((v, o) => (o.visible = v));
      scene.remove(tmp);
    },
    /** They go to the pool: the first launch reuses these exact materials. */
    release() {
      wc.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          o.geometry.dispose();
          o.dispose();
        }
      });
      ground.geometry.dispose();
      warmed.forEach(releasePlume);
      releaseVapor(wv);
      releasePlasma(wp);
    },
  };
}
/** From the title until the game is up: what holds their shaders. */
let effects: ReturnType<typeof takeEffects> | null = null;
const PARTS_OF_IT = 8;
/**
 * Everything a flight shows, drawn from nowhere for its shaders, a few materials at a time: working one out takes the page
 * some ms, and there are over a hundred.
 */
function askAll() {
  const nth = new Map<THREE.Material, number>();
  const only = (mine: (nth: number) => boolean, draw: () => void) => {
    const was = new Map<THREE.Object3D, [number, boolean]>();
    scene.traverse((o) => {
      const { geometry, material } = o as THREE.Mesh;
      if (!geometry || !material) return;
      const m = Array.isArray(material) ? material[0] : material;
      if (!nth.has(m)) nth.set(m, nth.size);
      was.set(o, [o.layers.mask, o.frustumCulled]);
      // (What gets its shape only with a world would have the wrong shader built.)
      if (!mine(nth.get(m)!) || !geometry.attributes.position)
        o.layers.mask = 0;
      else o.frustumCulled = false;
    });
    draw();
    for (const [o, [mask, culled]] of was) {
      o.layers.mask = mask;
      o.frustumCulled = culled;
    }
  };
  return [
    () => {
      homeGround.askKernels();
      nearOcean.askKernels();
    },
    // (The sky by itself first: its own are the longest.)
    () =>
      only(
        () => false,
        () => sky.ask(),
      ),
    ...Array.from({ length: PARTS_OF_IT }, (_, k) => () => {
      effects!.draw(() =>
        only(
          (n) => n % PARTS_OF_IT === k,
          () => sky.ask(),
        ),
      );
    }),
    () => {
      const due = warmPending;
      only(() => true, askVessel);
      warmPending = due;
    },
  ];
}
let head: Promise<void> | null = null;
let headAgain = false;
/**
 * The shaders of a flight, built while the title waits for the player to choose: with the ship there is, at the level there is.
 * Called again when that changes. (Not where a headset may be gone into: that has shaders of its own.)
 */
export function headStart() {
  headAgain = true;
  if (VR) return;
  head ??= (async () => {
    // (the title is drawn first)
    await new Promise((r) => setTimeout(r, 300));
    while (headAgain) {
      headAgain = false;
      effects ??= takeEffects();
      scene.add(effects.ground);
      await shaders.build(...askAll());
      scene.remove(effects.ground);
    }
  })()
    .catch((e) => console.error("no head start", e))
    .then(() => {
      head = null;
    });
}
/** With the world there, before the first flight: what of it is not built yet. */
export async function warmUp() {
  await head;
  // Gone into a headset already: its shaders are built on their own way (vr.warmed), and the page draws no frames.
  if (vr?.busy) return;
  const all = (effects ??= takeEffects());
  await shaders.build(() => all.draw(() => sky.ask()));
  // (The title then says that the game didn't load.)
  if (shaders.failed) throw new Error(shaders.failed);
  // One real frame (behind the title screen), the same way play will.
  all.draw(() => sky.render());
  await new Promise((r) => requestAnimationFrame(r));
  all.release();
  effects = null;
}
/** What of the settings the shaders go by. */
const shaderLook = () => JSON.stringify([Q(), antialias()]);
export let lookBuilt = "";
/** What of the level is written into shaders whose cache keys don't show it. */
const baked = () => `${Q().ice} ${Q().mirrors} ${Q().keptShadow > 0}`;
let bakedBuilt = "";
/** Another of those: every shader is built anew, once, with whatever else the level changed. */
export function rebake() {
  if (baked() === bakedBuilt) return;
  bakedBuilt = baked();
  // (Part of every shader's cache key in three.js.)
  renderer.contextNode.needsUpdate = true;
  setWarmPending((relook = true)); // (also on the way out of a headset, where nothing else asks)
}
/** The effects are still those of the level before. */
export let relook = false;
/** The picture has the size of the level before. */
export let sizeWaits = false;
export function takeSize() {
  sizeWaits = false;
  applyPixelRatio();
}
/** Another level, other shaders: they are built side by side again, at the title or behind the picture there is. */
export function rebuildLook() {
  if (shaderLook() === lookBuilt) return;
  lookBuilt = shaderLook();
  if (!live) return headStart();
  relook = true;
  if (appMode === "flight") setWarmPending((sizeWaits = true));
}
/** In a headset: all there is, that of the world they are at too. */
export function wornReady(f: Frame) {
  if (screenComes()) return false;
  // (Once it is, it isn't asked for again while the last of what comes later is waited for: that would be another build, which
  // nobody takes up, and the dark room would stay for good.)
  if (!wornBuilt) {
    wornBuilt = vr!.warmed(scene, (build) =>
      withWorld(f.t, f.rel, () => warmVessel(build)),
    );
    vr!.firsts.begin();
  }
  if (!wornBuilt || shaders.coming) return false;
  if (waitsReady() && !drawnOnce(f)) return false;
  wornBuilt = false;
  return true;
}
let wornBuilt = false;
/** A world come to in the middle of a flight, once for real: a little in each picture. */
function drawnOnce(f: Frame) {
  const { shadow } = sun;
  const due = shadow.needsUpdate;
  shadow.needsUpdate = false; // (its map would be drawn with a part of what throws it)
  let all = true;
  withWorld(f.t, f.rel, () => (all = vr!.drawnOnce(scene)));
  shadow.needsUpdate = due;
  return all;
}
/** The ship's shaders are there, and after another level was chosen those of the effects. */
export function flatReady(f: Frame) {
  if (shaders.busy || screenComes()) return false;
  const asks: (() => void)[] = waitsReady() ? [] : [askVessel];
  if (waitsReady() && cabinMissing()) asks.push(warmCabin);
  asks.push(...worldAsks(f.t, f.rel, () => sky.render()));
  if (relook) {
    effects ??= takeEffects();
    asks.unshift(() => effects!.draw(() => sky.ask()));
  }
  if (!shaders.ready(lookBuilt, ...asks) || shaders.failed) return false;
  relook = false;
  if (sizeWaits) {
    takeSize();
    menu.setInfo(gfxInfo(renderer));
  }
  effects?.release();
  effects = null;
  return true;
}
