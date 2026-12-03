import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { buildLetter, collegeName, type LetterContent, type LetterDutyRow } from '@/lib/duty/letter';
import {
  missingSettings,
  readContacts,
  readLetterSettings,
  type AutoValues,
  type Contacts,
  type LetterSettings,
} from '@/lib/duty/letterSettings';
import { cachedContacts, loadContacts, previousLetterSettings, type DutySession, type SessionData } from '@/lib/duty/store';
import { useLookups } from './lookups';
import { keyCode } from '@/lib/duty/codes';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Letter settings of the previous exam, by exam: they do not change while working on this one. */
const inheritedCache = new Map<string, unknown>();

export interface LetterBuilder {
  settings: LetterSettings;
  contacts: Contacts;
  /** What must be filled in before letters can be made. */
  missing: string[];
  /** The chairperson and coordinators have come from the database (not only from this browser). */
  loaded: boolean;
  /** Reload the shared parts (carried-over format, chairperson and coordinators). */
  reloadShared: () => Promise<void>;
  /** A letter for one examiner with the given duties, from the current settings. */
  build: (facultyId: string, refNo: string, duties: readonly LetterDutyRow[]) => LetterContent | null;
}

/**
 * Everything needed to build letters for an exam: its settings (with the
 * format carried over from the previous exam) and the chairperson and
 * coordinators entered once for every exam. Used by the Letters tab and
 * when a duty change rebuilds letters.
 */
export function useLetterBuilder(session: DutySession, data: SessionData, onError: (e: unknown) => void): LetterBuilder {
  const { profile } = useAuth();
  const { college, faculty, subject, practicalCodes } = useLookups(data);
  // Every practical of the exam, for the guidelines ("{{allSubjects}}").
  const examSubjects = useMemo(
    () => practicalCodes.map((key) => ({ code: keyCode(key), name: subject.get(key)?.name ?? keyCode(key) })),
    [practicalCodes, subject],
  );

  const auto: AutoValues = useMemo(() => ({
    subjectCodes: [...new Set(data.timetable.map((t) => t.subject_code))],
    dates: [...new Set(data.timetable.map((t) => t.exam_date))],
    chairName: profile?.full_name ?? null,
    examTitle: session.title,
    today: todayIso(),
  }), [data.timetable, profile?.full_name, session.title]);

  // The previous exam's format is only needed while this exam has none of its own.
  const ownFormat = !!(session.letter_settings && typeof session.letter_settings === 'object'
    && (session.letter_settings as Record<string, unknown>).template);
  const [inherited, setInherited] = useState<unknown>(() => inheritedCache.get(session.id) ?? null);
  // Shown at once from this tab's (or this browser's) last copy, then refreshed.
  const [contacts, setContacts] = useState<Contacts>(() => cachedContacts(profile?.full_name) ?? readContacts({}, profile?.full_name));
  const [loaded, setLoaded] = useState(false);
  const reloadShared = useCallback(async () => {
    try {
      const [prev, people] = await Promise.all([
        ownFormat || inheritedCache.has(session.id) ? Promise.resolve(inheritedCache.get(session.id) ?? null) : previousLetterSettings(session.id),
        loadContacts(profile?.full_name),
      ]);
      if (!ownFormat) inheritedCache.set(session.id, prev);
      setInherited(prev);
      setContacts(people);
      setLoaded(true);
    } catch (e) {
      onError(e);
    }
  }, [session.id, ownFormat, profile?.full_name, onError]);
  useEffect(() => { void reloadShared(); }, [reloadShared]);

  const settings = useMemo(() => readLetterSettings(session.letter_settings, auto, inherited), [session.letter_settings, auto, inherited]);
  const missing = missingSettings(settings, contacts);

  const build = useCallback((facultyId: string, refNo: string, duties: readonly LetterDutyRow[]) => {
    const f = faculty.get(facultyId);
    if (!f) return null;
    const c = college.get(f.college_data_id);
    return buildLetter({
      faculty: { title: f.title, name: f.name },
      college: { code: c?.code ?? '', fullName: collegeName(c) },
      duties,
      settings,
      contacts,
      refNo,
      examSubjects,
    });
  }, [faculty, college, settings, contacts, examSubjects]);

  return { settings, contacts, missing, loaded, reloadShared, build };
}
