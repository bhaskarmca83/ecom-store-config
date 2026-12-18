import type { Section, Storefront } from './types.js';

type Editable = Omit<Storefront, 'version' | 'updatedAt'>;

/** JSON with object keys sorted: jsonb does not keep key order, so equal content must compare equal. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

/** Which parts of a storefront differ, so consumers can ignore changes that do not concern them. */
export function changedSections(before: Editable | null, after: Editable): Section[] {
  if (!before)
    return [
      'general',
      'countries',
      'locales',
      'price-chain',
      'feature-flags',
      'providers',
      'domains',
      'brand',
    ];
  const out: Section[] = [];
  if (
    before.name !== after.name ||
    before.defaultCountry !== after.defaultCountry ||
    before.storePriceForDelivery !== after.storePriceForDelivery
  )
    out.push('general');
  const money = (s: Editable) => s.countries.map(({ locales: _l, ...rest }) => rest); // eslint-disable-line @typescript-eslint/no-unused-vars
  if (!same(money(before), money(after))) out.push('countries');
  const loc = (s: Editable) => [
    s.defaultLocale,
    s.localeFallbacks,
    s.countries.map((c) => c.locales),
  ];
  if (!same(loc(before), loc(after))) out.push('locales');
  if (!same(before.priceChain, after.priceChain)) out.push('price-chain');
  if (!same(before.featureFlags, after.featureFlags)) out.push('feature-flags');
  if (!same(before.providers, after.providers)) out.push('providers');
  if (!same(before.domains, after.domains)) out.push('domains');
  if (before.brandKey !== after.brandKey) out.push('brand');
  return out;
}
