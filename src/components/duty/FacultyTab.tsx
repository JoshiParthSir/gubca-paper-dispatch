import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { addFacultySubject, manualKey, removeFacultySubject, renameFaculty, setSeniors, updateFaculty, type DutyFaculty, type SessionRules } from '@/lib/duty/store';
import { Check, Pencil, UserPlus, X } from 'lucide-react';
import { AddFacultyDialog, SubjectAdder } from './FacultyEditor';
import { Stat } from './shared';
import { shortCode, subjectOptions, useLookups, type TabProps } from './lookups';

const ALL = '__all__';

type Teaching = 'theory' | 'practical' | 'both' | 'none';

function teachingOf(codes: readonly string[], isPractical: (code: string) => boolean): Teaching {
  const p = codes.some(isPractical);
  const t = codes.some((c) => !isPractical(c));
  return p && t ? 'both' : p ? 'practical' : t ? 'theory' : 'none';
}

export function FacultyTab({ sessionId, data, reload, onError, rules, onRulesChanged }: TabProps & { rules: SessionRules; onRulesChanged: () => Promise<void> }) {
  const { college, subject, practicalCodes } = useLookups(data);
  const [addOpen, setAddOpen] = useState(false);
  /** Faculty id being renamed, and the name typed so far. */
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const saveName = async (f: DutyFaculty) => {
    if (!renaming || !renaming.name.trim()) return;
    try {
      await renameFaculty(sessionId, f, renaming.name.trim());
      setRenaming(null);
      await Promise.all([reload(), onRulesChanged()]);
    } catch (e) {
      onError(e);
    }
  };
  const options = useMemo(() => subjectOptions(data), [data]);
  // Subjects given by hand (not in the form), per faculty member.
  const manualOf = (f: DutyFaculty) => rules.manualSubjects[manualKey(college.get(f.college_data_id)?.code ?? '', f.name_key)] ?? [];

  const changeSubject = async (f: DutyFaculty, key: string, add: boolean) => {
    try {
      if (add) await addFacultySubject(sessionId, f, key);
      else await removeFacultySubject(sessionId, f, key);
      await Promise.all([reload(), onRulesChanged()]);
    } catch (e) {
      onError(e);
    }
  };
  const [search, setSearch] = useState('');
  const [collegeFilter, setCollegeFilter] = useState(ALL);
  const [show, setShow] = useState<Teaching | 'all' | 'anyPractical'>('all');
  const [local, setLocal] = useState<Record<string, Partial<DutyFaculty>>>({});

  // A practical is a subject code that is in the saved timetable; every
  // other subject counts as theory.
  const hasTimetable = practicalCodes.length > 0;
  const isPractical = useMemo(() => {
    const set = new Set(practicalCodes);
    return (code: string) => set.has(code);
  }, [practicalCodes]);

  const teachingCount = useMemo(() => {
    const n: Record<Teaching, number> = { theory: 0, practical: 0, both: 0, none: 0 };
    for (const f of data.faculty) n[teachingOf(f.subject_codes, isPractical)] += 1;
    return n;
  }, [data.faculty, isPractical]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.faculty
      .map((f) => ({ ...f, ...local[f.id] }))
      .filter((f) => collegeFilter === ALL || f.college_data_id === collegeFilter)
      .filter((f) => !q || f.name.toLowerCase().includes(q) || college.get(f.college_data_id)?.code.toLowerCase().includes(q))
      .filter((f) => {
        if (show === 'all' || !hasTimetable) return true;
        const t = teachingOf(f.subject_codes, isPractical);
        return show === 'anyPractical' ? t === 'practical' || t === 'both' : t === show;
      })
      .sort((a, b) =>
        (college.get(a.college_data_id)?.code ?? '').localeCompare(college.get(b.college_data_id)?.code ?? '')
        || a.name.localeCompare(b.name));
  }, [data.faculty, local, search, collegeFilter, show, college, isPractical, hasTimetable]);

  const merged = data.faculty.map((f) => ({ ...f, ...local[f.id] }));
  const seniors = merged.filter((f) => f.is_senior).length;
  const available = merged.filter((f) => f.is_available).length;

  const toggle = async (f: DutyFaculty, patch: Partial<DutyFaculty>) => {
    setLocal((m) => ({ ...m, [f.id]: { ...m[f.id], ...patch } }));
    try {
      await updateFaculty(f.id, patch);
      // Refresh the shared data so the Allocate tab and counts see the change.
      await reload();
      setLocal((m) => {
        const { [f.id]: _done, ...rest } = m;
        return rest;
      });
    } catch (e) {
      setLocal((m) => ({ ...m, [f.id]: { ...m[f.id], ...Object.fromEntries(Object.keys(patch).map((k) => [k, f[k as keyof DutyFaculty]])) } }));
      onError(e);
    }
  };

  const bulkSenior = async (value: boolean) => {
    const ids = rows.map((r) => r.id);
    if (!ids.length || !confirm(`Mark ${ids.length} shown faculty as ${value ? 'senior' : 'junior'}?`)) return;
    try {
      await setSeniors(ids, value);
      setLocal({});
      await reload();
    } catch (e) {
      onError(e);
    }
  };

  if (!data.colleges.length) {
    return <p className="text-muted-foreground">Import the college data first.</p>;
  }

  const addDialog = (
    <AddFacultyDialog
      sessionId={sessionId}
      data={data}
      open={addOpen}
      onOpenChange={setAddOpen}
      onError={onError}
      onDone={async () => {
        setAddOpen(false);
        await Promise.all([reload(), onRulesChanged()]);
      }}
    />
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Faculty and seniors</CardTitle>
        <CardDescription>
          Mark the senior faculty. Every senior gets a duty before any junior does. Switch off anyone who cannot take a duty.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Faculty" value={merged.length} />
          <Stat label="Seniors" value={seniors} tone={seniors ? undefined : 'warn'} />
          <Stat label="Available" value={available} />
          <Stat label="Visiting" value={merged.filter((f) => f.is_visiting).length} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input placeholder="Search name or college" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full sm:max-w-xs" />
          <Select value={collegeFilter} onValueChange={setCollegeFilter}>
            <SelectTrigger className="w-full sm:w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All colleges</SelectItem>
              {data.colleges.filter((c) => data.faculty.some((f) => f.college_data_id === c.id)).map((c) => (
                <SelectItem key={c.id} value={c.id}>{c.code}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasTimetable ? (
            <Select value={show} onValueChange={(v) => setShow(v as typeof show)}>
              <SelectTrigger className="w-full sm:w-[260px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everyone ({data.faculty.length})</SelectItem>
                <SelectItem value="anyPractical">Teaches a practical ({teachingCount.practical + teachingCount.both})</SelectItem>
                <SelectItem value="both">Theory and practical ({teachingCount.both})</SelectItem>
                <SelectItem value="practical">Practical only ({teachingCount.practical})</SelectItem>
                <SelectItem value="theory">Theory only ({teachingCount.theory})</SelectItem>
                {teachingCount.none > 0 && <SelectItem value="none">No subject ({teachingCount.none})</SelectItem>}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-sm text-muted-foreground">Save the timetable to see who teaches a practical.</span>
          )}
          <div className="grid w-full grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto">
            <Button size="sm" className="col-span-2 sm:col-span-1" onClick={() => setAddOpen(true)}>
              <UserPlus className="mr-2 h-4 w-4" /> Add faculty
            </Button>
            <Button variant="outline" size="sm" onClick={() => bulkSenior(true)}>Shown → senior</Button>
            <Button variant="outline" size="sm" onClick={() => bulkSenior(false)}>Shown → junior</Button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>College</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Subjects</TableHead>
                <TableHead className="text-center">Senior</TableHead>
                <TableHead className="text-center">Available</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((f) => (
                <TableRow key={f.id} className={f.is_available ? '' : 'opacity-50'}>
                  <TableCell className="font-medium">{college.get(f.college_data_id)?.code}</TableCell>
                  <TableCell>
                    {renaming?.id === f.id ? (
                      <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); void saveName(f); }}>
                        <Input
                          autoFocus
                          value={renaming.name}
                          onChange={(e) => setRenaming({ id: f.id, name: e.target.value })}
                          aria-label={`New name for ${f.name}`}
                          className="h-9 min-w-0 flex-1"
                        />
                        <Button type="submit" size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label="Save name"><Check className="h-4 w-4" /></Button>
                        <Button type="button" size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label="Cancel" onClick={() => setRenaming(null)}><X className="h-4 w-4" /></Button>
                      </form>
                    ) : (
                      <span className="inline-flex flex-wrap items-center gap-1">
                        {f.title} {f.name}
                        {!f.name.includes(' ') && <Badge variant="outline" className="border-amber-500/60" title="Only one word: rename to the full name">Check name</Badge>}
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          aria-label={`Rename ${f.name}`}
                          title="Correct the name"
                          onClick={() => setRenaming({ id: f.id, name: `${f.title} ${f.name}` })}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      </span>
                    )}
                    {f.is_visiting && <Badge variant="outline" className="ml-2">Visiting</Badge>}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      {f.subject_codes.map((c) => {
                        const manual = manualOf(f).includes(c);
                        return (
                          <Badge
                            key={c}
                            variant="outline"
                            title={`${subject.get(c)?.name ?? c}${isPractical(c) ? ' (practical)' : ' (theory)'}${manual ? ' · added by hand' : ''}`}
                            className={`gap-1 font-mono text-[11px] ${isPractical(c) ? 'border-transparent bg-blue-600 text-white hover:bg-blue-600 dark:bg-blue-500 dark:hover:bg-blue-500' : ''} ${manual ? 'border-2 border-dashed border-amber-500' : ''}`}
                          >
                            {shortCode(c)}
                            {manual && (
                              <button
                                type="button"
                                className="-mr-1 rounded-full p-0.5 hover:bg-black/20 focus-visible:outline focus-visible:outline-2"
                                aria-label={`Remove ${shortCode(c)} from ${f.name}`}
                                onClick={() => changeSubject(f, c, false)}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </Badge>
                        );
                      })}
                      <SubjectAdder options={options} have={f.subject_codes} name={f.name} onAdd={(k) => changeSubject(f, k, true)} />
                    </div>
                  </TableCell>
                  <TableCell className="text-center">
                    <Switch checked={f.is_senior} onCheckedChange={(v) => toggle(f, { is_senior: v })} aria-label={`Senior: ${f.name}`} />
                  </TableCell>
                  <TableCell className="text-center">
                    <Switch checked={f.is_available} onCheckedChange={(v) => toggle(f, { is_available: v })} aria-label={`Available: ${f.name}`} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {addDialog}
        <p className="text-xs text-muted-foreground">Dashed badges were added by hand (Add faculty or + Subject) and are kept when the form is imported again; × removes one. Blue badges are practicals in the timetable ({practicalCodes.map(shortCode).join(', ') || 'none yet'}); outlined badges are other subjects. Hover a badge for the subject name.</p>
      </CardContent>
    </Card>
  );
}
