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
    expect(m.body).toContain('Dr. Anuradha Sharma\n\nView and download the letters: https://paperdispatch.app/dashboard/my-duties');
  });
});

describe('college email HTML', () => {
  const letters = [
    letter('Punam <Shah>', [
      { date: '2026-12-07', centreCode: 'DCMBCA', centreName: '', subjectCode: 'IDC-BCA-234P', subject: 'Data Analytics Using Tableau', students: 18, batches: 1 },
      { date: '2026-12-08', centreCode: 'PDPICA', centreName: '', subjectCode: 'IDC-BCA-234P', subject: 'Graphics', students: 0, batches: 1, cancelled: true },
    ]),
  ];
  const m = buildCollegeMail({
    subjectTemplate: '',
    bodyTemplate: 'Dear {{collegeName}},\n\nExaminers:\n\n{{examiners}}\n\nRegards,\n{{chairperson}}',
    college: { code: 'LJCCA', fullName: 'L.J. College & Co' },
    letters,
    exam: { examName: 'Practical Examination', semesterLabel: 'Semester III', examMonth: 'December - 2026' },
    chairperson: 'Dr. A',
    contacts: {
      chairperson: { name: 'Dr. A', designation: 'Principal', college: 'LJCCA', phone: '98765 43210', email: 'a@x.in' },
      coordinators: [
        { name: 'Prof. B', designation: '', college: 'GLSBCA', phone: '91234 56789', email: '' },
        { name: '', designation: '', college: '', phone: '', email: '' },
      ],
      email: 'exam@x.in',
    },
  });

  it('shows the chairperson and the coordinators with their details', () => {
    expect(m.html).toContain('Chairperson</div>');
    expect(m.html).toContain('Coordinator</div>');
    expect(m.html).toContain('href="tel:9876543210"');
    expect(m.html.indexOf('Dr. A</div>')).toBeLessThan(m.html.indexOf('Prof. B</div>'));
    expect(m.body).toContain('Chairperson: Dr. A, Principal, LJCCA, 98765 43210, a@x.in');
    expect(m.body).toContain('Coordinator: Prof. B, GLSBCA, 91234 56789');
    expect(m.body).toContain('Examination email: exam@x.in');
  });

  it('puts the examiners in a table and leaves out cancelled duties', () => {
    expect(m.html).toContain('<th');
    expect(m.html).toContain('DCMBCA');
    expect(m.html).not.toContain('PDPICA');
    expect(m.html).not.toContain('\u0000');
    expect(m.html).not.toMatch(/1\. Prof\./);
  });

  it('escapes every value', () => {
    expect(m.html).toContain('Punam &lt;Shah&gt;');
    expect(m.html).toContain('L.J. College &amp; Co');
    expect(m.html).not.toContain('<Shah>');
  });

  it('links to My Duties and shows the logo from the app', () => {
    expect(m.html).toContain('href="https://paperdispatch.app/dashboard/my-duties"');
    expect(m.html).toContain('src="https://paperdispatch.app/gu-logo.png"');
  });

  it('keeps the plain-text version for mail apps without HTML', () => {
    expect(m.body).toContain('1. Prof. Punam <Shah> - 07 Dec 2026, DCMBCA');
  });
});
