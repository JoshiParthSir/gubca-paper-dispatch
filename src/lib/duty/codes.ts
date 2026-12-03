// Subject codes and form headers, cleaned the same way everywhere.
//
// Colleges and the university write the same code in many ways:
// "DSC-C-BCA-353 P", "DSC-C-BCA 473P", "DSC–C–BCA–473P" (en dash),
// "473P :" and headers with the subject name before or after the code
// ("…subject of Operating System Concepts DSC-C-BCA-231T" /
// "…subject of DSC-C-BCA-351T : System Analysis"). Everything here is
// pure so it can be tested.

/** NFKC, non-breaking and odd spaces to one space, every dash to "-", line breaks to spaces. */
export function normaliseText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000\uFEFF]/g, ' ')
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A form or timetable header, cleaned for matching. */
export const normaliseHeader = (raw: unknown) => normaliseText(raw);

/**
 * A subject code in one spelling: upper case, hyphens between parts, no
 * spaces, no punctuation around it. "dsc-c-bca 473 p :" -> "DSC-C-BCA-473P".
 */
export function normaliseCode(raw: unknown): string {
  return normaliseText(raw)
    .toUpperCase()
    .replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/g, '')
    .replace(/\s*-\s*/g, '-')
    .replace(/(\d)\s+([PT])\b/g, '$1$2')
    .replace(/([A-Z])\s+(\d)/g, '$1-$2')
    .replace(/\s+/g, '');
}

/**
 * A code inside a header: letter groups joined by hyphens (or a space
 * before the number), then 3 digits and an optional P / T.
 * Run on the upper-cased header.
 */
const CODE_IN_TEXT = /\b([A-Z]{2,4}(?:\s*-\s*[A-Z]{1,4})*(?:\s*-\s*|\s+)\d{3}(?:\s*[PT])?)(?![A-Z0-9])/;

/** The 3-digit number of a code: "DSC-C-BCA-353P" -> "353". */
export function codeNumber(code: string): string {
  return normaliseCode(code).match(/(\d{3})[PT]?$/)?.[1] ?? '';
}

/** "P" for practical, "T" for theory, "" when the code does not say. */
export function codeKind(code: string): 'P' | 'T' | '' {
  return (normaliseCode(code).match(/\d{3}([PT])$/)?.[1] as 'P' | 'T' | undefined) ?? '';
}

/** Everything before the number: "IDC-BCA-234P" -> "IDC-BCA". */
export const codePrefix = (code: string) => normaliseCode(code).replace(/-?\d{3}[PT]?$/, '');

const LEAD_IN = /^.*?\b(?:subject|subjects|paper)\s+(?:of|in)\b|^.*?\bfacult(?:y|ies)\b(?:\(ies\))?\s+(?:in|of|for)\b/i;

/**
 * The code and name a faculty or elective header is about, in either
 * order: "…subject of DSC-C-BCA-353 P : Practical Solutions Using Python"
 * and "…subject of Practical Solutions Using Python DSC-C-BCA-353P" both
 * give { code: "DSC-C-BCA-353P", name: "Practical Solutions Using Python" }.
 * The name is the code itself when the header has none. Null when there is
 * no code in the header.
 */
export function parseSubjectHeader(header: unknown): { code: string; name: string } | null {
  const h = normaliseHeader(header);
  const m = CODE_IN_TEXT.exec(h.toUpperCase());
  if (!m) return null;
  const code = normaliseCode(m[1]);
  let after = h.slice(m.index + m[1].length).replace(/^\s*[:-]+\s*/, '').trim();
  if (/^\(.*\)$/.test(after)) after = after.slice(1, -1).trim();
  const before = h.slice(0, m.index).replace(LEAD_IN, '').replace(/[\s:\-(]+$/, '').trim();
  const name = after || before;
  return { code, name: name || code };
}

export type CodeMatch =
  /** Same code after cleaning. */
  | 'exact'
  /** A correction the chairperson confirmed before (kept in the exam's rules). */
  | 'saved'
  /** Only one form subject has this 3-digit number and type. */
  | 'number'
  /** A guess the chairperson must confirm (one unused form practical with the same prefix). */
  | 'check'
  /** Two or more form subjects share the number: the chairperson must pick. */
  | 'ambiguous'
  | 'none';

export interface CodeResolution {
  /** The timetable's code (the correct one). */
  code: string;
  /** The form column it was matched to, or null. */
  formCode: string | null;
  how: CodeMatch;
  /** Form codes the chairperson can pick from when it is not exact. */
  candidates: string[];
}

/** A resolution the chairperson must look at before saving. */
export const needsConfirm = (how: CodeMatch) => how === 'check' || how === 'ambiguous' || how === 'none';

/**
 * Match each timetable code to a subject column of the form. The
 * timetable is the source of truth for practical codes; a form column
 * that differs (the form says IDC-BCA-235P, the timetable IDC-BCA-234P) is
 * matched here and then renamed to the timetable's code.
 *
 * Order: exact -> saved correction (formCode -> timetable code) -> the
 * only form subject with the same 3-digit number and type -> one unused
 * form practical with the same prefix (a guess to confirm). Two or more
 * subjects with the number are never guessed between.
 */
export function resolveTimetableCodes(
  timetableCodes: readonly string[],
  formCodes: readonly string[],
  saved: Readonly<Record<string, string>> = {},
): CodeResolution[] {
  const form = [...new Set(formCodes.map(normaliseCode))];
  const tt = [...new Set(timetableCodes.map(normaliseCode))];
  const practical = form.filter((c) => codeKind(c) === 'P');

  const first = tt.map((code): CodeResolution => {
    if (form.includes(code)) return { code, formCode: code, how: 'exact', candidates: [] };
    const fromSaved = Object.entries(saved).find(([f, t]) => normaliseCode(t) === code && form.includes(normaliseCode(f)));
    if (fromSaved) return { code, formCode: normaliseCode(fromSaved[0]), how: 'saved', candidates: [] };
    const sameNumber = form.filter((c) => codeNumber(c) === codeNumber(code) && (!codeKind(code) || codeKind(c) === codeKind(code)));
    if (sameNumber.length === 1) return { code, formCode: sameNumber[0], how: 'number', candidates: [] };
    if (sameNumber.length > 1) return { code, formCode: null, how: 'ambiguous', candidates: sameNumber };
    return { code, formCode: null, how: 'none', candidates: practical };
  });

  // Guess only from form practicals no timetable code is using yet.
  const used = new Set(first.map((r) => r.formCode).filter(Boolean));
  return first.map((r) => {
    if (r.how !== 'none') return r;
    const unused = practical.filter((c) => !used.has(c));
    const samePrefix = unused.filter((c) => codePrefix(c) === codePrefix(r.code));
    if (samePrefix.length === 1) return { ...r, formCode: samePrefix[0], how: 'check', candidates: unused };
    return { ...r, candidates: unused };
  });
}

// ---------------------------------------------------------------------------
// Subject identity: code + elective name
//
// Elective / selective subjects share one code: IDC-BCA-234P is "Data
// Analytics Using Tableau" at some colleges and "Graphics and Animation" at
// others. A subject is therefore the code plus a variant (the normalised
// elective name, "" for an ordinary subject). Faculty subject lists, slots
// and duties use the subject key "CODE" or "CODE#variant".

/** Elective name for matching: case, "&" / "and", punctuation and spaces ignored. "Graphics & Animation" -> "graphics and animation". */
export function variantKey(name: unknown): string {
  return normaliseText(name)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "IDC-BCA-234P" + "graphics and animation" -> "IDC-BCA-234P#graphics and animation"; no variant -> the code. */
export const subjectKey = (code: string, variant?: string | null) => (variant ? `${code}#${variant}` : code);

/** The code and variant of a subject key. */
export function splitSubjectKey(key: string): { code: string; variant: string } {
  const i = key.indexOf('#');
  return i < 0 ? { code: key, variant: '' } : { code: key.slice(0, i), variant: key.slice(i + 1) };
}

/** The code part of a subject key. */
export const keyCode = (key: string) => splitSubjectKey(key).code;
