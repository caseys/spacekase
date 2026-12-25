import type { HostItem, ModItem } from "./wire";

/**
 * The thin layer a walled mod gets. It is sent as text, in front of the mod's code, into the worker's blob
 * (frame.ts: `"(" + layer + ")(info)"`), so it must use nothing from outside this function.
 * The mod's code runs after it as a classic script with `p` and `ctx` in scope. Nothing here is evaluated from text.
 */
export function layer(info: { id: string; can: string[] }): void {
  type Answer = Extract<HostItem, { kind: "answer" }>;
  const g = self as unknown as {
    postMessage(m: unknown): void;
    onmessage: ((e: { data: unknown }) => void) | null;
    p: unknown;
    ctx: unknown;
  };
  const post = (m: unknown) => g.postMessage(m);
  let out: ModItem[] = [];
  let timer = 0;
  // One batch a frame: the first thing said starts a 16 ms wait, and everything said by then goes together.
  const send = (item: ModItem) => {
    out.push(item);
    if (!timer)
      timer = setTimeout(() => {
        timer = 0;
        const items = out;
        out = [];
        post({ type: "batch", items });
      }, 16);
  };
  const waiting = new Map<number, (a: Answer) => void>();
  const hearing = new Map<string, Set<(info: unknown) => void>>();
  let next = 0;
  /** Something of the mod's threw: told to its maker, and the mod goes on. `doing`: what it was handling. */
  const fail = (why: unknown, doing: string) =>
    post({
      type: "fail",
      why: String((why as Error)?.message ?? why),
      stack: (why as Error)?.stack,
      doing,
    });
  const each = (
    fns: Iterable<(x: unknown) => void>,
    x: unknown,
    on: string,
  ) => {
    for (const fn of fns)
      try {
        fn(x);
      } catch (err) {
        fail(err, on); // (one that throws doesn't stop the others)
      }
  };
  (self as unknown as EventTarget).addEventListener(
    "unhandledrejection",
    (e) => {
      e.preventDefault();
      fail((e as PromiseRejectionEvent).reason, "a promise");
    },
  );

  const ctx = {
    id: info.id,
    can: info.can,
    commands: {
      /** Ask the game to run a command; resolves with its answer (`ok`, `say`, `data`), or the refusal. */
      run: (command: string, args?: unknown) =>
        new Promise<Answer>((ok) => {
          const id = ++next;
          waiting.set(id, ok);
          send({ kind: "ask", id, command, args });
        }),
    },
  };
  const p = {
    /** Hold a value in the game; `null` takes it back. */
    set: (value: string, is: unknown) => send({ kind: "set", value, is }),
    /** Hear news; returns a function that stops listening. */
    on: (news: string, fn: (info: unknown) => void) => {
      let set = hearing.get(news);
      if (!set) hearing.set(news, (set = new Set()));
      // (figures come by themselves)
      if (!set.size && news !== "figures")
        send({ kind: "listen", news, on: true });
      set.add(fn);
      return () => {
        if (set.delete(fn) && !set.size && news !== "figures")
          send({ kind: "listen", news, on: false });
      };
    },
  };
  // The questions it is asked before an action, by the gate's name.
  const asked = new Map<string, (args: unknown) => unknown>();
  // A mod's own commands, and what it does when it is told it ends.
  const own = new Map<string, (args: unknown) => unknown>();
  const ends = new Set<() => void>();
  const ended: (() => void)[] = [];
  Object.assign(p, {
    /** Define a command of the mod's own. */
    define: (
      name: string,
      opts: { description?: string; input?: unknown; readOnly?: boolean },
      fn: (args: unknown) => unknown,
    ) => {
      own.set(name, fn);
      send({ kind: "define", name, ...opts });
    },
    undefine: (name: string) => {
      if (own.delete(name)) send({ kind: "undefine", name });
    },
    /** Be asked before an action (the gate's name, `before_launch`); gives back how to stop. */
    before: (name: string, fn: (args: unknown) => unknown) => {
      asked.set(name, fn);
      send({ kind: "before", name, on: true });
      return () => {
        if (asked.get(name) !== fn) return;
        asked.delete(name);
        send({ kind: "before", name, on: false });
      };
    },
    /** Hear that the mod is to stop. */
    onEnd: (fn: () => void) => {
      ends.add(fn);
      return () => void ends.delete(fn);
    },
    /** The same, but after the mod's own. */
    onEnded: (fn: () => void) => void ended.push(fn),
  });
  g.p = p;
  g.ctx = ctx;

  g.onmessage = (e) => {
    const m = e.data as
      | { type: "ping"; n: number }
      | { type: "end" }
      | { type: "batch"; items: HostItem[] };
    if (m.type === "ping") return post({ type: "pong", n: m.n });
    if (m.type === "end") {
      for (const fn of [...ends, ...ended])
        try {
          fn();
        } catch (err) {
          fail(err, "end");
        }
      // What it said in these is sent now, not in a frame.
      clearTimeout(timer);
      timer = 0;
      if (out.length) post({ type: "batch", items: out });
      out = [];
      return;
    }
    for (const it of m.items)
      try {
        if (it.kind === "answer") {
          const w = waiting.get(it.id);
          waiting.delete(it.id);
          w?.(it);
        } else if (it.kind === "figures") {
          each(hearing.get("figures") ?? [], it.is, "figures");
        } else if (it.kind === "asked") {
          // Nothing given back, or a mod that fails, is go: the verdict is empty.
          const fn = asked.get(it.name);
          const verdict = (v?: unknown) => {
            const a = (v && typeof v === "object" ? v : {}) as {
              refuse?: unknown;
              change?: unknown;
            };
            send({
              kind: "verdict",
              id: it.id,
              refuse: typeof a.refuse === "string" ? a.refuse : undefined,
              change: a.change,
            });
          };
          if (!fn) verdict();
          else
            void Promise.resolve()
              .then(() => fn(it.args))
              .then(verdict, (err) => {
                verdict();
                fail(err, it.name);
              });
        } else if (it.kind === "call") {
          const fn = own.get(it.name);
          const reply = (ok: boolean, say?: string) =>
            send({ kind: "reply", id: it.id, ok, say });
          if (!fn) reply(false, `The mod has no command "${it.name}"`);
          else
            void Promise.resolve()
              .then(() => fn(it.args))
              .then(
                (v) =>
                  reply(
                    true,
                    v === undefined || v === null
                      ? ""
                      : typeof v === "string"
                        ? v
                        : JSON.stringify(v),
                  ),
                (err) => reply(false, String((err as Error)?.message ?? err)),
              );
        } else if (it.news === "gate.limit")
          // What the gate refused or left out: for the mod's maker, in the console.
          console.warn(
            `[${info.id}] ${String((it.info as { say?: string })?.say)}`,
          );
        else each(hearing.get(it.news) ?? [], it.info, it.news);
      } catch (err) {
        fail(err, it.kind);
      }
  };
}
