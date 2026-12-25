import game from "../../game.json";
import { online } from "../app/online";
import { importWorld } from "./importGame";
import {
  fromWhere,
  lacksOf,
  modList,
  modsOf,
  modSet,
  openNow,
  openNext,
} from "../app/worldMods";
import { added, chosen } from "../plugins/choices";
import { offWhy } from "../plugins/kept";
import { installed, isActive, isHosted } from "../plugins/manifests";
import { modsScreen } from "./mods";
import { getLacks, onlyThere } from "./shipMods";
import {
  newWorld,
  toFile,
  whole,
  type BrowserStore,
  type Contents,
  type World,
} from "../world/store";
import {
  LEVEL_NAME,
  ask,
  askName,
  askWorld,
  download,
  saying,
  type Row,
  type inlineList,
} from "./worlds";

/** Where the list is shown from: with a world open, or on the title before one is. */
export interface Here {
  /** The world that is open, or before one is, the one chosen. */
  id: string | undefined;
  /** Open this one, or before one is open, choose it. */
  pick(w: { id: string; name: string }): unknown;
  /** Set once it is open: what is asked of it rather than of what is stored. */
  open?: {
    world: World;
    /** It, if this is where it is kept and it may not be there yet. */
    unsaved?: World;
    contents(): Contents;
    save(): Promise<void>;
    /** Before it is written out: note where a flight has got to. */
    note(): Promise<void>;
  };
}

/** Another tab has it open: it holds the lock. */
export const openElsewhere = async (id: string) =>
  !!navigator.locks &&
  !(await navigator.locks.request(
    `spacerace.world.${id}`,
    { ifAvailable: true },
    (l) => !!l,
  ));

/**
 * Whether this one is to be opened: it may use mods that aren't here, which can be fetched first. (Those that are off in it come
 * in as the world has them.) The title before there is a world has its mods already: with new ones the page loads again, to it.
 */
export async function mayOpen(
  w: { id: string; name: string },
  shelf: BrowserStore,
): Promise<boolean> {
  const c = await shelf.load(w.id).catch(() => null); // (none: it is only with the account yet)
  if (!c) return true;
  const lacks = lacksOf(c);
  // On in it, and off on this page: opened from a world's own menu, the page loads again anyway.
  const asleep = () =>
    !modsScreen.world &&
    !!modsOf(
      c,
      (id) =>
        (id in added() || installed.has(id)) &&
        !isActive(id) &&
        offWhy(id) === null &&
        (c.world.mods?.[id] ?? chosen()[`only:${id}`]),
    );
  if (!lacks.length && !asleep()) return true;
  const got = !lacks.length
    ? []
    : await getLacks(
        `${w.name} uses mods that aren't here`,
        "What needs them is kept, but can't be used without them.",
        lacks,
        { skip: "Open it anyway", go: "Open it", came: onlyThere },
      );
  if (!got || modsScreen.world || (got === "skip" && !asleep())) return !!got;
  openNext(c.world);
  modsScreen.reload();
  return new Promise(() => {});
}

/** How many mods are on in a world, and how many of those aren't here (none said: nothing known). */
function modCount(set: Record<string, boolean> | undefined) {
  const on = Object.keys(set ?? {}).filter((id) => set![id]);
  const gone = on.filter((id) => !installed.has(id) && !(id in added())).length;
  const mods = (n: number) => `${n} mod${n === 1 ? "" : "s"}`;
  return {
    on: on.length ? `${mods(on.length)} on` : "",
    gone: gone ? `${mods(gone)} missing` : "",
  };
}
/** The day something was played last: Today, Yesterday, Dec 20. */
export function dayOf(ms: number): string {
  const day = new Date(ms);
  const now = new Date();
  const ago = Math.round(
    (new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) /
      86_400_000,
  );
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return day.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(day.getFullYear() !== now.getFullYear() && { year: "numeric" }),
  });
}

/** The rows of those kept in this browser, and what stands under them. */
export async function shelfRows(
  db: BrowserStore,
  again: () => void,
  here: Here,
): Promise<[Row[], Parameters<typeof inlineList>[2]]> {
  const open = (w: World) => +(w.id === here.id);
  const all = (await db.list()).sort(
    (a, b) => open(b) - open(a) || b.saved - a.saved,
  );
  const add = async (c: Contents) => {
    await db.save({ world: c.world, put: c.vessels, designs: c.designs });
  };
  const away =
    online?.kept.away(
      {
        here: (id) =>
          id === here.open?.world.id || all.some((x) => x.id === id),
        chosen: here.id,
        pick: (w) => here.pick(w),
      },
      again,
    ) ?? [];
  const unsaved = here.open?.unsaved;
  if (unsaved && !all.some((w) => w.id === unsaved.id)) all.unshift(unsaved);
  const own = all.map((w): Row => {
    const on = w.id === here.id;
    const loaded = on ? here.open : undefined;
    const mods = modCount(loaded ? modSet() : w.mods);
    const note = online?.kept.note(w.id);
    return {
      title: loaded ? loaded.world.name : w.name,
      on,
      sub:
        (whole(w).level === "standard" ? "" : `${LEVEL_NAME[w.level]} · `) +
        (loaded ? openNow() : dayOf(w.saved)),
      // (the first words of the note are enough on the row)
      warn: loaded ? undefined : mods.gone || note?.split(":")[0],
      note: [mods.on, note].filter(Boolean).join(" · "),
      open: on ? undefined : () => void here.pick(w),
      acts: [
        {
          label: "Rename",
          act: async () => {
            const n = await askName("Rename the world", w.name, "Rename");
            if (n) {
              if (loaded) {
                loaded.world.name = n;
                await loaded.save();
              } else await db.change(w.id, { name: n });
              const c = loaded ? loaded.contents() : await db.load(w.id);
              if (c) online?.kept.changed(c);
            }
            again();
          },
        },
        {
          label: "Export",
          file: true,
          act: async () => {
            await loaded?.note();
            const c = loaded ? loaded.contents() : await db.load(w.id);
            if (c) {
              download(
                `${w.name.replace(/[^\w -]+/g, "").trim() || "world"}.${game.name.toLowerCase()}.json`,
                toFile({ ...c, world: { ...c.world, revert: null } }),
              );
            }
            // (where the others are to be had is in the file)
            const own = c && modsOf(c, (id) => isHosted(id) && !fromWhere(id));
            if (own) {
              await ask(
                "Send the mods too",
                `Ships in this world have parts from ${own}. Anyone you give the world to needs ${own.includes(", ") ? "those mods" : "that mod"} as well: by web address, or from the file that Export writes: right-click or hold the mod under Mods.`,
                ["OK"],
              );
            }
          },
        },
        {
          label: "Delete",
          apart: true,
          off: loaded ? "Open another world first" : undefined,
          act: async () => {
            if (
              (await ask(
                `Delete ${w.name}?`,
                `The world and every ship in it are gone for good${online?.kept.goneToo(w.id) ?? ""}. This can't be undone.`,
                ["Delete", "Cancel"],
              )) === 0
            ) {
              if (await openElsewhere(w.id)) {
                await ask(
                  `${w.name} is open in another tab`,
                  "Close it there first, then delete it.",
                  ["OK"],
                );
              } else if ((await online?.kept.remove(w.id)) ?? true)
                await db.remove(w.id);
            }
            again();
          },
        },
      ],
    };
  });
  return [
    [...own, ...away],
    [
      {
        label: "New sandbox world",
        primary: true,
        act: async () => {
          const n = await askWorld();
          if (!n) return again();
          // Who one is in it, asked before it is made (made and saved at once, it counts as not yet played).
          let crew = {};
          await online?.chooseAstronaut((s) => {
            crew = { first: s.id, names: { [s.id]: s.name } };
          });
          const w = newWorld(n.name, n.level);
          w.crew = { ...w.crew, ...crew };
          w.plugins = modList();
          await add({ world: w, vessels: [], designs: [] });
          await here.pick(w);
        },
      },
      {
        label: "Import from KSP",
        file: true,
        act: async () => {
          await importWorld();
          again();
        },
      },
      ...(online?.kept.foot(again) ?? [saying("Kept on this device only")]),
    ],
  ];
}
