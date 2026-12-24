/**
 * The beaming tunnel: where one waits, beaming in or out, while there is no ship to show one in. On a flat screen one
 * sees one's own astronaut floating in it; in a headset one is in it oneself. It fades through black, both ways.
 */
import { register } from "./presence";
import * as THREE from "three/webgpu";
import { crewMember, roster } from "../crew/roster";
import { CrewModel } from "../render/crewModel";
import { buildTunnel } from "../render/tunnel";
import { loadScreen, renderer, vr } from "./ctx";

/** s for a fade, in or out; ms it stays at least, once seen; ms after which it goes whatever has happened. */
const FADE = 0.4;
const LEAST = 1200;
const MOST = 40_000;

interface Shown {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  tube: ReturnType<typeof buildTunnel>;
  figure: THREE.Group;
  model: CrewModel | null;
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

function build(who?: string): Shown {
  const scene = new THREE.Scene();
  const tube = buildTunnel();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(1, 2, 3);
  const rim = new THREE.DirectionalLight(0x66aaff, 3);
  rim.position.set(-2, 0.5, -3);
  const figure = new THREE.Group();
  figure.position.z = -3.4;
  const c = (who ? crewMember(who) : undefined) ?? roster()[0];
  const model = c ? new CrewModel(c, true) : null;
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
  style.textContent =
    "body.tunnel > :not(canvas, dialog, .tunnel-veil) { opacity: 0 !important; pointer-events: none !important }";
  veil.appendChild(style);
  document.body.appendChild(veil);
  const now = performance.now();
  return {
    scene,
    camera: new THREE.PerspectiveCamera(55, 1, 0.05, 100),
    tube,
    figure,
    model,
    veil,
    want: true,
    k: 0,
    asked: now,
    seen: Infinity,
    last: now,
  };
}

/** who: whose astronaut is in it. then: once it is gone again. */
export function showTunnel(
  want: boolean,
  o: { who?: string; then?: () => void } = {},
) {
  if (!want) {
    if (on) Object.assign(on, { want: false, then: o.then });
    else o.then?.();
    return;
  }
  register({ name: "tunnel", is: () => !!on, leave: () => showTunnel(false) });
  on ??= build(o.who);
  Object.assign(on, { want: true, asked: performance.now(), then: undefined });
}

/** Nothing is in the tunnel's place any more: the world is drawn again. */
function uncover() {
  document.body.classList.remove("tunnel");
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
  draw(s, dt, now / 1000, headset);
}

function draw(s: Shown, dt: number, t: number, headset: boolean) {
  s.tube.time.value = t % 1000;
  s.tube.bright.value = headset ? 2 * s.k - 1 : 1;
  // (in a headset the scene is the room's own: the tube is about a standing head, and nobody else is in it)
  s.tube.mesh.position.y = headset ? 1.6 : 0;
  s.figure.visible = !headset;
  if (vr) vr.instead = headset ? s.scene : null;
  if (headset) return; // (the headset's next picture is of it)
  s.model?.pose(dt, { move: "air", speed: 0, mood: "wow" });
  s.figure.rotation.set(
    Math.sin(t * 0.7) * 0.15,
    t * 0.6,
    Math.sin(t * 0.45) * 0.2,
  );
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
  s.tube.mesh.geometry.dispose();
  s.tube.mesh.material.dispose();
  s.then?.();
}
