// Runs one of the flights here without a browser, from the project's folder: node test/fly/run.mjs many
import { mkdirSync } from "node:fs";
import { createServer } from "vite";
globalThis.location ??= {
  search: "",
  hash: "",
  href: "http://x/",
  origin: "http://x",
  pathname: "/",
  hostname: "x",
};
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.addEventListener ??= () => {};
globalThis.self ??= globalThis;
globalThis.window ??= globalThis;
const ctx2d = () =>
  new Proxy(function () {}, {
    get: (t, k) =>
      k === "canvas"
        ? {}
        : k === "getImageData"
          ? () => ({ data: new Uint8ClampedArray(4) })
          : k === "measureText"
            ? () => ({ width: 1 })
            : ctx2d(),
    set: () => true,
    apply: () => ctx2d(),
  });
globalThis.document ??= {
  createElement: () => ({
    getContext: () => ctx2d(),
    style: {},
    width: 1,
    height: 1,
  }),
  body: { classList: { contains: () => false } },
  documentElement: { style: {} },
};
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const root = process.cwd();
mkdirSync("node_modules/.fly", { recursive: true });
const s = await createServer({
  root,
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
  cacheDir: `node_modules/.fly/vite${process.pid}`,
  logLevel: "error",
  // A mod that is packed for its wall (vite.config.ts): nothing here runs one.
  plugins: [
    {
      name: "no-mods",
      enforce: "pre",
      load: (id) => (/\?mod\b/.test(id) ? "export default ''" : undefined),
    },
  ],
});
try {
  const m = await s.ssrLoadModule(`/test/fly/${process.argv[2]}.ts`);
  await m.main(s);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await s.close();
  process.exit(process.exitCode ?? 0);
}
