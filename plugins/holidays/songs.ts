import type { Song } from "../../src/plugins/api";

// Old tunes, all in the public domain, written the way LilyPond does: c d e f g a b, "is" sharp, "es" flat, ' and , an octave
// up and down from the nearest one, then the length (4 a quarter) if it changes. All are moved into the score's key, D.
const STEP: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};
const LETTERS = "cdefgab";
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const named = (midi: number) =>
  `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;

/** octave: the one the tune's first note is near the C of. chords: one for every `each` beats. up: semitones to D. */
function song(
  name: string,
  bpm: number,
  octave: number,
  up: number,
  tune: string,
  each: number,
  chords: string,
  pickup = 0,
): Song {
  const notes: Song["notes"] = [];
  let at = 0;
  let len = 1;
  let last = octave * 7;
  for (const word of tune.trim().split(/\s+/)) {
    const [, l, sharp, marks, n, dots] =
      /^([a-g])(is|es)?([',]*)(\d*)(\.*)$/.exec(word)!;
    let s = LETTERS.indexOf(l) + Math.floor(last / 7) * 7;
    if (s - last > 3) s -= 7;
    else if (last - s > 3) s += 7;
    for (const m of marks) s += m === "'" ? 7 : -7;
    last = s;
    if (n) len = (4 / Number(n)) * (dots ? 1.5 : 1);
    notes.push([
      at,
      named(
        (Math.floor(s / 7) + 1) * 12 +
          STEP[l] +
          (sharp === "is" ? 1 : sharp === "es" ? -1 : 0) +
          up,
      ),
      len,
    ]);
    at += len;
  }
  chords
    .trim()
    .split(/\s+/)
    .forEach((c, i) => {
      const root = STEP[c[0].toLowerCase()] + (c[1] === "b" ? -1 : 0);
      const third = c.endsWith("m") ? 3 : 4;
      const low = 36 + ((root + up + 12) % 12);
      const mid = low + 12;
      notes.push([
        pickup + i * each,
        [named(low), named(mid), named(mid + third), named(mid + 7)],
        each,
        "soft",
      ]);
    });
  return { name, bpm, beats: at, notes: notes.sort((a, b) => a[0] - b[0]) };
}

/** Pierpont, 1857. */
export const jingleBells = song(
  "Jingle Bells",
  176,
  5,
  2,
  `
  e4 e e2 e4 e e2 e4 g c,4. d8 e1 f4 f f4. f8 f4 e e e8 e e4 d d e d2 g
  e4 e e2 e4 e e2 e4 g c,4. d8 e1 f4 f f4. f8 f4 e e e8 e g4 g f d c1`,
  4,
  "C C C C F C D G C C C C F C G C",
);
/** Welsh, 16th century. */
export const deckTheHalls = song(
  "Deck the Halls",
  144,
  5,
  2,
  `
  g'4. f8 e4 d c d e c d8 e f d e4. d8 c4 b c2 g'4. f8 e4 d c d e c d8 e f d e4. d8 c4 b c2
  d4. e8 f4 d e4. f8 g4 d e8 fis g4 a8 b c4 b a g2 g4. f8 e4 d c d e c a'8 a a a g4. f8 e4 d c2`,
  4,
  "C C G C C C G C G C G G C C F C",
);
/** Gruber, 1818. */
export const silentNight = song(
  "Silent Night",
  66,
  5,
  2,
  `
  g8. a16 g8 e4. g8. a16 g8 e4. d'4 d8 b4. c4 c8 g4. a4 a8 c8. b16 a8 g8. a16 g8 e4. a4 a8 c8. b16 a8 g8. a16 g8 e4.
  d'4 d8 f8. d16 b8 c4. e4. c8 g e g8. f16 d8 c2.`,
  3,
  "C C G C F C F C G C G C",
);
/** Ma'oz Tzur, "Rock of Ages": the Ashkenazi melody sung after lighting the candles, known since the 1700s. */
export const maozTzur = song(
  "Ma'oz Tzur",
  104,
  5,
  2,
  `
  c4 g c f e d c4. g'8 g4 a d, e8 f8 e4 d c2 c4 g c f e d c4. g'8 g4 a d, e8 f8 e4 d c4. g'8 g4. g8 a4 b c2 g c4 b a g g8 f e f d2
  e4. f8 g4. a8 d,4. e8 f2 e4 c a' g8 f e4 f g2 e4. f8 g4. a8 d,4. e8 f2 e4 c a' g8 f e4 d c2`,
  2,
  "C F C C C G G C C F C C C G G C G G C C Am C C G C C G G C F C G C C G G C F G C",
);
/** Scottish, 1799: for the new year, whoever is keeping it. */
export const auldLangSyne = song(
  "Auld Lang Syne",
  92,
  5,
  -3,
  `
  c4 f4. f8 f4 a g4. f8 g4 a f4. f8 a4 c d2. d4 c4. a8 a4 f g4. f8 g4 a f4. d8 d4 c f2.
  d'4 c4. a8 a4 f g4. f8 g4 d' c4. a8 a4 c d2. d4 c4. a8 a4 f g4. f8 g4 a f4. d8 d4 c f2.`,
  2,
  "F F C C F F Bb Bb F F C C Bb C F F F F C C F F Bb Bb F F C C Bb C F F",
  1,
);
