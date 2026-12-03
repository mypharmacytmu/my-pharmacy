import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { validateGoogleCloudConfig } from '../src/google/config';

const required = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required public deployment variable: ${name}`);
  return value;
};

const config = validateGoogleCloudConfig({
  schemaVersion: 1,
  oauthClientId: required('MY_PHARMACY_OAUTH_CLIENT_ID'),
  apiKey: required('MY_PHARMACY_PUBLIC_SHEETS_API_KEY'),
  privateSpreadsheetId: required('MY_PHARMACY_PRIVATE_SPREADSHEET_ID'),
  publicSpreadsheetId: required('MY_PHARMACY_PUBLIC_SPREADSHEET_ID'),
  imageFolderId: required('MY_PHARMACY_IMAGE_FOLDER_ID'),
  backupFolderId: required('MY_PHARMACY_BACKUP_FOLDER_ID'),
  teacherAllowlist: required('MY_PHARMACY_TEACHER_ALLOWLIST').split(',').map((email) => email.trim()).filter(Boolean),
});

const destination = resolve(process.argv[2] ?? 'public/my-pharmacy-config.json');
await writeFile(destination, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', flag: 'w' });
console.log(`Wrote public browser configuration to ${destination}. This file contains no client secret or private key.`);
