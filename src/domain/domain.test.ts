import { describe, expect, it } from 'vitest';
import { localeChain, localise } from './localise.js';
import { changedSections } from './sections.js';
import type { Storefront } from './types.js';

describe('localise', () => {
  it('builds the chain es-MX, es, default', () => {
    expect(localeChain('es-mx,en;q=0.5', 'en')).toEqual(['es-MX', 'es', 'en']);
    expect(localeChain(undefined, 'en')).toEqual(['en']);
  });
  it('picks copy and menu labels by chain, falling back to the first entry', () => {
    const content = {
      tagline: { en: 'Hi', es: 'Hola' },
      menu: [{ label: { en: 'Shop', es: 'Tienda' }, href: '/p' }],
      plain: 'x',
    };
    expect(localise(content, ['es-MX', 'es', 'en'])).toEqual({
      tagline: 'Hola',
      menu: [{ label: 'Tienda', href: '/p' }],
      plain: 'x',
    });
    expect(localise({ t: { fr: 'Salut' } }, ['en'])).toEqual({ t: 'Salut' });
  });
});

const base: Omit<Storefront, 'version' | 'updatedAt'> = {
  key: 'a',
  name: 'A',
  brandKey: 'b',
  domains: [],
  defaultCountry: 'US',
  defaultLocale: 'en-US',
  localeFallbacks: {},
  countries: [{ country: 'US', currency: 'USD', locales: ['en-US'], taxMode: 'exclusive' }],
  priceChain: ['country'],
  storePriceForDelivery: false,
  featureFlags: {},
  providers: {},
};
describe('changedSections', () => {
  it('names only what changed', () => {
    expect(changedSections(base, base)).toEqual([]);
    expect(changedSections(base, { ...base, providers: { tax: 'none' } })).toEqual(['providers']);
    expect(changedSections(base, { ...base, priceChain: ['store', 'country'] })).toEqual([
      'price-chain',
    ]);
    expect(changedSections(base, { ...base, featureFlags: { x: true } })).toEqual([
      'feature-flags',
    ]);
    expect(changedSections(base, { ...base, brandKey: 'c' })).toEqual(['brand']);
    const more = { ...base, countries: [{ ...base.countries[0]!, locales: ['en-US', 'es-US'] }] };
    expect(changedSections(base, more)).toEqual(['locales']);
    const tax = { ...base, countries: [{ ...base.countries[0]!, taxMode: 'inclusive' as const }] };
    expect(changedSections(base, tax)).toEqual(['countries']);
  });
  it('lists every section for a new storefront', () => {
    expect(changedSections(null, base)).toHaveLength(8);
  });
});

describe('changedSections key order', () => {
  it('ignores the order of object keys', () => {
    const a = {
      ...base,
      featureFlags: { x: true, y: false },
      providers: { tax: 'http', shipping: 'none' },
    };
    const b = {
      ...base,
      featureFlags: { y: false, x: true },
      providers: { shipping: 'none', tax: 'http' },
    };
    expect(changedSections(a, b)).toEqual([]);
  });
});
