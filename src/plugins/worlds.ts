import { addWorlds, type Added } from "../sim/added";
import { numberOf } from "../sim/worldNumber";
import { keepPicture, MOST_PICTURES } from "../terrain/pictures";
import { comes, NotCome } from "../waiting";
import { CACHE, keyOf } from "./cache";
import { hosted } from "./choices";
import { heightsOf, readHeights } from "./heightPng";
import { hostedData, installed, isHosted, pluginFiles } from "./manifests";

const built = import.meta.glob<string>("/plugins/*/worlds/*.png", {
  eager: true,
  query: "?url",
  import: "default",
});
/** A mod's height picture: built in, kept in the browser, or from its site. (Not by install.ts, which loads bodies.ts.) keep: puts back what the browser had dropped. */
async function bytes(
  mod: string,
  file: string,
  stop: AbortSignal,
): Promise<{ all: ArrayBuffer; keep?: () => Promise<unknown> }> {
  if (!isHosted(mod)) {
    const url = built[`/plugins/${mod}/${file}`];
    if (!url) throw new Error(`there is no ${file}`);
    return { all: await (await fetch(url)).arrayBuffer() };
  }
  const h = hosted[mod];
  if (!h.files.includes(file)) throw new Error(`there is no ${file}`);
  const key = keyOf(mod, h, file);
  const cache = await caches.open(CACHE).catch(() => undefined);
  const kept = await cache?.match(key).catch(() => undefined);
  if (kept) return { all: await kept.arrayBuffer() };
  if (!h.url) throw new Error("the browser has dropped it: add the mod again");
  const r = await comes(new URL(file, h.url).href, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    stop,
  }).catch((e: unknown) => {
    throw new Error(
      e instanceof NotCome && e.kind === "refused"
        ? `its site has no ${file}`
        : `Couldn't get ${file}`,
      { cause: e },
    );
  });
  const all = await r.body.arrayBuffer();
  return { all, keep: async () => cache?.put(key, new Response(all)) };
}
/** Fetched side by side, but unpacked one by one: each may take 70 MB while it is read. No more are kept than all worlds together may have. */
async function withPictures(
  files: { mod: string; world: Added }[],
  stop: AbortSignal,
) {
  const got = files.map(({ mod, world }) => {
    const p = heightsOf(world.file);
    const data = p && bytes(mod, `worlds/${p.name}`, stop);
    data?.catch(() => {
      /* said below */
    });
    return { world, p, data };
  });
  const out: Added[] = [];
  let held = 0;
  for (const { world, p, data } of got) {
    if (!p || !data) {
      out.push(world);
      continue;
    }
    try {
      if (held >= MOST_PICTURES)
        throw new Error("there are too many in all your mods together");
      const { all, keep } = await data;
      const pic = await readHeights(all, p.widest);
      held += pic.data.byteLength;
      keepPicture(numberOf(world.id), pic);
      out.push({ ...world, wide: pic.w });
      void keep?.().catch(() => {
        /* kept next time, if there is room */
      });
    } catch (e) {
      const wrong = `its height picture can't be used: ${(e as Error).message}`;
      out.push({ ...world, wrong });
    }
  }
  return out;
}

/** The worlds of the mods that are on, for boot.ts: before anything that loads sim/bodies.ts, which nothing here may. */
export async function bringWorlds(stop: AbortSignal) {
  const files = pluginFiles({
    ...import.meta.glob("/plugins/*/worlds/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("worlds"),
  });
  addWorlds(
    await withPictures(
      files.map((f) => ({
        mod: f.plugin,
        world: {
          id: f.id,
          mod: installed.get(f.plugin)!.name,
          file: f.value,
        },
      })),
      stop,
    ),
  );
}
