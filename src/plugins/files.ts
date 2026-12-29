import { fileUrl, tidy } from "./install";
import { hosted } from "./choices";
import { hostedData, hostedFiles, isHosted, pluginFiles } from "./manifests";
import { REGISTRY } from "./modRegistry";

/** Plugins' models, images and sounds: how to get each one's URL, for the main thread. Built in, or kept from a web address. */
type Url = () => Promise<string>;
const inBuild = (glob: Record<string, string>): Record<string, Url> =>
  Object.fromEntries(
    Object.entries(glob).map(([path, url]) => [path, async () => url]),
  );
const all = (dir: string, glob: Record<string, string>) =>
  pluginFiles<Url>({
    ...inBuild(glob),
    ...hostedFiles<Url>(dir, (id, file) => () => fileUrl(id, file)),
  });
const byPath = (files: { plugin: string; file: string; value: Url }[]) =>
  new Map(files.map((f) => [`${f.plugin}/${f.file}`, f.value]));
const modelFiles = import.meta.glob<string>("/plugins/*/models/*.glb", {
  eager: true,
  query: "?url",
  import: "default",
});
const models = byPath(all("models", modelFiles));
/** Models of the mods in our registry, on or off: other players' ships may have their parts (plugins/guests.ts). */
const guestModels = new Map(
  Object.entries(modelFiles)
    .map(([path, url]) => ({ path: path.split("/"), url }))
    .filter(({ path }) => REGISTRY.has(path[2]))
    .map(({ path, url }) => [`${path[2]}/${path.at(-1)}`, url]),
);
const images = byPath([
  ...all(
    "paints",
    import.meta.glob<string>("/plugins/*/paints/*.{png,jpg,jpeg,webp}", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ),
  ...all(
    "suits",
    import.meta.glob<string>("/plugins/*/suits/*.{png,jpg,jpeg,webp}", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ).map((f) => ({ ...f, file: `suits/${f.file}` })),
  ...all(
    "worlds",
    import.meta.glob<string>("/plugins/*/worlds/*.{png,jpg,jpeg,webp}", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ).map((f) => ({ ...f, file: `worlds/${f.file}` })),
]);
/** undefined: the plugin has no such file. */
export const pluginModel = (plugin: string, file: string) =>
  models.get(`${plugin}/${file}`)?.() ??
  (guestModels.has(`${plugin}/${file}`)
    ? Promise.resolve(guestModels.get(`${plugin}/${file}`)!)
    : undefined);
/** A paint's image by its name, a suit's by suits/<name>, a world's by worlds/<name>. */
export const pluginImage = (plugin: string, file: string) =>
  images.get(`${plugin}/${file}`)?.();
const songs = byPath(
  all(
    "songs",
    import.meta.glob<string>("/plugins/*/songs/*.{mp3,m4a}", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ),
);
/** Recorded music: fetched when it is played, not ahead like sounds. */
export const pluginSong = (plugin: string, file: string) =>
  songs.get(`${plugin}/${file}`)?.();
const DRESSED = new Set(
  Object.keys(import.meta.glob("/plugins/*/{scenery,decor,gear}/*.json")).map(
    (path) => path.split("/")[2],
  ),
);
/** Are this mod's models fetched only when a part is first shown? Scenery, decorations and what the crew wears need theirs as the game starts. */
export const modelsLater = (plugin: string) =>
  isHosted(plugin)
    ? !hosted[plugin].files.some((f) => /^(scenery|decor|gear)\//.test(f))
    : !DRESSED.has(plugin);
/** Every model file there is: the plugin, and the file's name. */
export const pluginModels = () =>
  [...models.keys()].map((k) => k.split("/") as [string, string]);
/** Sound id (<plugin>.<file name>) → URL. */
export const pluginSounds = new Map(
  all(
    "sounds",
    import.meta.glob<string>("/plugins/*/sounds/*.{mp3,m4a,wav,ogg}", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ).map((f) => [f.id, f.value]),
);
/** The files of a mod added while the game runs (live.ts): its models and sounds. Gives the ids of its sounds. */
export function takeFiles(id: string): string[] {
  const sounds: string[] = [];
  for (const f of hosted[id].files) {
    const [dir, file] = f.split("/");
    const url = () => fileUrl(id, f);
    if (dir === "models") models.set(`${id}/${file}`, url);
    if (dir === "sounds") {
      const s = `${id}.${file.replace(/\.[^.]+$/, "")}`;
      pluginSounds.set(s, url);
      sounds.push(s);
    }
  }
  return sounds;
}
void tidy();

/** Each active mod's air tables: air/<name>.json, each for one body (the gate's physics.ts reads them). */
export const airFiles = () =>
  pluginFiles<unknown>({
    ...import.meta.glob<unknown>("/plugins/*/air/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("air"),
  });
