import {
  Catch,
  Inject,
  Injectable,
  SetMetadata,
  type ArgumentsHost,
  type CanActivate,
  type ExceptionFilter,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { requireScope, type Principal } from '@ecom/sdk-auth';
import { DomainError, toProblemDetails } from '@ecom/sdk-core';
import { StoreConfigError, invalid } from '../app/errors.js';
import type { Logger } from '../app/logger.js';
import type { StorefrontService } from '../app/storefront-service.js';
import type { ThemeService } from '../app/theme-service.js';

export interface Authenticator {
  verify(authorization: string | undefined): Promise<Principal>;
}

/** Everything the controllers need. Built once by the composition root. */
export interface ApiDeps {
  storefronts: StorefrontService;
  themes: ThemeService;
  auth: Authenticator;
  defaultTenantId: string;
  ready: () => Promise<Record<string, boolean>>;
  log: Logger;
}

export const DEPS = Symbol('API_DEPS');

/** For local use and single-tenant installs: every caller is trusted. Never use in production. */
export class OpenAuthenticator implements Authenticator {
  async verify(): Promise<Principal> {
    return {
      subject: 'anonymous',
      roles: [],
      scopes: ['store-config:read', 'store-config:write'],
    };
  }
}

export type Scope = 'store-config:read' | 'store-config:write';
export const SCOPE_KEY = 'store-config:scope';
/** Declares the OAuth2 scope a route needs (from the OpenAPI spec). Routes without one are public. */
export const RequireScope = (scope: Scope) => SetMetadata(SCOPE_KEY, scope);

const principals = new WeakMap<Request, Principal>();

/** Verifies the bearer token and checks the scope a route declares. */
@Injectable()
export class ScopeGuard implements CanActivate {
  constructor(
    @Inject(DEPS) private readonly d: ApiDeps,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const scope = this.reflector.getAllAndOverride<Scope | undefined>(SCOPE_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!scope) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const principal = await this.d.auth.verify(req.header('authorization'));
    requireScope(principal, scope);
    principals.set(req, principal);
    return true;
  }
}

/**
 * The tenant of a request. Authenticated routes trust only the verified token (a client header is ignored when
 * the token carries a tenant); public routes read the header the gateway sets, else the default tenant.
 */
export function tenantOf(req: Request, d: ApiDeps): string {
  return principals.get(req)?.tenantId ?? req.header('x-tenant-id') ?? d.defaultTenantId;
}

/** Maps every error to RFC 9457 problem details; unknown errors are logged and hidden. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(@Inject(DEPS) private readonly d: ApiDeps) {}

  catch(err: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const known = toDomain(err);
    if (!known) this.d.log.error('unhandled error', { error: String(err) });
    const problem = toProblemDetails(known ?? err);
    res.status(problem.status).type('application/problem+json').json(problem);
  }
}

function toDomain(err: unknown): DomainError | undefined {
  if (err instanceof DomainError) return err;
  const e = err as { status?: number; type?: string; message?: string; getStatus?: () => number };
  if (e?.type === 'entity.parse.failed') return invalid('The body is not valid JSON');
  if (e?.type === 'entity.too.large')
    return new StoreConfigError('STORE_CONFIG_INVALID', 413, 'The body is too large');
  const status = e?.getStatus?.() ?? e?.status;
  if (typeof status === 'number' && status < 500)
    return new StoreConfigError(
      status === 404 ? 'STORE_CONFIG_NOT_FOUND' : 'STORE_CONFIG_INVALID',
      status,
      status === 404 ? 'No such route' : String(e?.message ?? 'Bad request'),
    );
  return undefined;
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const first = r.error.issues[0];
    throw invalid(`${first?.path.join('.') || 'request'}: ${first?.message ?? 'invalid'}`);
  }
  return r.data;
}

/** If-Match as a version number: `"3"`, `3` or `W/"3"`; `*` and a missing header mean no check. */
export function expectedVersion(req: Request): number | undefined {
  const v = req.header('if-match')?.trim();
  if (!v || v === '*') return undefined;
  const n = /^(?:W\/)?"?(\d+)"?$/.exec(v)?.[1];
  if (n === undefined) throw invalid('If-Match must be the ETag you read, for example "3"');
  return Number(n);
}
