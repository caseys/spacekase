import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
const F = resolve(import.meta.dirname, "../dl/firepro");
export default {
  root: import.meta.dirname,
  server: {
    host: "127.0.0.1",
    port: 5290,
    strictPort: true,
    hmr: false,
    fs: { strict: true, allow: [import.meta.dirname, F] },
  },
  resolve: {
    alias: [
      {
        find: /^three$/,
        replacement: F + "/node_modules/three/build/three.webgpu.js",
      },
      {
        find: "three/webgpu",
        replacement: F + "/node_modules/three/build/three.webgpu.js",
      },
      {
        find: "three/tsl",
        replacement: F + "/node_modules/three/build/three.tsl.js",
      },
      {
        find: "three/addons",
        replacement: F + "/node_modules/three/examples/jsm",
      },
      { find: "firepro", replacement: F + "/src/index.ts" },
    ],
  },
  plugins: [
    {
      name: "save",
      configureServer(s) {
        s.middlewares.use("/save", (q, r) => {
          const n = new URL(q.url, "http://x").searchParams
            .get("n")
            .replace(/[^\w.-]/g, "");
          const b = [];
          q.on("data", (d) => b.push(d));
          q.on("end", () => {
            writeFileSync(
              resolve(import.meta.dirname, "out", n),
              Buffer.concat(b),
            );
            r.end("ok");
          });
        });
      },
    },
  ],
};
