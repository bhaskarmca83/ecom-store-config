import { ConfigError, loadConfig, z } from '@ecom/sdk-core';

const list = (def = '') =>
  z
    .string()
    .default(def)
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    );

const schema = z.object({
  SERVICE_NAME: z.string().default('ecom-store-config'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3018),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  OTLP_ENDPOINT: z.string().url().optional(),
  /** Tenant used when a request carries no tenant header or claim (single-tenant installs). */
  DEFAULT_TENANT_ID: z.string().min(1).default('default'),

  DATABASE_URL: z.string().min(1),

  /** Language used for brand copy when a text has no entry for the shopper's language. */
  DEFAULT_LOCALE: z.string().default('en'),

  /**
   * Draft preview links (FR-STF-07). When both are set, a draft theme carries a signed link that expires after
   * PREVIEW_TTL_SECONDS; the storefront checks the signature with the same secret. Without them previewUrl is null.
   */
  PREVIEW_BASE_URL: z.string().url().optional(),
  PREVIEW_SECRET: z.string().min(16).optional(),
  PREVIEW_TTL_SECONDS: z.coerce.number().int().min(30).max(86_400).default(900),

  /** Plugins to enable, in order. Plugins are compiled into the distribution (D-15). */
  PLUGINS: list(),

  /** Without brokers the module still works; events wait in the outbox. */
  KAFKA_BROKERS: z.string().optional(),
  OUTBOX_INTERVAL_MS: z.coerce.number().int().min(50).default(500),

  NODE_ENV: z.string().optional(),
  /** Fails closed: `jwt` unless `off` is set on purpose. `off` is refused when NODE_ENV=production. */
  AUTH_MODE: z.enum(['off', 'jwt']).default('jwt'),
  AUTH_ISSUER: z.string().url().optional(),
  AUTH_AUDIENCE: z.string().optional(),
  AUTH_JWKS_URL: z.string().url().optional(),
});

export type AppConfig = z.infer<typeof schema>;

export function readConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const c = loadConfig(schema, env);
  const problems: string[] = [];
  if (c.AUTH_MODE === 'off' && c.NODE_ENV === 'production')
    problems.push('AUTH_MODE=off is not allowed when NODE_ENV=production');
  if (c.AUTH_MODE === 'jwt' && !(c.AUTH_ISSUER && c.AUTH_AUDIENCE && c.AUTH_JWKS_URL))
    problems.push('AUTH_MODE=jwt needs AUTH_ISSUER, AUTH_AUDIENCE and AUTH_JWKS_URL');
  if (Boolean(c.PREVIEW_BASE_URL) !== Boolean(c.PREVIEW_SECRET))
    problems.push('PREVIEW_BASE_URL and PREVIEW_SECRET must be set together');
  if (problems.length) throw new ConfigError(problems);
  return c;
}
