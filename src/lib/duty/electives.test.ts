import { describe, expect, it } from 'vitest';
import { allocate, buildSlots, checkDuty, dayClash, DEFAULT_RULES, type AllocFaculty } from './allocate';
import { subjectKey, variantKey } from './codes';
import { dutyTableRows } from './dutyTable';
import { matchElective, suggestElectives } from './electives';
import { parseFormResponses } from './formImport';
import { dutyRowsByFaculty } from './letter';

const CODE = 'IDC-BCA-234P';
const TABLEAU = variantKey('Data Analytics Using Tableau');
const GRAPHICS = variantKey('Graphics and Animation');
const OPTIONS = [
  { variant: TABLEAU, name: 'Data Analytics Using Tableau' },
  { variant: GRAPHICS, name: 'Graphics and Animation' },
];

describe('two electives with one code', () => {
  const form = parseFormResponses([
    ['Name of your College', 'Name of the Subject offered in IDC-BCA-234P', 'Names of faculties in the subject of IDC-BCA-234P'],
    ['LJCCA', 'Data Analytics Using Tableau', 'Prof. Punam Shah'],
    ['NAVGUJBCA', 'Data Analytics using Tableau', 'Prof. Anjali Nimavat'],
    ['AAKMS', 'Graphics & Animation', 'Rutvi Vijay'],
  ]);

  it('makes one subject per elective name, same code', () => {
    expect(form.subjects.map((s) => [s.code, s.variant, s.name])).toEqual([
      [CODE, '', CODE],
      [CODE, TABLEAU, 'Data Analytics Using Tableau'],
      [CODE, GRAPHICS, 'Graphics & Animation'],
    ]);
  });

  it('gives each faculty member only their college\'s elective', () => {
    const of = (college: string) => form.colleges.find((c) => c.code === college)!.faculty[0].subjectCodes;
    expect(of('LJCCA')).toEqual([subjectKey(CODE, TABLEAU)]);
    expect(of('NAVGUJBCA')).toEqual([subjectKey(CODE, TABLEAU)]);
    expect(of('AAKMS')).toEqual([subjectKey(CODE, GRAPHICS)]);
  });

  it('never sends a Tableau teacher to a Graphics batch', () => {
    const faculty: AllocFaculty[] = [
      { id: 'tableau', collegeId: 'LJ', isSenior: true, isVisiting: false, isAvailable: true, subjectCodes: [subjectKey(CODE, TABLEAU)] },
    ];
    const r = allocate({
      slots: [{ date: 'd1', centreId: 'X', subjectCode: CODE, variant: GRAPHICS, students: 10, batches: 1 }],
      centres: [{ id: 'X', pcs: 40 }],
      faculty,
      rules: { ...DEFAULT_RULES, smallJuniors: 0 },
      practicalCodes: [subjectKey(CODE, GRAPHICS)],
    });
    expect(r.duties).toEqual([]);
    expect(r.unfilled).toHaveLength(1);
  });
});

describe('which elective each batch is', () => {
  it('matches typed names loosely but never between two', () => {
    expect(matchElective('Tableau', OPTIONS)).toBe(TABLEAU);
    expect(matchElective('Graphics & Ani.', OPTIONS)).toBe(GRAPHICS);
    expect(matchElective('GRAPHICS AND ANIMATION', OPTIONS)).toBe(GRAPHICS);
    expect(matchElective('Data', OPTIONS)).toBe(TABLEAU);
    expect(matchElective('', OPTIONS)).toBeNull();
    expect(matchElective('Python', OPTIONS)).toBeNull();
  });

  it('suggests from the subject name, else the centre\'s own elective, else asks', () => {
    const options = new Map([[CODE, OPTIONS], ['DSC-C-BCA-233P', []]]);
    const runs = new Map([['DCMBCA|' + CODE, [TABLEAU]]]);
    expect(suggestElectives([
      { centreCode: 'DCMBCA', subjectCode: CODE, subjectName: null },
      { centreCode: 'DCMBCA', subjectCode: CODE, subjectName: 'Graphics and Animation' },
      { centreCode: 'NGCCA', subjectCode: CODE, subjectName: null },
      { centreCode: 'NGCCA', subjectCode: 'DSC-C-BCA-233P', subjectName: null },
    ], options, runs)).toEqual([
      { variant: TABLEAU, how: 'centre' },
      { variant: GRAPHICS, how: 'named' },
      { variant: '', how: 'none' },
      { variant: '', how: 'plain' },
    ]);
  });
});

// DCMBCA on 07-Dec: B1 = Tableau (18 students), B2 = Graphics (10). Small centre.
const DCM_ROWS = [
  { date: 'd1', centreId: 'DCM', subjectCode: CODE, variant: TABLEAU, batch: 'B1', students: 18 },
  { date: 'd1', centreId: 'DCM', subjectCode: CODE, variant: GRAPHICS, batch: 'B2', students: 10 },
];

describe('same centre, same day, two electives', () => {
  it('keeps the two electives as separate slots with their batches', () => {
    expect(buildSlots(DCM_ROWS)).toEqual([
      { date: 'd1', centreId: 'DCM', subjectCode: CODE, variant: TABLEAU, students: 18, batches: 1, batchLabels: ['1'] },
      { date: 'd1', centreId: 'DCM', subjectCode: CODE, variant: GRAPHICS, students: 10, batches: 1, batchLabels: ['2'] },
    ]);
  });

  it('can give both slots to one examiner (impossible before: one duty per day)', () => {
    const both: AllocFaculty = {
      id: 'punam', collegeId: 'LJ', isSenior: true, isVisiting: false, isAvailable: true,
      subjectCodes: [subjectKey(CODE, TABLEAU), subjectKey(CODE, GRAPHICS)],
    };
    const tOnly: AllocFaculty = { id: 'anjali', collegeId: 'NG', isSenior: true, isVisiting: false, isAvailable: true, subjectCodes: [subjectKey(CODE, TABLEAU)] };
    const gOnly: AllocFaculty = { id: 'rutvi', collegeId: 'AA', isSenior: true, isVisiting: false, isAvailable: true, subjectCodes: [subjectKey(CODE, GRAPHICS)] };
    const run = (faculty: AllocFaculty[]) => allocate({
      slots: buildSlots(DCM_ROWS),
      centres: [{ id: 'DCM', pcs: 40 }],
      faculty,
      rules: { ...DEFAULT_RULES, smallJuniors: 0, maxDuties: 4, preferredDuties: 2 },
      practicalCodes: [subjectKey(CODE, TABLEAU), subjectKey(CODE, GRAPHICS)],
    }).duties.map((d) => [d.variant, d.facultyId]);
    // Only Punam can take them: she gets both batches at the one centre.
    expect(run([both])).toEqual([[TABLEAU, 'punam'], [GRAPHICS, 'punam']]);
    // Free teachers of each elective: every senior gets a first duty before
    // anyone gets a second (the seniors-first rule), so the duties are spread.
    expect(run([tOnly, gOnly, both]).map((d) => d[1]).sort()).toEqual(['punam', 'rutvi']);
  });

  it('never two centres on one day, never the same batch twice', () => {
    const mine = [{ date: 'd1', centreId: 'DCM', batches: ['1'] }];
    expect(dayClash(mine, { date: 'd1', centreId: 'DCM', batches: ['2'] })).toBeNull();
    expect(dayClash(mine, { date: 'd1', centreId: 'DCM', batches: ['1'] })).toMatch(/same batch/);
    expect(dayClash(mine, { date: 'd1', centreId: 'DCM', batches: [] })).toMatch(/same batch/);
    expect(dayClash(mine, { date: 'd1', centreId: 'LCCA', batches: ['2'] })).toMatch(/another centre/);
    expect(dayClash(mine, { date: 'd2', centreId: 'LCCA', batches: ['1'] })).toBeNull();
  });

  it('lets the chairperson give the second batch by hand with no warning', () => {
    const f: AllocFaculty = { id: 'punam', collegeId: 'LJ', isSenior: true, isVisiting: false, isAvailable: true, subjectCodes: [] };
    const others = [{ date: 'd1', facultyId: 'punam', centreId: 'DCM', batches: ['1'] }];
    expect(checkDuty({ date: 'd1', centreId: 'DCM', facultyId: 'punam', batches: ['2'] }, f, others, DEFAULT_RULES)).toEqual([]);
    expect(checkDuty({ date: 'd1', centreId: 'LCCA', facultyId: 'punam', batches: ['2'] }, f, others, DEFAULT_RULES))
      .toEqual(['Already has a duty at another centre that day']);
  });
});

describe('tables and letters for two electives', () => {
  const src = {
    timetable: [
      { exam_date: '2026-12-07', centre_id: 'dcm', subject_code: CODE, subject_variant: TABLEAU, students: 18 },
      { exam_date: '2026-12-07', centre_id: 'dcm', subject_code: CODE, subject_variant: GRAPHICS, students: 10 },
    ],
    assignments: [
      { faculty_id: 'punam', exam_date: '2026-12-07', centre_id: 'dcm', subject_code: CODE, subject_variant: TABLEAU, status: 'active', seat_role: 'senior' },
      { faculty_id: 'punam', exam_date: '2026-12-07', centre_id: 'dcm', subject_code: CODE, subject_variant: GRAPHICS, status: 'active', seat_role: 'senior' },
    ],
    colleges: [
      { id: 'dcm', code: 'DCMBCA', full_name: null, raw_name: 'DCMBCA' },
      { id: 'lj', code: 'LJCCA', full_name: null, raw_name: 'LJCCA' },
    ],
    subjects: [
      { code: CODE, variant: '', name: CODE },
      { code: CODE, variant: TABLEAU, name: 'Data Analytics Using Tableau' },
      { code: CODE, variant: GRAPHICS, name: 'Graphics and Animation' },
    ],
    faculty: [{ id: 'punam', title: 'Prof.', name: 'Punam Shah', college_data_id: 'lj' }],
  };

  it('shows two rows and fills the remark', () => {
    const rows = dutyTableRows(src);
    expect(rows.map((r) => [r.subject, r.students])).toEqual([
      ['Data Analytics Using Tableau', 18],
      ['Graphics and Animation', 10],
    ]);
    const remark = 'Prof. Punam Shah takes both DCMBCA practicals (Data Analytics Using Tableau + Graphics and Animation)';
    expect(rows.every((r) => r.remarks.includes(remark))).toBe(true);
  });

  it('puts both slots in one letter for the examiner', () => {
    const letter = dutyRowsByFaculty(src).get('punam')!;
    expect(letter.map((d) => [d.subject, d.students])).toEqual([
      ['Data Analytics Using Tableau', 18],
      ['Graphics and Animation', 10],
    ]);
  });
});
