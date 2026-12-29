/**
 * crewRows.ts: the crew rows of a cabin's menu: who is in it and what they can do (go outside, change seats), and
 * "Move crew here", who is brought in from the rest of the ship, and what a click on its hatch offers, to go outside.
 * main.ts (partMenuFor) puts them in; what it has of its own is handed in (Seats).
 */
import { isGuest } from "../crew/roster";
import { CAPSULES } from "../render/capsuleSpec";
import { suitAir } from "../sim/eva";
import type { Snapshot } from "../sim/protocol";
import { packs, partDef, type PartDef } from "../vessel/catalog";
import { attachedAt } from "../vessel/craft";
import { fmtTime } from "../ui/hud";
import type { MenuRow } from "../ui/partMenu";
import { craft } from "./ctx";

/** What the menu needs of the game. */
export interface Seats {
  snap: Snapshot;
  /** A packed pod has filled out. */
  inflated: (part: number) => boolean;
  /** "Go outside" or what it is called here. */
  outWord: () => string;
  /** Out through the hatch. */
  goOut: (id: string) => void;
  /** Into a seat (the menu is put away first). */
  seat: (id: string, part: number, seat?: number) => void;
}
/** Whose other seats the menu is showing. */
let moving: string | null = null;

/** Who is aboard, and where (sim snapshot). */
interface Aboard {
  id: string;
  name: string;
  part: number;
  seat: number;
}
/** Whether the list is open (one cabin's menu is shown at a time). */
let open = false;

/** Brings someone here from another part of the ship: a button each, under one that opens the list. */
export function pullRows(
  all: Aboard[],
  at: number,
  seats: number,
  move: (id: string, part: number) => void,
): MenuRow[] {
  const taken = all.filter((c) => c.part === at && c.seat >= 0).length;
  const away = all.filter((c) => c.part !== at && !isGuest(c.id));
  if (taken >= seats || !away.length) return [];
  return [
    {
      kind: "toggle",
      label: "Move crew here",
      on: open,
      act: () => (open = !open),
    },
    ...(open
      ? away.map((c): MenuRow => ({
          kind: "button",
          label: `${c.name}, from the ${partDef(craft.parts[c.part].def).name.toLowerCase()}`,
          act: () => {
            open = false;
            move(c.id, at);
          },
        }))
      : []),
  ];
}

/** A click on the hatch: whoever is inside can go out through it, ahead of the rest of the menu (which then says it only once). */
export function hatchRows(
  rows: MenuRow[],
  inside: { id: string; name: string }[],
  out: (id: string) => void,
  outWord: string,
): void {
  const word = outWord.toLowerCase();
  const rest = rows.filter(
    (r) => r.kind !== "button" || !r.label.endsWith(`: ${word}`),
  );
  rows.splice(
    0,
    rows.length,
    { kind: "heading", text: "Hatch" },
    ...(inside.length
      ? inside.map((c): MenuRow => ({
          kind: "button",
          label: `${c.name}: ${word}`,
          act: () => out(c.id),
        }))
      : [{ kind: "info", text: "Nobody inside to go out" } as MenuRow]),
    ...rest,
  );
}

export function seatRows(i: number, d: PartDef, h: Seats): MenuRow[] {
  const rows: MenuRow[] = [];
  const { snap } = h;
  const all = snap.crew.aboard;
  const here = all.filter((c) => c.part === i).sort((a, b) => a.seat - b.seat);
  const go = (id: string, part: number, seat?: number) => () => {
    moving = null;
    h.seat(id, part, seat);
  };
  const cabins = craft.parts.flatMap((p, k) => {
    const c = partDef(p.def).crew;
    return c &&
      !c.sit &&
      attachedAt(craft, p.seg, snap.stageIdx) &&
      (!packs(partDef(p.def)) || h.inflated(k))
      ? [
          {
            k,
            name: partDef(p.def).name,
            seats: c.seats,
            n: all.filter((x) => x.part === k && x.seat >= 0).length,
          },
        ]
      : [];
  });
  if (!here.length) rows.push({ kind: "info", text: "Nobody in it" });
  const air = Math.min(...here.flatMap((c) => c.air ?? []));
  if (air < Infinity)
    rows.push({
      kind: "info",
      text: `Air for ${fmtTime(Math.max(0, air - snap.t))}`,
    });
  for (const c of here) {
    if (isGuest(c.id)) {
      rows.push({ kind: "info", text: `${c.name}: a passenger` });
      continue;
    }
    const pilot = CAPSULES[craft.parts[i].def] && d.crew!.seats > 1;
    rows.push({
      kind: "button",
      label: d.crew!.sit
        ? `${c.name}: get up`
        : `${c.name}${pilot && !c.seat ? ", pilot" : ""}: ${h.outWord().toLowerCase()}`,
      act: () => h.goOut(c.id),
    });
    if (c.o2 !== undefined && d.crew!.sit && c.o2 < suitAir()) {
      rows.push({ kind: "info", text: `Oxygen for ${fmtTime(c.o2)}` });
    }
    const to = d.crew!.sit
      ? []
      : cabins.filter((x) => x.k !== i && x.n < x.seats);
    if (!to.length && !(pilot && c.seat)) continue;
    rows.push({
      kind: "toggle",
      label: `${c.name}: change seats`,
      on: moving === c.id,
      act: () => {
        moving = moving === c.id ? null : c.id;
      },
    });
    if (moving !== c.id) continue;
    if (pilot && c.seat)
      rows.push({
        kind: "button",
        label: "To the pilot's seat",
        act: go(c.id, i, 0),
      });
    for (const x of to) {
      rows.push({
        kind: "button",
        label: `To the ${x.name.toLowerCase()} (${x.seats - x.n} free)`,
        act: go(c.id, x.k),
      });
    }
  }
  if (!d.crew!.sit)
    rows.push(...pullRows(all, i, d.crew!.seats, (id, part) => go(id, part)()));
  return rows;
}
