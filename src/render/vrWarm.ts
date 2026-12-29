import type * as THREE from "three/webgpu";
import { type Ahead, breath, nameOf, programs, STUCK } from "./ahead";
import { askShadows } from "./crewShadow";
import { ShaderCost } from "./shaderCost";
import { vrStep } from "./vrLog";
import type { VrSpeed } from "./vrSpeed";

/** ms a picture counts for at most: a page held still, or a headset taken off, is no time in which shaders came. */
const PICTURE = 250;
/** Things whose shadows are asked for at once, and ms after which the page has a turn. */
const SOME = 1;
const SLICE = 8;
/** Pictures between two of three.js's turns, where nobody waits for what it builds. */
const PACE = 3;
/** ms since the last picture after which the page's own frames have to do. */
const NO_PICTURE = 50;
/** So many steps of what follows on something at once, by promises, are still three's. (From a shader taken in to the next thing asked for it takes some eight.) */
const HOPS = 30;
/** Pictures after they go in whose own building is told. (The first is drawn twice, once with all there will ever be.) */
const FIRST = 4;
/** One thing three.js has to build for. */
interface Item {
  object: THREE.Object3D;
  material: THREE.Material;
}
/** In three.js's list, where a thing would be: it goes on once this is opened. (It takes it for something to be computed.) */
class Gate {
  open!: () => void;
  readonly opened = new Promise<void>((ok) => (this.open = ok));
  readonly computeNodes = this;
}
/** What three.js draws into while it works on one thing, and what it goes back to. */
interface Into {
  item: Item | null;
  useFrameBufferTarget: boolean;
  outputRenderTarget: THREE.RenderTarget | null;
  activeCubeFace: number;
  activeMipmapLevel: number;
}
/** What three.js asks for and draws, thing by thing. (All of this file that goes behind its back is good for 0.187.) */
interface Inner {
  _compilationPromises: (Item | Gate)[];
  compileComputeAsync(what: unknown, ...rest: unknown[]): Promise<void>;
  _precompilationState: Into | null;
  _beginPreCompile(s: Into): void;
  _finishPreCompile(): void;
  _createObjectPipeline(
    o: THREE.Object3D,
    material: THREE.Material,
    ...rest: unknown[]
  ): void;
  _pipelines: {
    getForRender(
      o: { object: THREE.Object3D },
      promises?: Promise<unknown>[] | null,
    ): object;
  };
}
/** Has the shaders asked for. */
export type Ask = () => void;

/** The shaders of one scene, asked for at once, and what is still missing of them. */
class Build {
  /** three.js's own list, which it goes through one by one: emptied, it stops there. */
  items: (Item | Gate)[] = [];
  /** Shut until the picture in which all is asked for is out: three would be in the middle of the first thing in it. */
  readonly start = new Gate();
  private gates = 0;
  total = 0;
  loaded = 0;
  /** What throws shadows. */
  casters: THREE.Object3D[] = [];
  /** The shaders of those shadows, as they are being built. */
  readonly shades: Promise<unknown>[] = [];
  /** What waits for its end. */
  after: (() => void)[] = [];
  /** All of it is built. */
  over = false;
  /** The scene has changed since: it goes on, but the next time it is waited for, all is asked for anew. */
  stale = false;
  /** It won't be. */
  broken = false;
  since = performance.now();
  /** The last time one came, and the picture it was last waited for in (VrWarm.awake, .pictures). */
  came: number;
  asked = 0;
  private shown = 0;
  private base = programs.built;
  constructor(
    public began: number,
    readonly cost: ReturnType<ShaderCost["begin"]>,
  ) {
    this.came = began;
  }
  end() {
    for (const f of this.after.splice(0)) f();
  }
  /** What waits at a gate is let through. */
  open(gate: Gate) {
    this.gates++; // (three counts it as built)
    gate.open();
  }
  got(loaded: number) {
    this.loaded = Math.max(0, loaded - this.gates);
    this.base = programs.built;
  }
  /** How many are built, those counted that three.js hasn't taken in yet: it does that by the dozen (ahead.ts, queued). */
  get built() {
    const n = this.loaded + programs.built - this.base;
    return (this.shown = Math.max(this.shown, Math.min(this.total, n)));
  }
}

/**
 * Has the shaders of what the headset is about to be shown built before it is, a few at a time, so that the loading view
 * keeps moving: all at once, as drawing it does, they held the picture still for seconds. Each scene has a build of its own.
 *
 * Nobody goes in before all are there. Where none comes any more (STUCK), or one can't be built, the game doesn't open: it
 * says so (failed).
 */
export class VrWarm {
  private readonly builds = new Map<THREE.Scene, Build>();
  private readonly of = new WeakMap<Item, Build>();
  private readonly r: Inner;
  private wrapped = false;
  /** ms of pictures asked for, and how many. */
  private awake = 0;
  private pictures = 0;
  private at = 0;
  private finished = 0;
  /** Shadows are only asked for just now. */
  private casting: Build | null = null;
  /** What is waited for in the room. */
  private room: Build | null = null;
  /** Goes up with each session and each change of quality: what was built before no longer counts. */
  era = 0;
  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly speed: VrSpeed,
    private readonly ahead: Ahead,
    /** Loading is over, without its shaders. Told once. */
    private readonly failed: (why: string) => void,
  ) {
    this.r = renderer as unknown as Inner;
    ahead.asking = () => !!this.casting || !!this.r._precompilationState;
  }
  private cost!: ShaderCost;
  /** The first pictures after they went in: until which, and what they have had built for them. */
  private firsts: { until: number; from: number; held: () => string } | null =
    null;
  private wrap() {
    if (this.wrapped) return;
    this.wrapped = true;
    const { r } = this;
    this.cost = new ShaderCost(this.renderer, () => !this.ahead.asking());
    const { _pipelines: pipelines } = r;
    const ask = pipelines.getForRender.bind(pipelines);
    pipelines.getForRender = (o, promises = null) => {
      const all = promises ?? this.casting?.shades ?? null;
      return all ? this.threes(() => ask(o, all), 0) : ask(o, null);
    };
    const compute = r.compileComputeAsync.bind(r);
    r.compileComputeAsync = (what, ...rest) =>
      what instanceof Gate ? what.opened : compute(what, ...rest);
    // (three goes back to what was drawn into when all was asked for. That may be the picture of a session long over.)
    const begin = r._beginPreCompile.bind(r);
    r._beginPreCompile = (s) => {
      if (s.useFrameBufferTarget) {
        s.outputRenderTarget = this.renderer.getRenderTarget();
        s.activeCubeFace = this.renderer.getActiveCubeFace();
        s.activeMipmapLevel = this.renderer.getActiveMipmapLevel();
      }
      begin(s);
      this.cost.works();
    };
    const finish = r._finishPreCompile.bind(r);
    r._finishPreCompile = () => {
      finish();
      this.cost.rests();
      this.threes(() => {}); // (if its turn is over, it asks for the next right after this)
    };
    this.paced();
  }
  /** Goes up while it is three.js's building that runs. */
  private building = 0;
  /** What of that waits for the next picture. */
  private next: FrameRequestCallback[] = [];
  /** hops: so many steps after it are still its own (0: none). */
  private threes<T>(f: () => T, hops = HOPS): T {
    this.building++;
    let n = hops;
    const off = () => (n-- ? queueMicrotask(off) : void this.building--);
    try {
      return f();
    } finally {
      off();
    }
  }
  /** Of what is let wait for a picture: what cancels each, by the number given for it. */
  private readonly waiting = new Map<number, () => void>();
  /**
   * After some ms of work three.js waits for the page's next frame, and goes by those to see what is built. In a headset
   * they come slowly, or not at all: then only each 100 ms. Its waits, and nobody else's, end right after the headset's next
   * picture instead, with the page's frames for when there are no pictures.
   */
  private paced() {
    const own = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => {
      if (!this.building || !this.renderer.xr.isPresenting) return own(f);
      this.cost.waits();
      let done = false;
      const go = (t: number) => {
        if (done) return;
        done = true;
        this.waiting.delete(id);
        cancel(now);
        this.threes(() => f(t));
      };
      const page = (t: number) => {
        if (done) return;
        if (performance.now() - this.at < NO_PICTURE) now = own(page);
        else go(t);
      };
      let now = own(page);
      const id = now;
      this.waiting.set(id, () => {
        done = true;
        cancel(now);
      });
      this.next.push(go);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      const off = this.waiting.get(id);
      if (!off) return cancel(id);
      this.waiting.delete(id);
      off(); // (and what is in next does nothing)
    };
  }
  /** It can't be loaded: that is said, and the room stays till they are out of it. */
  private fails(b: Build, e: unknown, at = "") {
    if (b.broken) return;
    b.broken = true;
    const why = `${(e as Error)?.message ?? e}${at && ` (${at})`}`;
    console.error("Shaders not built", e);
    vrStep("shaders failed", `${why}; ${b.built} of ${b.total} built`);
    this.failed(why);
  }
  /** A picture is asked for: only then does time count, and three.js look for what is built. */
  picture() {
    const now = performance.now();
    this.awake += Math.min(PICTURE, now - this.at);
    this.at = now;
    this.pictures++;
    if (this.wrapped) this.cost.picture();
    if (this.firsts && this.pictures >= this.firsts.until) {
      const { from, held } = this.firsts;
      const missed = this.ahead.log.filter(
        (b) => b.at >= from && b.kind === "shader" && b.how === "held",
      );
      const names = missed.map((b) => b.what).join(", ");
      vrStep("first pictures", held() + (names && `: ${names}`));
      this.firsts = null;
    }
    // (For a room left behind not after every picture: each turn takes some ms of the next one's time.)
    // (a room is waited in: asked for in this picture, as progress has it)
    const waited = this.room?.asked === this.pictures - 1;
    const due = waited || this.pictures % PACE === 0 ? this.next.splice(0) : [];
    if (due.length)
      setTimeout(() => {
        for (const f of due)
          try {
            f(performance.now());
          } catch (e) {
            console.error("shaders not built ahead", e);
          }
      });
    if (programs.built === this.finished) return;
    this.finished = programs.built;
    for (const b of this.builds.values()) b.came = this.awake;
  }
  /** The scene's shaders are being built: there is nothing to show of it yet. */
  waits(scene: THREE.Scene | null) {
    return !!scene && this.builds.has(scene);
  }
  /** How far what is waited for in this picture has got. */
  get progress() {
    const b = this.room;
    if (b?.asked !== this.pictures - 1) return null;
    return { built: b.built, of: b.total };
  }
  /** All of them are dropped: another session, or another quality. */
  reset(why: string) {
    this.era++;
    for (const scene of [...this.builds.keys()]) this.drop(scene, why);
  }
  /** The scene is another one now. */
  anew(scene: THREE.Scene) {
    const b = this.builds.get(scene);
    if (b) b.stale = true;
  }
  /** Done when nothing of this scene is being built any more: at once, if so. */
  whenBuilt(scene: THREE.Scene, f: () => void) {
    const b = this.builds.get(scene);
    if (b && !b.over) b.after.push(f);
    else f();
  }
  private drop(scene: THREE.Scene, why: string) {
    const b = this.builds.get(scene);
    if (!b) return;
    this.builds.delete(scene);
    if (this.room === b) this.room = null;
    this.say(b, why);
    b.cost.over();
    b.items.length = 0;
    b.open(b.start);
    b.end();
  }
  private say(b: Build, why: string) {
    const s = (ms: number) => (ms / 1000).toFixed(1);
    vrStep(
      "shaders built",
      `${b.built} of ${b.total}, ${b.cost.built()} new shaders, in ${s(performance.now() - b.since)} s (${s(this.awake - b.began)} s of pictures), ${why}`,
    );
  }
  /**
   * stage: dress the scene as it is to be built for, and call what it is given. True: they are built, draw it.
   */
  ready(scene: THREE.Scene, eyes: THREE.Camera, stage: (ask: Ask) => void) {
    const was = this.builds.get(scene);
    const b = was && !was.stale ? was : this.start(scene, eyes, stage);
    b.asked = this.pictures;
    this.room = b;
    if (!b.over && this.awake - b.came > STUCK)
      this.fails(
        b,
        `${b.built} of ${b.total} shaders came, and then none for ${STUCK / 1000} s`,
      );
    if (!b.over || b.broken) return false;
    this.say(b, "all there");
    this.firsts = {
      until: this.pictures + FIRST,
      from: performance.now(),
      held: this.cost.held(),
    };
    this.room = null;
    this.builds.delete(scene);
    this.speed.mark("loading");
    return true;
  }
  /** The shaders of their shadows, a few at a time between pictures. */
  private async casts(scene: THREE.Scene, b: Build, all: THREE.Object3D[]) {
    const eyes = this.renderer.xr.getCamera();
    shadows: for (let i = 0; i < all.length;) {
      const from = performance.now();
      while (i < all.length && performance.now() - from < SLICE) {
        if (this.builds.get(scene) !== b) return;
        const some = all.slice(i, (i += SOME));
        this.casting = b;
        this.cost.works();
        let none: boolean;
        try {
          none = !askShadows(this.renderer, scene, eyes, some);
        } finally {
          this.casting = null;
          this.cost.rests();
        }
        // (no sun of the game's, or no map of it yet: nothing of these is built ahead)
        if (none) break shadows;
      }
      b.came = this.awake; // (it goes on, also where all of it was built before)
      await this.threes(breath);
    }
    await Promise.all(b.shades);
  }
  private start(
    scene: THREE.Scene,
    eyes: THREE.Camera,
    stage: (ask: Ask) => void,
  ) {
    this.wrap();
    const was = this.builds.get(scene);
    const b = new Build(this.awake, this.cost.begin());
    b.after = was?.after.splice(0) ?? []; // (what is there already serves the new one)
    this.drop(scene, "asked for anew");
    this.builds.set(scene, b);
    let built: Promise<unknown> = Promise.resolve();
    stage(() => {
      const { r } = this;
      const queue = r._createObjectPipeline.bind(r);
      r._createObjectPipeline = (o, material, ...rest) => {
        b.items = r._compilationPromises;
        if (!b.items.length) b.items.push(b.start);
        queue(o, material, ...rest);
      };
      // (What is out of view now would be built in the picture in which the head turns to it.)
      const culled: THREE.Object3D[] = [];
      scene.traverseVisible((o) => {
        if (o.castShadow && "geometry" in o) b.casters.push(o);
        if (!o.frustumCulled) return;
        o.frustumCulled = false;
        culled.push(o);
      });
      // After a picture three is left drawing into the headset's own. A picture begins with nothing set, or is taken for one
      // that does, and goes into three's own buffer, but compileAsync goes by what it finds: other samples, so another key for
      // everything, and all of it was worked out a second time in the first picture. (_renderScene, RenderContexts.get)
      const { renderer } = this;
      const into = renderer.getRenderTarget();
      const face = renderer.getActiveCubeFace();
      const level = renderer.getActiveMipmapLevel();
      renderer.setRenderTarget(null);
      try {
        built = renderer.compileAsync(scene, eyes, null, (e) => {
          b.got(e.loaded);
          b.came = this.awake;
        });
      } finally {
        renderer.setRenderTarget(into, face, level);
        for (const o of culled) o.frustumCulled = true;
        delete (r as Partial<Inner>)._createObjectPipeline; // (the class's own again)
      }
      const all = b.items.splice(1) as Item[];
      b.total = all.length;
      for (const item of all) this.of.set(item, b);
      b.items.push(...all);
      setTimeout(() => b.open(b.start));
    });
    const mine = () => this.builds.get(scene) === b;
    // (The map that shadows are drawn into is there once something they fall on is built.)
    built = built.then(() => this.casts(scene, b, b.casters));
    void built.then(
      () => {
        if (!mine()) return;
        b.cost.say();
        b.cost.over();
        // (three.js only writes to the console that one can't be built)
        if (this.ahead.failed) return this.fails(b, this.ahead.failed);
        b.over = true;
        b.end();
      },
      (e: unknown) => {
        // (it stops in the middle of one, with the renderer still set for it)
        const at = this.r._precompilationState;
        const item = at?.item;
        const own = !!item && this.of.get(item) === b;
        if (at && (!item || own)) this.r._finishPreCompile();
        b.cost.over();
        if (mine())
          this.fails(b, e, own ? nameOf(item.object, item.material) : "");
      },
    );
    return b;
  }
}

/** What three.js hands to the graphics chip. */
interface Drawn {
  object: THREE.Object3D;
  material: THREE.Material & { isShadowPassMaterial?: boolean };
}
/** Whether a program was ever drawn with, on three.js's own thing for it. */
type Used = { drawn?: true } | null;
/**
 * Draws for the first time with the shaders that are built, behind the waiting room, one new one in each picture: a graphics
 * driver may finish a shader only then, which held up a picture of play just after the room was gone.
 */
export class VrFirsts {
  /** The picture that is drawn for it: of which scene, how many new ones are in it, and what is left for the next. */
  private pass: {
    scene: THREE.Scene;
    n: number;
    left: Set<THREE.Object3D>;
  } | null = null;
  /** What of the scene is still to be drawn. null: not looked at yet. */
  private only: Set<THREE.Object3D> | null = null;
  private from = 0;
  private pictures = 0;
  private n = 0;
  constructor(renderer: THREE.WebGPURenderer) {
    type Of = Drawn & { scene: THREE.Scene; pipeline: Used };
    const backend = renderer.backend as unknown as {
      draw(o: Of, info: unknown): void;
    };
    const draw = backend.draw.bind(backend);
    backend.draw = (o, info) => {
      const { pipeline, scene, material } = o;
      const { pass } = this;
      // (what is drawn on the way for something else, as a shadow or a picture of its own, is drawn whole)
      if (pass?.scene === scene && !material.isShadowPassMaterial) {
        if (pipeline?.drawn) return;
        if (pass.n) return void pass.left.add(o.object);
        pass.n++;
      }
      if (pipeline && !pipeline.drawn) pipeline.drawn = true;
      draw(o, info);
    };
  }
  begin() {
    this.only = null;
    this.pictures = this.n = 0;
    this.from = performance.now();
  }
  /** draw: a picture of the scene. True: all in it has been drawn once. */
  picture(scene: THREE.Scene, draw: () => void) {
    const { only } = this;
    const off: { o: THREE.Object3D; mask: number }[] = [];
    const culled: THREE.Object3D[] = [];
    scene.traverseVisible((o) => {
      if (!("geometry" in o)) return;
      if (only && !only.has(o)) {
        off.push({ o, mask: o.layers.mask });
        o.layers.mask = 0;
      } else if (o.frustumCulled) {
        o.frustumCulled = false;
        culled.push(o);
      }
    });
    const pass = (this.pass = { scene, n: 0, left: new Set() });
    try {
      draw();
    } finally {
      this.pass = null;
      for (const { o, mask } of off) o.layers.mask = mask;
      for (const o of culled) o.frustumCulled = true;
    }
    this.pictures++;
    this.n += pass.n;
    this.only = pass.left;
    if (pass.left.size) return false;
    vrStep(
      "drawn for the first time",
      `${this.n} shaders in ${this.pictures} pictures, ${((performance.now() - this.from) / 1000).toFixed(1)} s`,
    );
    return true;
  }
}

/** Of what was never drawn, so many are in a picture, and pictures from one look for more of it to the next. */
const A_PICTURE = 4;
const LOOKS = 45;
/**
 * What lies out of view is drawn once all the same, a few things in each picture. A thing is handed to the graphics chip the
 * first time it is drawn: with all that is on one side at once, as the head first turned there, that picture came late, and
 * a late one shows black where it ends.
 */
export class VrAhead {
  private readonly met = new WeakSet<THREE.Object3D>();
  private readonly backend: { draw: (o: Drawn, info: unknown) => void };
  constructor(renderer: THREE.WebGPURenderer) {
    this.backend = renderer.backend as never;
  }
  private next: THREE.Object3D[] = [];
  private n = 0;
  /** draw: the picture of this scene. */
  with(scene: THREE.Scene, draw: () => void) {
    if (!this.next.length && this.n++ % LOOKS === 0)
      scene.traverseVisible((o) => {
        if (o.frustumCulled && "geometry" in o && !this.met.has(o))
          this.next.push(o);
      });
    const some = this.next.splice(0, A_PICTURE).filter((o) => o.frustumCulled);
    if (!some.length) return draw();
    for (const o of some) o.frustumCulled = false;
    // (What is left out, or still being built, never gets there: it is for later.)
    const { backend } = this;
    const own = backend.draw;
    backend.draw = (o, info) => {
      if (!o.material.isShadowPassMaterial) this.met.add(o.object);
      own.call(backend, o, info);
    };
    try {
      draw();
    } finally {
      backend.draw = own;
      for (const o of some) o.frustumCulled = true;
    }
  }
}
