// Reads an allocation made or edited by hand in Excel (the "Centre-wise
// Duties" format: one row per practical at a centre on a day, with
// Examiner 1 / Examiner 1 Level / Examiner 1 College, Examiner 2 …).
//
// Each row is matched to a duty of the saved timetable (date + centre +
// subject, and the elective by the Subject column), each examiner to a
// faculty member by name (titles and initials ignored) and college. "NOT
// ASSIGNED" or a blank leaves the seat empty. Nothing is saved here: the
// result is shown as a preview and saved only when the chairperson says so.

import { normaliseCode, normaliseHeader, subjectKey, variantKey } from './codes';
import { matchElective } from './electives';
import { collegeKey, cleanCollegeCode, parseNameCell, personKey } from './names';
import { parseExamDate } from './timetableImport';
import { panelInBatch } from './allocate';

export interface ManualSlot {
  date: string;
  centreId: string;
  subjectCode: string;
  variant: string;
  /** Panel number of a panel-wise practical; missing otherwise. */
  panel?: number;
}

export interface ManualContext {
  /** Duty slots of the saved timetable. */
  slots: readonly ManualSlot[];
  /** Colleges of the exam; `aliases` are other codes it goes by (CCCA for AAKMS). */
  colleges: readonly { id: string; code: string; raw_name?: string | null; full_name?: string | null; aliases?: readonly string[] }[];
  faculty: readonly { id: string; name: string; college_data_id: string }[];
  /** Subjects of the exam: an elective is code + variant with its name. */
  subjects: readonly { code: string; variant?: string | null; name: string }[];
}

export interface ManualDuty extends ManualSlot {
  facultyId: string;
  seatRole: 'senior' | 'junior';
}

/** Prefix of a faculty id that does not exist yet (see ManualImport.newFaculty). */
export const NEW_FACULTY = 'new:';

/**
 * An examiner of the sheet who is not in the college data, from a college
 * of this exam: added to that college, with the subjects they were given,
 * when the allocation is saved (faculty crunch: picked from outside the form).
 */
export interface PendingFaculty {
  /** Stands in for the faculty id in `duties` until saved ("new:0"). */
  ref: string;
  /** Name as written in the sheet (title included). */
  name: string;
  collegeId: string;
  /** Subject keys of their duties in the sheet. */
  subjects: string[];
  /** Written as Senior in the sheet. */
  isSenior: boolean;
}

export interface ManualImport {
  duties: ManualDuty[];
  /** Examiners to add to the college data on save. */
  newFaculty: PendingFaculty[];
  /** Rows of the sheet that became duties (or empty seats) in the timetable. */
  rowsMatched: number;
  /** Seats left empty on purpose ("NOT ASSIGNED" or blank name with a level). */
  emptySeats: number;
  /** Lines for the chairperson: what could not be read, and why. */
  problems: string[];
  /** Notes that need no action (e.g. other sheets not imported). */
  notes: string[];
}

const NOT_ASSIGNED = /^not\s*assigned$/i;

/** Index of each header (cleaned, lower case). */
function headerMap(row: readonly unknown[]): Map<string, number> {
  const m = new Map<string, number>();
  row.forEach((h, i) => {
    const k = normaliseHeader(h).toLowerCase();
    if (k && !m.has(k)) m.set(k, i);
  });
  return m;
}

/** The sheet with the duties: "Centre-wise Duties", else the first sheet that has "Examiner 1". */
export function findDutySheet(sheets: readonly { name: string; rows: unknown[][] }[]) {
  return sheets.find((s) => /centre.?wise/i.test(s.name))
    ?? sheets.find((s) => s.rows.length && headerMap(s.rows[0]).has('examiner 1'));
}

export function parseManualAllocation(sheets: readonly { name: string; rows: unknown[][] }[], ctx: ManualContext): ManualImport {
  const out: ManualImport = { duties: [], newFaculty: [], rowsMatched: 0, emptySeats: 0, problems: [], notes: [] };
  const sheet = findDutySheet(sheets);
  if (!sheet || sheet.rows.length < 2) {
    out.problems.push('No "Centre-wise Duties" sheet with duties found. Keep the sheet name and the column headings (Date, Centre, Subject Code, Examiner 1, Examiner 1 Level, Examiner 1 College, …).');
    return out;
  }
  for (const s of sheets) {
    if (s === sheet || !/cancel/i.test(s.name)) continue;
    const real = s.rows.slice(1).filter((r) => r.some((c) => normaliseHeader(c) && !/nothing to show/i.test(normaliseHeader(c))));
    if (real.length) out.notes.push(`Sheet "${s.name}" has ${real.length} row(s); cancellations are not read from Excel. Cancel those duties in the app (pencil on the duty) so they are recorded.`);
  }

  const h = headerMap(sheet.rows[0]);
  const col = (...names: string[]) => names.map((n) => h.get(n)).find((i) => i !== undefined) ?? -1;
  const iDate = col('date');
  const iCentre = col('centre', 'center');
  const iCentreCollege = col('centre college', 'center college');
  const iCode = col('subject code', 'code');
  const iSubject = col('subject', 'subject name');
  // Panel-wise practicals: "Panel 1 - Morning: 1-18" in a Batches column, or a Panel column.
  const iPanel = col('panel', 'batches', 'batch');
  const examinerCols: { name: number; level: number; college: number; n: number }[] = [];
  for (let n = 1; n <= 12; n++) {
    const name = col(`examiner ${n}`);
    if (name < 0) break;
    examinerCols.push({ n, name, level: col(`examiner ${n} level`), college: col(`examiner ${n} college`) });
  }
  const missing = [iDate < 0 && 'Date', iCentre < 0 && 'Centre', iCode < 0 && iSubject < 0 && 'Subject Code', !examinerCols.length && 'Examiner 1'].filter(Boolean);
  if (missing.length) {
    out.problems.push(`Sheet "${sheet.name}" is missing column(s): ${missing.join(', ')}.`);
    return out;
  }

  // Centres: by code, other codes, or name.
  const centreKeys = new Map<string, string[]>();
  for (const c of ctx.colleges) {
    for (const k of [c.code, ...(c.aliases ?? []), c.raw_name ?? '', c.full_name ?? ''].map((x) => collegeKey(cleanCollegeCode(x))).filter(Boolean)) {
      centreKeys.set(k, [...new Set([...(centreKeys.get(k) ?? []), c.id])]);
    }
  }
  const collegeIds = (text: unknown) => centreKeys.get(collegeKey(cleanCollegeCode(text))) ?? [];

  // Faculty by person key (titles, case, initials and word order ignored).
  const byPerson = new Map<string, { id: string; college: string }[]>();
  for (const f of ctx.faculty) {
    const k = personKey(f.name);
    byPerson.set(k, [...(byPerson.get(k) ?? []), { id: f.id, college: f.college_data_id }]);
  }

  sheet.rows.slice(1).forEach((row, i) => {
    const line = `Row ${i + 2}`;
    const cell = (j: number) => (j >= 0 ? row[j] : null);
    if (examinerCols.every((e) => !normaliseHeader(cell(e.name))) && !normaliseHeader(cell(iCentre))) return;

    const date = parseExamDate(cell(iDate));
    const centreText = normaliseHeader(cell(iCentre));
    const code = normaliseCode(cell(iCode) ?? '');
    const subjectText = normaliseHeader(cell(iSubject));
    if (!date) return void out.problems.push(`${line}: date "${normaliseHeader(cell(iDate))}" not understood, row skipped.`);
    // The centre code, else the "Centre College" name next to it.
    const centres = collegeIds(centreText).length ? collegeIds(centreText) : collegeIds(cell(iCentreCollege));
    if (!centres.length) return void out.problems.push(`${line}: centre "${centreText}" is not a college of this exam, row skipped.`);

    // The timetable duty for this row; the Subject column picks the elective.
    let candidates = ctx.slots.filter((s) => s.date === date && centres.includes(s.centreId) && (!code || s.subjectCode === code));
    if (candidates.some((s) => s.panel)) {
      const panelText = normaliseHeader(cell(iPanel));
      const panel = panelInBatch(panelText) ?? (Number(panelText.match(/^\d+$/)?.[0]) || null);
      if (!panel) {
        return void out.problems.push(`${line}: ${date} · ${centreText} · ${code || subjectText} is panel-wise; write the panel in a Panel or Batches column (e.g. "Panel 2"), row skipped.`);
      }
      candidates = candidates.filter((s) => s.panel === panel);
      if (!candidates.length) {
        return void out.problems.push(`${line}: ${date} · ${centreText} · ${code || subjectText}: panel ${panel} is not in the saved timetable, row skipped.`);
      }
    }
    let slot: ManualSlot | undefined;
    if (candidates.length === 1) {
      slot = candidates[0];
      // The sheet names another elective of this code than the timetable has here
      // (e.g. Graphics, while the saved timetable made every DCMBCA batch Tableau).
      const electives = ctx.subjects
        .filter((x) => x.code === slot.subjectCode && x.variant)
        .map((x) => ({ variant: x.variant as string, name: x.name }));
      const said = electives.length > 1 ? matchElective(subjectText, electives) : null;
      if (said && said !== slot.variant) {
        const has = electives.find((o) => o.variant === slot!.variant)?.name ?? (slot.variant || slot.subjectCode);
        const wants = electives.find((o) => o.variant === said)?.name ?? said;
        return void out.problems.push(
          `${line}: ${date} · ${centreText}: the sheet says ${wants}, but the saved timetable has only ${has} there. `
          + `In Import, upload the timetable again and set that batch to ${wants} under "Elective batches", then upload this file again. Row skipped.`,
        );
      }
    }
    else if (candidates.length > 1) {
      const options = [...new Set(candidates.map((s) => s.variant))].map((v) => ({
        variant: v,
        name: ctx.subjects.find((x) => x.code === candidates[0].subjectCode && (x.variant ?? '') === v)?.name ?? v,
      }));
      const v = matchElective(subjectText, options.filter((o) => o.variant)) ?? (options.some((o) => !o.variant) && !variantKey(subjectText) ? '' : null);
      slot = v === null ? undefined : candidates.find((s) => s.variant === v);
      if (!slot) {
        return void out.problems.push(`${line}: ${date} · ${centreText} · ${code || subjectText}: the Subject column ("${subjectText}") does not say which elective (${options.map((o) => o.name).join(' / ')}), row skipped.`);
      }
    }
    if (!slot) return void out.problems.push(`${line}: ${date} · ${centreText} · ${code || subjectText} is not in the saved timetable, row skipped.`);
    out.rowsMatched += 1;

    for (const e of examinerCols) {
      const raw = normaliseHeader(cell(e.name));
      const levelText = normaliseHeader(cell(e.level));
      const seatRole = /sen/i.test(levelText) ? 'senior' : 'junior';
      if (!raw || NOT_ASSIGNED.test(raw)) {
        if (raw || levelText) out.emptySeats += 1;
        continue;
      }
      const person = parseNameCell(raw).names[0];
      const matches = person ? byPerson.get(personKey(person.name)) ?? [] : [];
      const collegeText = normaliseHeader(cell(e.college));
      const ofCollege = collegeText ? collegeIds(collegeText) : [];
      const pick = ofCollege.length ? matches.filter((m) => ofCollege.includes(m.college)) : matches;
      let chosen: { id: string; college: string } | null = null;
      if (pick.length === 1) chosen = pick[0];
      else if (pick.length === 0 && matches.length === 1) {
        // The only person with this name, listed by another college than the sheet says.
        chosen = matches[0];
        const listed = ctx.colleges.find((c) => c.id === chosen!.college)?.code ?? '?';
        out.notes.push(`${line}: "${raw}" is taken as the ${listed} faculty member (the sheet says ${collegeText || 'no college'}).`);
      }
      if (!chosen && matches.length === 0 && person && ofCollege.length === 1) {
        // Not in the college data: add to that college for this subject on save.
        const subject = subjectKey(slot.subjectCode, slot.variant);
        let pending = out.newFaculty.find((p) => p.collegeId === ofCollege[0] && personKey(parseNameCell(p.name).names[0]?.name ?? '') === personKey(person.name));
        if (!pending) {
          pending = { ref: `${NEW_FACULTY}${out.newFaculty.length}`, name: raw, collegeId: ofCollege[0], subjects: [], isSenior: false };
          out.newFaculty.push(pending);
          if (!person.name.includes(' ')) out.notes.push(`${line}: "${raw}" has only one word; it is added as written. Write the full name in the sheet (or edit it in the Faculty tab) before letters are made.`);
        }
        if (!pending.subjects.includes(subject)) pending.subjects.push(subject);
        if (seatRole === 'senior') pending.isSenior = true;
        chosen = { id: pending.ref, college: ofCollege[0] };
      }
      if (!chosen) {
        out.problems.push(
          matches.length === 0
            ? `${line}: Examiner ${e.n} "${raw}" is not in the faculty list and ${collegeText ? `college "${collegeText}" is not a college of this exam` : 'has no college in the sheet'}, so they cannot be added. Seat left empty.`
            : `${line}: Examiner ${e.n} "${raw}" matches ${matches.length} faculty; add the college in "Examiner ${e.n} College". Seat left empty.`,
        );
        continue;
      }
      if (out.duties.some((d) => d.facultyId === chosen.id && d.date === slot!.date && d.centreId === slot!.centreId && d.subjectCode === slot!.subjectCode && d.variant === slot!.variant && (d.panel ?? 0) === (slot!.panel ?? 0))) {
        out.problems.push(`${line}: "${raw}" is listed twice on the same duty, kept once.`);
        continue;
      }
      out.duties.push({ ...slot, facultyId: chosen.id, seatRole });
    }
  });

  if (!out.rowsMatched && !out.problems.length) out.problems.push(`No duties found in sheet "${sheet.name}".`);
  return out;
}
