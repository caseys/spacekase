import { ownSwitch } from "../../src/plugins/choices";
import { addSettings, type Setting } from "../../src/ui/quickSettings";

// The player's own Anthropic API key for the AI pilot, and what a session may cost: rows under a button in the settings'
// Development tab. The key is kept in this browser under a name of its own (no world, ship, mod setting or anything
// synced), shown by its last four characters only, sent to api.anthropic.com alone, and never written to a log.

const KEY = "spacecase.pilot.key";
const LIMIT = "spacecase.pilot.limit";
const DOLLARS = 2;

const kept = (name: string) => {
  try {
    return localStorage.getItem(name) ?? "";
  } catch {
    return ""; // private mode
  }
};
/** "": forgotten. */
const keep = (name: string, value: string) => {
  try {
    if (value) localStorage.setItem(name, value);
    else localStorage.removeItem(name);
  } catch {
    /* private mode, or full: the row goes on showing what is kept */
  }
};

/** The models the key may use, which costs nothing to ask; or why it can't, in the API's or the browser's words. */
async function models(key: string, signal: AbortSignal): Promise<string> {
  try {
    const r = await fetch("https://api.anthropic.com/v1/models?limit=100", {
      headers: {
        "x-api-key": key,
        "anthropic-version": "2026-10-21",
        "anthropic-dangerous-direct-browser-access": "true", // (without it, the API refuses a page)
      },
      credentials: "omit",
      redirect: "error", // the key goes nowhere else
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal,
    });
    const body = (await r.json().catch(() => null)) as {
      data?: { display_name: string }[];
      error?: { message?: string };
    } | null;
    const say =
      r.ok && body?.data
        ? body.data.map((m) => m.display_name).join(", ")
        : (body?.error?.message ?? `Test failed (HTTP ${r.status})`);
    return say.replaceAll(key, "");
  } catch (e) {
    return (e as Error).message.replaceAll(key, ""); // (a browser may quote a header it won't send)
  }
}

const make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
) =>
  Object.assign(document.createElement(tag), {
    className: cls,
    textContent: text,
  });
const line = (...of: HTMLElement[]) => {
  const el = make("div", "field-line");
  el.append(...of);
  return el;
};

function keyRow() {
  const el = make("div", "set-row set-field");
  const input = make("input");
  input.type = "password";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "Anthropic API key");
  const said = make("small");
  /** The test under way. */
  let asking: AbortController | null = null;
  const sync = () => {
    const key = kept(KEY);
    input.placeholder = key ? `••••${key.slice(-4)}` : "";
    save.disabled = !input.value.trim();
    test.disabled = !key || !!asking;
    clear.disabled = !key && !input.value;
  };
  /** The key is another, or gone: what was asked of the old one is dropped. */
  const change = (key: string) => {
    asking?.abort();
    asking = null;
    said.textContent = "";
    keep(KEY, key);
    input.value = "";
    sync();
  };
  const button = (label: string, press: () => void) => {
    const b = make("button", "", label);
    b.type = "button";
    b.onclick = press;
    return b;
  };
  const save = button("Save", () => {
    // (a key is plain characters: what was pasted along with it goes)
    const key = input.value.replace(/[^\x21-\x7e]/g, "");
    if (key) change(key);
  });
  const test = button("Test", () => {
    const key = kept(KEY);
    if (!key || !ownSwitch("agent", true)) return;
    const mine = (asking = new AbortController());
    said.textContent = "";
    sync();
    void models(key, mine.signal).then((say) => {
      if (asking !== mine) return;
      asking = null;
      said.textContent = say;
      sync();
    });
  });
  const clear = button("Clear", () => change(""));
  input.oninput = sync;
  input.onkeydown = (e) => {
    if (e.key === "Enter") save.click();
  };
  el.append(
    line(make("span", "lbl", "Anthropic API key"), input),
    line(save, test, clear),
    said,
    make(
      "small",
      "",
      "Kept on this device only. Flights by the AI pilot are billed to your Anthropic account.",
    ),
    make("small", "", "Use a key made for this game, with a spend limit."),
  );
  return { el, sync };
}

function limitRow() {
  const el = make("div", "set-row set-field");
  const input = make("input", "field-short");
  input.type = "number";
  input.min = "0";
  input.step = "any";
  input.setAttribute("aria-label", "Stop after, dollars a session");
  const sync = () => {
    if (document.activeElement !== input)
      input.value = String(Number(kept(LIMIT)) || DOLLARS);
  };
  input.onchange = () => {
    const v = Number(input.value);
    if (v > 0) keep(LIMIT, String(v));
    else input.value = String(Number(kept(LIMIT)) || DOLLARS);
  };
  el.append(
    line(
      make("span", "lbl", "Stop after $"),
      input,
      make("span", "lbl", "a session"),
    ),
  );
  return { el, sync };
}

const G = "Development";
const row = (
  id: string,
  name: string,
  draw: NonNullable<Setting["draw"]>,
): Setting => ({
  id,
  group: G,
  name,
  value: () => "",
  step: () => {},
  shown: () => ownSwitch("agent", true),
  page: true, // a key is typed: not in a headset
  more: true,
  draw,
});

export const keySettings = () => {
  let open = false;
  addSettings(() => [
    {
      id: "pilot",
      group: G,
      name: "AI pilot",
      fold: true,
      value: () => (open ? "ON" : "OFF"),
      step: () => {
        open = !open;
      },
      shown: () => ownSwitch("agent", true),
      page: true,
    },
    ...(open
      ? [
          row("pilot-key", "Anthropic API key", keyRow),
          row("pilot-limit", "Stop after", limitRow),
        ]
      : []),
  ]);
};
