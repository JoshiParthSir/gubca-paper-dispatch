import { describe, expect, it } from 'vitest';
import { dutiesMatch, dutyRowsByFaculty, isPanelLetter } from './letter';
import { parseManualAllocation } from './manualImport';
import { allocate, buildSlots, checkDuty, DEFAULT_RULES, panelInBatch, rowPanel, slotKey, type AllocFaculty } from './allocate';

const ML = 'DSC-C-BCA-473P';

describe('panel numbers in the batch cell', () => {
  it('reads the panel however it is written', () => {
    expect(panelInBatch('P1-M')).toBe(1);
    expect(panelInBatch('P12-A')).toBe(12);
    expect(panelInBatch('Panel 3')).toBe(3);
    expect(panelInBatch('B1 P2')).toBe(2);
    expect(panelInBatch('Batch 1 - Panel 2')).toBe(2);
    expect(panelInBatch('B1')).toBeNull();
    expect(panelInBatch('SDP 1')).toBeNull();
    expect(panelInBatch(null)).toBeNull();
  });

  it('falls back to the batch number, then 1', () => {
    expect(rowPanel('P4-A')).toBe(4);
    expect(rowPanel('B2')).toBe(2);
    expect(rowPanel('')).toBe(1);
  });
});

/** Sem 7 pattern: panels 1-5 at LCCA, each with a morning and an afternoon session. */
function sem7Rows(panels = 5) {
  const rows = [];
  for (let p = 1; p <= panels; p++) {
    rows.push({ date: '2026-12-09', centreId: 'LCCA', subjectCode: ML, batch: `P${p}-M`, seatFrom: String(18 * p - 17), seatTo: String(18 * p), students: 18, panel: p });
    rows.push({ date: '2026-12-09', centreId: 'LCCA', subjectCode: ML, batch: `P${p}-A`, seatFrom: String(90 + 18 * p - 17), seatTo: String(90 + 18 * p), students: 18, panel: p });
  }
  return rows;
}

const fac = (id: string, collegeId: string, isSenior: boolean): AllocFaculty => ({
  id, collegeId, isSenior, isVisiting: false, isAvailable: true, subjectCodes: [ML],
});

describe('panel-wise allocation', () => {
  it('makes one slot per panel with both sessions', () => {
    const slots = buildSlots(sem7Rows());
    expect(slots).toHaveLength(5);
    expect(slots[0]).toMatchObject({ panel: 1, students: 36, batches: 2, sessions: ['P1-M: 1–18', 'P1-A: 91–108'] });
    expect(new Set(slots.map(slotKey)).size).toBe(5);
  });

  it('gives each panel one senior and one junior, ignoring PCs, own college allowed', () => {
    const faculty = [
      ...['a', 'b', 'c', 'd', 'e'].map((x) => fac(`s${x}`, 'LCCA', true)),
      ...['a', 'b', 'c', 'd', 'e'].map((x) => fac(`j${x}`, 'LCCA', false)),
    ];
    const r = allocate({
      slots: buildSlots(sem7Rows()),
      centres: [{ id: 'LCCA', pcs: 0 }],
      faculty,
      rules: { ...DEFAULT_RULES, avoidOwnCollege: true },
      practicalCodes: [ML],
    });
    expect(r.unfilled).toHaveLength(0);
    expect(r.duties).toHaveLength(10);
    for (let p = 1; p <= 5; p++) {
      const pair = r.duties.filter((d) => d.panel === p);
      expect(pair.map((d) => d.seatRole).sort()).toEqual(['junior', 'senior']);
      expect(pair.find((d) => d.seatRole === 'senior')!.facultyId.startsWith('s')).toBe(true);
    }
    // One panel a day per examiner.
    expect(new Set(r.duties.map((d) => d.facultyId)).size).toBe(10);
  });

  it('never puts one examiner on two panels of the same day', () => {
    const r = allocate({
      slots: buildSlots(sem7Rows(2)),
      centres: [{ id: 'LCCA', pcs: 0 }],
      faculty: [fac('s1', 'X', true), fac('j1', 'X', false)],
      rules: DEFAULT_RULES,
      practicalCodes: [ML],
    });
    expect(r.duties).toHaveLength(2);
    expect(r.unfilled).toHaveLength(2);
  });

  it('does not flag own college for a hand-picked panel examiner', () => {
    const f = fac('s1', 'LCCA', true);
    const base = { date: '2026-12-09', centreId: 'LCCA', facultyId: 's1' };
    expect(checkDuty({ ...base, panel: 1 }, f, [], DEFAULT_RULES)).not.toContain('Own college');
    expect(checkDuty(base, f, [], DEFAULT_RULES)).toContain('Own college');
  });

  it('leaves PC-based practicals exactly as before', () => {
    const slots = buildSlots([{ date: '2026-12-09', centreId: 'C', subjectCode: ML, batch: 'B1', students: 30 }]);
    expect(slots[0].panel).toBeUndefined();
    expect(slotKey(slots[0])).toBe(`2026-12-09|C|${ML}|`);
  });
});


describe('panel-wise letters', () => {
  const src = {
    colleges: [{ id: 'C1', code: 'ASIABCA', full_name: null, raw_name: 'ASIABCA' }, { id: 'C2', code: 'LCCA', full_name: null, raw_name: 'LCCA' }],
    subjects: [{ code: 'DSC-C-BCA-363P', name: 'Software Development Project Part-II' }],
    timetable: [
      { exam_date: '2026-04-17', centre_id: 'C1', subject_code: 'DSC-C-BCA-363P', panel: 1, students: 20 },
      { exam_date: '2026-04-17', centre_id: 'C1', subject_code: 'DSC-C-BCA-363P', panel: 2, students: 25 },
      { exam_date: '2026-04-18', centre_id: 'C2', subject_code: 'DSC-C-BCA-363P', panel: 1, students: 30 },
    ],
    assignments: [
      { faculty_id: 'parth', exam_date: '2026-04-17', centre_id: 'C1', subject_code: 'DSC-C-BCA-363P', panel: 1, status: 'active' },
      { faculty_id: 'parth', exam_date: '2026-04-18', centre_id: 'C2', subject_code: 'DSC-C-BCA-363P', panel: 1, status: 'active' },
    ],
  };

  it('gives each duty its panel and the students of that panel only', () => {
    const rows = dutyRowsByFaculty(src).get('parth')!;
    expect(rows.map((r) => [r.date, r.centreCode, r.panel, r.students])).toEqual([
      ['2026-04-17', 'ASIABCA', 1, 20],
      ['2026-04-18', 'LCCA', 1, 30],
    ]);
    expect(isPanelLetter(rows)).toBe(true);
  });

  it('notices when a letter has another panel than the duty', () => {
    const rows = dutyRowsByFaculty(src).get('parth')!;
    expect(dutiesMatch(rows, rows)).toBe(true);
    expect(dutiesMatch(rows.map((r, i) => (i ? r : { ...r, panel: 2 })), rows)).toBe(false);
  });

  it('keeps the subject table when a letter mixes panel and PC duties', () => {
    expect(isPanelLetter([{ panel: 1 }, {}])).toBe(false);
    expect(isPanelLetter([])).toBe(false);
  });
});

describe('hand-made panel allocation (Excel)', () => {
  const ctx = {
    slots: [1, 2].map((panel) => ({ date: '2026-12-09', centreId: 'LCCA', subjectCode: ML, variant: '', panel })),
    colleges: [{ id: 'LCCA', code: 'LCCA' }, { id: 'PDPICA', code: 'PDPICA' }],
    faculty: [{ id: 'vidhi', name: 'Vidhi Bhatt', college_data_id: 'LCCA' }, { id: 'kajal', name: 'Kajal Pandya', college_data_id: 'PDPICA' }],
    subjects: [{ code: ML, name: 'Machine Learning System Design and Implementation' }],
  };
  const HEAD = ['Date', 'Centre', 'Subject Code', 'Batches', 'Examiner 1', 'Examiner 1 Level', 'Examiner 1 College'];

  it('reads the panel from the Batches column, as in the Sem 7 sheet', () => {
    const r = parseManualAllocation([{ name: 'Centre-wise Duties', rows: [
      HEAD,
      ['09-Dec-26', 'LCCA', ML, 'Panel 1 - Morning: 1-18; Afternoon: 91-108', 'Vidhi Bhatt', 'Senior', 'LCCA'],
      ['09-Dec-26', 'LCCA', ML, 'Panel 2 - Morning: 19-36; Afternoon: 109-126', 'Kajal Pandya', 'Senior', 'PDPICA'],
    ] }], ctx);
    expect(r.problems).toEqual([]);
    expect(r.duties.map((d) => [d.facultyId, d.panel])).toEqual([['vidhi', 1], ['kajal', 2]]);
  });

  it('asks for the panel when the row does not say', () => {
    const r = parseManualAllocation([{ name: 'Centre-wise Duties', rows: [
      HEAD,
      ['09-Dec-26', 'LCCA', ML, '', 'Vidhi Bhatt', 'Senior', 'LCCA'],
    ] }], ctx);
    expect(r.duties).toEqual([]);
    expect(r.problems[0]).toMatch(/panel-wise; write the panel/);
  });
});
