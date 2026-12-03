import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, importKey } from '../../../supabase/functions/_shared/secretBox';
import { buildCollegeMail, examinerLines } from './mail';
import type { LetterContent } from './letter';

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i * 7)));

describe('mail password encryption', () => {
  it('round-trips, with a fresh IV every time, and never stores the plain text', async () => {
    const key = await importKey(KEY);
    const a = await encryptSecret(key, 'abcd efgh ijkl mnop');
    const b = await encryptSecret(key, 'abcd efgh ijkl mnop');
    expect(a).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(a).not.toContain('abcd');
    expect(a).not.toBe(b);
    expect(await decryptSecret(key, a)).toBe('abcd efgh ijkl mnop');
  });

  it('refuses a changed ciphertext or another key', async () => {
    const key = await importKey(KEY);
    const stored = await encryptSecret(key, 'secret');
    const [v, iv, ct] = stored.split(':');
    const tampered = `${v}:${iv}:${ct.startsWith('A') ? 'B' : 'A'}${ct.slice(1)}`;
    await expect(decryptSecret(key, tampered)).rejects.toThrow(/could not be decrypted/);
    const other = await importKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(9))));
    await expect(decryptSecret(other, stored)).rejects.toThrow(/could not be decrypted/);
  });

  it('explains a missing or wrong key', async () => {
    await expect(importKey(undefined)).rejects.toThrow(/not set/);
    await expect(importKey(btoa('short'))).rejects.toThrow(/32 bytes/);
  });
});

const letter = (name: string, duties: LetterContent['duties']) => ({ to: { title: 'Prof.', name, college: '', collegeCode: 'LJCCA' }, duties }) as unknown as LetterContent;

describe('college email', () => {
  const letters = [
    letter('Punam Shah', [
      { date: '2026-12-07', centreCode: 'DCMBCA', centreName: '', subjectCode: 'IDC-BCA-234P', subject: 'Data Analytics Using Tableau', students: 18, batches: 1 },
      { date: '2026-12-07', centreCode: 'DCMBCA', centreName: '', subjectCode: 'IDC-BCA-234P', subject: 'Graphics and Animation', students: 10, batches: 1 },
    ]),
    letter('Vikas K. Gokhale', [
      { date: '2026-12-08', centreCode: 'PDPICA', centreName: '', subjectCode: 'IDC-BCA-234P', subject: 'Graphics and Animation', students: 0, batches: 1, cancelled: true },
      { date: '2026-12-07', centreCode: 'LJCCA', centreName: '', subjectCode: 'DSC-C-BCA-233P', subject: 'Java', students: 0, batches: 1 },
    ]),
  ];

  it('lists each examiner with their duties (cancelled ones left out)', () => {
    expect(examinerLines(letters)).toBe(
      '1. Prof. Punam Shah - 07 Dec 2026, DCMBCA (Data Analytics Using Tableau); 07 Dec 2026, DCMBCA (Graphics and Animation)\n'
      + '2. Prof. Vikas K. Gokhale - 07 Dec 2026, LJCCA (Java)',
    );
  });

  it('fills the template for one college', () => {
    const m = buildCollegeMail({
      subjectTemplate: '',
      bodyTemplate: 'Dear {{collegeName}}: {{count}} letters.\n{{examiners}}\n{{chairperson}}',
      college: { code: 'LJCCA', fullName: 'L.J. College of Computer Applications' },
      letters,
      exam: { examName: 'Practical Examination', semesterLabel: 'Semester III', examMonth: 'December - 2026' },
      chairperson: 'Dr. Anuradha Sharma',
    });
    expect(m.subject).toBe('Duty letters: Practical Examination, BS (B.C.A.) Semester III, December - 2026 - LJCCA');
    expect(m.body.split('\n')[0]).toBe('Dear L.J. College of Computer Applications: 2 letters.');
    expect(m.body).toContain('2. Prof. Vikas K. Gokhale');
    expect(m.body.endsWith('Dr. Anuradha Sharma')).toBe(true);
  });
});
