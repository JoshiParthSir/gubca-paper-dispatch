// Duty table: the active duties, one row per practical at a centre on a
// day, with its examiners. Shared by the PDF and Excel exports.

import { collegeName, subjectNameOf, type DutySource } from './letter';

export interface DutyTableExaminer {
  role: 'senior' | 'junior';
  name: string;
  collegeCode: string;
}

export interface DutyTableRow {
  date: string;
  centreCode: string;
  centreName: string;
  subjectCode: string;
  /** Elective ("" for an ordinary subject). */
  subjectVariant: string;
  subject: string;
  /** Panel number of a panel-wise practical; 0 otherwise. */
  panel: number;
  students: number;
  batches: number;
  examiners: DutyTableExaminer[];
  /**
   * Filled in automatically, e.g. "Prof. Punam Shah takes both DCMBCA
   * practicals (Data Analytics Using Tableau + Graphics and Animation)".
   */
  remarks: string[];
}

export interface DutyTableSource extends DutySource {
  assignments: readonly (DutySource['assignments'][number] & { seat_role: string })[];
  faculty: readonly { id: string; title: string; name: string; college_data_id: string }[];
}

export function dutyTableRows(src: DutyTableSource): DutyTableRow[] {
  const college = new Map(src.colleges.map((c) => [c.id, c]));
  const faculty = new Map(src.faculty.map((f) => [f.id, f]));
  const rows = new Map<string, DutyTableRow>();
  const keyOf = (date: string, centre: string, code: string, variant?: string | null, panel?: number | null) =>
    `${date}|${centre}|${code}|${variant ?? ''}${panel ? `|P${panel}` : ''}`;

  for (const t of src.timetable) {
    const k = keyOf(t.exam_date, t.centre_id, t.subject_code, t.subject_variant, t.panel);
    const c = college.get(t.centre_id);
    const r = rows.get(k) ?? {
      date: t.exam_date,
      centreCode: c?.code ?? '',
      centreName: collegeName(c),
      subjectCode: t.subject_code,
      subjectVariant: t.subject_variant ?? '',
      subject: subjectNameOf(src.subjects, t.subject_code, t.subject_variant),
      panel: t.panel ?? 0,
      students: 0,
      batches: 0,
      examiners: [],
      remarks: [],
    };
    r.students += t.students ?? 0;
    r.batches += 1;
    rows.set(k, r);
  }

  for (const a of src.assignments) {
    if (a.status !== 'active') continue;
    const k = keyOf(a.exam_date, a.centre_id, a.subject_code, a.subject_variant, a.panel);
    let r = rows.get(k);
    if (!r) {
      // A duty without a timetable row (should not happen, but never hide it).
      const c = college.get(a.centre_id);
      r = {
        date: a.exam_date,
        centreCode: c?.code ?? '',
        centreName: collegeName(c),
        subjectCode: a.subject_code,
        subjectVariant: a.subject_variant ?? '',
        subject: subjectNameOf(src.subjects, a.subject_code, a.subject_variant),
        panel: a.panel ?? 0,
        students: 0,
        batches: 0,
        examiners: [],
        remarks: [],
      };
      rows.set(k, r);
    }
    const f = faculty.get(a.faculty_id);
    r.examiners.push({
      role: a.seat_role === 'senior' ? 'senior' : 'junior',
      name: f ? `${f.title} ${f.name}` : 'Unknown',
      collegeCode: f ? college.get(f.college_data_id)?.code ?? '' : '',
    });
  }

  for (const r of rows.values()) {
    r.examiners.sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'senior' ? -1 : 1));
  }
  const out = [...rows.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.centreCode.localeCompare(b.centreCode) || a.subjectCode.localeCompare(b.subjectCode)
      || a.subjectVariant.localeCompare(b.subjectVariant) || a.panel - b.panel,
  );
  addSameDayRemarks(out);
  return out;
}

/**
 * "Prof. Punam Shah takes both DCMBCA practicals (Tableau + Graphics)":
 * an examiner on two or more rows of one centre on one day.
 */
export function addSameDayRemarks(rows: DutyTableRow[]) {
  const groups = new Map<string, DutyTableRow[]>();
  for (const r of rows) {
    if (r.panel) continue; // one panel a day: nothing to remark
    const k = `${r.date}|${r.centreCode}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const names = [...new Set(group.flatMap((r) => r.examiners.map((e) => e.name)))];
    for (const name of names) {
      const mine = group.filter((r) => r.examiners.some((e) => e.name === name));
      if (mine.length < 2) continue;
      const word = mine.length === 2 ? 'both' : `all ${mine.length}`;
      const text = `${name} takes ${word} ${mine[0].centreCode} practicals (${mine.map((r) => r.subject).join(' + ')})`;
      for (const r of mine) if (!r.remarks.includes(text)) r.remarks.push(text);
    }
  }
}
