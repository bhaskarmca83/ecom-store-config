// Loads the demo storefront and its brand theme (seed/demo.json): the pretend outdoor shop "Alder Outfitters", US and
// Mexico, English and Spanish. Demo data only: it never runs in tests, and tests never write to the demo database.
// Running it twice changes nothing (saving the same content again is a no-op).
//   pnpm seed            uses the same environment variables as the service (DATABASE_URL, ...)
import { readFileSync } from 'node:fs';
import { compose } from './compose.js';
import { readConfig } from './config.js';
import type { Logger } from './app/logger.js';
import type { StorefrontInput } from './app/ports.js';

interface Demo {
  tenant: string;
  storefronts: (StorefrontInput & { key: string })[];
  themes: {
    brandKey: string;
    tokens: Record<string, unknown>;
    assets: Record<string, string>;
    content: Record<string, unknown>;
  }[];
}

const demo = JSON.parse(readFileSync(process.env['SEED_FILE'] ?? 'seed/demo.json', 'utf8')) as Demo;
const config = readConfig({ ...process.env, AUTH_MODE: 'off' }); // the loader never serves requests
const log: Logger = {
  debug: () => {},
  info: (m) => console.log(m),
  warn: (m) => console.warn(m),
  error: (m) => console.error(m),
};
const mod = await compose({ ...config, KAFKA_BROKERS: undefined }, log);
const tenant = demo.tenant;

for (const s of demo.storefronts) {
  const { key, ...body } = s;
  const saved = await mod.storefronts.upsert(tenant, key, body, undefined);
  console.log(`storefront ${key}: version ${saved.version}`);
}
for (const t of demo.themes) {
  const { brandKey, ...body } = t;
  const existing = await mod.uow.run((tx) => tx.themes.published(tenant, brandKey));
  if (existing) {
    console.log(`theme ${brandKey}: already published (version ${existing.version})`);
    continue;
  }
  await mod.themes.saveDraft(tenant, brandKey, body, undefined);
  const p = await mod.themes.publish(tenant, brandKey, undefined);
  console.log(`theme ${brandKey}: published version ${p.version}`);
}
await mod.close();
