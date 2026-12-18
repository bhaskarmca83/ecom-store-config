import type pg from 'pg';
import { PgOutboxWriter } from '@ecom/sdk-outbox';
import type {
  StorefrontInput,
  StorefrontRepository,
  ThemeRepository,
  Tx,
  UnitOfWork,
} from '../app/ports.js';
import type { Storefront, Theme, ThemeBody } from '../domain/types.js';

type Db = pg.PoolClient;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const storefrontOf = (r: Row): Storefront => ({
  key: r.store_key,
  name: r.name,
  brandKey: r.brand_key,
  domains: r.domains,
  defaultCountry: r.default_country,
  defaultLocale: r.default_locale,
  localeFallbacks: r.locale_fallbacks,
  countries: r.countries,
  priceChain: r.price_chain,
  storePriceForDelivery: r.store_price_for_delivery,
  featureFlags: r.feature_flags,
  providers: r.providers,
  version: r.version,
  updatedAt: new Date(r.updated_at).toISOString(),
});

const values = (tenantId: string, s: StorefrontInput, version: number, at: Date) => [
  tenantId,
  s.key,
  s.name,
  s.brandKey,
  s.domains,
  s.defaultCountry,
  s.defaultLocale,
  JSON.stringify(s.localeFallbacks),
  JSON.stringify(s.countries),
  s.priceChain,
  s.storePriceForDelivery,
  JSON.stringify(s.featureFlags),
  JSON.stringify(s.providers),
  version,
  at,
];

class PgStorefronts implements StorefrontRepository {
  constructor(private readonly db: Db) {}

  async list(tenantId: string) {
    const r = await this.db.query(
      'SELECT * FROM storefront WHERE tenant_id = $1 ORDER BY store_key',
      [tenantId],
    );
    return r.rows.map(storefrontOf);
  }

  async get(tenantId: string, key: string, lock = false) {
    const r = await this.db.query(
      `SELECT * FROM storefront WHERE tenant_id = $1 AND store_key = $2${lock ? ' FOR UPDATE' : ''}`,
      [tenantId, key],
    );
    return r.rows[0] ? storefrontOf(r.rows[0]) : null;
  }

  async insert(tenantId: string, s: StorefrontInput, at: Date) {
    const r = await this.db.query(
      `INSERT INTO storefront (tenant_id, store_key, name, brand_key, domains, default_country, default_locale,
         locale_fallbacks, countries, price_chain, store_price_for_delivery, feature_flags, providers, version, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      values(tenantId, s, 1, at),
    );
    return storefrontOf(r.rows[0]);
  }

  async update(tenantId: string, s: StorefrontInput, version: number, at: Date) {
    const r = await this.db.query(
      `UPDATE storefront SET name=$3, brand_key=$4, domains=$5, default_country=$6, default_locale=$7,
         locale_fallbacks=$8, countries=$9, price_chain=$10, store_price_for_delivery=$11, feature_flags=$12,
         providers=$13, version=$14, updated_at=$15
       WHERE tenant_id = $1 AND store_key = $2 RETURNING *`,
      values(tenantId, s, version, at),
    );
    return storefrontOf(r.rows[0]);
  }
}

const themeOf = (r: Row): Theme => ({
  brandKey: r.brand_key,
  status: 'published',
  version: r.version,
  tokens: r.tokens,
  assets: r.assets,
  content: r.content,
  publishedAt: new Date(r.published_at).toISOString(),
});

class PgThemes implements ThemeRepository {
  constructor(private readonly db: Db) {}

  async draft(tenantId: string, brandKey: string, lock = false) {
    const r = await this.db.query(
      `SELECT * FROM brand_theme_draft WHERE tenant_id = $1 AND brand_key = $2${lock ? ' FOR UPDATE' : ''}`,
      [tenantId, brandKey],
    );
    const x = r.rows[0];
    return x
      ? { revision: x.revision, tokens: x.tokens, assets: x.assets, content: x.content }
      : null;
  }

  async saveDraft(tenantId: string, brandKey: string, b: ThemeBody, revision: number) {
    await this.db.query(
      `INSERT INTO brand_theme_draft (tenant_id, brand_key, revision, tokens, assets, content)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (tenant_id, brand_key) DO UPDATE
         SET revision = EXCLUDED.revision, tokens = EXCLUDED.tokens, assets = EXCLUDED.assets, content = EXCLUDED.content`,
      [
        tenantId,
        brandKey,
        revision,
        JSON.stringify(b.tokens),
        JSON.stringify(b.assets),
        JSON.stringify(b.content),
      ],
    );
  }

  async published(tenantId: string, brandKey: string, version?: number) {
    const r = await this.db.query(
      `SELECT * FROM brand_theme WHERE tenant_id = $1 AND brand_key = $2 AND ($3::int IS NULL OR version = $3)
       ORDER BY version DESC LIMIT 1`,
      [tenantId, brandKey, version ?? null],
    );
    return r.rows[0] ? themeOf(r.rows[0]) : null;
  }

  async latestVersion(tenantId: string, brandKey: string) {
    const r = await this.db.query(
      'SELECT COALESCE(MAX(version), 0) AS v FROM brand_theme WHERE tenant_id = $1 AND brand_key = $2',
      [tenantId, brandKey],
    );
    return Number(r.rows[0].v);
  }

  async publish(tenantId: string, brandKey: string, b: ThemeBody, version: number, at: Date) {
    const r = await this.db.query(
      `INSERT INTO brand_theme (tenant_id, brand_key, version, tokens, assets, content, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        tenantId,
        brandKey,
        version,
        JSON.stringify(b.tokens),
        JSON.stringify(b.assets),
        JSON.stringify(b.content),
        at,
      ],
    );
    return themeOf(r.rows[0]);
  }
}

/** One PostgreSQL transaction per unit of work; state and outbox rows commit together (D-17). */
export class PgUnitOfWork implements UnitOfWork {
  constructor(private readonly pool: pg.Pool) {}

  async run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const tx: Tx = {
        tenants: {
          async ensure(id) {
            await db.query(
              'INSERT INTO tenant (id, name) VALUES ($1,$1) ON CONFLICT (id) DO NOTHING',
              [id],
            );
          },
        },
        storefronts: new PgStorefronts(db),
        themes: new PgThemes(db),
        outbox: new PgOutboxWriter(db),
      };
      const out = await work(tx);
      await db.query('COMMIT');
      return out;
    } catch (err) {
      await db.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      db.release();
    }
  }
}
