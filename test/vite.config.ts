import { readdirSync } from "node:fs";
import { defineConfig } from "vite";
import { bundleMod } from "../scripts/bundleMod.mjs";

// The simulation, bundled for node: the tests need no browser. Those there are: online.test.ts goes with src/online.
export default defineConfig({
  publicDir: false,
  plugins: [bundleMod()],
  build: {
    ssr: true,
    rollupOptions: {
      input: readdirSync("test")
        .filter((f) => f.endsWith(".test.ts"))
        .map((f) => `test/${f}`),
    },
    outDir: "node_modules/.test", // (test/run.sh gives each checkout its own)
    emptyOutDir: true,
  },
  logLevel: "error",
});
