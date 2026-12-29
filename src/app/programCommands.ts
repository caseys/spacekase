/**
 * programCommands.ts: the Program panel in words, for whoever plays by commands: what the agency has earned, what pays, what there is
 * to learn and which building can be upgraded. Only where progress is earned.
 */
import type { Command } from "../plugins/api";
import { aboutJob, askerOf } from "../progress/jobs";
import { cantLearn, costOf, offers } from "../progress/ledger";
import {
  FIRSTS,
  STEPS,
  secret,
  type StepId,
  type Work,
} from "../progress/steps";
import { countsFor, worth } from "../progress/watch";
import { nearest } from "../ui/program";
import { baseHost, programPanel } from "./ctx";

const WORKS = [
  "assembly",
  "hangar",
  "garage",
] as const satisfies readonly Work[];
const all = () => Object.keys(STEPS) as StepId[];

export function programCommands(): Command[] {
  const now = () => {
    if (!programPanel) throw new Error("The game is still loading");
    const { h } = programPanel;
    if (!h.on())
      throw new Error(
        "Nothing is earned in this world: every part and ship is free",
      );
    return h.now();
  };
  const read = () => {
    const x = now();
    const { h } = programPanel;
    const odd = h.odd();
    const steps = all().filter(
      (s) => !x.steps.has(s) && !STEPS[s].later && !secret(s, x.done),
    );
    return [
      `${x.money} credits, ${x.science} science`,
      odd && `Story: ${odd.name}. ${odd.about}`,
      "Milestones:",
      ...nearest(x).map(({ id, lacks }) =>
        [
          `- ${FIRSTS[id].name}: ${worth(FIRSTS[id].money, FIRSTS[id].science)}`,
          countsFor(id),
          lacks.length &&
            `needs ${lacks.map((s) => STEPS[s].name).join(" and ")}`,
        ]
          .filter(Boolean)
          .join(". "),
      ),
      "Jobs (one of each kind a flight, nothing to accept):",
      ...offers(h.agency(), x).map((j) => {
        const at = h.place(j);
        return [
          `- ${j.id}: ${j.say}: ${worth(j.money, 0)}`,
          at && `at ${at.name}, ${at.where}`,
          askerOf(j),
          ...aboutJob(j),
        ]
          .filter(Boolean)
          .join(". ");
      }),
      "To learn:",
      ...steps.map((s) => {
        const why = cantLearn(x, s);
        return `- ${s}: ${STEPS[s].name}, ${costOf(x, s)} science${why ? ` (${why})` : ", can be learned now"}`;
      }),
      `Learned: ${[...x.steps].map((s) => STEPS[s].name).join(", ")}`,
      "Buildings at the site chosen:",
      ...WORKS.flatMap((w) => {
        const to = baseHost.base()?.next(w);
        return to
          ? [
              `- ${w}: next is ${to.name}, ${to.money} credits${to.why ? ` (${to.why})` : ""}`,
            ]
          : [];
      }),
      ...h.logs().map((l) => `Found: ${l.name}. ${l.about}`),
    ]
      .filter(Boolean)
      .join("\n");
  };
  return [
    {
      name: "read_program",
      description:
        "Where progress is earned: credits and science, the next milestones, the jobs on offer, what can be learned, and the buildings that can be upgraded.",
      readOnly: true,
      anywhere: true,
      run: read,
    },
    {
      name: "learn_step",
      group: "build",
      description:
        "Learn something with science, which opens its parts. read_program lists what there is.",
      anywhere: true,
      input: {
        step: { type: "string", description: "Its short name in read_program" },
      },
      run: ({ step }) => {
        const x = now();
        const id = all().find((s) => s === step);
        if (!id) throw new Error(`There is no step "${step as string}"`);
        const why = cantLearn(x, id) ?? programPanel.h.learn(id);
        if (why) throw new Error(why);
        return `Learned: ${STEPS[id].name}`;
      },
    },
    {
      name: "upgrade_building",
      description:
        "Upgrade a building at the launch site chosen, with credits. The assembly building decides how wide and heavy a rocket may be.",
      group: "build",
      anywhere: true,
      input: {
        building: {
          type: "string",
          enum: [...WORKS],
          description: "Which one",
        },
      },
      run: ({ building }) => {
        now();
        const why = baseHost.raise(building as Work);
        if (why) throw new Error(why);
        return "Upgraded";
      },
    },
    {
      name: "turn_down_job",
      group: "build",
      description: "Turn down a job, so that another comes. It costs nothing.",
      anywhere: true,
      input: {
        job: { type: "string", description: "Its short name in read_program" },
      },
      run: ({ job }) => {
        now();
        const why = programPanel.h.skip(job as string);
        if (why) throw new Error(why);
        return "Turned down";
      },
    },
  ];
}
