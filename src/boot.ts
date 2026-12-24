import { keepOffline } from "./offline/keep";
import { lostMods, openKept } from "./plugins/kept";
import { first } from "./app/first";
import { openDesigns } from "./editor/kept";

/** The game's way in. Which parts there are is settled as its files load, so the mods the player added are read first. */
await first?.start();
const shared = !!first?.opensShared();
await Promise.all([openKept(first?.runsCode ?? true, shared), openDesigns()]);
// The shared world has the game's own worlds only. (Come back from logging in, it is the one that opens.) First of all: what comes below may load bodies.ts.
if (!shared) await (await import("./plugins/worlds")).bringWorlds();
if (lostMods().some((m) => m.url)) {
  const { fetchLost } = await import("./plugins/install");
  if (await fetchLost()) {
    location.reload(); // which mods there are was settled by then
    await new Promise(() => {});
  }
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
void keepOffline(); // last: it doesn't compete with the game for the connection
