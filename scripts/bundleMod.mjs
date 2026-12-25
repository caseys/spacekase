/**
 * bundleMod.mjs: a mod of ours written as typed modules, made the one plain script a wall takes.
 *
 * `…/main.ts?mod` is answered with that script as a string (src/plugins/manifests.ts). Not minified, so that the lines of an
 * error can be read. For vite.config.ts and test/vite.config.ts.
 */
import { build } from "vite";

export const bundleMod = () => ({
  name: "bundle-mod",
  enforce: /** @type {const} */ ("pre"),
  async load(id) {
    const [entry, query] = id.split("?");
    if (query !== "mod") return null;
    const r = await build({
      configFile: false,
      logLevel: "silent",
      publicDir: false,
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: ["iife"], name: "mod" },
      },
    });
    const [out] = (Array.isArray(r) ? r[0] : r).output;
    for (const f of out.moduleIds) this.addWatchFile(f);
    return `export default ${JSON.stringify(out.code)};`;
  },
});
