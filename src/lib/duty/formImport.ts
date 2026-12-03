// Reads the Google Form responses sheet (colleges, students, PCs and the
// faculty handling each subject) into a clean structure.
//
// Every faculty member is kept, whatever subject they teach: the ones who
// teach the practical subject are allocated; everyone else can be picked by hand.

import { codeKind, codeNumber, keyCode, normaliseCode, normaliseHeader, parseSubjectHeader, subjectKey, variantKey } from './codes';
import { cleanCollegeCode, collegeKey, editDistance, parseNameCell, personKey, type CleanName } from './names';

export interface ParsedSubject {
  code: string;
  /**
   * Normalised elective name ("graphics and animation"), or "" for an
   * ordinary subject. Elective subjects share a code, so a subject is
   * code + variant.
   */
  variant: string;
  name: string;
  isPractical: boolean;
}

export interface ParsedFaculty extends CleanName {
  /**
   * Every subject this person handles at their college, as subject keys:
   * "DSC-C-BCA-233P", or "IDC-BCA-235P#graphics and animation" for an
   * elective (the elective their college runs).
   */
  subjectCodes: string[];
}

export interface ParsedCollege {
  code: string;
  key: string;
  rawName: string;
  students: number | null;
  pcs: number | null;
  email: string | null;
  submittedAt: Date | null;
  /**
   * The subject a college runs for an elective code, as typed in the
   * "Name of the Subject offered in …" columns, keyed by subject code:
   * { "IDC-BCA-235P": "Data Analytics Using Tableau" }.
   */
  electives: Record<string, string>;
  /**
   * Subject code -> entries that are not a name ("Visiting", "NA"): that
   * subject has no named faculty from this college.
   */
  unnamed: Record<string, string[]>;
  faculty: ParsedFaculty[];
  /** How many responses this college sent (only the latest is used). */
  responses: number;
}

export interface ImportWarning {
  college?: string;
  message: string;
}

export interface ParsedForm {
  subjects: ParsedSubject[];
  colleges: ParsedCollege[];
  warnings: ImportWarning[];
  /** Non-empty headers that were not used (not a known column, or a faculty column without a subject code). */
  unmappedHeaders: string[];
}

/** "DSC-C-BCA-353 P" -> "DSC-C-BCA-353P". Kept under the old name; see normaliseCode. */
export const normalizeSubjectCode = normaliseCode;

export const isPracticalCode = (code: string) => codeKind(code) === 'P';

/** First whole number in a cell ("210", 210.0, "about 120"). */
export function toInt(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const m = String(v ?? '').match(/\d+/);
  return m ? Number(m[0]) : null;
}

export function toDate(v: unknown): Date | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  if (typeof v === 'number') {
    // Excel serial date (days since 1899-12-30).
    return new Date(Math.round((v - 25569) * 86400 * 1000));
  }
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

type ColumnRole =
  | { kind: 'timestamp' }
  | { kind: 'college' }
  | { kind: 'students' }
  | { kind: 'pcs' }
  | { kind: 'email' }
  /** "Name of the Subject offered in IDC-BCA-235P": which elective each college runs. */
  | { kind: 'elective'; code: string }
  | { kind: 'faculty'; code: string; name: string; isPractical: boolean };

/** Work out what each column holds from its header text. */
export function classifyHeader(header: unknown): ColumnRole | null {
  const h = normaliseHeader(header);
  if (!h) return null;
  if (/^timestamp$/i.test(h)) return { kind: 'timestamp' };
  if (/name of (your )?college/i.test(h)) return { kind: 'college' };
  if (/number of students/i.test(h)) return { kind: 'students' };
  if (/number of computers|\bpcs?\b/i.test(h)) return { kind: 'pcs' };
  if (/mail/i.test(h)) return { kind: 'email' };
  // Subject code and name may come in either order, with or without a colon.
  const subject = parseSubjectHeader(h);
  if (/subjects?\s+offered/i.test(h)) return { kind: 'elective', code: subject?.code ?? '' };
  if (/facult/i.test(h) && subject) {
    const kind = codeKind(subject.code);
    const isPractical = kind === 'P' || (!kind && /\bpractical\b/i.test(subject.name));
    return { kind: 'faculty', code: subject.code, name: subject.name, isPractical };
  }
  return null;
}

export function parseFormResponses(rows: unknown[][]): ParsedForm {
  const warnings: ImportWarning[] = [];
  if (!rows.length) return { subjects: [], colleges: [], warnings: [{ message: 'The file is empty.' }], unmappedHeaders: [] };

  const roles = rows[0].map(classifyHeader);
  const col = (kind: ColumnRole['kind']) => roles.findIndex((r) => r?.kind === kind);
  const iCollege = col('college');
  if (iCollege < 0) {
    return {
      subjects: [],
      colleges: [],
      warnings: [{ message: 'Could not find the "Name of your College" column. Is this the form responses file?' }],
      unmappedHeaders: [],
    };
  }
  const iTime = col('timestamp');
  const iStudents = col('students');
  const iPcs = col('pcs');
  const iEmail = col('email');

  const subjects: ParsedSubject[] = [];
  const facultyCols: { index: number; code: string }[] = [];
  const electiveCols: { index: number; code: string }[] = [];
  const unmappedHeaders: string[] = [];
  roles.forEach((r, index) => {
    const header = normaliseHeader(rows[0][index]);
    if (!r) {
      if (header) unmappedHeaders.push(header);
      return;
    }
    if (r.kind === 'elective') electiveCols.push({ index, code: r.code });
    if (r.kind !== 'faculty') return;
    facultyCols.push({ index, code: r.code });
    const known = subjects.find((s) => s.code === r.code);
    if (!known) subjects.push({ code: r.code, variant: '', name: r.name, isPractical: r.isPractical });
    else if (known.name === known.code && r.name !== r.code) known.name = r.name;
  });
  for (const h of unmappedHeaders) {
    if (/facult/i.test(h)) warnings.push({ message: `Column "${h}" has no subject code, so its names were not used.` });
  }
  if (!facultyCols.length) warnings.push({ message: 'No "Names of Faculty(ies) handling the subject of …" columns found.' });

  // Keep only the latest response per college.
  const latest = new Map<string, { row: unknown[]; at: Date | null; order: number; count: number }>();
  rows.slice(1).forEach((row, order) => {
    const rawName = String(row[iCollege] ?? '').trim();
    if (!rawName) return;
    const key = collegeKey(cleanCollegeCode(rawName));
    const at = iTime >= 0 ? toDate(row[iTime]) : null;
    const prev = latest.get(key);
    const newer = !prev || (at && prev.at ? at >= prev.at : order > prev.order);
    if (newer) latest.set(key, { row, at, order, count: (prev?.count ?? 0) + 1 });
    else prev.count += 1;
  });

  const colleges: ParsedCollege[] = [];
  for (const [key, { row, at, count }] of latest) {
    const rawName = String(row[iCollege]).trim();
    const code = cleanCollegeCode(rawName);
    if (count > 1) warnings.push({ college: code, message: `${count} responses found; the latest one is used.` });

    // One person teaching several subjects is one faculty record with all
    // their subjects, so they can never get two duties on the same day.
    // Names match ignoring word order and initials ("Asha R. Mehta" =
    // "Mehta Asha"); one-word names only match exactly.
    const byKey = new Map<string, ParsedFaculty>();
    const unnamed: Record<string, string[]> = {};
    // Faculty of an elective column teach the elective this college runs.
    const electives = electivesOf(row, electiveCols, facultyCols.map((f) => f.code));
    const keyFor = (subject: string) => (electives[subject] ? subjectKey(subject, variantKey(electives[subject])) : subject);
    const matchKey = (n: CleanName) => {
      const p = personKey(n.name);
      return p.includes(' ') ? `p:${p}` : `n:${n.key}`;
    };
    for (const { index, code: subject } of facultyCols) {
      const { names, warnings: w, unnamed: none } = parseNameCell(row[index]);
      w.forEach((message) => warnings.push({ college: code, message: `${subject}: ${message}` }));
      if (none.length) unnamed[subject] = [...(unnamed[subject] ?? []), ...none];
      const key = keyFor(subject);
      for (const n of names) {
        const mk = matchKey(n);
        const existing = byKey.get(mk);
        if (existing) {
          if (!existing.subjectCodes.includes(key)) existing.subjectCodes.push(key);
          existing.isVisiting ||= n.isVisiting;
          if (n.title === 'Dr.') existing.title = 'Dr.';
          if (existing.key !== n.key) {
            warnings.push({ college: code, message: `"${existing.name}" and "${n.name}" are taken as the same person.` });
            // Keep the fuller spelling.
            if (n.name.length > existing.name.length) Object.assign(existing, { name: n.name, key: n.key });
          }
        } else {
          byKey.set(mk, { ...n, subjectCodes: [key] });
        }
      }
    }
    // Close spellings ("Asha Mehta" / "Asha Metha") are not merged, only flagged.
    const people = [...byKey.values()];
    for (let i = 0; i < people.length; i++) {
      for (let j = i + 1; j < people.length; j++) {
        const a = personKey(people[i].name);
        const b = personKey(people[j].name);
        if (Math.min(a.length, b.length) >= 8 && editDistance(a, b) <= 2) {
          warnings.push({
            college: code,
            message: `"${people[i].name}" and "${people[j].name}" look like the same person. If so, mark one unavailable in the Faculty tab, or they could get two duties on one day.`,
          });
        }
      }
    }

    const students = iStudents >= 0 ? toInt(row[iStudents]) : null;
    const pcs = iPcs >= 0 ? toInt(row[iPcs]) : null;
    if (!pcs) warnings.push({ college: code, message: 'Number of computers is missing.' });

    colleges.push({
      code,
      key,
      rawName,
      students,
      pcs,
      email: iEmail >= 0 ? String(row[iEmail] ?? '').trim() || null : null,
      submittedAt: at,
      electives,
      unnamed,
      faculty: [...byKey.values()],
      responses: count,
    });
  }

  // One subject per elective name, next to the plain code.
  for (const c of colleges) {
    for (const [code, name] of Object.entries(c.electives)) {
      const base = subjects.find((s) => s.code === code && !s.variant);
      const variant = variantKey(name);
      if (!base || !variant || subjects.some((s) => s.code === code && s.variant === variant)) continue;
      subjects.push({ code, variant, name, isPractical: base.isPractical });
    }
  }

  colleges.sort((a, b) => a.code.localeCompare(b.code));
  return { subjects, colleges, warnings, unmappedHeaders };
}

/**
 * Which subject a college runs for each elective column. An elective
 * header belongs to the faculty column with the same code, or else the
 * only one with the same 3-digit number.
 */
function electivesOf(row: unknown[], electiveCols: { index: number; code: string }[], facultyCodes: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { index, code } of electiveCols) {
    const value = normaliseHeader(row[index]);
    if (!value || !code) continue;
    const sameNumber = facultyCodes.filter((c) => codeNumber(c) === codeNumber(code));
    const target = facultyCodes.includes(code) ? code : sameNumber.length === 1 ? sameNumber[0] : code;
    out[target] = value;
  }
  return out;
}

export interface SubjectCount {
  code: string;
  /** The elective this college runs for the code, when the form asks. */
  elective: string | null;
  /** Named faculty of this college for the subject. */
  faculty: number;
  /** Entries that were not a name ("Visiting", "NA"). */
  unnamed: string[];
}

export interface CollegeReport {
  college: string;
  subjects: SubjectCount[];
  /** Subjects with no named faculty from this college. */
  zero: string[];
}

/**
 * Import check: faculty count per college per subject. Every 0 is listed,
 * with what the form said instead of a name ("Visiting", "NA") if anything.
 */
export function facultyReport(form: Pick<ParsedForm, 'subjects' | 'colleges'>): CollegeReport[] {
  return form.colleges.map((c) => {
    const subjects = form.subjects.filter((s) => !s.variant).map((s): SubjectCount => ({
      code: s.code,
      elective: c.electives[s.code] ?? null,
      faculty: c.faculty.filter((f) => f.subjectCodes.some((k) => keyCode(k) === s.code)).length,
      unnamed: c.unnamed[s.code] ?? [],
    }));
    return { college: c.code, subjects, zero: subjects.filter((s) => s.faculty === 0).map((s) => s.code) };
  });
}
