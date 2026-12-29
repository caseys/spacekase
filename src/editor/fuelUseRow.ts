import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";
import { PRI_MAX } from "../vessel/tanks";

/** Parts whose "Custom" is picked but still plain (priority 0, not locked): that is no data, so the menu keeps it. */
const picked = new Set<string | number>();

/** The "Drain order" rows from what a part has now: Automatic, or Custom with a priority slider and a lock switch. */
export function fuelUseUi(
  key: string | number,
  pri: number,
  lock: boolean,
  act: {
    auto: () => void;
    pri: (v: number) => void;
    lock: (on: boolean) => void;
  },
): MenuRow[] {
  const custom = pri !== 0 || lock || picked.has(key);
  const rows: MenuRow[] = [
    {
      kind: "choice",
      label: "Drain order",
      segmented: true,
      value: custom ? "custom" : "auto",
      options: [
        { id: "auto", name: "Automatic" },
        { id: "custom", name: "Custom" },
      ],
      set: (id) => {
        if (id === "custom") picked.add(key);
        else {
          picked.delete(key);
          act.auto();
        }
      },
    },
  ];
  if (custom)
    rows.push(
      {
        kind: "slider",
        label: "Priority",
        value: pri,
        min: -PRI_MAX,
        max: PRI_MAX,
        step: 1,
        show: (v) => (v > 0 ? `+${v}` : String(v)),
        stepper: true,
        of: String(key),
        set: (v) => act.pri(Math.round(v)),
      },
      { kind: "toggle", label: "Lock", on: lock, act: () => act.lock(!lock) },
    );
  return rows;
}

/** all: the ship, as its copies go along. Drain order of a tank: automatic, or a priority (higher drains first) and a lock. Nothing unless all hold fuel. */
export function fuelUseRow(
  ps: CraftPart[],
  all: CraftPart[],
  before: () => void,
  after: () => void,
): MenuRow[] {
  if (!ps.length || !ps.every((p) => partDef(p.part).prop > 0)) return [];
  const each = (f: (p: CraftPart) => void) => {
    before();
    for (const p of all)
      if (ps.some((q) => q === p || (q.sym && q.sym === p.sym))) f(p);
    after();
  };
  const p0 = ps[0];
  return fuelUseUi(p0.id, p0.pri ?? 0, !!p0.lock, {
    auto: () =>
      each((p) => {
        delete p.pri;
        delete p.lock;
      }),
    pri: (v) =>
      each((p) => {
        if (v) p.pri = v;
        else delete p.pri;
      }),
    lock: (on) =>
      each((p) => {
        if (on) p.lock = true;
        else delete p.lock;
      }),
  });
}
