import { OUTBOX_MIGRATION_SQL, type PgPool } from '@ecom/sdk-outbox';

/** Forward-only migrations. Every table has tenant_id (FR-PLT-01). The outbox tables come from the SDK. */
const MIGRATIONS: { id: string; sql: string }[] = [
  { id: '0001-outbox', sql: OUTBOX_MIGRATION_SQL },
  {
    id: '0002-store-config',
    sql: `
CREATE TABLE tenant (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per storefront. Countries (currency, locales, tax mode), locale fallbacks and provider settings are small
-- and always read with the storefront, so they are JSON columns rather than child tables (ERD ECOM-D09 shows the
-- logical model).
CREATE TABLE storefront (
  tenant_id                TEXT NOT NULL REFERENCES tenant (id),
  store_key                TEXT NOT NULL,
  name                     TEXT NOT NULL,
  brand_key                TEXT NOT NULL,
  domains                  TEXT[] NOT NULL DEFAULT '{}',
  default_country          CHAR(2) NOT NULL,
  default_locale           TEXT NOT NULL,
  locale_fallbacks         JSONB NOT NULL DEFAULT '{}',
  countries                JSONB NOT NULL,
  price_chain              TEXT[] NOT NULL,
  store_price_for_delivery BOOLEAN NOT NULL DEFAULT false,
  feature_flags            JSONB NOT NULL DEFAULT '{}',
  providers                JSONB NOT NULL DEFAULT '{}',
  version                  INTEGER NOT NULL,
  updated_at               TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, store_key)
);

-- A brand has at most one draft (revision counts saves) and any number of immutable published versions.
CREATE TABLE brand_theme_draft (
  tenant_id TEXT NOT NULL REFERENCES tenant (id),
  brand_key TEXT NOT NULL,
  revision  INTEGER NOT NULL,
  tokens    JSONB NOT NULL,
  assets    JSONB NOT NULL DEFAULT '{}',
  content   JSONB NOT NULL DEFAULT '{}',
  PRIMARY KEY (tenant_id, brand_key)
);
CREATE TABLE brand_theme (
  tenant_id    TEXT NOT NULL REFERENCES tenant (id),
  brand_key    TEXT NOT NULL,
  version      INTEGER NOT NULL,
  tokens       JSONB NOT NULL,
  assets       JSONB NOT NULL,
  content      JSONB NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, brand_key, version)
);
`,
  },
];

/** Applies pending migrations once, under an advisory lock so replicas starting together do not race. */
export async function migrate(pool: PgPool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', ['ecom-store-config-migrate']);
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migration (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())',
    );
    for (const m of MIGRATIONS) {
      const done = await client.query('SELECT 1 FROM schema_migration WHERE id = $1', [m.id]);
      if (done.rows.length) continue;
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migration (id) VALUES ($1)', [m.id]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await client
      .query('SELECT pg_advisory_unlock(hashtext($1))', ['ecom-store-config-migrate'])
      .catch(() => {});
    client.release();
  }
}
