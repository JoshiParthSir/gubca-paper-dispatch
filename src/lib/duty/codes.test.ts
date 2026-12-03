import { describe, expect, it } from 'vitest';
import { codeKind, codeNumber, normaliseCode, normaliseHeader, parseSubjectHeader, resolveTimetableCodes } from './codes';
import { classifyHeader, facultyReport, parseFormResponses } from './formImport';
import { parseNameCell } from './names';
import { applyCodeMap } from './store';

const NBSP = String.fromCharCode(0xa0);
const EN_DASH = String.fromCharCode(0x2013);

describe('normaliseCode', () => {
  it('gives one spelling for every way a code is typed', () => {
    for (const raw of ['DSC-C-BCA-473P', 'DSC-C-BCA 473P', 'DSC-C-BCA-473 P', 'dsc-c-bca-473p', ` DSC-C-BCA-473P : `, `DSC${EN_DASH}C${EN_DASH}BCA${EN_DASH}473P`, `DSC-C-BCA${NBSP}473${NBSP}P`, 'DSC - C - BCA - 473P']) {
      expect(normaliseCode(raw)).toBe('DSC-C-BCA-473P');
    }
    expect(normaliseCode('SEC-356')).toBe('SEC-356');
    expect(normaliseCode('MDC-234P')).toBe('MDC-234P');
  });

  it('reads the number and type', () => {
    expect(codeNumber('DSC-C-BCA-353 P')).toBe('353');
    expect(codeKind('DSC-C-BCA-353 P')).toBe('P');
    expect(codeKind('DSC-C-BCA-352T')).toBe('T');
    expect(codeKind('SEC-356')).toBe('');
  });
});

describe('normaliseHeader', () => {
  it('collapses double spaces, NBSP, line breaks and dashes', () => {
    expect(normaliseHeader(`Names of  Faculty(ies)${NBSP}handling\nthe subject of DSC${EN_DASH}C-BCA-353P `)).toBe('Names of Faculty(ies) handling the subject of DSC-C-BCA-353P');
  });
});

// Headers exactly as in the Sem 3 and Sem 5 Google Forms.
const SEM3 = [
  'Timestamp',
  'Name of your College:',
  'Total number of computers available in your lab for practical examination to be conducted in Semester 3',
  'Total number of students in Semester 3',
  'Names of Faculty(ies) handling the subject of Operating System Concepts DSC-C-BCA-231T',
  'Names of Faculty(ies) handling the subject of Object Oriented Concepts using Java DSC-C-BCA-232T',
  'Names of Faculty handling the subject of Object Oriented Concepts using Java Practical DSC-C-BCA-233P',
  'Name of the Subject offered in IDC-BCA-234T',
  'Names of the faculties in the subject of IDC-BCA-234T',
  'Name of the Subject offered in IDC-BCA-235P',
  'Names of faculties in the subject of IDC-BCA-235P',
  'Name of the Subject offered in AEC-BCA-236',
  'Names of the faculties in AEC-BCA-236',
  'Please send the Mail Id for exam related communication',
];

describe('parseSubjectHeader', () => {
  it('reads the code before or after the subject name', () => {
    expect(parseSubjectHeader(SEM3[6])).toEqual({ code: 'DSC-C-BCA-233P', name: 'Object Oriented Concepts using Java Practical' });
    expect(parseSubjectHeader(SEM3[4])).toEqual({ code: 'DSC-C-BCA-231T', name: 'Operating System Concepts' });
    expect(parseSubjectHeader('Names of Faculty(ies) handling the subject of  DSC-C-BCA-353 P : Practical Solutions Using Python'))
      .toEqual({ code: 'DSC-C-BCA-353P', name: 'Practical Solutions Using Python' });
    expect(parseSubjectHeader('Names of Faculty(ies) handling the subject of DSC-C-BCA 473P : Machine Learning System Design & Implementation'))
      .toEqual({ code: 'DSC-C-BCA-473P', name: 'Machine Learning System Design & Implementation' });
    expect(parseSubjectHeader('Faculty for MDC-234P (Graphics and Animation)')).toEqual({ code: 'MDC-234P', name: 'Graphics and Animation' });
  });

  it('uses the code as the name when the header has none', () => {
    expect(parseSubjectHeader(SEM3[12])).toEqual({ code: 'AEC-BCA-236', name: 'AEC-BCA-236' });
    expect(parseSubjectHeader('Total number of students in Semester 3')).toBeNull();
  });
});

describe('classifyHeader on the Sem 3 form', () => {
  it('maps every faculty and elective column (practical columns included)', () => {
    const roles = SEM3.map(classifyHeader);
    expect(roles.map((r) => r?.kind)).toEqual([
      'timestamp', 'college', 'pcs', 'students',
      'faculty', 'faculty', 'faculty', 'elective', 'faculty', 'elective', 'faculty', 'elective', 'faculty', 'email',
    ]);
    expect(roles[6]).toMatchObject({ code: 'DSC-C-BCA-233P', isPractical: true });
    expect(roles[10]).toMatchObject({ code: 'IDC-BCA-235P', isPractical: true });
    expect(roles[9]).toEqual({ kind: 'elective', code: 'IDC-BCA-235P' });
  });
});

describe('parseNameCell (faculty cells)', () => {
  it('treats non-breaking spaces and en dashes like plain text', () => {
    expect(parseNameCell(`Prof.${NBSP}Asha${NBSP}Mehta`).names.map((n) => n.name)).toEqual(['Asha Mehta']);
  });

  it('records "no named faculty" entries instead of dropping them silently', () => {
    expect(parseNameCell('Visiting').unnamed).toEqual(['Visiting']);
    expect(parseNameCell('VISITING FACULTY').unnamed).toEqual(['VISITING FACULTY']);
    expect(parseNameCell('-').unnamed).toEqual(['-']);
    const mixed = parseNameCell('Asha Mehta, Visiting');
    expect(mixed.names.map((n) => n.name)).toEqual(['Asha Mehta']);
    expect(mixed.unnamed).toEqual(['Visiting']);
  });

  it('splits on , & and / newlines, keeps titles for display', () => {
    const r = parseNameCell('PROF. PARTH JOSHI & Dr. Asha Mehta / Ravi Desai and Kiran Shah\nNita Rao (Visiting)');
    expect(r.names.map((n) => `${n.title} ${n.name}${n.isVisiting ? ' (V)' : ''}`)).toEqual([
      'Prof. Parth Joshi', 'Dr. Asha Mehta', 'Prof. Ravi Desai', 'Prof. Kiran Shah', 'Prof. Nita Rao (V)',
    ]);
  });
});

// Rows shaped like the real Sem 3 responses.
const sem3Form = () => parseFormResponses([
  SEM3,
  ['2026-09-01', 'LJCCA', 110, 200, 'Prof. Vikas K. Gokhale', 'Prof. Vikas K. Gokhale', 'PROF. VIKAS GOKHALE', 'E-Commerce Technologies', 'Prof. Pathik Saraiya', 'Data Analytics Using Tableau', 'Prof. Punam Shah', 'English', 'Asha Mehta', 'a@x.in'],
  ['2026-09-01', 'AAKMS', 70, 214, 'Krupa Trivedi', 'Krupa Trivedi', 'Krupa Trivedi', 'E-Commerce Technologies', 'Heena Trivedi', 'Graphics and Animation', 'Visiting', '', '', 'b@x.in'],
]);

describe('parseFormResponses on Sem 3 headers', () => {
  it('counts practical faculty (no more 0 for DSC-C-BCA-233P)', () => {
    const form = sem3Form();
    expect(form.subjects.find((s) => s.code === 'DSC-C-BCA-233P')).toEqual({ code: 'DSC-C-BCA-233P', variant: '', name: 'Object Oriented Concepts using Java Practical', isPractical: true });
    const lj = form.colleges.find((c) => c.code === 'LJCCA')!;
    // Same person across columns, case and middle initial.
    expect(lj.faculty.filter((f) => f.subjectCodes.includes('DSC-C-BCA-233P')).map((f) => f.name)).toEqual(['Vikas K. Gokhale']);
    expect(form.unmappedHeaders).toEqual([]);
  });

  it('keeps each college\'s elective name per code', () => {
    const form = sem3Form();
    expect(form.colleges.find((c) => c.code === 'LJCCA')!.electives).toEqual({
      'IDC-BCA-234T': 'E-Commerce Technologies',
      'IDC-BCA-235P': 'Data Analytics Using Tableau',
      'AEC-BCA-236': 'English',
    });
    expect(form.colleges.find((c) => c.code === 'AAKMS')!.electives['IDC-BCA-235P']).toBe('Graphics and Animation');
  });

  it('reports every 0 with what the form said', () => {
    const aakms = facultyReport(sem3Form()).find((c) => c.college === 'AAKMS')!;
    expect(aakms.zero).toEqual(['IDC-BCA-235P', 'AEC-BCA-236']);
    expect(aakms.subjects.find((s) => s.code === 'IDC-BCA-235P')).toEqual({ code: 'IDC-BCA-235P', elective: 'Graphics and Animation', faculty: 0, unnamed: ['Visiting'] });
    expect(aakms.subjects.find((s) => s.code === 'AEC-BCA-236')!.unnamed).toEqual([]);
  });

  it('lists headers it could not use', () => {
    const form = parseFormResponses([['Name of your College', 'Names of the faculties handling Java', 'Favourite colour'], ['LJCCA', 'Asha Mehta', 'Blue']]);
    expect(form.unmappedHeaders).toEqual(['Names of the faculties handling Java', 'Favourite colour']);
    expect(form.warnings.some((w) => /no subject code/.test(w.message))).toBe(true);
  });
});

describe('resolveTimetableCodes', () => {
  const FORM = ['DSC-C-BCA-231T', 'DSC-C-BCA-232T', 'DSC-C-BCA-233P', 'IDC-BCA-234T', 'IDC-BCA-235P', 'AEC-BCA-236'];

  it('matches exact codes and asks to confirm IDC-BCA-234P = form IDC-BCA-235P', () => {
    expect(resolveTimetableCodes(['DSC-C-BCA-233 P', 'IDC-BCA-234P'], FORM)).toEqual([
      { code: 'DSC-C-BCA-233P', formCode: 'DSC-C-BCA-233P', how: 'exact', candidates: [] },
      { code: 'IDC-BCA-234P', formCode: 'IDC-BCA-235P', how: 'check', candidates: ['IDC-BCA-235P'] },
    ]);
  });

  it('uses a saved correction without asking again', () => {
    expect(resolveTimetableCodes(['IDC-BCA-234P'], FORM, { 'IDC-BCA-235P': 'IDC-BCA-234P' })[0])
      .toMatchObject({ formCode: 'IDC-BCA-235P', how: 'saved' });
  });

  it('falls back to the 3-digit number only when one subject has it', () => {
    expect(resolveTimetableCodes(['BCA-473P'], ['DSC-C-BCA-473P', 'DSC-C-BCA-472T'])[0]).toMatchObject({ formCode: 'DSC-C-BCA-473P', how: 'number' });
    // Theory 234T is never taken for practical 234P.
    expect(resolveTimetableCodes(['XYZ-234P'], ['IDC-BCA-234T'])[0]).toMatchObject({ formCode: null, how: 'none' });
  });

  it('never guesses between two subjects with the same number', () => {
    expect(resolveTimetableCodes(['MDC-234P'], ['ABC-234P', 'XYZ-234P'])[0])
      .toEqual({ code: 'MDC-234P', formCode: null, how: 'ambiguous', candidates: ['ABC-234P', 'XYZ-234P'] });
  });
});

describe('applyCodeMap', () => {
  it('renames the form code to the timetable code in subjects, faculty and electives', () => {
    const form = applyCodeMap(sem3Form(), { 'IDC-BCA-235P': 'IDC-BCA-234P' });
    expect(form.subjects.map((s) => s.code)).toContain('IDC-BCA-234P');
    expect(form.subjects.map((s) => s.code)).not.toContain('IDC-BCA-235P');
    const lj = form.colleges.find((c) => c.code === 'LJCCA')!;
    expect(lj.faculty.find((f) => f.name === 'Punam Shah')!.subjectCodes).toEqual(['IDC-BCA-234P#data analytics using tableau']);
    expect(lj.electives['IDC-BCA-234P']).toBe('Data Analytics Using Tableau');
    // The theory column keeps its own code.
    expect(lj.electives['IDC-BCA-234T']).toBe('E-Commerce Technologies');
  });
});
