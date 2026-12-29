// @ts-nocheck: a tool to measure with, not part of the game
/**
 * Does a KSP mod's part do its job once it is ours? Each part of a zip is converted (a dot for every picture), read as the
 * game reads a part file, put on a small ship of ours and flown: an engine must push, a tank hold, a decoupler part, a
 * parachute slow a fall. One line a kind, then every part that failed and why.
 * node test/fly/run.mjs kspparts   (ZIPS=zips with commas between, OURS=1 some of our own parts first, as a control, or all, OUT=a file for the findings as JSON, PARTS=a file for every part as converted, a line each, PRICES=1 only KSP's cost against ours, V=1 a line a part)
 */
import fs from "node:fs";
import {
  BlobReader,
  Uint8ArrayWriter,
  ZipReader,
  configure,
} from "@zip.js/zip.js";
import { Flight } from "/src/sim/flight";
import { BODIES, surfaceVelocity } from "/src/sim/bodies";
import { Scanner } from "/src/ksp/pack";
import { convertPart } from "/src/ksp/convert";
import { kids, val } from "/src/ksp/cfg";
import { priceOf } from "/src/progress/parts";
import { PART, PARTS } from "/src/vessel/catalog";
import { readPart } from "/src/vessel/partFile";
import { autoStage, compile, ring, stackOn } from "/src/vessel/craft";
import { engineFuel } from "/src/vessel/propellants";
import { dot, norm } from "/src/sim/vec";
import { groundUnder } from "/src/terrain/height";
import { HOME as SITE } from "/src/terrain/sites";
import { set } from "./ap";

configure({ useWebWorkers: false });
const OURS = PARTS.filter((p) => !p.plugin && !p.hidden && !p.thing);
const stacks = (d) => d.top && d.bottom;
/** The lightest pod of ours that stacks, and the tank of ours nearest in width that holds a propellant. */
const POD = OURS.filter((d) => d.kind === "pod" && stacks(d)).sort(
  (a, b) => a.mass - b.mass,
)[0];
/** A stage's own propellant is in a tank; what the whole ship shares (monopropellant, xenon, a mod's own) is in anything that holds it. */
const tankFor = (fuel, r, all) =>
  [...all, ...OURS]
    .filter(
      (d) =>
        stacks(d) &&
        !d.engine &&
        ((d.prop > 0 && (d.fuel ?? "kerolox") === fuel) ||
          d.holds?.[fuel] > 0 ||
          (fuel === "mono" && d.mono > 0)),
    )
    .sort((a, b) => Math.abs(a.rBot - r) - Math.abs(b.rBot - r))[0];
const tick = (f, s) => {
  for (let i = 0; i < s * 60; i++) f.tick(1 / 60);
};
/** A ship of the pod, what goes between, and the part: stacked under, or two of it on the side of what is above. */
function ship(d, between = []) {
  const c = { name: d.id, parts: [], told: true };
  let last = stackOn(c, null, POD.id);
  for (const b of between) last = stackOn(c, last, b);
  if (d.top || d.bottom) stackOn(c, last, d.id, d.top ? "bottom" : "top");
  else if (d.srf) {
    if (!between.length) last = stackOn(c, last, tankFor("kerolox", 1, []).id);
    ring(c, last, d.id, 2, PART.get(last.part).h / 2, 1, 0);
  } else return null;
  autoStage(c);
  return c;
}
const inOrbit = (c) => {
  const f = new Flight(compile(c));
  f.reset("orbit", 5000);
  tick(f, 2);
  return f;
};
const HOME = SITE.body;

/** "" if it does its job, else what is wrong. mine: the mod's own parts. */
function flown(d, mine) {
  const e = d.engine;
  if (d.kind === "engine" || d.kind === "solid") {
    if (e.air) return "skip: a jet";
    const fuel = engineFuel(e) ?? "kerolox";
    const tank =
      d.kind === "solid" || d.prop > 0 ? null : tankFor(fuel, d.rTop, mine);
    if (d.kind === "engine" && !(d.prop > 0) && !tank)
      return `no tank holds its propellant (${fuel})`;
    const c = ship(d, tank ? [tank.id] : []);
    if (!c) return "skip: no plain way to attach it";
    const f = inOrbit(c);
    const told = [];
    const say = f.say.bind(f);
    f.say = (m) => (told.push(m), say(m));
    for (let i = 0; i < 4 && !f.snapshot().engineLit; i++) f.stageNext();
    // No more than 3 g: a big engine on this small ship tears itself off at full thrust.
    const most = e.throttleable
      ? Math.max(
          e.throttleMin ?? 0,
          Math.min(1, (30 * f.snapshot().mass) / e.thrustVac),
        )
      : 1;
    set(f, { throttle: most });
    tick(f, (e.spool ?? 0) + 4);
    const s = f.snapshot();
    if (s.mode === "destroyed") return "destroyed when lit";
    if (!(s.thrust > 0))
      return e.watts
        ? "skip: no push without more power"
        : `no push (burns ${fuel}${tank ? ` from ${tank.id}` : ""}; ${told.slice(-2).join("; ") || "nothing said"})`;
    return s.thrust < 0.5 * most * e.thrustVac
      ? `pushes ${(s.thrust / (most * e.thrustVac)).toFixed(2)} of what it should`
      : "";
  }
  if (d.kind === "tank") {
    const c = ship(d);
    if (!c) return "skip: no plain way to attach it";
    const cc = compile(c);
    const held = [
      ...cc.segments.map((s) => s.prop),
      ...Object.values(d.holds ?? {}),
      d.mono,
      d.power?.store,
    ].reduce((n, x) => n + Number(x ?? 0), 0);
    inOrbit(c);
    return held > 0 ? "" : "holds nothing";
  }
  if (d.kind === "decoupler" || d.kind === "radial") {
    const tank = tankFor("kerolox", d.rBot, []);
    const c = { name: d.id, parts: [], told: true };
    let last = stackOn(c, null, POD.id);
    if (d.kind === "decoupler") {
      last = stackOn(c, last, d.id);
      stackOn(c, last, tank.id);
    } else {
      last = stackOn(c, last, tank.id);
      const [side] = ring(c, last, d.id, 2, tank.h / 2, 1, 0) ?? [];
      if (!side) return "skip: no plain way to attach it";
    }
    autoStage(c);
    const f = inOrbit(c);
    const before = f.snapshot().mass;
    for (let i = 0; i < 4 && f.snapshot().mass >= before; i++) f.stageNext();
    tick(f, 1);
    return f.snapshot().mass < before ? "" : "nothing comes off";
  }
  if (d.kind === "chute") {
    const c = ship(d);
    if (!c) return "skip: no plain way to attach it";
    const B = BODIES[HOME];
    const r = [B.radius + groundUnder(HOME, [1, 0, 0]) + 5000, 0, 0];
    const f = new Flight(compile(c));
    f.reset({ body: HOME, r, v: surfaceVelocity(B, r) });
    tick(f, 3);
    const part = c.parts.findIndex((p) => p.part === d.id);
    f.chutes.deployChute(part);
    // (straight down only: what it drifts sideways with the ground and the wind is not the canopy's to stop)
    const fall = () => -dot(f.v, norm(f.r));
    let slow = Infinity;
    let open = 0;
    let torn = false;
    // How fast it falls just before it is down, and how far it was open by then: the ground may be rough on a pod with no
    // legs, and a canopy is cut loose once down, neither of which is the canopy's doing.
    for (let i = 0; i < 9000 && f.snapshot().mode === "flight"; i++) {
      slow = fall();
      const now = f.snapshot().chutes;
      open = Math.max(open, ...now);
      torn ||= now.includes(-1);
      tick(f, 0.1);
    }
    if (torn) return "its canopy tore";
    if (open < 0.5) return "it never opened";
    // A drogue only steadies a fall for the main canopies (craft.ts autoStage tells them apart the same way).
    const drogue = d.chute.maxQ > 10_000;
    return slow < (drogue ? 100 : 20)
      ? ""
      : `still falling at ${slow.toFixed(0)} m/s`;
  }
  // Anything else: it has to go on a ship and coast without harm.
  const c = ship(d);
  if (!c) return "skip: no plain way to attach it";
  const f = inOrbit(c);
  tick(f, 3);
  return f.snapshot().mode === "destroyed" ? "destroyed in orbit" : "";
}

export async function main() {
  const dot = { w: 1, h: 1, px: new Uint8Array([128, 128, 128, 255]) };
  const picture = /\.(dds|png|tga)$/i;
  const all = [];
  // Our own parts, some of each kind: what fails here is the tool's fault.
  if (process.env.OURS) {
    const seen = {};
    const named =
      !/^(1|all)$/.test(process.env.OURS) &&
      process.env.OURS.split(",").map((id) => PART.get(id));
    for (const d of named || OURS) {
      if (
        !named &&
        (seen[d.kind] = (seen[d.kind] ?? 0) + 1) >
          (process.env.OURS === "all" ? Infinity : 4)
      )
        continue;
      let why;
      try {
        why = flown(d, []);
      } catch (e) {
        why = `the flight threw: ${String(e.message).slice(0, 120)}`;
      }
      console.log(d.kind, d.id, "|", why || "ok");
    }
  }
  for (const zipPath of (process.env.ZIPS ?? "").split(",").filter(Boolean)) {
    const zip = new ZipReader(new BlobReader(await fs.openAsBlob(zipPath)));
    const by = new Map(
      (await zip.getEntries())
        .filter((e) => !e.directory)
        .map((e) => [e.filename.replace(/\\/g, "/"), e]),
    );
    const s = new Scanner(
      {
        list: [...by].map(([path, e]) => ({ path, size: e.uncompressedSize })),
        read: (p) => by.get(p).getData(new Uint8ArrayWriter()),
      },
      zipPath.split("/").pop(),
    );
    const pack = await s.scan();
    const { paths } = s;
    const src = {
      read: async (p) => {
        if (!picture.test(p)) return paths.read(p);
        // PICTURES=1: the .dds files as they are (slow), to see what size its pictures come out.
        if (process.env.PICTURES && /\.dds$/i.test(p)) return paths.read(p);
        const bare = p.replace(picture, "");
        const there = ["dds", "png", "tga"].some((x) =>
          paths.find(`${bare}.${x}`),
        );
        return there && /\.png$/i.test(p) ? new Uint8Array(1) : undefined;
      },
      picture: () => Promise.resolve(dot),
      bring: (clip) => Promise.resolve(s.sound(clip) && "sound"),
      densities: paths.densities,
      tankTypes: paths.tankTypes,
      finishes: paths.finishes,
      flames: paths.flames,
      props: paths.props,
      rooms: paths.rooms,
    };
    // All of them first: an engine may need the mod's own tank.
    const mine = [];
    const said = [];
    const filled = {};
    for (const p of pack.parts) {
      if (p.why || p.building || s.styled.has(p.key) || s.stands.has(p.key))
        continue;
      const node = s.node(p.key);
      if (!kids(node, "MODEL").length) continue;
      const id = `x.${p.key}`;
      try {
        const it = await convertPart(node, src, s.words);
        it.part.model = `${p.key}.glb`;
        if (it.part.inside) it.part.inside.model = `${p.key}.in.glb`;
        const d = readPart(JSON.parse(JSON.stringify(it.part)), id, "ksp-x"); // (as a file would have it)
        PART.set(id, d);
        mine.push(d);
        if (process.env.PARTS)
          fs.appendFileSync(
            process.env.PARTS,
            `${JSON.stringify([p.key, it.part, it.notes, it.lost])}\n`,
          );
        if (process.env.PRICES)
          console.log(
            `PRICE\t${d.kind}\t${val(node, "cost")}\t${priceOf(d)}\t${d.mass}\t${p.title}`,
          );
        const q = it.part;
        for (const [k, v] of Object.entries({
          crash: q.crash,
          push: q.push,
          massAt: q.massAt,
          liftAt: q.liftAt,
          needs: q.crew?.needs,
          sas: q.sas,
          finSpeed: q.fin?.speed,
          tire: q.tire?.strength,
        }))
          if (v !== undefined)
            (filled[k] ??= []).push(`${p.title}=${JSON.stringify(v)}`);
      } catch (e) {
        said.push({
          part: p.title,
          kind: "?",
          why: `refused: ${String(e.message).slice(0, 160)}`,
        });
      }
    }
    for (const d of process.env.PRICES ? [] : mine) {
      let why;
      try {
        why = flown(d, mine);
      } catch (e) {
        why = `the flight threw: ${String(e.message).slice(0, 120)}`;
      }
      said.push({ part: d.name, kind: d.kind, why });
      if (process.env.V) console.log(d.kind, d.name, "|", why || "ok");
    }
    for (const d of mine) PART.delete(d.id);
    if (process.env.FIELDS)
      for (const [k, v] of Object.entries(filled))
        console.log(
          `  ${k}: ${v.length} parts, as ${v.slice(0, 4).join("; ")}`,
        );
    await zip.close();
    const tally = {};
    for (const x of said) {
      const k = x.why.startsWith("skip") ? "skipped" : x.why ? "failed" : "ok";
      (tally[x.kind] ??= { ok: 0, failed: 0, skipped: 0 })[k]++;
    }
    console.log(`\n${pack.name}: ${said.length} parts`);
    for (const [k, t] of Object.entries(tally))
      console.log(
        `  ${k}: ${t.ok} ok, ${t.failed} failed, ${t.skipped} not flown`,
      );
    for (const x of said)
      if (x.why && !x.why.startsWith("skip"))
        console.log(`  FAILED ${x.kind} ${x.part}: ${x.why}`);
    all.push({ mod: pack.name, zip: zipPath.split("/").pop(), parts: said });
  }
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(all));
}
