import { useMemo } from 'react';
import { splitSubjectKey, subjectKey } from '@/lib/duty/codes';
import type { SessionData } from '@/lib/duty/store';

export interface TabProps {
  sessionId: string;
  data: SessionData;
  reload: () => Promise<void>;
  onError: (e: unknown) => void;
}

/** Lookups every tab needs. */
export function useLookups(data: SessionData) {
  return useMemo(() => {
    const college = new Map(data.colleges.map((c) => [c.id, c]));
    const faculty = new Map(data.faculty.map((f) => [f.id, f]));
    // Subjects by key: "CODE", or "CODE#elective" for an elective (two
    // electives share a code). practicalCodes are the keys in the timetable.
    const subject = new Map(data.subjects.map((s) => [subjectKey(s.code, s.variant), s]));
    const practicalCodes = [...new Set(data.timetable.map((t) => subjectKey(t.subject_code, t.subject_variant)))].sort();
    return { college, faculty, subject, practicalCodes };
  }, [data]);
}

export const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });

const SMALL_WORDS = new Set(['and', 'of', 'using', 'in', 'for', 'the', 'to']);
const titleWords = (s: string) =>
  s.split(' ').map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

/** "DSC-C-BCA-353P" -> "353P"; an elective key -> "234P · Graphics and Animation". */
export const shortCode = (key: string) => {
  const { code, variant } = splitSubjectKey(key);
  const short = code.replace(/^.*-/, '');
  return variant ? `${short} · ${titleWords(variant)}` : short;
};

/** Display name of a subject by code + elective: the saved name, else the code (or the elective). */
export function subjectName(
  subject: ReadonlyMap<string, { name: string }>,
  code: string,
  variant?: string | null,
): string {
  const s = subject.get(subjectKey(code, variant));
  if (s && s.name && s.name !== code) return s.name;
  return variant ? titleWords(variant) : s?.name ?? code;
}

export interface SubjectOption {
  key: string;
  label: string;
  practical: boolean;
}

/**
 * Subjects a faculty member can be given: every subject of the exam, an
 * elective as its own subject. The bare code of an elective is left out
 * (it would match no batch). Practicals in the timetable come first.
 */
export function subjectOptions(data: Pick<SessionData, 'subjects' | 'timetable'>): SubjectOption[] {
  const inTimetable = new Set(data.timetable.map((t) => subjectKey(t.subject_code, t.subject_variant)));
  const withElectives = new Set(data.subjects.filter((s) => s.variant).map((s) => s.code));
  return data.subjects
    .filter((s) => s.variant || !withElectives.has(s.code))
    .map((s) => {
      const key = subjectKey(s.code, s.variant);
      const name = s.name && s.name !== s.code ? s.name : '';
      return { key, label: `${shortCode(s.code)}${name ? ` · ${name}` : ''}`, practical: inTimetable.has(key) || (s.is_practical ?? false) };
    })
    .sort((a, b) => Number(b.practical) - Number(a.practical) || a.label.localeCompare(b.label));
}
