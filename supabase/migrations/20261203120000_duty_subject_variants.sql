-- =====================================================================
-- Duty Allocation: elective subjects that share one code, and several
-- duties for one examiner at the same centre on the same day.
--
-- 1. A subject is code + variant. Elective / selective subjects share a
--    code (IDC-BCA-234P is "Data Analytics Using Tableau" at some colleges
--    and "Graphics and Animation" at others). `variant` is the normalised
--    elective name ('' for an ordinary subject); `name` stays the display
--    name. Faculty keep their subjects in subject_codes as "CODE" or
--    "CODE#variant" (no schema change needed there).
-- 2. Timetable rows and duties carry the variant, so the Tableau batch and
--    the Graphics batch at one centre are separate duties.
-- 3. "One active duty per examiner per day" becomes "one centre per
--    examiner per day": a small centre may give one examiner both elective
--    batches. The same seat twice is still refused.
--
-- Existing rows get variant '' and keep working unchanged.
-- =====================================================================

-- 1. Subjects -------------------------------------------------------------
ALTER TABLE public.duty_subjects
  ADD COLUMN IF NOT EXISTS variant TEXT NOT NULL DEFAULT '';

ALTER TABLE public.duty_subjects
  DROP CONSTRAINT IF EXISTS duty_subjects_session_id_code_key;

ALTER TABLE public.duty_subjects
  ADD CONSTRAINT duty_subjects_session_code_variant_key UNIQUE (session_id, code, variant);

-- 2. Timetable rows and duties -------------------------------------------
ALTER TABLE public.duty_timetable
  ADD COLUMN IF NOT EXISTS subject_variant TEXT NOT NULL DEFAULT '';

ALTER TABLE public.duty_assignments
  ADD COLUMN IF NOT EXISTS subject_variant TEXT NOT NULL DEFAULT '';

-- 3. One centre per examiner per day --------------------------------------
DROP INDEX IF EXISTS public.duty_assignments_one_per_day;

-- The same examiner cannot hold the same duty (date + centre + subject) twice.
CREATE UNIQUE INDEX IF NOT EXISTS duty_assignments_one_per_slot
  ON public.duty_assignments (session_id, faculty_id, exam_date, centre_id, subject_code, subject_variant)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS duty_assignments_faculty_day_idx
  ON public.duty_assignments (session_id, faculty_id, exam_date)
  WHERE status = 'active';

-- Never two centres on one day for one examiner record.
CREATE OR REPLACE FUNCTION public.duty_one_centre_per_day()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'active' AND EXISTS (
    SELECT 1 FROM public.duty_assignments a
     WHERE a.session_id = NEW.session_id
       AND a.faculty_id = NEW.faculty_id
       AND a.exam_date  = NEW.exam_date
       AND a.status     = 'active'
       AND a.centre_id <> NEW.centre_id
       AND a.id        <> NEW.id
  ) THEN
    RAISE EXCEPTION 'This examiner already has a duty at another centre on that day.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS duty_one_centre_per_day ON public.duty_assignments;
CREATE TRIGGER duty_one_centre_per_day
  BEFORE INSERT OR UPDATE OF faculty_id, exam_date, centre_id, status ON public.duty_assignments
  FOR EACH ROW EXECUTE FUNCTION public.duty_one_centre_per_day();

-- 4. Cancel and replace keeps the subject variant -------------------------
CREATE OR REPLACE FUNCTION public.duty_cancel_and_replace(
  _assignment  uuid,
  _new_faculty uuid,
  _reason      text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  old_row public.duty_assignments%ROWTYPE;
  new_id  uuid;
BEGIN
  IF NOT public.duty_is_chair() THEN
    RAISE EXCEPTION 'Only the chairperson can cancel duties.' USING ERRCODE = '42501';
  END IF;

  IF coalesce(btrim(_reason), '') = '' THEN
    RAISE EXCEPTION 'Please give a reason for the cancellation.';
  END IF;

  SELECT * INTO old_row FROM public.duty_assignments WHERE id = _assignment FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Duty not found.';
  END IF;
  IF old_row.status <> 'active' THEN
    RAISE EXCEPTION 'This duty is already cancelled.';
  END IF;

  UPDATE public.duty_assignments
     SET status        = 'cancelled',
         cancelled_at  = now(),
         cancelled_by  = auth.uid(),
         cancel_reason = btrim(_reason)
   WHERE id = _assignment;

  IF _new_faculty IS NOT NULL THEN
    IF _new_faculty = old_row.faculty_id THEN
      RAISE EXCEPTION 'Choose a different examiner.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.duty_faculty
       WHERE id = _new_faculty AND session_id = old_row.session_id
    ) THEN
      RAISE EXCEPTION 'That examiner is not part of this exam.';
    END IF;

    -- The one-slot index and the one-centre-per-day trigger refuse a clash here.
    INSERT INTO public.duty_assignments (session_id, exam_date, centre_id, subject_code, subject_variant, faculty_id, seat_role)
    VALUES (old_row.session_id, old_row.exam_date, old_row.centre_id, old_row.subject_code, old_row.subject_variant, _new_faculty, old_row.seat_role)
    RETURNING id INTO new_id;

    UPDATE public.duty_assignments SET replaced_by = new_id WHERE id = _assignment;
  END IF;

  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.duty_cancel_and_replace(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duty_cancel_and_replace(uuid, uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
