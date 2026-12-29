/** The answer to a request of IndexedDB. */
export const got = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error ?? new Error("not read"));
  });
/** A transaction has gone through: until then nothing of it is sure to be kept. */
export const done = (t: IDBTransaction) =>
  new Promise<void>((ok, no) => {
    t.oncomplete = () => ok();
    t.onabort = t.onerror = () => no(t.error ?? new Error("not saved"));
  });
