import { afterEach, expect, test, vi } from 'vitest';
import { decodeImage, validateMedicineImageFile } from '../src/images';

afterEach(() => vi.unstubAllGlobals());

test('case medicine image file validation accepts supported extension, MIME and size combinations', () => {
  expect(() => validateMedicineImageFile({ name: 'medicine.JPEG', type: 'image/jpeg', size: 2048 })).not.toThrow();
  expect(() => validateMedicineImageFile({ name: 'medicine.webp', type: 'image/webp', size: 2048 })).not.toThrow();
});

test('case medicine image file validation reports extension, MIME and size errors before upload', () => {
  expect(() => validateMedicineImageFile({ name: 'medicine.gif', type: 'image/gif', size: 2048 })).toThrow('副檔名');
  expect(() => validateMedicineImageFile({ name: 'medicine.png', type: 'application/octet-stream', size: 2048 })).toThrow('MIME');
  expect(() => validateMedicineImageFile({ name: 'medicine.png', type: 'image/png', size: 5_000_001 })).toThrow('5 MB');
  expect(() => validateMedicineImageFile({ name: 'medicine.png', type: 'image/png', size: 0 })).toThrow('大於 0');
});

test('remote medicine images enable anonymous CORS before starting image loading', async () => {
  const assigned: string[] = [];
  class FakeImage {
    crossOrigin: string | null = null;
    naturalWidth = 20;
    naturalHeight = 10;
    private source = '';
    set src(value: string) { this.source = value; assigned.push(`${this.crossOrigin ?? 'unset'}|${value}`); }
    get src() { return this.source; }
    async decode() { /* browser image decode completed */ }
  }
  vi.stubGlobal('Image', FakeImage);
  await decodeImage('https://lh3.googleusercontent.com/d/example');
  expect(assigned).toEqual(['anonymous|https://lh3.googleusercontent.com/d/example']);
});
