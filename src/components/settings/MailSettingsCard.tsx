// Chairperson settings: the email account duty letters are sent from, and
// the email template. The password goes to the server once, is stored
// encrypted there, and is never shown or sent back.

import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { Eye, EyeOff, Loader2, Mail, Save, Send } from 'lucide-react';
import {
  DEFAULT_MAIL_BODY, DEFAULT_MAIL_SUBJECT, MAIL_PLACEHOLDERS, getMailSettings, saveMailSettings, sendTestMail, type MailSettings,
} from '@/lib/duty/mail';

const EMPTY = { from_name: '', from_email: '', smtp_host: 'smtp.gmail.com', smtp_port: 465, smtp_user: '', subject_template: DEFAULT_MAIL_SUBJECT, body_template: DEFAULT_MAIL_BODY };

export function MailSettingsCard() {
  const { toast } = useToast();
  const [form, setForm] = useState(EMPTY);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saved, setSaved] = useState<MailSettings | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<'' | 'load' | 'save' | 'test'>('load');

  useEffect(() => {
    getMailSettings()
      .then((s) => {
        setSaved(s);
        setForm({
          from_name: s.from_name,
          from_email: s.from_email,
          smtp_host: s.smtp_host || 'smtp.gmail.com',
          smtp_port: s.smtp_port || 465,
          smtp_user: s.smtp_user,
          subject_template: s.subject_template || DEFAULT_MAIL_SUBJECT,
          body_template: s.body_template || DEFAULT_MAIL_BODY,
        });
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(''));
  }, []);

  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.from_email.trim());
  const needPassword = !saved?.has_password && !password;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    try {
      const s = await saveMailSettings({ ...form, smtp_user: form.smtp_user.trim() || form.from_email.trim(), password: password || undefined });
      setSaved(s);
      setPassword('');
      toast({ title: 'Email settings saved', description: s.has_password ? 'The password is stored encrypted on the server.' : undefined });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Not saved', description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy('');
    }
  };

  const test = async () => {
    setBusy('test');
    try {
      const r = await sendTestMail();
      toast({ title: 'Test email sent', description: `Check the inbox of ${r.to}.` });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Test email failed', description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy('');
    }
  };

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5" /> Email for duty letters</CardTitle>
        <CardDescription>
          The account duty letters are emailed from (Duty Allocation, Letters tab, "Email to college admins"). Only the chairperson can see or use it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {busy === 'load' ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : loadError ? (
          <Alert variant="destructive">
            <AlertTitle>Email sending is not set up on the server yet</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : (
          <form onSubmit={save} className="space-y-5">
            {saved && !saved.key_configured && (
              <Alert variant="destructive">
                <AlertTitle>Encryption key missing on the server</AlertTitle>
                <AlertDescription>The password cannot be saved until the DUTY_MAIL_KEY secret is set for the send-duty-emails function.</AlertDescription>
              </Alert>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="m-from-name">Sender name</Label>
                <Input id="m-from-name" value={form.from_name} onChange={(e) => set('from_name', e.target.value)} placeholder="BCA Practical Examinations, Gujarat University" />
                <p className="text-xs text-muted-foreground">Shown to the college admin as who the email is from.</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="m-from-email">Sender email</Label>
                <Input id="m-from-email" type="email" autoComplete="email" value={form.from_email} onChange={(e) => set('from_email', e.target.value)} placeholder="guniv.bca.exam@gmail.com" aria-invalid={!!form.from_email && !emailOk} />
                {form.from_email && !emailOk && <p className="text-xs text-destructive">Enter a valid email address.</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="m-user">Username</Label>
                <Input id="m-user" autoComplete="username" value={form.smtp_user} onChange={(e) => set('smtp_user', e.target.value)} placeholder={form.from_email || 'Usually the same as the sender email'} />
                <p className="text-xs text-muted-foreground">Leave empty to use the sender email.</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="m-pass">Password (App Password)</Label>
                <div className="flex gap-2">
                  <Input
                    id="m-pass"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={saved?.has_password ? 'Saved (encrypted). Type only to change it.' : 'Enter once'}
                    className="min-w-0 flex-1"
                  />
                  <Button type="button" variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {saved?.has_password ? <Badge variant="secondary" className="mr-1">Saved, encrypted</Badge> : null}
                  Gmail: your normal password will not work. Turn on 2-Step Verification, then create an App Password at{' '}
                  <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer" className="underline">myaccount.google.com/apppasswords</a>{' '}
                  and paste its 16 letters here (spaces are fine).
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="m-host">Mail server (SMTP)</Label>
                <Input id="m-host" value={form.smtp_host} onChange={(e) => set('smtp_host', e.target.value)} placeholder="smtp.gmail.com" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="m-port">Port</Label>
                <Input id="m-port" type="number" inputMode="numeric" value={form.smtp_port} onChange={(e) => set('smtp_port', Number(e.target.value) || 465)} />
                <p className="text-xs text-muted-foreground">465 (SSL). Ports 25 and 587 are blocked on the server.</p>
              </div>
            </div>

            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Email template</legend>
              <div className="space-y-1">
                <Label htmlFor="m-subject">Subject</Label>
                <Input id="m-subject" value={form.subject_template} onChange={(e) => set('subject_template', e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="m-body">Message</Label>
                <Textarea id="m-body" value={form.body_template} onChange={(e) => set('body_template', e.target.value)} rows={14} className="min-h-48 [field-sizing:content]" />
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  Filled in for each college: {MAIL_PLACEHOLDERS.join(', ')}. {'{{examiners}}'} lists each faculty member with their duty dates and centres. The duty letters are attached as PDFs.
                </p>
                <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setForm((f) => ({ ...f, subject_template: DEFAULT_MAIL_SUBJECT, body_template: DEFAULT_MAIL_BODY }))}>
                  Reset to the default template
                </Button>
              </div>
            </fieldset>

            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={!emailOk || needPassword || busy !== ''}>
                {busy === 'save' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save
              </Button>
              <Button type="button" variant="outline" onClick={test} disabled={!saved?.has_password || busy !== ''}>
                {busy === 'test' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />} Send test email to myself
              </Button>
            </div>
            {needPassword && <p className="text-xs text-muted-foreground">Enter the password once to save.</p>}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
