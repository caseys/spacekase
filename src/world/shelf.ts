/**
 * shelf.ts: the worlds kept in this browser, as a list: their names, and what is done to one without reading it. It is
 * what the title needs of them, so it knows nothing of what a world holds; reading and saving one is BrowserStore
 * (store.ts), which is this and more. Nothing here may import the game.
 */
import { done, got } from "../idb";
import type { World } from "./store";

/** All that is kept of one world: its keys begin with the world's id. */
export const of = (id: string) => IDBKeyRange.bound([id], [id, []]);

export class Shelf {
  protected constructor(protected readonly db: IDBDatabase) {}
  static async open(): Promise<Shelf> {
    return new Shelf(await Shelf.db("spacerace"));
  }
  /** The database of that name, made if it isn't there. */
  protected static async db(name: string): Promise<IDBDatabase> {
    const rq = indexedDB.open(name, 1);
    rq.onupgradeneeded = () => {
      for (const s of ["worlds", "vessels", "designs"])
        rq.result.createObjectStore(s);
    };
    const db = await got(rq);
    db.onversionchange = () => db.close(); // a newer version of the game in another tab
    return db;
  }
  /** As they were written: one from an older game may lack what a newer one has (store.ts, whole). */
  async list() {
    return (await got(
      this.db.transaction("worlds").objectStore("worlds").getAll(),
    )) as World[];
  }
  /** Its name or its mods, changed in the row as it is now, not as it was when the list was drawn: another tab may have played it since. */
  async change(id: string, what: Pick<Partial<World>, "name" | "mods">) {
    const t = this.db.transaction("worlds", "readwrite");
    const o = t.objectStore("worlds");
    const w = (await got(o.get(id))) as World | undefined;
    if (w) o.put({ ...w, ...what }, id);
    await done(t);
  }
  async remove(id: string) {
    const t = this.db.transaction(
      ["worlds", "vessels", "designs"],
      "readwrite",
    );
    t.objectStore("worlds").delete(id);
    t.objectStore("vessels").delete(of(id));
    t.objectStore("designs").delete(of(id));
    await done(t);
  }
}
