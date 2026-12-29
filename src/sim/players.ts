/** Somebody who plays along from another computer: one of the crew here for as long as they do, and in no save. */
export const plays = (id: string) => id.startsWith("guest:with:");
/** Can they be at the controls? Passengers carried for a job can't. */
export const steers = (id: string) => !id.startsWith("guest:") || plays(id);
