import { inWorld, optionOn } from "./manifests";

/**
 * Events, for one side of the game (parts, sim or ui): emit() calls every plugin listening; nothing comes back.
 * What a mod wants the game to do is a value (p.set, src/gate/page.ts), never a function the game calls and waits for.
 * A plugin that throws is switched off.
 */
type EventFn<I, C> = (info: I, ctx: C) => void;

/** What a plugin's setup function is given. */
export interface PluginApi<E, C, M = Record<string, any>> {
  /** This mod's id, from its plugin.json. */
  readonly id: string;
  /** Is this one of the plugin's switches (`options` in plugin.json) on? They change only when the game reloads. */
  option(id: string): boolean;
  /** Run fn whenever this happens. Returns a function that stops it (API 2). */
  on<K extends keyof E>(event: K, fn: EventFn<E[K], C>): Undo;
  /** Receive ctx.send(name, data) from this plugin's other half (sim.ts ↔ ui.ts). Returns a function that stops it (API 2). */
  onMessage<N extends keyof M & string>(
    name: N,
    fn: (data: M[N], ctx: C) => void,
  ): Undo;
}
/** Takes back what a hook did: stops listening, removes the panel, command or reading. Calling it twice does nothing. */
export type Undo = () => void;
interface Entry {
  plugin: string;
  fn: (...a: any[]) => any;
}

export class Registry<E, C> {
  private events = new Map<keyof E, Entry[]>();
  private messages = new Map<string, Entry[]>();
  private off = new Set<string>();
  private ctxs = new Map<string, C>();

  constructor(
    private makeCtx: (plugin: string) => C,
    private onFail: (plugin: string, where: string, err: unknown) => void,
    /** Events that also reach a plugin with no place in this world (inWorld), just now. */
    private anyway: (event: string) => boolean = () => false,
    /** Whether a plugin is in a place it runs in (`runs`), for this news. */
    private here: (plugin: string, event: string) => boolean = () => true,
  ) {}

  load(plugin: string, setup: (p: PluginApi<E, C>) => void) {
    const add = <K>(m: Map<K, Entry[]>, k: K, fn: Entry["fn"]): Undo => {
      const e = { plugin, fn };
      const l = m.get(k);
      if (l) l.push(e);
      else m.set(k, [e]);
      return () => {
        const now = m.get(k);
        const i = now?.indexOf(e) ?? -1;
        if (i < 0) return;
        now!.splice(i, 1);
        if (!now!.length) m.delete(k);
      };
    };
    try {
      setup({
        id: plugin,
        option: (o) => optionOn(plugin, o),
        on: (k, fn) => add(this.events, k, fn),
        onMessage: (name, fn) => add(this.messages, `${plugin}/${name}`, fn),
      });
    } catch (e) {
      this.fail(plugin, "setup", e);
    }
  }

  emit<K extends keyof E>(name: K, info: E[K]) {
    this.run(this.events.get(name), String(name), info);
  }
  deliver(plugin: string, name: string, data: unknown) {
    this.run(this.messages.get(`${plugin}/${name}`), `message ${name}`, data);
  }
  private run(list: Entry[] | undefined, where: string, arg: unknown) {
    // A copy: a handler may undo itself, or another, as it runs.
    for (const h of [...(list ?? [])]) {
      if (this.off.has(h.plugin)) continue;
      if (!inWorld(h.plugin) && !this.anyway(where)) continue;
      if (!this.here(h.plugin, where)) continue;
      try {
        h.fn(arg, this.ctx(h.plugin));
      } catch (e) {
        this.fail(h.plugin, where, e);
      }
    }
  }

  /** Run something a plugin handed over, outside its hook. False: it threw, or is off. */
  attempt(plugin: string, where: string, run: () => void): boolean {
    if (this.off.has(plugin) || !inWorld(plugin)) return false;
    try {
      run();
      return true;
    } catch (e) {
      this.fail(plugin, where, e);
      return false;
    }
  }
  isOff(plugin: string) {
    return this.off.has(plugin);
  }
  /** Switch a plugin off until the next launch. */
  disable(plugin: string) {
    this.off.add(plugin);
  }
  /** A new flight: give switched-off plugins another chance. */
  enableAll() {
    this.off.clear();
  }
  fail(plugin: string, where: string, err: unknown) {
    if (this.off.has(plugin)) return;
    this.off.add(plugin);
    console.error(
      `Plugin "${plugin}" failed in ${where} and is off until the next launch.`,
      err,
    );
    this.onFail(plugin, where, err);
  }
  ctx(plugin: string) {
    let c = this.ctxs.get(plugin);
    if (!c) this.ctxs.set(plugin, (c = this.makeCtx(plugin)));
    return c;
  }
}

export const isNum = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v);
