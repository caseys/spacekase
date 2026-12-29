import type { Value } from "./formula";

/**
 * Text with values in it, as {number,width:format}. A format is digits as in "0.00" or "#,##0", P1 for percent, up to three of
 * them for above, below and at zero ("0.0;-0.0;NONE"), or one of these: SIP8.3 (with k, M, G), MET, KDT, UT with d h m s, DMS, BAR.
 */
const two = (n: number, k = 2) => String(Math.floor(n)).padStart(k, "0");

function split(f: string): string[] {
  const out = [""];
  let quote = "";
  for (let i = 0; i < f.length; i++) {
    const c = f[i];
    if (c === "\\") out[out.length - 1] += c + (f[++i] ?? "");
    else if (quote) {
      out[out.length - 1] += c;
      if (c === quote) quote = "";
    } else if (c === ";") out.push("");
    else {
      if (c === '"' || c === "'") quote = c;
      out[out.length - 1] += c;
    }
  }
  return out;
}
/** Digits as in 0.00, with other letters round them as they are. */
function digits(v: number, f: string): string {
  const parts: { text?: string; mask?: string }[] = [];
  for (let i = 0; i < f.length; i++) {
    const c = f[i];
    const last = parts.at(-1);
    if (c === '"' || c === "'") {
      const e = f.indexOf(c, i + 1);
      const to = e < 0 ? f.length : e;
      parts.push({ text: f.slice(i + 1, to) });
      i = to;
    } else if (c === "\\") parts.push({ text: f[++i] ?? "" });
    else if (/[0#.,]/.test(c)) {
      if (last?.mask !== undefined) last.mask += c;
      else parts.push({ mask: c });
    } else parts.push({ text: c });
  }
  const mask = parts.map((p) => p.mask ?? "").join("");
  if (!mask) return parts.map((p) => p.text).join("");
  const pc = parts.some((p) => p.text === "%");
  const [whole, rest = ""] = mask.replace(/,/g, "").split(".");
  const least = (rest.match(/0/g) ?? []).length;
  let s = Math.abs(pc ? v * 100 : v).toFixed(Math.min(12, rest.length));
  for (let n = rest.length; n > least && s.endsWith("0"); n--)
    s = s.slice(0, -1);
  s = s.replace(/\.$/, "");
  const low = v < 0 && Number(s) !== 0;
  const [int, b = ""] = s.split(".");
  let a = int
    .replace(/^0+/, "")
    .padStart((whole.match(/0/g) ?? []).length, "0");
  if (mask.includes(",")) a = a.replace(/\B(?=(\d{3})+$)/g, ",");
  // All of the number stands where the first digit does.
  let put = false;
  const out = parts
    .map((p) =>
      p.mask === undefined
        ? p.text
        : put
          ? ""
          : ((put = true), a + (b ? `.${b}` : "")),
    )
    .join("");
  return (low ? "-" : "") + out;
}
const SI = ["", "k", "M", "G", "T", "P"];
function sip(v: number, f: string): string {
  const m = /^SIP(_?)(0?)(\d+)(?:\.(\d+))?/.exec(f);
  const width = m ? +m[3] : 0;
  const places = m?.[4] !== undefined ? +m[4] : 3;
  let k = 0;
  let x = Math.abs(v);
  while (x >= 1000 && k < SI.length - 1) {
    x /= 1000;
    k++;
  }
  // As many places as there is room for, so that it doesn't jump about.
  const s = x.toFixed(places) + (m?.[1] || k ? ` ${SI[k]}` : "");
  return ((v < 0 ? "-" : "") + s).padStart(width, m?.[2] ? "0" : " ");
}
/** Day, hour, minute and second by their letters. */
function clock(t: number, f: string, day: number): string {
  const m = /^(MET|KDT|UT)([+-]?)(.*)$/.exec(f)!;
  const s = Math.abs(t);
  const year = day * (day < 86_400 ? 426 : 365);
  const from1 = m[1] === "MET" ? 0 : 1;
  const body = m[3] || "y:ddd:hh:mm:ss";
  const has = (c: string) => body.includes(c);
  let left = s;
  const take = (one: number) => {
    const n = Math.floor(left / one);
    left -= n * one;
    return n;
  };
  const by: Record<string, number> = {};
  by.y = has("y") ? take(year) + from1 : 0;
  by.d = has("d") ? take(day) + from1 : 0;
  by.h = has("h") ? take(3600) : 0;
  by.m = has("m") ? take(60) : 0;
  by.s = Math.floor(left);
  const text = body.replace(/([ydhms])\1*|(f+)/g, (x, _c, frac?: string) =>
    frac
      ? ((left % 1) + 1e-9)
          .toFixed(4)
          .slice(2, 2 + frac.length)
          .padEnd(frac.length, "0")
      : two(by[x[0]], x.length),
  );
  return (t < 0 ? "-" : m[2] === "+" ? "+" : "") + text;
}
function angle(v: number, f: string): string {
  const s = Math.abs(v);
  const by: Record<string, string> = {
    d: String(Math.floor(s)),
    m: two((s * 60) % 60),
    s: two((s * 3600) % 60),
    E: v < 0 ? "W" : "E",
    N: v < 0 ? "S" : "N",
  };
  // Each + is the sign that goes with the number before it.
  return f
    .slice(3)
    .replace(
      /([dmsEN])\1*(\+?)/g,
      (_, c: string, sign) =>
        by[c] + (sign ? { d: "°", m: "'", s: '"' }[c] : ""),
    );
}
function bar(v: number, f: string): string {
  const [on = "=", width = "10", off = " "] = f.slice(3).split(",");
  const n = Math.max(1, Math.abs(+width) || 10);
  const k = Math.round(Math.max(0, Math.min(1, v)) * n);
  return (on[0] || "=").repeat(k) + (off[0] || " ").repeat(n - k);
}
function one(v: Value, f: string | undefined, day: number): string {
  if (f === undefined || f === "")
    return typeof v === "number"
      ? String(Math.abs(v) >= 1e6 ? Math.round(v) : +v.toFixed(4))
      : v;
  if (typeof v !== "number") return v;
  if (!Number.isFinite(v)) return "---";
  if (/^(MET|KDT|UT)/.test(f)) return clock(v, f, day);
  if (f.startsWith("DMS")) return angle(v, f);
  if (f.startsWith("BAR")) return bar(v, f);
  const std = /^([PFND])(\d*)$/i.exec(f);
  if (std) {
    const k = std[2] === "" ? 2 : +std[2];
    const c = std[1].toUpperCase();
    return c === "P"
      ? `${(v * 100).toFixed(k)} %`
      : c === "D"
        ? two(Math.round(v), k)
        : v.toFixed(k);
  }
  const [up, down, none] = split(f);
  if (v === 0 && none !== undefined) return digits(0, none);
  if (v < 0 && down !== undefined && down !== "") return digits(-v, down);
  if (v < 0 && down === "") return digits(v, up);
  if (up === "" && (down !== undefined || none !== undefined)) return "";
  return up.startsWith("SIP") ? sip(v, up) : digits(v, up);
}
/** day: how long one is here, s. */
export function fill(text: string, values: Value[], day = 86_400): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== "{") {
      if (c !== "}" || text[i + 1] !== "}") out += c;
      continue;
    }
    if (text[i + 1] === "{") {
      out += "{";
      i++;
      continue;
    }
    let e = i + 1;
    for (let q = false; e < text.length && (q || text[e] !== "}"); e++)
      if (text[e] === '"') q = !q;
    const m = /^\s*(\d+)\s*(?:,\s*(-?\d+))?\s*(?::([\s\S]*))?$/.exec(
      text.slice(i + 1, e),
    );
    i = e;
    if (!m) continue;
    const s = one(values[+m[1]] ?? "", m[3], day);
    const w = +(m[2] ?? 0);
    out += w < 0 ? s.padEnd(-w) : s.padStart(w);
  }
  return out;
}
