import { describe, expect, it } from 'vitest';
import { variantKey } from './codes';
import { parseManualAllocation, type ManualContext } from './manualImport';

const CODE = 'IDC-BCA-234P';
const JAVA = 'DSC-C-BCA-233P';
const TABLEAU = variantKey('Data Analytics Using Tableau');
const GRAPHICS = variantKey('Graphics and Animation');

const ctx: ManualContext = {
  slots: [
    { date: '2026-12-07', centreId: 'dcm', subjectCode: CODE, variant: TABLEAU },
    { date: '2026-12-07', centreId: 'dcm', subjectCode: CODE, variant: GRAPHICS },
    { date: '2026-12-07', centreId: 'kdp', subjectCode: JAVA, variant: '' },
  ],
  colleges: [
    { id: 'dcm', code: 'Desai Chandulal Manilal Arts & Commerce College of BCA', raw_name: 'Desai Chandulal Manilal Arts & Commerce College of BCA' },
    { id: 'ucca', code: 'UCCA', aliases: ['KDPBCA'] },
    { id: 'kdp', code: 'KDPBCA' },
    { id: 'lj', code: 'LJCCA' },
    { id: 'bh', code: "Bhavan's Sheth R A College of Science", raw_name: "Bhavan's Sheth R A College of Science (BCA)" },
    { id: 'govt', code: 'GOVTBCA' },
  ],
  faculty: [
    { id: 'punam', name: 'Punam Shah', college_data_id: 'lj' },
    { id: 'maulik', name: 'Maulik Patel', college_data_id: 'bh' },
    { id: 'shraddha', name: 'Shraddha Patel', college_data_id: 'ucca' },
    { id: 'jatin1', name: 'Jatin Modi', college_data_id: 'govt' },
    { id: 'jatin2', name: 'Jatin Modi', college_data_id: 'lj' },
  ],
  subjects: [
    { code: CODE, variant: TABLEAU, name: 'Data Analytics Using Tableau' },
    { code: CODE, variant: GRAPHICS, name: 'Graphics and Animation' },
    { code: JAVA, variant: '', name: 'Object Oriented Concepts Using Java Practical' },
  ],
};

// Columns as in the "Centre-wise Duties" sheet of the hand-made allocation.
const HEAD = ['Sr', 'Date', 'Day', 'Centre', 'Centre College', 'Subject Code', 'Subject', 'Batches', 'Students', 'PCs', 'Examiners Required', 'Remarks',
  'Examiner 1', 'Examiner 1 Level', 'Examiner 1 College', 'Examiner 2', 'Examiner 2 Level', 'Examiner 2 College'];
const row = (centre: string, centreCollege: string, code: string, subject: string, e1: string[], e2: string[] = ['', '', '']) =>
  [1, '07-Dec-26', 'Monday', centre, centreCollege, code, subject, '', '', '', 2, '', ...e1, ...e2];

describe('parseManualAllocation', () => {
  it('reads the Sem 3 hand allocation: electives by the Subject column, one examiner for both DCMBCA batches', () => {
    const r = parseManualAllocation([{
      name: 'Centre-wise Duties',
      rows: [
        HEAD,
        row('DCMBCA', 'Desai Chandulal Manilal Arts & Commerce College of BCA(Viramgam)', CODE, 'Data Analytics Using Tableau', ['Prof. Punam Shah', 'Senior', 'LJCCA']),
        row('DCMBCA', 'Desai Chandulal Manilal Arts & Commerce College of BCA(Viramgam)', CODE, 'Graphics and Animation', ['Prof. Punam Shah', 'Senior', 'LJCCA']),
        row('KDPBCA', 'UCCA', JAVA, 'Object Oriented Concepts Using Java Practical',
          ['Mr. Maulik Patel', 'Senior', "Bhavan's Sheth R A College of Science (BCA)"], ['Prof. Shraddha Patel', 'Junior', 'UCCA']),
      ],
    }], ctx);
    expect(r.problems).toEqual([]);
    expect(r.rowsMatched).toBe(3);
    expect(r.duties.map((d) => [d.centreId, d.variant, d.facultyId, d.seatRole])).toEqual([
      ['dcm', TABLEAU, 'punam', 'senior'],
      ['dcm', GRAPHICS, 'punam', 'senior'],
      ['kdp', '', 'maulik', 'senior'],
      ['kdp', '', 'shraddha', 'junior'],
    ]);
  });

  it('leaves NOT ASSIGNED seats empty and reports names it cannot place', () => {
    const r = parseManualAllocation([{
      name: 'Centre-wise Duties',
      rows: [
        HEAD,
        row('KDPBCA', 'UCCA', JAVA, '', ['NOT ASSIGNED', 'Senior', ''], ['Someone New', 'Junior', 'XYZ College']),
        row('KDPBCA', 'UCCA', JAVA, '', ['Jatin Modi', 'Senior', '']),
      ],
    }], ctx);
    expect(r.duties).toEqual([]);
    expect(r.emptySeats).toBe(1);
    expect(r.problems).toEqual([
      'Row 2: Examiner 2 "Someone New" is not in the faculty list and college "XYZ College" is not a college of this exam, so they cannot be added. Seat left empty.',
      'Row 3: Examiner 1 "Jatin Modi" matches 2 faculty; add the college in "Examiner 1 College". Seat left empty.',
    ]);
  });

  it('adds examiners who are not in the college data to their college, with the subjects they were given', () => {
    const r = parseManualAllocation([{
      name: 'Centre-wise Duties',
      rows: [
        HEAD,
        row('DCMBCA', 'Desai Chandulal Manilal Arts & Commerce College of BCA', CODE, 'Graphics and Animation', ['Parth D. Joshi', 'Senior', 'LJCCA']),
        row('KDPBCA', 'UCCA', JAVA, '', ['Prof. Parth Joshi', 'Junior', 'LJCCA'], ['Dixita', 'Junior', 'UCCA']),
      ],
    }], ctx);
    expect(r.problems).toEqual([]);
    // One new person per college, even when written two ways.
    expect(r.newFaculty).toEqual([
      { ref: 'new:0', name: 'Parth D. Joshi', collegeId: 'lj', subjects: [`${CODE}#${GRAPHICS}`, JAVA], isSenior: true },
      { ref: 'new:1', name: 'Dixita', collegeId: 'ucca', subjects: [JAVA], isSenior: false },
    ]);
    expect(r.duties.map((d) => [d.subjectCode, d.facultyId, d.seatRole])).toEqual([
      [CODE, 'new:0', 'senior'],
      [JAVA, 'new:0', 'junior'],
      [JAVA, 'new:1', 'junior'],
    ]);
    expect(r.notes).toEqual(['Row 3: "Dixita" has only one word; it is added as written. Write the full name in the sheet (or edit it in the Faculty tab) before letters are made.']);
  });

  it('asks for the elective when the Subject column does not say', () => {
    const r = parseManualAllocation([{ name: 'Centre-wise Duties', rows: [HEAD, row('DCMBCA', 'Desai Chandulal Manilal Arts & Commerce College of BCA', CODE, '', ['Punam Shah', 'Senior', 'LJCCA'])] }], ctx);
    expect(r.duties).toEqual([]);
    expect(r.problems[0]).toMatch(/does not say which elective \(Data Analytics Using Tableau \/ Graphics and Animation\)/);
  });

  it('skips duties that are not in the timetable and notes cancellation sheets', () => {
    const r = parseManualAllocation([
      { name: 'Centre-wise Duties', rows: [HEAD, row('LJCCA', '', JAVA, '', ['Punam Shah', 'Senior', 'LJCCA'])] },
      { name: 'Cancelled Duties', rows: [['Note'], ['Nothing to show']] },
      { name: 'Examiner Cancellations', rows: [['Date', 'Centre'], ['07-Dec-26', 'LJCCA']] },
    ], ctx);
    expect(r.problems).toEqual(['Row 2: 2026-12-07 · LJCCA · DSC-C-BCA-233P is not in the saved timetable, row skipped.']);
    expect(r.notes).toEqual(['Sheet "Examiner Cancellations" has 1 row(s); cancellations are not read from Excel. Cancel those duties in the app (pencil on the duty) so they are recorded.']);
  });

  it('does not merge a Graphics row into the only (Tableau) duty the timetable has', () => {
    const onlyTableau = { ...ctx, slots: ctx.slots.filter((x) => x.variant !== GRAPHICS) };
    const r = parseManualAllocation([{
      name: 'Centre-wise Duties',
      rows: [
        HEAD,
        row('DCMBCA', 'Desai Chandulal Manilal Arts & Commerce College of BCA', CODE, 'Data Analytics Using Tableau', ['Prof. Punam Shah', 'Senior', 'LJCCA']),
        row('DCMBCA', 'Desai Chandulal Manilal Arts & Commerce College of BCA', CODE, 'Graphics and Animation', ['Prof. Punam Shah', 'Senior', 'LJCCA']),
      ],
    }], onlyTableau);
    expect(r.duties.map((d) => d.variant)).toEqual([TABLEAU]);
    expect(r.problems).toEqual([
      'Row 3: 2026-12-07 · DCMBCA: the sheet says Graphics and Animation, but the saved timetable has only Data Analytics Using Tableau there. '
      + 'In Import, upload the timetable again and set that batch to Graphics and Animation under "Elective batches", then upload this file again. Row skipped.',
    ]);
  });

  it('explains a file without the duty sheet', () => {
    expect(parseManualAllocation([{ name: 'Sheet1', rows: [['a', 'b']] }], ctx).problems[0]).toMatch(/No "Centre-wise Duties" sheet/);
  });
});
