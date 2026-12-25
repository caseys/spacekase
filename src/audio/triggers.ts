/**
 * One-shot sounds: sim events (via onSimEvent), HUD / keyboard feedback, and the editor.
 * Continuous layers live in world.ts. Everything here is fire-and-forget through audio.play().
 */
import { burst, suitSound } from "./suit";
import { cockpitSound } from "./cockpit";
import { audio, type PlayOpts, type Point } from "./engine";
import { pings } from "./pings";
import { world } from "./world";
import { aircraft } from "./aircraft";
import { onSimEvent } from "../sim/events";
import { blastGrade, blowSpeed, laterBlasts } from "../sim/blast";
import { actionOf } from "../ui/bindings";
import { forField } from "../ui/keys";
import { initHazardVoice } from "./hazardVoice";

const SPEED_OF_SOUND = 340;

/** Not again within `gap` seconds: parts come off in bunches, and a flat battery can flicker. */
const heard = new Map<string, number>();
function once(id: string, gap: number) {
  const now = performance.now() / 1000;
  if (now - (heard.get(id) ?? -Infinity) < gap) return false;
  heard.set(id, now);
  return true;
}

/** Metal giving way: it comes through the structure, and through the air if there is any. */
function wreck(id: string, gap: number) {
  if (!once(id, gap)) return;
  audio.play(id, { bus: "ship", route: "hull" });
  const f = world.last;
  if (!f || (f.atmosphere && f.density > 0.02))
    audio.play(id, { bus: "ship", route: "ext", gain: 0.6 });
}

/** How loud an explosion is so far off (m) through air: it rolls on for kilometres, and never quite goes for whoever's ship it was. */
const carries = (far: number) =>
  Math.max(0.2, Math.min(1, (150 / Math.max(1, far)) ** 0.35));
/** m within which the explosion of a ship that isn't the one flown is heard through air. */
const HEARD = 10_000;
let lastBlast = { t: -Infinity, at: { x: 0, y: 0, z: 0 } };
/** Another ship goes up at a place of the scene: heard from there, as late and as faint as it is far. Told twice of one, it sounds once. */
export function blastFrom(at: Point, fuel: number, air: boolean) {
  const now = performance.now();
  const was = lastBlast.at;
  const off = Math.hypot(at.x - was.x, at.y - was.y, at.z - was.z);
  if (now - lastBlast.t < 400 && off < 100) return;
  lastBlast = { t: now, at };
  const { x, y, z } = audio.near(at);
  const far = Math.hypot(x, y, z);
  audio.from(audio.toward(at), () => {
    if (!air || far < 100)
      audio.play("boom_vacuum", {
        bus: "effects",
        route: "hull",
        gain: Math.min(0.8, 40 / Math.max(20, far)),
      });
    if (!air || far > HEARD) return;
    const delay = far / SPEED_OF_SOUND;
    const gain = carries(far);
    const ext = { bus: "effects", route: "ext" } as const;
    const big = fuel > 8000 ? "large" : fuel > 800 ? "medium" : "small";
    audio.play(`boom_${big}`, { ...ext, delay, gain });
    audio.play("blast_whoomp", { ...ext, delay: delay + 0.03, gain });
    for (const wait of laterBlasts(fuel))
      audio.play("boom_tank", { ...ext, delay: delay + wait, gain });
  });
}

/** reason: the sim's, which tells a blow (the ground, water, another ship) from burning or breaking up. */
function explode(delay: number, reason = "") {
  const f = world.last;
  const air = f ? f.atmosphere && f.density > 0.02 : true;
  const fuel = f?.fuel ?? 1000;
  // the same grade as the picture (src/sim/blast.ts): speed counts only for a blow on the ground
  const grade = blastGrade(
    /^(impact|fell|hit the ground)/.test(reason) ? blowSpeed(reason) : 0,
    fuel,
  );
  // the shock front runs along the ground, as in the picture: when it went off under 30 m up
  const nearGround = !!f?.landed || (f?.altitude ?? 1e9) < 30;
  const far = f?.camDist ?? 0;
  let d = (air ? far / SPEED_OF_SOUND : 0) + delay;
  // Through air it carries, however far off the rest of the ship's sounds would be faint.
  const loud = air ? carries(far) / world.level : 1;
  const play = (id: string, o: PlayOpts) =>
    audio.play(id, { ...o, gain: (o.gain ?? 1) * loud });
  const route = air ? ("ext" as const) : ("hull" as const);
  if (/^(impact|fell|hit the ground)/.test(reason)) {
    // the blow is heard first, then what it sets off
    if (f?.sea)
      play("splash_big", {
        bus: "ship",
        route,
        delay: d,
        gain: 1.3,
        rate: 0.8,
      });
    play(f?.sea ? "part_torn" : "crash_ground", {
      bus: "ship",
      route,
      delay: d,
    });
    d += 0.18;
  } else if (reason.startsWith("run into")) {
    play("crash_ground", {
      bus: "ship",
      route: "hull",
      delay: d,
      rate: 1.2,
    });
    play("part_torn", { bus: "ship", route: "hull", delay: d + 0.1 });
    d += 0.18;
  } else if (reason === "aero")
    play("part_torn", { bus: "ship", route, delay: d });
  // the break-up: whole parts have their own sounds (part_torn), chunks and shards do not
  const shatter =
    grade === 2 ? "shatter_big" : grade === 1 ? "shatter_small" : "";
  if (!air) {
    play("boom_vacuum", { bus: "ship", route: "hull", delay: d });
    // thin and quick: only what comes through the structure
    play("blast_crack", {
      bus: "ship",
      route: "hull",
      delay: d,
      gain: 0.4,
      rate: 1.5,
    });
    if (shatter) play(shatter, { bus: "ship", route: "hull", delay: d + 0.05 });
    pings(f?.camDist ?? 60);
    return;
  }
  const id =
    fuel > 8000 ? "boom_large" : fuel > 800 ? "boom_medium" : "boom_small";
  play(id, { bus: "ship", route: "ext", delay: d });
  play("blast_crack", { bus: "ship", route: "ext", delay: d });
  play("blast_crack", {
    bus: "ship",
    route: "hull",
    delay: d,
    gain: 0.5,
  });
  play("blast_whoomp", {
    bus: "ship",
    route: "ext",
    delay: d + 0.03,
    gain: Math.min(1, 0.45 + fuel / 16000),
  });
  if (nearGround)
    play("blast_shock", {
      bus: "ship",
      route: "ext",
      delay: d + 0.12,
    });
  if (shatter) {
    play(shatter, { bus: "ship", route: "ext", delay: d + 0.05 });
    play(shatter, {
      bus: "ship",
      route: "hull",
      delay: d + 0.05,
      gain: 0.5,
    });
  }
  play("boom_vacuum", {
    bus: "ship",
    route: "hull",
    delay: d,
    gain: 0.7,
  });
  // the tanks that go up after the first blast, at the times the picture shows them: a crack and a smaller fireball each
  for (const wait of laterBlasts(fuel)) {
    const later = d + wait;
    play("boom_tank", { bus: "ship", route: "ext", delay: later });
    play("blast_crack", {
      bus: "ship",
      route: "ext",
      delay: later,
      gain: 0.55,
      rate: 1.1,
    });
    play("blast_whoomp", {
      bus: "ship",
      route: "ext",
      delay: later + 0.03,
      gain: 0.35,
      rate: 1.2,
    });
  }
  play("fire_whoosh", { bus: "ship", route: "ext", delay: d + 0.1 });
  play("debris_clatter", {
    bus: "ship",
    route: "ext",
    delay: d + 1.2 + Math.random() * 0.8,
    gain: 0.8,
  });
}

/**
 * A cold tank's relief valve letting off (the puff in render/venting.ts): a soft breath, kept quiet and minor because it
 * goes on and on. In air it is heard through the air (the `ext` route lets it go in thin air and silences it in a
 * vacuum), and the valve's own tick comes through the hull. size: the valve's radius, m; thick: the air, 0..1.
 */
export function ventBreath(size: number, thick: number) {
  if (!audio.ready) return;
  const big = Math.min(3, Math.max(0.8, size));
  const len =
    (0.7 + 0.8 * thick) * (0.8 + 0.4 * Math.random()) * Math.sqrt(big);
  const hi = (3200 / Math.sqrt(big)) * (0.8 + 0.4 * Math.random());
  const air = audio.input("ship", "ext");
  burst({
    type: "bandpass",
    freq: hi,
    to: hi * 0.6,
    q: 0.6,
    gain: 0.05,
    attack: 0.18,
    len,
    out: air,
  });
  burst({
    type: "lowpass",
    freq: 700,
    q: 0.5,
    gain: 0.04,
    attack: 0.25,
    len: len * 1.2,
    out: air,
  });
  burst({
    type: "highpass",
    freq: 2000,
    gain: 0.02,
    attack: 0.002,
    len: 0.03,
    out: audio.input("ship", "hull"),
  });
}

export function initTriggers() {
  initHazardVoice();
  audio.onUnlock(() =>
    world.hangar(document.body.classList.contains("editing")),
  );
  onSimEvent((e) => {
    switch (e.type) {
      case "countdown":
        audio.play("ui_warn_generic", { bus: "ui", gain: 0.7 });
        break;
      case "umbilical":
        audio.play("pad_umbilical", { bus: "ship", route: "ext" });
        break;
      case "deluge":
        world.padEvent("deluge");
        break;
      case "clampRelease":
        audio.play("pad_release", { bus: "ship", route: "ext" });
        audio.play("pad_release", {
          bus: "ship",
          route: "hull",
          gain: 0.6,
          rate: 0.8,
        });
        break;
      case "liftoff":
        world.padEvent("liftoff");
        break;
      case "stage":
        if (e.detaches) {
          audio.play("stage_decouple", { bus: "ship", route: "hull" });
          audio.play("stage_thud", {
            bus: "ship",
            route: "hull",
            delay: 0.12,
            gain: 0.8,
          });
        }
        if (/fairing/i.test(e.label))
          audio.play("stage_fairing", { bus: "ship", route: "hull" });
        break;
      case "gear":
        if (aircraft.gear(e.deployed)) break;
        audio.play("legs_deploy", { bus: "ship", route: "hull" });
        audio.play("legs_lock", { bus: "ship", route: "hull", delay: 1.4 });
        break;
      case "winch":
        audio.play(e.on ? "hull_tick" : "hull_clank", {
          bus: "ship",
          route: "hull",
          gain: e.on ? 0.6 : 1,
        });
        // Letting go is felt: the hook's latch with it.
        if (!e.on) audio.play("legs_lock", { bus: "ship", route: "hull" });
        break;
      case "chuteTorn":
        audio.play("chute_tear", { bus: "ship", route: "ext" });
        break;
      case "overheat":
        audio.play("ui_warn_heat", { bus: "ui" });
        break;
      case "hazard":
        audio.play("ui_warn_generic", { bus: "ui" });
        break;
      case "soi":
        audio.play("ui_ok", { bus: "ui", gain: 0.8 });
        break;
      case "surfaced":
        audio.play("splash_surface", {
          bus: "ship",
          route: "ext",
          gain: 0.8,
        });
        break;
      case "touchdown":
        if (e.water) {
          const hard = Math.min(1, e.speed / 8);
          audio.play(hard > 0.4 ? "splash_big" : "land_splash", {
            bus: "ship",
            route: "ext",
            gain: 0.5 + 0.6 * hard,
          });
          // The hull takes the blow, and then the water closes over it.
          audio.play("land_hard", {
            bus: "ship",
            route: "hull",
            gain: 0.4 * hard,
            rate: 0.8,
          });
          if (hard > 0.4)
            audio.play("splash_under", {
              bus: "ship",
              route: "hull",
              delay: 0.35,
              gain: 0.7 * hard,
            });
        } else if (world.last?.pod) {
          audio.play("pod_bounce", {
            bus: "ship",
            route: "hull",
            gain: Math.min(1.2, 0.5 + e.speed / 30),
          });
        } else if (!aircraft.touchdown(e.speed)) {
          audio.play(e.speed > 4 ? "land_hard" : "land_soft", {
            bus: "ship",
            route: "hull",
            gain: Math.min(1.2, 0.5 + e.speed / 6),
          });
          audio.play("land_leg", {
            bus: "ship",
            route: "hull",
            delay: 0.05,
          });
          audio.play("land_settle", {
            bus: "ship",
            route: "hull",
            delay: 0.6,
            gain: 0.5,
          });
        }
        break;
      case "destroyed":
        explode(0, e.reason);
        break;
      case "tornOff":
        wreck("part_torn", 0.3);
        break;
      case "broken":
        wreck("part_broken", 0.3);
        break;
      case "batteryEmpty":
        if (once("power_down", 20)) cockpitSound("flat");
        break;
      case "batteryLevel":
        cockpitSound(e.level === 1 ? "lowPower" : "critical");
        break;
      case "batteryBack":
        if (once("power_up", 20))
          audio.play("power_up", { bus: "ship", route: "hull" });
        break;
      case "partSound":
        audio.play(e.sound, { bus: "ship", route: "hull" });
        break;
      case "rcs":
        audio.play("ui_toggle", { bus: "ui" });
        break;
      case "eva":
        if (e.what === "out" || e.what === "board") {
          audio.play("hull_clank", {
            bus: "effects",
            route: "hull",
            gain: 0.6,
          });
        } else if (e.what === "grab")
          audio.play("hull_tick", { bus: "effects", route: "hull", gain: 0.7 });
        else if (e.what === "land")
          audio.play("land_soft", {
            bus: "effects",
            route: "hull",
            gain: 0.25,
            rate: 1.5,
          });
        else if (e.what === "tumble") {
          audio.play("debris_clatter", {
            bus: "effects",
            route: "hull",
            gain: 0.5,
            rate: 1.3,
          });
        } else if (e.what === "chute")
          audio.play("chute_deploy", {
            bus: "effects",
            route: "ext",
            gain: 0.6,
          });
        else if (e.what === "splash")
          audio.play("land_splash", {
            bus: "effects",
            route: "ext",
            gain: 0.5,
          });
        else if (e.what === "pack") suitSound("pack");
        else if (e.what === "fix") audio.play("ui_toggle", { bus: "ui" });
        else if (e.what === "empty" || e.what === "lost")
          audio.play("ui_warn_generic", { bus: "ui" });
        break;
      case "rcsEmpty":
        audio.play("ui_warn_generic", { bus: "ui" });
        break;
    }
  });

  // Low-fuel and similar HUD warnings are raised from the frame loop (see main.ts), not here.

  // UI: every enabled button clicks; a few flight keys have their own sounds.
  addEventListener(
    "pointerdown",
    (ev) => {
      const b = (ev.target as HTMLElement | null)?.closest?.("button");
      if (!b || b.classList.contains("sp-start")) return;
      // Unavailable controls (disabled, or greyed with .dis) get a dull buzz instead of a click.
      if (b.disabled || b.classList.contains("dis"))
        audio.play("ui_denied", { bus: "ui" });
      else audio.play("ui_click", { bus: "ui" });
    },
    true,
  );
  addEventListener(
    "keydown",
    (ev: KeyboardEvent) => {
      if (
        ev.repeat ||
        forField(ev) ||
        document.body.classList.contains("editing")
      )
        return;
      const out = document.body.classList.contains("eva"); // someone outside has the keys
      switch (out ? actionOf(ev, "view") : actionOf(ev, "flight", "view")) {
        case "stage":
          audio.play("ui_stage", { bus: "ui" });
          break;
        case "altitude":
          audio.play("light_switch", { bus: "ship", route: "hull" });
          break;
        case "map":
          audio.play("ui_map", { bus: "ui" });
          break;
        case "warpUp":
          audio.play("ui_warp_up", { bus: "ui", gain: 0.8 });
          break;
        case "warpDown":
          audio.play("ui_warp_down", { bus: "ui", gain: 0.8 });
          break;
        case "sas":
        case "stability":
        case "prograde":
        case "retrograde":
        case "maneuver":
          audio.play("sas_engage", { bus: "ui", gain: 0.7 });
          break;
      }
    },
    true,
  );
}
