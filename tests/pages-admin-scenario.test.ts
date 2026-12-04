import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
// @ts-ignore The verifier helper intentionally runs as native Node ESM.
import { readAdminBuildScenario } from '../scripts/pages-admin-scenario.mjs';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function createTemporaryDirectory() {
  const path = await mkdtemp(join(tmpdir(), 'my-pharmacy-pages-config-'));
  temporaryDirectories.push(path);
  return path;
}

const productionConfig = {
  schemaVersion: 2,
  environment: 'production',
  googleProjectNumber: '123456789012',
  oauthClientId: 'test-client.apps.googleusercontent.com',
  apiKey: 'test_api_key_12345',
  privateSpreadsheetId: 'private_sheet_test_01',
  publicSpreadsheetId: 'public_sheet_test_02',
  imageFolderId: 'image_folder_test_03',
  backupFolderId: 'backup_folder_test_04',
  teacherAllowlist: ['teacher@example.test'],
};

test('selects the safe-stop scenario when runtime config is absent', async () => {
  expect(await readAdminBuildScenario(await createTemporaryDirectory())).toBe(
    'unconfigured',
  );
});

test('selects login only for a structurally valid production config', async () => {
  const dist = await createTemporaryDirectory();
  await writeFile(
    join(dist, 'my-pharmacy-config.json'),
    JSON.stringify(productionConfig),
  );

  expect(await readAdminBuildScenario(dist)).toBe('production');
});

test('rejects test or incomplete config without exposing field values', async () => {
  const dist = await createTemporaryDirectory();
  await writeFile(
    join(dist, 'my-pharmacy-config.json'),
    JSON.stringify({ ...productionConfig, environment: 'test' }),
  );

  await expect(readAdminBuildScenario(dist)).rejects.toThrow(
    'invalid public structure',
  );
});
