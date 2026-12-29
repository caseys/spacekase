import { capOutside } from "./bindings";

// Icons for the character palette: 24x24 grid, 1.8 round strokes, currentColor (as in icons.ts).
const ico = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const PACK = ico(
  '<rect x="7" y="2.5" width="10" height="12" rx="3"/><path d="M10 6.5h4M10 14.5v2M14 14.5v2"/><path d="M12 18c-1.7 1-1.7 2.8 0 3.8 1.7-1 1.7-2.8 0-3.8z"/>',
);

/** The steady tools, in their fixed places. core: kept on a phone before "more". */
export const STEADY: { key: string; icon: string; core?: boolean }[] = [
  {
    key: "U", // welding tool
    core: true,
    icon: ico(
      '<path d="M4 20l7-7"/><path d="M11 13l3 3 6-6-3-3z"/><path d="M18 2.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z"/>',
    ),
  },
  {
    key: "Space", // jump
    core: true,
    icon: ico('<path d="M12 19V5M6 11l6-6 6 6"/><path d="M5 22h14"/>'),
  },
  { key: "R", core: true, icon: PACK },
  {
    key: "`", // inventory
    core: true,
    icon: ico(
      '<path d="M8.5 6a3.5 3.5 0 0 1 7 0"/><rect x="5" y="6" width="14" height="15" rx="4"/><path d="M9 14h6M9 21v-4h6v4"/>',
    ),
  },
  {
    key: "F", // take hold: the ladder or the hull
    core: true,
    icon: ico(
      '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 11V5.5a1.5 1.5 0 0 1 3 0V11M14 11V7a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-.5a5 5 0 0 1-4-2l-2.5-3.5a1.5 1.5 0 0 1 2.3-1.9L8 14"/><path d="M3 22h18"/>',
    ),
  },
  {
    key: "L", // light
    core: true,
    icon: ico(
      '<path d="M9 18h6M10 21h4M12 2.5a6 6 0 0 0-3.6 10.8c.4.3.6.7.6 1.2V15h6v-.5c0-.5.2-.9.6-1.2A6 6 0 0 0 12 2.5z"/>',
    ),
  },
  {
    key: "G", // flag
    icon: ico('<path d="M6 21V3M6 4h11l-2.5 4 2.5 4H6"/>'),
  },
  {
    key: "T", // sample
    icon: ico(
      '<path d="M9 3h6M10 3v6l-5 9.5A2 2 0 0 0 7 21h10a2 2 0 0 0 2-2.5L14 9V3"/><path d="M7.5 15h9"/>',
    ),
  },
  {
    key: "K", // scan
    icon: ico(
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l6-6"/>',
    ),
  },
  {
    key: "Y", // report
    icon: ico(
      '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4M9 11h6M9 15h4"/>',
    ),
  },
  {
    key: "N", // wave
    icon: ico(
      '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6.5a1.5 1.5 0 0 1 3 0V13a6 6 0 0 1-6 6h-.5a5 5 0 0 1-4-2l-3-4a1.5 1.5 0 0 1 2.3-1.9L8 14"/>',
    ),
  },
];

/** What a key is called on its button. */
export const KEYCAP = (k: string) => capOutside(k).replace("Space", "␣");

export const GAUGE_ICONS = {
  fuel: PACK,
  o2: ico('<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>'),
  more: ico(
    '<circle cx="5.5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="18.5" cy="12" r="1.2" fill="currentColor"/>',
  ),
};
