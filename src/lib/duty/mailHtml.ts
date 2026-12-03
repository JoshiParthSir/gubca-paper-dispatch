// The designed HTML version of the duty-letter email. Tables and inline
// styles only: Gmail and Outlook drop <style> blocks and modern layout.
// Every value is escaped; the plain-text version is sent alongside.

import { rowCentre, type LetterContent } from './letter';
import type { Contacts, PersonDetails } from './letterSettings';

/** Stands in for {{examiners}} in the filled template; replaced by the table. */
export const EXAMINERS_MARK = '\u0000EXAMINERS\u0000';

export interface MailHtmlInput {
  college: { code: string; fullName: string };
  letters: readonly LetterContent[];
  exam: { examName: string; semesterLabel: string; examMonth: string };
  chairperson: string;
  /** Chairperson (left) and coordinators (right) shown at the end; left out when not given. */
  contacts?: Pick<Contacts, 'chairperson' | 'coordinators' | 'email'>;
  /** The app's address, e.g. https://paperdispatch.app (for the button and the logo). */
  appUrl: string;
}

/** Where college admins see and download their letters. */
export const myDutiesUrl = (appUrl: string) => `${appUrl.replace(/\/+$/, '')}/dashboard/my-duties`;

const C = {
  navy: '#1b2f52',
  gold: '#c9a227',
  ink: '#1f2937',
  muted: '#6b7280',
  line: '#e5e7eb',
  soft: '#f8fafc',
  page: '#eef1f5',
};
const FONT = "font-family:'Segoe UI',Roboto,Arial,Helvetica,sans-serif";

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ESC[c]);

const fmtLong = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });

/** The examiners and their duties: one row per duty, the name on its first row. */
function examinerTable(letters: readonly LetterContent[]): string {
  const th = (t: string) =>
    `<th align="left" style="${FONT};font-size:11px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;color:${C.muted};padding:10px 12px;border-bottom:2px solid ${C.line};background:${C.soft}">${t}</th>`;
  const rows = letters.flatMap((l, i) => {
    const duties = l.duties.filter((d) => !d.cancelled);
    const name = esc(`${l.to.title} ${l.to.name}`.trim());
    const top = i ? `border-top:1px solid ${C.line};` : '';
    const td = (t: string, extra = '') =>
      `<td valign="top" style="${FONT};font-size:14px;line-height:1.4;color:${C.ink};padding:9px 12px;${extra}">${t}</td>`;
    if (!duties.length) {
      return [`<tr>${td(String(i + 1), `${top}color:${C.muted}`)}${td(`<b>${name}</b>`, top)}${td('–', top)}${td('–', top)}${td('–', top)}</tr>`];
    }
    return duties.map((d, j) => {
      const b = j ? '' : top;
      return `<tr>${td(j ? '' : String(i + 1), `${b}color:${C.muted};width:24px`)}`
        + `${td(j ? '' : `<b>${name}</b>`, b)}`
        + `${td(esc(fmtLong(d.date)), `${b}white-space:nowrap`)}`
        + `${td(`<b style="color:${C.navy}">${esc(rowCentre(d))}</b>`, b)}`
        + `${td(esc(d.subject || d.subjectCode) + (d.panel ? ` <span style="color:${C.muted}">· Panel ${d.panel}</span>` : ''), b)}</tr>`;
    });
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border:1px solid ${C.line};border-radius:8px;margin:4px 0 20px">`
    + `<tr>${th('#')}${th('Examiner')}${th('Date')}${th('Centre')}${th('Subject')}</tr>${rows.join('')}</table>`;
}

/** One person: name, then designation, college, phone and email on their own lines. */
function personBlock(p: PersonDetails): string {
  const line = (t: string, extra = '') => `<div style="${FONT};font-size:13px;line-height:1.55;color:${C.ink};${extra}">${t}</div>`;
  const phone = p.phone.trim();
  const email = p.email.trim();
  return `<div style="margin:0 0 12px">`
    + `<div style="${FONT};font-size:15px;font-weight:700;color:${C.navy}">${esc(p.name.trim())}</div>`
    + (p.designation.trim() ? line(esc(p.designation.trim()), `color:${C.muted}`) : '')
    + (p.college.trim() ? line(esc(p.college.trim()), `color:${C.muted}`) : '')
    + (phone ? line(`Phone: <a href="tel:${esc(phone.replace(/[^\d+]/g, ''))}" style="color:${C.ink};text-decoration:none">${esc(phone)}</a>`) : '')
    + (email ? line(`Email: <a href="mailto:${esc(email)}" style="color:${C.navy}">${esc(email)}</a>`) : '')
    + `</div>`;
}

/**
 * Chairperson on the left, coordinators on the right. Two columns side by
 * side on a computer that stack on a phone (inline-block, no media queries).
 */
function contactsBlock(c: NonNullable<MailHtmlInput['contacts']>): string {
  const chair = c.chairperson.name.trim() ? c.chairperson : null;
  const coords = c.coordinators.filter((x) => x.name.trim());
  if (!chair && !coords.length) return '';
  const label = (t: string) =>
    `<div style="${FONT};font-size:11px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:${C.gold};margin:0 0 8px">${t}</div>`;
  const col = (html: string) =>
    `<div style="display:inline-block;vertical-align:top;width:100%;max-width:300px;margin:0 0 4px">${html}</div>`;
  const left = chair ? col(label('Chairperson') + personBlock(chair)) : '';
  const right = coords.length ? col(label(coords.length > 1 ? 'Coordinators' : 'Coordinator') + coords.map(personBlock).join('')) : '';
  const office = c.email.trim()
    ? `<div style="${FONT};font-size:13px;color:${C.muted};border-top:1px solid ${C.line};padding-top:12px;margin-top:4px">Examination email: <a href="mailto:${esc(c.email.trim())}" style="color:${C.navy}">${esc(c.email.trim())}</a></div>`
    : '';
  return `<tr><td style="padding:0 32px 24px">
    <div style="${FONT};font-size:14px;font-weight:600;color:${C.ink};margin:0 0 12px">For any query, please contact</div>
    <div style="font-size:0">${left}${chair && coords.length ? '<div style="display:inline-block;width:16px"></div>' : ''}${right}</div>
    ${office}
  </td></tr>`;
}

const para = (html: string) => `<p style="${FONT};font-size:15px;line-height:1.65;color:${C.ink};margin:0 0 16px">${html}</p>`;
const textPara = (t: string) => (t.trim() ? para(esc(t.trim()).replace(/\n/g, '<br>')) : '');

/**
 * The whole email around the filled template: a header band, the college,
 * the text (with {{examiners}} as a table), the attachment note and a footer.
 * `filled` is the template with EXAMINERS_MARK where the list goes.
 */
export function mailHtml(filled: string, input: MailHtmlInput): string {
  const body = filled
    .split(/\n{2,}/)
    .map((p) => (p.includes(EXAMINERS_MARK)
      ? p.split(EXAMINERS_MARK).map((part, i) => (i ? examinerTable(input.letters) : '') + textPara(part)).join('')
      : textPara(p)))
    .join('');
  const n = input.letters.length;
  const sub = [input.exam.examName, input.exam.semesterLabel && `BS (B.C.A.) ${input.exam.semesterLabel}`, input.exam.examMonth]
    .filter(Boolean)
    .map((x) => esc(String(x)))
    .join(' &nbsp;·&nbsp; ');
  const app = input.appUrl.replace(/\/+$/, '');
  const link = myDutiesUrl(app);
  const full = input.college.fullName || input.college.code;
  const collegeText = esc(full) + (full !== input.college.code ? ` <span style="color:${C.muted};font-weight:400">(${esc(input.college.code)})</span>` : '');

  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>Duty letters</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ${C.line}">
  <tr><td style="padding:20px 32px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td valign="middle" style="padding-right:16px"><img src="${esc(app)}/gu-logo.png" width="64" height="80" alt="Gujarat University" style="display:block;border:0;width:64px;height:80px"></td>
      <td valign="middle">
        <div style="${FONT};font-size:19px;font-weight:700;letter-spacing:1px;color:${C.navy}">GUJARAT UNIVERSITY</div>
        <div style="${FONT};font-size:13px;color:${C.muted};margin-top:3px">BS (B.C.A.) Practical Examinations</div>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="background:${C.navy};padding:20px 32px 18px;border-bottom:4px solid ${C.gold}">
    <div style="${FONT};font-size:21px;font-weight:700;line-height:1.3;color:#ffffff">Practical Examiner Duty Letters</div>
    ${sub ? `<div style="${FONT};font-size:14px;color:#cbd5e1;margin-top:6px">${sub}</div>` : ''}
  </td></tr>
  <tr><td style="padding:24px 32px 4px">
    <div style="${FONT};font-size:12px;text-transform:uppercase;letter-spacing:1px;color:${C.muted};margin-bottom:4px">College</div>
    <div style="${FONT};font-size:16px;font-weight:600;color:${C.navy};padding-bottom:18px;margin-bottom:22px;border-bottom:1px solid ${C.line}">${collegeText}</div>
    ${body}
  </td></tr>
  <tr><td style="padding:4px 32px 24px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="background:${C.navy};border-radius:8px">
        <a href="${esc(link)}" target="_blank" style="${FONT};display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">View and download the letters &rarr;</a>
      </td>
    </tr></table>
    <div style="${FONT};font-size:12px;color:${C.muted};margin-top:8px">Sign in with your college admin account. Link: <a href="${esc(link)}" style="color:${C.navy}">${esc(link)}</a></div>
  </td></tr>
  <tr><td style="padding:0 32px 28px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf7e9;border:1px solid #efe3b8;border-left:4px solid ${C.gold};border-radius:8px"><tr>
      <td style="${FONT};font-size:14px;line-height:1.55;color:${C.ink};padding:14px 16px">
        <b>${n} duty letter${n === 1 ? '' : 's'} attached</b> as PDF, one per examiner.<br>
        <span style="color:${C.muted};font-size:13px">They can also be downloaded any time from the <b>My Duties</b> page of Paper Dispatch.</span>
      </td>
    </tr></table>
  </td></tr>
  ${input.contacts ? contactsBlock(input.contacts) : ''}
  <tr><td style="background:${C.soft};border-top:1px solid ${C.line};padding:16px 32px">
    <div style="${FONT};font-size:12px;line-height:1.6;color:${C.muted}">Sent on behalf of ${esc(input.chairperson || 'the Chairperson')}, Chairperson, BCA Practical Examinations, Gujarat University.</div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}
