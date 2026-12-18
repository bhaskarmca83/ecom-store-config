import type { OutboxStore } from '@ecom/sdk-outbox';
import type { Storefront, Theme, ThemeBody } from '../domain/types.js';

export interface Clock {
  now(): Date;
}

export type StorefrontInput = Omit<Storefront, 'version' | 'updatedAt'>;

export interface StorefrontRepository {
  list(tenantId: string): Promise<Storefront[]>;
  get(tenantId: string, key: string, lock?: boolean): Promise<Storefront | null>;
  insert(tenantId: string, s: StorefrontInput, at: Date): Promise<Storefront>;
  update(tenantId: string, s: StorefrontInput, version: number, at: Date): Promise<Storefront>;
}

export interface ThemeRepository {
  /** The draft of a brand; `lock` queues concurrent writers. */
  draft(
    tenantId: string,
    brandKey: string,
    lock?: boolean,
  ): Promise<(ThemeBody & { revision: number }) | null>;
  saveDraft(tenantId: string, brandKey: string, body: ThemeBody, revision: number): Promise<void>;
  /** A published version, or the latest when `version` is omitted. */
  published(tenantId: string, brandKey: string, version?: number): Promise<Theme | null>;
  latestVersion(tenantId: string, brandKey: string): Promise<number>;
  publish(
    tenantId: string,
    brandKey: string,
    body: ThemeBody,
    version: number,
    at: Date,
  ): Promise<Theme>;
}

/** Everything one transaction can touch: state and the outbox commit together (D-17). */
export interface Tx {
  tenants: { ensure(tenantId: string): Promise<void> };
  storefronts: StorefrontRepository;
  themes: ThemeRepository;
  outbox: Pick<OutboxStore, 'add'>;
}

export interface UnitOfWork {
  run<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
}
