import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hasGoogleResourceIds, validateGoogleBootstrapConfig } from '../src/google/config';

const required = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required public deployment variable: ${name}`);
  return value;
};

const optional = (name: string) => process.env[name]?.trim() || undefined;

const environment = optional('MY_PHARMACY_ENVIRONMENT') ?? 'production';
const config = validateGoogleBootstrapConfig({
  schemaVersion: 2,
  environment,
  googleProjectNumber: required('MY_PHARMACY_GOOGLE_PROJECT_NUMBER'),
  oauthClientId: required('MY_PHARMACY_OAUTH_CLIENT_ID'),
  apiKey: required('MY_PHARMACY_PUBLIC_SHEETS_API_KEY'),
  privateSpreadsheetId: optional('MY_PHARMACY_PRIVATE_SPREADSHEET_ID'),
  publicSpreadsheetId: optional('MY_PHARMACY_PUBLIC_SPREADSHEET_ID'),
  imageFolderId: optional('MY_PHARMACY_IMAGE_FOLDER_ID'),
  backupFolderId: optional('MY_PHARMACY_BACKUP_FOLDER_ID'),
  teacherAllowlist: required('MY_PHARMACY_TEACHER_ALLOWLIST').split(',').map((email) => email.trim()).filter(Boolean),
});
if (environment !== 'test' && !hasGoogleResourceIds(config))
  throw new Error('Production public configuration requires all four Google resource IDs.');

const destination = resolve(process.argv[2] ?? 'public/my-pharmacy-config.json');
await writeFile(destination, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', flag: 'w' });
console.log(`Wrote public browser configuration to ${destination}. This file contains no client secret or private key.`);
