/* global window, document */
import * as THREE from "three/webgpu";
import { FireSimulation } from "firepro";
import preset from "./preset.json";
const log = (s) => (document.getElementById("l").textContent = s);
const renderer = new THREE.WebGPURenderer({ antialias: false });
renderer.toneMapping = THREE.NoToneMapping;
renderer.setPixelRatio(1);
renderer.setSize(256, 256);
await renderer.init();
/** Raw frames: RGB light over black (linear) and what shows of a white wall behind. */
window.bake = async (o = {}) => {
  const {
    cell = 256,
    grid = 8,
    seconds = 1.6,
    name = "fireball",
    view = 7,
    up = 0.6,
    ease = 1.5,
    sim: over = {},
    bursts,
    forces,
  } = o;
  const cfg = structuredClone(preset.simulation);
  for (const k in over)
    cfg[k] = typeof over[k] === "object" ? { ...cfg[k], ...over[k] } : over[k];
  cfg.grid.ground = o.ground ?? false;
  cfg.lighting.illuminateScene = false;
  cfg.rendering.halfResolution = false;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0);
  const cam = new THREE.PerspectiveCamera(20, 1, 0.1, 100);
  const dist = view / 2 / Math.tan((10 * Math.PI) / 180);
  cam.position.set(0, up + 0, dist);
  cam.lookAt(0, up, 0);
  cam.updateMatrixWorld();
  const sim = new FireSimulation(cfg);
  scene.add(sim);
  const ex = (bursts ?? [{ at: [0, 0, 0] }]).map((b) => {
    const e = sim.addExplosion({ ...preset.emitters[0].burst, ...b.o });
    e.object.position.fromArray(b.at);
    return [e, b.t ?? 0];
  });
  for (const f of forces ?? preset.forces.map((f) => f.options))
    sim.addForce(f);
  await sim.initialize(renderer);
  const rt = new THREE.RenderTarget(cell, cell, {
    type: THREE.FloatType,
    depthBuffer: true,
  });
  const n = grid * grid,
    steps = Math.round(seconds * 60);
  const want = Array.from({ length: n }, (_, i) =>
    Math.max(1, Math.round(1 + (steps - 1) * (i / (n - 1)) ** ease)),
  );
  const W = cell * grid;
  const out = new Float32Array(W * W * 4);
  let s = 0,
    peak = 0;
  /** The picture grows with the fire: how wide it is and how high its middle at t. */
  const v0 = o.v0 ?? 2,
    tau = o.tau ?? 0.22,
    rise = o.rise ?? 0;
  const frame = (t) => {
    const v = v0 + (view - v0) * (1 - Math.exp(-t / tau));
    const h = up + rise * t * t;
    cam.position.set(0, h, v / 2 / Math.tan((10 * Math.PI) / 180));
    cam.lookAt(0, h, 0);
    cam.updateMatrixWorld();
  };
  const shot = async () => {
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    return new Float32Array(
      await renderer.readRenderTargetPixelsAsync(rt, 0, 0, cell, cell),
    );
  };
  for (let i = 0; i < n; i++) {
    while (s < want[i]) {
      for (const e of ex)
        if (e[1] >= 0 && s / 60 >= e[1]) {
          e[0].trigger();
          e[1] = -1;
        }
      sim.update(1 / 60);
      s++;
      await renderer.backend.device.queue.onSubmittedWorkDone();
    }
    frame(s / 60);
    scene.background.setRGB(0, 0, 0);
    const b = await shot();
    scene.background.setRGB(1, 1, 1);
    const w = await shot();
    const stride = Math.round(b.length / cell / 4);
    for (let y = 0; y < cell; y++)
      for (let x = 0; x < cell; x++) {
        const k = (y * stride + x) * 4,
          d =
            (((i / grid) | 0) * cell + y) * W * 4 + ((i % grid) * cell + x) * 4;
        for (let c = 0; c < 3; c++) {
          out[d + c] = b[k + c];
          peak = Math.max(peak, b[k + c]);
        }
        out[d + 3] = 1 - Math.min(1, Math.max(0, w[k + 1] - b[k + 1]));
      }
    log(
      `${name} ${i + 1}/${n} step ${s} peak ${peak.toFixed(2)} vox ${JSON.stringify(sim.stats)}`,
    );
  }
  await fetch(`/save?n=${name}.f32`, { method: "POST", body: out.buffer });
  const cv = document.getElementById("a");
  cv.width = cv.height = W;
  cv.style.width = "900px";
  const g = cv.getContext("2d");
  const im = g.createImageData(W, W);
  for (let i = 0; i < W * W; i++) {
    const bg = 0.35;
    for (let c = 0; c < 3; c++) {
      const v = out[i * 4 + c] + bg * (1 - out[i * 4 + 3]);
      im.data[i * 4 + c] = 255 * Math.pow(v / (1 + v * 0.6), 1 / 2.2);
    }
    im.data[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  await fetch(`/save?n=${name}.png`, {
    method: "POST",
    body: await new Promise((r) => cv.toBlob(r, "image/png")),
  });
  const st = { ...sim.stats };
  sim.dispose();
  rt.dispose();
  return { peak, stats: st };
};
log("ready");
