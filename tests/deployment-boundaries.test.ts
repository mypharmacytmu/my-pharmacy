import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const workflow = (name: string) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');

test('PR verification cannot read production Google settings and production build waits for verification', () => {
  const pages = workflow('pages.yml');
  const verify = pages.slice(pages.indexOf('  verify:'), pages.indexOf('  build-production:'));
  const production = pages.slice(pages.indexOf('  build-production:'), pages.indexOf('  deploy:'));
  expect(verify).not.toContain('PROD_GOOGLE_');
  expect(verify).not.toContain('PROD_PRIVATE_SPREADSHEET_ID');
  expect(production).toContain('needs: verify');
  expect(production).toContain('name: production');
  expect(production).toContain('MY_PHARMACY_ENVIRONMENT: production');
  expect(production).toContain('vars.PROD_GOOGLE_OAUTH_CLIENT_ID');
});

test('isolated Google deployment only reads TEST-prefixed Google resource variables', () => {
  const testPages = workflow('google-test-pages.yml');
  expect(testPages).toContain('vars.TEST_GOOGLE_OAUTH_CLIENT_ID');
  expect(testPages).toContain('MY_PHARMACY_ENVIRONMENT: test');
  expect(testPages).not.toContain('vars.PROD_');
});
