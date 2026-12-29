import * as THREE from "three/webgpu";
import { frames } from "../app/frames";
import { audio } from "../audio/engine";
import { suitSound } from "../audio/suit";
import { pictured } from "../editor/vrDrum";
import { cardAtHand, type CardAtHand } from "../ui/cards";
import { outOfDate, sameBlow } from "../ui/messages";
import { VrBody, STRAP_DARK } from "./vrBody";
import { Glass, INK, LIT, MUTE, RIM, slab, type GlassSpot } from "./vrGlass";
import { vrStep } from "./vrLog";
import { FONT, type Aim } from "./vrPanel";

/**
 * The gadget as it is worn in flight: a big watch on the left wrist, in the glass of the one held in the builder
 * (editor/vrDrum.ts), as large as the body it is on. Its band goes round the wrist's joint, from the end of the sleeve to
 * the base of the hand, and on it, on the back of the wrist, are its case and its face: one piece between the forearm and
 * the hand, turned halfway between the two, so that the wrist reads as one. It moves only as the wrist does. All of its
 * face is one key: it opens the gadget's screen, or, with nothing to show there, the menu. What is on the face folds out
 * once they have looked at the watch for a moment, and folds back as they look away; till then the watch flashes for news.
 *
 * All that the game tells in a headset shows on the face (WristLog), and under its words the answers to a card of the
 * page's (ui/cards.ts) that asks something; what is more than the face holds, a page at a time. Open, the gadget's screen
 * is that face, and the log waits under it, unless a card asks. Its lines run along the arm, to the hand.
 */
export interface GadgetNow {
  gauges: { icon: string; text: string; level: number; low: boolean }[];
  buttons: {
    key: string;
    label: string;
    act(): void;
    on?: boolean;
    /** Wanted just now. */
    hot?: boolean;
    icon?: string;
  }[];
}
type Key = Pick<
  GadgetNow["buttons"][number],
  "key" | "label" | "on" | "hot" | "icon"
>;
const tint = (b: Key) => (b.hot && !b.on ? "#1a1206" : b.on ? LIT : INK);
/** What its keys do. */
interface Keys {
  menu(): void;
  guide(): void;
  /** There is something to tell of the controllers here. */
  guided(): boolean;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/**
 * The watch on the left wrist, m on a body of size 1, from the wrist's joint, in axes halfway between the forearm's (where
 * it has all of its roll) and the hand's: they hang along −Y from the elbow, the thumb's side +Z, the back of the hand +X.
 * How far from the bone its face is (clear of the glove's cuff), how long that face is along the arm, its middle over the
 * joint.
 */
const WATCH = { far: 0.046, long: 0.084 } as const;
/** How long and wide its face is: what is laid on it is no larger (vr.ts). */
export const WATCH_FACE = WATCH.long;
/**
 * Its band: how far along the arm from the joint each edge is (+ to the elbow: under the end of the sleeve and the cuff;
 * − on the base of the hand), how far out it is on the back of the wrist and to each side, and how thick it is. Its case,
 * from the band to under the face: how long along the arm and wide across it.
 */
const BAND = { from: 0.011, to: -0.013, x: 0.0235, z: 0.041, thick: 0.0025 };
const CASE = { long: 0.046, wide: 0.066 };
/**
 * Which way the face looks out of the wrist (from the back of it, as a watch is worn: square to the eyes when the forearm
 * is turned to read it).
 */
const OUT = V(1, 0, 0);
/** The band, round the bone: flatter on the back of the wrist and the palm than across it, its edges round. */
function bandShape() {
  const { from, to, x, z, thick } = BAND;
  // (its section along the arm, turned about the bone)
  const edge = slab(thick, from - to, thick / 2).getPoints(3);
  const g = new THREE.LatheGeometry(
    edge.map(
      (p) => new THREE.Vector2(z - thick / 2 + p.x, (from + to) / 2 + p.y),
    ),
    40,
  );
  return g.scale(x / z, 1, 1);
}
/** The case, from inside the band to just under the face's glass, out of the back of the wrist. */
function caseShape() {
  const low = BAND.x - BAND.thick;
  const g = new THREE.ExtrudeGeometry(slab(CASE.wide, CASE.long, 0.008), {
    depth: WATCH.far - 0.001 - low,
    bevelEnabled: false,
    curveSegments: 6,
  });
  // (its shape across the arm and along it)
  return g.applyMatrix4(
    new THREE.Matrix4()
      .makeBasis(V(0, 0, -1), V(0, 1, 0), V(1, 0, 0))
      .setPosition(low, 0, 0),
  );
}
const STRAP = new THREE.MeshStandardMaterial({
  color: STRAP_DARK,
  roughness: 0.85,
  side: THREE.DoubleSide,
});
const CASED = new THREE.MeshStandardMaterial({
  color: 0x39414b,
  roughness: 0.4,
  metalness: 0.7,
});
/** With no body to wear it: how far behind where the hand points its wrist is (as limbs.ts has it). */
const WRISTED = 0.045 + VrBody.SIZE.palm;
/** Dots to a metre, as on the builder's glass. */
const FINE = 1280 / 0.352;
/** The open screen's side, m. */
const SIDE = 0.15;
/** Finer than the builder's glass: it is nearer the eyes. */
const DOTS = 654;
/** The frame rate's pane in the bottom corner of the face, m on a body of size 1, and how far in from its edges. */
const RATE = { long: 0.064, wide: 0.016, in: 0.003 } as const;
/** The panes on the watch, against the size they are made: its face is the screen's side. */
const ON_WATCH = WATCH.long / SIDE;
const QUARTER = Math.PI / 2;
/** s they look at the watch before what is on it folds out, and may look away before it folds back. */
const LOOK = 0.5;
const AWAY = 0.3;
/** ms of each flash, lit and dark. */
const FLASH = 350;
/** The drum's fold turns over when the arm is held another way by this much more than halfway, in quarters. */
const STAY = 0.2;

const picture = (svg: string, color: string) =>
  pictured(`gadget ${color} ${svg}`, async () => {
    const img = new Image();
    const s = svg
      .replaceAll("currentColor", color)
      .replace(
        "<svg",
        '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"',
      );
    img.src = `data:image/svg+xml,${encodeURIComponent(s)}`;
    await img.decode();
    return createImageBitmap(img);
  });
const line = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  menu: line('<path d="M5 7h14M5 12h14M5 17h14"/>'),
  shut: line('<path d="M6 6l12 12M18 6L6 18"/>'),
  guide: line(
    '<path d="M7 7h10a5 5 0 0 1 5 5v1a4 4 0 0 1-7.2 2.4H9.200A4 4 0 0 1 2 13v-1a5 5 0 0 1 5-5z"/><path d="M8 9.500v3M6.500 11h3"/><circle cx="16.500" cy="11" r="1"/>',
  ),
};

/** The turn about its own middle that brings a pane's top uppermost as they see it, rad. */
const upright = (q: THREE.Quaternion, head: THREE.Camera) => {
  const top = V(0, 1, 0)
    .applyQuaternion(head.quaternion)
    .applyQuaternion(q.clone().invert());
  return Math.atan2(-top.x, top.y);
};

/** Messages in the log. */
const KEEPS = 20;
/**
 * How high the letters on its face are at least, dots (there are no others), and at most: a message as large as the face
 * holds it with every word whole, and a line for them.
 */
const BIG = 60;
const MOST = 100;
const LEAD = 1.3;
const EDGE = 18;
/** s that each page of a message longer than the face holds is on it: the next comes by itself, then the first again. */
const PAGE = 3;
/** A card's answers: how high the letters of each are, dots, the row of them, and what is round the words of each. */
const SAYS = 52;
const ROW = 120;
const PAD = 34;
/** ms from one buzz to the next: what comes sooner is told with it. */
const APART = 1_500;
/** s that a message is looked at before it counts as read. */
const SEEN = 1;
/** That is: the face turned to the eyes, and no further from the middle of the view (cosines: 53 and 32 degrees). */
const FACES = 0.6;
const IN_VIEW = 0.85;
/** s: looked at for so long, a message is done with, whatever it asked for; cut off sooner, it has this much more at most. */
const READ = 3;
const MORE = 5;
/** s that a card's answers are up before they are only a light on the watch. */
const CALLED = 20;

interface Message {
  text: string;
  ms: number;
  /** When it was said last, and how often. */
  at: number;
  n: number;
  /** The hand has been told of it. */
  rung: boolean;
  /** s it is to be on the pane yet, once it is read, and has been looked at there; and whether it is there now. */
  left: number;
  been: number;
  shown: boolean;
  /** Somebody says it aloud: it is news for as long as that takes. */
  spoken?: boolean;
  /** The words of the card of that id. */
  card?: string;
}
/** How a message is told, if not as any other. instead: in place of these words, if they are still there, and no news. */
export type Telling = Pick<Message, "spoken" | "card"> & { instead?: string };

/** It is yet to be read. (What is said aloud is heard.) */
const unread = (m: Message) => m.left > 0 && (!!m.spoken || m.been < SEEN);

/** The words in lines no wider than that, in letters of that size. */
function linesOf(
  p: Glass,
  text: string,
  size: number,
  wide: number,
  weight = 500,
) {
  const { g } = p;
  g.font = `${weight} ${size}px ${FONT}`;
  const fits = (s: string) => g.measureText(s).width <= wide;
  const lines = [""];
  for (let word of text.split(/\s+/)) {
    const both = `${lines.at(-1)!} ${word}`.trim();
    if (fits(both)) {
      lines[lines.length - 1] = both;
      continue;
    }
    // (a word longer than a line goes over several)
    while (!fits(word)) {
      let n = word.length - 1;
      while (n > 1 && !fits(word.slice(0, n))) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    lines.push(word);
  }
  return lines.filter(Boolean);
}

/**
 * The last messages, one at a time on the watch's face, in letters as large as it holds them (BIG to MOST): a card's
 * words while it asks, or else the oldest that is news, or else the newest. One stays unread until it was looked at, and
 * then has its time; the next comes after it. A card's answers are in a row under its words, as many rows as they take,
 * each whole. What is longer than the face holds is shown a page at a time (PAGE), in letters no smaller.
 */
export class WristLog {
  readonly glass: Glass;
  private readonly all: Message[] = [];
  private rangAt = -Infinity;
  private changed = true;
  /** The card's words and answers as it was painted last, and the page. */
  private upWas = "";
  /** The message on the face, since when, and how many pages it takes. */
  private on: Message | null = null;
  private onAt = 0;
  private pages = 1;

  constructor(rim: THREE.Material) {
    this.glass = new Glass(SIDE, SIDE, DOTS, 0.013, rim);
  }
  /** Something on it is yet to be read, or was just now and has its time. */
  get news() {
    return this.all.some((m) => m.left > 0);
  }
  /** Something on it is yet to be read. */
  get lit() {
    return this.all.some(unread);
  }
  /** The words of the card whose answers are up: they stay. */
  private keeps(m: Message, up: CardAtHand | null) {
    return !!up && m.card === up.id && m.text === up.words;
  }
  hasWords(up: CardAtHand) {
    return this.all.some((m) => this.keeps(m, up));
  }
  add(text: string, ms: number, { instead, spoken, card }: Telling = {}) {
    const at = performance.now();
    this.changed = true;
    if (instead) {
      const it = this.all.find((m) => m.text === instead);
      if (it) it.text = text;
      return;
    }
    const left = ms / 1000;
    const last = this.all.at(-1);
    if (last?.text === text) {
      // (said over and over in one moment is once)
      const again = at - last.at > 1000;
      Object.assign(last, { at, left, card: card ?? last.card });
      if (!again) return;
      last.n++;
      last.rung = false;
      last.been = 0;
    } else if (last && sameBlow(last.text, text))
      // (it goes on, and is told with more to it)
      Object.assign(last, { text, at, left, been: 0 });
    else {
      const is = { n: 1, rung: false, been: 0, shown: false };
      this.push({ text, ms, at, left, spoken, card, ...is });
    }
  }
  private push(m: Message) {
    this.changed = true;
    this.all.push(m);
    if (this.all.length <= KEEPS) return;
    // The oldest that was said aloud goes, else the oldest that was read, else the oldest.
    const up = cardAtHand();
    const all = this.all.filter((m) => !this.keeps(m, up));
    const done = all.filter((m) => !unread(m));
    this.drop(done.find((m) => m.spoken) ?? done[0] ?? all[0]);
  }
  /** That card is gone: its words too, if the hand hasn't been told of them. after: left in their place, and no news. */
  gone(card: string, after?: string) {
    const i = this.all.findIndex((m) => m.card === card && !m.rung);
    if (i < 0) return;
    const [m] = this.all.splice(i, 1);
    this.changed = true;
    if (after) this.push({ ...m, text: after, card: "", rung: true, left: 0 });
  }
  /**
   * Each frame. plays: they are in the game; there: and that wrist is seen; hidden: but the log is put away, and what is on
   * it waits to be read; looked: they look at it. True: something new has come, the hand is to feel it.
   */
  tick(
    dt: number,
    plays: boolean,
    there: boolean,
    hidden: boolean,
    looked: boolean,
  ) {
    const can = plays && there && !hidden;
    for (const m of this.all) {
      if (m.left <= 0) continue;
      const on = can && m.shown;
      if (on && looked) m.been += dt;
      // (what is said aloud goes on, seen or not)
      if ((on && !unread(m)) || m.spoken) m.left -= dt;
      else if (!plays && m.been)
        m.left = m.been > READ ? 0 : Math.min(m.left, MORE);
      if (m.left <= 0) this.changed = true;
    }
    if (!plays || !there) return false;
    const now = performance.now();
    let rings = false;
    for (const m of this.all) {
      if (m.rung) continue;
      m.rung = true;
      if (outOfDate(m.text, now - m.at)) m.left = 0;
      rings ||= m.left > 0;
    }
    if (!rings || now - this.rangAt < APART) return false;
    this.rangAt = now;
    return true;
  }
  /** Another session: nothing of this one is news there. */
  clear() {
    for (const m of [...this.all]) this.drop(m);
    this.changed = true;
  }
  /** It goes. Not in silence, if it was never looked at nor said aloud. (Not its words: a report may hold no names.) */
  private drop(m: Message) {
    this.all.splice(this.all.indexOf(m), 1);
    if (m.been || (m.spoken && !unread(m))) return;
    const s = Math.round((performance.now() - m.at) / 1000);
    vrStep(
      "message not looked at",
      `${m.text.length} letters, ${s} s old`,
      true,
    );
    console.info("Not looked at in the headset:", m.text);
  }
  /** While the pane is seen. press: a card's answers are on it, and this is what pressing one does. */
  paint(press: ((i: number) => void) | null = null) {
    const up = cardAtHand();
    const answers = (press && up?.buttons.map((b) => b.label)) ?? [];
    // (another card's turn: its words may have been out of view; or a long message's next page)
    const now = performance.now();
    const pageOf = () =>
      Math.floor((now - this.onAt) / 1000 / PAGE) % this.pages;
    const was = JSON.stringify([up?.words, answers, pageOf()]);
    if (!this.changed && was === this.upWas) return;
    this.changed = false;
    this.upWas = was;
    const back = [...this.all].reverse();
    const words = (m: Message) => (m.n > 1 ? `${m.text} ×${m.n}` : m.text);
    // The one on the face: the card's words (once, if it was told before), the oldest news, or the newest.
    const one =
      (answers.length ? back.find((m) => this.keeps(m, up)) : undefined) ??
      this.all.find((m) => m.left > 0) ??
      back[0];
    if (one !== this.on) {
      this.on = one ?? null;
      this.onAt = now;
    }
    // The face, dots, whatever it says.
    const wide = DOTS;
    // The answers, as long as their words, in rows no longer than the face: one longer than that is on more lines.
    const { g } = this.glass;
    const labels = answers.map((a) =>
      linesOf(this.glass, a, SAYS, wide - 2 * EDGE - 2 * PAD, 700),
    );
    const longs = labels.map((l) =>
      Math.max(
        ROW,
        ...l.map((s) => Math.ceil(g.measureText(s).width) + 2 * PAD),
      ),
    );
    const highs = labels.map((l) => ROW - 12 + (l.length - 1) * SAYS * LEAD);
    const rows: number[][] = [];
    longs.forEach((l, i) => {
      const row = rows.at(-1);
      const end = row ? row.reduce((x, j) => x + longs[j] + EDGE, 0) : 0;
      if (row && end + l <= wide - 2 * EDGE) row.push(i);
      else rows.push([i]);
    });
    const rowHigh = rows.map(
      (row) => Math.max(...row.map((i) => highs[i])) + 12,
    );
    // How high the words may be, over the answers.
    const top = DOTS - rowHigh.reduce((a, b) => a + b, 0);
    let size = MOST;
    // (letters larger than BIG keep twice as far from the edge, clear of its round corners)
    const edge = () => (size > BIG ? 2 * EDGE : EDGE);
    const lines = () =>
      one ? linesOf(this.glass, words(one), size, wide - 2 * edge()) : [];
    const fits = () => lines().length * size * LEAD <= top - 2 * edge();
    const whole = () =>
      !one ||
      lines().join(" ") === words(one).split(/\s+/).filter(Boolean).join(" ");
    // As large as the face holds it, no word broken; what doesn't fit even at BIG is shown a page at a time.
    while (size > BIG && !(fits() && whole())) size -= 4;
    const all = lines();
    const per = Math.max(1, Math.floor((top - 2 * edge()) / (size * LEAD)));
    this.pages = Math.max(1, Math.ceil(all.length / per));
    // (and it is there till its last page has been)
    if (one && one.left > 0 && this.pages > 1)
      one.left = Math.max(
        one.left,
        this.pages * PAGE - (now - this.onAt) / 1000,
      );
    const page = pageOf();
    const l = all.slice(page * per, (page + 1) * per);
    this.upWas = JSON.stringify([up?.words, answers, page]);
    for (const m of this.all) m.shown = m === one;
    const { glass } = this;
    glass.paint(JSON.stringify([size, l, answers]), () => {
      if (!one)
        glass.text("No messages yet", wide / 2, DOTS / 2, BIG, MUTE, "center");
      let y = Math.max(edge(), (top - l.length * size * LEAD) / 2);
      for (const s of l) {
        glass.text(s, wide / 2, y + (size * LEAD) / 2, size, INK, "center");
        y += size * LEAD;
      }
      // (the first is the one meant)
      let at = top - EDGE / 2;
      rows.forEach((row, r) => {
        const y = at;
        const all =
          row.reduce((x, i) => x + longs[i], 0) + EDGE * (row.length - 1);
        let x = (wide - all) / 2;
        for (const i of row) {
          const b = { label: answers[i], hot: !i, key: `${i}` };
          const [w, h] = [longs[i], rowHigh[r] - 12];
          glass.card(x, y, w, h, false, b.hot ? "#f08a24" : undefined);
          const l = labels[i];
          l.forEach((s, k) =>
            glass.text(
              s,
              x + w / 2,
              y + h / 2 + 1 + (k - (l.length - 1) / 2) * SAYS * LEAD,
              SAYS,
              tint(b),
              "center",
              true,
            ),
          );
          glass.spots.push({
            x,
            y,
            w,
            h,
            act: () => {
              pressed(glass);
              press?.(i);
            },
          });
          x += w + EDGE;
        }
        at += rowHigh[r];
      });
    });
  }
}

/** ms after another card has come in which nothing is pressed: that was meant for the one before. */
const FRESH = 400;

let worn: VrGadget | null = null;
const place = new THREE.Vector3();
/**
 * Where the watch is (scene axes), for what is heard from it; null: it isn't on the wrist. The same vector each time.
 */
export function gadgetPlace(): THREE.Vector3 | null {
  return worn?.group.parent ? worn.at(place) : null;
}

/** The sound is told where the ears are: in flight, not in the hangar or the map. */
let eared = () => false;
export function gadgetEars(told: () => boolean) {
  eared = told;
}
/** It is now: what is heard from the watch can be placed. */
export const earsLive = () => eared();

/** A key pressed, heard from its pane, where that can be placed. */
function pressed(pane: Glass) {
  if (!eared()) return suitSound("press");
  const at = pane.group.getWorldPosition(new THREE.Vector3());
  audio.from(at, () => suitSound("press"));
}

export class VrGadget {
  readonly group = new THREE.Group();
  /** The rims of its panes, which light up for a message. */
  private readonly rim = RIM.clone();
  readonly log = new WristLog(this.rim);
  /** The whole face, to be tapped. */
  private readonly tap = new THREE.Mesh(
    new THREE.PlaneGeometry(WATCH.long, WATCH.long),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  private readonly screen = new Glass(SIDE, SIDE, DOTS, 0.013, this.rim);
  /** The frame rate and what is drawn, while the settings have them on; and what is painted there. */
  private readonly rate = new Glass(
    RATE.long,
    RATE.wide,
    Math.round(RATE.long * FINE),
    0.003,
  );
  private rateSaid = "";
  /** What it is on the wrist with: its band round it, and its case. */
  private readonly band = new THREE.Mesh(bandShape(), STRAP);
  private readonly case = new THREE.Mesh(caseShape(), CASED.clone());
  /** A card's answers are on the log. */
  private answering = false;
  /** The card whose answers are there, and since when. */
  private card: CardAtHand | null = null;
  private cardAt = 0;
  private readonly met = new WeakSet<object>();
  private wants = false;
  /** How far up the screen is, and how far the log is folded out, 0..1. */
  private up = 0;
  private fold = 0;
  /** s they have looked at the watch, and away from it; and whether that has what is on it out. */
  private gaze = 0;
  private off = 0;
  out = false;
  /** Where the drum folds to is turned over, to be the right way up to the eyes. */
  private over = false;
  private now: GadgetNow | null = null;
  /** s that the log and the answers are up yet, though all is read. */
  private reads = 0;
  private hot: { pane: Glass; spot: GlassSpot } | null = null;
  private seen = false;
  /** A tap does nothing: something else is in that hand, or has the controllers. */
  private bare = false;
  /** A card asks, or a message waits, and that is only a light on the watch just now. */
  private sign = false;
  /** Where the forearm (by the wrist) and the hand were put last, in the rig's axes, and when. */
  private readonly fore = new THREE.Matrix4();
  private readonly hand = new THREE.Matrix4();
  private foreAt = -Infinity;

  constructor(private readonly own: Keys) {
    // (the one worn is found by wornAt; nothing else to hand it over)
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    worn = this;
    this.group.add(
      this.tap,
      this.screen.group,
      this.log.glass.group,
      this.rate.group,
      this.band,
      this.case,
    );
  }
  /** Where the watch is, put into `to` (scene axes): by its face, which is placed every frame. */
  at(to: THREE.Vector3) {
    return this.tap.getWorldPosition(to);
  }
  /**
   * The watch's body, just under its face, in the rig's axes, and the body's size: the builder's drum folds into it
   * (editor/vrDrum.ts). Where the watch is, it stays. The drum, unlike all the watch shows, is turned over to be upright
   * to the eyes (its lines along the arm either way; z out of the sleeve).
   */
  body(hand: THREE.Object3D, head: THREE.Camera, to: THREE.Matrix4) {
    const [at, q, size] = this.watch(hand, WATCH.far - 0.004);
    const off = Math.abs(upright(q, head));
    const m = STAY * QUARTER;
    if (this.over ? off < QUARTER - m : off > QUARTER + m)
      this.over = !this.over;
    if (this.over)
      q.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI));
    return to.compose(at, q, V(size, size, size));
  }
  /** The watch's face, in the rig's axes and the body's size: what is more than it can hold grows from it (vr.ts). */
  face(hand: THREE.Object3D, to: THREE.Matrix4) {
    const [at, q, size] = this.watch(hand);
    return to.compose(at, q, V(size, size, size));
  }
  /** The screen is up. */
  get open() {
    return this.wants && !!this.now;
  }
  /** They look at the watch: its face is in view and faces the eyes. (It never turns to them.) head: in the rig's axes, as it is. */
  looked(head: THREE.Camera) {
    const group = this.tap;
    if (!this.group.parent) return false;
    const to = group.position.clone().sub(head.position).normalize();
    return (
      -to.dot(V(0, 0, 1).applyQuaternion(group.quaternion)) > FACES &&
      to.dot(V(0, 0, -1).applyQuaternion(head.quaternion)) > IN_VIEW
    );
  }
  /** Where the left forearm (its last roll bone) and hand of the body they see are now. */
  strap(fore: THREE.Object3D, hand: THREE.Object3D, rig: THREE.Object3D) {
    fore.updateWorldMatrix(true, false);
    hand.updateWorldMatrix(false, false);
    this.fore.copy(rig.matrixWorld).invert();
    this.hand.copy(this.fore).multiply(hand.matrixWorld);
    this.fore.multiply(fore.matrixWorld);
    this.foreAt = performance.now();
  }

  /**
   * Each frame. All the watch shows is fixed to the arm, and turns only as that does. hand: the left one's ray, in the
   * rig's axes. now: null: it has nothing to show, and is shut.
   * holds: that hand has hold of something. says: the log may be seen, and card is what asks then. bare: a tap does nothing.
   * covered: something is over that hand.
   */
  frame(
    dt: number,
    hand: THREE.Object3D,
    now: GadgetNow | null,
    {
      says,
      card,
      bare,
      holds,
      covered,
      looked,
    }: {
      says: boolean;
      card: CardAtHand | null;
      bare: boolean;
      holds: boolean;
      covered: boolean;
      looked: boolean;
    },
  ) {
    this.now = now;
    this.off = looked ? 0 : this.off + dt;
    if (looked) this.gaze += dt;
    else if (this.off > AWAY) this.gaze = 0;
    const out = this.gaze >= LOOK;
    if (this.out && !out) this.wants = false;
    this.out = out;
    if (card && card.card !== this.card?.card) this.reads = CALLED;
    else if (!card) this.reads = 0;
    this.card = says ? card : null;
    if (card?.stays) this.reads = CALLED;
    const k = 1 - Math.exp(-dt * 16);
    this.up += (+(this.open && out) - this.up) * k;
    this.fold += (+out - this.fold) * k;
    // What was read is out of the way of a hand that has hold of something, till it lets go.
    const calls = this.reads > 0 && !holds;
    if (calls && says) this.reads -= dt;
    const reading = says && (this.log.news || calls || this.open);
    const asks = reading && !!this.card;
    if (asks && (!this.answering || !this.met.has(this.card!.card)))
      this.cardAt = performance.now();
    const hidden = this.hides(covered, card);
    this.sign = says && (!!card || this.log.lit) && (!out || hidden);
    this.bare = bare;
    const { screen, band, tap } = this;
    const [joint, wrist, size, onBody] = this.wrist(hand);
    band.visible = onBody; // (the case stays: it is what there is to tap)
    for (const o of [band, this.case]) {
      o.position.copy(joint);
      o.quaternion.copy(wrist);
      o.scale.setScalar(size);
    }
    const [face, watch] = this.watch(hand);
    tap.position.copy(face);
    tap.quaternion.copy(watch);
    tap.scale.setScalar(size);
    const shown = !bare && this.up > 0.02;
    screen.group.visible = shown;
    if (shown) {
      screen.group.position.copy(face);
      screen.group.quaternion.copy(watch);
      screen.group.scale.setScalar(size * ON_WATCH * Math.max(0.05, this.up));
    }
    this.hang(face, watch, size, reading, hidden);
    this.showRate(face, watch, size, covered);
    if (!this.seen) this.hot = null;
    this.seen = false;
    if (now) this.paint(now);
    for (const p of [screen, this.log.glass])
      p.point(this.hot?.pane === p ? this.hot.spot : null);
  }
  /**
   * The wrist's joint, in the rig's axes: where it is, its turn halfway between the forearm's (where that has all of its
   * roll) and the hand's, the body's size, and whether a body is seen. While none is, by the hand alone.
   */
  private wrist(
    hand: THREE.Object3D,
  ): [THREE.Vector3, THREE.Quaternion, number, boolean] {
    const at = V(0, 0, 0);
    const q = new THREE.Quaternion();
    const size = V(1, 1, 1);
    if (performance.now() - this.foreAt < 200) {
      const fore = new THREE.Quaternion();
      this.fore.decompose(V(0, 0, 0), fore, size);
      this.hand.decompose(at, q, V(1, 1, 1));
      return [at, fore.slerp(q, 0.5), size.x, true];
    }
    hand.matrix.decompose(at, q, V(1, 1, 1));
    // (a ray points along −Z, the thumb's side up)
    q.multiply(
      new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(V(-1, 0, 0), V(0, 0, 1), V(0, 1, 0)),
      ),
    );
    at.add(V(0, WRISTED, 0).applyQuaternion(q));
    return [at, q, 1, false];
  }
  /**
   * The watch's face, or so far from the bone: its middle, over the joint, its turn (lines along the arm to the hand, as a
   * watch is read), and the body's size.
   */
  private watch(
    hand: THREE.Object3D,
    far: number = WATCH.far,
  ): [THREE.Vector3, THREE.Quaternion, number] {
    const [at, q, size] = this.wrist(hand);
    at.add(
      OUT.clone()
        .multiplyScalar(far * size)
        .applyQuaternion(q),
    );
    const top = V(0, -1, 0);
    q.multiply(
      new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(top.clone().cross(OUT), top, OUT),
      ),
    ).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), QUARTER));
    return [at, q, size];
  }
  /** A tap on its face: the screen, where it has something to show, else the menu. */
  private call() {
    pressed(this.screen);
    if (this.now) this.wants = true;
    else this.own.menu();
  }
  /**
   * The frame rate, in the bottom right corner of the face, whether or not anything else is on it. covered: something is
   * over that hand, and it stands out past a board laid on the face.
   */
  private showRate(
    at: THREE.Vector3,
    turn: THREE.Quaternion,
    size: number,
    covered: boolean,
  ) {
    const said = frames.shown();
    const { group, W, H } = this.rate;
    group.visible = !!said;
    if (!said) return;
    group.position
      .set(
        (WATCH.long - RATE.long) / 2 - RATE.in,
        (RATE.wide - WATCH.long) / 2 + RATE.in,
        covered ? 0.015 : 0.004,
      )
      .multiplyScalar(size)
      .applyQuaternion(turn)
      .add(at);
    group.quaternion.copy(turn);
    group.scale.setScalar(size);
    if (said === this.rateSaid) return;
    this.rateSaid = said;
    this.rate.paint(said, () => {
      const lines = said.split("\n");
      lines.forEach((l, i) =>
        this.rate.text(
          l,
          W / 2,
          (H * (i + 0.5)) / lines.length,
          20,
          INK,
          "center",
        ),
      );
    });
  }
  /**
   * The log on the watch's face, with the answers of a card that asks under its words, as large as the face's own and in its
   * plane. While the screen is up it waits under that, with what is news, unless a card asks: then it is over the screen.
   */
  private hang(
    at: THREE.Vector3,
    turn: THREE.Quaternion,
    size: number,
    reading: boolean,
    hidden: boolean,
  ) {
    const { log } = this;
    const card = reading ? this.card : null;
    const { glass } = log;
    const { group } = glass;
    this.rim.emissive.set(this.glows ? LIT : 0x000000);
    const flash = this.sign && performance.now() % (2 * FLASH) < FLASH;
    this.case.material.emissive.set(flash ? LIT : 0x000000);
    group.visible = reading && !hidden && this.fold > 0.02;
    this.answering = !!card && group.visible;
    if (card) this.met.add(card.card);
    if (!reading) return;
    const press = (i: number) => {
      if (performance.now() - this.cardAt > FRESH)
        this.card?.buttons[i]?.press();
    };
    if (!hidden && this.out) log.paint(card && press);
    // On its own scale, on the face (a little over the screen).
    const k = size * ON_WATCH;
    group.quaternion.copy(turn);
    group.position.copy(
      V(0, 0, 0.002 * size)
        .applyQuaternion(turn)
        .add(at),
    );
    group.scale.setScalar(k * this.fold);
  }
  /** Lit for a message, seen or put away, or for a card that waits. */
  private get glows() {
    return this.sign || (this.log.glass.group.visible && this.log.lit);
  }
  /**
   * The log is put away, and what is news waits: under the screen while that is up, or as something covers that hand.
   * Never while a card asks.
   */
  hides(covered: boolean, card: CardAtHand | null) {
    if (card) return false;
    if (this.open) return !this.bare;
    return covered;
  }
  /** Something asks there, or its key is lit for that. */
  get asking() {
    return !!this.group.parent && !!this.card;
  }
  /** They have seen what that card asks. */
  knows(card: object) {
    return this.met.has(card);
  }
  /** What a finger or a ray is at. */
  aim(ray: THREE.Raycaster): Aim | null {
    if (!this.group.parent) return null;
    // (while the screen comes up or goes, a press there is meant for that)
    const crossing = !this.bare && this.up > 0.02 && this.up < 0.98;
    const panes = [
      ...(this.answering && !crossing ? [this.log.glass] : []),
      ...(!this.bare && this.up >= 0.5 ? [this.screen] : []),
    ];
    const [at] = panes
      .flatMap((pane) => {
        const h = pane.hit(ray);
        return h ? [{ ...h, pane }] : [];
      })
      .sort((a, b) => a.far - b.far);
    if (at) {
      const { far, spot, pane } = at;
      this.seen = true;
      this.hot = spot && { pane, spot };
      return { far, press: () => spot?.act?.() };
    }
    // (the face itself: not while a card's answers are on it)
    if (this.bare || this.answering || this.up > 0.02) return null;
    const face = ray.intersectObject(this.tap, false)[0];
    return face ? { far: face.distance, press: () => this.call() } : null;
  }

  /** A round key with a picture on it. */
  private round(
    p: Glass,
    x: number,
    y: number,
    r: number,
    icon: string,
    act: () => void,
  ) {
    const { g } = p;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fillStyle = "rgba(255,255,255,.09)";
    g.fill();
    const img = picture(icon, INK);
    const k = r * 1.25;
    if (img) g.drawImage(img, x - k / 2, y - k / 2, k, k);
    p.spots.push({
      x: x - r,
      y: y - r,
      w: 2 * r,
      h: 2 * r,
      act: () => {
        pressed(p);
        act();
      },
    });
  }
  private paint({ gauges, buttons }: GadgetNow) {
    const { screen: p, own } = this;
    const pics = [
      ...buttons.map((b) => b.icon && picture(b.icon, tint(b))),
      ...gauges.map((x) => picture(x.icon, x.low ? "#ff8a75" : MUTE)),
      ...[ICON.menu, ICON.guide, ICON.shut].map((i) => picture(i, INK)),
    ];
    const key = JSON.stringify([
      buttons.map((b) => [b.label, b.on, b.hot]),
      gauges.map((x) => [x.text, Math.round(x.level * 100), x.low]),
      pics.map((x) => !!x),
    ]);
    p.paint(key, () => {
      const { g } = p;
      const M = 14;
      gauges.forEach((x, i) => {
        const y = 30 + i * 42;
        const color = x.low ? "#ff8a75" : INK;
        const img = picture(x.icon, x.low ? "#ff8a75" : MUTE);
        if (img) g.drawImage(img, M + 14, y - 18, 36, 36);
        g.fillStyle = "rgba(255,255,255,.12)";
        g.beginPath();
        g.roundRect(M + 62, y - 7, 150, 14, 7);
        g.fill();
        g.fillStyle = x.low ? "#ff8a75" : "#8ff0b0";
        g.beginPath();
        g.roundRect(
          M + 62,
          y - 7,
          Math.max(14, 150 * Math.min(1, x.level)),
          14,
          7,
        );
        g.fill();
        // (red says it with a mark too)
        const text = x.low ? `${x.text} !!` : x.text;
        p.text(text, M + 226, y + 1, 32, color, "left", true, 160, 22);
      });
      const r = 34;
      this.round(p, p.W - M - r, 50, r, ICON.shut, () => (this.wants = false));
      this.round(p, p.W - M - 3 * r - 12, 50, r, ICON.menu, () => own.menu());
      this.round(p, p.W - M - 5 * r - 24, 50, r, ICON.guide, () => {
        this.wants = false;
        own.guide();
      });
      this.rows(p, buttons, 100, (key) =>
        this.now?.buttons.find((l) => l.key === key)?.act(),
      );
    });
  }
  /** Buttons down the rest of a pane, from so many dots on. */
  private rows(
    p: Glass,
    buttons: readonly Key[],
    top: number,
    press: (key: string) => void,
  ) {
    const { g } = p;
    const M = 14;
    // Two to a row; a long one that is wanted now has a row to itself, and one too long for half of it.
    const long = (b: Key) => b.label.length > (b.hot ? 14 : 21);
    const rows: Key[][] = [];
    for (const b of buttons) {
      const last = rows.at(-1);
      if (!long(b) && last?.length === 1 && !long(last[0])) last.push(b);
      else rows.push([b]);
    }
    const h = Math.min(92, (p.H - top - 8) / rows.length);
    rows.forEach((row, j) => {
      const alone = long(row[0]);
      const w = alone ? p.W - 2 * M : (p.W - 3 * M) / 2;
      row.forEach((b, i) => {
        const x = M + i * (w + M);
        const y = top + j * h;
        const main = !!b.hot && !b.on;
        p.card(x, y, w, h - 8, !!b.on, main ? "#f08a24" : undefined);
        const img = b.icon && picture(b.icon, tint(b));
        const k = Math.min(46, h - 26);
        if (img) g.drawImage(img, x + 16, y + (h - 8 - k) / 2, k, k);
        const from = b.icon ? x + k + 28 : x + 20;
        p.text(
          b.label,
          from,
          y + (h - 8) / 2 + 1,
          36,
          tint(b),
          "left",
          true,
          x + w - 12 - from,
          24,
        );
        p.spots.push({
          x,
          y,
          w,
          h: h - 8,
          act: () => {
            pressed(p);
            press(b.key);
          },
        });
      });
    });
  }
}
