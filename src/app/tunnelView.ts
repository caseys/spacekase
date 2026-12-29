/**
 * The beaming tunnel: where one waits, beaming in or out, while there is no ship to show one in. On a flat screen one
 * sees one's own astronaut floating in it; in a headset one is in it oneself. It fades through black, both ways.
 * A flight that waits for its line is here too, with what one is flying before one, in a headset as well.
 */
import { register } from "./presence";
import * as THREE from "three/webgpu";
import { crewMember, roster } from "../crew/roster";
import { CrewModel } from "../render/crewModel";
import { buildTunnel } from "../render/tunnel";
import { loadScreen, renderer, vr } from "./ctx";
import { shipModel } from "../ui/shipPreview";
import { freeObjects } from "../render/free";
import { attachedAt, type Compiled } from "../vessel/craft";

/** s for a fade, in or out; ms it stays at least, once seen; ms after which it goes whatever has happened. */
const FADE = 0.4;
const LEAST = 1200;
const MOST = 40_000;
/** m: a ship's longest side in it. */
const SHIP = 2;

/** The ship flown, as it is now: stages gone and parts torn off are not shown. */
interface Flown {
  craft: Compiled;
  stage: number;
  lost: readonly number[];
}

interface Shown {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  tube: ReturnType<typeof buildTunnel>;
  figure: THREE.Group;
  model: CrewModel | null;
  ship: THREE.Object3D | null;
  /** A flight waits here: the cards show over it, and in a headset what one flies floats before one. */
  waits: boolean;
  veil: HTMLElement;
  want: boolean;
  /** 0: not there. Up to half, the world goes black; from there, the tunnel comes out of it. */
  k: number;
  asked: number;
  seen: number;
  last: number;
  then?: () => void;
}
let on: Shown | null = null;

/** The ship made small, its middle where the astronaut's would be. */
function model3({ craft, stage, lost }: Flown) {
  const { model } = shipModel(
    craft,
    (seg, i) =>
      attachedAt(craft, seg, stage) && (i === undefined || !lost.includes(i)),
  );
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  model.position.sub(box.getCenter(new THREE.Vector3()));
  const at = new THREE.Group().add(model);
  at.scale.setScalar(SHIP / Math.max(size.x, size.y, size.z, 0.1));
  return at;
}

function build(who?: string, flown?: Flown): Shown {
  const scene = new THREE.Scene();
  const tube = buildTunnel();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(1, 2, 3);
  const rim = new THREE.DirectionalLight(0x66aaff, 3);
  rim.position.set(-2, 0.5, -3);
  const figure = new THREE.Group();
  figure.position.z = -3.4;
  const c = (who ? crewMember(who) : undefined) ?? roster()[0];
  const ship = flown ? model3(flown) : null;
  if (ship) figure.add(ship);
  const model = c && !ship ? new CrewModel(c, true) : null;
  if (model) {
    // (turned about its middle, not its soles)
    model.group.position.y = -0.7 * model.who.size;
    figure.add(model.group);
  }
  scene.add(
    tube.mesh,
    figure,
    sun,
    rim,
    new THREE.HemisphereLight(0x99bbff, 0x442266, 1.5),
  );
  const veil = document.createElement("div");
  veil.className = "tunnel-veil";
  veil.style.cssText =
    "position:fixed;inset:0;z-index:95;background:#000;opacity:0;pointer-events:none";
  const style = document.createElement("style");
  // (all of the page but the picture, the loading screen too)
  // (the menu and its buttons work while a flight waits, and its card is read there: hidden by visibility, which a
  // button inside can take back, as it can't opacity)
  style.textContent = `
    body.tunnel:not(.tunnel-waits) > :not(canvas, dialog, .tunnel-veil) { opacity: 0 !important; pointer-events: none !important }
    body.tunnel.tunnel-waits > :not(:where(canvas, dialog, .tunnel-veil, #menu, #topNews)),
    body.tunnel.tunnel-waits > :not(:where(canvas, dialog, .tunnel-veil, #menu, #topNews)) * { visibility: hidden !important; pointer-events: none !important }
    body.tunnel.tunnel-waits :is(.lc-menu, .lc-menu *, .m-menu, .m-menu *) { visibility: visible !important; pointer-events: auto !important }`;
  veil.appendChild(style);
  document.body.appendChild(veil);
  const now = performance.now();
  return {
    scene,
    camera: new THREE.PerspectiveCamera(55, 1, 0.05, 100),
    tube,
    figure,
    model,
    ship,
    waits: false,
    veil,
    want: true,
    k: 0,
    asked: now,
    seen: Infinity,
    last: now,
  };
}

/** who: whose astronaut is in it. ship: the ship, instead. waits: see Shown. then: once it is gone again. */
export function showTunnel(
  want: boolean,
  o: { who?: string; ship?: Flown; waits?: boolean; then?: () => void } = {},
) {
  if (!want) {
    if (on) Object.assign(on, { want: false, then: o.then });
    else o.then?.();
    return;
  }
  register({ name: "tunnel", is: () => !!on, leave: () => showTunnel(false) });
  on ??= build(o.who, o.ship);
  Object.assign(on, {
    want: true,
    waits: !!o.waits,
    asked: performance.now(),
    then: undefined,
  });
}

/** Nothing is in the tunnel's place any more: the world is drawn again. */
function uncover() {
  document.body.classList.remove("tunnel", "tunnel-waits");
  if (vr) vr.instead = null;
  dispatchEvent(new Event("focus")); // (a view that rests is drawn again)
}

/** After each frame: over whatever that drew. */
export function tunnelFrame() {
  const s = on;
  if (!s) return;
  const now = performance.now();
  const dt = Math.min(0.2, (now - s.last) / 1000);
  s.last = now;
  const hold =
    now - s.asked < MOST &&
    (s.want ||
      now - s.seen < LEAST ||
      loadScreen.style.visibility === "visible");
  s.k = Math.min(1, Math.max(0, s.k + (hold ? dt : -dt) / FADE));
  const headset = !!vr?.on;
  s.veil.style.opacity = headset ? "0" : String(1 - Math.abs(2 * s.k - 1));
  if (s.k < 0.5) {
    if (document.body.classList.contains("tunnel")) uncover();
    if (s.k === 0 && !hold) close(s);
    return;
  }
  s.seen = Math.min(s.seen, now);
  document.body.classList.add("tunnel");
  document.body.classList.toggle("tunnel-waits", s.waits);
  draw(s, dt, now / 1000, headset);
}

function draw(s: Shown, dt: number, t: number, headset: boolean) {
  s.tube.time.value = t % 1000;
  s.tube.bright.value = headset ? 2 * s.k - 1 : 1;
  // (in a headset the scene is the room's own: the tube is about a standing head, and nobody else is in it)
  s.tube.mesh.position.y = headset ? 1.6 : 0;
  s.figure.visible = !headset || s.waits;
  s.figure.position.y = headset ? 1.6 : 0;
  if (vr) vr.instead = headset ? s.scene : null;
  s.model?.pose(dt, { move: "air", speed: 0, mood: "wow" });
  s.figure.rotation.set(
    Math.sin(t * 0.7) * 0.15,
    t * 0.6,
    Math.sin(t * 0.45) * 0.2,
  );
  if (headset) return; // (the headset's next picture is of it)
  const { width, height } = renderer.domElement;
  if (s.camera.aspect !== width / height) {
    s.camera.aspect = width / height;
    s.camera.updateProjectionMatrix();
  }
  // (its own light, not the exposure the world was last seen with)
  const exposure = renderer.toneMappingExposure;
  renderer.toneMappingExposure = 1;
  renderer.render(s.scene, s.camera);
  renderer.toneMappingExposure = exposure;
}

function close(s: Shown) {
  on = null;
  s.veil.remove();
  s.model?.dispose();
  if (s.ship) freeObjects(s.ship);
  s.tube.mesh.geometry.dispose();
  s.tube.mesh.material.dispose();
  s.then?.();
}
