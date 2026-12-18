export type TaxMode = 'inclusive' | 'exclusive';

export interface StorefrontCountry {
  country: string;
  currency: string;
  locales: string[];
  taxMode: TaxMode;
  assortmentKey?: string;
  distanceUnit?: 'mi' | 'km';
}

/** Which provider each optional capability uses: `none` (off), `http` (platform module) or a plugin name. */
export interface Providers {
  tax?: string;
  shipping?: string;
  stock?: string;
  payment?: string;
}

export interface Storefront {
  key: string;
  name: string;
  brandKey: string;
  domains: string[];
  defaultCountry: string;
  defaultLocale: string;
  localeFallbacks: Record<string, string[]>;
  countries: StorefrontCountry[];
  priceChain: string[];
  storePriceForDelivery: boolean;
  featureFlags: Record<string, boolean>;
  providers: Providers;
  version: number;
  updatedAt: string;
}

export type Section =
  | 'general'
  | 'countries'
  | 'locales'
  | 'price-chain'
  | 'feature-flags'
  | 'providers'
  | 'domains'
  | 'brand';

export interface ThemeBody {
  tokens: Record<string, unknown>;
  assets: Record<string, string>;
  content: Record<string, unknown>;
}

export interface Theme extends ThemeBody {
  brandKey: string;
  status: 'draft' | 'published';
  version: number;
  publishedAt: string | null;
}
