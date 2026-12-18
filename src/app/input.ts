import { z } from 'zod';

const PROVIDER = z.string().regex(/^[a-z][a-z0-9-]*$/);
const LOCALE = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);
const KEY = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const keyParam = z.string().regex(KEY);

export const providersInput = z
  .object({ tax: PROVIDER, shipping: PROVIDER, stock: PROVIDER, payment: PROVIDER })
  .partial()
  .strict();

export const countryInput = z
  .object({
    country: z.string().regex(/^[A-Z]{2}$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    locales: z.array(LOCALE).min(1),
    taxMode: z.enum(['inclusive', 'exclusive']),
    assortmentKey: z.string().min(1).optional(),
    distanceUnit: z.enum(['mi', 'km']).optional(),
  })
  .strict();

/** The writable part of a storefront (`key`, `version` and `updatedAt` are read-only and ignored if sent). */
export const storefrontInput = z
  .object({
    name: z.string().min(1).max(200),
    brandKey: z.string().regex(KEY),
    domains: z.array(z.string().min(1)).default([]),
    defaultCountry: z.string().regex(/^[A-Z]{2}$/),
    defaultLocale: LOCALE,
    localeFallbacks: z.record(LOCALE, z.array(LOCALE)).default({}),
    countries: z.array(countryInput).min(1),
    priceChain: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).min(1),
    storePriceForDelivery: z.boolean().default(false),
    featureFlags: z.record(z.string(), z.boolean()).default({}),
    providers: providersInput.default({}),
  })
  .loose();

export const themeInput = z
  .object({
    tokens: z.record(z.string(), z.unknown()),
    assets: z.record(z.string(), z.string()).default({}),
    content: z.record(z.string(), z.unknown()).default({}),
  })
  .loose();
