import { got } from "../idb";
import { modList, modSet } from "../app/worldMods";
import { added, choose as switchMods } from "../plugins/choices";
import { flightsIn, gameOf } from "../ksp/savedGame";
import { fromCraftFile } from "../ksp/craftFile";
import { worldFromSave, worldsGone, type Flight } from "../ksp/saveWorld";
import { bodyName, isBody } from "../ksp/worlds/names";
import { idleRunner } from "../app/idleRun";
import { compile } from "../vessel/craft";
import { BrowserStore, type Contents } from "../world/store";
import { missingMods, onlyThere } from "./shipMods";
import { ask, button, dialog, el } from "./worlds";

/** Past this many, the player says which ships come. */
const MANY = 25;

/** Tick the ships to bring, all ticked to begin with. null: cancelled. */
const choose = (all: Flight[]) =>
  new Promise<Flight[] | null>((ok) => {
    const on = new Set(all);
    let done = false;
    const { box, close } = dialog("Which ships?", () => {
      if (!done) ok(null);
    });
    const list = el("div", "ksp-list ksp-ships");
    const go = button(
      "",
      () => {
        done = true;
        close();
        ok(all.filter((f) => on.has(f)));
      },
      "primary",
    );
    const count = () => {
      go.textContent = `Make a world with ${on.size}`;
      go.disabled = !on.size;
    };
    for (const f of all) {
      const label = el("label", "ksp-part");
      const tick = el("input", "") as HTMLInputElement;
      Object.assign(tick, { type: "checkbox", checked: true });
      tick.onchange = () => {
        if (tick.checked) on.add(f);
        else on.delete(f);
        count();
      };
      label.append(tick, el("span", "", f.name));
      list.append(label);
    }
    count();
    const acts = el("div", "wd-acts");
    acts.append(button("Cancel", close), go);
    box.append(list, acts);
  });

/** The mods whose parts these ships lack, or that they are at a world of: the player may add them, or go on without. Resolves when they are done. */
async function lacking(pick: Pick) {
  const { flights } = pick;
  const worlds = worldsGone(flights);
  const gone = new Set(worlds.map(bodyName));
  for (const f of flights)
    try {
      for (const g of fromCraftFile(f.craft).gone) gone.add(g);
    } catch {
      /* it is told of later */
    }
  if (!gone.size) return;
  await new Promise<void>((ok) => {
    let stop: (() => void) | undefined;
    const { box, close } = dialog(
      worlds.length ? "Parts and worlds from mods" : "Parts from mods",
      () => {
        stop?.();
        ok();
      },
    );
    const from = el("div", "wd-mods");
    const acts = el("div", "wd-acts");
    acts.append(button("Go on without", close));
    if (worlds.length)
      box.append(
        el(
          "div",
          "wd-text",
          `There are ships at ${worlds.join(", ")}. Without the mod they are left out.`,
        ),
      );
    box.append(from, acts);
    const came = (id: string, fresh: boolean) => {
      switchMods({ [id]: true });
      // A planet pack is for this world alone: others would find new planets in their sky.
      if (!fresh || !added()[id]?.files.some((f) => f.startsWith("worlds/")))
        return;
      pick.only = [...(pick.only ?? []), id];
      void keepPick(pick).catch(() => {});
    };
    void missingMods([...gone], from, acts, close, { then: { came } }).then(
      (s) => {
        stop = s;
        // No mod we know of has them: say which parts they are, rather than an empty box.
        if (!from.childElementCount) {
          const names = [...worlds, ...[...gone].filter((g) => !isBody(g))];
          from.append(
            el(
              "div",
              "wd-text",
              `No mod found for: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}.`,
            ),
          );
        }
      },
    );
  });
}

/** The choice waits in the browser's database while the player settles the mods, so a reload doesn't lose it. */
const WAITING = "spacerace.kspPick";
interface Pick {
  name: string;
  flights: Flight[];
  /** Mods that came for it alone. */ only?: string[];
}
async function pickStore(): Promise<IDBObjectStore> {
  const rq = indexedDB.open(WAITING, 1);
  rq.onupgradeneeded = () => rq.result.createObjectStore("pick");
  const db = await got(rq);
  return db.transaction("pick", "readwrite").objectStore("pick");
}
async function keepPick(p: Pick | null) {
  const st = await pickStore();
  if (p) {
    await got(st.put(p, "pick"));
    localStorage.setItem(WAITING, "1");
  } else {
    await got(st.delete("pick"));
    localStorage.removeItem(WAITING);
  }
}

/** What each ship uses and makes left to itself, worked out as for one that has just come apart from another: a battery that nobody watches drains and fills by it. */
async function setLoads({ world, vessels, designs }: Contents) {
  const run = idleRunner(() => ({ sites: world.sites, level: world.level }));
  const crafts = new Map(designs.map((d) => [d.hash, d.craft]));
  for (const v of vessels) {
    const craft = crafts.get(v.design);
    if (!craft || !v.state.power) continue;
    try {
      const { save } = await run({
        craft: compile(craft),
        save: v.state,
        settle: true,
      });
      if (save?.power) v.state.power = save.power;
    } catch {
      break; // no such worker here: each finds out when it is flown
    }
  }
  run.renew();
}

/** Make the world, save it, and tell the player where it is. */
async function finish({ name, flights, only = [] }: Pick) {
  const { contents, notes } = worldFromSave(name, flights);
  await setLoads(contents);
  contents.world.plugins = modList();
  if (only.length) {
    contents.world.mods = modSet();
    for (const id of only) onlyThere(id, true);
  }
  const db = await BrowserStore.open();
  await db.save({
    world: contents.world,
    put: contents.vessels,
    designs: contents.designs,
  });
  await keepPick(null);
  const set = notes.length ? `\n\nNot as it was:\n${notes.join("\n")}` : "";
  await ask(
    `${name} is a world`,
    `${contents.vessels.length} ship${contents.vessels.length === 1 ? "" : "s"}, in orbit or standing on the ground. It is under Worlds.${set}`,
    ["OK"],
    { player: true },
  );
}

/** Boot: a world from a save was begun and the page went away before it was made: make it now. */
export async function resumeWorldFromSave() {
  if (!localStorage.getItem(WAITING)) return;
  const st = await pickStore();
  const p = (await got(st.get("pick"))) as Pick | undefined;
  if (!p) return void localStorage.removeItem(WAITING);
  await finish(p);
}

/** A new world of one's own from the ships of a KSP saved game, those in orbit; the rest are told of. */
export async function makeWorldFromSave(file: File, path: string) {
  const text = await file.text();
  let flights = [...flightsIn(text)].filter((f) => f.craft);
  if (flights.length > MANY) {
    const some = await choose(flights);
    if (!some) return;
    flights = some;
  }
  const name = gameOf(path) || "KSP game";
  const pick: Pick = { name, flights };
  await keepPick(pick).catch(() => {});
  await lacking(pick);
  await finish(pick);
}

/** A saved game was chosen: 0 its ships to the builder, 1 a world of them, -1 nothing. */
export const askSave = (name: string) =>
  ask(
    name,
    "Bring its ships into the builder, or make a world from it?",
    ["Ships to builder", "Make a world", "Cancel"],
    { player: true },
  ).then((i) => (i === 2 ? -1 : i));
