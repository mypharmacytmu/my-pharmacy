import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const isIdentifier = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{10,}$/.test(value);

export async function readAdminBuildScenario(distDirectory) {
  let config;
  try {
    config = JSON.parse(
      await readFile(join(distDirectory, 'my-pharmacy-config.json'), 'utf8'),
    );
  } catch (error) {
    if (error?.code === 'ENOENT') return 'unconfigured';
    throw new Error('Pages runtime config is not valid JSON.', { cause: error });
  }

  const resources = [
    config?.privateSpreadsheetId,
    config?.publicSpreadsheetId,
    config?.imageFolderId,
    config?.backupFolderId,
  ];
  const hasForbiddenKey = Object.keys(config ?? {}).some((key) =>
    /client[_-]?secret|private[_-]?key|service[_-]?account/i.test(key),
  );
  const isValidProductionConfig =
    config &&
    typeof config === 'object' &&
    !Array.isArray(config) &&
    !hasForbiddenKey &&
    config.schemaVersion === 2 &&
    config.environment === 'production' &&
    typeof config.googleProjectNumber === 'string' &&
    /^\d{6,20}$/.test(config.googleProjectNumber) &&
    typeof config.oauthClientId === 'string' &&
    config.oauthClientId.endsWith('.apps.googleusercontent.com') &&
    isIdentifier(config.apiKey) &&
    resources.every(isIdentifier) &&
    new Set(resources).size === resources.length &&
    Array.isArray(config.teacherAllowlist) &&
    config.teacherAllowlist.length > 0 &&
    config.teacherAllowlist.every(
      (email) => typeof email === 'string' && /^[^@\s]+@[^@\s]+$/.test(email),
    );

  if (!isValidProductionConfig) {
    throw new Error(
      'Pages production runtime config is incomplete or has an invalid public structure.',
    );
  }

  return 'production';
}
