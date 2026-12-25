/**
 * The shadow of those outside, on the ship and on the ground. In the sun's own shadow map (app/frameShips.ts) a person
 * beside a big ship is a few texels, and high up there is no such map at all. So they have a small one of their own, round
 * whoever is nearest to the camera, with nothing in it but people: cheap to draw, and read only by what lies inside it.
 */
import * as THREE from "three/webgpu";
import { Fn, If, float } from "three/tsl";
import { Q } from "../quality";

type Node = any;
interface Frame {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
}
/** What of three's shadow node is used here (its types leave most of it out). */
interface Shadow {
  shadowMap: THREE.RenderTarget;
  renderShadow(frame: Frame): void;
  setupShadowFilter(builder: unknown, of: object): Node;
  setup(builder: { material: THREE.Material }): Node;
}
const ShadowNode = THREE.ShadowNode as unknown as new (
  light: THREE.Light,
) => Shadow;

/** m each way from the middle of the box. */
const HALF = 5;
const BODY = 1.3; // m: how far somebody reaches from their middle
/** Those in the box now. */
let inBox: THREE.Object3D[] = [];
const own = new THREE.DirectionalLight();
own.castShadow = true;
own.shadow.normalBias = 0.012;
own.shadow.radius = 2.5;
own.shadow.intensity = 0;
own.shadow.autoUpdate = false;
Object.assign(own.shadow.camera, {
  left: -HALF,
  right: HALF,
  top: HALF,
  bottom: -HALF,
  near: 0.1,
});
/** A scene with the people alone, who stay where they are in the real one. */
const stage = new THREE.Scene();
stage.matrixWorldAutoUpdate = false;

const without = new WeakSet<THREE.Material>();
/** No shadow of theirs on this: water hardly shows one, and the sea has no room for another texture (16 in all). */
export function noCrewShadow<M extends THREE.Material>(m: M): M {
  without.add(m);
  return m;
}
class CrewShadow extends ShadowNode {
  setup(builder: { material: THREE.Material }): Node {
    return without.has(builder.material) ? float(1) : super.setup(builder);
  }
  renderShadow({ renderer, scene }: Frame) {
    const { shadow } = own;
    (
      shadow as unknown as { updateMatrices(l: THREE.Light): void }
    ).updateMatrices(own);
    this.shadowMap.setSize(shadow.mapSize.width, shadow.mapSize.height);
    stage.children = inBox;
    stage.overrideMaterial = scene.overrideMaterial;
    renderer.render(stage, shadow.camera);
  }
  setupShadowFilter(builder: unknown, of: { shadowCoord: Node }): Node {
    const c = of.shadowCoord;
    return Fn(() => {
      const lit = float(1).toVar();
      If(
        c.x
          .sub(0.5)
          .abs()
          .lessThan(0.5)
          .and(c.y.sub(0.5).abs().lessThan(0.5))
          .and(c.z.lessThan(1)),
        () => {
          lit.assign(super.setupShadowFilter(builder, of));
        },
      );
      return lit;
    })();
  }
}
/** The sun's own map, without those who have the sharp one: the blurred edge of the coarse one would show round it. */
class ShipShadow extends ShadowNode {
  renderShadow(frame: Frame) {
    const off: THREE.Object3D[] = [];
    for (const g of inBox)
      g.traverse((o) => {
        if (!o.castShadow) return;
        o.castShadow = false;
        off.push(o);
      });
    super.renderShadow(frame);
    for (const o of off) o.castShadow = true;
  }
}

/** Once, as the sun is made. */
export function crewShadows(sun: THREE.DirectionalLight) {
  // (Its size from the start: a map made anew while what reads it is being drawn is an error.)
  own.shadow.mapSize.setScalar(Q().crewShadow);
  (sun.shadow as unknown as { shadowNode: Node }).shadowNode = (
    new ShipShadow(sun) as Node
  ).mul(new CrewShadow(own));
}

/** Both maps stay as they are while something else is drawn with the same sun. */
export function keepShadows(sun: THREE.DirectionalLight, draw: () => void) {
  const all = [sun.shadow, own.shadow];
  const was = all.map((s) => [s.autoUpdate, s.needsUpdate]);
  for (const s of all) s.autoUpdate = s.needsUpdate = false;
  draw();
  all.forEach((s, i) => {
    s.needsUpdate ||= was[i][1];
    s.autoUpdate = was[i][0];
  });
}

const mid = new THREE.Vector3();
const spot = new THREE.Vector3();
/** people: those outside, nearest to the camera first; reach: m down-sun as far as there is anything their shadow can fall on. */
export function crewShadowFrame(
  people: THREE.Object3D[],
  sunDir: THREE.Vector3,
  reach: number,
  strength: number,
) {
  const { shadow } = own;
  const size = Q().crewShadow;
  const on = people.length > 0 && strength > 0;
  shadow.intensity = on ? strength : 0;
  shadow.autoUpdate = on;
  inBox = [];
  if (!on) return;
  if (shadow.mapSize.x !== size) shadow.mapSize.set(size, size);
  mid.copy(people[0].position);
  inBox = people.filter(
    (g) => spot.copy(g.position).sub(mid).length() < HALF - 2 * BODY,
  );
  own.target.position.copy(mid);
  own.position.copy(mid).addScaledVector(sunDir, HALF);
  own.updateMatrixWorld();
  own.target.updateMatrixWorld();
  shadow.camera.far = 2 * HALF + reach;
  shadow.bias = -0.012 / shadow.camera.far; // (in depth, so that it stays 12 mm)
  shadow.camera.updateProjectionMatrix();
}
