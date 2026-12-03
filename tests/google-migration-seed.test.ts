import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

test('legacy repository data produces a normalized seed without writing Google', async () => {
  const base = join(process.cwd(), 'tmp'); mkdirSync(base, { recursive: true });
  const folder = mkdtempSync(join(base, 'google-seed-'));
  const output = join(folder, 'seed.json');
  const before = process.argv;
  try {
    process.argv = ['node', 'google-migration-seed.ts', output];
    await import('../scripts/google-migration-seed');
    const seed = JSON.parse(readFileSync(output, 'utf8')) as { schemaVersion: number; publicRows: Record<string, unknown[][]>; legacyArchive: Record<string, unknown> };
    expect(seed.schemaVersion).toBe(1);
    expect(seed.publicRows.publication_index.length).toBeGreaterThanOrEqual(5);
    expect(Object.keys(seed.legacyArchive)).toContain('teaching/index.json');
    expect(Object.keys(seed.legacyArchive)).toContain('simulation/index.json');
  } finally {
    process.argv = before;
    rmSync(folder, { recursive: true, force: true });
  }
});
