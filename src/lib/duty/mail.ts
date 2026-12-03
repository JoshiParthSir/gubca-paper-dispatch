// Emailing duty letters to college admins, from the chairperson's mail
// account. The account (and its encrypted password) lives on the server;
// the browser only fills the email text and draws the letter PDFs.

import { callEdgeFunction } from '@/lib/edge';
import { fillPlaceholders, rowCentre, type LetterContent } from './letter';
import { EXAMINERS_MARK, mailHtml, myDutiesUrl } from './mailHtml';
import type { Contacts, PersonDetails } from './letterSettings';

/** "Dr. A Sharma, Principal, LJCCA, 98765 43210, a@x.in" for the plain text. */
const personLine = (p: PersonDetails) => [p.name, p.designation, p.college, p.phone, p.email].map((x) => x.trim()).filter(Boolean).join(', ');

function contactsText(c: Pick<Contacts, 'chairperson' | 'coordinators' | 'email'>): string {
  const lines: string[] = [];
  if (c.chairperson.name.trim()) lines.push(`Chairperson: ${personLine(c.chairperson)}`);
  for (const co of c.coordinators.filter((x) => x.name.trim())) lines.push(`Coordinator: ${personLine(co)}`);
  if (c.email.trim()) lines.push(`Examination email: ${c.email.trim()}`);
  return lines.length ? `\n\nFor any query, please contact:\n${lines.join('\n')}` : '';
}

/** The app's address in emails (button, link and logo), whichever address the app was opened from. */
export const LIVE_APP_URL = 'https://paperdispatch.app';

export const appUrl = (): string => LIVE_APP_URL;

const FN = 'send-duty-emails';

export interface MailSettings {
  from_name: string;
  from_email: string;
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  subject_template: string;
  body_template: string;
  /** A password is saved (it is never sent back). */
  has_password: boolean;
  /** The server has its encryption key. */
  key_configured: boolean;
  updated_at: string | null;
}

export const DEFAULT_MAIL_SUBJECT = 'Duty letters: {{examName}}, BS (B.C.A.) {{semester}}, {{examMonth}} - {{college}}';

export const DEFAULT_MAIL_BODY = `Respected Sir / Madam,

Please find attached the duty letters of {{count}} faculty member(s) of {{collegeName}}, appointed as examiners for the {{examName}} of BS (B.C.A.) {{semester}} NEP 2020, {{examMonth}}, Gujarat University:

{{examiners}}

Kindly hand over each letter to the faculty member concerned and relieve them on the dates of their duty. The letters can also be downloaded from the My Duties page of Paper Dispatch.

Regards,
{{chairperson}}
Chairperson, BCA Practical Examinations
Gujarat University`;

/** Placeholders the email template may use, shown under the template boxes. */
export const MAIL_PLACEHOLDERS = ['{{college}}', '{{collegeName}}', '{{examName}}', '{{semester}}', '{{examMonth}}', '{{count}}', '{{examiners}}', '{{chairperson}}'] as const;

const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/** "1. Prof. Punam Shah - 07 Dec 2026, DCMBCA (Data Analytics Using Tableau); …" */
export function examinerLines(letters: readonly LetterContent[]): string {
  return letters
    .map((l, i) => {
      const duties = l.duties
        .filter((d) => !d.cancelled)
        .map((d) => `${fmt(d.date)}, ${rowCentre(d)}${d.panel ? ` Panel ${d.panel}` : ''} (${d.subject || d.subjectCode})`)
        .join('; ');
      return `${i + 1}. ${`${l.to.title} ${l.to.name}`.trim()}${duties ? ` - ${duties}` : ''}`;
    })
    .join('\n');
}

export interface CollegeMailInput {
  subjectTemplate: string;
  bodyTemplate: string;
  college: { code: string; fullName: string };
  letters: readonly LetterContent[];
  exam: { examName: string; semesterLabel: string; examMonth: string };
  chairperson: string;
  /** The app's address for the button and logo; this site by default. */
  appUrl?: string;
  /** Chairperson and coordinators, shown at the end of the email. */
  contacts?: Pick<Contacts, 'chairperson' | 'coordinators' | 'email'>;
}

/** Subject, plain text and designed HTML of one college's email, from the templates. */
export function buildCollegeMail(input: CollegeMailInput): { subject: string; body: string; html: string } {
  const values: Record<string, string> = {
    college: input.college.code,
    collegeName: input.college.fullName || input.college.code,
    examName: input.exam.examName,
    semester: input.exam.semesterLabel,
    examMonth: input.exam.examMonth,
    count: String(input.letters.length),
    examiners: examinerLines(input.letters),
    chairperson: input.chairperson,
  };
  const template = input.bodyTemplate.trim() || DEFAULT_MAIL_BODY;
  const app = input.appUrl ?? appUrl();
  const body = fillPlaceholders(template, values);
  return {
    subject: fillPlaceholders(input.subjectTemplate.trim() || DEFAULT_MAIL_SUBJECT, values).replace(/\s+/g, ' ').trim(),
    // The plain text gets the link too, for mail apps that show no design.
    body: `${body}\n\nView and download the letters: ${myDutiesUrl(app)}${input.contacts ? contactsText(input.contacts) : ''}`,
    html: mailHtml(fillPlaceholders(template, { ...values, examiners: EXAMINERS_MARK }), { ...input, appUrl: app }),
  };
}

/** A PDF as base64, to attach. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const getMailSettings = () => callEdgeFunction<MailSettings>(FN, { action: 'get-settings' });

export const saveMailSettings = (s: Omit<MailSettings, 'has_password' | 'key_configured' | 'updated_at'> & { password?: string }) =>
  callEdgeFunction<MailSettings>(FN, { action: 'save-settings', ...s });

export const sendTestMail = () => callEdgeFunction<{ ok: boolean; to: string }>(FN, { action: 'test' });

export interface Recipients {
  emails: string[];
  /** account: college admin accounts; form: the email the college gave in the form. */
  source: 'account' | 'form';
}

export const getRecipients = (sessionId: string) =>
  callEdgeFunction<{ recipients: Record<string, Recipients> }>(FN, { action: 'recipients', session_id: sessionId }).then((r) => r.recipients);

export const sendCollegeMail = (p: {
  sessionId: string;
  collegeDataId: string;
  letterIds: string[];
  attachments: { filename: string; content: string }[];
  subject: string;
  body: string;
  /** The designed version; the server falls back to the plain text without it. */
  html?: string;
}) =>
  callEdgeFunction<{ ok: boolean; to: string[] }>(FN, {
    action: 'send',
    session_id: p.sessionId,
    college_data_id: p.collegeDataId,
    letter_ids: p.letterIds,
    attachments: p.attachments,
    subject: p.subject,
    body: p.body,
    html: p.html,
  });
