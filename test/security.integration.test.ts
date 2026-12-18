import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SignJWT } from 'jose';
import { TokenVerifier } from '@ecom/sdk-auth';
import { OTHER_TENANT, TENANT, outboxEvents, startStack, storefront, type Stack } from './stack.js';

const key = new TextEncoder().encode('test-secret-test-secret-test-secret-1234');
const issuer = 'https://auth.test/realms/ecom';
const audience = 'ecom-store-config';
const bearer = async (scope: string, tenant?: string) => ({
  authorization: `Bearer ${await new SignJWT({ scope, ...(tenant ? { tenant_id: tenant } : {}) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('svc')
    .setIssuer(issuer)
    .setAudience(audience)
    .setExpirationTime('5m')
    .sign(key)}`,
});

let s: Stack;
beforeAll(async () => {
  s = await startStack(
    inject('pgUrl'),
    {
      AUTH_MODE: 'jwt',
      AUTH_ISSUER: issuer,
      AUTH_AUDIENCE: audience,
      AUTH_JWKS_URL: 'https://auth.test/jwks',
    },
    { auth: new TokenVerifier({ issuer, audience, key }) },
  );
});
afterAll(async () => {
  await s.close();
});
const SF = '/api/v1/store-config/storefronts';

describe('authentication and scopes', () => {
  it('keeps reads of storefronts and published themes public', async () => {
    expect((await s.get(SF)).status).toBe(200);
    expect((await s.get(`${SF}/none`)).status).toBe(404);
    expect((await s.get('/api/v1/store-config/themes/none')).status).toBe(404);
  });
  it('needs a token for writes and drafts', async () => {
    expect((await s.send('PUT', `${SF}/main`, storefront)).status).toBe(401);
    expect((await s.get('/api/v1/store-config/theme-drafts/default')).status).toBe(401);
  });
  it('needs the right scope', async () => {
    const readOnly = await bearer('store-config:read');
    expect((await s.send('PUT', `${SF}/main`, storefront, readOnly)).status).toBe(403);
    expect((await s.get('/api/v1/store-config/theme-drafts/default', readOnly)).status).toBe(404); // allowed, none yet
  });
  it('takes the tenant from the token, not from a header', async () => {
    const w = await bearer('store-config:write', OTHER_TENANT);
    const r = await s.send('PUT', `${SF}/main`, storefront, { ...w, 'x-tenant-id': TENANT });
    expect(r.status).toBe(200);
    expect((await s.get(`${SF}/main`, { 'x-tenant-id': OTHER_TENANT })).status).toBe(200);
    expect((await s.get(`${SF}/main`, { 'x-tenant-id': TENANT })).status).toBe(404);
    expect((await outboxEvents(s.databaseUrl)).length).toBe(1);
  });
});
