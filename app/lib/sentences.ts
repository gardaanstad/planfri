/** Ends a word with a full stop without ending the sentence, folded to lower case. */
const abbreviations = new Set([
  "bl.a", "ca", "dvs", "eks", "f.eks", "fv", "gnr", "bnr", "hhv", "iht", "inkl", "jf", "kl",
  "m.m", "maks", "min", "nr", "pga", "red", "rv", "st", "tlf",
]);

/**
 * Whether the text so far, which ends in a mark that ends a sentence, does:
 * not after an abbreviation ("ca. 2029", "Rv. 36", "St. Hanshaugen") or a
 * day or an ordinal ("26. desember"), as a year does ("ferdig i 2029.").
 */
function ends(text: string) {
  if (!text.endsWith(".")) return true;
  const word = text.slice(text.search(/\S+$/), -1).replace(/^[("«]+/, "").toLocaleLowerCase("nb");
  return !abbreviations.has(word) && !/^\d{1,2}$/.test(word);
}

/** A text's sentences, in order: cut after a mark that ends one, before a new start. */
export function sentencesOf(text: string) {
  const sentences: string[] = [];
  for (const part of text.trim().split(/(?<=[.!?])\s+/)) {
    const last = sentences.at(-1);
    // A sentence doesn't start with a small letter either.
    if (last !== undefined && (!ends(last) || /^\p{Ll}/u.test(part)))
      sentences[sentences.length - 1] = `${last} ${part}`;
    else if (part) sentences.push(part);
  }
  return sentences;
}
