// Import check for the Google Form: faculty count per college per subject,
// every 0 flagged, and headers that were not used. Cards, not a wide
// table, so it fits a phone without sideways scrolling.

import { useMemo, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { facultyReport, type ParsedForm } from '@/lib/duty/formImport';
import { shortCode } from './lookups';

export function FormReport({ form }: { form: ParsedForm }) {
  const report = useMemo(() => facultyReport(form), [form]);
  const [onlyZero, setOnlyZero] = useState(false);
  const zeroCount = report.reduce((a, c) => a + c.zero.length, 0);
  const practical = new Set(form.subjects.filter((s) => s.isPractical).map((s) => s.code));
  const shown = onlyZero ? report.filter((c) => c.zero.length) : report;

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-medium">Subjects found in the form</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {form.subjects.map((s) => (
            <li key={`${s.code}#${s.variant}`} className="rounded-md border p-2 text-sm [overflow-wrap:anywhere]">
              <span className="font-mono font-medium">{s.code}</span>
              {practical.has(s.code) && <Badge className="ml-2">practical</Badge>}
              {s.name !== s.code && <span className="block text-muted-foreground">{s.name}</span>}
            </li>
          ))}
        </ul>
      </div>

      {form.unmappedHeaders.length > 0 && (
        <Alert>
          <AlertTitle>Columns not used ({form.unmappedHeaders.length})</AlertTitle>
          <AlertDescription>
            <p className="text-sm">These headers did not match a known column or a subject code. If one of them lists faculty, add the subject code to its header in the form and import again.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm [overflow-wrap:anywhere]">
              {form.unmappedHeaders.map((h) => <li key={h}>{h}</li>)}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-medium">Faculty per college and subject.</span>{' '}
          {zeroCount
            ? <span className="text-destructive">{zeroCount} subject{zeroCount === 1 ? '' : 's'} with no named faculty.</span>
            : <span className="text-muted-foreground">Every college has named faculty for every subject.</span>}
        </p>
        {zeroCount > 0 && (
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => setOnlyZero((v) => !v)}>
            {onlyZero ? 'Show all colleges' : 'Show only 0s'}
          </Button>
        )}
      </div>

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((c) => {
          const college = form.colleges.find((x) => x.code === c.college)!;
          return (
            <li key={c.college} className={`rounded-md border p-3 text-sm ${c.zero.length ? 'border-destructive/60' : ''}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium [overflow-wrap:anywhere]">{c.college}</span>
                <span className="text-xs text-muted-foreground">{college.students ?? '–'} students · {college.pcs ?? '–'} PCs</span>
              </div>
              <ul className="mt-2 space-y-1">
                {c.subjects.map((s) => (
                  <li key={s.code} className="flex items-start justify-between gap-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="font-mono">{shortCode(s.code)}</span>
                      {s.elective && <span className="text-muted-foreground"> · {s.elective}</span>}
                      {s.faculty === 0 && (
                        <span className="block text-xs text-destructive">
                          {s.unnamed.length ? `Form says "${s.unnamed.join('", "')}" (no name)` : 'Left blank in the form'}
                        </span>
                      )}
                    </span>
                    <Badge variant={s.faculty ? 'secondary' : 'destructive'} className="shrink-0 tabular-nums">{s.faculty}</Badge>
                  </li>
                ))}
              </ul>
              <details className="mt-2">
                <summary className="cursor-pointer py-1 text-xs text-muted-foreground">Faculty ({college.faculty.length})</summary>
                <ul className="mt-1 space-y-0.5 text-xs [overflow-wrap:anywhere]">
                  {college.faculty.map((f) => (
                    <li key={f.key}>
                      {f.title} {f.name}{f.isVisiting ? ' (visiting)' : ''}
                      <span className="text-muted-foreground"> · {f.subjectCodes.map(shortCode).join(', ')}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
