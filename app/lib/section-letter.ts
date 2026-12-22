/** A section's letter as plans name them: A, B, C … Apart from the rest of a section's (street.ts), for the explorer's addresses. */
export const sectionLetter = (index: number) => String.fromCharCode(65 + (index % 26));
