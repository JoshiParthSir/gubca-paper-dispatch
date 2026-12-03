-- =====================================================================
-- Duty Allocation: email the duty letters to college admins from the
-- chairperson's own mail account.
--
-- duty_mail_settings holds the SMTP account. The password is stored only
-- encrypted (AES-256-GCM); the key is a secret of the send-duty-emails
-- edge function (DUTY_MAIL_KEY) and never in the database. Row security
-- is on with NO policies, so no browser session can read or write this
-- table at all: only the edge function (service role) can, after checking
-- that the caller is the chairperson. The password never leaves the server.
--
-- duty_email_log records every email sent or failed, for the chairperson.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.duty_mail_settings (
  id               SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),   -- one mail account
  from_name        TEXT NOT NULL DEFAULT '',
  from_email       TEXT NOT NULL DEFAULT '',
  smtp_host        TEXT NOT NULL DEFAULT 'smtp.gmail.com',
  smtp_port        INTEGER NOT NULL DEFAULT 465 CHECK (smtp_port BETWEEN 1 AND 65535),
  smtp_user        TEXT NOT NULL DEFAULT '',
  password_enc     TEXT,                                  -- "v1:<iv>:<ciphertext>", base64
  subject_template TEXT NOT NULL DEFAULT '',
  body_template    TEXT NOT NULL DEFAULT '',
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.duty_mail_settings ENABLE ROW LEVEL SECURITY;
-- Deliberately no policies: not readable or writable from the app.
REVOKE ALL ON public.duty_mail_settings FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.duty_email_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      UUID NOT NULL REFERENCES public.duty_sessions(id) ON DELETE CASCADE,
  college_data_id UUID REFERENCES public.duty_college_data(id) ON DELETE SET NULL,
  college_code    TEXT NOT NULL DEFAULT '',
  recipients      TEXT[] NOT NULL DEFAULT '{}',
  letter_ids      UUID[] NOT NULL DEFAULT '{}',
  subject         TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  error           TEXT,
  sent_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_by         UUID REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS duty_email_log_session_idx ON public.duty_email_log (session_id, sent_at DESC);

ALTER TABLE public.duty_email_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Chairperson reads duty email log" ON public.duty_email_log;
CREATE POLICY "Chairperson reads duty email log" ON public.duty_email_log
  FOR SELECT USING (public.duty_is_chair());
-- Rows are written only by the edge function (service role).

NOTIFY pgrst, 'reload schema';
