/** Others see these: no control characters, and none that turn the writing round. */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}]|(?!\u200d)\p{Cf}/gu;
/** Text that others see, as the server takes it. */
export const cleanText = (s: string, most: number) =>
  s.replace(HIDDEN, "").slice(0, most).trim();
