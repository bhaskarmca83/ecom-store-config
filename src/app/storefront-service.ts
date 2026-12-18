import { buildMessage } from '@ecom/sdk-outbox';
import { changedSections } from '../domain/sections.js';
import type { Storefront } from '../domain/types.js';
import { invalid, notFound, staleVersion, unprocessable } from './errors.js';
import type { Clock, StorefrontInput, UnitOfWork } from './ports.js';
import type { ConfigValidator } from './spi.js';

export const STORE_CONFIG_CHANGED_TOPIC = 'ecom.store-config.store-config-changed.v1';

/** Returns the problems that make a storefront inconsistent, beyond what the field shapes already prove. */
export function checkStorefront(s: StorefrontInput): string[] {
  const out: string[] = [];
  const countries = s.countries.map((c) => c.country);
  if (new Set(countries).size !== countries.length)
    out.push('countries: a country is listed twice');
  const home = s.countries.find((c) => c.country === s.defaultCountry);
  if (!home)
    out.push(`defaultCountry ${s.defaultCountry} is not one of the storefront's countries`);
  else if (!home.locales.includes(s.defaultLocale))
    out.push(`defaultLocale ${s.defaultLocale} is not a locale of ${s.defaultCountry}`);
  if (new Set(s.priceChain).size !== s.priceChain.length)
    out.push('priceChain: a scope type is listed twice');
  if (s.priceChain.at(-1) !== 'country' && !s.priceChain.includes('country'))
    out.push('priceChain: must include "country" so every shopper can be priced');
  if (new Set(s.domains).size !== s.domains.length) out.push('domains: a domain is listed twice');
  return out;
}

export class StorefrontService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly validator: () => ConfigValidator,
    private readonly clock: Clock,
  ) {}

  list(tenantId: string) {
    return this.uow.run((tx) => tx.storefronts.list(tenantId));
  }

  async get(tenantId: string, key: string): Promise<Storefront> {
    const s = await this.uow.run((tx) => tx.storefronts.get(tenantId, key));
    if (!s) throw notFound(`Storefront ${key}`);
    return s;
  }

  /**
   * Creates or replaces a storefront. `expected` is the version the caller read (0 means "must not exist yet");
   * undefined skips the check. Saving the same content again changes nothing and publishes nothing.
   */
  async upsert(
    tenantId: string,
    key: string,
    body: Omit<StorefrontInput, 'key'>,
    expected: number | undefined,
  ): Promise<Storefront> {
    const input: StorefrontInput = { ...body, key };
    const problems = [...checkStorefront(input), ...(await this.validator().storefront(input))];
    if (problems.length)
      throw unprocessable('STORE_CONFIG_STOREFRONT_INVALID', problems[0]!, { problems });
    return this.uow.run(async (tx) => {
      await tx.tenants.ensure(tenantId);
      const current = await tx.storefronts.get(tenantId, key, true);
      if (expected !== undefined && expected !== (current?.version ?? 0))
        throw staleVersion(`Storefront ${key}`);
      const sections = changedSections(current, input);
      if (current && sections.length === 0) return current;
      const at = this.clock.now();
      const saved = current
        ? await tx.storefronts.update(tenantId, input, current.version + 1, at)
        : await tx.storefronts.insert(tenantId, input, at);
      await tx.outbox.add([
        buildMessage({
          source: 'ecom/store-config',
          type: STORE_CONFIG_CHANGED_TOPIC,
          topic: STORE_CONFIG_CHANGED_TOPIC,
          aggregateId: key,
          tenantId,
          data: {
            storeKey: key,
            changeType: current ? 'updated' : 'created',
            sections,
            version: saved.version,
          },
        }),
      ]);
      return saved;
    });
  }
}

export { invalid };
