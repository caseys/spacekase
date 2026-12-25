/**
 * Maps game state onto sound, once per frame. Continuous layers only (engines, wind, ambience, warp);
 * discrete one-shots (staging, touchdown, explosions, warnings) come from sim events, wired separately.
 *
 * Engines: generated lo/hi loops crossfaded by throttle (they carry the crackle), plus a procedural
 * brown-noise + sub-sine layer that follows the same throttle and gives size/low-end the samples lack.
 */
import { audio, Loop } from "./engine";
import { nature, type Place } from "./nature";
import { aircraft, type PlaneFrame } from "./aircraft";
import { EngineVoice } from "./engineVoice";
import type { PartDef } from "../vessel/catalog";
import type { EngineSound } from "../vessel/sound";
import { smooth } from "../terrain/height";

export type ExhaustKind = "kerolox" | "hydrolox" | "hypergolic" | "solid";

export interface AudioFrame {
  /** Map view: the camera is far from the vessel whatever `camDist` says. */
  mapView?: boolean;
  /** Heard from inside the cabin. */
  inside?: boolean;
  /** Sitting out in the air: an open cockpit or a seat. */
  exposed?: boolean;
  /** Riding in a sealed survival pod: it bounces where a ship would break. */
  pod?: boolean;
  /** Over water, not land: a crash there is a splash. */
  sea?: boolean;
  /** The battery is flat: the cabin's own hum stops. */
  dead?: boolean;
  /** On a world with air and ground: where the ship is, for the sound of the place (src/audio/nature.ts). */
  place?: Place | null;
  /** Its jets and propellers (src/audio/aircraft.ts); `thrusting` and `kind` are the rocket engines'. */
  plane?: PlaneFrame;
  /** Vessel destroyed: silence the continuous vessel sounds. */
  destroyed?: boolean;
  dt: number;
  thrusting: boolean; // snap.thrust > 0
  thrust: number; // N
  throttle: number; // 0..1 (the plume's, 1 for fixed-thrust engines)
  kind: ExhaustKind | null;
  /** What the biggest of them sounds like, if its part says. */ own?: EngineSound;
  density: number; // kg/m³ at the vessel
  atmosphere: boolean; // body has an atmosphere
  altitude: number; // m above ground
  q: number; // dynamic pressure, Pa
  mach: number;
  heatFlux: number; // W/m²
  camDist: number; // camera → vessel, m
  vesselSize: number; // m
  effWarp: number;
  rails: boolean;
  paused: boolean;
  fuel: number; // kg propellant left
  chute: number; // largest open fraction of any parachute
  landed: boolean;
  pad: { vent: boolean; deluge: boolean } | null;
  rcs: { on: boolean; frac: number; fire: number[] } | null;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/** A looping brown-noise source through a lowpass: the procedural rumble / wind / plasma body. */
class NoiseVoice {
  readonly gain: GainNode;
  readonly filter: BiquadFilterNode;
  constructor(
    bus: Parameters<typeof audio.input>[0],
    route: Parameters<typeof audio.input>[1],
    type: BiquadFilterType,
    brown = true,
  ) {
    const ctx = audio.ctx!;
    const n = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      last = brown ? (last + 0.02 * w) / 1.02 : w;
      d[i] = brown ? last * 3.5 : w * 0.5;
    }
    // Make the loop point seamless: crossfade the last 0.25 s into the first.
    const f = Math.floor(ctx.sampleRate * 0.25);
    for (let i = 0; i < f; i++) {
      const t = i / f;
      d[n - f + i] = d[n - f + i] * (1 - t) + d[i] * t;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopEnd = (n - f) / ctx.sampleRate;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = type;
    this.filter.frequency.value = 200;
    this.filter.Q.value = 0.7;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    src
      .connect(this.filter)
      .connect(this.gain)
      .connect(audio.input(bus, route));
    src.start();
  }
  set(freq: number, level: number, tc = 0.08) {
    const t = audio.ctx!.currentTime;
    this.filter.frequency.setTargetAtTime(freq, t, tc);
    this.gain.gain.setTargetAtTime(level, t, tc);
  }
}

interface EngineSet {
  lo: Loop | null;
  hi: Loop;
}

/** Now and then in space: [sound, level]. */
const SPACE_SOUNDS = [
  ["hull_tick", 0.35],
  ["hull_creak", 0.25],
  ["space_radio", 0.6],
] as const;

class World {
  private built = false;
  private engines = new Map<ExhaustKind, EngineSet>();
  private own = new EngineVoice();
  private hull!: Loop;
  private far!: Loop;
  private rumble!: NoiseVoice;
  private sub!: { osc: OscillatorNode; gain: GainNode };
  private windLo!: Loop;
  private windHi!: Loop;
  private windHull!: Loop;
  private windNoise!: NoiseVoice;
  private plasma!: NoiseVoice;
  private plasmaLoop!: Loop;
  private ambDay!: Loop;
  private ambCockpit!: Loop;
  private ambSpace!: Loop;
  private padDeluge!: Loop;
  private trench!: Loop;
  private chuteFlutter!: Loop;
  private ambHangar!: Loop;
  private openWind!: Loop;
  private all: Loop[] = [];
  private spaceT = 10;
  private spaceShots!: GainNode; // the odd space sounds go through this, so the map view's lift can change under them
  private rattle!: Loop;
  private clankT = 2;
  private puffT = 0;
  private burstT = 0;
  private delugeOn = false;
  private delugeUntil = Infinity;
  private wasChute = 0;
  last: AudioFrame | null = null;
  private wasThrusting = false;
  private thr = 0; // smoothed throttle
  private airS = 0; // smoothed air factor
  private lastKind: ExhaustKind = "kerolox";

  private build() {
    this.built = true;
    void audio.preload();
    for (const k of ["kerolox", "hydrolox", "hypergolic"] as const) {
      this.engines.set(k, {
        lo: audio.loop(`eng_${k}_lo`, "engines", "ext"),
        hi: audio.loop(`eng_${k}_hi`, "engines", "ext"),
      });
    }
    this.engines.set("solid", {
      lo: null,
      hi: audio.loop("eng_solid_loop", "engines", "ext"),
    });
    this.hull = audio.loop("eng_hull_vac", "engines", "hull");
    this.far = audio.loop("eng_far_crackle", "engines", "ext", 1.2);
    this.rumble = new NoiseVoice("engines", "hull", "lowpass");
    const ctx = audio.ctx!;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = 38;
    const sg = ctx.createGain();
    sg.gain.value = 0;
    osc.connect(sg).connect(audio.input("engines", "hull"));
    osc.start();
    this.sub = { osc, gain: sg };
    this.windLo = audio.loop("air_wind_lo", "atmos", "ext", 1);
    this.windHi = audio.loop("air_wind_hi", "atmos", "ext", 1);
    this.windHull = audio.loop("air_wind_hull", "atmos", "hull", 1);
    this.windNoise = new NoiseVoice("atmos", "ext", "bandpass", false);
    this.plasma = new NoiseVoice("atmos", "ext", "lowpass", false);
    this.plasmaLoop = audio.loop("reentry_roar", "atmos", "ext", 1);
    this.ambDay = audio.loop("amb_pad_day", "ambience", "ext", 2);
    this.ambCockpit = audio.loop("amb_cockpit", "ambience", "hull", 2);
    this.ambSpace = audio.loop("amb_space", "ambience", "hull", 2);
    this.padDeluge = audio.loop("pad_deluge", "ship", "ext", 0.8);
    this.trench = audio.loop("pad_trench_roar", "engines", "ext", 1);
    this.chuteFlutter = audio.loop("chute_flutter", "ship", "ext", 0.8);
    this.openWind = audio.loop("air_wind_lo", "atmos", "ext", 0.6);
    this.ambHangar = audio.loop("amb_hangar", "ambience", "ext", 2);
    this.rattle = audio.loop("hull_rattle", "ship", "hull", 0.8);
    this.rattle.start(0.05, 0);
    this.spaceShots = audio.ctx!.createGain();
    this.spaceShots.connect(audio.input("ambience", "hull"));
    for (const l of [
      this.padDeluge,
      this.trench,
      this.chuteFlutter,
      this.ambHangar,
      this.openWind,
    ]) {
      l.start(0.05, 0);
    }
    this.all = [
      this.hull,
      this.far,
      this.windLo,
      this.windHi,
      this.windHull,
      this.plasmaLoop,
      this.ambDay,
      this.ambCockpit,
      this.ambSpace,
      this.padDeluge,
      this.trench,
      this.chuteFlutter,
      this.ambHangar,
      this.rattle,
      this.openWind,
    ];
    for (const s of this.engines.values()) {
      if (s.lo) this.all.push(s.lo);
      this.all.push(s.hi);
    }
    for (const l of [
      this.hull,
      this.far,
      this.windLo,
      this.windHi,
      this.windHull,
      this.plasmaLoop,
      this.ambDay,
      this.ambCockpit,
      this.ambSpace,
    ]) {
      l.start(0.05, 0);
    }
    for (const s of this.engines.values()) {
      s.lo?.start(0.05, 0);
      s.hi.start(0.05, 0);
    }
  }

  /** A ship with these parts may light its engines soon: the sounds they bring, and those of what they burn, are loaded. */
  expect(parts: PartDef[]) {
    for (const { engine: e } of parts) {
      if (!e) continue;
      for (const m of [e, ...(e.modes ?? [])]) {
        if (m.sound) this.own.ready(m.sound);
        // (what each is taken to burn, and the sound that goes with it: as in render/rocket.ts and app/frameShips.ts)
        const burns =
          m.exhaust ?? e.exhaust ?? (e.throttleable ? "kerolox" : "solid");
        if (burns !== "jet")
          this.wantEngine(burns === "methalox" ? "hydrolox" : burns);
      }
    }
  }
  private wantEngine(kind: ExhaustKind) {
    for (const s of kind === "solid" ? ["loop"] : ["lo", "hi"])
      audio.want(`eng_${kind}_${s}`);
    audio.want(`eng_${kind}_ignite`);
    audio.want(`eng_${kind}_off`);
  }
  private distG = 1;
  /** How loud the ship's own sounds are for how far off it is seen from. */
  get level() {
    return this.distG;
  }
  update(f: AudioFrame) {
    if (!audio.ready) return;
    if (!this.built) this.build();
    this.last = f;
    this.ambHangar.set(0);
    const ctx = audio.ctx!;
    const k = 1 - Math.exp(-f.dt / 0.08);

    // Vessel destroyed: every continuous vessel sound fades out fast and stays out until the next flight.
    if (f.destroyed) {
      this.own.quiet();
      for (const l of this.all) l.set(0, 0.25);
      nature.quiet(0.8);
      aircraft.quiet(0.3);
      this.rumble.set(70, 0);
      this.windNoise.set(300, 0);
      this.plasma.set(300, 0);
      this.sub.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
      this.thr = 0;
      this.wasThrusting = false;
      this.wasChute = 0;
      this.delugeOn = false;
      this.delugeUntil = 0;
      return;
    }

    // Air: sqrt so sound thins out well before pressure does; no atmosphere = vacuum.
    const air = f.atmosphere ? clamp(Math.sqrt(f.density / 1.225)) : 0;
    this.airS = lerp(this.airS, air, 1 - Math.exp(-f.dt / 0.15));
    audio.setAir(this.airS, f.inside && !f.exposed);

    // ── engines ──
    const kind = f.kind ?? this.lastKind;
    if (f.kind) this.lastKind = f.kind;
    if (f.thrusting) this.wantEngine(kind);
    this.thr = lerp(this.thr, f.thrusting ? clamp(f.throttle) : 0, k);
    const on = f.thrusting ? 1 : 0;
    // (Its own is there once it is loaded; until then it has the usual one.)
    const own = this.own.update(
      f.thrusting,
      f.thrusting ? f.own : undefined,
      this.thr,
    );
    if (f.thrusting !== this.wasThrusting) {
      const usual = `eng_${kind}_${f.thrusting ? "ignite" : "off"}`;
      audio.play(this.own.turn(f.thrusting, f.fuel <= 0) ?? usual, {
        bus: "engines",
        route: "ext",
        gain: 0.9,
      });
      audio.play("eng_hull_ignite", {
        bus: "engines",
        route: "hull",
        gain: f.thrusting ? 0.8 : 0.3,
      });
      this.wasThrusting = f.thrusting;
    }
    const big = clamp(Math.log10(Math.max(f.thrust, 1e4) / 5e4) / 2.5); // 0 small … 1 huge
    const pitch = (0.92 + 0.16 * this.thr) / (1 + big * 0.18);
    for (const [kk, s] of this.engines) {
      const mine = kk === kind && !own ? 1 : 0;
      const g = on * mine;
      const mix = s.lo ? this.thr : 1; // 0 = all lo … 1 = all hi
      s.lo?.set(g * Math.cos((mix * Math.PI) / 2) * 1.0);
      s.hi.set(
        g * (s.lo ? Math.sin((mix * Math.PI) / 2) : 0.4 + 0.6 * this.thr),
      );
      s.lo?.setRate(pitch);
      s.hi.setRate(pitch);
    }
    // Hull (structure-borne): always there while thrusting, stronger when you're close or in vacuum.
    const near = 1 - smooth(f.vesselSize * 2, f.vesselSize * 14, f.camDist);
    const hullG =
      on *
      (0.25 + 0.75 * this.thr) *
      (0.35 + 0.65 * near) *
      (0.5 + 0.5 * (1 - this.airS));
    this.hull.set(hullG * 0.8);
    this.hull.setRate(pitch);
    // Far crackle: only for a distant camera, in air.
    this.far.set(
      on * smooth(f.vesselSize * 12, f.vesselSize * 60, f.camDist) * 0.7,
    );
    // Procedural low end follows thrust; heard through the hull so it survives vacuum.
    this.rumble.set(
      lerp(70, 260, this.thr) * (1 + big * 0.2),
      on * (0.3 + 0.7 * this.thr) * (0.25 + 0.5 * big),
    );
    const t = ctx.currentTime;
    this.sub.osc.frequency.setTargetAtTime(
      lerp(52, 30, big) * (0.9 + 0.2 * this.thr),
      t,
      0.1,
    );
    this.sub.gain.gain.setTargetAtTime(
      on * this.thr * (0.05 + 0.18 * big),
      t,
      0.1,
    );

    // ── wind / buffet (dynamic pressure) ──
    const qn = clamp(f.q / 30000); // ~max-Q at 30 kPa
    const wind = f.atmosphere ? smooth(50, 25000, f.q) : 0;
    this.windLo.set(wind * (1 - qn) * 0.55);
    this.windLo.setRate(0.9 + 0.3 * qn);
    this.windHi.set(wind * qn * 0.6);
    this.windHull.set(wind * 0.4 * (0.4 + 0.6 * near));
    this.windNoise.set(300 + 2200 * qn, wind * 0.12 * (0.4 + qn));

    // ── re-entry plasma ──
    const plasma = f.atmosphere ? smooth(2e4, 6e5, f.heatFlux) : 0;
    if (f.atmosphere && f.heatFlux > 5e3) audio.want("reentry_roar"); // well before it is heard
    this.plasma.set(lerp(300, 3500, plasma), plasma * 0.5);
    this.plasmaLoop.set(plasma * 0.9);
    this.plasmaLoop.setRate(0.85 + 0.3 * plasma);

    // ── ambience ──
    const ground = f.atmosphere ? 1 - smooth(300, 3000, f.altitude) : 0;
    const planes = f.plane ? aircraft.update(f.plane, f.dt) : 0;
    const quiet = 1 - Math.max(on, planes) * 0.8;
    // Worlds with air and ground have their own sound; elsewhere the one pad bed. Away from home the level leaves the
    // air out, so that only the air route thins it: Ochre's is faint but there.
    if (!f.place && ground > 0) audio.want("amb_pad_day");
    if (f.sea && f.altitude < 5000) audio.want("splash_");
    this.ambDay.set(f.place ? 0 : ground * this.airS * 0.23 * quiet);
    if (f.place) {
      nature.update(
        f.place,
        (1 - smooth(60, 1200, f.place.above)) *
          ((f.place.body ?? 0) === 0 ? this.airS : 1) *
          0.35 *
          quiet,
        f.place.above < 150 && !on && !planes && f.effWarp <= 4,
        f.dt,
      );
    } else nature.quiet(1.5);
    // Zoomed in close (camera within ~30 m of the vessel): the capsule's cabin hum, in air or not.
    const close = 1 - smooth(6, 35, f.camDist);
    const hum = Math.max(
      (1 - this.airS) * 0.5 * (0.4 + 0.6 * near),
      0.6 * close,
    );
    this.ambCockpit.set(f.dead ? 0 : f.exposed ? hum * 0.3 : hum); // no walls to hold it in the open
    // Out in the open, the wind past your head rises with the speed through the air.
    const speed =
      f.exposed && f.density > 0.01 ? Math.sqrt((2 * f.q) / f.density) : 0;
    this.openWind.set(smooth(3, 90, speed) * clamp(this.airS * 1.5) * 0.6);
    this.openWind.setRate(0.8 + 0.5 * clamp(speed / 120));
    // Near the engines while they burn: metal rattle, and the odd clank from the structure.
    this.rattle.set(on * this.thr * close * 0.55);
    this.clankT -= f.dt;
    if (on && close > 0.2 && this.clankT <= 0) {
      audio.play("hull_clank", {
        bus: "ship",
        route: "hull",
        gain: (0.4 + 0.6 * this.thr) * close,
        rate: 0.85 + Math.random() * 0.3,
      });
      this.clankT = 1.2 + Math.random() * 3.5 * (1.3 - this.thr);
    }
    // Space: the drone, and now and then the hull settling or a faint radio. Both come up while the music rests,
    // and the map view (which turns the whole world down) doesn't bury them.
    const rest = audio.musicResting;
    const lift = Math.max(1, 0.5 / this.distG);
    if (air < 0.5) {
      // still on the way up
      audio.want("amb_space");
      audio.want("space_radio");
    }
    this.ambSpace.set((1 - this.airS) * (1 - on) * (rest ? 1 : 0.55) * lift);
    this.spaceShots.gain.setTargetAtTime(lift, ctx.currentTime, 0.2); // as the world's own gain moves (setWarpDuck)
    this.spaceT -= f.dt;
    if (this.airS < 0.05 && !on && f.effWarp <= 1 && this.spaceT <= 0) {
      const [id, gain] =
        SPACE_SOUNDS[Math.floor(Math.random() * SPACE_SOUNDS.length)];
      audio.play(id, {
        out: this.spaceShots,
        gain,
        rate: 0.9 + Math.random() * 0.2,
      });
      this.spaceT = (rest ? 8 : 20) + Math.random() * (rest ? 12 : 25);
    }

    // ── pad: deluge until ~7 s after liftoff, trench roar under the plume ──
    const now = performance.now();
    this.padDeluge.set(
      f.pad?.deluge || (this.delugeOn && now < this.delugeUntil) ? 0.5 : 0,
    );
    if (!f.pad && now > this.delugeUntil) this.delugeOn = false;
    this.trench.set(
      on *
        (1 - smooth(5, 45, f.altitude)) *
        (f.landed || f.pad ? 1 : 0.7) *
        this.thr *
        0.8,
    );

    // ── parachute: canopy flutter follows how open it is; a snap when one first opens ──
    this.chuteFlutter.set(f.chute * clamp(this.airS * 2) * 0.8);
    if (f.chute > 0.02 && this.wasChute <= 0.02)
      audio.play("chute_deploy", { bus: "ship", route: "ext" });
    this.wasChute = f.chute;

    // ── RCS: a puff per firing tick, rate-limited; sustained firing adds a burst. Hull-borne, so it works in vacuum ──
    this.puffT -= f.dt;
    this.burstT -= f.dt;
    const m = f.rcs?.on ? Math.max(0, ...f.rcs.fire.map(Math.abs)) : 0;
    if (m > 0.05 && f.effWarp <= 1) {
      if (this.puffT <= 0) {
        audio.play("rcs_puff", {
          bus: "ship",
          route: "hull",
          gain: 0.3 + 0.7 * m,
          rate: 0.9 + Math.random() * 0.25,
        });
        audio.play("rcs_puff", {
          bus: "ship",
          route: "ext",
          gain: 0.25 + 0.5 * m,
        });
        this.puffT = 0.12 + Math.random() * 0.12;
      }
      if (m > 0.5 && this.burstT <= 0) {
        audio.play("rcs_burst", { bus: "ship", route: "hull", gain: 0.6 });
        this.burstT = 0.7;
      }
    }

    // Rails warp: nothing external at high rates; physics warp just ducks the world a touch.
    // Zoomed out, the whole world gets quieter: full up to ~15 vessel lengths, down to ~12% by 600 (map view counts as far).
    const rel = f.mapView ? Infinity : f.camDist / Math.max(1, f.vesselSize);
    const tFar = clamp(Math.log(Math.max(rel, 1) / 15) / Math.log(40));
    this.distG = lerp(this.distG, 1 - 0.88 * tFar, 1 - Math.exp(-f.dt / 0.25));
    audio.setWarpDuck(
      this.distG * (f.rails && f.effWarp > 1 ? 0.15 : f.effWarp > 1 ? 0.6 : 1),
    );
  }

  /** Sim events that drive continuous pad sounds. */
  padEvent(type: "deluge" | "liftoff") {
    if (type === "deluge") {
      this.delugeOn = true;
      this.delugeUntil = Infinity;
    } else this.delugeUntil = performance.now() + 7000;
  }
  /** Hangar / editor: world loops go quiet, the hangar room tone fades in (or out). */
  hangar(on: boolean) {
    if (!audio.ready) return;
    this.own.quiet();
    if (!this.built) this.build();
    for (const l of this.all) l.set(0, 0.2);
    if (on) {
      audio.want("amb_hangar");
      nature.quiet(0.6);
      aircraft.quiet();
    }
    audio.ship(null);
    this.ambHangar.set(on ? 0.8 : 0, 0.5);
    this.wasThrusting = false;
  }
}

export const world = new World();
