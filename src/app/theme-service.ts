import { createHmac } from 'node:crypto';
import { buildMessage } from '@ecom/sdk-outbox';
import { localeChain, localise } from '../domain/localise.js';
import { validateTokens } from '../domain/tokens.js';
import type { Theme, ThemeBody } from '../domain/types.js';
import { notFound, staleVersion, StoreConfigError, unprocessable } from './errors.js';
import type { Clock, Tx, UnitOfWork } from './ports.js';
import type { ConfigValidator } from './spi.js';

export const BRAND_THEME_PUBLISHED_TOPIC = 'ecom.store-config.brand-theme-published.v1';

export interface PreviewOptions {
  baseUrl?: string | undefined;
  secret?: string | undefined;
  ttlSeconds: number;
}

export type DraftView = Theme & { revision: number; previewUrl: string | null };

export class ThemeService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly validator: () => ConfigValidator,
    private readonly clock: Clock,
    private readonly preview: PreviewOptions,
    private readonly defaultLocale: string,
  ) {}

  /** The published theme with copy and menus in the request language (fallback chain: es-MX, es, default). */
  async published(
    tenantId: string,
    brandKey: string,
    version: number | undefined,
    acceptLanguage: string | undefined,
  ): Promise<Theme> {
    const t = await this.uow.run((tx) => tx.themes.published(tenantId, brandKey, version));
    if (!t) throw notFound(`Published theme of ${brandKey}`);
    return {
      ...t,
      content: localise(t.content, localeChain(acceptLanguage, this.defaultLocale)) as Record<
        string,
        unknown
      >,
    };
  }

  async draft(tenantId: string, brandKey: string): Promise<DraftView> {
    const d = await this.uow.run(async (tx) => ({
      draft: await tx.themes.draft(tenantId, brandKey),
      latest: await tx.themes.latestVersion(tenantId, brandKey),
    }));
    if (!d.draft) throw notFound(`Draft theme of ${brandKey}`);
    return this.view(brandKey, d.draft, d.latest + 1);
  }

  async saveDraft(
    tenantId: string,
    brandKey: string,
    body: ThemeBody,
    expected: number | undefined,
  ): Promise<DraftView> {
    await this.check(brandKey, body);
    return this.uow.run(async (tx) => {
      await tx.tenants.ensure(tenantId);
      const cur = await tx.themes.draft(tenantId, brandKey, true);
      if (expected !== undefined && expected !== (cur?.revision ?? 0))
        throw staleVersion(`Draft theme of ${brandKey}`);
      const revision = (cur?.revision ?? 0) + 1;
      await tx.themes.saveDraft(tenantId, brandKey, body, revision);
      const next = (await tx.themes.latestVersion(tenantId, brandKey)) + 1;
      return this.view(brandKey, { ...body, revision }, next);
    });
  }

  /** Publishes the draft as the next version; older versions stay readable. */
  async publish(tenantId: string, brandKey: string, expected: number | undefined): Promise<Theme> {
    return this.uow.run(async (tx) => {
      const draft = await tx.themes.draft(tenantId, brandKey, true);
      if (!draft) throw notFound(`Draft theme of ${brandKey}`);
      if (expected !== undefined && expected !== draft.revision)
        throw staleVersion(`Draft theme of ${brandKey}`);
      return this.publishBody(tx, tenantId, brandKey, draft);
    });
  }

  /**
   * Goes back to an earlier published version by publishing a NEW version that copies it (history only grows, the
   * version stays readable). The draft is replaced by the same copy, so the next edit starts from what is live.
   * `expected` is the draft revision the caller saw, as for publish.
   */
  async rollback(
    tenantId: string,
    brandKey: string,
    toVersion: number,
    expected: number | undefined,
  ): Promise<Theme> {
    return this.uow.run(async (tx) => {
      const draft = await tx.themes.draft(tenantId, brandKey, true);
      if (expected !== undefined && expected !== (draft?.revision ?? 0))
        throw staleVersion(`Draft theme of ${brandKey}`);
      const target = await tx.themes.published(tenantId, brandKey, toVersion);
      if (!target || target.version !== toVersion)
        throw notFound(`Version ${toVersion} of the theme of ${brandKey}`);
      const latest = await tx.themes.latestVersion(tenantId, brandKey);
      if (toVersion === latest)
        throw new StoreConfigError(
          'STORE_CONFIG_ALREADY_LIVE',
          409,
          `Version ${toVersion} of ${brandKey} is already the live version`,
        );
      const body: ThemeBody = {
        tokens: target.tokens,
        assets: target.assets,
        content: target.content,
      };
      const revision = (draft?.revision ?? 0) + 1;
      await tx.tenants.ensure(tenantId);
      await tx.themes.saveDraft(tenantId, brandKey, body, revision);
      return this.publishBody(tx, tenantId, brandKey, body);
    });
  }

  private async publishBody(
    tx: Tx,
    tenantId: string,
    brandKey: string,
    draft: ThemeBody,
  ): Promise<Theme> {
    await this.check(brandKey, draft); // a plugin rule may have changed since the body was saved
    const previous = await tx.themes.latestVersion(tenantId, brandKey);
    const version = previous + 1;
    const at = this.clock.now();
    const theme = await tx.themes.publish(tenantId, brandKey, draft, version, at);
    await tx.outbox.add([
      buildMessage({
        source: 'ecom/store-config',
        type: BRAND_THEME_PUBLISHED_TOPIC,
        topic: BRAND_THEME_PUBLISHED_TOPIC,
        aggregateId: brandKey,
        tenantId,
        data: {
          brandKey,
          version,
          previousVersion: previous || null,
          publishedAt: at.toISOString(),
        },
      }),
    ]);
    return theme;
  }

  private async check(brandKey: string, body: ThemeBody) {
    const problems = [
      ...validateTokens(body.tokens),
      ...(await this.validator().theme(brandKey, body)),
    ];
    if (problems.length)
      throw unprocessable('STORE_CONFIG_THEME_INVALID', problems[0]!, { problems });
  }

  private view(
    brandKey: string,
    d: ThemeBody & { revision: number },
    nextVersion: number,
  ): DraftView {
    return {
      brandKey,
      status: 'draft',
      version: nextVersion,
      tokens: d.tokens,
      assets: d.assets,
      content: d.content,
      publishedAt: null,
      revision: d.revision,
      previewUrl: this.previewUrl(brandKey, d.revision),
    };
  }

  /** Signed, short-lived link for the storefront to show a draft (FR-STF-07). Null when preview is not configured. */
  private previewUrl(brandKey: string, revision: number): string | null {
    const { baseUrl, secret, ttlSeconds } = this.preview;
    if (!baseUrl || !secret) return null;
    const exp = Math.floor(this.clock.now().getTime() / 1000) + ttlSeconds;
    const sig = createHmac('sha256', secret).update(`${brandKey}.${revision}.${exp}`).digest('hex');
    const u = new URL(baseUrl);
    u.searchParams.set('brand', brandKey);
    u.searchParams.set('rev', String(revision));
    u.searchParams.set('exp', String(exp));
    u.searchParams.set('sig', sig);
    return u.toString();
  }
}
