/**
 * flightRecord.ts: what has happened in a world that no way back undoes, and the command that tells it
 * (`mission_record`). The record itself is the world's (world/live.ts), which also counts the ships that
 * go; here is what is seen of the ship being flown, snapshot by snapshot.
 *
 * What it owns: the last snapshot it looked at, and where the ship flown last stood still.
 */
import { crewMember } from "../crew/roster";
import type { Command } from "../plugins/api";
import { BODIES } from "../sim/bodies";
import { onSimEvent } from "../sim/events";
import { suitAir } from "../sim/eva";
import type { Snapshot } from "../sim/protocol";
import { partDef } from "../vessel/catalog";
import { craft, live, snap } from "./ctx";
import { heightOver } from "./flightState";
import { atBody } from "../sim/axis";
import { surfaceVelocity } from "../sim/bodies";
import { len, norm, sub, type Vec3 } from "../sim/vec";
import { feltG, gMeter } from "./viewState";

/** As many broken parts as are listed. */
const MOST_PARTS = 200;

let last: {
  gen: number;
  body: number;
  t: number;
  prop: number;
  thrust: number;
  /** What was left in each suit in use, s. */ o2: Map<string, number>;
} | null = null;

/** Over this, m, it has left the ground: less may be a bump on the way. */
const LIFTED = 5;
/** Game seconds from one look at its height to the next, once it is up. */
const LOOK = 0.25;
/** Where the ship of that id last stood still (unit, planet-fixed), until it has left from there; and when its height was last looked at. */
let stood: { flight: string; gen: number; at: Vec3 } | null = null;
let looked = -Infinity;

/** Degrees north and east of a place, planet-fixed. */
const placeOf = (d: Vec3) => ({
  latitude: (Math.asin(Math.max(-1, Math.min(1, d[1]))) * 180) / Math.PI,
  longitude: (Math.atan2(-d[2], d[0]) * 180) / Math.PI,
});

/** The take-off, and the most height over the ground since. */
function recordTakeoff(s: Snapshot) {
  const flight = live.active!.id;
  const B = BODIES[s.body];
  const still =
    (s.pad?.held || s.ground || s.mode === "landed") &&
    len(sub(s.v, surfaceVelocity(B, s.r))) < 0.5;
  if (still) {
    stood = { flight, gen: s.gen, at: norm(atBody(B, s.t, s.r)) };
    return;
  }
  const r = live.record();
  // (placed elsewhere since: that is no take-off)
  const from = stood?.flight === flight && stood.gen === s.gen ? stood : null;
  if (!from && r.takeoff?.flight !== flight) return;
  if (s.ground || Math.abs(s.t - looked) < LOOK) return;
  looked = s.t;
  const up = heightOver(s);
  if (from && up > LIFTED) {
    r.takeoff = {
      flight,
      ship: live.active!.name,
      body: B.name,
      ...placeOf(from.at),
      most_ground_m: up,
    };
    stood = null;
  } else if (!from && r.takeoff?.body === B.name)
    r.takeoff.most_ground_m = Math.max(r.takeoff.most_ground_m, up);
}

/** m over the ground from where the ship flown last took off; null: it hasn't, or that was on another body. */
export function fromTakeoff(s: Snapshot): number | null {
  if (!live.active) return null;
  const off = live.record().takeoff;
  const B = BODIES[s.body];
  if (off?.flight !== live.active.id || off.body !== B.name) return null;
  const lat = (off.latitude * Math.PI) / 180;
  const lon = (off.longitude * Math.PI) / 180;
  const there: Vec3 = [
    Math.cos(lat) * Math.cos(lon),
    Math.sin(lat),
    -Math.cos(lat) * Math.sin(lon),
  ];
  const here = norm(atBody(B, s.t, s.r));
  const cos = there[0] * here[0] + there[1] * here[1] + there[2] * here[2];
  return B.radius * Math.acos(Math.max(-1, Math.min(1, cos)));
}

/** For every snapshot: the fuel and suit air used, the g felt, the time gone by and who is along. */
export function recordSnapshot(s: Snapshot) {
  if (!live.active || live.active.guest) return;
  const r = live.record();
  // (as flightState.ts tells them, % of the limit; the last snapshot of a ship that broke up counts too)
  const heat = Math.max(
    s.heat.top / s.heat.topLimit,
    s.heat.bot / s.heat.botLimit,
  );
  r.most_heat = Math.max(r.most_heat ?? 0, heat * 100);
  r.most_stress = Math.max(r.most_stress ?? 0, s.stress * 100);
  // (what the warnings go by, which a jolt reaches and the smoothed gauge below doesn't)
  r.most_g = Math.max(r.most_g, s.crew.mostG ?? 0);
  if (s.mode === "destroyed") return;
  recordTakeoff(s);
  for (const { id } of [...s.crew.aboard, ...s.crew.out])
    if (!r.crew.includes(id)) r.crew.push(id);
  const prop = s.prop.reduce((a, b) => a + b, 0);
  const same = last?.gen === s.gen ? last : null;
  // (outside, or in an open seat)
  const o2 = new Map<string, number>();
  for (const c of [...s.crew.aboard, ...s.crew.out]) {
    if (c.o2 === undefined) continue;
    o2.set(c.id, c.o2);
    const used = (same?.o2.get(c.id) ?? c.o2) - c.o2;
    if (used > 0) r.suit_air_used_s = (r.suit_air_used_s ?? 0) + used;
  }
  // (into another world's reach, or another flight, its speed jumps: that is no g)
  if (same?.body !== s.body) gMeter.t = NaN;
  r.most_g = Math.max(r.most_g, feltG(s, BODIES[s.body]));
  if (same) {
    r.time_flown_s += Math.max(0, s.t - same.t);
    // (only while an engine pushes: what is let go of or torn off is not burned)
    if (s.thrust > 0 || same.thrust > 0)
      r.fuel_used_kg += Math.max(0, same.prop - prop);
  }
  last = { gen: s.gen, body: s.body, t: s.t, prop, thrust: s.thrust, o2 };
}

/** Called once, as the page loads: parts that break are listed from here on. */
export function startRecord() {
  onSimEvent((e) => {
    const v = live.lately;
    if (!v || v.guest) return;
    // (gone from the snapshot, under warp with much still in hand: all of it was used. Events come before recordSnapshot.)
    if (e.type === "eva" && e.why === "out of oxygen") {
      const r = live.record();
      r.suit_air_used_s =
        (r.suit_air_used_s ?? 0) + (last?.o2.get(e.id) ?? suitAir());
    }
    const parts =
      e.type === "broken" || e.type === "tornOff"
        ? e.parts
        : e.type === "split"
          ? [e.part]
          : [];
    const list = live.record().parts_broken;
    for (const i of parts)
      if (craft.parts[i] && list.length < MOST_PARTS)
        list.push(`${v.name}: ${partDef(craft.parts[i].def).name}`);
  });
}

/** Where somebody is now: aboard a ship, outside one, or on none. */
function whereIs(id: string) {
  for (const v of live.all) {
    const crew = v === live.active && snap ? snap.crew : v.state.crew;
    if (crew?.aboard.some((c) => c.id === id)) return `aboard ${v.name}`;
    const out = crew?.out.find((o) => o.id === id);
    if (out) return `outside, at ${BODIES[out.body].name}`;
  }
  return "on no ship";
}

export const recordCommands = (): Command[] => [
  {
    name: "mission_record",
    description:
      "What has happened in this world, as JSON. Going back, recovering and putting a ship back undo none of it. flight: the ship flown now or last. level. launches (ships that have left the pad or runway, or were begun away from it: again after going back to a launch too), placements (teleports), recoveries (ships recovered or removed), put_backs (to the pad, the hangar or a last safe place), checkpoint_returns. ships_lost: why, and who it carried. parts_broken on ships flown. crew: everybody who has flown, and where they are now. fuel_used_kg by engines, suit_air_used_s: oxygen used from suits on ships flown, most_g felt, most_heat and most_stress of the ship flown in percent of what it stands, time_flown_s in the game's seconds. takeoff: where the ship flown last left the ground from a standstill (ship, body, latitude, longitude), most_ground_m: the most it has been over the ground since.",
    readOnly: true,
    anywhere: true,
    run: () => {
      const { crew, takeoff, ...r } = live.record();
      const v = live.lately;
      return JSON.stringify({
        flight: v && { id: v.id, ship: v.name },
        level: live.world.level,
        ...r,
        takeoff: takeoff && {
          ship: takeoff.ship,
          body: takeoff.body,
          latitude: Math.round(takeoff.latitude * 1e5) / 1e5,
          longitude: Math.round(takeoff.longitude * 1e5) / 1e5,
          most_ground_m: Math.round(takeoff.most_ground_m),
        },
        crew: crew.map((id) => ({
          name: crewMember(id)?.name ?? id,
          where: whereIs(id),
        })),
        fuel_used_kg: Math.round(r.fuel_used_kg),
        most_g: Math.round(r.most_g * 10) / 10,
        most_heat: Math.round(r.most_heat ?? 0),
        most_stress: Math.round(r.most_stress ?? 0),
        time_flown_s: Math.round(r.time_flown_s),
        suit_air_used_s: Math.round(r.suit_air_used_s ?? 0),
      });
    },
  },
];
