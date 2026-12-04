import { cp, lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

import { createHash } from 'node:crypto';

const base = '/my-pharmacy/preview/c05/';
const args = process.argv.slice(2);
if (args.length !== 3) throw new Error('Usage: prepare-c05-pages.mjs FORMAL_DIST PREVIEW_DIST PREVIEW_PUBLIC');
const [formal, dist, publicDir] = args.map((path) => resolve(path));
const subtree = 'preview/c05';
const target = join(formal, subtree);

async function inventory(root) {
  const hashes = new Map();
  for (const item of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (item.isDirectory()) continue;
    const file = join(item.parentPath, item.name);
    if (!item.isFile()) throw new Error('Non-regular artifact: ' + file);
    hashes.set(relative(root, file).replaceAll('\\', '/'), createHash('sha256').update(await readFile(file)).digest('hex'));
  }
  return hashes;
}

const original = await inventory(formal);
if (!original.has('index.html') || !original.has('admin/index.html') || !original.has('teaching/index.json'))
  throw new Error('Incomplete formal site');
const existing = await lstat(target).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
});
if (existing) throw new Error('Preview destination already exists: ' + target);
const admin = await readFile(join(dist, 'admin/index.html'), 'utf8');
const adminEntry = [...admin.matchAll(/<script\b[^>]+src="([^"]+)"/g)]
  .map((match) => match[1])
  .find((url) => url.startsWith(base + 'assets/admin-') && url.endsWith('.js'));
if (!adminEntry) throw new Error('Admin entry could not be isolated');

await rm(join(dist, 'admin'), { recursive: true });
await rm(join(dist, adminEntry.slice(base.length)));
await rm(join(dist, 'ADMIN_GUIDE.html'));

const required = [
  'index.html',
  'images/pharmacy-cover.webp',
  'viewer-template.html',
  'THIRD_PARTY_NOTICES.md',
  'teaching/index.json',
];
const index = JSON.parse(await readFile(join(dist, 'teaching/index.json'), 'utf8'));
const published = {
  AP4444: '6985fa2a-304a-4c75-a1d8-70e986a4ef85',
  AP5555: '61c09a50-1c8b-462b-b2d4-09b8b2278595',
  DAPA22: '9c73ba8f-2a98-4df4-b0a0-d886b66c1622',
  TEST66: 'bf04492b-8785-4e0c-b0ac-aa523c0113b9',
};
for (const [code, version] of Object.entries(published)) {
  const path = 'versions/' + version + '.json';
  if (index.codes[code]?.manifest !== path) throw new Error('Unexpected version: ' + code);
  required.push('teaching/' + path);
}
const entry = await readFile(join(dist, 'index.html'), 'utf8');
for (const match of entry.matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (!match[1].startsWith(base)) throw new Error('Unexpected Vite base in entry');
  required.push(match[1].slice(base.length));
}
if (!required.some((name) => name.endsWith('.js')) || !required.some((name) => name.endsWith('.css')))
  throw new Error('Missing CSS or JavaScript entry');
for (const path of required) {
  if (!(await readFile(join(dist, path))).length) throw new Error('Empty artifact: ' + path);
}
const credentialPattern = /(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[a-zA-Z0-9_]{50,}|AKIA[A-Z0-9]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|my-pharmacy-admin-v1)/;
const files = await readdir(dist, { recursive: true, withFileTypes: true });
for (const file of files) {
  if (file.isDirectory()) continue;
  const path = relative(dist, join(file.parentPath, file.name)).replaceAll('\\', '/');
  if (!file.isFile() || (!required.includes(path) && !/^assets\/[a-zA-Z0-9_-]+\.(js|css)$/.test(path)))
    throw new Error('Unexpected published file: ' + path);
  if (path.startsWith('teaching/')) {
    const before = await readFile(join(publicDir, path));
    const after = await readFile(join(dist, path));
    if (!before.equals(after)) throw new Error('Changed teaching content: ' + path);
  }
  if (/\.(?:js|html|json|css|md)$/.test(path) && credentialPattern.test(await readFile(join(dist, path), 'utf8')))
    throw new Error('Credential-like or admin-storage content in: ' + path);
}
const preview = await inventory(dist);
await mkdir(join(formal, 'preview'), { recursive: true });
await cp(dist, target, { recursive: true, force: false, errorOnExist: true });
const merged = await inventory(formal);
for (const [file, hash] of original) {
  if (merged.get(file) !== hash) throw new Error('Formal artifact changed: ' + file);
}
for (const [file, hash] of preview) {
  if (merged.get(subtree + '/' + file) !== hash) throw new Error('Preview artifact changed: ' + file);
}
if (merged.size !== original.size + preview.size) throw new Error('Unexpected files in merged artifact');
console.log(`SHA-256 verified: ${original.size} unchanged formal files, ${preview.size} isolated C-05 files.`);
