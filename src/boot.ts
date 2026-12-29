import { keepOffline } from "./offline/keep";
import { lostMods, openKept } from "./plugins/kept";
import { first } from "./app/first";
import { openDesigns } from "./editor/kept";
import { gameFailed, holdGranted, startTitle, vrHeld } from "./title/front";
import { ownTitle } from "./ui/firstSplash";
import { awake, came, cover, onCame, QUIET, slow, wentOn } from "./waiting";

holdGranted(); // (first: a headset carried over from the page before is ended if it isn't asked for soon)

if (import.meta.env.DEV) {
  const { watch, watchSlots } = await import("./render/pictures");
  watchSlots();
  if (location.search.includes("pictures")) watch();
}
/**
 * What the player added and saved, waited for with no limit on the whole. After a while the page says so, with the way on.
 * In a headset that line can't be seen: there it goes on by itself once nothing has come for QUIET, and asks nothing.
 */
async function theirs<T>(wait: (stop: AbortSignal) => Promise<T>): Promise<T> {
  const without = new AbortController();
  const goOn = (how: string) => {
    if (without.signal.aborted) return;
    wentOn("mods and designs", how);
    without.abort();
  };
  const done = wait(without.signal);
  // (The page may have been loaded again to take up settings, with the cover already up.)
  const up = document.documentElement.classList.contains("applying");
  let shown = false;
  const off = slow(done, () => {
    shown = true;
    cover.show(true);
    cover.say("Still loading your mods and designs", true);
    cover.offer([["Start without them", () => goOn("by the button")]]);
  });
  const clock = awake(QUIET, () => {
    if (vrHeld()) goOn(`nothing came for ${QUIET / 1000} s`);
    else clock.again();
  });
  const unheard = onCame(clock.again);
  try {
    return await done;
  } finally {
    off();
    clock.off();
    unheard();
    if (shown) {
      cover.offer([]);
      cover.say("Applying settings", true); // (as index.html has it)
      cover.show(up);
    }
  }
}
/**
 * The game's way in. The title first, as far as the page can show it by itself (title/front.ts): the game loads behind it.
 * Which parts there are is settled as its files load, so the mods the player added are read before them.
 */
try {
  await first?.start();
  await startTitle(first?.title ?? ownTitle);
  const shared = !!first?.opensShared();
  const again = await theirs(async (stop) => {
    await Promise.all([
      openKept(first?.runsCode ?? true, shared, stop).then(came),
      openDesigns(stop).then(came),
    ]);
    // The shared world has the game's own worlds only. (Come back from logging in, it is the one that opens.) First of all: what comes below may load bodies.ts.
    if (!shared) await (await import("./plugins/worlds")).bringWorlds(stop);
    if (stop.aborted || !lostMods().some((m) => m.url)) return false;
    const { fetchLost } = await import("./plugins/install");
    return fetchLost(stop);
  });
  if (again) {
    location.reload(); // which mods there are was settled by then
    await new Promise(() => {});
  }
  if (!shared && localStorage.getItem("spacerace.waiting")) {
    // Ships from KSP that waited for the parts of a mod
    const { mendShips } = await import("./editor/mend");
    await Promise.race([
      mendShips(),
      new Promise((_, no) =>
        setTimeout(() => no(new Error("it took too long")), 8000),
      ),
    ]).catch((e: unknown) => console.error("Ships not put together again", e));
  }
  await import("./main");
  if (!shared && localStorage.getItem("spacerace.kspPick"))
    void import("./ui/saveWorld").then((m) => m.resumeWorldFromSave()); // a world from a KSP save the page left half made
} catch (e) {
  gameFailed(e); // (a file that didn't come, or a throw anywhere in its start: the title stays, and says so)
}
void keepOffline(); // last: it doesn't compete with the game for the connection
