// @ts-nocheck
// Emails duty letters to college admins from the chairperson's own mail
// account, and keeps that account's settings.
//
// Actions (POST JSON { action, ... }), chairperson only:
//   get-settings   the mail settings, never the password (only whether one is saved)
//   save-settings  save them; a new password is encrypted (AES-256-GCM, key in
//                  the DUTY_MAIL_KEY secret) before it is stored
//   test           send a test email to the sender address
//   recipients     who would receive each college's email, for one exam
//   send           one college: email its admins the given letter PDFs, mark
//                  those letters sent (visible on their My Duties page), log it
//
// Recipients are always worked out here (college admin accounts of the
// college, else the email the college gave in the form), never taken from
// the browser, so the account cannot be used to mail anyone else.
import nodemailer from 'npm:nodemailer@6.9.16'
import { EMAIL_REGEX, HttpError, adminClient, handler, json, readJson, requireChairperson } from '../_shared/utils.ts'
import { decryptSecret, encryptSecret, importKey } from '../_shared/secretBox.ts'

const MAX_ATTACHMENTS = 60
const MAX_TOTAL_BYTES = 15 * 1024 * 1024

const clip = (v: unknown, n: number) => String(v ?? '').trim().substring(0, n)

async function loadSettings(admin) {
  const { data, error } = await admin.from('duty_mail_settings').select('*').eq('id', 1).maybeSingle()
  if (error) throw new HttpError(500, `Could not read the mail settings: ${error.message}`)
  return data
}

function publicSettings(s) {
  return {
    from_name: s?.from_name ?? '',
    from_email: s?.from_email ?? '',
    smtp_host: s?.smtp_host ?? 'smtp.gmail.com',
    smtp_port: s?.smtp_port ?? 465,
    smtp_user: s?.smtp_user ?? '',
    subject_template: s?.subject_template ?? '',
    body_template: s?.body_template ?? '',
    has_password: !!s?.password_enc,
    key_configured: !!Deno.env.get('DUTY_MAIL_KEY'),
    updated_at: s?.updated_at ?? null,
  }
}

async function transport(admin) {
  const s = await loadSettings(admin)
  if (!s?.from_email || !s?.smtp_host || !s?.smtp_user || !s?.password_enc) {
    throw new HttpError(400, 'Set up the sending email account first (Settings -> Email for duty letters).')
  }
  const key = await importKey(Deno.env.get('DUTY_MAIL_KEY'))
  const pass = await decryptSecret(key, s.password_enc)
  const port = Number(s.smtp_port) || 465
  const t = nodemailer.createTransport({
    host: s.smtp_host,
    port,
    secure: port === 465,
    auth: { user: s.smtp_user, pass },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 60000,
  })
  const from = s.from_name ? `"${s.from_name.replace(/"/g, "'")}" <${s.from_email}>` : s.from_email
  return { t, from, settings: s }
}

/** Plain text to simple HTML: escaped, paragraphs and line breaks kept. */
function toHtml(text: string) {
  const esc = text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${
    esc.split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px">${p.replace(/\n/g, '<br>')}</p>`).join('')
  }</div>`
}

/** Mail errors in words the chairperson can act on. */
function mailError(e) {
  const m = String(e?.message ?? e)
  const said = (e?.response ? String(e.response) : m).replace(/\s+/g, ' ').substring(0, 160)
  if (/\b534\b|application-specific password required/i.test(m + said)) {
    return `Gmail needs an App Password here, not your normal Gmail password. Turn on 2-Step Verification, create an App Password at myaccount.google.com/apppasswords, and paste its 16 letters into Settings. (Gmail said: ${said})`
  }
  if (/\b535\b|username and password not accepted|invalid login|auth/i.test(m + said)) {
    return `Gmail refused the login. Check that Username is your full Gmail address and the password is a current App Password (16 letters, from myaccount.google.com/apppasswords). An App Password stops working if you change your Google password. (Gmail said: ${said})`
  }
  if (/ETIMEDOUT|ECONNREFUSED|timeout|connect/i.test(m)) {
    return `Could not connect to the mail server (${m}). Use port 465 (SSL); ports 25 and 587 are blocked on this server.`
  }
  return `Sending failed: ${m}`
}

/** Email addresses of a college's admins (accounts), else the form's email. */
async function recipientsOf(admin, collegeData) {
  const out = []
  if (collegeData.college_id) {
    const { data: profiles, error } = await admin.from('profiles').select('user_id, email').eq('college_id', collegeData.college_id)
    if (error) throw new HttpError(500, error.message)
    const ids = (profiles ?? []).map((p) => p.user_id)
    if (ids.length) {
      const { data: roles, error: re } = await admin.from('user_roles').select('user_id').eq('role', 'college_admin').in('user_id', ids)
      if (re) throw new HttpError(500, re.message)
      const admins = new Set((roles ?? []).map((r) => r.user_id))
      for (const p of profiles ?? []) if (admins.has(p.user_id) && EMAIL_REGEX.test(p.email ?? '')) out.push(p.email.trim().toLowerCase())
    }
  }
  const source = out.length ? 'account' : 'form'
  if (!out.length) {
    for (const e of String(collegeData.email ?? '').split(/[,;\s]+/)) if (EMAIL_REGEX.test(e)) out.push(e.trim().toLowerCase())
  }
  return { emails: [...new Set(out)], source }
}

Deno.serve(handler(async (req) => {
  const admin = adminClient()
  const user = await requireChairperson(req, admin)
  const body = await readJson(req)
  const action = String(body.action ?? '')

  if (action === 'get-settings') {
    return json(publicSettings(await loadSettings(admin)))
  }

  if (action === 'save-settings') {
    const fromEmail = clip(body.from_email, 255).toLowerCase()
    const smtpUser = clip(body.smtp_user, 255) || fromEmail
    const host = clip(body.smtp_host, 255)
    const port = Number(body.smtp_port)
    if (!EMAIL_REGEX.test(fromEmail)) throw new HttpError(400, 'A valid sender email is required.')
    if (!host || !/^[a-z0-9.-]+$/i.test(host)) throw new HttpError(400, 'A valid mail server (SMTP host) is required, e.g. smtp.gmail.com.')
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, 'A valid port is required (465 for SSL).')
    const row = {
      id: 1,
      from_name: clip(body.from_name, 120),
      from_email: fromEmail,
      smtp_host: host,
      smtp_port: port,
      smtp_user: smtpUser,
      subject_template: clip(body.subject_template, 300),
      body_template: clip(body.body_template, 8000),
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }
    // Google shows App Passwords as "abcd efgh ijkl mnop"; the spaces are not part of it.
    let password = typeof body.password === 'string' ? body.password.trim() : ''
    if (/(^|\.)(gmail|googlemail)\.com$/i.test(host)) password = password.replace(/\s+/g, '')
    if (password) {
      if (password.length > 200) throw new HttpError(400, 'Password is too long.')
      row.password_enc = await encryptSecret(await importKey(Deno.env.get('DUTY_MAIL_KEY')), password)
    } else if (!(await loadSettings(admin))?.password_enc) {
      throw new HttpError(400, 'Enter the email password (App Password) once.')
    }
    const { error } = await admin.from('duty_mail_settings').upsert(row)
    if (error) throw new HttpError(500, `Could not save the mail settings: ${error.message}`)
    return json(publicSettings(await loadSettings(admin)))
  }

  if (action === 'test') {
    const { t, from, settings } = await transport(admin)
    try {
      await t.sendMail({
        from,
        to: settings.from_email,
        subject: 'Test email from Paper Dispatch (duty letters)',
        text: 'This is a test. The sending email account for duty letters is set up correctly.',
      })
    } catch (e) {
      throw new HttpError(502, mailError(e))
    }
    return json({ ok: true, to: settings.from_email })
  }

  // The remaining actions are about one exam.
  const sessionId = clip(body.session_id, 64)
  if (!sessionId) throw new HttpError(400, 'Missing exam (session_id).')
  const { data: session, error: se } = await admin.from('duty_sessions').select('id, title').eq('id', sessionId).maybeSingle()
  if (se || !session) throw new HttpError(404, 'Exam not found.')

  if (action === 'recipients') {
    const { data: colleges, error } = await admin.from('duty_college_data').select('id, code, college_id, email').eq('session_id', sessionId)
    if (error) throw new HttpError(500, error.message)
    const out = {}
    for (const c of colleges ?? []) out[c.id] = await recipientsOf(admin, c)
    return json({ recipients: out })
  }

  if (action === 'send') {
    const collegeDataId = clip(body.college_data_id, 64)
    const { data: college, error: ce } = await admin
      .from('duty_college_data').select('id, code, college_id, email').eq('id', collegeDataId).eq('session_id', sessionId).maybeSingle()
    if (ce || !college) throw new HttpError(404, 'College not found in this exam.')

    // Letters must be this college's faculty's finalised letters in this exam.
    const letterIds = Array.isArray(body.letter_ids) ? body.letter_ids.map(String) : []
    const attachments = Array.isArray(body.attachments) ? body.attachments : []
    if (!letterIds.length) throw new HttpError(400, 'No letters to send.')
    if (attachments.length !== letterIds.length || attachments.length > MAX_ATTACHMENTS) throw new HttpError(400, 'Attachments do not match the letters.')
    const { data: letters, error: le } = await admin
      .from('duty_letters').select('id, faculty_id, finalised_at').eq('session_id', sessionId).in('id', letterIds)
    if (le) throw new HttpError(500, le.message)
    const { data: fac, error: fe } = await admin
      .from('duty_faculty').select('id').eq('college_data_id', college.id).in('id', (letters ?? []).map((l) => l.faculty_id))
    if (fe) throw new HttpError(500, fe.message)
    const mine = new Set((fac ?? []).map((f) => f.id))
    if ((letters ?? []).length !== letterIds.length || (letters ?? []).some((l) => !l.finalised_at || !mine.has(l.faculty_id))) {
      throw new HttpError(400, `Only finalised letters of ${college.code}'s own faculty can be emailed to ${college.code}.`)
    }

    let total = 0
    const files = attachments.map((a, i) => {
      const filename = clip(a?.filename, 150).replace(/[^\w.\- ]+/g, '_') || `letter_${i + 1}.pdf`
      const content = String(a?.content ?? '')
      if (!/^[A-Za-z0-9+/=]+$/.test(content)) throw new HttpError(400, 'An attachment is not valid.')
      total += Math.floor(content.length * 3 / 4)
      return { filename: filename.endsWith('.pdf') ? filename : `${filename}.pdf`, content, encoding: 'base64', contentType: 'application/pdf' }
    })
    if (total > MAX_TOTAL_BYTES) throw new HttpError(400, 'The letters are too large to email together (over 15 MB).')

    const { emails } = await recipientsOf(admin, college)
    if (!emails.length) throw new HttpError(400, `${college.code} has no college admin account email and no email in the form.`)
    const subject = clip(body.subject, 300) || `Duty letters - ${college.code}`
    const text = clip(body.body, 8000)
    // The designed version made in the browser (only the chairperson can send);
    // without it, the plain text in simple HTML.
    const html = typeof body.html === 'string' && body.html.length <= 200000 && !/<script|\son\w+\s*=|javascript:/i.test(body.html)
      ? body.html
      : toHtml(text)

    const log = { session_id: sessionId, college_data_id: college.id, college_code: college.code, recipients: emails, letter_ids: letterIds, subject, sent_by: user.id }
    const { t, from } = await transport(admin)
    try {
      await t.sendMail({ from, to: emails.join(', '), subject, text, html, attachments: files })
    } catch (e) {
      const message = mailError(e)
      await admin.from('duty_email_log').insert({ ...log, status: 'failed', error: message })
      throw new HttpError(502, message)
    }

    // Sent by email = sent: the college admin also sees them on My Duties.
    const now = new Date().toISOString()
    await admin.from('duty_letters').update({ sent_at: now, sent_by: user.id }).in('id', letterIds).is('sent_at', null)
    await admin.from('duty_email_log').insert({ ...log, status: 'sent' })
    return json({ ok: true, to: emails })
  }

  throw new HttpError(400, 'Unknown action.')
}))
