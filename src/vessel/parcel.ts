/** One that waits: from a's ship `ship`, for the ship `id` of one's own. From oneself: it came back. */
export interface Parcel {
  a: string;
  /** PURSE: credits. n is then the number of the entry they were paid with. */ ship: string;
  n: number;
  id: string;
  what: string;
  amount: number;
  /** What one's own half of a deal was for: it is paid for, and nobody sends it back. */ deal?: true;
}
export const PURSE = "$";
export const CREDITS = ".credits";
