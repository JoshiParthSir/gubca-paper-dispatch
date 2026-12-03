import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import type { MasterCollege } from '@/lib/duty/collegeLink';
import { listDutyDownloads, listMasterColleges, type DutyDownload } from '@/lib/duty/store';
import { Stat } from './shared';
import { useLookups, type TabProps } from './lookups';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

interface CollegeRow {
  collegeId: string;
  code: string;
  name: string;
  sent: number;
  downloads: number;
  last: string | null;
}

/** Which college admin downloaded which duty letter, and when; and which colleges have not yet. */
export function DownloadsTab({ sessionId, data, onError, title = 'Duties' }: TabProps & { title?: string }) {
  const { faculty, college: dutyCollege } = useLookups(data);
  const [logs, setLogs] = useState<DutyDownload[]>([]);
  const [colleges, setColleges] = useState<Map<string, MasterCollege>>(new Map());
  const [people, setPeople] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'all' | 'pending'>('all');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, master] = await Promise.all([listDutyDownloads(sessionId), listMasterColleges()]);
      const ids = [...new Set(rows.map((r) => r.user_id))];
      let names: Record<string, string> = {};
      if (ids.length) {
        const { data: ps, error } = await supabase.from('profiles').select('user_id, full_name').in('user_id', ids);
        if (error) throw error;
        names = Object.fromEntries((ps ?? []).map((p) => [p.user_id, p.full_name]));
      }
      // Set together, so the log of one exam never shows with another exam's names.
      setLogs(rows);
      setColleges(new Map(master.map((c) => [c.id, c])));
      setPeople(names);
    } catch (e) {
      onError(e);
    } finally {
      setLoading(false);
    }
  }, [sessionId, onError]);

  // A different exam: drop the old log at once instead of showing it until the new one arrives.
  useEffect(() => {
    setLogs([]);
    setPeople({});
    void load();
  }, [load]);

  const rows = useMemo(() => logs.map((l) => {
    const f = l.faculty_id ? faculty.get(l.faculty_id) : undefined;
    const c = l.college_id ? colleges.get(l.college_id) : undefined;
    // "N letter(s): A, B, C" is stored for a ZIP; the table shows the count, the list is in Excel.
    const zipCount = l.kind === 'all_letters' ? l.detail?.match(/^(\d+) letter/)?.[1] : undefined;
    return {
      ...l,
      collegeCode: c?.code ?? '–',
      collegeName: c?.name ?? '',
      by: people[l.user_id] ?? 'College admin',
      what: l.kind === 'all_letters'
        ? `All letters (ZIP)${zipCount ? ` · ${zipCount}` : ''}`
        : f ? `${f.title} ${f.name}` : l.detail ?? 'Letter',
      full: l.kind === 'all_letters'
        ? `All letters (ZIP)${l.detail ? `: ${l.detail}` : ''}`
        : f ? `${f.title} ${f.name} (${dutyCollege.get(f.college_data_id)?.code ?? ''})` : l.detail ?? 'Letter',
    };
  }), [logs, faculty, colleges, people, dutyCollege]);

  // Per college that was sent letters: how many, and whether it downloaded them.
  const byCollege: CollegeRow[] = useMemo(() => {
    const out = new Map<string, CollegeRow>();
    for (const l of data.letters) {
      if (!l.sent_at) continue;
      const f = faculty.get(l.faculty_id);
      const masterId = f ? dutyCollege.get(f.college_data_id)?.college_id : null;
      if (!masterId) continue;
      const m = colleges.get(masterId);
      const row = out.get(masterId) ?? { collegeId: masterId, code: m?.code ?? '', name: m?.name ?? '', sent: 0, downloads: 0, last: null };
      row.sent += 1;
      out.set(masterId, row);
    }
    for (const l of logs) {
      const row = l.college_id ? out.get(l.college_id) : undefined;
      if (!row) continue;
      row.downloads += 1;
      if (!row.last || l.downloaded_at > row.last) row.last = l.downloaded_at;
    }
    return [...out.values()].sort((a, b) => Number(a.downloads > 0) - Number(b.downloads > 0) || a.code.localeCompare(b.code));
  }, [data.letters, faculty, dutyCollege, colleges, logs]);
  const pending = byCollege.filter((c) => !c.downloads);

  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => !q || `${r.collegeCode} ${r.collegeName} ${r.by} ${r.full}`.toLowerCase().includes(q));
  const shownColleges = (view === 'pending' ? pending : byCollege).filter((c) => !q || `${c.code} ${c.name}`.toLowerCase().includes(q));

  const exportXlsx = async () => {
    setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const log: (string | number)[][] = [
        ['No.', 'Downloaded on', 'College', 'Downloaded by', 'What'],
        ...shown.map((r, i) => [i + 1, when(r.downloaded_at), `${r.collegeCode}${r.collegeName ? ` · ${r.collegeName}` : ''}`, r.by, r.full]),
      ];
      const summary: (string | number)[][] = [
        ['College', 'Name', 'Letters sent', 'Downloads', 'Last download'],
        ...byCollege.map((c) => [c.code, c.name, c.sent, c.downloads, c.last ? when(c.last) : 'Not downloaded yet']),
      ];
      const sheet = (aoa: (string | number)[][], widths: number[]) => {
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = widths.map((wch) => ({ wch }));
        ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(aoa.length - 1, 0), c: widths.length - 1 } }) };
        return ws;
      };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheet(summary, [12, 40, 12, 12, 22]), 'By college');
      XLSX.utils.book_append_sheet(wb, sheet(log, [5, 22, 40, 26, 60]), 'Letter downloads');
      const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
      const { downloadBlob } = await import('@/lib/duty/pdf');
      downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${title.replace(/[^A-Za-z0-9]+/g, '_')}_letter_downloads.xlsx`);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Letter downloads</CardTitle>
        <CardDescription>Which colleges have downloaded the letters you sent them, and every download with the account and time.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Colleges sent letters" value={byCollege.length} />
          <Stat label="Downloaded" value={byCollege.length - pending.length} tone={byCollege.length && !pending.length ? 'ok' : undefined} />
          <Stat label="Not downloaded yet" value={pending.length} tone={pending.length ? 'warn' : undefined} />
          <Stat label="Downloads in all" value={logs.length} />
        </div>

        <div className="flex flex-wrap gap-2">
          <Input placeholder="Search college, person or examiner" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full sm:max-w-xs" />
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Refresh
          </Button>
          <Button variant="outline" onClick={exportXlsx} disabled={busy || (!shown.length && !byCollege.length)}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-2 h-4 w-4" />} Download Excel
          </Button>
        </div>

        {byCollege.length > 0 && (
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">By college</h3>
              <Select value={view} onValueChange={(v) => setView(v as typeof view)}>
                <SelectTrigger className="h-9 w-[200px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All colleges</SelectItem>
                  <SelectItem value="pending">Not downloaded yet</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>College</TableHead>
                    <TableHead className="text-right">Letters sent</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden sm:table-cell">Last download</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownColleges.map((c) => (
                    <TableRow key={c.collegeId}>
                      <TableCell>
                        <div className="font-medium">{c.code}</div>
                        <div className="text-xs text-muted-foreground">{c.name}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{c.sent}</TableCell>
                      <TableCell>
                        {c.downloads
                          ? <Badge className="border-transparent bg-emerald-600 text-white hover:bg-emerald-600">Downloaded{c.downloads > 1 ? ` ×${c.downloads}` : ''}</Badge>
                          : <Badge variant="outline" className="border-amber-500/60 text-amber-700 dark:text-amber-300">Not yet</Badge>}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-sm sm:table-cell">{c.last ? when(c.last) : '–'}</TableCell>
                    </TableRow>
                  ))}
                  {!shownColleges.length && (
                    <TableRow><TableCell colSpan={4} className="text-center text-sm text-muted-foreground">Every college has downloaded its letters.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </section>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Every download</h3>
          {loading && !logs.length ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : !logs.length ? (
            <p className="text-sm text-muted-foreground">No letter has been downloaded yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Downloaded on</TableHead>
                    <TableHead>College</TableHead>
                    <TableHead className="hidden md:table-cell">Downloaded by</TableHead>
                    <TableHead>What</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap text-sm">{when(r.downloaded_at)}</TableCell>
                      <TableCell className="text-sm" title={r.collegeName}>{r.collegeCode}</TableCell>
                      <TableCell className="hidden text-sm md:table-cell">{r.by}</TableCell>
                      <TableCell className="text-sm" title={r.full}>{r.what}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
