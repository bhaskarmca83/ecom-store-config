import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { storefrontInput, themeInput, keyParam } from '../app/input.js';
import { DEPS, RequireScope, expectedVersion, parse, tenantOf, type ApiDeps } from './http.js';

const rollbackBody = z.object({ version: z.number().int().min(1) }).strict();
const versionQuery = z.object({ version: z.coerce.number().int().min(1).optional() });

/** Config is read on every page render, so reads are cacheable: ETag plus a short max-age, 304 when unchanged. */
const CACHE = 'public, max-age=30';

function etagged<T>(req: Request, res: Response, etag: string, body: T): T | undefined {
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', CACHE);
  const inm = req.header('if-none-match');
  if (inm && inm.split(',').some((t) => t.trim().replace(/^W\//, '') === etag)) {
    res.status(304);
    return undefined;
  }
  return body;
}

@Controller('api/v1/store-config')
export class StoreConfigController {
  constructor(@Inject(DEPS) private readonly d: ApiDeps) {}

  @Get('storefronts')
  @Header('Cache-Control', CACHE)
  async list(@Req() req: Request) {
    return { items: await this.d.storefronts.list(tenantOf(req, this.d)) };
  }

  @Get('storefronts/:storeKey')
  async get(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('storeKey') key: string,
  ) {
    const s = await this.d.storefronts.get(tenantOf(req, this.d), parse(keyParam, key));
    return etagged(req, res, `"${s.version}"`, s);
  }

  @Put('storefronts/:storeKey')
  @RequireScope('store-config:write')
  async put(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('storeKey') key: string,
    @Body() body: unknown,
  ) {
    const input = parse(storefrontInput, body);
    const s = await this.d.storefronts.upsert(
      tenantOf(req, this.d),
      parse(keyParam, key),
      input,
      expectedVersion(req),
    );
    res.setHeader('ETag', `"${s.version}"`);
    return s;
  }

  @Get('themes/:brandKey')
  async theme(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('brandKey') brand: string,
    @Query() query: unknown,
  ) {
    const q = parse(versionQuery, query);
    res.setHeader('Vary', 'Accept-Language');
    const t = await this.d.themes.published(
      tenantOf(req, this.d),
      parse(keyParam, brand),
      q.version,
      req.header('accept-language'),
    );
    // Same version, different language gives different copy, so the language is part of the tag.
    const lang = (req.header('accept-language') ?? '').split(',')[0]?.trim() ?? '';
    return etagged(req, res, `"${t.version}${lang ? `-${lang}` : ''}"`, t);
  }

  @Get('theme-drafts/:brandKey')
  @RequireScope('store-config:read')
  async draft(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('brandKey') brand: string,
  ) {
    const t = await this.d.themes.draft(tenantOf(req, this.d), parse(keyParam, brand));
    res.setHeader('ETag', `"${t.revision}"`);
    res.setHeader('Cache-Control', 'no-store');
    return withoutRevision(t);
  }

  @Put('theme-drafts/:brandKey')
  @RequireScope('store-config:write')
  async saveDraft(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('brandKey') brand: string,
    @Body() body: unknown,
  ) {
    const input = parse(themeInput, body);
    const t = await this.d.themes.saveDraft(
      tenantOf(req, this.d),
      parse(keyParam, brand),
      { tokens: input.tokens, assets: input.assets, content: input.content },
      expectedVersion(req),
    );
    res.setHeader('ETag', `"${t.revision}"`);
    return withoutRevision(t);
  }

  @Post('theme-drafts/:brandKey/publish')
  @HttpCode(200)
  @RequireScope('store-config:write')
  async publish(@Req() req: Request, @Param('brandKey') brand: string) {
    return this.d.themes.publish(
      tenantOf(req, this.d),
      parse(keyParam, brand),
      expectedVersion(req),
    );
  }

  /** Back to an earlier published version: publishes a new version copied from it (history only grows). */
  @Post('themes/:brandKey/rollback')
  @HttpCode(200)
  @RequireScope('store-config:write')
  async rollback(@Req() req: Request, @Param('brandKey') brand: string, @Body() body: unknown) {
    const b = parse(rollbackBody, body);
    return this.d.themes.rollback(
      tenantOf(req, this.d),
      parse(keyParam, brand),
      b.version,
      expectedVersion(req),
    );
  }
}

function withoutRevision<T extends { revision: number }>(t: T): Omit<T, 'revision'> {
  const { revision: _r, ...rest } = t; // eslint-disable-line @typescript-eslint/no-unused-vars
  return rest;
}
