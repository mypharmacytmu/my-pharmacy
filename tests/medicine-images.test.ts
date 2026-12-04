import { expect, test } from 'vitest';
import { validateMedicineImageFile } from '../src/images';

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
