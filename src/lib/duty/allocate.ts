// Practical examiner allocation.
//
// Order of filling (the chairperson's rule: no junior gets a duty until
// every senior has one):
//   1. Senior seats   <- seniors, those with no duty first.
//   2. Junior seats   <- seniors who still have no duty.
//   3. Junior seats   <- juniors, those with no duty first.
//   4. Any empty seat <- anyone eligible, up to the maximum duties.
// Only faculty who teach the practical are used; a seat with no free
// teacher of that subject stays empty for the chairperson to fill by hand.
// Within each step candidates are ranked by fewest duties so far, then a
// seeded tie-break so a re-run gives the same result. Each
// step first allows one duty, then up to the preferred count, and only
// then up to the maximum, so the load stays spread.
//
// Hard rules (never broken by the automatic run):
//   - only faculty who teach this practical (an elective is its own
//     subject: a Tableau teacher never takes a Graphics duty)
//   - never two centres on one day for an examiner (the same person listed
//     by two colleges counts as one examiner); several duties at the same
//     centre on one day only when their batches differ (a small centre's
//     Tableau batch and Graphics batch)
//   - never above the maximum duties
//   - not at their own college (when the rule is on)
//   - not at a centre the chairperson blocked for them
//   - not if marked unavailable, or visiting while visiting is excluded
//
// Panel-wise practicals (projects, SDP): every panel is its own slot with
// one senior seat (Examiner 1) and one junior seat (Examiner 2). PCs do not
// matter and an examiner may sit at their own college. One examiner takes
// one panel a day (the pair takes every session of that panel).

import { subjectKey } from './codes';
import { facultyTier, type PoolTier } from './pools';

export interface AllocationRules {
  /** Centres with at least this many PCs get the "large" seat counts. */
  pcThreshold: number;
  smallSeniors: number;
  smallJuniors: number;
  largeSeniors: number;
  largeJuniors: number;
  preferredDuties: number;
  maxDuties: number;
  avoidOwnCollege: boolean;
  includeVisiting: boolean;
  /** Seed for tie-breaks. Same seed + same data = same allocation. */
  seed: number;
}

export const DEFAULT_RULES: AllocationRules = {
  pcThreshold: 80,
  smallSeniors: 1,
  smallJuniors: 1,
  largeSeniors: 1,
  largeJuniors: 2,
  preferredDuties: 2,
  maxDuties: 4,
  avoidOwnCollege: true,
  includeVisiting: true,
  seed: 1,
};

export interface AllocFaculty {
  id: string;
  /**
   * The same person can be listed by two colleges (e.g. visiting faculty).
   * Records with the same key are one person: one duty a day, one duty
   * count, and none of their colleges. Defaults to the id.
   */
  personKey?: string;
  /** duty_college_data id of their college. */
  collegeId: string;
  isSenior: boolean;
  isVisiting: boolean;
  isAvailable: boolean;
  /** Subject keys: "CODE" or "CODE#elective" (see codes.ts subjectKey). */
  subjectCodes: readonly string[];
}

export interface AllocCentre {
  /** duty_college_data id of the centre. */
  id: string;
  pcs: number | null;
}

/** One practical (one elective) at one centre on one day, all its batches together. */
export interface AllocSlot {
  date: string;
  centreId: string;
  subjectCode: string;
  /** Elective of the slot ("" for an ordinary subject). */
  variant?: string;
  students: number;
  batches: number;
  /** Batch labels ("1", "2"); an examiner's slots at one centre on one day must not share a batch. */
  batchLabels?: readonly string[];
  /** Panel number for a panel-wise practical; 0 or missing otherwise. */
  panel?: number;
  /** Panel-wise: each session's batch and seats, e.g. "P1-M: 1–18", for display. */
  sessions?: readonly string[];
}

export interface FixedDuty {
  date: string;
  centreId: string;
  subjectCode: string;
  variant?: string;
  panel?: number;
  facultyId: string;
  seatRole: SeatRole;
}

export type SeatRole = 'senior' | 'junior';

export interface Duty {
  date: string;
  centreId: string;
  subjectCode: string;
  variant?: string;
  panel?: number;
  facultyId: string;
  seatRole: SeatRole;
  tier: PoolTier;
  fixed: boolean;
}

export interface UnfilledSeat {
  date: string;
  centreId: string;
  subjectCode: string;
  variant?: string;
  panel?: number;
  seatRole: SeatRole;
}

export interface AllocationResult {
  duties: Duty[];
  unfilled: UnfilledSeat[];
  /** Eligible seniors who could not be given any duty. */
  seniorsWithoutDuty: string[];
  stats: {
    seats: number;
    filled: number;
    examiners: number;
    seniorsUsed: number;
    seniorsTotal: number;
    abovePreferred: number;
  };
}

export interface AllocationInput {
  slots: readonly AllocSlot[];
  centres: readonly AllocCentre[];
  faculty: readonly AllocFaculty[];
  rules: AllocationRules;
  /** Practical subject keys in this timetable (for the tiers). */
  practicalCodes: readonly string[];
  /** facultyId -> centre ids they must not be sent to. */
  blocked?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Duties already decided by hand; kept as they are. */
  fixed?: readonly FixedDuty[];
}

export const slotKey = (s: { date: string; centreId: string; subjectCode: string; variant?: string | null; panel?: number | null }) =>
  `${s.date}|${s.centreId}|${s.subjectCode}|${s.variant ?? ''}${s.panel ? `|P${s.panel}` : ''}`;

/**
 * Panel number written in a batch cell: "P1-M", "P2", "Panel 3",
 * "B1 P2", "Batch 1 - Panel 2". Null when there is none.
 */
export function panelInBatch(batch: string | null | undefined): number | null {
  const m = String(batch ?? '').match(/(?:^|[^a-z])p(?:anel)?\s*[-.:#]?\s*(\d+)/i);
  return m ? Number(m[1]) : null;
}

/**
 * Panel of a timetable row of a panel-wise practical: the panel written in
 * the batch cell, else the batch number (each batch its own panel), else 1.
 */
export function rowPanel(batch: string | null | undefined): number {
  const p = panelInBatch(batch);
  if (p) return p;
  const n = Number(String(batch ?? '').match(/\d+/)?.[0]);
  return n > 0 ? n : 1;
}

/** Panel-wise practical: one senior and one junior per panel. */
export const PANEL_SEATS = { senior: 1, junior: 1 } as const;

/** The subject key of a slot or duty ("CODE" or "CODE#elective"). */
export const slotSubject = (s: { subjectCode: string; variant?: string | null }) => subjectKey(s.subjectCode, s.variant);

/** "B1", "Batch 1", "1" -> "1"; anything else upper-cased. */
export const batchLabel = (b: string | null | undefined) => {
  const t = String(b ?? '').trim();
  return t.match(/\d+/)?.[0] ?? t.toUpperCase();
};

/** An examiner's duty on a day, for the clash rules. */
export interface DayDuty {
  date: string;
  centreId: string;
  batches?: readonly string[];
}

/**
 * Why a new duty clashes with the examiner's other duties, or null.
 * Never two centres on one day; at the same centre only when the batches
 * are known and differ (unknown batches count as the same time).
 */
export function dayClash(mine: readonly DayDuty[], d: DayDuty): string | null {
  for (const o of mine) {
    if (o.date !== d.date) continue;
    if (o.centreId !== d.centreId) return 'Already has a duty at another centre that day';
    const a = o.batches ?? [];
    const b = d.batches ?? [];
    if (!a.length || !b.length || a.some((x) => b.includes(x))) return 'Already has a duty in the same batch that day';
  }
  return null;
}

/** Seats a slot needs: two per panel, or from the centre's PCs. */
export function seatsForSlot(slot: { panel?: number | null }, pcs: number | null, rules: AllocationRules): { senior: number; junior: number } {
  return slot.panel ? { ...PANEL_SEATS } : seatsFor(pcs, rules);
}

/** Seats a centre needs, from its PCs. */
export function seatsFor(pcs: number | null, rules: AllocationRules): { senior: number; junior: number } {
  return (pcs ?? 0) >= rules.pcThreshold
    ? { senior: rules.largeSeniors, junior: rules.largeJuniors }
    : { senior: rules.smallSeniors, junior: rules.smallJuniors };
}

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Seat {
  slot: AllocSlot;
  role: SeatRole;
  facultyId: string | null;
  /** People already on this slot (shared by every seat of the slot). */
  taken: Set<string>;
}

export function allocate(input: AllocationInput): AllocationResult {
  const { rules, practicalCodes } = input;
  const blocked = input.blocked ?? new Map();
  const random = rng(rules.seed);
  const jitter = new Map(input.faculty.map((f) => [f.id, random()]));
  const pcsOf = new Map(input.centres.map((c) => [c.id, c.pcs]));
  const facultyById = new Map(input.faculty.map((f) => [f.id, f]));

  const people = personIndex(input.faculty);
  const person = people.person;
  const count = new Map<string, number>(); // person -> duties
  const busy = new Map<string, DayDuty[]>(); // person -> duties so far
  const duties: Duty[] = [];

  const usable = (f: AllocFaculty) => f.isAvailable && (rules.includeVisiting || !f.isVisiting);

  // Build every seat.
  const seats: Seat[] = [];
  const takenOf = new Map<string, Set<string>>();
  const takenFor = (slot: AllocSlot) => {
    const k = slotKey(slot);
    if (!takenOf.has(k)) takenOf.set(k, new Set());
    return takenOf.get(k)!;
  };
  for (const slot of input.slots) {
    const n = seatsForSlot(slot, pcsOf.get(slot.centreId) ?? null, rules);
    for (let i = 0; i < n.senior; i++) seats.push({ slot, role: 'senior', facultyId: null, taken: takenFor(slot) });
    for (let i = 0; i < n.junior; i++) seats.push({ slot, role: 'junior', facultyId: null, taken: takenFor(slot) });
  }

  const take = (seat: Seat, f: AllocFaculty, fixed: boolean) => {
    seat.facultyId = f.id;
    const p = person(f.id);
    seat.taken.add(p);
    count.set(p, (count.get(p) ?? 0) + 1);
    if (!busy.has(p)) busy.set(p, []);
    busy.get(p)!.push({ date: seat.slot.date, centreId: seat.slot.centreId, batches: seat.slot.batchLabels });
    duties.push({
      date: seat.slot.date,
      centreId: seat.slot.centreId,
      subjectCode: seat.slot.subjectCode,
      variant: seat.slot.variant ?? '',
      ...(seat.slot.panel ? { panel: seat.slot.panel } : {}),
      facultyId: f.id,
      seatRole: seat.role,
      tier: facultyTier(f.subjectCodes, slotSubject(seat.slot), practicalCodes),
      fixed,
    });
  };

  // Hand-made duties first: they occupy a matching seat (or an extra one).
  for (const fd of input.fixed ?? []) {
    const f = facultyById.get(fd.facultyId);
    if (!f) continue;
    const key = slotKey(fd);
    let seat = seats.find((s) => !s.facultyId && s.role === fd.seatRole && slotKey(s.slot) === key)
      ?? seats.find((s) => !s.facultyId && slotKey(s.slot) === key);
    if (!seat) {
      const slot = input.slots.find((s) => slotKey(s) === key);
      if (!slot) continue;
      seat = { slot, role: fd.seatRole, facultyId: null, taken: takenFor(slot) };
      seats.push(seat);
    }
    take(seat, f, true);
  }

  const teaches = (f: AllocFaculty, seat: Seat) => f.subjectCodes.includes(slotSubject(seat.slot));
  const dayOf = (seat: Seat): DayDuty => ({ date: seat.slot.date, centreId: seat.slot.centreId, batches: seat.slot.batchLabels });

  const canSit = (f: AllocFaculty, seat: Seat, limit: number) =>
    usable(f)
    && teaches(f, seat)
    && (count.get(person(f.id)) ?? 0) < limit
    && !seat.taken.has(person(f.id))
    && !dayClash(busy.get(person(f.id)) ?? [], dayOf(seat))
    // Panel-wise practicals may be examined at the examiner's own college.
    && !(rules.avoidOwnCollege && !seat.slot.panel && people.colleges(f.id).has(seat.slot.centreId))
    && !blocked.get(f.id)?.has(seat.slot.centreId);

  // Everyone who can sit teaches the practical; the duty limits passed to
  // fill() keep the load spread.
  // Someone already at this centre that day (another elective's batch)
  // comes first: one trip instead of two.
  const rank = (f: AllocFaculty, seat: Seat) => [
    (busy.get(person(f.id)) ?? []).some((o) => o.date === seat.slot.date && o.centreId === seat.slot.centreId) ? 0 : 1,
    count.get(person(f.id)) ?? 0,
    jitter.get(f.id)!,
  ];
  const better = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
  };

  /**
   * Fill empty seats of `role` from `pool`. Seats with the fewest eligible
   * candidates are filled first so rare fits are not used up elsewhere.
   */
  const fill = (role: SeatRole | 'any', pool: AllocFaculty[], limit: number, onlyNew = false) => {
    for (;;) {
      let bestSeat: Seat | null = null;
      let bestOptions: AllocFaculty[] = [];
      for (const seat of seats) {
        if (seat.facultyId || (role !== 'any' && seat.role !== role)) continue;
        const options = pool.filter((f) => (!onlyNew || !count.get(person(f.id))) && canSit(f, seat, limit));
        if (!options.length) continue;
        if (!bestSeat || options.length < bestOptions.length) {
          bestSeat = seat;
          bestOptions = options;
        }
      }
      if (!bestSeat) return;
      let pick = bestOptions[0];
      let pickRank = rank(pick, bestSeat);
      for (const f of bestOptions.slice(1)) {
        const r = rank(f, bestSeat);
        if (better(r, pickRank)) {
          pick = f;
          pickRank = r;
        }
      }
      take(bestSeat, pick, false);
    }
  };

  const seniors = input.faculty.filter((f) => f.isSenior && usable(f));
  const juniors = input.faculty.filter((f) => !f.isSenior && usable(f));

  // 1. Senior seats: first one duty each, then up to the preferred count.
  fill('senior', seniors, 1, true);
  // 2. Seniors still without a duty take junior seats before any junior.
  fill('junior', seniors, 1, true);
  fill('senior', seniors, rules.preferredDuties);
  // 3. Juniors up to the preferred count.
  fill('junior', juniors, 1);
  fill('junior', juniors, rules.preferredDuties);
  // 4. Whatever is still empty, up to the maximum.
  fill('senior', seniors, rules.maxDuties);
  fill('junior', [...juniors, ...seniors], rules.preferredDuties);
  fill('junior', [...juniors, ...seniors], rules.maxDuties);

  const unfilled = seats
    .filter((s) => !s.facultyId)
    .map((s) => ({
      date: s.slot.date, centreId: s.slot.centreId, subjectCode: s.slot.subjectCode, variant: s.slot.variant ?? '',
      ...(s.slot.panel ? { panel: s.slot.panel } : {}),
      seatRole: s.role,
    }));

  duties.sort((a, b) =>
    a.date.localeCompare(b.date)
    || a.centreId.localeCompare(b.centreId)
    || a.subjectCode.localeCompare(b.subjectCode)
    || (a.variant ?? '').localeCompare(b.variant ?? '')
    || (a.panel ?? 0) - (b.panel ?? 0)
    || (a.seatRole === b.seatRole ? 0 : a.seatRole === 'senior' ? -1 : 1));

  const examiners = new Set(duties.map((d) => person(d.facultyId)));
  const seniorPeople = [...new Map(seniors.map((f) => [person(f.id), f])).values()];
  return {
    duties,
    unfilled,
    seniorsWithoutDuty: seniorPeople.filter((f) => !examiners.has(person(f.id))).map((f) => f.id),
    stats: {
      seats: seats.length,
      filled: duties.length,
      examiners: examiners.size,
      seniorsUsed: seniorPeople.filter((f) => examiners.has(person(f.id))).length,
      seniorsTotal: seniorPeople.length,
      abovePreferred: [...count.values()].filter((c) => c > rules.preferredDuties).length,
    },
  };
}

/**
 * Group timetable batches into one slot per date + centre + subject
 * (+ elective). Batches of the same subject stay together (the same
 * examiners take them all); a different elective is a separate slot.
 * A panel-wise practical gets one slot per panel instead, with all the
 * sessions of that panel.
 */
export function buildSlots(
  rows: readonly {
    date: string; centreId: string; subjectCode: string; variant?: string | null; batch?: string | null; students: number | null;
    panel?: number | null; seatFrom?: string | null; seatTo?: string | null;
  }[],
): AllocSlot[] {
  const map = new Map<string, AllocSlot & { batchLabels: string[]; sessions: string[] }>();
  for (const r of rows) {
    const key = slotKey(r);
    const s = map.get(key) ?? {
      date: r.date, centreId: r.centreId, subjectCode: r.subjectCode, variant: r.variant ?? '', students: 0, batches: 0, batchLabels: [], sessions: [],
      ...(r.panel ? { panel: r.panel } : {}),
    };
    s.students += r.students ?? 0;
    s.batches += 1;
    if (r.panel) {
      // A panel runs at the same time as the centre's other panels: no batch
      // labels, so the clash rule keeps an examiner to one panel a day.
      const seats = r.seatFrom || r.seatTo ? `${r.seatFrom ?? ''}–${r.seatTo ?? ''}` : '';
      const text = [String(r.batch ?? '').trim(), seats].filter(Boolean).join(': ');
      if (text && !s.sessions.includes(text)) s.sessions.push(text);
    } else {
      const label = batchLabel(r.batch);
      if (label && !s.batchLabels.includes(label)) s.batchLabels.push(label);
    }
    map.set(key, s);
  }
  return [...map.values()]
    .map(({ sessions, ...s }) => (s.panel ? { ...s, sessions } : s))
    .sort((a, b) => slotKey(a).localeCompare(slotKey(b)) || (a.panel ?? 0) - (b.panel ?? 0));
}

/** Groups faculty records that are the same person (see AllocFaculty.personKey). */
export function personIndex(faculty: readonly AllocFaculty[]) {
  const personOf = new Map(faculty.map((f) => [f.id, f.personKey || f.id]));
  const collegesOf = new Map<string, Set<string>>();
  for (const f of faculty) {
    const p = personOf.get(f.id)!;
    if (!collegesOf.has(p)) collegesOf.set(p, new Set());
    collegesOf.get(p)!.add(f.collegeId);
  }
  const person = (id: string) => personOf.get(id) ?? id;
  return {
    person,
    /** Every college this record's person belongs to. */
    colleges: (id: string) => collegesOf.get(person(id)) ?? new Set<string>(),
  };
}

/**
 * Rules the automatic run never breaks; used to check hand edits too.
 * Pass `people` so another record of the same person counts as well.
 */
export function checkDuty(
  d: { date: string; centreId: string; facultyId: string; batches?: readonly string[]; panel?: number | null },
  faculty: AllocFaculty,
  others: readonly { date: string; facultyId: string; centreId?: string; batches?: readonly string[] }[],
  rules: AllocationRules,
  blocked?: ReadonlySet<string>,
  people?: ReturnType<typeof personIndex>,
): string[] {
  const person = people?.person ?? ((id: string) => id);
  const me = person(d.facultyId);
  const mine = others.filter((o) => person(o.facultyId) === me);
  const colleges = people?.colleges(d.facultyId) ?? new Set([faculty.collegeId]);
  const problems: string[] = [];
  // Others without a centre (older callers) count as a clash on that day.
  const clash = dayClash(mine.map((o) => ({ date: o.date, centreId: o.centreId ?? '?', batches: o.batches })), d);
  if (clash) problems.push(clash);
  if (rules.avoidOwnCollege && !d.panel && colleges.has(d.centreId)) problems.push('Own college');
  if (blocked?.has(d.centreId)) problems.push('Blocked for this centre');
  if (!faculty.isAvailable) problems.push('Marked unavailable');
  if (mine.length >= rules.maxDuties) problems.push('Above maximum duties');
  return problems;
}
