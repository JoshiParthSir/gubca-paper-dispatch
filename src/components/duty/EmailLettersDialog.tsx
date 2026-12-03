// Email the finalised duty letters to college admins: all colleges or the
// ones ticked. Each college gets one email, from the chairperson's mail
// account (Settings), with its own faculty's letters attached as PDFs.

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { CheckCircle2, Loader2, Mail, XCircle } from 'lucide-react';
import { letterFileNames, type LetterContent } from '@/lib/duty/letter';
import type { Contacts } from '@/lib/duty/letterSettings';
import {
  blobToBase64, buildCollegeMail, getMailSettings, getRecipients, sendCollegeMail, type MailSettings, type Recipients,
} from '@/lib/duty/mail';

export interface EmailLetter {
  id: string;
  content: LetterContent;
  collegeDataId: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  /** Finalised letters, each with the examiner's own college. */
  letters: readonly EmailLetter[];
  colleges: readonly { id: string; code: string; full_name: string | null; raw_name: string }[];
  exam: { examName: string; semesterLabel: string; examMonth: string };
  chairperson: string;
  /** Chairperson and coordinators, shown at the end of each email. */
  contacts?: Pick<Contacts, 'chairperson' | 'coordinators' | 'email'>;
  /** After sending: reload (letters are now marked sent). */
  onDone: () => Promise<void>;
}

type Status = { state: 'sending' | 'sent' | 'failed'; message?: string };

export function EmailLettersDialog({ open, onClose, sessionId, letters, colleges, exam, chairperson, contacts, onDone }: Props) {
  const [settings, setSettings] = useState<MailSettings | null>(null);
  const [recipients, setRecipients] = useState<Record<string, Recipients>>({});
  const [lastSent, setLastSent] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [sending, setSending] = useState(false);

  // One group per college that has finalised letters.
  const groups = useMemo(() => {
    const m = new Map<string, EmailLetter[]>();
    for (const l of letters) {
      if (!m.has(l.collegeDataId)) m.set(l.collegeDataId, []);
      m.get(l.collegeDataId)!.push(l);
    }
    return [...m]
      .map(([id, list]) => {
        const c = colleges.find((x) => x.id === id);
        return {
          id,
          code: c?.code ?? '?',
          fullName: c?.full_name?.trim() || (c && c.raw_name !== c.code ? c.raw_name : '') || c?.code || '',
          letters: [...list].sort((a, b) => a.content.to.name.localeCompare(b.content.to.name)),
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [letters, colleges]);

  useEffect(() => {
    if (!open) return;
    setStatus({});
    setLoadError('');
    setLoading(true);
    Promise.all([
      getMailSettings(),
      getRecipients(sessionId),
      supabase.from('duty_email_log').select('college_data_id, sent_at').eq('session_id', sessionId).eq('status', 'sent').order('sent_at', { ascending: false }),
    ])
      .then(([s, r, log]) => {
        setSettings(s);
        setRecipients(r);
        const last: Record<string, string> = {};
        for (const row of log.data ?? []) if (row.college_data_id && !last[row.college_data_id]) last[row.college_data_id] = row.sent_at;
        setLastSent(last);
        // Ticked by default: colleges not emailed yet that have someone to send to.
        setPicked(new Set(groups.filter((g) => r[g.id]?.emails.length && !last[g.id]).map((g) => g.id)));
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [open, sessionId, groups]);

  const ready = !!settings?.has_password && !!settings.from_email;
  const sendable = groups.filter((g) => recipients[g.id]?.emails.length);
  const chosen = sendable.filter((g) => picked.has(g.id));
  const preview = chosen[0] ?? sendable[0];
  /** `appUrl` only for the preview: this site's own logo, which its security rules allow. */
  const mailFor = (g: (typeof groups)[number], appUrl?: string) =>
    buildCollegeMail({
      subjectTemplate: settings?.subject_template ?? '',
      bodyTemplate: settings?.body_template ?? '',
      college: { code: g.code, fullName: g.fullName },
      letters: g.letters.map((l) => l.content),
      exam,
      chairperson,
      contacts,
      appUrl,
    });

  const send = async () => {
    if (!chosen.length) return;
    if (!confirm(`Email duty letters to ${chosen.length} college(s) from ${settings?.from_email}?`)) return;
    setSending(true);
    const { renderLetterPdf } = await import('@/lib/duty/pdf');
    for (const g of chosen) {
      setStatus((s) => ({ ...s, [g.id]: { state: 'sending' } }));
      try {
        const names = letterFileNames(g.letters.map((l) => l.content));
        const attachments = [];
        for (let i = 0; i < g.letters.length; i++) {
          attachments.push({ filename: names[i], content: await blobToBase64(await renderLetterPdf(g.letters[i].content)) });
        }
        const { subject, body, html } = mailFor(g);
        const r = await sendCollegeMail({ sessionId, collegeDataId: g.id, letterIds: g.letters.map((l) => l.id), attachments, subject, body, html });
        setStatus((s) => ({ ...s, [g.id]: { state: 'sent', message: `to ${r.to.join(', ')}` } }));
        setLastSent((m) => ({ ...m, [g.id]: new Date().toISOString() }));
      } catch (e) {
        setStatus((s) => ({ ...s, [g.id]: { state: 'failed', message: e instanceof Error ? e.message : String(e) } }));
        // A refused login fails for every college: stop instead of repeating it.
        if (/App Password|username or password|encryption key|not set up|Set up the sending/i.test(String(e))) break;
      }
    }
    setSending(false);
    await onDone();
  };

  const sentCount = Object.values(status).filter((s) => s.state === 'sent').length;
  const failedCount = Object.values(status).filter((s) => s.state === 'failed').length;
  const fmtWhen = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !sending) onClose(); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Mail className="h-5 w-5" /> Email letters to college admins</DialogTitle>
          <DialogDescription>
            Each college gets one email with its own faculty's finalised duty letters attached. The letters are also marked as sent, so the college admin sees them on My Duties.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : loadError ? (
          <Alert variant="destructive"><AlertTitle>Email is not available</AlertTitle><AlertDescription>{loadError}</AlertDescription></Alert>
        ) : !ready ? (
          <Alert>
            <AlertTitle>Set up the sending email first</AlertTitle>
            <AlertDescription>
              Add the email account and its App Password in <Link to="/dashboard/settings" className="underline">Settings, Email for duty letters</Link>, then come back.
            </AlertDescription>
          </Alert>
        ) : !groups.length ? (
          <p className="text-sm text-muted-foreground">No finalised letters yet. Finalise the letters first.</p>
        ) : (
          <div className="space-y-4">
            <p className="text-sm">From <b className="[overflow-wrap:anywhere]">{settings!.from_name ? `${settings!.from_name} <${settings!.from_email}>` : settings!.from_email}</b></p>

            <label className="flex min-h-11 items-center gap-3 rounded-md border p-2 text-sm font-medium">
              <Checkbox
                checked={sendable.length > 0 && chosen.length === sendable.length}
                onCheckedChange={(v) => setPicked(v === true ? new Set(sendable.map((g) => g.id)) : new Set())}
                disabled={sending}
              />
              All colleges ({sendable.length})
            </label>

            <ul className="space-y-2">
              {groups.map((g) => {
                const r = recipients[g.id];
                const st = status[g.id];
                const none = !r?.emails.length;
                return (
                  <li key={g.id} className={`rounded-md border p-3 text-sm ${none ? 'opacity-70' : ''}`}>
                    <label className="flex items-start gap-3">
                      <Checkbox
                        className="mt-0.5"
                        checked={picked.has(g.id)}
                        disabled={none || sending}
                        onCheckedChange={(v) => setPicked((s) => { const n = new Set(s); if (v === true) n.add(g.id); else n.delete(g.id); return n; })}
                      />
                      <span className="min-w-0 flex-1 space-y-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <b>{g.code}</b>
                          <Badge variant="secondary">{g.letters.length} letter(s)</Badge>
                          {lastSent[g.id] && <Badge variant="outline">Emailed {fmtWhen(lastSent[g.id])}</Badge>}
                        </span>
                        <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {none
                            ? 'No college admin account and no email in the form: cannot be emailed.'
                            : `To ${r.emails.join(', ')}${r.source === 'form' ? ' (email from the form; the college has no admin account)' : ''}`}
                        </span>
                        <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{g.letters.map((l) => l.content.to.name).join(', ')}</span>
                        {st && (
                          <span className={`flex items-start gap-1 text-xs ${st.state === 'failed' ? 'text-destructive' : st.state === 'sent' ? 'text-green-700 dark:text-green-400' : ''}`}>
                            {st.state === 'sending' && <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin" />}
                            {st.state === 'sent' && <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />}
                            {st.state === 'failed' && <XCircle className="mt-0.5 h-3 w-3 shrink-0" />}
                            <span className="[overflow-wrap:anywhere]">{st.state === 'sending' ? 'Sending…' : st.state === 'sent' ? `Sent ${st.message ?? ''}` : st.message}</span>
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>

            {preview && (
              <details className="rounded-md border p-3 text-sm">
                <summary className="cursor-pointer font-medium">Preview the email for {preview.code}</summary>
                <p className="mt-2 font-medium [overflow-wrap:anywhere]">{mailFor(preview).subject}</p>
                {/* Shown as the college admin will see it; scripts cannot run in it. */}
                <iframe
                  title={`Email preview for ${preview.code}`}
                  srcDoc={mailFor(preview, window.location.origin).html}
                  sandbox=""
                  className="mt-2 h-[460px] w-full rounded-md border bg-white"
                />
                <p className="mt-2 text-xs text-muted-foreground">Attached: {letterFileNames(preview.letters.map((l) => l.content)).join(', ')}. Change the template in Settings.</p>
              </details>
            )}

            {(sentCount > 0 || failedCount > 0) && !sending && (
              <p className="text-sm">{sentCount} sent{failedCount ? `, ${failedCount} failed` : ''}.</p>
            )}
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose} disabled={sending}>Close</Button>
          {ready && groups.length > 0 && (
            <Button onClick={send} disabled={!chosen.length || sending}>
              {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
              Send email{chosen.length ? ` (${chosen.length})` : ''}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
