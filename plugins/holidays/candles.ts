/** How many candles to light on a date's evening: the right number during each holiday, all of them outside it. */
const day = 86_400_000;
/** 1..8 on the nights of Hanukkah, which starts on the eve of 25 Kislev; null otherwise. The Hebrew day starts at sundown. */
export function hanukkahNight(now: Date): number | null {
  const f = new Intl.DateTimeFormat("en-u-ca-hebrew", {
    day: "numeric",
    month: "long",
  });
  const evening = now.getHours() >= 17 ? now.getTime() : now.getTime() - day;
  for (let n = 1; n <= 8; n++) {
    const p = Object.fromEntries(
      f
        .formatToParts(evening + day - (n - 1) * day)
        .map((x) => [x.type, x.value]),
    );
    if (p.month === "Kislev" && p.day === "25") return n;
  }
  return null;
}
/** 1..7 from December 26 to January 1; null otherwise. */
export function kwanzaaDay(now: Date): number | null {
  const m = now.getMonth();
  const d = now.getDate();
  return m === 11 && d >= 26 ? d - 25 : m === 0 && d === 1 ? 7 : null;
}
