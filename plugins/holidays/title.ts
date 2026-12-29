import type * as THREE from "three/webgpu";
import type { ModCtx, Picture, UiPlugin } from "../../src/plugins/api";

type Harness = (
  ctx: ModCtx,
) => { g: THREE.Object3D; run: (t: number) => void } | null;

/** One tile of flakes, so many per 100 × 100 px, of these sizes (px across): the layer is covered with it, and it is set falling at `speed` px/s (the browser moves it; nothing here runs per frame). */
const TILE = [512, 1024] as const;
function snowfall(
  layer: HTMLElement,
  still: boolean,
  dense: number,
  small: number,
  big: number,
  speed: number,
) {
  const [w, h] = TILE;
  const sharp = Math.min(2, devicePixelRatio);
  const canvas = document.createElement("canvas");
  canvas.width = w * sharp;
  canvas.height = h * sharp;
  const c = canvas.getContext("2d")!;
  c.scale(sharp, sharp);
  c.fillStyle = "#f4f8ff";
  for (let i = Math.round((w * h * dense) / 1e4); i > 0; i--) {
    const size = small + (big - small) * Math.random() ** 2;
    c.globalAlpha = 0.45 + 0.4 * Math.sin(Math.random() * 7) ** 2;
    c.beginPath();
    c.arc(Math.random() * w, Math.random() * h, size / 2, 0, Math.PI * 2);
    c.fill();
  }
  // Wider and taller than the layer by a tile, and moved down and right by exactly a tile: the end is the start.
  const e = document.createElement("div");
  e.style.cssText = `position: absolute; left: -${w}px; top: -${h}px; width: calc(100% + ${w}px); height: calc(100% + ${h}px); background: url(${canvas.toDataURL()}) 0 0 / ${w}px ${h}px`;
  layer.append(e);
  if (!still)
    e.animate(
      { transform: ["translate(0, 0)", `translate(${w}px, ${h}px)`] },
      { duration: (h / speed) * 1000, iterations: Infinity },
    );
  return e;
}

/** The near flakes, each its own: they are big and few, so a tile of them would show as a grid. Each falls on its own path, at its own speed, from its own start (the browser moves them; nothing here runs per frame). */
function flakes(
  layer: HTMLElement,
  still: boolean,
  dense: number,
  small: number,
  big: number,
  speed: number,
) {
  const box = document.createElement("div");
  box.style.cssText = "position: absolute; inset: 0; overflow: hidden";
  const fall = innerHeight + 2 * big;
  for (
    let i = Math.round((innerWidth * innerHeight * dense) / 1e4);
    i > 0;
    i--
  ) {
    const size = small + (big - small) * Math.random() ** 2;
    const f = document.createElement("div");
    f.style.cssText = `position: absolute; left: ${Math.random() * 100}%; top: ${still ? `${Math.random() * 100}%` : `-${big}px`}; width: ${size}px; height: ${size}px; border-radius: 50%; background: #f4f8ff; opacity: ${0.45 + 0.4 * Math.random()}`;
    box.append(f);
    if (still) continue;
    const duration = (fall / (speed * (0.75 + 0.5 * Math.random()))) * 1000;
    f.animate(
      {
        transform: [
          "translate(0, 0)",
          `translate(${(Math.random() - 0.3) * fall * 0.35}px, ${fall}px)`,
        ],
      },
      { duration, delay: -Math.random() * duration, iterations: Infinity },
    );
  }
  layer.append(box);
  return box;
}

/** The title screen: snow, a hat on the logo, and someone flying over now and then. Each is built, and shown only while its switch is on (looked at twice a second, so a change shows soon). */
export function dressTitle(
  p: UiPlugin,
  on: { snow(): boolean; hat(): boolean; sleigh(): boolean },
  sleigh: Harness,
) {
  let falls: HTMLElement[] = [];
  let hat: HTMLCanvasElement | null = null;
  let team: { pic: Picture; run: (t: number) => void } | null = null;
  const FLIGHT = 11; // seconds across
  let way = 1; // which way it flies: 1 to the right
  let again: ReturnType<typeof setTimeout> | null = null;
  let legs: ReturnType<typeof setInterval> | null = null;
  let flight: Animation | null = null;
  let watch: ReturnType<typeof setInterval> | null = null;

  // Each is built the first time it is wanted: off season a title screen has none of them.
  const fadeIn = (title: NonNullable<ModCtx["title"]>, e: HTMLElement) => {
    if (!title.still)
      e.animate({ opacity: [0, 1] }, { duration: 1200, easing: "ease-out" });
  };
  let noHat = false;
  let noTeam = false; // there is no such model

  /** Over the logo in a shallow arc, nose along it, and small enough to clear the line above the logo: declared as a path, and the browser flies it. */
  const pass = (ctx: ModCtx) => {
    again = null;
    const title = ctx.title;
    if (!title || !team) return;
    if (!on.sleigh()) {
      again = setTimeout(() => pass(ctx), 5000);
      return;
    }
    const { canvas } = team.pic;
    const w = title.behind.clientWidth;
    const h = title.behind.clientHeight;
    const room = title.logo.getBoundingClientRect().top - 45;
    const wide = Math.max(200, Math.min(560, w * 0.4, (room * 1120) / 320));
    const tall = (wide * 320) / 1120;
    const rise = h * 0.2;
    const run = w + wide;
    const top = Math.max(0, Math.min(h * 0.045, room - tall));
    canvas.style.width = `${wide}px`;
    canvas.style.height = `${tall}px`;
    const flies = way;
    const keys = Array.from({ length: 25 }, (_, i) => {
      const k = i / 24;
      const x = (flies > 0 ? k : 1 - k) * run - wide;
      const y = top + rise * (2 * k - 1) ** 2;
      const slope = Math.atan((4 * rise * (2 * k - 1)) / run);
      return {
        transform: `translate(${x}px, ${y}px) rotate(${slope * flies}rad) scaleX(${flies})`,
      };
    });
    canvas.style.visibility = "visible";
    // Its legs, ten times a second.
    const begun = performance.now();
    const move = () => {
      team!.run((performance.now() - begun) / 1000);
      team!.pic.draw();
    };
    move();
    legs = setInterval(move, 100);
    flight = canvas.animate(keys, {
      duration: FLIGHT * 1000,
      easing: "linear",
    });
    flight.onfinish = () => {
      over();
      way = -way;
      again = setTimeout(() => pass(ctx), (18 + Math.random() * 20) * 1000);
    };
  };
  const over = () => {
    if (legs) clearInterval(legs);
    legs = null;
    flight = null;
    if (team) team.pic.canvas.style.visibility = "hidden";
  };
  const stop = () => {
    if (watch) clearInterval(watch);
    if (again) clearTimeout(again);
    if (legs) clearInterval(legs);
    watch = again = legs = null;
    flight?.cancel();
    flight = null;
    falls = [];
    team = null;
    hat = null;
    noHat = noTeam = false;
  };

  const dress = (ctx: ModCtx) => {
    const title = ctx.title;
    if (!title) return stop();
    const snowing = on.snow();
    const hatted = on.hat();
    if (snowing && !falls.length) {
      falls = [
        snowfall(title.behind, title.still, 2.4, 1.8, 5, 36),
        flakes(title.front, title.still, 0.25, 5, 10, 77),
      ];
      for (const f of falls) fadeIn(title, f);
    }
    if (hatted && !hat && !noHat) {
      const model = ctx.model("hat.glb");
      noHat = !model;
      if (model) {
        hat = title.picture(model, {
          width: 320,
          height: 320,
          from: [0.3, 0.25, 1],
        }).canvas;
        hat.style.cssText =
          "position: absolute; left: -0.2em; top: -0.56em; width: 0.94em; height: 0.94em; transform: rotate(-16deg)";
        title.logo.append(hat);
        fadeIn(title, hat);
      }
    }
    if (!title.still && on.sleigh() && !team && !noTeam) {
      const made = sleigh(ctx);
      noTeam = !made;
      if (made) {
        team = {
          run: made.run,
          pic: title.picture(made.g, {
            width: 1120,
            height: 320,
            from: [-1, 0.06, 0.22],
          }),
        };
        team.pic.canvas.style.cssText =
          "position: absolute; left: 0; top: 0; visibility: hidden";
        title.behind.append(team.pic.canvas);
        again = setTimeout(() => pass(ctx), 3000);
      }
    }
    for (const f of falls) f.style.display = snowing ? "" : "none";
    if (hat) hat.style.display = hatted ? "" : "none";
    if (flight && !on.sleigh()) {
      flight.onfinish = null;
      flight.cancel();
      over();
      again = setTimeout(() => pass(ctx), 5000);
    }
  };

  p.on("title", (_, ctx) => {
    stop();
    dress(ctx);
    watch = setInterval(() => dress(ctx), 500);
  });
  p.on("begin", stop);
}
