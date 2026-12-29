# Recording the fireball

`src/render/fire/*.webp` are recorded with [Fire Pro](https://github.com/dgreenheck/threejs-fire-pro) (MIT), which needs WebGPU. Copy this folder out of the repository, put a clone of Fire Pro (`npm ci --ignore-scripts`) in `../dl/firepro` beside it, make `out/`, and run its `vite` with `vite.config.mjs`. In the page's console:

```js
const O = {
  radius: 0.5,
  charge: { flame: 0.1, heat: 3.5, smoke: 0.2, fuel: 0.45 },
  outwardSpeed: 9,
  variation: { period: 0.35, strength: 0.8 },
};
const rnd = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const r = rnd(42),
  bursts = [{ at: [0, 0, 0], o: O }];
for (let i = 0; i < 5; i++) {
  const z = 2 * r() - 1,
    f = 6.283 * r(),
    q = Math.sqrt(1 - z * z),
    d = 0.6 * (0.6 + 0.4 * r());
  bursts.push({
    at: [d * q * Math.cos(f), d * z * 0.8, d * q * Math.sin(f)],
    t: r() * 0.05,
    o: { ...O, radius: 0.5 * (0.5 + 0.5 * r()) },
  });
}
await bake({
  name: "final",
  cell: 256,
  grid: 8,
  seconds: 1.6,
  view: 6.3,
  v0: 2.2,
  tau: 0.36,
  up: 0.05,
  rise: 0.38,
  ease: 1.35,
  bursts,
  sim: {
    voxelSize: 0.06,
    flame: { lifespan: 0.7, cooling: 1.5, smokeRate: 14, expansionRate: 5 },
    motion: { buoyancy: 2.5, damping: 0.6, vorticity: 1.2 },
    fuel: { enabled: true, ignitionHeat: 0.4, burnRate: 8 },
    smoke: { density: 8 },
  },
});
```

`node encode.mjs` packs `out/final.f32` into `out/atlas.ppm`; then `cwebp -q 86 -m 6` at 2048 and 1024 pixels. `REC` in `src/render/fireball.ts` has to match `seconds`, `ease`, `v0`, `view`, `tau` and `rise`.
