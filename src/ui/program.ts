import { costOf, cantLearn, offers, type Standing } from "../progress/ledger";
import { stepsOf } from "../progress/parts";
import {
  FIRSTS,
  STEPS,
  secret,
  type DeedId,
  type StepId,
} from "../progress/steps";
import { worth } from "../progress/watch";
import { aboutJob, askerOf, type Job } from "../progress/jobs";
import { PARTS } from "../vessel/catalog";
import { inWorld } from "../plugins/manifests";
import { titled } from "./info";
import { el } from "./worlds";

/** The Program: jobs, and what there is to learn. Only where things have to be earned. (Goals are on the flight card's Mission tab.) */
export interface ProgramHost {
  on(): boolean;
  now(): Standing;
  agency(): string;
  /** Each returns why not (null: done). */
  learn(id: StepId): string | null;
  skip(job: string): string | null;
  /** Where a job is, if it has a place: its name, and where that is from home. */
  place(j: Job): { name: string; where: string } | null;
  /** Is it marked on the map and in the flight view? */
  marked(j: Job): boolean;
  mark(j: Job, on: boolean): void;
  /** Logs of what has been found. */
  logs(): { id: string; name: string; about: string }[];
  /** The step of the story one is on (src/app/story.ts). */
  odd(): { name: string; about: string } | null;
  read(id: string): void;
  say(text: string): void;
}
const button = (text: string, about: string, act: () => void) => {
  const b = el("button", "pg-b", text) as HTMLButtonElement;
  b.type = "button";
  b.setAttribute("aria-label", about);
  b.onclick = act;
  return b;
};
/** In the order of the list, what was added to it last. */
const branches = () => [...new Set(Object.values(STEPS).map((s) => s.branch))];
/** What a step opens, by the same rule that locks it. */
const opens = (id: StepId) => [
  ...new Set(
    PARTS.filter(
      (p) =>
        !p.hidden &&
        (!p.plugin || inWorld(p.plugin)) &&
        stepsOf(p).includes(id),
    ).map((p) => p.name),
  ),
];

const lacksOf = (x: Standing, d: DeedId) =>
  (FIRSTS[d].takes ?? []).filter((s) => !x.steps.has(s as StepId)) as StepId[];
/** The milestones to show: those that can be done now, then those the fewest steps away, and what they still need. */
export const nearest = (x: Standing) =>
  (Object.keys(FIRSTS) as DeedId[])
    .filter(
      (d) =>
        !x.done.has(d) &&
        (!FIRSTS[d].after || x.done.has(FIRSTS[d].after as DeedId)),
    )
    .map((id) => ({ id, lacks: lacksOf(x, id) }))
    .sort(
      (a, b) =>
        a.lacks.length - b.lacks.length ||
        +!!FIRSTS[b.id].after - +!!FIRSTS[a.id].after, // what one is on the track of comes first
    )
    .slice(0, 3);

export class ProgramPanel {
  private readonly root = el("div");
  private readonly funds: HTMLElement[] = [];
  private drawn = "";
  constructor(readonly h: ProgramHost) {
    this.root.id = "program";
    this.root.hidden = true;
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-label", "Program");
    document.body.append(this.root);
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (e.key === "Escape" && this.open) {
          e.stopImmediatePropagation();
          this.hide();
        }
      },
      true,
    );
    addEventListener(
      "pointerdown",
      (e) => {
        if (this.open && !this.root.contains(e.target as Node)) this.hide();
      },
      true,
    );
    setInterval(() => this.refresh(), 500);
  }
  get open() {
    return !this.root.hidden;
  }
  hide() {
    this.root.hidden = true;
  }
  /** step: the one it is opened for, in the middle. */
  show(step?: StepId) {
    this.root.hidden = false;
    this.drawn = "";
    this.refresh();
    this.root.querySelector(".pg-list")!.scrollTop = 0;
    if (step)
      this.root
        .querySelector(`[data-step="${step}"]`)
        ?.scrollIntoView({ block: "center" });
  }
  /** Credits and science, and the way in here. */
  button(): HTMLElement {
    const b = button("", "Program", () => this.show());
    b.className = "pg-funds";
    b.title = "Program: jobs and what to learn";
    b.hidden = true;
    this.funds.push(b);
    this.drawn = "";
    return b;
  }
  /** Whatever was earned or spent since. */
  refresh() {
    const on = this.h.on();
    const x = on ? this.h.now() : null;
    const key = x
      ? JSON.stringify([x.money, x.science, x.steps.size, x.done.size, x.jobs])
      : "";
    if (key === this.drawn) return;
    this.drawn = key;
    for (const b of this.funds) {
      b.hidden = !x;
      if (x) {
        b.replaceChildren(
          el("b", "", x.money.toLocaleString("en")),
          el("span", "", "credits"),
          el("b", "", String(x.science)),
          el("span", "", "science"),
        );
        b.setAttribute(
          "aria-label",
          `Program: ${x.money} credits, ${x.science} science`,
        );
      }
    }
    if (!x) return this.hide();
    if (this.open) this.draw(x);
  }
  private draw(x: Standing) {
    const hd = el("div", "pg-hd");
    const list = el("div", "pg-list");
    const at = this.root.querySelector(".pg-list")?.scrollTop ?? 0;
    const shut = button("×", "Close", () => this.hide());
    shut.className = "pg-x";
    hd.append(
      el("span", "pg-title", "Program"),
      el(
        "span",
        "pg-sum",
        `${x.money.toLocaleString("en")} credits · ${x.science} science`,
      ),
      shut,
    );
    const part = (title: string, rows: HTMLElement[]) => {
      if (rows.length) {
        const s = el("section");
        s.append(el("h3", "", title), ...rows);
        list.append(s);
      }
    };
    const odd = this.h.odd();
    if (odd) part("Story", [this.row(odd.name, "odd", odd.about)]);
    part(
      "Jobs",
      offers(this.h.agency(), x).map((j) => {
        const at = this.h.place(j);
        const acts = el("div", "pg-acts");
        const mark = button(
          this.h.marked(j) ? "Hide on the map" : "Show on the map",
          `${this.h.marked(j) ? "Hide" : "Show"} on the map: ${j.say}`,
          () => {
            this.h.mark(j, !this.h.marked(j));
            this.drawn = "";
            this.refresh();
          },
        );
        if (at) acts.append(mark);
        acts.append(
          button("Turn down", `Turn down: ${j.say}`, () =>
            this.tell(this.h.skip(j.id)),
          ),
        );
        return this.row(
          j.say,
          `job:${j.kind}`,
          [worth(j.money, 0), at ? `${at.name}, ${at.where}` : ""]
            .filter(Boolean)
            .join(" · "),
          [
            ...(askerOf(j) ? [askerOf(j)] : []),
            ...aboutJob(j),
            "One job of each kind a flight. Turn it down and another comes.",
          ],
          acts,
        );
      }),
    );
    part(
      "Found",
      this.h.logs().map((l) =>
        this.row(
          l.name,
          `log:${l.id}`,
          l.about,
          [],
          button("Read", `Read the log of ${l.name}`, () => {
            this.hide();
            this.h.read(l.id);
          }),
        ),
      ),
    );
    for (const b of branches()) {
      const all = (Object.keys(STEPS) as StepId[]).filter(
        (s) => STEPS[s].branch === b && (x.steps.has(s) || !secret(s, x.done)),
      );
      const later = all.filter((s) => STEPS[s].later && !x.steps.has(s));
      part(b, [
        ...all.filter((s) => !later.includes(s)).map((s) => this.step(x, s)),
        ...(later.length
          ? [
              el(
                "div",
                "pg-sub pg-later",
                `Coming later: ${later.map((s) => STEPS[s].name).join(", ")}`,
              ),
            ]
          : []),
      ]);
    }
    this.root.replaceChildren(hd, list);
    list.scrollTop = at;
  }
  private step(x: Standing, id: StepId) {
    const s = STEPS[id];
    const has = x.steps.has(id);
    const why = cantLearn(x, id);
    const cost = costOf(x, id);
    const names = opens(id);
    const about = [
      ...(s.about ? [s.about] : []),
      ...(names.length
        ? [
            `Opens: ${names.slice(0, 10).join(", ")}${names.length > 10 ? ` and ${names.length - 10} more` : ""}`,
          ]
        : []),
    ];
    if (has)
      return this.row(s.name, `step:${id}`, "Learned", about, undefined, "has");
    const half = s.half as DeedId | undefined;
    const sub = [
      cost ? `${cost} science` : "Yours for the finding",
      half
        ? x.done.has(half)
          ? "half price"
          : `half price once done: ${FIRSTS[half].name}`
        : "",
      why?.endsWith("more science") ? "" : (why ?? ""),
    ]
      .filter(Boolean)
      .join(" · ");
    const b = button(
      "Learn",
      cost ? `Learn ${s.name}, ${cost} science` : `Learn ${s.name}`,
      () => {
        const no = this.h.learn(id);
        this.tell(no);
        if (!no) this.h.say(`Learned: ${s.name}`);
      },
    );
    b.disabled = !!why;
    if (why) b.title = why;
    const r = this.row(s.name, `step:${id}`, sub, about, b, why ? "dim" : "");
    r.dataset.step = id;
    return r;
  }
  private tell(why: string | null) {
    if (why) this.h.say(why);
    this.refresh();
  }
  private row(
    name: string,
    key: string,
    sub: string,
    about: string[] = [],
    act?: HTMLElement,
    cls = "",
  ) {
    const r = el("div", `pg-row ${cls}`);
    const text = el("div", "pg-text");
    text.append(
      ...titled(el("b", "", name), `program:${key}`, name, about),
      el("span", "pg-sub", sub),
    );
    r.append(text);
    if (act) r.append(act);
    return r;
  }
}
