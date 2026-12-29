import * as THREE from "three/webgpu";
import { pluginImage } from "../plugins/files";
import { hostedData, notLoaded, pluginFiles } from "../plugins/manifests";
import { modelOf } from "../render/models";
import { safeText } from "../vessel/partFile";
import { isObj } from "../vessel/versions";
import { GEAR, OUTFITS, PLACES, SUIT_PARTS } from "./outfits";
import { ANTENNAE, ROLES, addPerson } from "./roster";

/**
 * Crew from mods, no code: people in /plugins/<id>/crew/*.json, suits in suits/*.json with their images beside them, and
 * things to wear in gear/*.json, with a model each. Anything with a mistake in it is left out, and the console says why.
 */
const COLOR = /^#[0-9a-f]{6}$/i;
const color = (v: unknown): v is string =>
  typeof v === "string" && COLOR.test(v);
const within = (v: unknown, lo: number, hi: number) =>
  typeof v === "number" && v >= lo && v <= hi;
const text = (v: unknown, most: number) => safeText(String(v)).slice(0, most);
/** Fields it has that there aren't. */
const odd = (raw: object, known: readonly string[], bad: string[]) => {
  for (const k of Object.keys(raw)) {
    if (!known.includes(k))
      bad.push(`unknown field "${k}" (there are: ${known.join(", ")})`);
  }
};

/** Read them all, after the models are in (preloadModels) and before anybody is given a seat. */
export async function loadCrewMods() {
  const loader = new THREE.TextureLoader();
  const image = async (
    plugin: string,
    file: unknown,
    what: string,
    bad: string[],
  ) => {
    const from =
      typeof file === "string"
        ? pluginImage(plugin, `suits/${file}`)
        : undefined;
    if (!from) {
      bad.push(
        `"${what}": there is no image ${JSON.stringify(file)} beside it`,
      );
      return undefined;
    }
    try {
      const map = await loader.loadAsync(await from);
      const im = map.image;
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.anisotropy = 4;
      return { map, aspect: im.width / im.height };
    } catch {
      bad.push(`"${what}": ${JSON.stringify(file)} could not be read`);
      return undefined;
    }
  };
  const say = (path: string, bad: string[]) => {
    if (bad.length) notLoaded(path, bad.join("; "));
    return !bad.length;
  };

  const suits = pluginFiles<any>({
    ...import.meta.glob<any>("/plugins/*/suits/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("suits"),
  });
  const read = await Promise.all(
    suits.map(async (f) => {
      const raw = isObj(f.value) ? f.value : {};
      const bad: string[] = [];
      const colors = isObj(raw.colors) ? raw.colors : {};
      odd(raw, ["name", "colors", "cloth", "size", "badge"], bad);
      if (typeof raw.name !== "string") bad.push('"name" must be text');
      if (raw.colors !== undefined && !isObj(raw.colors))
        bad.push('"colors" must give colors by name');
      for (const [k, v] of Object.entries(colors)) {
        if (!(SUIT_PARTS as readonly string[]).includes(k)) {
          bad.push(
            `colors: there is no "${k}" (there are: ${SUIT_PARTS.join(", ")})`,
          );
        } else if (!color(v)) bad.push(`colors.${k} must be like #ff8800`);
      }
      if (raw.size !== undefined && !within(raw.size, 0.02, 2))
        bad.push('"size" must be meters, from 0.02 to 2');
      if (!Object.keys(colors).length && !raw.cloth && !raw.badge) {
        bad.push('it needs "colors", a "cloth" or a "badge"');
      }
      const cloth =
        raw.cloth === undefined
          ? undefined
          : await image(f.plugin, raw.cloth, "cloth", bad);
      const badge =
        raw.badge === undefined
          ? undefined
          : await image(f.plugin, raw.badge, "badge", bad);
      return say(f.path, bad)
        ? {
            id: f.id,
            name: text(raw.name, 40),
            colors,
            ...(cloth && { cloth: { ...cloth, size: raw.size ?? 0.25 } }),
            ...(badge && { badge }),
          }
        : null;
    }),
  );
  for (const s of read) if (s) OUTFITS.set(s.id, s);

  for (const f of pluginFiles<any>({
    ...import.meta.glob<any>("/plugins/*/gear/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("gear"),
  })) {
    const raw = isObj(f.value) ? f.value : {};
    const bad: string[] = [];
    odd(raw, ["name", "model", "at", "size", "lift", "turn"], bad);
    if (typeof raw.name !== "string") bad.push('"name" must be text');
    if (!PLACES.includes(raw.at))
      bad.push(`"at" must be one of: ${PLACES.join(", ")}`);
    if (raw.size !== undefined && !within(raw.size, 0.01, 100))
      bad.push('"size" must be from 0.01 to 100');
    if (raw.lift !== undefined && !within(raw.lift, -1, 1))
      bad.push('"lift" must be meters, from -1 to 1');
    if (raw.turn !== undefined && !within(raw.turn, -360, 360))
      bad.push('"turn" must be degrees');
    if (typeof raw.model !== "string" || !modelOf(f.plugin, raw.model)) {
      bad.push(`"model": there is no model "${raw.model}"`);
    }
    if (say(f.path, bad)) {
      GEAR.set(f.id, {
        id: f.id,
        name: text(raw.name, 40),
        at: raw.at,
        plugin: f.plugin,
        model: raw.model,
        size: raw.size ?? 1,
        lift: raw.lift ?? 0,
        turn: ((raw.turn ?? 0) * Math.PI) / 180,
      });
    }
  }

  for (const f of pluginFiles<any>({
    ...import.meta.glob<any>("/plugins/*/crew/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("crew"),
  })) {
    const raw = isObj(f.value) ? f.value : {};
    const bad: string[] = [];
    const own = (n: string) => `${f.plugin}.${n}`;
    odd(
      raw,
      [
        "name",
        "role",
        "bio",
        "skin",
        "eyes",
        "antenna",
        "freckles",
        "size",
        "suit",
        "trim",
        "outfit",
        "gear",
      ],
      bad,
    );
    if (typeof raw.name !== "string" || !raw.name.trim())
      bad.push('"name" must be text');
    if (typeof raw.role !== "string" || !Object.hasOwn(ROLES, raw.role)) {
      bad.push(`"role" must be one of: ${Object.keys(ROLES).join(", ")}`);
    }
    for (const k of ["skin", "eyes"])
      if (!color(raw[k])) bad.push(`"${k}" must be a color like #4f8fdc`);
    for (const k of ["suit", "trim"]) {
      if (raw[k] !== undefined && !color(raw[k]))
        bad.push(`"${k}" must be a color like #4f8fdc`);
    }
    if (raw.antenna !== undefined && !ANTENNAE.includes(raw.antenna)) {
      bad.push(`"antenna" must be one of: ${ANTENNAE.join(", ")}`);
    }
    if (raw.size !== undefined && !within(raw.size, 0.7, 1.2))
      bad.push('"size" must be from 0.7 to 1.2');
    if (raw.outfit !== undefined && !OUTFITS.has(own(raw.outfit))) {
      bad.push(`"outfit": there is no suits/${raw.outfit}.json in this mod`);
    }
    if (raw.gear !== undefined && !Array.isArray(raw.gear))
      bad.push('"gear" must be a list');
    else {
      for (const g of raw.gear ?? [])
        if (!GEAR.has(own(g)))
          bad.push(`"gear": there is no gear/${g}.json in this mod`);
    }
    if (f.id.length > 60) bad.push("its file name is too long");
    if (!say(f.path, bad)) continue;
    addPerson({
      id: f.id,
      name: text(raw.name, 40),
      role: raw.role,
      bio: text(raw.bio ?? "", 200),
      skin: raw.skin,
      eyes: raw.eyes,
      antenna: raw.antenna ?? "curl",
      freckles: raw.freckles !== false,
      size: raw.size ?? (raw.role === "cadet" ? 0.84 : 1),
      ...(raw.suit && { suit: raw.suit }),
      ...(raw.trim && { trim: raw.trim }),
      ...(raw.outfit && { outfit: own(raw.outfit) }),
      ...(raw.gear?.length && { gear: raw.gear.map(own) }),
    });
  }
}
