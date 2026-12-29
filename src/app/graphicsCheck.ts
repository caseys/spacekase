/**
 * graphicsCheck.ts: measures, when the player asks for it, how sharp this headset can draw the scene it is in. Who
 * wears it sees the waiting room and how far it is (render/vr.ts, VrCheck); behind it the real scene is drawn from views
 * that are the same each time, one, two and four times over in one picture, and the graphics chip is waited for. What each
 * drawing more takes is the chip's own time for one: a headset never shows more pictures than its screen does, so counting
 * those says nothing of what is left over. What comes on top once a picture (the wait itself, the copy into the headset) is
 * the same for them all and falls out.
 *
 * Two sharpnesses give what a picture takes whatever its size, and what its dots take: from that the sharpness that fits is
 * worked out, not searched for. In the end the heaviest view is drawn at it as play would, and the pictures shown are counted.
 */
import * as THREE from "three/webgpu";
import { TELLUS, BODIES } from "../sim/bodies";
import { releasePlume, takePlume } from "../render/effectPool";
import { SmokeTrail } from "../render/smoke";
import type { VrCheck } from "../render/vr";
import { BAR, LOW, SHARE, solve, type Found, type Sample } from "./graphicsFit";

/** A place to look from: the same one each time, wherever the head is. */
export interface CheckView {
  name: string;
  /** null: the waiting room, as whoever waits sees it. */
  eye(): THREE.Matrix4 | null;
  /** What is shown in it that isn't there now. What it gives back takes that away again. */
  dress?(): () => void;
}
/** What is needed of the game. */
export interface Stage {
  gl: WebGL2RenderingContext;
  /** Pictures a second the headset shows. */
  rate: number;
  /** As sharp as this session can be drawn. */
  top: number;
  /** A sharpness the player chose themselves: whether that holds is what is asked. null: Auto. */
  picked: number | null;
  shadows: boolean;
  /** Whether the sun's shadows are drawn anew with the next picture. */
  shade(on: boolean): void;
  /** One more picture, for what in it is worked out once for each. */
  tick(): void;
  views: CheckView[];
}

/** s all of it may take, from the button to the answer: a decision, not a measurement. Only time in which the headset is worn counts. */
const LIMIT = 16;
/** s one level's measuring goes on for before it makes do with what it has; the count at the end comes on top. */
const MEASURE = 6;
/** s of drawing before anything is timed: the clock of the chip follows the load, and what is drawn first is sent there then. */
const WARM = 0.5;
const COUNT = 2;
/** ms for two drawings over which there are no four: the headset gets no picture meanwhile. */
const HEAVY = 150;
/** Every so manieth picture of play has the shadows drawn anew (main.ts). */
const SHADE = 4;

/** Why it ended before its time. */
export class Stopped extends Error {}

/** What is seen meanwhile, which is drawn along with all of it. */
const ROOM: CheckView = { name: "the room", eye: () => null };

const mid = (of: number[]) => [...of].sort((a, b) => a - b)[of.length >> 1];

/**
 * Waits for the graphics chip: until all that was asked of it is drawn. (Browsers don't wait in gl.finish(). What does wait is
 * reading back a dot, here one drawn after all the rest. The chip's own timer can't run while both eyes are drawn at once.)
 */
function waiter(gl: WebGL2RenderingContext) {
  const kept = () =>
    [
      gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
      gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
      gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING),
      gl.getParameter(gl.COLOR_WRITEMASK),
    ] as [
      WebGLFramebuffer | null,
      WebGLFramebuffer | null,
      WebGLBuffer | null,
      [boolean, boolean, boolean, boolean],
    ];
  const [draw, read] = kept();
  const buffer = gl.getParameter(
    gl.RENDERBUFFER_BINDING,
  ) as WebGLRenderbuffer | null;
  const dot = gl.createFramebuffer();
  const color = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, color);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, dot);
  gl.framebufferRenderbuffer(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.RENDERBUFFER,
    color,
  );
  gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
  const got = new Uint8Array(4);
  let n = 0;
  return {
    wait: () => {
      const [draw, read, pack, mask] = kept();
      const cut = gl.isEnabled(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dot);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.clearBufferfv(gl.COLOR, 0, [(n = (n + 1) % 2), 0, 0, 1]);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, got);
      if (cut) gl.enable(gl.SCISSOR_TEST);
      gl.colorMask(...mask);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    },
    done: () => {
      gl.deleteFramebuffer(dot);
      gl.deleteRenderbuffer(color);
    },
  };
}

/** m ahead of the eye that the fire stands. */
const NEAR = 7;
/**
 * Flame and smoke that fill the view: the heaviest play in the log of a Quest 3 had few things in it and few triangles, so
 * what was slow there was something large to see through. Drawn with the game's own flames and smoke, no flight needed.
 */
export class Fire {
  private readonly group = new THREE.Group();
  private readonly plume = takePlume("kerolox");
  private readonly smoke = new SmokeTrail();
  constructor(private readonly scene: THREE.Scene) {
    this.group.matrixAutoUpdate = false;
    this.group.visible = false;
    this.plume.mesh.position.set(1.5, 4, -NEAR);
    this.plume.mesh.rotation.set(0, 0, 0);
    // (the smoke goes by a world's axes, where +X is up as it is asked for here)
    const lay = new THREE.Group();
    lay.rotation.z = Math.PI / 2;
    lay.position.set(-1, 0, -NEAR);
    lay.add(this.smoke.mesh);
    this.group.add(this.plume.mesh, lay);
    const R = BODIES[TELLUS.id].radius + 100;
    // (ten seconds of it)
    for (let i = 0; i < 150; i++) {
      const at: [number, number, number] = [
        R,
        3 * Math.cos(i / 7),
        3 * Math.sin(i / 7),
      ];
      this.smoke.update(1 / 15, at, 0.8, 1, "kerolox", 1, TELLUS.id);
    }
    scene.add(this.group);
  }
  /** In front of that eye, until what this gives back is called. */
  show(eye: THREE.Matrix4) {
    this.group.matrix.copy(eye);
    this.plume.update(1, 1, 0.45);
    this.plume.mesh.visible = this.smoke.mesh.visible = true;
    this.group.visible = true;
    this.group.updateMatrixWorld(true);
    return () => void (this.group.visible = false);
  }
  dispose() {
    releasePlume(this.plume);
    this.scene.remove(this.group);
    (this.smoke.mesh.material as THREE.Material).dispose();
  }
}

/** What is drawn in one picture of it. */
type Job = (draw: () => void, start: number) => void;

export class Check implements VrCheck {
  words: VrCheck["words"] = null;
  view: VrCheck["view"] = null;
  readonly buttons: VrCheck["buttons"];
  private ends: ((e: Error) => void) | null = null;
  private ticks: (() => void) | null = null;
  private stopped: Error | null = null;
  private last = 0;
  /** s of pictures so far, worn. */
  private spent = 0;
  /** How often the headset was taken off: what was being measured then is measured again. */
  private cuts = 0;
  constructor(buttons: [string, () => void][]) {
    this.buttons = buttons;
  }
  /** Each picture the headset asks for. worn: somebody looks. */
  picture(at: number, worn: boolean) {
    if (!worn) return this.cut();
    if (this.last) this.spent += (at - this.last) / 1000;
    this.last = at;
    if (this.spent > LIMIT) return this.stop(new Stopped("it took too long"));
    this.ticks?.();
  }
  cut() {
    if (this.last) this.cuts++;
    this.last = 0;
  }
  get took() {
    return this.spent;
  }
  private get left() {
    return LIMIT - this.spent;
  }
  stop(why: Error) {
    this.stopped ??= why;
    this.view = this.ticks = null;
    this.ends?.(this.stopped);
  }
  /** Over: nothing of it is drawn from now on. */
  end() {
    this.view = this.words = null;
  }
  say(title: string, under: string, done: number) {
    this.words = { title, under, done };
  }
  /** Until that is so, looked at with each picture. */
  until(is: () => boolean) {
    return this.promise<void>((ok) => {
      this.ticks = () => {
        if (!is()) return;
        this.ticks = null;
        ok();
      };
    });
  }
  private promise<T>(go: (ok: (t: T) => void) => void) {
    return new Promise<T>((ok, no) => {
      if (this.stopped) return no(this.stopped);
      this.ends = no;
      go(ok);
    });
  }
  /** Drawn from there in the next picture, and in those after it for as long as job says true. */
  private drawn(
    v: CheckView,
    share: number,
    job: (...a: Parameters<Job>) => boolean,
  ) {
    return this.promise<void>((ok) => {
      this.view = {
        eye: v.eye(),
        share,
        draw: (draw, start) => {
          let on = false;
          let undress: (() => void) | undefined;
          try {
            undress = v.dress?.();
            on = job(draw, start);
          } catch (e) {
            // (thrown on, it would be a picture of the game's that failed)
            this.stop(e as Error);
          } finally {
            undress?.();
          }
          if (this.stopped) return;
          if (on) return void (this.view!.eye = v.eye());
          this.view = null;
          ok();
        },
      };
    });
  }
  /** That step; and once more if the headset was off in the middle of it. */
  private async whole<T>(step: () => Promise<T>) {
    for (;;) {
      const { cuts } = this;
      const got = await step();
      if (cuts === this.cuts) return got;
    }
  }

  /** How it runs at the level there is now. what: that level, for the board. */
  async measure(
    s: Stage,
    what: string,
  ): Promise<Omit<Found, "build" | "at" | "asked">> {
    const { wait, done } = waiter(s.gl);
    const bar = Math.min(BAR, s.rate);
    const due = 1000 / bar;
    let began = this.spent;
    const all = 1 + 2 * s.views.length;
    let step = 0;
    const tell = (under: string) =>
      this.say(
        "Finding your sharpness",
        `${what}: ${under}`,
        step++ / (all + 2),
      );
    let ranOut = false;
    const over = () =>
      (ranOut ||= this.spent - began > MEASURE || this.left < COUNT + 1);
    /** ms the chip takes for one drawing more: the slope over 1, 2 and 4 of them, the middle one of three tries. */
    const cost = async (v: CheckView, k: number, shade = false) => {
      const by: number[][] = [];
      let odd = false;
      for (let i = 0; i < 3; i++) {
        const took: [number, number][] = [];
        for (const n of [1, 2, 4]) {
          if (n === 4 && new Map(took).get(2)! > HEAVY) break;
          await this.whole(() =>
            this.drawn(v, k / s.top, (draw) => {
              wait();
              const from = performance.now();
              for (let j = 0; j < n; j++) {
                s.shade(shade);
                s.tick();
                draw();
                s.gl.flush();
              }
              wait();
              took.push([n, performance.now() - from]);
              return false;
            }),
          );
          // (one that was drawn while the headset was put down is there twice: the last one counts)
        }
        const last = new Map(took);
        const [a, b, c] = [last.get(1)!, last.get(2)!, last.get(4)];
        // (the straight line that lies nearest to the three)
        const slope = c === undefined ? b - a : (5 * c - b - 4 * a) / 14;
        // (twice as many more should take twice as long: else the chip leaves out what is drawn over)
        if (c !== undefined)
          odd ||= Math.abs((c - b) / Math.max(0.1, b - a) - 2) > 1;
        by.push([slope]);
        if (over()) break;
      }
      return { ms: Math.max(0, mid(by.map(([x]) => x))), odd };
    };
    try {
      tell("warming up");
      // (The first time a view is drawn, what is in it is sent to the chip, which can hold the page for a second: that is timed nowhere.)
      for (const v of s.views)
        await this.drawn(v, 1, (draw) => (s.tick(), draw(), wait(), false));
      began = this.spent;
      // The page's own work, and the chip warm.
      let work: number[] = [];
      let from = 0;
      await this.whole(() => {
        work = [];
        from = performance.now();
        return this.drawn(s.views[0], 1, (draw, start) => {
          draw();
          work.push(performance.now() - start);
          return performance.now() - from < WARM * 1000 || work.length < 5;
        });
      });
      const cpu = mid(work.slice(work.length >> 1));
      const ks = s.top > LOW ? [LOW, s.top] : [s.top];
      const seen: { v: CheckView; samples: Sample[]; odd: boolean }[] = [];
      for (const v of s.views) {
        const samples: Sample[] = [];
        let odd = false;
        for (const k of ks) {
          tell(v.name);
          const c = await cost(v, k);
          samples.push({ k, ms: c.ms });
          odd ||= c.odd;
          if (over()) break;
        }
        seen.push({ v, samples, odd });
        if (over()) break;
      }
      /** The sharpness that fits every view, and the one that takes the longest at that. (By its own sharpness alone the heaviest is not known: all that are too heavy come to the lowest there is.) */
      const judged = (shadow: number) => {
        const fits = seen.map((x) => ({
          ...x,
          ...solve(
            x.samples.map(({ k, ms }) => ({ k, ms: ms + shadow })),
            due * SHARE,
          ),
        }));
        const most = Math.min(...fits.map((x) => x.sharp));
        const k = s.picked ?? most;
        const takes = (x: (typeof fits)[number]) => x.fixed + x.dots * k * k;
        const heavy = fits.reduce((a, b) => (takes(b) > takes(a) ? b : a));
        return { most, heavy };
      };
      let shadow = 0;
      if (s.shadows && !over()) {
        const { v, samples } = judged(0).heavy;
        const more = (await cost(v, ks[0], true)).ms - samples[0].ms;
        shadow = Math.max(0, more) / SHADE;
      }
      const { most, heavy } = judged(shadow);
      const slowPage = cpu > 0.9 * due;
      let sharp = s.picked ?? most;
      const at = (k: number) => heavy.fixed + heavy.dots * k * k;
      let holds = at(sharp) <= due * SHARE && !slowPage;
      // As play would draw it.
      tell("making sure");
      const room = (await cost(ROOM, s.top)).ms;
      // (The room is drawn along with it, which it isn't in play. Where both don't go into a picture with something to spare, so
      // many dots fewer that they do, or that they take what play would.)
      const k = Math.min(sharp, s.top);
      const picture = Math.min(due, 1000 / s.rate);
      const extra = Math.max(0, at(k) + room - Math.max(at(k), 0.9 * picture));
      const less = extra ? k * k - extra / heavy.dots : k * k; // (no dots: -Infinity)
      // (where that can't be made up for, it is drawn as in play, and pictures that come late say nothing)
      const fair = less >= (0.7 * k) ** 2;
      const drawn = fair && extra ? Math.sqrt(less) : k;
      const shown = await this.whole(() =>
        this.count(heavy.v, drawn / s.top, due, s),
      );
      let stepped = false;
      if (shown.good < 0.9 && !slowPage && fair) {
        stepped = s.picked === null && sharp > LOW;
        if (stepped) sharp = Math.max(LOW, Math.min(sharp, s.top) - 0.15);
        else holds = false;
      }
      return {
        sharp: Math.round((s.picked ? most : sharp) * 100) / 100,
        ...(s.picked !== null && { picked: s.picked }),
        holds,
        by: slowPage ? "processor" : "chip",
        ms: at(sharp),
        shadow,
        fixed: heavy.fixed,
        dots: heavy.dots,
        due,
        cpu,
        pace: shown.pace,
        said: [
          ...seen.map(
            ({ v, samples, odd }) =>
              `${v.name} ${samples.map(({ k, ms }) => `${ms.toFixed(1)} ms at ${k}`).join(", ")}${odd ? " (odd times)" : ""}`,
          ),
          `shadows ${shadow.toFixed(1)} ms`,
          `heaviest ${heavy.v.name}: ${heavy.fixed.toFixed(1)} ms fixed, ${heavy.dots.toFixed(1)} ms for the dots at 1`,
          `page ${cpu.toFixed(1)} ms`,
          `of ${due.toFixed(1)} ms`,
          `counted ${shown.pace.toFixed(0)} a second, ${Math.round(100 * shown.good)}% on time${stepped ? ", so a step less" : ""}, drawn at ${drawn.toFixed(2)} with the room's ${room.toFixed(1)} ms${fair ? "" : ", too much to make up for: late ones say nothing"}`,
          ...(sharp > s.top
            ? [
                `${sharp} is worked out from what was drawn at ${s.top}, and not counted yet`,
              ]
            : []),
          `${(this.spent - began).toFixed(1)} s`,
        ].join("; "),
        ...((ranOut as boolean) ? { ranOut: true as const } : {}),
      };
    } finally {
      this.view = null;
      done();
    }
  }
  /** Drawn once a picture for a while, and the pictures counted. */
  private async count(v: CheckView, share: number, due: number, s: Stage) {
    let last = 0;
    let first = 0;
    let n = 0;
    let shown = 0;
    let good = 0;
    let from = 0;
    await this.drawn(v, share, (draw, start) => {
      s.shade(s.shadows && n % SHADE === 0);
      n++;
      draw();
      first ||= start;
      // (the first few still have the work before them to do)
      if (start - first < 300) {
        from = last = start;
        return true;
      }
      shown++;
      good += +(start - last <= 1.5 * due);
      last = start;
      return start - from < COUNT * 1000;
    });
    const secs = Math.max(0.001, (last - from) / 1000);
    return { pace: shown / secs, good: good / ((secs * 1000) / due) };
  }
}
