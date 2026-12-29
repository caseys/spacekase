/** The colour of the key that goes out of the ship: red while it is a bail out, a thing to do only in need. */
export const outTint = (label: string, usual: string) =>
  /bail/i.test(label) ? "#ff6b55" : usual;
