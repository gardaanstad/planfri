import type { ListProject } from "./data";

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
 * finds Fornebubanen.
 */

type Searchable = Pick<
  ListProject,
  "id" | "title" | "city" | "district" | "categories" | "developer"
>;

type Field = {
  /** Folded, whole. */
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
  return lower.normalize("NFD").replace(marks, "");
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

const wordsOf = (folded: string) => folded.split(nonWord).filter(Boolean);

/** The words of a query, folded; none for one of only marks and spaces. */
export function queryWords(query: string) {
  return wordsOf(fold(query.trim()));
}

function field(text: string, weight: number): Field {
  const folded = fold(text);
  return {
    text: folded,
    plain: text.toLocaleLowerCase("nb"),
    words: wordsOf(folded),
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

/**
 * Everything in the index matching `query`, best first (then by title), or
 * null for a query with no words, which narrows nothing.
 */
export function searchProjects<T extends Searchable>(
  index: SearchIndex<T>,
  query: string,
): SearchHit<T>[] | null {
  const tokens = queryWords(query);
  if (!tokens.length) return null;
  const typed = query.trim().toLocaleLowerCase("nb");
  const phrase = tokens.join(" ");
  // Each token's best match in each entry, without typos first.
  const strict = index.map((entry) =>
    tokens.map((token) =>
      Math.max(...entry.fields.map((field) => quality(field, token, false) * field.weight)),
    ),
  );
  // A token nothing matches as typed is tried again with typos allowed.
  const typo = tokens.map(
    (token, t) => token.length >= 4 && strict.every((row) => row[t] === 0),
  );
  const hits: SearchHit<T>[] = [];
  index.forEach((entry, e) => {
    let score = 0;
    for (let t = 0; t < tokens.length; t++) {
      let best = strict[e][t];
      if (!best && typo[t])
        best = Math.max(
          ...entry.fields.map((field) => quality(field, tokens[t], true) * field.weight),
        );
      if (!best) return;
      // A word of the title typed in full ranks above one it only begins.
      score += best + (entry.fields[0].words.includes(tokens[t]) ? 2 : 0);
    }
    // The words together, as written, in the title.
    const title = entry.fields[0];
    const joined = wordsOf(title.text).join(" ");
    if (joined === phrase) score += 12;
    else if (joined.startsWith(phrase)) score += 6;
    else if (tokens.length > 1 && joined.includes(phrase)) score += 3;
    if (title.plain.includes(typed)) score += 1;
    hits.push({ item: entry.item, score });
  });
  return hits.sort(
    (a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title, "nb"),
  );
}

/** The ids of the projects matching `query`, or null when it narrows nothing. */
export function searchIds(index: SearchIndex, query: string) {
  const hits = searchProjects(index, query);
  return hits && new Set(hits.map((hit) => hit.item.id));
}

/**
 * Names (places) matching `query`, best first, then in the order given:
 * the start of the name, then of a word in it, then inside it, then with a
 * typo when nothing matches as typed.
 */
export function searchNames(names: string[], query: string): string[] {
  const tokens = queryWords(query);
  if (!tokens.length) return [];
  const typed = query.trim().toLocaleLowerCase("nb");
  const fields = names.map((name) => field(name, 1));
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
  const tokens = queryWords(query);
  if (!tokens.length) return [];
  const { text: folded, at } = foldMapped(text);
  const ranges: [number, number][] = [];
  for (const token of tokens) {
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
