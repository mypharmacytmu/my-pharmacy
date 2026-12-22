import { expect, test } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { matchTeacherPhotos } from '../src/operation/teacher-photos';

const image = 'images/ar2026-02-1-03c3e7af5d.webp';
const drug = { id: 'med1', genericName: 'Cetirizine hydrochloride', strength: '10 mg', dosageFormId: 'tablet', brand: '理冒敏寧' };
const base = '/my-pharmacy/';
test('an actual bundled teaching photo matches exact brand, ingredient, strength and form', () => {
  const pack = JSON.parse(readFileSync('public/teaching/versions/4097d95a-274a-4040-b784-c8c56e81dcdf.json', 'utf8'));
  expect(existsSync('public/teaching/' + image)).toBe(true);
  expect(matchTeacherPhotos([drug], pack.medicines, base)).toEqual([{ ...drug, image: base + 'teaching/' + image }]);
  for (const other of [{ ...drug, brand: '其他品牌' }, { ...drug, brand: '' }, { ...drug, strength: '5 mg' },
    { ...drug, dosageFormId: 'capsule' }, { ...drug, genericName: 'Loratadine' }]) {
    expect(matchTeacherPhotos([other], pack.medicines, base)).toEqual([other]);
  }
});
test('explicit assessment image is preserved, ambiguities and untrusted paths do not match', () => {
  const explicit = { ...drug, image: 'https://lh3.googleusercontent.com/d/teacher-file' };
  const candidate = { ...drug, image: 'teaching/' + image };
  expect(matchTeacherPhotos([explicit], [candidate], base)).toEqual([explicit]);
  expect(matchTeacherPhotos([drug], [candidate, { ...candidate, image }], base)[0]).toHaveProperty('image', base + 'teaching/' + image);
  expect(matchTeacherPhotos([drug], [candidate, { ...candidate, image: 'images/other.webp' }], base)).toEqual([drug]);
  expect(matchTeacherPhotos([drug], [{ ...candidate, image: 'https://drive.google.com/file/d/private/view' }], base)).toEqual([drug]);
});
