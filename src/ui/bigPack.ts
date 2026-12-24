import { isMobile } from "./mobile";

const MB = 1024 * 1024;
/** Past this a mod is asked about, not refused: it is read a file at a time, and most of a big one is pictures made smaller here. */
const ASK = { phone: 100 * MB, computer: 1024 * MB };

/** Is a mod this big to be opened? A phone may run out of memory; a computer only takes long. */
export function bigPackOk(f: File | { file: File }[]): boolean {
  const size = Array.isArray(f)
    ? f.reduce((n, p) => n + p.file.size, 0)
    : f.size;
  const phone = isMobile();
  if (size <= (phone ? ASK.phone : ASK.computer)) return true;
  const what = Array.isArray(f) ? "This folder" : "This zip";
  const shown =
    size >= 1024 * MB
      ? `${(size / 1024 / MB).toFixed(1)} GB`
      : `${Math.round(size / MB)} MB`;
  return confirm(
    phone
      ? `${what} is ${shown}. A phone may run out of memory, and the page could close. Go on?`
      : `${what} is ${shown}. It may take many minutes to add. Go on?`,
  );
}
