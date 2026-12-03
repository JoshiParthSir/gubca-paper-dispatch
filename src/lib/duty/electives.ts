// Which elective each timetable batch is.
//
// Elective / selective subjects share one code, and the university
// timetable usually lists only the code. At a small centre the batches of
// one code can be different electives (DCMBCA: B1 = Data Analytics Using
// Tableau, B2 = Graphics and Animation), so every batch of such a code gets
// its own elective. This file only suggests; the chairperson confirms.

import { variantKey } from './codes';

export interface ElectiveOption {
  /** Normalised elective name (subject variant). */
  variant: string;
  /** Display name, e.g. "Graphics and Animation". */
  name: string;
}

export type ElectiveHow =
  /** The code has no electives: nothing to choose. */
  | 'plain'
  /** From the timetable's "Subject Name" column. */
  | 'named'
  /** The centre's own college runs this elective (a guess: other colleges' students may sit there). */
  | 'centre'
  /** The code has only one elective. */
  | 'only'
  /** No guess: the chairperson must pick. */
  | 'none';

export interface ElectiveSuggestion {
  variant: string;
  how: ElectiveHow;
}

/** Suggestions other than these must be looked at before saving. */
export const electiveNeedsLook = (how: ElectiveHow) => how === 'centre' || how === 'none';

/** The elective a typed subject name stands for: same name, or the only option that contains it ("Tableau", "Graphics & Ani."). */
export function matchElective(typed: string | null | undefined, options: readonly ElectiveOption[]): string | null {
  const k = variantKey(typed);
  if (!k) return null;
  const exact = options.find((o) => o.variant === k);
  if (exact) return exact.variant;
  const words = (s: string) => s.split(' ').filter((w) => w.length > 2 && w !== 'and' && w !== 'using');
  const typedWords = words(k);
  const hits = options.filter((o) =>
    o.variant.includes(k) || k.includes(o.variant)
    || (typedWords.length > 0 && typedWords.every((w) => words(o.variant).some((ow) => ow.startsWith(w) || w.startsWith(ow)))));
  return hits.length === 1 ? hits[0].variant : null;
}

/**
 * One suggestion per timetable row.
 * @param options electives of each (timetable) code; a code without electives is plain.
 * @param centreRuns electives the centre's own college runs for a code, keyed "CENTRE|CODE".
 */
export function suggestElectives(
  rows: readonly { centreCode: string; subjectCode: string; subjectName: string | null }[],
  options: ReadonlyMap<string, readonly ElectiveOption[]>,
  centreRuns: ReadonlyMap<string, readonly string[]>,
): ElectiveSuggestion[] {
  return rows.map((r) => {
    const opts = options.get(r.subjectCode) ?? [];
    if (!opts.length) return { variant: '', how: 'plain' };
    const named = matchElective(r.subjectName, opts);
    if (named) return { variant: named, how: 'named' };
    if (opts.length === 1) return { variant: opts[0].variant, how: 'only' };
    const runs = (centreRuns.get(`${r.centreCode}|${r.subjectCode}`) ?? []).filter((v) => opts.some((o) => o.variant === v));
    if (runs.length === 1) return { variant: runs[0], how: 'centre' };
    return { variant: '', how: 'none' };
  });
}
