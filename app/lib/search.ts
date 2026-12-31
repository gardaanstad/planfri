import type { ListProject } from "./data";
import { type FactSubject, type SearchFact, searchFacts } from "./search-facts";

/**
 * What a search matches, and how well: the explorer's list, its suggestions
 * and the open-data export all read a query through here, so a count agrees
 * with the rows it stands for.
 *
 * Text is compared folded: lowercased, accents dropped, "ø" read as "o" and
 * "æ" as "ae", so "Tromso" finds Tromsø and "alesund" Ålesund. A query is
 * read as words, each of which has to match somewhere: at the start of a
 * word in a title, a place, a category or the developer, or (three letters
 * or more) anywhere in one. A word that matches nothing at all is tried
 * again with a typo allowed (two in a long word), so "fornbubanen" still
 * finds Fornebubanen. Small words between the others ("jernbane i
 * vestfold") needn't match, and a road and its number are one word however
 * they're written: "E 6", "rv70" and "Riksvei 70" find E6 and Rv. 70.
 *
 * Words that say where a project stands or when ("under bygging", "ferdig
 * 2027", "forsinket") hold for the projects of which they're true, besides
 * those they're found in: see `lib/search-facts.ts`.
 */

type Searchable = Pick<
  ListProject,
  "id" | "title" | "city" | "district" | "categories" | "developer"
> &
  FactSubject;

type Field = {
  /** Its words, folded, with a space between. */
  text: string;
  /** Lowercased, unfolded: a match as typed ranks above a folded one. */
  plain: string;
  /** Its words, folded. */
  words: string[];
  weight: number;
};
type Entry<T> = { item: T; fields: Field[] };
export type SearchIndex<T extends Searchable = Searchable> = Entry<T>[];

const nonWord = /[^\p{L}\p{N}]+/u;
const marks = /\p{M}/gu;

// Each character once: the same few recur in every name.
const foldedChars = new Map<string, string>();
function foldChar(char: string) {
  let folded = foldedChars.get(char);
  if (folded === undefined) {
    if (foldedChars.size > 5000) foldedChars.clear();
    foldedChars.set(char, (folded = foldOne(char)));
  }
  return folded;
}
function foldOne(char: string) {
  const lower = char.toLocaleLowerCase("nb");
  if (lower === "ø") return "o";
  if (lower === "æ") return "ae";
  // Compatible forms too: CO₂ is found by "co2".
  return lower.normalize("NFKD").replace(marks, "");
}

/** Text folded for comparing, as the search reads it. */
export function fold(text: string) {
  let out = "";
  for (const char of text) out += foldChar(char);
  return out;
}

/** Folded, with where each folded character came from in `text`. */
function foldMapped(text: string) {
  let out = "";
  const at: number[] = [];
  let index = 0;
  for (const char of text) {
    const folded = foldChar(char);
    out += folded;
    for (let i = 0; i < folded.length; i++) at.push(index);
    index += char.length;
  }
  at.push(index);
  return { text: out, at };
}

/** What a road is called before its number, and the short of it. */
const roads: Record<string, string> = {
  e: "e",
  europavei: "e",
  rv: "rv",
  riksvei: "rv",
  fv: "fv",
  fylkesvei: "fv",
};

/** A folded text's words, a road and its number as one ("rv. 70" → `rv70`). */
function wordsOf(folded: string) {
  const words: string[] = [];
  let road: string | undefined;
  for (const word of folded.split(nonWord)) {
    if (!word) continue;
    if (road && digits.test(word)) words[words.length - 1] = road + word;
    else words.push(word);
    road = Object.hasOwn(roads, word) ? roads[word] : undefined;
  }
  return words;
}

/** Words a query is put together with, folded: they say nothing alone. */
const smallWords = new Set(["av", "for", "fra", "i", "med", "mellom", "og", "pa", "ved", "til"]);

/** The words of a query, folded; none for one of only marks and spaces. */
function queryWords(query: string) {
  const words = wordsOf(fold(query.trim()));
  // Those that have to match: all of them, when they're all small.
  const telling = words.filter((word) => !smallWords.has(word));
  return { words, tokens: telling.length ? telling : words };
}

function field(text: string, weight: number): Field {
  const words = wordsOf(fold(text));
  return {
    text: words.join(" "),
    plain: text.toLocaleLowerCase("nb"),
    words,
    weight,
  };
}

const indexes = new WeakMap<object, SearchIndex<Searchable>>();

/**
 * Projects made ready to search, once per list: held while the list is
 * (see `perList` in `lib/memo.ts`).
 */
export function searchIndex<T extends Searchable>(projects: T[]): SearchIndex<T> {
  let index = indexes.get(projects) as SearchIndex<T> | undefined;
  if (!index) indexes.set(projects, (index = indexOf(projects)));
  return index;
}

function indexOf<T extends Searchable>(projects: T[]): SearchIndex<T> {
  return projects.map((project) => ({
    item: project,
    fields: [
      field(project.title, 3),
      field(
        project.district && project.district !== project.city
          ? `${project.city} ${project.district}`
          : project.city,
        2,
      ),
      field(`${project.categories.join(" ")} ${project.developer}`, 1),
    ],
  }));
}

/**
 * The optimal string alignment distance between `a` and `b` (a swap of two
 * letters counts once), or `max + 1` once it's sure to be more than `max`.
 */
function distance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        value = Math.min(value, before[j - 2] + 1);
      row.push(value);
      least = Math.min(least, value);
    }
    if (least > max) return max + 1;
    before = previous;
    previous = row;
  }
  return previous[b.length];
}

/** Whether `word` is `token` or begins with it, give or take a typo or two. */
function nearly(token: string, word: string) {
  const max = token.length >= 8 ? 2 : 1;
  if (word.length < token.length - max) return false;
  for (let cut = token.length - max; cut <= token.length + max; cut++)
    if (cut > 0 && cut <= word.length && distance(token, word.slice(0, cut), max) <= max)
      return true;
  return false;
}

const digits = /^\p{N}+$/u;
/** Long enough to match inside a word, not just at its start. */
const inside = (token: string) => token.length >= 3 || (token.length === 2 && digits.test(token));

/**
 * How well a token matches a field: 4 its start, 3 a word's start, 2 inside
 * a word, 1 a word give or take a typo (only when `typos`), 0 not at all.
 */
function quality(field: Field, token: string, typos: boolean) {
  if (field.text.startsWith(token)) return 4;
  if (field.words.some((word) => word.startsWith(token))) return 3;
  if (inside(token) && field.text.includes(token)) return 2;
  if (typos && field.words.some((word) => nearly(token, word))) return 1;
  return 0;
}

export type SearchHit<T> = { item: T; score: number };

/** What each part of a query asks: a word to find, or a fact (or its words, side by side). */
type Asked = { token: string; fact?: SearchFact };

/** A query's parts: its facts, and each of its other words but the small ones. */
function askedOf(query: string): Asked[] {
  const { words, tokens } = queryWords(query);
  const facts = searchFacts(words);
  if (!facts.length) return tokens.map((token) => ({ token }));
  const asked: Asked[] = [];
  for (let at = 0; at < words.length; ) {
    const fact = facts.find(({ from }) => from === at);
    if (fact) asked.push({ token: words.slice(fact.from, fact.to).join(" "), fact });
    else if (!smallWords.has(words[at])) asked.push({ token: words[at] });
    at = fact ? fact.to : at + 1;
  }
  return asked;
}

/** What a query asks for besides names, as the results say it was read: "Under bygging", "Ferdig 2027". */
export const askedFacts = (query: string) =>
  searchFacts(queryWords(query).words).map((fact) => fact.label);

/**
 * Everything in the index matching `query`, best first (then by title), or
 * null for a query with no words, which narrows nothing.
 */
export function searchProjects<T extends Searchable>(
  index: SearchIndex<T>,
  query: string,
): SearchHit<T>[] | null {
  const asked = askedOf(query);
  if (!asked.length) return null;
  const typed = query.trim().toLocaleLowerCase("nb");
  const phrase = queryWords(query).words.join(" ");
  const several = phrase.includes(" ");
  const best = (entry: Entry<T>, token: string, typos: boolean) =>
    Math.max(...entry.fields.map((field) => quality(field, token, typos) * field.weight));
  // How well each part matches each entry, without typos first.
  const strict = index.map((entry) => asked.map(({ token }) => best(entry, token, false)));
  // A word nothing matches as typed is tried again with typos allowed, and
  // one only begun ("under byg") taken for the fact it begins.
  const unfound = asked.map((_, part) => strict.every((row) => row[part] === 0));
  const hits: (SearchHit<T> & { size: number })[] = [];
  index.forEach((entry, e) => {
    let score = 0;
    for (const [part, { token, fact }] of asked.entries()) {
      let found = strict[e][part];
      // True of it: it counts, under the projects named so.
      if (!found && fact) found = (!fact.begun || unfound[part]) && fact.holds(entry.item) ? 1 : 0;
      else if (!found && unfound[part] && token.length >= 4) found = best(entry, token, true);
      if (!found) return;
      // A word of the title typed in full ranks above one it only begins.
      score += found + (entry.fields[0].words.includes(token) ? 2 : 0);
    }
    // The words together, as written, in the title.
    const title = entry.fields[0];
    if (title.text === phrase) score += 12;
    else if (title.text.startsWith(phrase)) score += 6;
    else if (several && title.text.includes(phrase)) score += 3;
    if (title.plain.includes(typed)) score += 1;
    hits.push({ item: entry.item, score, size: entry.item.budget ?? 0 });
  });
  // Asked for by facts, the largest first: a name says nothing of those.
  const byFact = asked.some(({ fact }) => fact);
  return hits.sort(
    (a, b) =>
      b.score - a.score ||
      (byFact ? b.size - a.size : 0) ||
      a.item.title.localeCompare(b.item.title, "nb"),
  );
}

/** The ids of the projects matching `query`, or null when it narrows nothing. */
export function searchIds(index: SearchIndex, query: string) {
  const hits = searchProjects(index, query);
  return hits && new Set(hits.map((hit) => hit.item.id));
}

/** Names made ready to search, each once: the same places and entries are searched at every letter. */
const nameFields = new Map<string, Field>();
function nameField(name: string) {
  let made = nameFields.get(name);
  if (!made) nameFields.set(name, (made = field(name, 1)));
  return made;
}

/**
 * Names (places) matching `query`, best first, then in the order given:
 * the start of the name, then of a word in it, then inside it, then with a
 * typo when nothing matches as typed.
 */
export function searchNames(names: string[], query: string): string[] {
  const { tokens } = queryWords(query);
  if (!tokens.length) return [];
  const typed = query.trim().toLocaleLowerCase("nb");
  const fields = names.map(nameField);
  const score = (typos: boolean) =>
    fields.map((field) => {
      let total = 0;
      for (const token of tokens) {
        const best = quality(field, token, typos);
        if (!best) return 0;
        total += best;
      }
      // As typed, "o" is Oslo before Østfold.
      return total + (field.plain.startsWith(typed) ? 1 : 0);
    });
  let scores = score(false);
  if (scores.every((value) => value === 0) && tokens.every((token) => token.length >= 4))
    scores = score(true);
  return names
    .map((name, index) => ({ name, index, score: scores[index] }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.name);
}

/**
 * Where a query's words show in `text`, to mark them: each word's first
 * match at a word's start, or else inside one, as [start, end) offsets in
 * `text`, in order and merged. A word matched only by a typo isn't marked.
 */
export function matchRanges(text: string, query: string): [number, number][] {
  // Not a fact's words: "under" says nothing in "Undersjøisk".
  const tokens = askedOf(query).flatMap(({ token, fact }) => (fact ? [] : token));
  if (!tokens.length) return [];
  const { text: folded, at } = foldMapped(text);
  const ranges: [number, number][] = [];
  for (const token of tokens) {
    // A road, as `text` writes it: "Rv. 70" for "rv70".
    const [, road, number] = /^(e|rv|fv)(\p{N}+)$/u.exec(token) ?? [];
    if (road) {
      const names = Object.keys(roads).filter((name) => roads[name] === road);
      const written = new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${names.join("|")})[^\\p{L}\\p{N}]*${number}`,
        "u",
      ).exec(folded);
      if (written) {
        ranges.push([at[written.index], at[written.index + written[0].length]]);
        continue;
      }
    }
    let found = -1;
    for (
      let index = folded.indexOf(token);
      index >= 0;
      index = folded.indexOf(token, index + 1)
    ) {
      const start = index === 0 || nonWord.test(folded[index - 1]);
      if (start) {
        found = index;
        break;
      }
      if (found < 0 && inside(token)) found = index;
    }
    if (found < 0) continue;
    // To the end of the last character it took, all of it ("æ" is two).
    const last = at[found + token.length - 1];
    let end = found + token.length;
    while (at[end] === last) end++;
    ranges.push([at[found], at[end]]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

/**
 * The id of a search option's row (search-results.tsx), for the field's
 * `aria-activedescendant`.
 */
export const searchOptionId = (listId: string, index: number) => `${listId}-${index}`;
