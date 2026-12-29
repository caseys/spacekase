/**
 * The sound of the worlds with air and ground. Home, and Thalassa after it: a bed for the place you are (meadow,
 * forest, mountain, coast, open sea, city), the season and day or night, with an animal call now and then at home.
 * Each of the others has its own by day, by night and in the cold, with its plants and ice heard now and then. Only
 * what can be heard is fetched and held in memory. Each world also has a voice: the colour of its wind, and on the
 * richer sound levels a hum and a tone of its own.
 */
import { audio, Loop, Steady, type Point, type Route } from "./engine";
import { soundLevel } from "../quality";
import { cities, sampleTerrain, smooth } from "../terrain/height";
import { townsBy } from "../terrain/towns";
import { siteDistance } from "../terrain/sites";
import { airWarmth, BODIES, type Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";

export type SeasonName = "spring" | "summer" | "fall" | "winter";
const SEASONS: SeasonName[] = ["spring", "summer", "fall", "winter"];

/** Worlds unlike home, by name: their clips are `nat_<this>_{day|night|winter}`. */
const OWN: Record<string, string> = {
  Nimbus: "nimbus",
  Nebula: "nebula",
  Ochre: "ochre",
  Rime: "rime",
};
/** A world from a mod sounds like the one of ours it looks like. Home, where none is. */
const LIKE: Partial<Record<Body["look"], string>> = {
  cloud: "Nimbus",
  desert: "Ochre",
  ice: "Rime",
  iceocean: "Rime",
};
export const soundsLike = (b: Body) =>
  b.paint ? (LIKE[b.look] ?? "Tellus") : b.name;

export interface Place {
  /** Which world: its number and name. Home where left out. */
  body?: number;
  name?: string;
  /** Planet-fixed unit direction of the ship, and the planet's radius (m). */
  dir: Vec3;
  R: number;
  /** Metres of the ship above the ground or sea below it (the frame's own altitude is above sea level). */
  above: number;
  /** Sine of the sun's height above the horizon there. */
  sun: number;
  season: { name: SeasonName; through: number };
  /** 0..1, how hard it is snowing (or dust is falling), and raining; and how much snow lies. */
  snowing: number;
  raining: number;
  lying: number;
  /** Heard from inside the cabin, where the rain drums on the hull. */
  roof: boolean;
  /** Heard from inside a suit's helmet. */
  helmet?: boolean;
  /** On the ground: where there is no air, the world is heard only then, through the hull. */
  landed?: boolean;
}

/** A world's voice: its wind's band against home's, a hum (Hz, how loud) and a tone over it (times the hum's pitch). */
export interface Voice {
  wind: number;
  hum: number;
  level: number;
  tone: number;
}
const VOICES: Record<string, Voice> = {
  Tellus: { wind: 1, hum: 82, level: 0.016, tone: 3 / 2 },
  Nimbus: { wind: 0.65, hum: 58, level: 0.04, tone: 6 / 5 },
  Ochre: { wind: 1.45, hum: 96, level: 0.024, tone: 4 / 3 },
  Rime: { wind: 1.25, hum: 110, level: 0.022, tone: 16 / 9 },
  Thalassa: { wind: 0.8, hum: 73, level: 0.032, tone: 5 / 4 },
  Nebula: { wind: 1.6, hum: 65, level: 0.028, tone: 45 / 32 },
};
const within = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** A world's voice by name, else worked out from how thick and how warm its air is. */
export function voiceOf(b: Body): Voice {
  const own = VOICES[b.name];
  if (own) return own;
  const a = b.atmosphere;
  // (No air: only what the ground sends up through the hull, a little different from world to world.)
  if (!a)
    return { wind: 1, hum: 44 + ((b.id * 7) % 24), level: 0.03, tone: 3 / 2 };
  const thick = a.seaLevelDensity / 1.225;
  const warm = airWarmth(b, a).ground;
  const heat = Math.sqrt(warm / 288);
  return {
    wind: within(heat / thick ** 0.25, 0.55, 1.7),
    hum: within(78 * heat, 45, 130),
    level: 0.016 + 0.02 * Math.min(1, thick),
    tone: warm > 340 ? 45 / 32 : warm < 230 ? 16 / 9 : 5 / 4,
  };
}
/** The band of a world's wind noise, as a multiple of home's: for the wind (audio/world.ts). body: its number. */
export const windColour = (body = 0) => voiceOf(BODIES[body]).wind;

/** The hum and the tone over it: two oscillators into one gain. */
class Drone extends Steady {
  private oscs: OscillatorNode[] = [];
  constructor(
    route: Route,
    private voice: Voice,
  ) {
    super(audio, "ambience", route);
  }
  protected begin(t: number) {
    const ctx = audio.ctx!;
    const hum = new OscillatorNode(ctx, { frequency: this.voice.hum });
    // (The tone is at half the hum's strength, by its wave: no gain of its own.)
    const tone = new OscillatorNode(ctx, {
      frequency: this.voice.hum * this.voice.tone,
      periodicWave: new PeriodicWave(ctx, {
        imag: [0, 0.5],
        disableNormalization: true,
      }),
    });
    this.oscs = [hum, tone];
    for (const o of this.oscs) {
      o.connect(this.gain);
      o.start(t);
    }
  }
  protected cease(t: number) {
    for (const o of this.oscs) o.stop(t);
    this.oscs = [];
  }
}

let hissing: AudioBuffer | null = null;
/** A second noise, each ear its own, so the world sounds wide. */
class Wide extends Steady {
  private src: AudioBufferSourceNode | null = null;
  private filter: BiquadFilterNode;
  constructor(route: Route, voice: Voice) {
    super(audio, "ambience", route);
    this.filter = new BiquadFilterNode(audio.ctx!, {
      type: "bandpass",
      frequency: 520 * voice.wind,
      Q: 0.8,
    });
    this.filter.connect(this.gain);
  }
  protected begin(t: number) {
    const ctx = audio.ctx!;
    if (!hissing) {
      hissing = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = hissing.getChannelData(c);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() - 0.5;
      }
    }
    this.src = new AudioBufferSourceNode(ctx, { buffer: hissing, loop: true });
    this.src.connect(this.filter);
    this.src.start(t);
  }
  protected cease(t: number) {
    this.src?.stop(t);
    this.src = null;
  }
}

export type Kind =
  "meadow" | "forest" | "mountain" | "shore" | "ocean" | "city";
/** The ground there: height (m over the sea, negative under it), the share of water round about, and how much of a city. */
export interface Ground {
  height: number;
  water: number;
  city: number;
  /** 1 on the concrete round a launch site. */
  built: number;
}

export function survey(dir: Vec3, R: number, body = 0): Ground {
  const h = (d: Vec3) => sampleTerrain(body, d, R).h;
  // Eight looks 350 m round about, for the coast.
  const up: Vec3 = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const norm = (v: Vec3): Vec3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const e1 = norm(cross(up, dir));
  const e2 = cross(dir, e1);
  const k = 350 / R;
  let wet = 0;
  for (let i = 0; i < 8; i++) {
    const c = Math.cos((i * Math.PI) / 4) * k;
    const s = Math.sin((i * Math.PI) / 4) * k;
    if (
      h(
        norm([
          dir[0] + e1[0] * c + e2[0] * s,
          dir[1] + e1[1] * c + e2[1] * s,
          dir[2] + e1[2] * c + e2[2] * s,
        ]),
      ) < 0
    ) {
      wet++;
    }
  }
  let city = 0;
  for (const c of body === 0 ? [...cities(), ...townsBy(dir)] : []) {
    const d =
      Math.hypot(dir[0] - c.dir[0], dir[1] - c.dir[1], dir[2] - c.dir[2]) * R;
    city = Math.max(city, 1 - smooth(c.r, c.r + 1500, d));
  }
  const built = 1 - smooth(120, 400, siteDistance(body, dir, R));
  return { height: h(dir), water: wet / 8, city, built };
}

/** How much of each kind of place this is: the parts add up to 1. */
export function kinds(g: Ground): Record<Kind, number> {
  const ocean = g.height < 0 ? smooth(0.75, 1, g.water) : 0;
  const shore =
    g.height < 0
      ? 1 - ocean
      : smooth(0, 0.25, g.water) * (1 - smooth(20, 80, g.height));
  const land = 1 - ocean - shore;
  const city = land * g.city;
  const wild = land - city;
  const mountain = wild * smooth(900, 1600, g.height);
  const forest = (wild - mountain) * smooth(120, 300, g.height);
  return {
    meadow: wild - mountain - forest,
    forest,
    mountain,
    shore,
    ocean,
    city,
  };
}

/** The season, sharing the first and last of it with its neighbours. */
function seasons(name: SeasonName, through: number): [SeasonName, number][] {
  const EDGE = 0.15;
  const i = SEASONS.indexOf(name);
  const [other, w] =
    through < EDGE
      ? [SEASONS[(i + 3) % 4], 0.5 * (1 - through / EDGE)]
      : [SEASONS[(i + 1) % 4], 0.5 * Math.max(0, 1 - (1 - through) / EDGE)];
  return [
    [name, 1 - w],
    [other, w],
  ];
}

function clip(kind: Kind, season: SeasonName, time: "day" | "night") {
  if (kind === "meadow" || kind === "forest")
    return `nat_${kind}_${season}_${time}`;
  // High places and the water sound much the same from spring to fall; a city all year.
  return kind !== "city" && season === "winter"
    ? `nat_${kind}_winter`
    : `nat_${kind}_${time}`;
}

/** Worlds where what falls has a sound of its own (scripts/make-alien-rain.py): rain like ours, or their snow and dust. */
const RAINS = new Set(["Thalassa"]);
const FALLS = new Set(Object.keys(OWN));
/**
 * What falls, by what it falls on and how hard: open ground, water, trees, sand, puddled concrete, snow; and the hull
 * overhead from inside. As beds(): how loud each is.
 */
export function falls(
  g: Ground,
  p: Pick<Place, "name" | "snowing" | "raining" | "lying" | "roof">,
): Map<string, number> {
  const power = new Map<string, number>();
  const add = (id: string, w: number) => {
    if (w > 0.001) power.set(id, (power.get(id) ?? 0) + w);
  };
  const name = p.name ?? "";
  if (FALLS.has(name)) add(`nat_${OWN[name]}_fall`, 0.8 * p.snowing);
  const much = smooth(0.01, 0.35, p.raining);
  if (much > 0) {
    const from = RAINS.has(name)
      ? `nat_${name.toLowerCase()}_rain`
      : "nat_rain";
    const hard = smooth(0.3, 0.85, p.raining);
    const k = kinds(g);
    // Light and hard rain on something, and how much of it there is here.
    const on = (id: string, share: number) => {
      add(`${id}_lo`, much * share * (1 - hard));
      add(`${id}_hi`, much * share * hard);
    };
    const land = 1 - k.ocean - 0.5 * k.shore;
    const snow = land * p.lying;
    const bare = 1 - p.lying;
    const concrete = Math.max(g.built, 0.7 * k.city) * land * bare;
    const wild = land * bare - concrete;
    const trees = Math.min(wild, k.forest * bare * (1 - g.built));
    const sand = Math.min(wild - trees, 0.5 * k.shore * bare);
    on(`${from}_water`, k.ocean + 0.5 * k.shore);
    on(from, wild - trees - sand);
    add("nat_rain_snow", much * snow);
    // (Those with one sound have some of the downpour behind it when it pours.)
    for (const [id, share] of [
      ["nat_rain_trees", trees],
      ["nat_rain_sand", sand],
      ["nat_rain_puddles", concrete],
    ] as const) {
      add(id, much * share * (1 - 0.5 * hard));
      add(`${from}_hi`, much * share * 0.5 * hard);
    }
    if (p.roof) add("nat_rain_hull", much * (0.3 + 0.7 * hard));
  }
  for (const [id, w] of power) power.set(id, Math.sqrt(w));
  return power;
}

/** The beds to play and how loud each is (equal power: the squares add up to about 1). */
export function beds(
  g: Ground,
  p: Pick<Place, "name" | "sun" | "season" | "snowing" | "raining">,
): Map<string, number> {
  const power = new Map<string, number>();
  const add = (id: string, w: number) => {
    if (w > 0.001) power.set(id, (power.get(id) ?? 0) + w);
  };
  const day = smooth(-0.1, 0.15, p.sun);
  const hush = 1 - 0.5 * Math.max(p.snowing, p.raining);
  const own = OWN[p.name ?? ""];
  const mix = seasons(p.season.name, p.season.through);
  if (own) {
    for (const [season, s] of mix) {
      if (season === "winter") add(`nat_${own}_winter`, s * hush);
      else {
        add(`nat_${own}_day`, s * day * hush);
        add(`nat_${own}_night`, s * (1 - day) * hush);
      }
    }
  } else {
    for (const [kind, k] of Object.entries(kinds(g)) as [Kind, number][]) {
      for (const [season, s] of mix) {
        add(clip(kind, season, "day"), k * s * day * hush);
        add(clip(kind, season, "night"), k * s * (1 - day) * hush);
      }
    }
  }
  add(own ? `nat_${own}_winter` : "nat_mountain_winter", 0.25 * p.snowing);
  for (const [id, w] of power) power.set(id, Math.sqrt(w));
  return power;
}

interface Now {
  k: Record<Kind, number>;
  season: SeasonName;
  day: number;
  night: number;
}
/**
 * Animals, plants and ice now and then: how often (seconds, roughly), how much this is the place and time for them,
 * and on which worlds (home, where left out).
 */
const CALLS: {
  id: string;
  every: number;
  when: (n: Now) => number;
  on?: string[];
}[] = [
  {
    id: "owl",
    every: 45,
    when: ({ k, season, night }) =>
      night * (season === "summer" ? 0.4 : 1) * (k.forest + 0.4 * k.meadow),
  },
  {
    id: "wolf",
    every: 100,
    when: ({ k, season, night }) =>
      season === "winter" ? night * (k.forest + k.mountain) : 0,
  },
  {
    id: "geese",
    every: 70,
    when: ({ k, season, day }) =>
      season === "fall" ? day * (k.meadow + k.shore) : 0,
  },
  {
    id: "crow",
    every: 45,
    when: ({ k, season, day }) =>
      season === "fall" || season === "winter"
        ? day * (k.meadow + k.forest + k.city)
        : 0,
  },
  {
    id: "woodpecker",
    every: 35,
    when: ({ k, season, day }) =>
      season === "spring" || season === "summer" ? day * k.forest : 0,
  },
  { id: "gull", every: 25, when: ({ k, day }) => day * k.shore },
  {
    id: "chime",
    every: 28,
    when: ({ night }) => 0.6 + 0.4 * night,
    on: ["Nimbus", "Nebula"],
  },
  {
    id: "spore",
    every: 40,
    when: ({ day }) => 0.5 + 0.3 * day,
    on: ["Nimbus", "Nebula"],
  },
  { id: "whistle", every: 35, when: () => 0.8, on: ["Ochre"] },
  {
    id: "creak",
    every: 45,
    when: ({ night }) => 0.6 + 0.4 * night,
    on: ["Rime"],
  },
];

/** m: a bolt no farther off is heard to crack. */
const CRACKS = 3500;

class Nature {
  private on = new Map<string, { loop: Loop; silent: number }>();
  private wait = new Map<string, number>();
  private ground: Ground | null = null;
  private at: Vec3 = [0, 0, 0];
  private body = 0;

  private layer: {
    key: string;
    level: number;
    drone: Drone;
    wide: Wide | null;
  } | null = null;

  /** The world's hum and tone, on the sound levels that have them. level: as for update. */
  private voice(p: Place, b: Body, level: number) {
    const rich = soundLevel();
    const air = !!b.atmosphere;
    const g =
      (rich && (air || p.landed) ? Math.min(1, level / 0.35) : 0) *
      (air && p.helmet ? 1 / 3 : 1);
    const route: Route = air ? "ext" : "hull";
    const key = `${b.id} ${rich}`;
    if (this.layer && this.layer.key !== key) this.hush(1.5);
    if (!this.layer) {
      if (!audio.ctx || g <= 0) return;
      const v = voiceOf(b);
      this.layer = {
        key,
        level: v.level,
        drone: new Drone(route, v),
        wide: rich === 2 && air ? new Wide(route, v) : null,
      };
    }
    this.layer.drone.set(this.layer.level * g, 0.6);
    this.layer.wide?.set(this.layer.level * 1.6 * g, 0.6);
  }
  private hush(fade: number) {
    this.layer?.drone.end(fade);
    this.layer?.wide?.end(fade);
    this.layer = null;
  }

  /** Once a frame on a world with a sound. level: 0..1, how near the ground you are and how quiet it is around you. */
  update(p: Place, level: number, calls: boolean, dt: number) {
    let want = new Map<string, number>();
    const b = BODIES[p.body ?? 0];
    const air = !!b.atmosphere;
    this.voice(p, b, level);
    // A mod's world borrows the sounds of one of ours: run a little faster or slower, by its own wind.
    const rate = b.paint ? within(voiceOf(b).wind ** 0.25, 0.85, 1.15) : 1;
    if (air && level > 0.001) {
      if (
        !this.ground ||
        this.body !== (p.body ?? 0) ||
        Math.hypot(
          p.dir[0] - this.at[0],
          p.dir[1] - this.at[1],
          p.dir[2] - this.at[2],
        ) *
          p.R >
          100
      ) {
        this.at = [...p.dir];
        this.body = p.body ?? 0;
        this.ground = survey(p.dir, p.R, this.body);
      }
      want = beds(this.ground, p);
      for (const [id, w] of falls(this.ground, p)) want.set(id, w);
    }
    for (const [id, w] of want) {
      if (w < 0.05 || this.on.has(id)) continue;
      audio.want(id);
      const loop = audio.loop(
        id,
        "ambience",
        id === "nat_rain_hull" ? "hull" : "ext",
        3,
      );
      this.on.set(id, { loop, silent: 0 });
    }
    for (const [id, o] of this.on) {
      const g = (want.get(id) ?? 0) * level;
      o.loop.set(g, 0.6);
      o.loop.setRate(rate);
      o.silent = g > 0.001 ? 0 : o.silent + dt;
      if (o.silent > 20) this.drop(id, 0.4);
    }
    if (!calls || !air || !this.ground || level < 0.05) {
      this.level = 0;
      this.rolls = [];
      return;
    }
    this.thunder(p, level, dt);
    if (p.snowing > 0.2 || p.raining > 0.1) return;
    const day = smooth(-0.1, 0.15, p.sun);
    const now: Now = {
      k: kinds(this.ground),
      season: p.season.name,
      day,
      night: 1 - day,
    };
    for (const c of CALLS) {
      if (!(c.on ?? ["Tellus"]).includes(p.name ?? "Tellus")) continue;
      const here = c.when(now);
      if (here < 0.3) continue;
      let t = this.wait.get(c.id) ?? 4 + Math.random() * c.every;
      t -= dt;
      if (t < 8) audio.want(`nat_call_${c.id}`);
      if (t <= 0) {
        audio.play(`nat_call_${c.id}`, {
          bus: "ambience",
          route: "ext",
          at: audio.around(),
          event: true,
          gain: here * level,
          rate: 0.92 + Math.random() * 0.16,
        });
        t = c.every * (0.5 + Math.random());
      }
      this.wait.set(c.id, t);
    }
  }

  /** Thunder on its way: s until it is here, how loud, and where from. */
  private rolls: { in: number; off: number; to: Point; bolt: boolean }[] = [];
  /** Lightning struck (render/lightning.ts): off: m away; to: which way. Its thunder comes when the sound has. */
  struck(all: readonly { off: number; to: Point; bolt: boolean }[]) {
    if (!this.level) return;
    for (const { off, to, bolt } of all) {
      this.rolls.push({ in: off / 340, off, to, bolt });
      audio.want(this.roll);
      if (bolt && off < CRACKS) audio.want("nat_call_crack");
    }
  }
  private roll = "nat_call_thunder";
  private thunder(p: Place, level: number, dt: number) {
    this.level = level;
    this.roll = p.name === "Nebula" ? "nat_call_storm" : "nat_call_thunder";
    this.rested += dt;
    for (const r of this.rolls) r.in -= dt;
    const here = this.rolls.filter((r) => r.in <= 0);
    if (!here.length) return;
    this.rolls = this.rolls.filter((r) => r.in > 0);
    // (Rolls far off run into each other: one at a time is enough.)
    const r = here.reduce((a, b) => (b.off < a.off ? b : a));
    const close = r.bolt && r.off < CRACKS;
    if (!close && this.rested < 7) return;
    this.rested = 0;
    const o = {
      bus: "ambience",
      route: "ext",
      at: audio.heading(r.to),
    } as const;
    const loud = 1 - smooth(1500, 24_000, r.off);
    if (close)
      audio.play("nat_call_crack", {
        ...o,
        event: true,
        gain: (1.4 - r.off / 4000) * level * 3,
        rate: 0.9 + Math.random() * 0.2,
      });
    audio.play(this.roll, {
      ...o,
      gain: (0.25 + 1.1 * loud) * level * 2,
      rate: 0.85 + Math.random() * 0.2,
      delay: close ? 0.5 : 0,
    });
  }
  private level = 0;
  private rested = 60;

  private drop(id: string, fade: number) {
    this.on.get(id)?.loop.end(fade);
    this.on.delete(id);
    audio.unload(id);
  }

  /** Fade it all out and let it go (the ship is lost, the hangar, another world). */
  quiet(fade: number) {
    this.hush(fade);
    this.level = 0;
    this.rolls = [];
    for (const id of [...this.on.keys()]) this.drop(id, fade);
  }
}

export const nature = new Nature();
