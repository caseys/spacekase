/**
 * The rows of the worlds kept in this browser, on the title and in the menu. The title shows them before the game is there:
 * nothing of the game is imported here. What a row does that needs it (a file written or read, a new
 * world, the mods a world counts on) waits for it, and says so (needGame).
 */
import { online } from "../app/online";
import { game as theGame, needGame } from "../title/front";
import type { Shelf } from "../world/shelf";
import type { Contents, World } from "../world/store";
import {
  LEVEL_NAME,
  ask,
  askName,
  askWorld,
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
    save(): Promise<unknown>;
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
/** A file of the computer's, chosen by the player: asked for in the press itself, which is all a browser allows. */
const pickFile = () =>
  new Promise<File | null>((ok) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = ".json,.sfs,application/json";
    i.onchange = () => ok(i.files?.[0] ?? null);
    i.oncancel = () => ok(null);
    i.click();
  });

/** The rows of those kept in this browser, and what stands under them. */
export async function shelfRows(
  db: Shelf,
  again: () => void,
  here: Here,
): Promise<[Row[], Parameters<typeof inlineList>[2]]> {
  const open = (w: World) => +(w.id === here.id);
  const all = (await db.list()).sort(
    (a, b) => open(b) - open(a) || b.saved - a.saved,
  );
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
    // (how many mods a world counts on is the game's to say: none said before it is there)
    const mods = theGame?.modCount(loaded ? theGame.modSet() : w.mods);
    const note = online?.kept.note(w.id);
    return {
      id: w.id,
      title: loaded ? loaded.world.name : w.name,
      on,
      sub:
        // (one from an older game has no level: Standard)
        (w.level in LEVEL_NAME && w.level !== "standard"
          ? `${LEVEL_NAME[w.level]} · `
          : "") + (loaded ? theGame!.openNow() : dayOf(w.saved)),
      // (the first words of the note are enough on the row)
      warn: loaded ? undefined : mods?.gone || note?.split(":")[0],
      note: [mods?.on, note].filter(Boolean).join(" · "),
      open: on ? undefined : () => void here.pick(w),
      acts: [
        {
          label: "Rename",
          act: async () => {
            // (with the game: the account, which may keep it too, is only told by that)
            if (!(await needGame())) return again();
            const n = await askName("Rename the world", w.name, "Rename");
            if (n) {
              if (loaded) {
                loaded.world.name = n;
                await loaded.save();
              } else await db.change(w.id, { name: n });
              const c = loaded ? loaded.contents() : await theGame?.load(w.id);
              if (c) online?.kept.changed(c);
            }
            again();
          },
        },
        {
          label: "Export",
          file: true,
          act: async () => {
            const g = await needGame();
            if (!g) return;
            await loaded?.note();
            await g.exportWorld(w.id, w.name, loaded?.contents());
          },
        },
        {
          label: "Delete",
          apart: true,
          off: loaded ? "Open another world first" : undefined,
          act: async () => {
            // (with the game: an account that keeps it too would bring it back, and nothing else knows of the account)
            if (!(await needGame())) return again();
            if (
              (await ask(
                `Delete ${w.name}?`,
                `The world and every ship in it are gone for good${online?.kept.goneToo(w.id) ?? ""}. This can't be undone.`,
                ["Delete", "Cancel"],
                { player: true },
              )) === 0
            ) {
              if (await openElsewhere(w.id)) {
                await ask(
                  `${w.name} is open in another tab`,
                  "Close it there first, then delete it.",
                  ["OK"],
                  { player: true },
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
          const g = n && (await needGame());
          if (!g) return again();
          await here.pick(await g.makeWorld(n));
        },
      },
      {
        label: "Import from KSP",
        file: true,
        act: async () => {
          const f = await pickFile();
          const g = f && (await needGame());
          if (g) await g.importWorld(f);
          again();
        },
      },
      ...(online?.kept.foot(again) ?? []),
    ],
  ];
}
