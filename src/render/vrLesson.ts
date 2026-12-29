import * as THREE from "three/webgpu";
import { lessonOf, type Lesson, type Room, type Step } from "../app/lessons";
import { drawController, partAt, type Side } from "./vrButtons";
import { Glass, INK, LIT, MUTE, SMALL, type GlassSpot } from "./vrGlass";
import { FONT, type Target } from "./vrPanel";
import { vrPrefs } from "./vrPrefs";

/** The board: its size, m, and its dots across. At 1.3 m the least text on it (SMALL) is then 1.45 degrees. */
const SIZE = { w: 0.86, h: 0.8, dots: 1200 };
/** Where it stands from where they do, m: to the right of the ship (and of the map, which is wider), 1.3 m off. */
const PLACE = { room: { x: 0.73, z: -1.08 }, map: { x: 0.9, z: -0.94 } };
/** Its middle is this far under their eyes, m; less of a change in those leaves it where it is. */
const UNDER = 0.14;
const STEADY = 0.2;
/** What is lit on the controller, and the lines from it. */
const GREEN = "#6be38f";
/** The card with the picture on it, dots. */
const CARD = { x: 48, y: 390, w: 1104, h: 548 };
/** The controller on it: its size (of 240 × 340) and where its left edge and top are. */
const PAD = { size: 1.5, x: 420, y: 414 };
const PHONES = new Path2D("M4 14v-2a8 8 0 0 1 16 0v2");
const UP = new THREE.Vector3(0, 1, 0);

/** The board of a lesson (app/lessons.ts), in the room it is about. */
export class VrLesson {
  /** In its place: what somebody else asks here, and the way on and back (null: nobody does). */
  asks: {
    title: string;
    words: string;
    /** It has been done: on they can go. */ filled: boolean;
    back: () => void;
    go: () => void;
  } | null = null;
  readonly group = new THREE.Group();
  private readonly glass = new Glass(SIZE.w, SIZE.h, SIZE.dots);
  private readonly lesson: Lesson;
  private at: THREE.Matrix4 | null = null;
  /** How high its middle is over their floor, m. */
  private high = 0;
  /** The key a beam or a finger is on, this frame. */
  private hot: GlassSpot | null = null;
  private readonly turn = new THREE.Quaternion();

  constructor(private readonly room: Room) {
    this.lesson = lessonOf(room);
    this.group.add(this.glass.group);
    this.group.visible = false;
  }
  /** The player has come into the room. at: where that is (its origin is the floor under them, ahead −Z). burns: the map has a path to plan one on. */
  begin(at: THREE.Matrix4, burns = false) {
    this.at = at;
    this.high = 0;
    this.lesson.burns = burns;
  }
  end() {
    this.at = null;
    this.group.visible = false;
    this.lesson.leave();
  }
  readonly aim: Target = (ray) => {
    if (!this.group.visible) return null;
    const hit = this.glass.hit(ray);
    if (!hit) return null;
    const { spot } = hit;
    if (spot) this.hot = spot;
    return { far: hit.far, press: () => spot?.act?.() };
  };
  /** Each frame. shown: there is room for it just now. bare: no controllers, only hands. */
  update(dt: number, eyes: THREE.Vector3, bare: boolean, shown: boolean) {
    if (this.asks) return this.ask(eyes, bare, shown);
    if (shown && this.at) this.lesson.tick(dt, bare);
    const step = this.at && shown ? this.lesson.step : null;
    this.group.visible = !!step;
    if (!step) return;
    this.stand(eyes);
    const { index, steps } = this.lesson;
    this.glass.paint(
      `${step.id}|${index}|${steps.length}|${bare}|${vrPrefs.swap}`,
      () => this.draw(step, index, steps.length, bare),
    );
    this.glass.point(this.hot);
    this.hot = null;
  }
  private ask(eyes: THREE.Vector3, bare: boolean, shown: boolean) {
    this.group.visible = shown && !!this.at;
    if (!this.group.visible) return;
    this.stand(eyes);
    const { title, words, filled, back, go } = this.asks!;
    const p = this.glass;
    p.paint(`${title}|${words}|${filled}|${bare}`, () => {
      const wide = p.W - 96;
      this.head(title);
      const lines: string[] = [];
      p.g.font = `500 50px ${FONT}`;
      for (const w of words.split(" ")) {
        const both = lines.length ? `${lines.at(-1)} ${w}` : w;
        if (lines.length && p.g.measureText(both).width <= wide)
          lines[lines.length - 1] = both;
        else lines.push(w);
      }
      lines.forEach((l, i) => p.text(l, 48, 262 + i * 66, 50));
      const y = p.H - 172;
      const how = `${bare ? "Pinch" : "Point at"} a part, hold on, and let go at the gap.`;
      if (!filled) p.text(how, 48, y - 50, SMALL, MUTE, "left", false, wide);
      p.button({ x: 48, y, w: 300, h: 124, act: back }, "Back");
      p.button(
        { x: 372, y, w: p.W - 420, h: 124, act: filled ? go : undefined },
        "Fly",
        "",
        filled ? "main" : "plain",
      );
    });
    p.point(this.hot);
    this.hot = null;
  }
  private stand(eyes: THREE.Vector3) {
    const at = this.at!;
    const high = eyes.y - at.elements[13] - UNDER;
    if (Math.abs(high - this.high) > STEADY) this.high = high;
    const { z } = PLACE[this.room];
    const x = vrPrefs.swap ? -PLACE[this.room].x : PLACE[this.room].x;
    this.group.position.set(x, this.high, z).applyMatrix4(at);
    this.turn.setFromAxisAngle(UP, Math.atan2(-x, -z));
    this.group.quaternion.setFromRotationMatrix(at).multiply(this.turn);
  }

  /** Who speaks, and of what. */
  private head(title: string) {
    const p = this.glass;
    const { g } = p;
    g.save();
    g.translate(46, 36);
    g.scale(2.6, 2.6);
    g.strokeStyle = LIT;
    g.lineWidth = 2.2;
    g.lineCap = "round";
    g.stroke(PHONES);
    g.strokeRect(3, 14, 4, 6);
    g.strokeRect(17, 14, 4, 6);
    g.restore();
    p.text("Mission Control", 126, 70, 50, LIT, "left", true);
    p.text(title, 48, 166, 76, INK, "left", true, p.W - 96);
  }
  private draw(step: Step, index: number, of: number, bare: boolean) {
    const p = this.glass;
    const { g, W, H } = p;
    this.head(step.title);
    const short = (bare && step.bare?.short) || step.short;
    g.font = `italic 500 52px ${FONT}`;
    g.fillStyle = INK;
    g.textAlign = "left";
    const lines = `“${short}”`.split("\n");
    lines.forEach((t, i) => g.fillText(t, 48, 264 + i * 66, W - 96));
    p.card(CARD.x, CARD.y, CARD.w, CARD.h);
    if (bare) this.drawHands(step);
    else this.drawPad(step);
    for (let i = 0; i < of; i++) {
      g.beginPath();
      g.arc(66 + i * 56, H - 90, i === index ? 19 : 13, 0, 7);
      g.fillStyle = i < index ? GREEN : i === index ? LIT : "#31476a";
      g.fill();
    }
    const last = index === of - 1;
    p.button(
      {
        x: W - 318,
        y: H - 152,
        w: 270,
        h: 116,
        act: () => (last ? this.lesson.done() : this.lesson.skip()),
      },
      last ? "Done" : "Skip",
    );
  }
  private drawPad(step: Step) {
    const { g } = this.glass;
    const busy: Side = vrPrefs.swap ? "left" : "right";
    const side: Side = !step.idle ? busy : busy === "right" ? "left" : "right";
    const { size, x, y } = PAD;
    drawController(
      g,
      side,
      x,
      y,
      size,
      null,
      step.keys.map((k) => k.part),
    );
    for (const k of step.keys) {
      const [ax, ay] = partAt(side, k.part, x, y, size);
      // The right hand's trigger is at its left and its grip and stick at its right; the left hand is the mirror of it.
      const left = (k.part === "trigger") === (side === "right");
      this.label(k.name, k.what, left, ax, ay);
    }
    if (step.round) this.round(x + 120 * size, y + 230 * size);
  }
  private drawHands(step: Step) {
    const { pose, name, what } = step.hands;
    const at = drawHand(this.glass.g, pose, 600, 670, !!name);
    // (the pinch is at the hand's left, the rest at its right)
    if (name) this.label(name, what, pose === "pinch", ...at);
    if (step.round) this.round(600, 800);
  }
  /** A name and a word or two at one side of the card, and the line to what it is about. */
  private label(
    name: string,
    what: string,
    left: boolean,
    ax: number,
    ay: number,
  ) {
    const p = this.glass;
    const { g } = p;
    const x = left ? 80 : 830;
    const y = Math.max(480, Math.min(860, ay));
    g.strokeStyle = GREEN;
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(left ? x + 300 : x - 16, y);
    g.stroke();
    p.text(name, x, y - 30, 52, INK, "left", true, 320);
    p.text(what, x, y + 32, SMALL, MUTE, "left", false, 320);
  }
  /** An arrow round, under the wrist: turn it. */
  private round(x: number, y: number) {
    const { g } = this.glass;
    g.strokeStyle = g.fillStyle = LIT;
    g.lineWidth = 10;
    g.beginPath();
    g.ellipse(x, y, 130, 44, 0, -0.35, Math.PI + 0.35);
    g.stroke();
    const [tx, ty] = [x + 130 * Math.cos(-0.35), y + 44 * Math.sin(-0.35)];
    g.beginPath();
    g.moveTo(tx - 6, ty - 38);
    g.lineTo(tx + 26, ty + 12);
    g.lineTo(tx - 32, ty + 6);
    g.fill();
  }
}

type G = CanvasRenderingContext2D;
type Line = [number, number][];
/** A right hand from the back, by the bones of it: round its middle, each a line and how thick. */
const HANDS: Record<Step["hands"]["pose"], { bones: [number, Line][] }> = {
  open: {
    bones: [
      [
        66,
        [
          [-70, 30],
          [-86, -96],
        ],
      ],
      [
        66,
        [
          [-20, 10],
          [-22, -150],
        ],
      ],
      [
        66,
        [
          [34, 12],
          [46, -132],
        ],
      ],
      [
        56,
        [
          [80, 34],
          [112, -68],
        ],
      ],
      [
        72,
        [
          [-78, 96],
          [-166, 24],
          [-184, -24],
        ],
      ],
    ],
  },
  pinch: {
    bones: [
      [
        66,
        [
          [-20, 12],
          [-2, -130],
        ],
      ],
      [
        66,
        [
          [34, 14],
          [68, -108],
        ],
      ],
      [
        56,
        [
          [80, 36],
          [134, -50],
        ],
      ],
      [
        66,
        [
          [-70, 32],
          [-112, -84],
          [-168, -52],
        ],
      ],
      [
        72,
        [
          [-78, 98],
          [-164, 30],
          [-170, -44],
        ],
      ],
    ],
  },
  fist: {
    bones: [
      [
        70,
        [
          [-62, 20],
          [-66, -36],
        ],
      ],
      [
        70,
        [
          [-6, 8],
          [-8, -54],
        ],
      ],
      [
        70,
        [
          [50, 12],
          [52, -44],
        ],
      ],
      [
        60,
        [
          [98, 34],
          [102, -10],
        ],
      ],
      [
        68,
        [
          [-84, 100],
          [-78, 30],
          [6, 24],
        ],
      ],
    ],
  },
};
/** The palm and the wrist, the same in every pose. */
const PALM: [number, Line][] = [
  [
    140,
    [
      [-22, 58],
      [26, 60],
    ],
  ],
  [
    118,
    [
      [0, 76],
      [4, 190],
    ],
  ],
];
/** The hand drawn with its middle at x, y; tips: where the pinch is lit. Gives where a name's line begins. */
function drawHand(
  g: G,
  pose: Step["hands"]["pose"],
  x: number,
  y: number,
  lit: boolean,
): [number, number] {
  const bones = [...PALM, ...HANDS[pose].bones];
  g.save();
  g.translate(x, y);
  g.lineCap = g.lineJoin = "round";
  // (all the rims first, then all the insides, so that they run into each other)
  for (const [grow, color] of [
    [8, "#a9bcda"],
    [0, "#2b3f5c"],
  ] as const)
    for (const [thick, line] of bones) {
      g.strokeStyle = color;
      g.lineWidth = thick + grow;
      g.beginPath();
      for (const q of line) g.lineTo(...q);
      g.stroke();
    }
  // The creases between the fingers.
  g.strokeStyle = "#8a9bb5";
  g.lineWidth = 4;
  const last = bones[bones.length - 1][1];
  g.beginPath();
  for (const q of last) g.lineTo(...q);
  g.stroke();
  const tip: [number, number] =
    pose === "pinch" ? [-169, -50] : pose === "open" ? [112, -68] : [52, -44];
  if (lit) {
    g.fillStyle = GREEN;
    g.beginPath();
    g.arc(...tip, 26, 0, 7);
    g.fill();
  }
  g.restore();
  return [x + tip[0], y + tip[1]];
}
