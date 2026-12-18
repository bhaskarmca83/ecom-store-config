import { defineSpi } from '@ecom/sdk-ext';
import type { Storefront, ThemeBody } from '../domain/types.js';

/**
 * Extra rules a company wants before a storefront or a theme is accepted (for example "every storefront needs a
 * domain" or "brand colours must pass a contrast check"). Return the problems found; none means accepted.
 * The default accepts everything beyond the built-in checks. A plugin replaces it through `PLUGINS`.
 */
export interface ConfigValidator {
  storefront(s: Omit<Storefront, 'version' | 'updatedAt'>): string[] | Promise<string[]>;
  theme(brandKey: string, body: ThemeBody): string[] | Promise<string[]>;
}

export const ConfigValidatorSpi = defineSpi<ConfigValidator>('store-config.ConfigValidator');

export const acceptAll: ConfigValidator = { storefront: () => [], theme: () => [] };
