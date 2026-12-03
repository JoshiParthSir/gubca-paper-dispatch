import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { parseFormResponses, type ParsedForm } from '@/lib/duty/formImport';
import { collegeAliases, type MasterCollege } from '@/lib/duty/collegeLink';
import { collegeKey } from '@/lib/duty/names';
import { downloadTimetableTemplate, readSheetRows, SHEET_ACCEPT } from '@/lib/duty/readSheet';
import { autoLinkColleges, listMasterColleges, otherCodesOf, saveCodeCorrections, saveFormImport, saveTimetable, type SessionRules } from '@/lib/duty/store';
import { matchCentres, parseTimetable, type CentreMatch, type ParsedTimetable } from '@/lib/duty/timetableImport';
import { keyCode, needsConfirm, resolveTimetableCodes, splitSubjectKey, type CodeMatch } from '@/lib/duty/codes';
import { electiveNeedsLook, suggestElectives, type ElectiveHow, type ElectiveOption } from '@/lib/duty/electives';
import { shortCode, type TabProps } from './lookups';
import { panelInBatch, rowPanel } from '@/lib/duty/allocate';
import { Switch } from '@/components/ui/switch';
import { CollegeLinksCard } from './CollegeLinksCard';
import { FormReport } from './FormReport';

const NEW_CENTRE = '__new__';
/** A timetable code with no form column: nobody is counted as teaching it. */
const NO_COLUMN = '__none__';

const ELECTIVE_HOW: Record<ElectiveHow, string> = {
  plain: '',
  named: 'From the timetable',
  centre: "Centre's own elective (check)",
  only: 'Only elective',
  none: 'Pick one',
};

const CODE_HOW: Record<CodeMatch, string> = {
  exact: 'Same code',
  saved: 'Corrected before',
  number: 'Same 3-digit number',
  check: 'Check',
  ambiguous: 'Pick one',
  none: 'Not in form',
};

/** Guesses and misses need the chairperson's eye; same code or known alias do not. */
const needsLook = (c: CentreMatch['confidence']) => c === 'check' || c === 'none';

function FilePick({ label, onFile, busy }: { label: string; onFile: (f: File) => void; busy: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={SHEET_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onFile(f);
        }}
      />
      <Button variant="outline" onClick={() => ref.current?.click()} disabled={busy}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
        {label}
      </Button>
    </>
  );
}

function Warnings({ items }: { items: { college?: string; message: string }[] }) {
  if (!items.length) return null;
  return (
    <Alert>
      <AlertTitle>Please check ({items.length})</AlertTitle>
      <AlertDescription>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {items.map((w, i) => (
            <li key={i}>{w.college ? <b>{w.college}: </b> : null}{w.message}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

interface Props extends TabProps {
  rules: SessionRules;
  /** Reload the exam after its rules (other codes) changed. */
  onRulesChanged: () => Promise<void>;
}

export function ImportTab({ sessionId, data, reload, onError, rules, onRulesChanged }: Props) {
  const { toast } = useToast();
  const [form, setForm] = useState<ParsedForm | null>(null);
  const [timetable, setTimetable] = useState<ParsedTimetable | null>(null);
  /** Centre code -> college key (or NEW_CENTRE), only for picks made by hand. */
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  /** Timetable code -> form code (or NO_COLUMN), only for picks made by hand. */
  const [pickedCodes, setPickedCodes] = useState<Map<string, string>>(new Map());
  /** Timetable row index -> elective (variant) picked by hand. */
  const [pickedElectives, setPickedElectives] = useState<Map<number, string>>(new Map());
  /** Timetable code -> panel-wise, only for switches set by hand. */
  const [pickedPanel, setPickedPanel] = useState<Map<string, boolean>>(new Map());
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<'' | 'form' | 'tt' | 'save-form' | 'save-tt'>('');
  const [master, setMaster] = useState<MasterCollege[]>([]);

  useEffect(() => {
    listMasterColleges().then(setMaster).catch(onError);
  }, [onError]);

  // Colleges to link centres to, with every code they answer to (AAKMS also
  // answers to CCCA): the saved college data plus a form file that is read
  // but not saved yet, so links can be checked before anything is saved.
  const formColleges = useMemo(() => {
    const out = new Map<string, { key: string; code: string; email: string | null; aliases: string[]; saved: boolean }>();
    for (const c of data.colleges) {
      const key = collegeKey(c.code);
      out.set(key, { key, code: c.code, email: c.email, aliases: collegeAliases(c.code, master, otherCodesOf(rules, c.code)), saved: true });
    }
    for (const c of form?.colleges ?? []) {
      const key = collegeKey(c.code);
      if (!out.has(key)) out.set(key, { key, code: c.code, email: c.email, aliases: collegeAliases(c.code, master, otherCodesOf(rules, c.code)), saved: false });
    }
    return [...out.values()];
  }, [data.colleges, form, master, rules]);

  const readForm = async (file: File) => {
    setBusy('form');
    try {
      setForm(parseFormResponses(await readSheetRows(file)));
    } catch (e) {
      onError(e);
    } finally {
      setBusy('');
    }
  };

  const readTimetable = async (file: File) => {
    setBusy('tt');
    try {
      const tt = parseTimetable(await readSheetRows(file));
      setPicked(new Map());
      setPickedCodes(new Map());
      setPickedElectives(new Map());
      setPickedPanel(new Map());
      setTimetable(tt);
      setChecked(false);
    } catch (e) {
      onError(e);
    } finally {
      setBusy('');
    }
  };

  const centreRows = useMemo(() => {
    if (!timetable) return [];
    const matches = matchCentres(
      timetable.rows.map((r) => r.centreCode),
      formColleges,
    );
    return matches.map((m) => {
      const rows = timetable.rows.filter((r) => r.centreCode === m.centreCode);
      return {
        ...m,
        link: picked.get(m.centreCode) ?? m.collegeKey ?? NEW_CENTRE,
        students: rows.reduce((a, r) => a + (r.students ?? 0), 0),
        batches: rows.length,
        dates: [...new Set(rows.map((r) => r.date))],
        subjects: [...new Set(rows.map((r) => shortCode(r.subjectCode)))],
      };
    });
  }, [timetable, formColleges, picked]);

  // Subjects and faculty to match the timetable against: the form file just
  // read (not saved yet) when there is one, else the saved college data.
  // Faculty subjects are keys ("CODE" or "CODE#elective").
  const pool = useMemo(() => {
    if (form) {
      return {
        fromFile: true,
        subjects: form.subjects.map((x) => ({ code: x.code, variant: x.variant, name: x.name })),
        faculty: form.colleges.flatMap((c) => c.faculty.map((f) => ({ college: collegeKey(c.code), keys: f.subjectCodes }))),
      };
    }
    const keyOfId = new Map(data.colleges.map((c) => [c.id, collegeKey(c.code)]));
    return {
      fromFile: false,
      subjects: data.subjects.map((x) => ({ code: x.code, variant: x.variant ?? '', name: x.name })),
      faculty: data.faculty.map((f) => ({ college: keyOfId.get(f.college_data_id) ?? '', keys: f.subject_codes })),
    };
  }, [form, data.subjects, data.faculty, data.colleges]);

  // Which form column each timetable code is. The timetable's code is the
  // correct one; a different form code is renamed to it on save.
  const codeRows = useMemo(() => {
    if (!timetable) return [];
    const formCodes = [...new Set(pool.subjects.map((x) => x.code))];
    return resolveTimetableCodes(timetable.subjectCodes, formCodes, rules.codeMap).map((r) => {
      const choice = pickedCodes.get(r.code) ?? r.formCode ?? NO_COLUMN;
      const formCode = choice === NO_COLUMN ? null : choice;
      return {
        ...r,
        choice,
        options: [...new Set([...(r.formCode ? [r.formCode] : []), ...r.candidates, ...formCodes.filter((c) => /\d{3}P$/.test(c))])],
        // Electives count too: "IDC-BCA-235P#graphics and animation" teaches IDC-BCA-235P.
        faculty: formCode ? pool.faculty.filter((f) => f.keys.some((k) => keyCode(k) === formCode)).length : 0,
        subjectName: pool.subjects.find((x) => x.code === formCode && !x.variant)?.name ?? null,
        electiveNames: pool.subjects.filter((x) => x.code === formCode && x.variant).map((x) => x.name),
      };
    });
  }, [timetable, pool, rules.codeMap, pickedCodes]);

  // Panel-wise practicals (projects, SDP): two examiners per panel, no PCs,
  // own college allowed. On by default when the batch cells name panels.
  const panelWise = useMemo(() => {
    const out = new Map<string, boolean>();
    for (const code of timetable?.subjectCodes ?? []) {
      const named = !!timetable?.rows.some((r) => r.subjectCode === code && panelInBatch(r.batch));
      out.set(code, pickedPanel.get(code) ?? named);
    }
    return out;
  }, [timetable, pickedPanel]);

  // Which elective each batch is. Elective subjects share a code and the
  // timetable usually gives only the code, so each batch of such a code gets
  // an elective: from a "Subject Name" column, else the centre's own
  // elective, else picked here.
  const electives = useMemo(() => {
    if (!timetable) return { rows: [], groups: [] };
    const formCodeOf = new Map(codeRows.map((r) => [r.code, r.choice === NO_COLUMN ? null : r.choice]));
    const options = new Map<string, ElectiveOption[]>();
    for (const code of timetable.subjectCodes) {
      const fc = formCodeOf.get(code);
      options.set(code, fc ? pool.subjects.filter((x) => x.code === fc && x.variant).map((x) => ({ variant: x.variant, name: x.name })) : []);
    }
    // Electives each centre's own college runs (from its faculty's subjects).
    const centreRuns = new Map<string, string[]>();
    for (const c of centreRows) {
      if (c.link === NEW_CENTRE) continue;
      for (const code of timetable.subjectCodes) {
        const fc = formCodeOf.get(code);
        if (!fc) continue;
        const runs = new Set(
          pool.faculty
            .filter((f) => f.college === c.link)
            .flatMap((f) => f.keys)
            .filter((k) => keyCode(k) === fc)
            .map((k) => splitSubjectKey(k).variant)
            .filter(Boolean),
        );
        centreRuns.set(`${c.centreCode}|${code}`, [...runs]);
      }
    }
    const suggestions = suggestElectives(timetable.rows, options, centreRuns);
    const rows = timetable.rows.map((r, i) => ({
      index: i,
      row: r,
      options: options.get(r.subjectCode) ?? [],
      how: suggestions[i].how,
      variant: pickedElectives.get(i) ?? suggestions[i].variant,
    }));
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      if (!r.options.length) continue;
      const k = `${r.row.date}|${r.row.centreCode}|${r.row.subjectCode}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    return { rows, groups: [...groups.values()] };
  }, [timetable, codeRows, pool, centreRows, pickedElectives]);

  const saveForm = async () => {
    if (!form) return;
    setBusy('save-form');
    try {
      await saveFormImport(sessionId, form);
      await autoLinkColleges(sessionId);
      toast({ title: 'College data saved', description: `${form.colleges.length} colleges, ${form.colleges.reduce((a, c) => a + c.faculty.length, 0)} faculty.` });
      setForm(null);
      await reload();
    } catch (e) {
      onError(e);
    } finally {
      setBusy('');
    }
  };

  const saveTt = async () => {
    if (!timetable) return;
    setBusy('save-tt');
    try {
      const idByKey = new Map(data.colleges.map((c) => [collegeKey(c.code), c.id]));
      const map = new Map<string, string | null>();
      for (const r of centreRows) {
        if (r.link === NEW_CENTRE) map.set(r.centreCode, null);
        else if (idByKey.has(r.link)) map.set(r.centreCode, idByKey.get(r.link)!);
        else throw new Error(`Save the college data first: ${r.link} (linked to centre ${r.centreCode}) is not saved yet.`);
      }
      const renames = codeRows
        .filter((r) => r.choice !== NO_COLUMN && r.choice !== r.code)
        .map((r) => ({ from: r.choice, to: r.code }));
      await saveCodeCorrections(sessionId, renames);
      const renamed = new Map(renames.map((r) => [r.from, r.to]));
      const subjects = data.subjects.map((x) => ({ ...x, code: renamed.get(x.code) ?? x.code }));
      const rows = timetable.rows.map((r, i) => ({
        ...r,
        subjectVariant: electives.rows[i]?.variant ?? '',
        panel: panelWise.get(r.subjectCode) ? rowPanel(r.batch) : 0,
      }));
      await saveTimetable(sessionId, rows, map, subjects);
      if (renames.length) await onRulesChanged();
      await autoLinkColleges(sessionId);
      toast({ title: 'Timetable saved', description: `${timetable.rows.length} batches.` });
      setTimetable(null);
      await reload();
    } catch (e) {
      onError(e);
    } finally {
      setBusy('');
    }
  };

  const savedFaculty = data.faculty.length;
  const needsCheck = centreRows.some((r) => needsLook(r.confidence) && !picked.has(r.centreCode))
    || codeRows.some((r) => needsConfirm(r.how) && !pickedCodes.has(r.code))
    || electives.rows.some((r) => r.options.length > 0 && electiveNeedsLook(r.how) && !pickedElectives.has(r.index));
  const missingElective = electives.rows.some((r) => r.options.length > 0 && !r.variant);
  const unsavedLinks = centreRows.some((r) => r.link !== NEW_CENTRE && !formColleges.find((c) => c.key === r.link)?.saved);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5" /> 1. College data (Google Form responses)</CardTitle>
          <CardDescription>
            Download the responses from Google Sheets as .xlsx and upload them here. Every faculty member is kept: only those who teach the practical are allocated automatically; the rest can be picked by hand when no teacher of the subject is free. If a college answered twice, the latest answer is used.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <FilePick label="Upload form responses" onFile={readForm} busy={busy === 'form'} />
            {savedFaculty > 0 && (
              <span className="text-sm text-muted-foreground">Saved: {data.colleges.length} colleges, {savedFaculty} faculty</span>
            )}
          </div>

          {form && (
            <div className="space-y-4">
              <FormReport form={form} />
              <Warnings items={form.warnings} />
              <div className="flex gap-2">
                <Button onClick={saveForm} disabled={busy === 'save-form'}>
                  {busy === 'save-form' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save college data
                </Button>
                <Button variant="ghost" onClick={() => setForm(null)}>Discard</Button>
              </div>
              {savedFaculty > 0 && (
                <p className="text-xs text-muted-foreground">Saving again updates names and subjects. Senior / available marks you set stay as they are.</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5" /> 2. Practical timetable</CardTitle>
          <CardDescription>
            One row per batch: Date, Centre, Subject Code, Batch, Seat From, Seat To. The practical subjects are taken from this file. For panel-wise practicals (projects, SDP) write the panel in the Batch cell, one row per panel per session, e.g. P1-M, P1-A, or "B1 Panel 2".
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <FilePick label="Upload timetable" onFile={readTimetable} busy={busy === 'tt'} />
            <Button variant="ghost" onClick={() => downloadTimetableTemplate().catch(onError)}>
              <Download className="mr-2 h-4 w-4" /> Template
            </Button>
            {data.timetable.length > 0 && (
              <span className="text-sm text-muted-foreground">Saved: {data.timetable.length} batches</span>
            )}
          </div>
          {!data.colleges.length && !form && <p className="text-sm text-muted-foreground">Upload the college data first, so centres can be linked to colleges.</p>}

          {timetable && (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-sm font-medium">Practical codes</p>
                <p className="text-xs text-muted-foreground">
                  The timetable's code is used everywhere. When the form wrote it another way (e.g. IDC-BCA-235P for IDC-BCA-234P), pick the form column here; it is renamed to the timetable's code when you save, and remembered for the next form import.
                </p>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {codeRows.map((r) => (
                    <li
                      key={r.code}
                      className={`space-y-2 rounded-md border p-3 text-sm ${needsConfirm(r.how) && !pickedCodes.has(r.code) ? 'border-amber-500/60 bg-amber-500/5' : ''} ${r.faculty === 0 ? 'border-destructive/60' : ''}`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-medium">{r.code}</span>
                        <Badge variant={needsConfirm(r.how) ? 'outline' : 'secondary'} className={r.how === 'check' || r.how === 'ambiguous' ? 'border-amber-500/60' : ''}>
                          {CODE_HOW[r.how]}
                        </Badge>
                        <Badge variant={r.faculty ? 'secondary' : 'destructive'} className="tabular-nums">{r.faculty} faculty</Badge>
                      </div>
                      {r.subjectName && r.subjectName !== r.choice && <p className="text-muted-foreground [overflow-wrap:anywhere]">{r.subjectName}</p>}
                      {r.electiveNames.length > 0 && (
                        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Electives: {r.electiveNames.join(' · ')}</p>
                      )}
                      <label className="block text-xs text-muted-foreground" htmlFor={`code-${r.code}`}>Form column</label>
                      <Select value={r.choice} onValueChange={(v) => setPickedCodes((m) => new Map(m).set(r.code, v))}>
                        <SelectTrigger id={`code-${r.code}`} className="min-h-11 sm:min-h-10"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {r.options.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                          <SelectItem value={NO_COLUMN}>Not in the form (no faculty)</SelectItem>
                        </SelectContent>
                      </Select>
                      <label className="flex min-h-10 items-start gap-2.5 rounded-md bg-muted/50 p-2 text-xs">
                        <Switch
                          checked={panelWise.get(r.code) ?? false}
                          onCheckedChange={(v) => setPickedPanel((m) => new Map(m).set(r.code, v))}
                          aria-label={`${r.code} is panel-wise`}
                        />
                        <span>
                          <span className="font-medium">Panel-wise</span>
                          {panelWise.get(r.code)
                            ? ` · ${new Set(timetable.rows.filter((x) => x.subjectCode === r.code).map((x) => `${x.date}|${x.centreCode}|${rowPanel(x.batch)}`)).size} panel-days, 2 examiners each (1 senior). No PCs; own college allowed.`
                            : ' (projects, SDP): 2 examiners per panel instead of seats by PCs.'}
                        </span>
                      </label>
                      {r.how === 'ambiguous' && !pickedCodes.has(r.code) && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">Ambiguous code: {r.candidates.join(', ')} share the number {r.code.match(/\d{3}/)?.[0]}. Pick the right one.</p>
                      )}
                    </li>
                  ))}
                </ul>
                {pool.fromFile && <p className="text-xs text-muted-foreground">Counted from the college data file you uploaded (not saved yet).</p>}
                {!pool.subjects.length && <p className="text-sm text-muted-foreground">Upload the college data first to match the codes.</p>}
              </div>
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Centre in timetable</TableHead>
                      <TableHead>College in form data</TableHead>
                      <TableHead>Practicals</TableHead>
                      <TableHead className="text-right">Students</TableHead>
                      <TableHead>Dates</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {centreRows.map((r) => (
                      <TableRow key={r.centreCode} className={needsLook(r.confidence) && !picked.has(r.centreCode) ? 'bg-amber-500/5' : ''}>
                        <TableCell className="font-medium">
                          {r.centreCode}
                          {r.confidence === 'alias' && r.collegeKey && (
                            <Badge variant="secondary" className="ml-2">= {r.collegeKey}</Badge>
                          )}
                          {r.confidence === 'check' && <Badge variant="outline" className="ml-2 border-amber-500/60">Check</Badge>}
                          {r.confidence === 'none' && <Badge variant="destructive" className="ml-2">Not found</Badge>}
                        </TableCell>
                        <TableCell className="min-w-[220px]">
                          <Select
                            value={r.link}
                            onValueChange={(v) => setPicked((m) => new Map(m).set(r.centreCode, v))}
                          >
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {formColleges.map((c) => (
                                <SelectItem key={c.key} value={c.key}>
                                  {c.code}{c.email ? ` · ${c.email}` : ''}{c.saved ? '' : ' (not saved)'}
                                </SelectItem>
                              ))}
                              <SelectItem value={NEW_CENTRE}>New centre (did not fill the form)</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>{r.subjects.join(', ')}</TableCell>
                        <TableCell className="text-right">{r.students} · {r.batches} batches</TableCell>
                        <TableCell className="text-sm">{r.dates.join(', ')}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {electives.groups.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Elective batches</p>
                  <p className="text-xs text-muted-foreground">
                    These codes are electives (two subjects share the code). Say which subject each batch is: a Tableau batch gets only Tableau faculty, a Graphics batch only Graphics faculty. Different batches at one centre may be different electives.
                  </p>
                  <ul className="grid gap-2 lg:grid-cols-2">
                    {electives.groups.map((g) => {
                      const first = g[0].row;
                      return (
                        <li key={`${first.date}|${first.centreCode}|${first.subjectCode}`} className="space-y-2 rounded-md border p-3 text-sm">
                          <p className="font-medium [overflow-wrap:anywhere]">{first.date} · {first.centreCode} · <span className="font-mono">{first.subjectCode}</span></p>
                          {g.map((r) => {
                            const look = electiveNeedsLook(r.how) && !pickedElectives.has(r.index);
                            return (
                              <div key={r.index} className={`grid gap-1 rounded-md p-2 sm:grid-cols-[1fr_minmax(0,14rem)] sm:items-center sm:gap-3 ${look ? 'bg-amber-500/10' : ''}`}>
                                <label htmlFor={`elective-${r.index}`} className="text-xs [overflow-wrap:anywhere]">
                                  <span className="font-medium">{r.row.batch ? `Batch ${r.row.batch}` : 'Batch'}</span>
                                  {(r.row.seatFrom || r.row.seatTo) && <> · seats {r.row.seatFrom}–{r.row.seatTo}</>}
                                  {r.row.students != null && <> · {r.row.students} students</>}
                                  {ELECTIVE_HOW[r.how] && !pickedElectives.has(r.index) && (
                                    <span className="block text-muted-foreground">{ELECTIVE_HOW[r.how]}</span>
                                  )}
                                </label>
                                <Select value={r.variant || undefined} onValueChange={(v) => setPickedElectives((m) => new Map(m).set(r.index, v))}>
                                  <SelectTrigger id={`elective-${r.index}`} className="min-h-11 sm:min-h-10"><SelectValue placeholder="Pick the subject" /></SelectTrigger>
                                  <SelectContent>
                                    {r.options.map((o) => <SelectItem key={o.variant} value={o.variant}>{o.name}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              </div>
                            );
                          })}
                        </li>
                      );
                    })}
                  </ul>
                  {missingElective && <p className="text-sm text-destructive">Pick the subject for every elective batch before saving.</p>}
                </div>
              )}
              <Warnings items={timetable.warnings} />
              {needsCheck && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} />
                  I have checked the centres, practical codes and elective batches marked "Check" / "Not found" / "Pick one". The linked college decides the PCs and keeps its own faculty from examining there.
                </label>
              )}
              {unsavedLinks && (
                <p className="text-sm text-muted-foreground">
                  Links are shown from the college data file, which is not saved yet. Save the college data before saving the timetable.
                </p>
              )}
              <div className="flex gap-2">
                <Button onClick={saveTt} disabled={(needsCheck && !checked) || unsavedLinks || missingElective || busy === 'save-tt'}>
                  {busy === 'save-tt' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save timetable
                </Button>
                <Button variant="ghost" onClick={() => setTimetable(null)}>Discard</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <CollegeLinksCard sessionId={sessionId} data={data} reload={reload} onError={onError} rules={rules} onRulesChanged={onRulesChanged} />
    </div>
  );
}
