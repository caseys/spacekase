import type * as THREE from "three/webgpu";
import type {
  ModCtx,
  Song,
  UiPlugin,
  WorldObject,
} from "../../src/plugins/api";
import { hanukkahNight, kwanzaaDay } from "./candles";
import { northPole } from "./northPole";
import { dressTitle } from "./title";
import {
  auldLangSyne,
  deckTheHalls,
  jingleBells,
  maozTzur,
  silentNight,
} from "./songs";

export default (p: UiPlugin) => {
  const { three } = p;
  const { clock, sound, ship, world } = p.ctx;
  // Asked each time it is used, not once: a switch can change while the game runs (src/plugins/manifests.ts).
  const christmas = () => p.option("christmas");
  const hanukkah = () => p.option("hanukkah");
  const kwanzaa = () => p.option("kwanzaa");
  const winter = () => p.option("winter");

  // ---- Music: everyone's tunes in turn. The countdown, reentry and a crash keep the game's own --------------
  const songs = (): Song[] => [
    ...(christmas() ? [jingleBells] : []),
    ...(hanukkah() ? [maozTzur] : []),
    ...(christmas() ? [deckTheHalls] : []),
    ...(winter() ? [auldLangSyne] : []),
    ...(christmas() ? [silentNight] : []),
  ];
  // Set when the score changes mood: the countdown, reentry and a crash keep the game's own.
  sound.on("mood", ({ state }) => {
    const list = p.option("music") ? songs() : [];
    sound.set(
      "mood",
      !list.length || ["countdown", "reentry", "silence"].includes(state)
        ? null
        : { songs: list },
    );
  });

  // ---- Songs: one to start with, one for a flight's big moment, and short ones for what you do ---------------
  let watchFlight: (ctx: ModCtx) => void = () => {};
  {
    let flying = 0;
    let sang = false;
    let last = -Infinity;
    let open = true; // seconds off the ground this flight; whether the landing song was sung, and when; a parachute already open
    const played = new Map<string, number>();
    const cue = (file: string, wait = 0) => {
      if (p.option("songs")) setTimeout(() => void sound.song({ file }), wait);
    };
    /** A short one, for something done: it never talks over another song, nor comes again straight away. */
    const blip = (file: string) => {
      const now = performance.now() / 1000;
      if (sound.singing || now - (played.get(file) ?? -Infinity) < 20) return;
      played.set(file, now);
      cue(file);
    };
    /** Coming home: the first of these in a flight gets the song. Its ending gets it again if the last time was a while ago. */
    const finale = (ending = false) => {
      const now = performance.now() / 1000;
      if (flying < 8 || (sang && !(ending && now - last > 300))) return;
      sang = true;
      last = now;
      cue("merry-and-metal.mp3");
    };
    p.on("begin", () => cue("holidays-in-space.mp3"));
    ship.on("launch", () => {
      flying = 0;
      sang = false;
      open = true;
    });
    // Once a second (from look() below): time in the air, and a parachute that has just opened.
    watchFlight = (ctx) => {
      const f = ctx.flight;
      if (!f) return;
      if (f.mode === "flight" || f.mode === "rails") flying += 1;
      const now = f.chutes.some((c) => c > 0);
      if (now && !open) finale();
      open = now;
    };
    ship.on("liftoff", () => cue("liftoff-sleigh.mp3"));
    p.on("checkpoint", () => cue("jingle-orbit.mp3")); // in orbit (the ship part has no line for it yet)
    ship.on("destroyed", () => cue("fruitcake-crash.mp3", 1500)); // the bang first
    ship.on("touchdown", () => finale(true));
    ship.on("stage", () => {
      if (flying > 2) blip("yule-log-drop.mp3");
    }); // not the one that lights the first engine
    ship.on("inside", () => blip("cozy-cockpit.mp3"));
    p.on("eva", ({ what }) => {
      if (what === "out") blip("silent-spacewalk.mp3"); // (nor for this)
    });
  }

  // ---- The seasons go by the date here on Earth, on every world, so it is winter at Christmas ------------------
  let day = -1;
  const calendar = () => {
    const now = new Date();
    if (now.getDate() === day) return;
    day = now.getDate();
    const y = now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear();
    const through =
      (now.getTime() - new Date(y, 2, 1).getTime()) / (365.25 * 86_400_000); // from March 1, so December starts winter
    clock.set("calendar", {
      // (The game's own leaves hang on into winter: by 0.87 the last are off the trees and out of the air.)
      through: through >= 0.75 ? Math.max(through, 0.87) : through,
    });
  };
  // And in winter it is always snowing a little, between the spells too, as a least the game's own weather may go over.
  let snowNow = -1;
  const weather = () => {
    const snow = world.season?.name === "winter" ? 0.5 : -1; // (the game thins it with height)
    if (snow === snowNow) return;
    snowNow = snow;
    world.set("weather", snow < 0 ? null : { snow, ground: 0 }); // what lies on the ground stays the game's own
  };
  // Seen from far off, the snow is strung with lights, while the winter decorations are up.
  let lightsNow: boolean | null = null;
  const lights = () => {
    const on = winter();
    if (on === lightsNow) return;
    lightsNow = on;
    world.set(
      "snowLights",
      on
        ? {
            colors: [0xff2a2a, 0x22dd55, 0xffc23a, 0x3a7bff, 0xfff0d0],
            much: 0.8,
          }
        : null,
    );
  };

  // ---- On the launch pad: one display for each holiday, side by side ------------------------------------------
  /** Candles, lit for tonight during the holiday, and all of them the rest of the season. */
  function candles(ctx: ModCtx, file: string, lit: (i: number) => boolean) {
    const m = ctx.model(file);
    m?.traverse((o) => {
      const f = /^flame(\d+)$/.exec(o.name);
      if (f) o.scale.setScalar(lit(Number(f[1])) ? 1 : 0.001);
      if (o.name === "shelf") o.visible = false;
    });
    return m;
  }
  let shown: WorldObject[] | null = null;
  let shownFor = ""; // shownFor: which displays they are, to build them again when that changes
  const displays = () => [hanukkah(), kwanzaa(), christmas(), winter()].join();
  function decorate(ctx: ModCtx) {
    const put = (
      o: THREE.Object3D | null,
      size: number,
      east: number,
      north: number,
      heading: number,
    ) => {
      if (!o) return;
      o.scale.setScalar(size);
      shown!.push(
        ctx.addObject(o, { from: "pad", east, north, up: 0, heading }),
      );
    };
    shown = [];
    shownFor = displays();
    const now = new Date();
    const night = hanukkahNight(now);
    const day = kwanzaaDay(now);
    const out = Math.PI * 1.2;
    const front = out + Math.PI / 2; // towards whoever looks from the south; parts face their +X
    if (hanukkah()) {
      put(
        candles(
          ctx,
          "menorah.glb",
          (i) => i === 0 || night === null || i > 8 - night,
        ),
        4.6,
        13,
        17,
        front,
      ); // filled from the right, lit from the left
    }
    if (kwanzaa()) {
      put(
        candles(ctx, "kinara.glb", (i) => day === null || i < day),
        5,
        17.5,
        -7.8,
        front,
      ); // (clear of the stairs up the east side)
    }
    if (christmas()) {
      put(ctx.model("tree.glb"), 3, 16.5, 7, out);
      put(ctx.model("gifts.glb"), 2, 13.2, 5.2, out + 0.4);
    }
    if (winter()) {
      put(ctx.model("snowman.glb"), 1.9, 18.5, -13, out);
      for (const n of [-19.5, 19.5])
        put(ctx.model("lantern-post.glb"), 2.6, 5, n, 0);
    }
  }

  // ---- Santa flies by ---------------------------------------------------------------------------------------------
  const FLIGHT = 17;
  const WAY = 1100; // seconds, metres
  let team: { w: WorldObject; run: (t: number) => void } | null = null;
  let wait = 22;
  let t = 0;
  let side = 1;
  let laughed = false;
  /** The sleigh and reindeer, facing +Z; run() moves their legs. */
  function harness(ctx: ModCtx) {
    const g = new three.Group();
    const sleigh = ctx.model("sleigh.glb");
    if (!sleigh) return null;
    g.add(sleigh);
    const deer: THREE.Object3D[] = [];
    for (let row = 0; row < 4; row++) {
      for (const x of row === 3 ? [0] : [-0.62, 0.62]) {
        const d = ctx.model(row === 3 ? "reindeer-leader.glb" : "reindeer.glb");
        if (!d) continue;
        d.position.set(x, 0, 4 + row * 2.4);
        g.add(d);
        deer.push(d);
      }
    }
    // A little light of their own, so they show against a bright sky and at night.
    g.traverse((o) => {
      const m = (o as THREE.Mesh).material as
        THREE.MeshStandardMaterial | undefined;
      if (m?.name === "plain") {
        const own = m.clone();
        own.emissive.set(0x3a2a1c);
        (o as THREE.Mesh).material = own;
      }
    });
    return {
      g,
      run: (t: number) =>
        deer.forEach((d, i) => {
          const s = t * 9 + i * 1.9;
          d.position.y = 0.16 * Math.sin(s);
          d.rotation.x = 0.16 * Math.cos(s);
        }),
    };
  }
  ship.on("launch", () => {
    wait = 22;
    team?.w.remove();
    team = null;
  });
  /** The sleigh's flight, 17 s: the one thing here that moves every frame, so it has its beat while it flies. */
  function fly(ctx: ModCtx) {
    let before = performance.now();
    const step = (ms: number) => {
      const f = ctx.flight;
      if (!team) return;
      if (!f || !christmas()) {
        team.w.remove();
        team = null;
        wait = 22;
        return;
      }
      const dt = Math.min(0.1, (ms - before) / 1000);
      before = ms;
      t += dt * (f.effWarp > 0 ? 1 : 0);
      const k = t / FLIGHT;
      if (k >= 1) {
        team.w.remove();
        team = null;
        wait = 100 + Math.random() * 80;
        return;
      }
      if (!laughed && k > 0.4) {
        laughed = true;
        ctx.playSound("holidays.ho-ho-ho", { gain: 0.9, jitter: 0 });
      }
      const x = (k - 0.5) * WAY * side;
      const dip = (k - 0.5) ** 2; // down towards the ship, and up and away
      Object.assign(team.w.place, {
        east: x,
        north: 42 + 170 * dip,
        up: 20 + 420 * dip,
        heading: (Math.PI / 2) * side,
        pitch: Math.atan((840 * (k - 0.5)) / WAY),
        roll: 0.12 * Math.sin(ms * 0.0009),
      });
      team.run(ms / 1000);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  const pole = northPole(p, christmas);
  /** Once a second: what changes slowly, and when the sleigh is due. */
  const look = (ctx: ModCtx) => {
    calendar();
    weather();
    lights();
    const f = ctx.flight;
    if (!f) return;
    watchFlight(ctx);
    pole(ctx);
    if (!shown || shownFor !== displays()) {
      shown?.forEach((o) => o.remove());
      decorate(ctx);
    }
    if (!christmas()) {
      if (team) {
        team.w.remove();
        team = null;
        wait = 22;
      }
      return;
    }
    if (team) return;
    if (
      f.effWarp !== 1 ||
      f.mode === "destroyed" ||
      sound.singing ||
      --wait > 0
    )
      return;
    const made = harness(ctx);
    if (!made) {
      wait = Infinity;
      return;
    }
    made.g.scale.setScalar(2.2);
    team = {
      w: ctx.addObject(made.g, { from: "ship", east: 0, north: 0, up: 0 }),
      run: made.run,
    };
    t = 0;
    side = -side;
    laughed = false;
    ctx.playSound("holidays.sleigh-bells", { gain: 0.5, jitter: 0 });
    fly(ctx);
  };
  let timer: ReturnType<typeof setInterval> | null = null;
  const start = (_: unknown, ctx: ModCtx) => {
    timer ??= setInterval(() => look(ctx), 1000);
    look(ctx);
  };
  p.on("begin", start);
  p.on("launch", start);

  dressTitle(
    p,
    {
      snow: winter,
      hat: () => christmas() && p.option("dress"),
      sleigh: christmas,
    },
    harness,
  );
};
