import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  contractOperations,
  validateEventData,
  validateProblem,
  validateSchema,
} from './contract.js';
import {
  OTHER_TENANT,
  outboxEvents,
  startStack,
  storefront,
  tokens,
  fakeClock,
  type Stack,
} from './stack.js';

const clock = fakeClock('2026-12-18T10:00:00Z');
let s: Stack;
beforeAll(async () => {
  s = await startStack(
    inject('pgUrl'),
    {
      PREVIEW_BASE_URL: 'https://shop.example.test/preview',
      PREVIEW_SECRET: 'preview-secret-1234567',
    },
    { clock },
  );
});
afterAll(async () => {
  await s.close();
});
const SF = '/api/v1/store-config/storefronts';
const TH = '/api/v1/store-config/themes';
const DR = '/api/v1/store-config/theme-drafts';

describe('storefronts', () => {
  it('creates a storefront, reads it back and matches the contract', async () => {
    const put = await s.send('PUT', `${SF}/main`, storefront, { 'if-match': '0' });
    expect(put.status).toBe(200);
    expect(put.headers.get('etag')).toBe('"1"');
    expect(validateSchema('Storefront', put.body)).toEqual([]);
    const got = await s.get(`${SF}/main`);
    expect(got.body).toMatchObject({
      key: 'main',
      version: 1,
      providers: { shipping: 'none', payment: 'stub' },
    });
    expect(got.headers.get('cache-control')).toContain('max-age');
    const list = await s.get(SF);
    expect(list.body.items.map((i: { key: string }) => i.key)).toEqual(['main']);
  });

  it('answers 304 for an unchanged storefront', async () => {
    const r = await s.get(`${SF}/main`, { 'if-none-match': '"1"' });
    expect(r.status).toBe(304);
  });

  it('changes nothing and publishes nothing when the same content is saved again', async () => {
    const r = await s.send('PUT', `${SF}/main`, storefront);
    expect(r.body.version).toBe(1);
    expect((await outboxEvents(s.databaseUrl)).length).toBe(1);
  });

  it('bumps the version and names the changed section only', async () => {
    const r = await s.send(
      'PUT',
      `${SF}/main`,
      { ...storefront, providers: { ...storefront.providers, tax: 'none' } },
      { 'if-match': '"1"' },
    );
    expect(r.body.version).toBe(2);
    const events = await outboxEvents(s.databaseUrl);
    const last = events.at(-1);
    expect(last.type).toBe('ecom.store-config.store-config-changed.v1');
    expect(last.data).toEqual({
      storeKey: 'main',
      changeType: 'updated',
      sections: ['providers'],
      version: 2,
    });
    expect(validateEventData('store-config-changed.v1.schema.json', last.data)).toEqual([]);
    expect(events[0].data.changeType).toBe('created');
    expect(
      events[0].tenantid ?? events[0].tenantId ?? events[0].extensions?.tenantid,
    ).toBeDefined();
  });

  it('refuses a stale If-Match with 412 and a create when it exists', async () => {
    const stale = await s.send('PUT', `${SF}/main`, storefront, { 'if-match': '"1"' });
    expect(stale.status).toBe(412);
    expect(validateProblem(stale.body)).toEqual([]);
    expect((await s.send('PUT', `${SF}/main`, storefront, { 'if-match': '0' })).status).toBe(412);
    expect((await s.send('PUT', `${SF}/main`, storefront, { 'if-match': 'abc' })).status).toBe(400);
  });

  it('rejects an inconsistent storefront with 422 and the list of problems', async () => {
    const bad = { ...storefront, defaultCountry: 'CA', priceChain: ['store'] };
    const r = await s.send('PUT', `${SF}/bad`, bad);
    expect(r.status).toBe(422);
    expect(r.body.problems).toHaveLength(2);
    expect(validateProblem(r.body)).toEqual([]);
    expect((await s.get(`${SF}/bad`)).status).toBe(404);
  });

  it('rejects a bad shape or key with 400 and an unknown provider key', async () => {
    expect((await s.send('PUT', `${SF}/Bad_Key`, storefront)).status).toBe(400);
    expect((await s.send('PUT', `${SF}/x1`, { ...storefront, countries: [] })).status).toBe(400);
    expect(
      (await s.send('PUT', `${SF}/x1`, { ...storefront, providers: { tax: 'Nope!' } })).status,
    ).toBe(400);
    expect(
      (await s.send('PUT', `${SF}/x1`, { ...storefront, providers: { loyalty: 'http' } })).status,
    ).toBe(400);
  });

  it('keeps tenants apart', async () => {
    expect((await s.get(`${SF}/main`, { 'x-tenant-id': OTHER_TENANT })).status).toBe(404);
    const other = await s.send(
      'PUT',
      `${SF}/main`,
      { ...storefront, name: 'Other' },
      { 'x-tenant-id': OTHER_TENANT },
    );
    expect(other.body.version).toBe(1);
    expect((await s.get(`${SF}/main`)).body.name).toBe('Alder Outfitters');
  });

  it('lets a company rule (ConfigValidator SPI) refuse a storefront', async () => {
    const strict = await startStack(
      inject('pgUrl'),
      {},
      {
        spis: (r) => {
          r.override(
            { name: 'store-config.ConfigValidator' },
            {
              storefront: (x: { domains: string[] }) =>
                x.domains.length ? [] : ['every storefront needs a domain'],
              theme: () => [],
            },
            'company',
          );
        },
      },
    );
    const r = await strict.send('PUT', `${SF}/nodomain`, { ...storefront, domains: [] });
    expect(r.status).toBe(422);
    expect(r.body.problems).toEqual(['every storefront needs a domain']);
    await strict.close();
  });
});

describe('brand themes', () => {
  const body = {
    tokens,
    assets: { logo: 'brand/default/logo.svg' },
    content: {
      tagline: { en: 'Gear', es: 'Equipo' },
      menu: [{ label: { en: 'Shop', es: 'Tienda' } }],
    },
  };

  it('has nothing published at first', async () => {
    expect((await s.get(`${TH}/default`)).status).toBe(404);
    expect((await s.get(`${DR}/default`)).status).toBe(404);
  });

  it('saves a draft with a signed preview link and checks the tokens', async () => {
    const r = await s.send('PUT', `${DR}/default`, body, { 'if-match': '0' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ brandKey: 'default', status: 'draft', version: 1 });
    expect(validateSchema('BrandTheme', r.body)).toEqual([]);
    const url = new URL(r.body.previewUrl);
    expect(url.searchParams.get('sig')).toMatch(/^[0-9a-f]{64}$/);
    expect(Number(url.searchParams.get('exp'))).toBe(Date.parse('2026-12-18T10:15:00Z') / 1000);
    const bad = await s.send('PUT', `${DR}/default`, {
      ...body,
      tokens: { a: { $value: '{missing}' } },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.problems[0]).toMatch(/does not exist/);
    expect((await s.send('PUT', `${DR}/default`, body, { 'if-match': '0' })).status).toBe(412);
  });

  it('publishes versions, serves copy in the request language and keeps old versions', async () => {
    const p1 = await s.send('POST', `${DR}/default/publish`, undefined, { 'if-match': '"1"' });
    expect(p1.status).toBe(200);
    expect(p1.body).toMatchObject({ status: 'published', version: 1 });
    await s.send(
      'PUT',
      `${DR}/default`,
      { ...body, assets: { logo: 'brand/default/logo-v2.svg' } },
      { 'if-match': '1' },
    );
    const p2 = await s.send('POST', `${DR}/default/publish`);
    expect(p2.body.version).toBe(2);
    expect(
      (await s.send('POST', `${DR}/default/publish`, undefined, { 'if-match': '1' })).status,
    ).toBe(412);

    const es = await s.get(`${TH}/default`, { 'accept-language': 'es-MX' });
    expect(es.body.content).toEqual({ tagline: 'Equipo', menu: [{ label: 'Tienda' }] });
    expect(es.body.assets.logo).toContain('logo-v2');
    expect(validateSchema('BrandTheme', es.body)).toEqual([]);
    const en = await s.get(`${TH}/default`);
    expect(en.body.content.tagline).toBe('Gear');
    expect(en.headers.get('etag')).not.toBe(es.headers.get('etag'));
    const old = await s.get(`${TH}/default?version=1`);
    expect(old.body.assets.logo).toBe('brand/default/logo.svg');
    expect((await s.get(`${TH}/default?version=9`)).status).toBe(404);

    const events = (await outboxEvents(s.databaseUrl)).filter((e) =>
      e.type.includes('brand-theme'),
    );
    expect(events.map((e) => e.data.version)).toEqual([1, 2]);
    expect(events[1].data.previousVersion).toBe(1);
    expect(events[0].data.previousVersion).toBeNull();
    for (const e of events)
      expect(validateEventData('brand-theme-published.v1.schema.json', e.data)).toEqual([]);
  });

  it('reads the draft with all locales (admin)', async () => {
    const d = await s.get(`${DR}/default`);
    expect(d.body.content.tagline).toEqual({ en: 'Gear', es: 'Equipo' });
    expect(d.headers.get('cache-control')).toBe('no-store');
  });
});

describe('theme rollback', () => {
  const rb = (version: unknown, headers: Record<string, string> = {}) =>
    s.send('POST', `${TH}/default/rollback`, { version }, headers);

  it('publishes a new version copied from an earlier one, keeps history, and replaces the draft', async () => {
    const before = (await s.get(`${TH}/default`)).body; // latest (v2, logo-v2)
    expect(before.version).toBe(2);
    const r = await rb(1);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'published', version: 3 });
    expect(validateSchema('BrandTheme', r.body)).toEqual([]);
    expect(r.body.assets.logo).toBe('brand/default/logo.svg');
    const live = (await s.get(`${TH}/default`)).body;
    expect(live.version).toBe(3);
    expect(live.assets.logo).toBe('brand/default/logo.svg');
    expect((await s.get(`${TH}/default?version=2`)).body.assets.logo).toContain('logo-v2'); // history kept
    const draft = (await s.get(`${DR}/default`)).body;
    expect(draft.assets.logo).toBe('brand/default/logo.svg'); // next edit starts from what is live
    expect(draft.content.tagline).toEqual({ en: 'Gear', es: 'Equipo' }); // all locales survive
    const events = (await outboxEvents(s.databaseUrl)).filter((e) =>
      e.type.includes('brand-theme'),
    );
    expect(events.at(-1)!.data).toMatchObject({ version: 3, previousVersion: 2 });
    expect(validateEventData('brand-theme-published.v1.schema.json', events.at(-1)!.data)).toEqual(
      [],
    );
  });

  it('refuses the live version (409), an unknown version (404), a bad body (400) and a stale draft tag (412)', async () => {
    expect((await rb(3)).status).toBe(409);
    expect((await rb(9)).status).toBe(404);
    expect((await rb('x')).status).toBe(400);
    expect((await rb(1, { 'if-match': '"99"' })).status).toBe(412);
  });
});

describe('contract coverage', () => {
  it('serves every operation of the contract', async () => {
    const ops = contractOperations();
    expect(ops.map((o) => o.operationId).sort()).toEqual([
      'getDraftTheme',
      'getPublishedTheme',
      'getStorefront',
      'listStorefronts',
      'publishTheme',
      'rollbackTheme',
      'saveDraftTheme',
      'upsertStorefront',
    ]);
    for (const o of ops) {
      const path = o.path.replace('{storeKey}', 'main').replace('{brandKey}', 'default');
      const r = await s.send(o.method, path, o.method === 'GET' ? undefined : {});
      expect([200, 400, 401, 404, 412, 422], `${o.method} ${path}`).toContain(r.status);
      expect(r.body?.code ?? '').not.toBe('STORE_CONFIG_NOT_FOUND_ROUTE');
    }
  });
  it('returns problem details for an unknown route', async () => {
    const r = await s.get('/api/v1/store-config/nope');
    expect(r.status).toBe(404);
    expect(validateProblem(r.body)).toEqual([]);
  });
});
