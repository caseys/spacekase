import * as THREE from "three/webgpu";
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

/** How far ahead of where one stands in the room its far wall is, m. */
export const WALL = 1.8;
/**
 * The room one is in while there is no place of the game's to be in: for the title, loading and flight school, whose
 * boards are on its far wall. Plain and unlit, so that no shader of the game's changes for it. Its origin is on the floor
 * under whoever came in, ahead −Z.
 */
export function plainRoom() {
  const [wide, high, back] = [5, 3, 2.2];
  const box = new THREE.BoxGeometry(wide, high, WALL + back);
  box.translate(0, high / 2, (back - WALL) / 2);
  const flat = (color: number) =>
    new THREE.MeshBasicMaterial({
      color,
      side: THREE.BackSide,
      toneMapped: false,
    });
  const side = flat(0x171e2a);
  // (right, left, ceiling, floor, behind, ahead)
  return new THREE.Mesh(box, [
    side,
    side,
    flat(0x0d1119),
    flat(0x252a33),
    side,
    flat(0x202a3b),
  ]);
}
