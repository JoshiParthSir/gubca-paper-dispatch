import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageSkeleton } from '@/components/PageFallback';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import {
  ArrowRight, Ban, Check, CheckCircle2, ClipboardList, Download, FileText, Globe, GlobeLock, Loader2, Plus, Upload, Users, X,
  type LucideIcon,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { hasCached, useCachedState } from '@/lib/page-cache';
import {
  createSession,
  listSessions,
  loadSessionData,
  readRules,
  setPublished,
  type DutySession,
  type SessionData,
} from '@/lib/duty/store';
import { ImportTab } from '@/components/duty/ImportTab';
import { FacultyTab } from '@/components/duty/FacultyTab';
import { RulesTab } from '@/components/duty/RulesTab';
import { AllocateTab } from '@/components/duty/AllocateTab';
import { LettersTab } from '@/components/duty/LettersTab';
import { CancellationsTab } from '@/components/duty/CancellationsTab';
import { ExamActions } from '@/components/duty/ExamActions';
import { ComingViewDialog } from '@/components/duty/ComingViewDialog';
import { DownloadsTab } from '@/components/duty/DownloadsTab';

const EMPTY: SessionData = { subjects: [], colleges: [], faculty: [], timetable: [], assignments: [], letters: [] };

type StepId = 'import' | 'faculty' | 'allocate' | 'letters' | 'publish';
const STEP_IDS: StepId[] = ['import', 'faculty', 'allocate', 'letters', 'publish'];

interface Step {
  id: StepId;
  label: string;
  icon: LucideIcon;
  /** One line under the label: where this step stands. */
  status: string;
  done: boolean;
}

/** The exam and step last open, so coming back (sidebar, new tab) continues there. */
interface Remembered { s?: string; step?: string; view?: string }
const rememberKey = (userId: string | undefined) => `duty:last:${userId ?? ''}`;
function readRemembered(userId: string | undefined): Remembered {
  try {
    const raw = localStorage.getItem(rememberKey(userId));
    return raw ? (JSON.parse(raw) as Remembered) : {};
  } catch {
    return {};
  }
}
function writeRemembered(userId: string | undefined, value: Remembered) {
  try {
    localStorage.setItem(rememberKey(userId), JSON.stringify(value));
  } catch {
    // Storage blocked: the address still keeps the step.
  }
}

/** Session data loaded this tab, by exam: switching back to an exam or a step shows it at once. */
const dataCache = new Map<string, SessionData>();

export default function DutyAllocation() {
  const { profile, user } = useAuth();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [sessions, setSessions] = useCachedState<DutySession[]>('duty:sessions', []);
  const [loading, setLoading] = useState(!hasCached('duty:sessions'));
  const [loadingData, setLoadingData] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [publishing, setPublishing] = useState(false);

  // The address wins; else the exam and step open last time; else the newest exam.
  const remembered = useMemo(() => readRemembered(user?.id), [user?.id]);
  const rememberedExam = remembered.s && sessions.some((s) => s.id === remembered.s) ? remembered.s : undefined;
  const sessionId = params.get('s') ?? rememberedExam ?? sessions[0]?.id ?? '';
  const session = sessions.find((s) => s.id === sessionId) ?? null;
  const [data, setData] = useState<SessionData>(() => dataCache.get(sessionId) ?? EMPTY);
  // Memoised so the Rules form is not reset on every re-render.
  const rules = useMemo(() => readRules(session), [session]);

  // The step is kept in the address, so a page refresh stays where you were.
  const stepParam = (params.get('step') ?? remembered.step) as StepId | undefined;
  const tab: StepId = stepParam && STEP_IDS.includes(stepParam) ? stepParam : 'import';
  // Downloads or Cancellations, inside the Publish step.
  const viewParam = params.get('view') ?? remembered.view;
  const view = viewParam === 'cancellations' ? 'cancellations' : 'downloads';
  const setView = useCallback((v: string) => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set('view', v);
      return next;
    }, { replace: true });
  }, [setParams]);
  useEffect(() => {
    if (sessionId) writeRemembered(user?.id, { s: sessionId, step: tab, view });
  }, [user?.id, sessionId, tab, view]);
  const setTab = useCallback((step: string) => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set('step', step);
      if (sessionId) next.set('s', sessionId);
      return next;
    }, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [setParams, sessionId]);

  // Errors stay on the page until closed: only one toast shows at a time, so
  // a later success message would otherwise hide an error before it is read.
  const [lastError, setLastError] = useState<{ message: string; at: Date } | null>(null);
  const onError = useCallback((e: unknown) => {
    const message = (e as { message?: string })?.message ?? 'Something went wrong';
    console.error('[duty]', e);
    setLastError({ message, at: new Date() });
    toast({ title: 'Error', description: message, variant: 'destructive', duration: Infinity });
  }, [toast]);

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await listSessions());
    } catch (e) {
      onError(e);
    } finally {
      setLoading(false);
    }
  }, [setSessions, onError]);

  const reload = useCallback(async () => {
    if (!sessionId) return setData(EMPTY);
    setLoadingData(true);
    try {
      const fresh = await loadSessionData(sessionId);
      dataCache.set(sessionId, fresh);
      setData(fresh);
    } catch (e) {
      onError(e);
    } finally {
      setLoadingData(false);
    }
  }, [sessionId, onError]);

  useEffect(() => { void refreshSessions(); }, [refreshSessions]);
  useEffect(() => {
    // Another exam: show its last copy (or nothing) at once, never the previous exam's data.
    setData(dataCache.get(sessionId) ?? EMPTY);
    void reload();
  }, [sessionId, reload]);

  const create = async () => {
    const title = newTitle.trim();
    if (!title) return;
    setCreating(true);
    try {
      const s = await createSession(title);
      setNewTitle('');
      setNewOpen(false);
      await refreshSessions();
      setParams({ s: s.id, step: 'import' });
    } catch (e) {
      onError(e);
    } finally {
      setCreating(false);
    }
  };

  if (profile && profile.role !== 'chairperson') {
    return <p className="text-muted-foreground">Duty allocation is managed by the chairperson.</p>;
  }
  if (loading) return <PageSkeleton cards={3} />;

  const tabProps = { sessionId, data, reload, onError };
  const published = session?.status === 'published';

  // Where the exam stands, for the steps and the "next" prompt.
  const seniors = data.faculty.filter((f) => f.is_senior).length;
  const active = data.assignments.filter((a) => a.status === 'active');
  const examiners = new Set(active.map((a) => a.faculty_id));
  const withLetter = new Set(data.letters.map((l) => l.faculty_id));
  const finalised = new Set(data.letters.filter((l) => l.finalised_at).map((l) => l.faculty_id));
  const needLetter = [...examiners].filter((id) => !withLetter.has(id)).length;
  const notReady = [...examiners].filter((id) => !finalised.has(id)).length;
  const drafts = data.letters.filter((l) => !l.finalised_at).length;
  const sent = data.letters.filter((l) => l.sent_at).length;
  // Finalised but not sent, counting only colleges with an account (others cannot be sent).
  const collegeOf = new Map(data.colleges.map((c) => [c.id, c]));
  const facultyOf = new Map(data.faculty.map((f) => [f.id, f]));
  const unsent = data.letters.filter((l) => {
    const f = facultyOf.get(l.faculty_id);
    return l.finalised_at && !l.sent_at && !!(f && collegeOf.get(f.college_data_id)?.college_id);
  }).length;
  const cancelledCount = data.assignments.filter((a) => a.status === 'cancelled').length;
  const imported = data.colleges.length > 0 && data.timetable.length > 0;
  const lettersReady = examiners.size > 0 && notReady === 0;

  const steps: Step[] = [
    {
      id: 'import', label: 'Import', icon: Upload, done: imported,
      status: imported ? `${data.colleges.length} colleges · ${data.timetable.length} batches`
        : data.colleges.length ? 'Timetable needed' : 'Form and timetable',
    },
    {
      id: 'faculty', label: 'Faculty', icon: Users, done: seniors > 0,
      status: data.faculty.length ? `${data.faculty.length} faculty · ${seniors} senior` : 'Mark seniors',
    },
    {
      id: 'allocate', label: 'Allocate', icon: ClipboardList, done: active.length > 0,
      status: active.length ? `${active.length} duties · ${examiners.size} examiners` : 'Run and save',
    },
    {
      id: 'letters', label: 'Letters', icon: FileText, done: lettersReady,
      status: !examiners.size ? 'After allocation' : `${finalised.size}/${examiners.size} final · ${sent} sent`,
    },
    {
      id: 'publish', label: 'Publish', icon: Globe, done: published,
      status: published ? 'Published' : 'Not published',
    },
  ];

  /** The one thing to do next, so the chairperson never has to work it out. */
  const next: { text: string; step: StepId } | null = !session ? null
    : !data.colleges.length ? { text: 'Upload the Google Form responses (college data).', step: 'import' }
    : !data.timetable.length ? { text: 'Upload the practical timetable.', step: 'import' }
    : !seniors ? { text: 'Mark the senior faculty, so seniors get duties first.', step: 'faculty' }
    : !active.length ? { text: 'Run the allocation, check it, and save it.', step: 'allocate' }
    : needLetter ? { text: `Generate letters for ${needLetter} examiner(s).`, step: 'letters' }
    : drafts ? { text: `Check and finalise ${drafts} draft letter(s).`, step: 'letters' }
    : unsent ? { text: `Send ${unsent} finalised letter(s) to the college admins.`, step: 'letters' }
    : !published ? { text: 'Everything is ready. Publish the duties to the college admins.', step: 'publish' }
    : null;

  const togglePublish = async () => {
    if (!session) return;
    const msg = published
      ? 'Unpublish? College admins lose access to these duties until you publish again. Letters already sent stay visible.'
      : `Publish? Each college admin will see their faculty's duties and the examiners coming to their college.`;
    if (!confirm(msg)) return;
    setPublishing(true);
    try {
      await setPublished(session.id, !published);
      toast({ title: published ? 'Unpublished' : 'Published' });
      await refreshSessions();
    } catch (e) {
      onError(e);
    } finally {
      setPublishing(false);
    }
  };

  const checklist = [
    { ok: active.length > 0, text: active.length ? `Allocation saved: ${active.length} duties` : 'Save an allocation' },
    { ok: lettersReady, text: examiners.size ? `${finalised.size} of ${examiners.size} examiners have a finalised letter` : 'Letters after the allocation' },
    { ok: examiners.size > 0 && unsent === 0 && sent > 0, text: `${sent} letter(s) sent to college admins${unsent ? `, ${unsent} not sent yet` : ''}`, optional: true },
  ];

  return (
    <div className="space-y-5">
      {/* Title, exam and its status */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1>Duty Allocation</h1>
          <p className="text-sm text-muted-foreground">Practical examiner duties, step by step.</p>
        </div>
        <div className="flex min-w-0 items-center gap-2 lg:w-[460px]">
          {sessions.length > 0 && (
            <Select value={sessionId} onValueChange={(v) => setParams({ s: v, step: tab })}>
              <SelectTrigger className="min-w-0 flex-1" aria-label="Exam"><SelectValue placeholder="Choose an exam" /></SelectTrigger>
              <SelectContent>
                {sessions.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.title}{s.status === 'published' ? ' · published' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {session && (
            <ExamActions
              session={session}
              data={data}
              onRenamed={refreshSessions}
              onCleared={reload}
              onDeleted={async () => {
                dataCache.delete(session.id);
                setParams({});
                setData(EMPTY);
                await refreshSessions();
              }}
              onError={onError}
            />
          )}
          <Button variant={sessions.length ? 'outline' : 'default'} onClick={() => setNewOpen(true)} className="shrink-0">
            <Plus className="mr-1 h-4 w-4" /> New exam
          </Button>
        </div>
      </div>

      {lastError && (
        <Alert variant="destructive">
          <AlertTitle className="flex items-center justify-between gap-2">
            <span>Error at {lastError.at.toLocaleTimeString('en-IN')}</span>
            <Button size="icon" variant="ghost" className="h-6 w-6" aria-label="Close error" onClick={() => setLastError(null)}>
              <X className="h-4 w-4" />
            </Button>
          </AlertTitle>
          <AlertDescription className="select-text break-words">{lastError.message}</AlertDescription>
        </Alert>
      )}

      {!session ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <ClipboardList className="h-10 w-10 text-muted-foreground" />
            <p className="font-medium">No exam yet</p>
            <p className="max-w-sm text-sm text-muted-foreground">Create an exam, then follow the steps: import the files, mark seniors, allocate, make letters and publish.</p>
            <Button onClick={() => setNewOpen(true)}><Plus className="mr-1 h-4 w-4" /> New exam</Button>
          </CardContent>
        </Card>
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          {/* Steps: where each stands, and which one is open */}
          <TabsList className="grid h-auto w-full grid-cols-5 gap-1 bg-muted/60 p-1">
            {steps.map((st, i) => (
              <TabsTrigger
                key={st.id}
                value={st.id}
                className="flex h-auto min-w-0 flex-col items-center gap-0.5 px-1 py-2 data-[state=active]:shadow-sm sm:flex-row sm:items-start sm:gap-2.5 sm:px-3 sm:text-left"
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    st.done ? 'bg-emerald-600 text-white' : 'bg-muted-foreground/15 text-foreground'
                  }`}
                  aria-label={st.done ? 'Done' : undefined}
                >
                  {st.done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold sm:text-sm">{st.label}</span>
                  <span className="hidden truncate text-xs font-normal text-muted-foreground sm:block">{st.status}</span>
                </span>
              </TabsTrigger>
            ))}
          </TabsList>

          {/* The next thing to do */}
          <div className="mt-3 flex flex-col gap-2 rounded-lg border bg-card px-4 py-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
              {next ? (
                <>
                  <Badge variant="secondary" className="shrink-0">Next</Badge>
                  <span className="min-w-0">{next.text}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>All done and published. Changes to duties go through the pencil on the Allocate step; track downloads under Publish.</span>
                </>
              )}
              {loadingData && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-label="Loading" />}
            </div>
            {next && next.step !== tab && (
              <Button size="sm" onClick={() => setTab(next.step)} className="shrink-0 self-start sm:self-auto">
                Go to {steps.find((s) => s.id === next.step)?.label} <ArrowRight className="ml-1 h-4 w-4" />
              </Button>
            )}
          </div>

          <TabsContent value="import" className="mt-5"><ImportTab {...tabProps} rules={rules} onRulesChanged={refreshSessions} /></TabsContent>
          <TabsContent value="faculty" className="mt-5"><FacultyTab {...tabProps} rules={rules} onRulesChanged={refreshSessions} /></TabsContent>
          <TabsContent value="allocate" className="mt-5 space-y-5">
            <RulesTab {...tabProps} rules={rules} onSaved={refreshSessions} />
            <AllocateTab {...tabProps} rules={rules} published={published} session={session} onRulesChanged={refreshSessions} />
          </TabsContent>
          <TabsContent value="letters" className="mt-5">
            <LettersTab {...tabProps} session={session} onSessionSaved={refreshSessions} />
          </TabsContent>
          <TabsContent value="publish" className="mt-5 space-y-5">
            <Card>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {published ? 'Published' : 'Publish to college admins'}
                  <Badge variant={published ? 'default' : 'outline'}>{published ? 'Live' : 'Not published'}</Badge>
                </CardTitle>
                <CardDescription>
                  Once published, each college admin sees their faculty's duties and the examiners coming to their college. Letters are sent separately, from the Letters step.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="space-y-2 text-sm">
                  {checklist.map((c) => (
                    <li key={c.text} className="flex items-start gap-2">
                      {c.ok
                        ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                        : <span className={`mt-1 h-3 w-3 shrink-0 rounded-full border-2 ${c.optional ? 'border-muted-foreground/40' : 'border-amber-500'}`} />}
                      <span className={c.ok ? '' : 'text-muted-foreground'}>{c.text}{!c.ok && c.optional ? ' (optional)' : ''}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant={published ? 'outline' : 'default'}
                    onClick={togglePublish}
                    disabled={publishing || (!published && (notReady > 0 || examiners.size === 0))}
                  >
                    {publishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : published ? <GlobeLock className="mr-2 h-4 w-4" /> : <Globe className="mr-2 h-4 w-4" />}
                    {published ? 'Unpublish' : 'Publish'}
                  </Button>
                  <ComingViewDialog sessionId={session.id} data={data} rules={rules} onSaved={refreshSessions} onError={onError} />
                </div>
                {!published && examiners.size > 0 && notReady > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {notReady} examiner(s) still need a finalised letter.{' '}
                    <button type="button" className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => setTab('letters')}>Go to Letters</button>
                  </p>
                )}
              </CardContent>
            </Card>

            <Tabs value={view} onValueChange={setView}>
              <TabsList>
                <TabsTrigger value="downloads" className="gap-2"><Download className="h-4 w-4" /> Downloads</TabsTrigger>
                <TabsTrigger value="cancellations" className="gap-2">
                  <Ban className="h-4 w-4" /> Cancellations
                  {cancelledCount > 0 && <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">{cancelledCount}</Badge>}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="downloads" className="mt-4"><DownloadsTab {...tabProps} title={session.title} /></TabsContent>
              <TabsContent value="cancellations" className="mt-4"><CancellationsTab {...tabProps} title={session.title} /></TabsContent>
            </Tabs>
          </TabsContent>
        </Tabs>
      )}

      <Dialog open={newOpen} onOpenChange={(o) => { setNewOpen(o); if (!o) setNewTitle(''); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New exam</DialogTitle>
            <DialogDescription>Letter format, rate and the chairperson and coordinators carry over from the previous exam.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="new-exam">Name</Label>
            <Input
              id="new-exam"
              autoFocus
              placeholder="e.g. BCA Sem 5 Nov 2026"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && create()}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={!newTitle.trim() || creating}>
              {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
