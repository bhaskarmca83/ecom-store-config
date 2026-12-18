import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import pg from 'pg';
import { compose, type Overrides } from '../src/compose.js';
import { readConfig } from '../src/config.js';
import { silentLogger } from '../src/app/logger.js';

export const TENANT = 'qa-tenant';
export const OTHER_TENANT = 'qa-other';

export async function freshDatabase(adminUrl: string): Promise<string> {
  const name = `sc_${randomUUID().replace(/-/g, '')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const u = new URL(adminUrl);
  u.pathname = `/${name}`;
  return u.toString();
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export interface Stack {
  base: string;
  databaseUrl: string;
  mod: Awaited<ReturnType<typeof compose>>;
  send(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Reply>;
  get(path: string, headers?: Record<string, string>): Promise<Reply>;
  close(): Promise<void>;
}

/** A module on its own throw-away database. Auth is off unless the test passes `auth` or AUTH_MODE. */
export async function startStack(
  adminUrl: string,
  env: Record<string, string> = {},
  o: Overrides = {},
  databaseUrl?: string,
): Promise<Stack> {
  const url = databaseUrl ?? (await freshDatabase(adminUrl));
  const config = readConfig({
    AUTH_MODE: 'off',
    DEFAULT_TENANT_ID: TENANT,
    DATABASE_URL: url,
    PORT: '0',
    ...env,
  });
  const mod = await compose(config, silentLogger, o);
  const server: Server = await mod.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const send: Stack['send'] = async (method, path, body, headers = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-tenant-id': TENANT, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  return {
    base,
    databaseUrl: url,
    mod,
    send,
    get: (p, h) => send('GET', p, undefined, h),
    close: () => mod.close(),
  };
}

/** A clock the test can move. */
export function fakeClock(iso: string) {
  let t = Date.parse(iso);
  return {
    now: () => new Date(t),
    set: (next: string) => {
      t = Date.parse(next);
    },
  };
}

export const storefront = {
  name: 'Alder Outfitters',
  brandKey: 'default',
  domains: ['shop.example.test'],
  defaultCountry: 'US',
  defaultLocale: 'en-US',
  localeFallbacks: { 'es-MX': ['es', 'en'] },
  countries: [
    {
      country: 'US',
      currency: 'USD',
      locales: ['en-US', 'es-US'],
      taxMode: 'exclusive',
      distanceUnit: 'mi',
    },
    {
      country: 'MX',
      currency: 'MXN',
      locales: ['es-MX'],
      taxMode: 'inclusive',
      distanceUnit: 'km',
    },
  ],
  priceChain: ['store', 'storefront', 'country'],
  featureFlags: { buyNow: true },
  providers: { tax: 'http', shipping: 'none', stock: 'http', payment: 'stub' },
};

export const tokens = {
  color: { $type: 'color', brand: { $value: '#1f5f4a' }, action: { $value: '{color.brand}' } },
};

/** Events the module wrote to its outbox, oldest first. */
export async function outboxEvents(databaseUrl: string): Promise<any[]> {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    return (await db.query('select event from outbox order by seq')).rows.map((r) => r.event);
  } finally {
    await db.end();
  }
}
