import { allSettings, type Setting } from "./quickSettings";
import { titled } from "./info";

/** The settings (ui/quickSettings.ts) as rows of the menu on the page. */

const make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
) =>
  Object.assign(document.createElement(tag), {
    className: cls,
    textContent: text,
  });

/** A row, and how to bring it up to date. after: what to do when the player has used it. */
interface Row {
  el: HTMLElement;
  sync(s: Setting): void;
}
const noteUnder = (el: HTMLElement) => {
  const note = make("small", "set-note");
  el.append(note);
  return (s: Setting) => {
    note.textContent = s.note?.() ?? "";
  };
};

function slider(s: Setting): Row {
  const el = make("div", "vol-row");
  const input = make("input");
  input.type = "range";
  input.min = "0";
  input.max = "1";
  input.step = "0.02";
  input.oninput = () => s.slide!(Number(input.value));
  if (s.ends) {
    el.className = "set-row";
    const bar = make("div", "ends-row");
    const [least, most] = s.ends.map((e) => make("span", "vol-lbl", e));
    bar.append(least, input, most);
    input.setAttribute("aria-label", s.name);
    el.append(make("span", "lbl", s.name), bar);
  } else el.append(make("span", "vol-lbl", s.name), input);
  return {
    el,
    sync: (now) => {
      input.value = String(now.level!());
    },
  };
}
function segments(s: Setting, after: () => void): Row {
  const el = make("div", "set-row");
  const seg = make("div", "seg");
  const name = make("span", "lbl");
  el.append(name, seg);
  const note = noteUnder(el);
  return {
    el,
    sync: (now) => {
      name.textContent = now.name;
      seg.replaceChildren(
        ...now.options!().map((o) => {
          const b = make("button", o.on ? "on" : "", o.label);
          if (o.tip) b.title = o.tip;
          b.onclick = () => {
            o.pick();
            after();
          };
          return b;
        }),
      );
      note(now);
    },
  };
}
/** A button of its own, and the arrow that opens the details. */
function press(s: Setting, after: () => void): Row {
  const el = make("div", "set-row");
  const b = make("button", s.fold ? "fold" : "");
  b.onclick = () => {
    s.step(1);
    after();
  };
  el.append(b);
  const note = noteUnder(el);
  return {
    el,
    sync: (now) => {
      b.textContent = s.fold
        ? `${now.value() === "ON" ? "▾" : "▸"} ${now.name}`
        : now.name;
      note(now);
    },
  };
}
/** "ON" as the headset writes it, "On" as the menu does. ("Hz" stays.) */
const word = (value: string) =>
  value === value.toUpperCase()
    ? value.slice(0, 1) + value.slice(1).toLowerCase()
    : value;
function toggle(s: Setting, after: () => void): Row {
  const el = make("div", "set-line");
  const b = make("button", "tog");
  b.onclick = () => {
    s.step(1);
    after();
  };
  const [name, why] = titled(
    make("span", "", s.name),
    s.id,
    s.name.toLowerCase(),
    s.about ?? [],
  );
  el.append(name, b);
  if (why) el.append(why);
  const note = noteUnder(el);
  return {
    el,
    sync: (now) => {
      b.textContent = word(now.value());
      b.classList.toggle("on", now.value() === "ON");
      note(now);
    },
  };
}
/** Too many to show side by side: a list that drops down. */
function list(s: Setting, after: () => void): Row {
  const el = make("div", "set-row");
  const pick = make("select");
  pick.setAttribute("aria-label", s.name);
  const [name, why] = titled(
    make("span", "lbl", s.name),
    s.id,
    s.name.toLowerCase(),
    s.about ?? [],
  );
  el.append(name, pick);
  if (why) el.append(why);
  const note = noteUnder(el);
  let shown: ReturnType<NonNullable<Setting["options"]>> = [];
  pick.onchange = () => {
    shown[pick.selectedIndex]?.pick();
    after();
  };
  return {
    el,
    sync: (now) => {
      shown = now.options!();
      const labels = shown.map((o) => o.label);
      if ([...pick.options].map((o) => o.text).join("|") !== labels.join("|"))
        pick.replaceChildren(...labels.map((l) => new Option(l)));
      pick.selectedIndex = shown.findIndex((o) => o.on);
      note(now);
    },
  };
}
function rowOf(s: Setting, after: () => void): Row {
  if (s.draw) return s.draw();
  if (s.slide) return slider(s);
  if (s.options) return s.long ? list(s, after) : segments(s, after);
  if (s.button || s.fold) return press(s, after);
  return toggle(s, after);
}

/** The page of one tab. sync() follows the list: rows come and go with what is in it. */
export function settingsPage(
  group: string,
  el: HTMLElement,
  after: () => void,
) {
  const rows = new Map<string, Row>();
  return () => {
    const list = allSettings().filter(
      (s) => s.group === group && !s.own && !s.row,
    );
    const els: HTMLElement[] = [];
    for (const s of list) {
      let row = rows.get(s.id);
      if (!row) rows.set(s.id, (row = rowOf(s, after)));
      row.sync(s);
      row.el.classList.toggle("set-more", !!s.more);
      if (s.head) els.push(make("div", "set-head", s.head));
      els.push(row.el);
    }
    // (Left alone when nothing came or went: a slider being dragged must stay.)
    const same =
      el.childElementCount === els.length &&
      els.every((e, i) => e.className === el.children[i].className) &&
      els.every((e, i) => e === el.children[i] || e.className === "set-head");
    if (!same) el.replaceChildren(...els);
  };
}
