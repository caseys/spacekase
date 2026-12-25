// Bundles scripts/ksp/survey.ts and bed.ts for node (the converter uses import.meta.glob, so plain tsx can't run it).
// No imports, so it stays out of the converter's way.
export default {
  publicDir: false,
  build: {
    ssr: true,
    rollupOptions: { input: ["scripts/ksp/survey.ts", "scripts/ksp/bed.ts"] },
    outDir: "node_modules/.survey",
    emptyOutDir: true,
  },
  logLevel: "error",
};
