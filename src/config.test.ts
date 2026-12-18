import { describe, expect, it } from 'vitest';
import { readConfig } from './config.js';

const ok = { DATABASE_URL: 'postgres://x', AUTH_MODE: 'off' };
describe('readConfig', () => {
  it('reads defaults', () => {
    const c = readConfig(ok);
    expect(c.PORT).toBe(3018);
    expect(c.PLUGINS).toEqual([]);
  });
  it('refuses AUTH_MODE=off in production and jwt without settings', () => {
    expect(() => readConfig({ ...ok, NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => readConfig({ DATABASE_URL: 'postgres://x' })).toThrow(/AUTH_ISSUER/);
  });
  it('wants the preview settings together', () => {
    expect(() => readConfig({ ...ok, PREVIEW_BASE_URL: 'https://s.test/preview' })).toThrow(
      /together/,
    );
    expect(
      readConfig({
        ...ok,
        PREVIEW_BASE_URL: 'https://s.test/preview',
        PREVIEW_SECRET: 'x'.repeat(16),
      }).PREVIEW_TTL_SECONDS,
    ).toBe(900);
  });
});
