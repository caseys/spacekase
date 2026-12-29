/** Why a jet or propeller gives no thrust here, in words. name: the part's, lower case. */
export const noAir = (
  name: string,
  needsOxygen: boolean,
  air: boolean,
  burns: boolean,
  intake: boolean,
  speedOk: boolean,
) => {
  if (!air) return `The ${name} gets no air here`;
  if (needsOxygen && !burns)
    return `Nothing burns in this air: the ${name} gives no thrust`;
  if (needsOxygen && !intake)
    return `The ${name} has no open intake: it gets no air`;
  return speedOk
    ? `The air is too thin for the ${name}`
    : `Too fast for the ${name}: it gives no thrust`;
};
