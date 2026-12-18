# ecom-store-config

Tenants, **storefronts**, markets and **brand themes** for the ecommerce platform (Jira ECOM-48). A storefront says which countries it sells in, with currency, languages and tax mode; the price scope chain; **feature flags**; and which **provider** each optional capability uses (tax, shipping, stock, payment). Other modules and the storefront read this; every change publishes an event.

API contract: `ecom-contracts` `openapi/store-config.yaml` and `asyncapi/store-config.yaml` (vendored copy in `contracts/`, refresh with `pnpm contracts:sync`). The one contract addition for this module is `Storefront.providers` (ecom-contracts PR #15). Design: TDD 2 section 2.1, TDD 3 section 2.1, components ECOM-D34, ERD ECOM-D09.

NestJS on `ecom-sdk` (installed by git tag `v0.1.0`, no token needed), hexagonal layers, its own PostgreSQL, transactional outbox to Kafka, tenant id on every table. It reads no events.

**Brand selection stays build-time** (D-13): a storefront deployment picks its brand by configuration. There is no admin screen here; the theme endpoints are API only, for tooling and the later back-office.

## Run it

You need Docker and Node 22 with pnpm 10. Ports are non-default on purpose (Postgres 15441, Kafka 19099, API 3018).

```bash
docker compose up --build            # API on http://localhost:3018
docker compose run --rm seed         # demo storefront "default-store" and the default brand theme
curl localhost:3018/api/v1/store-config/storefronts/default-store
```

`AUTH_MODE=off` is for local use only and is refused when `NODE_ENV=production`. With `AUTH_MODE=jwt` (the default) set `AUTH_ISSUER`, `AUTH_AUDIENCE`, `AUTH_JWKS_URL`.

## Tests

```bash
pnpm test               # unit + integration (starts a throw-away Postgres with Testcontainers)
pnpm test:unit          # no Docker needed
pnpm check              # typecheck, lint, layer rules, all tests
```

Without Docker, point the integration tests at any throw-away Postgres: `TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres pnpm test`. Each test file creates its own database. Tests never touch the demo database. The Kafka publish path is the SDK's outbox publisher (tested in `ecom-sdk`); this module tests that the events land in the outbox and match the contract schemas.

## What it does

| Operation                                                         | Scope                | Notes                                                                                                                                                         |
| ----------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/store-config/storefronts`, `/storefronts/{storeKey}` | public               | `ETag` (the version), `Cache-Control: public, max-age=30`, `304` on `If-None-Match`                                                                           |
| `PUT /storefronts/{storeKey}`                                     | `store-config:write` | `If-Match` (`"0"` = must not exist, stale = 412). Saving identical content changes nothing and publishes nothing. Inconsistent content is 422 with `problems` |
| `GET /themes/{brandKey}`                                          | public               | latest published, or `?version=N` for rollback. Copy and menus come back in the `Accept-Language` language (es-MX, es, default)                               |
| `GET /theme-drafts/{brandKey}`                                    | `store-config:read`  | draft with all languages; `no-store`                                                                                                                          |
| `PUT /theme-drafts/{brandKey}`                                    | `store-config:write` | tokens must be valid W3C design tokens (groups, `$value`, aliases that resolve, no cycles)                                                                    |
| `POST /theme-drafts/{brandKey}/publish`                           | `store-config:write` | next version number, old versions stay readable; publishes `BrandThemePublished`                                                                              |

Events (outbox, then Kafka): `StoreConfigChanged` with the sections that changed (`general`, `countries`, `locales`, `price-chain`, `feature-flags`, `providers`, `domains`, `brand`) and `BrandThemePublished`.

### Rules

- A storefront needs its `defaultCountry` among its countries, `defaultLocale` among that country's locales, and `country` in its price chain, so every shopper can be priced.
- **Providers** per storefront: `tax`, `shipping`, `stock`, `payment`, each `none` (capability off), `http` (the platform module, default) or a plugin name. A missing key means the reading module keeps its own environment setting. Turning tax or shipping off is a data change here, not a fork.
- Draft previews (FR-STF-07): with `PREVIEW_BASE_URL` and `PREVIEW_SECRET` set, a draft carries a signed link (HMAC-SHA256 over brand, revision and expiry, valid `PREVIEW_TTL_SECONDS`, default 15 minutes). The storefront verifies it with the same secret. Without them `previewUrl` is null.
- Tenant: from the verified token; the `X-Tenant-Id` header is used only on public reads and when `AUTH_MODE=off`. A tenant row is created on first write.

### Extending it

`ConfigValidator` SPI (`src/app/spi.ts`) lets a company add rules (for example "every storefront needs a domain", or a colour-contrast check) through a plugin listed in `PLUGINS`; the default accepts everything beyond the built-in checks.

## Choices not in the TDD

- Countries, locale fallbacks and providers are JSON columns on `storefront`, not child tables (they are always read together; ERD D09 is the logical model).
- No `brand_content` table: copy and menus are part of the theme, versioned and published with the tokens.
- No storefront delete and no tenant endpoints: the contract has none. `changeType: deleted` is unused.
- Provider values are free-form names, validated by shape only. A module that sees an unknown name fails at its own start-up, as checkout does today.

## Open points

- Other modules still read their own environment settings. Moving checkout, shipping and tax to read `providers` is a follow-up per module.
- Storefront domain-to-storefront lookup (`GET ?domain=`) is not in the contract yet.
