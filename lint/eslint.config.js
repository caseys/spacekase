// The presets of ESLint and typescript-eslint, as they come. The layout is Prettier's, with its defaults (.prettierrc).
// A rule is set here only where the preset can't hold in this code, with why.
import { existsSync } from "node:fs";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import ts from "typescript-eslint";

// { left, ...rest } is how a field is left out; an underscore is TypeScript's own mark for unused.
const unused = [
  "error",
  {
    ignoreRestSiblings: true,
    argsIgnorePattern: "^_",
    varsIgnorePattern: "^_",
  },
];

export default defineConfig(
  globalIgnores([
    "**/dist/",
    "**/.wrangler/",
    ".claude/",
    ".ksp/",
    ".shots/", // sessions' own scratch for pictures, which git ignores too
    "app/game/",
    "app/src-tauri/gen/",
    "app/src-tauri/target/",
    "public/basis/",
    "server/env.d.ts",
  ]),
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    extends: [
      ts.configs.recommendedTypeChecked,
      ts.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        project: ["lint", "server", "server/load", "proto/online"]
          .map((d) => `${d}/tsconfig.json`)
          .filter((f) => existsSync(`${import.meta.dirname}/../${f}`)),
        tsconfigRootDir: import.meta.dirname + "/..",
      },
    },
    rules: {
      // three.js types its shader nodes as any, and so is most of what is built from them.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-redundant-type-constituents": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      // Hooks that a mod or a test may leave empty are all over.
      "@typescript-eslint/no-empty-function": "off",
      // An async function without await turns a throw into a rejection, which its callers count on.
      "@typescript-eslint/require-await": "off",
      // || is meant for an empty name, a zero and a false. For objects ?? is still asked for.
      "@typescript-eslint/prefer-nullish-coalescing": [
        "error",
        { ignorePrimitives: true },
      ],
      "@typescript-eslint/no-unused-vars": unused,
      // A file of entries adds its types to `Values` and `News` by `interface Values extends ValuesOf<…> {}` (src/gate/types.ts).
      "@typescript-eslint/no-empty-object-type": [
        "error",
        { allowInterfaces: "with-single-extends" },
      ],
      // An object of getters has a `this` of its own, so the flight behind it goes by f.
      "@typescript-eslint/no-this-alias": ["error", { allowedNames: ["f"] }],
      // node:test's test() and describe() hand back a promise that the runner itself waits for.
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafeCalls: [
            {
              from: "package",
              name: ["test", "describe", "it", "suite"],
              package: "node:test",
            },
          ],
        },
      ],
    },
  },
  {
    // The game is released without src/online, src/school and src/story: it knows of them through src/app/online.ts, school.ts and story.ts alone.
    files: ["src/**/*.ts", "plugins/**/*.ts"],
    ignores: ["src/online/**", "src/school/**", "src/story/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "(^|/)(online|school|server|story)/" }] },
      ],
    },
  },
  {
    // Measuring scripts that reach into private fields; they are not type-checked.
    files: ["test/fly/**"],
    rules: { "@typescript-eslint/ban-ts-comment": "off" },
  },
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: { globals: globals.node },
    rules: { "no-unused-vars": unused },
  },
  {
    files: ["deploy/worker.js"],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    // They run in a page.
    files: ["app/page/*.js"],
    languageOptions: { globals: globals.browser },
  },
  {
    // Those with underscores are put in by the build (vite.config.ts).
    files: ["src/offline/sw.js"],
    languageOptions: {
      globals: {
        ...globals.serviceworker,
        __PAGES__: "readonly",
        __NEED__: "readonly",
        __MORE__: "readonly",
        __PACKS__: "readonly",
        __SPEAKS__: "readonly",
      },
    },
  },
);
