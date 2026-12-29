/**
 * Where the time goes while shaders are built for a headset, for the log: there are no tools to look with in there. What
 * three.js takes to work them out, the graphics chip to build them, and how long neither had anything to do; and whether the
 * texts are those of the visit before, as only then the browser may have kept what it made of them. (Goes by three.js 0.187's
 * inside, as vrWarm.ts does, which says when it works and when it rests.)
 */
import type * as THREE from "three/webgpu";
import { programs } from "./ahead";
import { vrStep } from "./vrLog";

/** three.js works a shader out in these. */
type Phase = "setup" | "analyze" | "generate";
interface Builder {
  prebuild(): void;
  setBuildStage(stage: Phase | null): void;
  buildUpdateNodes(): void;
}
/** The texts of the visit before, as short sums, by the first digits of each. */
const LAST = "spacerace.vrTexts";
const lastVisit = (() => {
  try {
    const all = JSON.parse(localStorage.getItem(LAST) ?? "null") as {
      texts: string[];
    } | null;
    return all && new Set(all.texts);
  } catch {
    return null;
  }
})();

const s = (ms: number) => (ms / 1000).toFixed(1);

export class ShaderCost {
  private readonly n = {
    setup: 0,
    analyze: 0,
    generate: 0,
    /** Shaders worked out, and those of them in a picture, which waited for it. */
    worked: 0,
    held: 0,
    /** ms with nothing to do: till the next picture, and till the chip is done with some. */
    picture: 0,
    chip: 0,
    pictures: 0,
    page: 0,
    chars: 0,
    texts: 0,
  };
  private phase: Phase | null = null;
  private paused: Phase | null = null;
  private since = 0;
  private rested = 0;
  private why: "picture" | "chip" = "chip";
  /** Builds under way: the page's frames are counted as long. */
  private open = 0;
  private counting = false;
  private readonly seen = new Set<string>();
  private sums: Promise<void>[] = [];
  /** held: what three.js works out now is for the picture that is being drawn. */
  constructor(renderer: THREE.WebGPURenderer, held: () => boolean) {
    const { _nodes: nodes } = renderer as unknown as {
      _nodes: { _createNodeBuilder(...a: unknown[]): Builder };
    };
    const { n } = this;
    const make = nodes._createNodeBuilder.bind(nodes);
    nodes._createNodeBuilder = (...a) => {
      const b = make(...a);
      n.worked++;
      n.held += +held();
      const prebuild = b.prebuild.bind(b);
      const stage = b.setBuildStage.bind(b);
      const last = b.buildUpdateNodes.bind(b);
      b.prebuild = () => {
        this.to("setup");
        prebuild();
      };
      b.setBuildStage = (x) => {
        this.to(x ?? "generate"); // (none: the pieces are put together)
        stage(x);
      };
      b.buildUpdateNodes = () => {
        last();
        this.to(null);
      };
      return b;
    };
    programs.asked = (vertex, fragment) => {
      n.texts++;
      n.chars += vertex.length + fragment.length;
      this.sums.push(this.sum(`${vertex}\n${fragment}`));
    };
  }
  private to(phase: Phase | null) {
    if (phase === this.phase) return;
    const now = performance.now();
    if (this.phase) this.n[this.phase] += now - this.since;
    this.phase = phase;
    this.since = now;
  }
  private async sum(text: string) {
    try {
      // (not worked out on the page's own thread)
      const all = await crypto.subtle.digest(
        "SHA-1",
        new TextEncoder().encode(text),
      );
      this.seen.add(new DataView(all).getUint32(0).toString(36));
    } catch {
      /* no such thing on a page that isn't safe */
    }
  }
  private idled() {
    if (this.rested) this.n[this.why] += performance.now() - this.rested;
    this.rested = 0;
  }
  /** three.js goes on. */
  works() {
    this.idled();
    this.to(this.paused);
    this.paused = null;
  }
  /** It stops for now: for the chip, if it doesn't say that it waits for a picture. */
  rests() {
    this.paused = this.phase;
    this.to(null);
    this.rested = performance.now();
    this.why = "chip";
  }
  waits() {
    if (this.rested) this.why = "picture";
  }
  picture() {
    this.n.pictures++;
  }
  /** A build begins; what is given back tells what it took so far, and is to be told when it is over. */
  begin() {
    if (!this.open) this.rested = 0; // (nothing was going on)
    const from = this.now();
    this.open++;
    this.count();
    let over = false;
    return {
      /** Shaders built since. */
      built: () => programs.built - from.p.built,
      say: () => this.say(from),
      over: () => {
        if (!over) this.open--;
        over = true;
      },
    };
  }
  /** Pictures from now on: what they had built for them there and then. */
  held() {
    const from = this.now();
    return () => {
      const { n, p } = this.now();
      return `${p.held - from.p.held} shaders built in them, ${n.held - from.n.held} worked out`;
    };
  }
  private now() {
    const { built, again, held, took, longest, asking } = programs;
    return {
      at: performance.now(),
      n: { ...this.n },
      p: { built, again, held, took, longest, asking },
    };
  }
  private count() {
    if (this.counting) return;
    this.counting = true;
    const next = () => {
      this.n.page++;
      if (this.open) requestAnimationFrame(next);
      else this.counting = false;
    };
    requestAnimationFrame(next);
  }
  private say(from: ReturnType<ShaderCost["now"]>) {
    this.idled();
    const now = this.now();
    const d = (k: keyof typeof this.n) => now.n[k] - from.n[k];
    const p = (k: keyof typeof now.p) => now.p[k] - from.p[k];
    const all = d("setup") + d("analyze") + d("generate");
    vrStep(
      "shader work",
      `three.js ${s(all)} s for ${d("worked")} (setup ${s(d("setup"))}, analysis ${s(d("analyze"))}, text ${s(d("generate"))}); chip ${p("built")} built, ${s(p("took"))} s from asked to seen ready in all, longest of the visit ${s(now.p.longest)}, page blocked asking ${s(p("asking"))} s, side by side ${programs.parallel ? "yes" : "no"}`,
    );
    const secs = Math.max(0.001, (now.at - from.at) / 1000);
    vrStep(
      "shader waits",
      `${s(d("picture"))} s for the next picture, ${s(d("chip"))} s for the chip; page ${(d("page") / secs).toFixed(0)} frames a second, headset ${(d("pictures") / secs).toFixed(0)} pictures`,
    );
    void this.texts(d("texts"), d("chars"), p("again"));
  }
  /** (The sums are worked out aside, and may be some moments in coming.) */
  private async texts(n: number, chars: number, again: number) {
    await Promise.all(this.sums.splice(0));
    const all = [...this.seen].sort();
    const same = all.filter((x) => lastVisit?.has(x)).length;
    let hash = 0;
    for (const c of all.join()) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    vrStep(
      "shader texts",
      `${n} new, ${(chars / 1e6).toFixed(1)}M characters, ${again} from those kept; ${all.length} this visit (${hash.toString(36)}), ${lastVisit ? `${same} of them as last visit's ${lastVisit.size}` : "none known of the last visit"}`,
    );
    try {
      localStorage.setItem(
        LAST,
        JSON.stringify({ n: all.length, hash: hash.toString(36), texts: all }),
      );
    } catch {
      /* private mode, or full */
    }
  }
}
