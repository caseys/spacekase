import * as THREE from "three/webgpu";
import {
  cameraPosition,
  dot,
  float,
  mix,
  normalWorld,
  positionWorld,
  smoothstep,
  vec3,
} from "three/tsl";
import game from "../../game.json";
import { FONT } from "./vrPanel";

/** The game's name over the title's board, in the page's colors, w m wide: blue-white, its second half amber. */
export function bigName(w: number) {
  const c = document.createElement("canvas");
  const [W, H] = [2048, 340];
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const [one, two] = game.title.map((t) => t.toUpperCase());
  const name = one + two;
  g.font = `800 300px ${FONT}`;
  g.font = `800 ${Math.min(300, (300 * (W - 60)) / g.measureText(name).width)}px ${FONT}`;
  g.textBaseline = "middle";
  g.shadowColor = "rgba(90,150,255,.55)";
  g.shadowBlur = 28;
  let x = (W - g.measureText(name).width) / 2;
  for (const [text, a, b] of [
    [one, "#f4f8ff", "#8fb7ea"],
    [two, "#ffcf8a", "#e8913a"],
  ]) {
    const f = g.createLinearGradient(0, H * 0.15, 0, H * 0.85);
    f.addColorStop(0, a);
    f.addColorStop(1, b);
    g.fillStyle = f;
    g.fillText(text, x, H / 2);
    x += g.measureText(text).width;
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(w, (w * H) / W),
    new THREE.MeshBasicMaterial({ map, transparent: true, toneMapped: false }),
  );
}

/** Home from orbit, under the player's feet and up to the horizon ahead, its air lit along the edge. */
export function homeBelow() {
  const m = new THREE.MeshBasicNodeMaterial();
  m.toneMapped = false;
  const edge = float(1).sub(
    dot(normalWorld, cameraPosition.sub(positionWorld).normalize()).abs(),
  );
  m.colorNode = mix(vec3(0.008, 0.035, 0.065), vec3(0.02, 0.12, 0.2), edge)
    .add(vec3(0.1, 0.35, 0.8).mul(edge.pow(5)))
    .add(
      vec3(0.9, 0.95, 1)
        .mul(smoothstep(0.93, 1, edge))
        .mul(0.35),
    );
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(30, 96, 64), m);
  // (its edge a little under level, all the way round)
  mesh.position.set(0, -31.5, 0);
  return mesh;
}
