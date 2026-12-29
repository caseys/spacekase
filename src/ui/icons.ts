/**
 * Map-view icon set. All SVGs use viewBox 0 0 24 24, no width/height, and
 * inherit colour from CSS via currentColor.
 *
 * DV_ICONS (delta-v axes, stroke 1.8, round caps):
 *  - pg prograde:    ring with a solid forward chevron pointing up-right through the centre.
 *  - rg retrograde:  ring with a hollow centre and an X cut through it (reads as "backwards/cancelled").
 *  - nm normal:      solid upward triangle over a short base bar.
 *  - an anti-normal: hollow downward triangle under a short top bar.
 *  - ro radial out:  centre dot with four short arrows pointing outward.
 *  - ri radial in:   centre ring with four arrowheads pointing inward.
 *
 * DV_COLORS: one colour per axis pair (also used for 3D drag handles): style.css has them.
 * SHIP_ICON: sleek swept arrowhead with a rear notch and inner keel line, pointing up.
 * NODE_ICON: diamond outline with a ring and centre dot (maneuver node marker).
 */

const svg = (body: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

/** The ship as a rocket, stroke 1.8: the lines inside its svg. */
export const ROCKET =
  '<path d="M12 2.5c3 2.4 4 5.8 4 9.5v5H8v-5c0-3.7 1-7.1 4-9.5z"/><circle cx="12" cy="10" r="1.7"/><path d="M8 12.5l-3 3.5v3l3-2M16 12.5l3 3.5v3l-3-2M10.5 19.5v2M13.5 19.5v2"/>';

export const DV_ICONS: Record<"pg" | "rg" | "nm" | "an" | "ro" | "ri", string> =
  {
    pg: svg(
      '<circle cx="12" cy="12" r="9"/>' +
        '<path d="M8.5 14.5 12 8l3.5 6.5" fill="currentColor"/>',
    ),
    rg: svg(
      '<circle cx="12" cy="12" r="9"/>' +
        '<path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>',
    ),
    nm: svg(
      '<path d="M12 4 20 17H4z" fill="currentColor"/>' + '<path d="M6 21h12"/>',
    ),
    an: svg('<path d="M12 20 4 7h16z"/>' + '<path d="M6 3h12"/>'),
    ro: svg(
      '<circle cx="12" cy="12" r="1.8" fill="currentColor"/>' +
        '<path d="M12 8V3M9.5 5.5 12 3l2.5 2.5"/>' +
        '<path d="M12 16v5M9.5 18.5 12 21l2.5-2.5"/>' +
        '<path d="M8 12H3M5.5 9.5 3 12l2.5 2.5"/>' +
        '<path d="M16 12h5M18.5 9.5 21 12l-2.5 2.5"/>',
    ),
    ri: svg(
      '<circle cx="12" cy="12" r="1.8"/>' +
        '<path d="M12 3v5M9.5 5.5 12 8l2.5-2.5"/>' +
        '<path d="M12 21v-5M9.5 18.5 12 16l2.5 2.5"/>' +
        '<path d="M3 12h5M5.5 9.5 8 12l-2.5 2.5"/>' +
        '<path d="M21 12h-5M18.5 9.5 16 12l2.5 2.5"/>',
    ),
  };

export const DV_COLORS: Record<"pg" | "nm" | "ro", string> = {
  pg: "var(--dv-pg)",
  nm: "var(--dv-nm)",
  ro: "var(--dv-ro)",
};
/** The same (prograde, normal, radial) for the headset's map, which has no style sheet and shows sRGB only. */
export const DV_PLAIN = ["#9dff1a", "#c44dff", "#12d0ff"];

export const SHIP_ICON: string =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">' +
  '<path d="M12 2.5 20 21 12 17 4 21z" fill="currentColor" fill-opacity="0.85"/>' +
  '<path d="M12 7v7" stroke="#06101c" stroke-width="1.4"/>' +
  "</svg>";

export const NODE_ICON: string = svg(
  '<path d="M12 2.5 21.5 12 12 21.5 2.5 12z"/>' +
    '<circle cx="12" cy="12" r="4.2"/>' +
    '<circle cx="12" cy="12" r="1.4" fill="currentColor"/>',
);

export const HIT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg>';
