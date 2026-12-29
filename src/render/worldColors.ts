import { Color } from "three/webgpu";
import { SUN, type Body } from "../sim/bodies";

/** The colors of each kind of world, and of those from mods that bring their own (Body.paint). */
type Look = Body["look"];
interface Palette {
  light: number;
  dark: number;
  rock: number;
  glow?: number;
}
/** Ground: pale and dark (mixed by aux), rock, and lava. Tellus's kind has its own in terrain.ts. */
const PALETTES: Partial<Record<Look, Palette>> &
  Record<"moon" | "gas", Palette> = {
  moon: { light: 0xa8a49c, dark: 0x58564f, rock: 0x6f6b64 },
  lava: { light: 0x4a4038, dark: 0x2a1c14, rock: 0x302a26, glow: 0xff5a14 },
  desert: { light: 0xcf9358, dark: 0x944f2a, rock: 0x70482f },
  ice: { light: 0xf0f6fb, dark: 0xa9cde4, rock: 0x839bb0 },
  iceocean: { light: 0xe8f1f7, dark: 0x8fc0dc, rock: 0x7a98ae },
  cloud: { light: 0xdccb97, dark: 0xb59a5c, rock: 0x7c6c4c },
  dark: { light: 0x6c665e, dark: 0x34302c, rock: 0x4a4540 },
  gas: { light: 0xe9d6a6, dark: 0xc99b5b, rock: 0x8f5b37 }, // its bands
};
export function paletteOf(b: Body): Palette {
  const p = PALETTES[b.look] ?? PALETTES.moon;
  const { glow, ...own } = b.paint ?? {};
  return { ...p, ...own, ...(p.glow && glow !== undefined && { glow }) }; // only lava glows
}
/** Average color from afar (distantBodies.ts): midway between its light and dark ground. */
export function farColor(b: Body): Color {
  if (b.look === "terra") return new Color(b.sea?.color ?? 0x3d5f78); // mostly sea
  const p = paletteOf(b);
  return new Color(p.light).lerp(new Color(p.dark), 0.5);
}

/** Its dot on the map and its orbit line. */
const DOTS: Record<Look, string> = {
  terra: "#5fa8ff",
  moon: "#b8b4ac",
  star: "#ffd76a",
  lava: "#ff7a3d",
  desert: "#d98a4e",
  ice: "#dff4ff",
  iceocean: "#8fd4f0",
  cloud: "#e8cf8a",
  gas: "#d9a877",
  dark: "#8a8078",
};
/** Of a star from a mod, or the black hole: its light's. */
const shineOf = ({ color }: NonNullable<Body["light"]>) =>
  `#${new Color(...color).getHexString()}`;
export const dotOf = (b: Body): string =>
  b.light && b.id !== SUN.id
    ? shineOf(b.light)
    : b.paint?.light === undefined
      ? DOTS[b.look]
      : `#${b.paint.light.toString(16).padStart(6, "0")}`;

/** The dust in its air, or kicked up from it. */
const DUST: Record<Look, number> = {
  terra: 0xcfc4a8,
  moon: 0xb8b4ac,
  star: 0xffffff,
  lava: 0x9a7a68,
  desert: 0xf0c08c,
  ice: 0xe4f2fb,
  iceocean: 0xdcecf4,
  cloud: 0xdcc07c,
  gas: 0xe8cfa6,
  dark: 0x8a8078,
};
export const dustOf = (b: Body): number => b.paint?.light ?? DUST[b.look];

/** The seas of our other worlds, from the deep in to the beach (terrain.ts waterColor; Tellus's change with the latitude). */
export const WATERS: Record<
  string,
  | {
      deep: number;
      blue: number;
      shelf: number;
      edge: number;
      /** How far down the shallows' colours reach, next to home's (1). */ reach: number;
      /** What lives in it shines at night where the water is stirred: [in the foam, in still water round it]. */ glow?: [
        number,
        number,
      ];
    }
  | undefined
> = {
  // Violet shoals: mats of purple life that live on Magnus's light.
  Thalassa: {
    deep: 0x070c34,
    blue: 0x2a3a86,
    shelf: 0x6a4a9c,
    edge: 0xb8689a,
    reach: 1.6,
    glow: [0x4dffe0, 0x1a5cff],
  },
  // Salts and ground rock from under the ice: milky green.
  Glacies: {
    deep: 0x041c26,
    blue: 0x1c5560,
    shelf: 0x3a8482,
    edge: 0x7fbcae,
    reach: 3,
  },
};
