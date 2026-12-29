/** Symmetry cycle: off, mirror pairs, then radial copies. */
export const SYMS: { n: number; mirror: boolean | "x" }[] = [
  { n: 1, mirror: false },
  { n: 2, mirror: true },
  { n: 2, mirror: "x" },
  { n: 2, mirror: false },
  { n: 3, mirror: false },
  { n: 4, mirror: false },
  { n: 6, mirror: false },
  { n: 8, mirror: false },
  { n: 0, mirror: false }, // every point like the one it goes on
];
/** Symmetry from overhead: a pie in as many slices; a pair is two halves, one filled, side by side or one above the other. Off: a cube. */
export const pie = (s: { n: number; mirror: boolean | "x" }) => {
  if (s.n === 1)
    return '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>';
  const ring = '<circle cx="12" cy="12" r="9.5"/>';
  if (!s.n) {
    // a plate from below: its points, all taken
    const dots = [
      [12, 6.5],
      [17.5, 12],
      [12, 17.5],
      [6.5, 12],
      [12, 12],
    ];
    return `${ring}${dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2" fill="currentColor" stroke="none"/>`).join("")}`;
  }
  if (s.mirror === "x") {
    return `${ring}<path d="M12 2.5v19"/><path d="M12 2.5a9.5 9.5 0 0 1 0 19z" fill="currentColor" stroke="none"/>`;
  }
  if (s.mirror) {
    return `${ring}<path d="M2.5 12h19"/><path d="M2.5 12a9.5 9.5 0 0 0 19 0z" fill="currentColor" stroke="none"/>`;
  }
  const cuts = Array.from({ length: s.n }, (_, i) => {
    const a = (2 * Math.PI * i) / s.n;
    return `M12 12L${(12 + 9.5 * Math.sin(a)).toFixed(2)} ${(12 - 9.5 * Math.cos(a)).toFixed(2)}`;
  });
  return `${ring}<path d="${cuts.join("")}"/>`;
};
export const symLabel = (s: { n: number; mirror: boolean | "x" }) =>
  s.n === 1
    ? "Off"
    : !s.n
      ? "All"
      : s.mirror === "x"
        ? "L–R"
        : s.mirror
          ? "Mirror"
          : `${s.n}×`;
