import { readdirSync } from "node:fs";
import { defineConfig } from "vite";

// The simulation, bundled for node: the tests need no browser. Those there are: online.test.ts goes with src/online.
export default defineConfig({
  publicDir: false,
  build: {
    ssr: true,
    rollupOptions: {
      input: readdirSync("test")
        .filter((f) => f.endsWith(".test.ts"))
        .map((f) => `test/${f}`),
    },
    outDir: "node_modules/.test",
    emptyOutDir: true,
  },
  logLevel: "error",
});
