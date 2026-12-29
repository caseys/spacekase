/** Others see these: no control characters, and none that turn the writing round. */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}]|(?!\u200d)\p{Cf}/gu;
/** Text that others see, as the server takes it. */
export const cleanText = (s: string, most: number) =>
  s.replace(HIDDEN, "").slice(0, most).trim();

/** Of what the code of an invite to a visit is made (online/visitWire.ts): no vowels, so that it makes no words, and nothing that looks like a digit. */
export const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
/** Whoever has the code can knock: so many letters that nobody comes upon one by trying. */
export const LONG = 9;
const CODE = new RegExp(`^[${LETTERS}]{${LONG}}$`);
/** Such a code, as somebody typed it, or as it stands in an address (null: it isn't one). */
export const codeOf = (s: string): string | null => {
  const c = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return CODE.test(c) ? c : null;
};
