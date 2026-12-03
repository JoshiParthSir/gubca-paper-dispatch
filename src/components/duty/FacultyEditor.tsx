// Faculty added by hand: a person the Google Form did not list (faculty
// crunch), or a subject the form did not list for someone. Both are
// remembered in the exam's rules and kept when the form is imported again.

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Loader2, Plus } from 'lucide-react';
import { addFacultyManually, type SessionData } from '@/lib/duty/store';
import { subjectOptions, type SubjectOption } from './lookups';

/** "+ Subject" on a faculty row: give a subject the form did not list. */
export function SubjectAdder({ options, have, onAdd, name }: { options: SubjectOption[]; have: readonly string[]; onAdd: (key: string) => void; name: string }) {
  const free = options.filter((o) => !have.includes(o.key));
  if (!free.length) return null;
  return (
    <Select value="" onValueChange={onAdd}>
      <SelectTrigger className="h-9 w-full text-xs sm:h-7 sm:w-36" aria-label={`Add a subject for ${name}`}>
        <span className="flex items-center gap-1"><Plus className="h-3 w-3" /> Subject</span>
      </SelectTrigger>
      <SelectContent>
        {free.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}{o.practical ? ' (practical)' : ''}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

interface AddProps {
  sessionId: string;
  data: SessionData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (message: string) => Promise<void>;
  onError: (e: unknown) => void;
}

/** Add a faculty member who is not in the form. */
export function AddFacultyDialog({ sessionId, data, open, onOpenChange, onDone, onError }: AddProps) {
  const [title, setTitle] = useState<'Prof.' | 'Dr.'>('Prof.');
  const [name, setName] = useState('');
  const [collegeId, setCollegeId] = useState('');
  const [subjects, setSubjects] = useState<string[]>([]);
  const [senior, setSenior] = useState(false);
  const [saving, setSaving] = useState(false);
  const options = useMemo(() => subjectOptions(data), [data]);
  const colleges = useMemo(() => [...data.colleges].sort((a, b) => a.code.localeCompare(b.code)), [data.colleges]);

  const nameError = name.trim() && name.trim().split(/\s+/).length < 2 ? 'Write the full name (first name and surname).' : '';
  const ready = name.trim() && !nameError && collegeId;

  const reset = () => {
    setTitle('Prof.');
    setName('');
    setCollegeId('');
    setSubjects([]);
    setSenior(false);
  };

  const submit = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      await addFacultyManually(sessionId, { collegeId, name: `${title} ${name.trim()}`, subjects, isSenior: senior });
      const code = data.colleges.find((c) => c.id === collegeId)?.code ?? '';
      reset();
      await onDone(`${title} ${name.trim()} added to ${code}`);
    } catch (e) {
      onError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add faculty</DialogTitle>
          <DialogDescription>
            Someone the college did not list in the form. They are added to that college's faculty with the subjects you tick, and kept when the form is imported again.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-[6rem_1fr] gap-2">
            <div className="space-y-1">
              <Label htmlFor="af-title">Title</Label>
              <Select value={title} onValueChange={(v) => setTitle(v as 'Prof.' | 'Dr.')}>
                <SelectTrigger id="af-title" className="min-h-11 sm:min-h-10"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Prof.">Prof.</SelectItem>
                  <SelectItem value="Dr.">Dr.</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="af-name">Full name</Label>
              <Input id="af-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Parth D. Joshi" className="min-h-11 sm:min-h-10" aria-invalid={!!nameError} />
            </div>
          </div>
          {nameError
            ? <p className="text-xs text-destructive">{nameError}</p>
            : <p className="text-xs text-muted-foreground">If this person is already listed for the college, they are not added twice: the subjects are added to them.</p>}

          <div className="space-y-1">
            <Label htmlFor="af-college">College</Label>
            <Select value={collegeId} onValueChange={setCollegeId}>
              <SelectTrigger id="af-college" className="min-h-11 sm:min-h-10"><SelectValue placeholder="Pick the college" /></SelectTrigger>
              <SelectContent>
                {colleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.code}{c.full_name ? ` · ${c.full_name}` : ''}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Their own college: they are never sent to examine its students.</p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Subjects</legend>
            <p className="text-xs text-muted-foreground">Tick what they can examine. An elective is its own subject (234P · Tableau is not 234P · Graphics).</p>
            <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
              {options.map((o) => (
                <li key={o.key}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded px-1 text-sm hover:bg-muted sm:min-h-9">
                    <Checkbox
                      checked={subjects.includes(o.key)}
                      onCheckedChange={(v) => setSubjects((list) => (v === true ? [...list, o.key] : list.filter((k) => k !== o.key)))}
                    />
                    <span className="[overflow-wrap:anywhere]">{o.label}{o.practical ? <span className="text-muted-foreground"> · practical</span> : null}</span>
                  </label>
                </li>
              ))}
              {!options.length && <li className="text-sm text-muted-foreground">Import the college data first.</li>}
            </ul>
          </fieldset>

          <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
            <span>Senior examiner</span>
            <Switch checked={senior} onCheckedChange={setSenior} />
          </label>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={!ready || saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Add faculty
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

