import { useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { FileSpreadsheet, Loader2, Pencil, Play, Plus, Save, Shuffle } from 'lucide-react';
import { allocate, buildSlots, checkDuty, personIndex, seatsForSlot, slotKey, slotSubject, type AllocationResult, type Duty, type UnfilledSeat } from '@/lib/duty/allocate';
import { NEW_FACULTY, parseManualAllocation, type ManualImport, type PendingFaculty } from '@/lib/duty/manualImport';
import { parseNameCell } from '@/lib/duty/names';
import { readWorkbookRows } from '@/lib/duty/readSheet';
import { samePersonKey } from '@/lib/duty/names';
import { facultyTier } from '@/lib/duty/pools';
import { addFacultyManually, addFacultySubjects, otherCodesOf, saveAllocation, saveRules, type DutyAssignment, type DutyFaculty, type DutySession, type SessionRules } from '@/lib/duty/store';
import { DutyChangeDialog, type SeatTarget } from './DutyChangeDialog';
import { useLetterBuilder } from './useLetterBuilder';
import { Checkbox } from '@/components/ui/checkbox';
import { RankBadge, Stat, TierBadge } from './shared';
import { fmtDate, shortCode, subjectName, useLookups, type TabProps } from './lookups';

/** A faculty member from an uploaded sheet who is added to the college data on save, shown like a saved one. */
function pendingAsFaculty(p: PendingFaculty, sessionId: string): DutyFaculty {
  const n = parseNameCell(p.name).names[0];
  return {
    id: p.ref,
    session_id: sessionId,
    college_data_id: p.collegeId,
    name: n?.name ?? p.name,
    name_key: n?.key ?? p.name.toLowerCase(),
    title: n?.title ?? 'Prof.',
    is_senior: p.isSenior,
    is_visiting: n?.isVisiting ?? false,
    is_available: true,
    subject_codes: p.subjects,
    phone: null,
    email: null,
  };
}

/** "Senior seat" / "Junior seat"; on a panel "Examiner 1" (the senior) and "Examiner 2". */
const seatName = (role: string, panel?: number) =>
  panel ? (role === 'senior' ? 'Examiner 1' : 'Examiner 2') : role === 'senior' ? 'Senior seat' : 'Junior seat';

export function AllocateTab({ sessionId, data, reload, onError, rules, published, session, onRulesChanged }: TabProps & {
  rules: SessionRules;
  published: boolean;
  session: DutySession;
  /** Reload the exam's rules (subjects added by hand are kept there). */
  onRulesChanged?: () => Promise<void>;
}) {
  const { toast } = useToast();
  // Hand changes to duties update the letters too.
  const letters = useLetterBuilder(session, data, onError);
  const { college, faculty: savedFaculty, subject, practicalCodes } = useLookups(data);
  const [result, setResult] = useState<AllocationResult | null>(null);
  /** Set when the preview comes from an uploaded Excel instead of a run. */
  const [imported, setImported] = useState<(ManualImport & {
    ruleProblems: string[];
    fileName: string;
    /** Listed faculty given a duty outside their subjects: faculty id -> subject keys. */
    outside: Record<string, string[]>;
  }) | null>(null);
  /** On save, add those subjects to their subject list (faculty crunch). */
  const [addOutside, setAddOutside] = useState(true);
  const [reading, setReading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Saved faculty, plus people from an uploaded sheet who are added on save.
  const faculty = useMemo(() => {
    if (!imported?.newFaculty.length) return savedFaculty;
    const m = new Map(savedFaculty);
    for (const p of imported.newFaculty) m.set(p.ref, pendingAsFaculty(p, sessionId));
    return m;
  }, [savedFaculty, imported, sessionId]);
  const [seed, setSeed] = useState(rules.seed);
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState<SeatTarget | null>(null);

  const slots = useMemo(
    () => buildSlots(data.timetable.map((t) => ({
      date: t.exam_date, centreId: t.centre_id, subjectCode: t.subject_code, variant: t.subject_variant ?? '', batch: t.batch, students: t.students,
      panel: t.panel, seatFrom: t.seat_from, seatTo: t.seat_to,
    }))),
    [data.timetable],
  );
  const active = useMemo(() => data.assignments.filter((a) => a.status === 'active'), [data.assignments]);
  // Cancelled duties stay visible on their day, so the chairperson sees what happened.
  const cancelled = useMemo(() => data.assignments.filter((a) => a.status === 'cancelled'), [data.assignments]);
  const cancelledIn = (s: { date: string; centreId: string; subjectCode: string; variant?: string; panel?: number }) =>
    cancelled.filter((a) => slotKey({ date: a.exam_date, centreId: a.centre_id, subjectCode: a.subject_code, variant: a.subject_variant, panel: a.panel }) === slotKey(s));
  const seniors = data.faculty.filter((f) => f.is_senior && f.is_available).length;

  // Seats a set of duties leaves empty, from the timetable and the PCs.
  const missingSeats = (duties: readonly Duty[]): UnfilledSeat[] => {
    const unfilled: UnfilledSeat[] = [];
    for (const s of slots) {
      const need = seatsForSlot(s, college.get(s.centreId)?.pcs ?? null, rules);
      const here = duties.filter((d) => slotKey(d) === slotKey(s));
      for (const role of ['senior', 'junior'] as const) {
        const missing = need[role] - here.filter((d) => d.seatRole === role).length;
        for (let i = 0; i < missing; i++) unfilled.push({ date: s.date, centreId: s.centreId, subjectCode: s.subjectCode, variant: s.variant, ...(s.panel ? { panel: s.panel } : {}), seatRole: role });
      }
    }
    return unfilled;
  };

  // An allocation made or edited by hand in Excel ("Centre-wise Duties"
  // sheet): shown as a preview, saved only with "Save allocation".
  const readManual = async (file: File) => {
    setReading(true);
    try {
      const sheets = await readWorkbookRows(file);
      const parsed = parseManualAllocation(sheets, {
        slots: slots.map((x) => ({ date: x.date, centreId: x.centreId, subjectCode: x.subjectCode, variant: x.variant ?? '', ...(x.panel ? { panel: x.panel } : {}) })),
        colleges: data.colleges.map((c) => ({ id: c.id, code: c.code, raw_name: c.raw_name, full_name: c.full_name, aliases: otherCodesOf(rules, c.code) })),
        faculty: data.faculty,
        subjects: data.subjects,
      });
      const pending = new Map(parsed.newFaculty.map((p) => [p.ref, pendingAsFaculty(p, sessionId)]));
      const facultyOf = (id: string) => pending.get(id) ?? savedFaculty.get(id);
      const duties: Duty[] = parsed.duties.map((d) => ({
        ...d,
        tier: facultyTier(facultyOf(d.facultyId)?.subject_codes ?? [], slotSubject(d), practicalCodes),
        fixed: true,
      }));
      // The hard rules, checked on every duty of the file (hand choices are allowed, but shown).
      const people = personIndex([...data.faculty, ...pending.values()].map((f) => ({
        id: f.id, personKey: samePersonKey(f.name, f.id), collegeId: f.college_data_id,
        isSenior: f.is_senior, isVisiting: f.is_visiting, isAvailable: f.is_available, subjectCodes: f.subject_codes,
      })));
      const batchesOf = new Map(slots.map((x) => [slotKey(x), x.batchLabels ?? []]));
      const ruleProblems: string[] = [];
      const outside: Record<string, string[]> = {};
      duties.forEach((d, i) => {
        const f = facultyOf(d.facultyId);
        if (!f) return;
        const others = duties
          .filter((_, j) => j < i)
          .map((o) => ({ date: o.date, facultyId: o.facultyId, centreId: o.centreId, batches: batchesOf.get(slotKey(o)) ?? [] }));
        const problems = checkDuty(
          { date: d.date, centreId: d.centreId, facultyId: d.facultyId, batches: batchesOf.get(slotKey(d)) ?? [], panel: d.panel },
          { id: f.id, collegeId: f.college_data_id, isSenior: f.is_senior, isVisiting: f.is_visiting, isAvailable: f.is_available, subjectCodes: f.subject_codes },
          others,
          rules,
          undefined,
          people,
        );
        if (d.tier !== 'subject') {
          problems.push('does not teach this practical');
          if (!d.facultyId.startsWith(NEW_FACULTY)) outside[d.facultyId] = [...new Set([...(outside[d.facultyId] ?? []), slotSubject(d)])];
        }
        if (problems.length) ruleProblems.push(`${d.date} · ${college.get(d.centreId)?.code ?? ''} · ${f.title} ${f.name}: ${problems.join(', ')}`);
      });
      const unfilled = missingSeats(duties);
      const examiners = new Set(duties.map((d) => people.person(d.facultyId)));
      const seniorPeople = new Set(data.faculty.filter((f) => f.is_senior && f.is_available).map((f) => people.person(f.id)));
      setResult({
        duties,
        unfilled,
        seniorsWithoutDuty: [],
        stats: {
          seats: duties.length + unfilled.length,
          filled: duties.length,
          examiners: examiners.size,
          seniorsUsed: [...seniorPeople].filter((x) => examiners.has(x)).length,
          seniorsTotal: seniorPeople.size,
          abovePreferred: 0,
        },
      });
      setImported({ ...parsed, ruleProblems, fileName: file.name, outside });
      setAddOutside(true);
    } catch (e) {
      onError(e);
    } finally {
      setReading(false);
    }
  };

  const run = (useSeed = seed) => {
    setImported(null);
    const blocked = new Map<string, Set<string>>();
    for (const b of rules.blocked) {
      if (!blocked.has(b.facultyId)) blocked.set(b.facultyId, new Set());
      blocked.get(b.facultyId)!.add(b.centreId);
    }
    setResult(allocate({
      slots,
      centres: data.colleges.map((c) => ({ id: c.id, pcs: c.pcs })),
      faculty: data.faculty.map((f) => ({
        id: f.id,
        personKey: samePersonKey(f.name, f.id),
        collegeId: f.college_data_id,
        isSenior: f.is_senior,
        isVisiting: f.is_visiting,
        isAvailable: f.is_available,
        subjectCodes: f.subject_codes,
      })),
      rules: { ...rules, seed: useSeed },
      practicalCodes,
      blocked,
    }));
  };

  const save = async () => {
    if (!result) return;
    const short = imported?.newFaculty.filter((p) => (parseNameCell(p.name).names[0]?.name ?? '').split(' ').length < 2) ?? [];
    if (short.length && !confirm(`${short.map((p) => `"${p.name}"`).join(', ')}: only one word. Add with this name anyway? (You can rename in the Faculty tab later.)`)) return;
    const letters = data.letters.length;
    const warn = [
      active.length && `This replaces the ${active.length} saved duties with the new allocation.`,
      letters && `${letters} letter(s) already exist. They are not rebuilt and will show "Check duties" where the duties differ.`,
    ].filter(Boolean);
    if (warn.length && !confirm(`${warn.join(' ')} Continue?`)) return;
    setSaving(true);
    try {
      // People from the uploaded sheet who are not in the college data are
      // added to their college with the subjects they were given, first.
      let duties = result.duties;
      if (imported?.newFaculty.length) {
        const ids = new Map<string, string>();
        for (const p of imported.newFaculty) {
          ids.set(p.ref, await addFacultyManually(sessionId, { collegeId: p.collegeId, name: p.name, subjects: p.subjects, isSenior: p.isSenior }));
        }
        duties = duties.map((d) => (d.facultyId.startsWith(NEW_FACULTY) ? { ...d, facultyId: ids.get(d.facultyId)! } : d));
      }
      // Listed faculty given a duty outside their subjects: add those subjects too, if chosen.
      if (imported && addOutside) {
        for (const [id, keys] of Object.entries(imported.outside)) {
          const f = savedFaculty.get(id);
          if (f) await addFacultySubjects(sessionId, f, keys);
        }
      }
      await saveAllocation(sessionId, duties);
      if (seed !== rules.seed) await saveRules(sessionId, { ...rules, seed });
      toast({ title: 'Allocation saved', description: `${result.duties.length} duties.` });
      if (imported && (imported.newFaculty.length || (addOutside && Object.keys(imported.outside).length))) await onRulesChanged?.();
      setResult(null);
      setImported(null);
      await reload();
    } catch (e) {
      onError(e);
    } finally {
      setSaving(false);
    }
  };

  // What to show: a fresh run, or else the saved duties.
  const shown: { duties: Duty[]; unfilled: UnfilledSeat[] } | null = useMemo(() => {
    if (result) return result;
    if (!active.length) return null;
    const duties: Duty[] = active.map((a) => ({
      date: a.exam_date,
      centreId: a.centre_id,
      subjectCode: a.subject_code,
      variant: a.subject_variant ?? '',
      ...(a.panel ? { panel: a.panel } : {}),
      facultyId: a.faculty_id,
      seatRole: a.seat_role as Duty['seatRole'],
      tier: facultyTier(faculty.get(a.faculty_id)?.subject_codes ?? [], slotSubject({ subjectCode: a.subject_code, variant: a.subject_variant }), practicalCodes),
      fixed: false,
    }));
    // Seats the saved allocation leaves empty.
    return { duties, unfilled: missingSeats(duties) };
    // missingSeats only reads slots, college and rules, listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, active, faculty, practicalCodes, slots, college, rules]);

  // Saved duties by slot + examiner, so a line can be changed.
  const savedRow = useMemo(() => {
    const m = new Map<string, DutyAssignment>();
    for (const a of active) {
      m.set(`${slotKey({ date: a.exam_date, centreId: a.centre_id, subjectCode: a.subject_code, variant: a.subject_variant, panel: a.panel })}|${a.faculty_id}`, a);
    }
    return m;
  }, [active]);

  // Remarks: one examiner on two or more practicals of one centre on one day.
  const remarks = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!shown) return out;
    const byDay = new Map<string, typeof slots>();
    for (const s of slots) {
      if (s.panel) continue;
      const k = `${s.date}|${s.centreId}`;
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k)!.push(s);
    }
    for (const group of byDay.values()) {
      if (group.length < 2) continue;
      const on = (s: (typeof slots)[number]) => new Set(shown.duties.filter((d) => slotKey(d) === slotKey(s)).map((d) => d.facultyId));
      const people = new Map(group.map((s) => [slotKey(s), on(s)]));
      const ids = new Set([...people.values()].flatMap((x) => [...x]));
      for (const id of ids) {
        const mine = group.filter((s) => people.get(slotKey(s))!.has(id));
        if (mine.length < 2) continue;
        const f = faculty.get(id);
        const centre = college.get(mine[0].centreId)?.code ?? '';
        const word = mine.length === 2 ? 'both' : `all ${mine.length}`;
        const text = `${f ? `${f.title} ${f.name}` : 'Unknown'} takes ${word} ${centre} practicals (${mine.map((s) => subjectName(subject, s.subjectCode, s.variant)).join(' + ')})`;
        for (const s of mine) out.set(slotKey(s), [...(out.get(slotKey(s)) ?? []), text]);
      }
    }
    return out;
  }, [shown, slots, faculty, college, subject]);
  const editable = !result;

  const byDate = useMemo(() => {
    const dates = [...new Set(slots.map((s) => s.date))].sort();
    return dates.map((date) => ({
      date,
      slots: slots
        .filter((s) => s.date === date)
        .sort((a, b) => (college.get(a.centreId)?.code ?? '').localeCompare(college.get(b.centreId)?.code ?? '')
          || a.subjectCode.localeCompare(b.subjectCode) || (a.panel ?? 0) - (b.panel ?? 0)),
    }));
  }, [slots, college]);

  if (!data.timetable.length || !data.faculty.length) {
    return <p className="text-muted-foreground">Import the college data and the timetable first.</p>;
  }

  const stats = shown && {
    seats: shown.duties.length + shown.unfilled.length,
    filled: shown.duties.length,
    examiners: new Set(shown.duties.map((d) => d.facultyId)).size,
    notTeaching: shown.duties.filter((d) => d.tier !== 'subject').length,
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Allocate duties</CardTitle>
          <CardDescription>
            Order: senior seats to seniors, then seniors without a duty take junior seats, then juniors. Only faculty who teach the practical are allocated. Where no teacher of the subject is free, the seat stays empty: fill it by hand with anyone you choose. Panel-wise practicals get two examiners per panel (Examiner 1 a senior), whatever the PCs, and may be at the examiner's own college.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {seniors === 0 && (
            <Alert variant="destructive">
              <AlertTitle>No seniors marked</AlertTitle>
              <AlertDescription>Mark the senior faculty in the Faculty tab first, or every seat will go to juniors.</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => run()} disabled={published}>
              <Play className="mr-2 h-4 w-4" /> {active.length ? 'Run again' : 'Run allocation'}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void readManual(f);
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={published || reading}>
              {reading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-2 h-4 w-4" />}
              Upload allocation Excel
            </Button>
            {result && (
              <>
                {!imported && (
                  <Button variant="outline" onClick={() => { const s = seed + 1; setSeed(s); run(s); }}>
                    <Shuffle className="mr-2 h-4 w-4" /> Try another mix
                  </Button>
                )}
                <Button onClick={save} disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Save allocation
                </Button>
                <Button variant="ghost" onClick={() => { setResult(null); setImported(null); }}>Discard</Button>
              </>
            )}
          </div>
          {!result && (
            <p className="text-xs text-muted-foreground">
              Made the allocation by hand? Upload it as Excel with a "Centre-wise Duties" sheet (Date, Centre, Subject Code, Subject, Examiner 1, Examiner 1 Level, Examiner 1 College, Examiner 2 …). Write NOT ASSIGNED for an empty seat. For an elective code the Subject column says which elective. You see it here first; it replaces the saved duties only when you press Save allocation.
            </p>
          )}
          {result && <Badge variant="outline">Not saved yet{imported ? ` · from ${imported.fileName}` : ''}</Badge>}
          {imported && (
            <Alert variant={imported.problems.length || imported.ruleProblems.length ? 'destructive' : 'default'}>
              <AlertTitle>
                Read {imported.rowsMatched} practical(s), {imported.duties.length} examiner duties
                {imported.emptySeats ? `, ${imported.emptySeats} seat(s) marked NOT ASSIGNED` : ''}
              </AlertTitle>
              <AlertDescription className="space-y-2 [overflow-wrap:anywhere]">
                {imported.problems.length > 0 && (
                  <div>
                    <p className="font-medium">Could not be read ({imported.problems.length})</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm">{imported.problems.map((x) => <li key={x}>{x}</li>)}</ul>
                  </div>
                )}
                {imported.ruleProblems.length > 0 && (
                  <div>
                    <p className="font-medium">Rule checks ({imported.ruleProblems.length}): allowed because you chose them, but please confirm</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm">{imported.ruleProblems.map((x) => <li key={x}>{x}</li>)}</ul>
                    {Object.keys(imported.outside).length > 0 && (
                      <label className="mt-2 flex min-h-11 items-start gap-3 text-sm">
                        <Checkbox className="mt-0.5" checked={addOutside} onCheckedChange={(v) => setAddOutside(v === true)} />
                        <span>
                          Also add these subjects to their subject list on save ({Object.keys(imported.outside).length} faculty), as they were chosen for them by hand.
                          They then count as teaching it, and show as dashed "added by hand" subjects in the Faculty tab.
                        </span>
                      </label>
                    )}
                  </div>
                )}
                {imported.newFaculty.length > 0 && (
                  <div>
                    <p className="font-medium">Will be added to the college data on save ({imported.newFaculty.length})</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                      {imported.newFaculty.map((p) => {
                        const oneWord = (parseNameCell(p.name).names[0]?.name ?? '').split(' ').length < 2;
                        return (
                          <li key={p.ref} className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="sr-only" htmlFor={`pending-${p.ref}`}>Full name</label>
                              <Input
                                id={`pending-${p.ref}`}
                                value={p.name}
                                onChange={(e) => {
                                  const name = e.target.value;
                                  setImported((cur) => cur && { ...cur, newFaculty: cur.newFaculty.map((x) => (x.ref === p.ref ? { ...x, name } : x)) });
                                }}
                                className="h-9 w-full bg-background text-foreground sm:w-64"
                                aria-invalid={oneWord}
                              />
                              <span>{college.get(p.collegeId)?.code} · {p.subjects.map((k) => shortCode(k)).join(', ')}{p.isSenior ? ' · senior' : ''}</span>
                            </div>
                            {oneWord && <p className="text-xs">Only one word: type the full name (first name and surname) before saving.</p>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {imported.notes.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{imported.notes.map((x) => <li key={x}>{x}</li>)}</ul>
                )}
                {!imported.problems.length && !imported.ruleProblems.length && <p className="text-sm">Everything matched the timetable and the faculty list. Check below and press Save allocation.</p>}
              </AlertDescription>
            </Alert>
          )}
          {published && (
            <p className="text-sm text-muted-foreground">
              This exam is published. To give a duty to someone else, use the pencil on that duty: it is cancelled and given to the new examiner, and only the Cancellations tab shows it.
            </p>
          )}

          {stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Examiner seats filled" value={`${stats.filled}/${stats.seats}`} tone={stats.filled === stats.seats ? 'ok' : 'warn'} />
              <Stat label="Examiners" value={stats.examiners} />
              <Stat label="Seniors with a duty" value={result ? `${result.stats.seniorsUsed}/${result.stats.seniorsTotal}` : '–'} tone={result && result.seniorsWithoutDuty.length ? 'warn' : undefined} />
              <Stat label="Picked by hand (not teaching)" value={stats.notTeaching} />
            </div>
          )}

          {result && result.seniorsWithoutDuty.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>{result.seniorsWithoutDuty.length} senior(s) could not be given a duty</AlertTitle>
              <AlertDescription>
                {result.seniorsWithoutDuty.map((id) => faculty.get(id)?.name).join(', ')}. Usually there is no free seat outside their own college on a day they are free.
              </AlertDescription>
            </Alert>
          )}
          {shown && shown.unfilled.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>{shown.unfilled.length} seat(s) could not be filled</AlertTitle>
              <AlertDescription>
                No free faculty who teach the practical. Fill these by hand (click the empty seat): you can pick anyone, including faculty who do not teach it. Or mark more faculty available or raise the maximum duties.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {shown && byDate.map(({ date, slots: daySlots }) => (
        <Card key={date}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{fmtDate(date)}</CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0 sm:p-6 sm:pt-0">
            <div className="hidden grid-cols-[240px_1fr] gap-4 border-b px-3 pb-2 text-sm font-medium text-muted-foreground md:grid">
              <span>Centre and practical</span>
              <span>Examiners</span>
            </div>
            <div className="divide-y">
                {daySlots.map((s) => {
                  const c = college.get(s.centreId);
                  const here = shown.duties.filter((d) => slotKey(d) === slotKey(s));
                  const empty = shown.unfilled.filter((u) => slotKey(u) === slotKey(s));
                  return (
                    <div key={slotKey(s)} className="grid gap-2 py-3 md:grid-cols-[240px_1fr] md:gap-4 md:px-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 font-medium">
                          {c?.code}
                          {s.panel
                            ? <Badge variant="secondary" className="font-semibold">Panel {s.panel}</Badge>
                            : <span className="text-xs font-normal text-muted-foreground">{c?.pcs ?? '?'} PCs</span>}
                        </div>
                        <div className="text-sm [overflow-wrap:anywhere]">{subjectName(subject, s.subjectCode, s.variant)}</div>
                        <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {s.panel
                            ? `${s.students} students${s.sessions?.length ? ` · ${s.sessions.join(' · ')}` : ''}`
                            : `${s.students} students · ${s.batchLabels?.length ? `Batch ${s.batchLabels.join(', ')}` : `${s.batches} batches`}`}
                        </div>
                        {remarks.get(slotKey(s))?.map((r) => (
                          <div key={r} className="mt-1 text-xs text-amber-700 dark:text-amber-400 [overflow-wrap:anywhere]">{r}</div>
                        ))}
                      </div>
                      <div>
                        <ul className="space-y-2 md:space-y-1.5">
                          {here.map((d) => {
                            const f = faculty.get(d.facultyId);
                            return (
                              <li key={d.facultyId} className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="w-full text-xs text-muted-foreground sm:w-24">{seatName(d.seatRole, s.panel)}</span>
                                <span className="font-medium">{f ? `${f.title} ${f.name}` : 'Unknown'}</span>
                                <span className="text-muted-foreground">{f && college.get(f.college_data_id)?.code}</span>
                                {f && <RankBadge senior={f.is_senior} />}
                                {d.facultyId.startsWith(NEW_FACULTY) && <Badge variant="secondary" title="Not in the college data: added to their college with this subject when you save">New</Badge>}
                                <TierBadge tier={d.tier} />
                                {editable && savedRow.get(`${slotKey(d)}|${d.facultyId}`) && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7"
                                    aria-label="Change examiner"
                                    title="Change examiner"
                                    onClick={() => setTarget({ ...s, batches: s.batchLabels, seatRole: d.seatRole, assignment: savedRow.get(`${slotKey(d)}|${d.facultyId}`)! })}
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </li>
                            );
                          })}
                          {!result && cancelledIn(s).map((a) => {
                            const f = faculty.get(a.faculty_id);
                            const next = a.replaced_by ? data.assignments.find((x) => x.id === a.replaced_by) : undefined;
                            const nf = next ? faculty.get(next.faculty_id) : undefined;
                            return (
                              <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                                <span className="w-full text-xs sm:w-24">{seatName(a.seat_role, s.panel)}</span>
                                <span className="line-through">{f ? `${f.title} ${f.name}` : 'Unknown'}</span>
                                <span>{f && college.get(f.college_data_id)?.code}</span>
                                <Badge variant="destructive" className="font-normal">Cancelled</Badge>
                                {a.cancel_reason && <span className="text-xs">({a.cancel_reason})</span>}
                                {nf && <span className="text-xs">given to {nf.title} {nf.name}</span>}
                              </li>
                            );
                          })}
                          {empty.map((u, i) => (
                            <li key={`empty-${i}`} className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                              <span className="w-full text-xs sm:w-24">{seatName(u.seatRole, s.panel)}</span>
                              Not filled
                              {editable && (
                                <Button variant="outline" size="sm" className="h-7" onClick={() => setTarget({ ...s, batches: s.batchLabels, seatRole: u.seatRole, assignment: null })}>
                                  <Plus className="mr-1 h-3.5 w-3.5" /> Fill
                                </Button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  );
                })}
            </div>
          </CardContent>
        </Card>
      ))}

      {target && (
        <DutyChangeDialog
          sessionId={sessionId}
          target={target}
          data={data}
          rules={rules}
          published={published}
          onClose={() => setTarget(null)}
          onDone={async (message) => {
            toast({ title: message });
            setTarget(null);
            await reload();
          }}
          onError={onError}
          letters={letters}
        />
      )}
    </div>
  );
}
