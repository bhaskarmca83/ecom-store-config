import 'reflect-metadata';
import type { Server } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Kafka, logLevel, type Producer } from 'kafkajs';
import pg from 'pg';
import { TokenVerifier } from '@ecom/sdk-auth';
import { PluginLoader, SpiRegistry, type Plugin } from '@ecom/sdk-ext';
import { KafkaEventPublisher, OutboxPublisher, PgOutboxStore } from '@ecom/sdk-outbox';
import { createAppModule } from './api/app.module.js';
import { OpenAuthenticator, type ApiDeps, type Authenticator } from './api/http.js';
import type { Logger } from './app/logger.js';
import type { Clock } from './app/ports.js';
import { ConfigValidatorSpi, acceptAll } from './app/spi.js';
import { StorefrontService } from './app/storefront-service.js';
import { ThemeService } from './app/theme-service.js';
import type { AppConfig } from './config.js';
import { migrate } from './infra/migrations.js';
import { PgUnitOfWork } from './infra/pg-uow.js';

/** Parts a test or a distribution may replace without editing core code. */
export interface Overrides {
  clock?: Clock;
  spis?: (registry: SpiRegistry) => void;
  /** Plugins compiled into this distribution (D-15); `PLUGINS` picks which are enabled. */
  plugins?: Plugin[];
  auth?: Authenticator;
}

/** Wires the module. The only place that knows every adapter (composition root). */
export async function compose(config: AppConfig, log: Logger, o: Overrides = {}) {
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
  await migrate(pool);
  const uow = new PgUnitOfWork(pool);
  const clock: Clock = o.clock ?? { now: () => new Date() };

  const spis = new SpiRegistry();
  spis.registerDefault(ConfigValidatorSpi, acceptAll);
  o.spis?.(spis);
  const loader = new PluginLoader(spis, o.plugins ?? [], log);
  await loader.load(config.PLUGINS);
  const validator = () => spis.resolve(ConfigValidatorSpi);

  const storefronts = new StorefrontService(uow, validator, clock);
  const themes = new ThemeService(
    uow,
    validator,
    clock,
    {
      baseUrl: config.PREVIEW_BASE_URL,
      secret: config.PREVIEW_SECRET,
      ttlSeconds: config.PREVIEW_TTL_SECONDS,
    },
    config.DEFAULT_LOCALE,
  );

  const auth =
    o.auth ??
    (config.AUTH_MODE === 'jwt'
      ? new TokenVerifier({
          issuer: config.AUTH_ISSUER!,
          audience: config.AUTH_AUDIENCE!,
          jwksUrl: config.AUTH_JWKS_URL!,
        })
      : new OpenAuthenticator());
  if (config.AUTH_MODE === 'off')
    log.warn('AUTH_MODE=off: every endpoint is open. Use AUTH_MODE=jwt outside local use');

  const deps: ApiDeps = {
    storefronts,
    themes,
    auth,
    defaultTenantId: config.DEFAULT_TENANT_ID,
    log,
    ready: async () => ({
      postgres: await pool.query('select 1').then(
        () => true,
        () => false,
      ),
      plugins: loader.healthy(),
    }),
  };
  const app = await NestFactory.create<NestExpressApplication>(createAppModule(deps), {
    logger: ['error', 'warn'],
  });
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: '1mb' });
  await app.init();

  // Background work: the outbox publisher. This module reads no events.
  let producer: Producer | null = null;
  let outbox: OutboxPublisher | null = null;
  const brokers = config.KAFKA_BROKERS?.split(',')
    .map((b) => b.trim())
    .filter(Boolean);
  if (!brokers?.length) log.warn('KAFKA_BROKERS is not set: events stay in the outbox');

  return {
    app,
    pool,
    storefronts,
    themes,
    uow,
    outbox: () => outbox,
    /** Starts the HTTP server and returns once it listens. Port 0 picks a free port. */
    listen: async (port: number) => {
      await app.listen(port);
      return app.getHttpServer() as Server;
    },
    /** Starts the outbox publisher. */
    async startBackground() {
      if (!brokers?.length) return;
      const kafka = new Kafka({
        clientId: config.SERVICE_NAME,
        brokers,
        logLevel: logLevel.NOTHING,
      });
      producer = kafka.producer({ idempotent: true });
      await producer.connect();
      outbox = new OutboxPublisher(
        new PgOutboxStore(pool, { lockName: 'ecom-store-config-outbox' }),
        new KafkaEventPublisher(producer),
        { intervalMs: config.OUTBOX_INTERVAL_MS, logger: log },
      );
      outbox.start();
    },
    async close() {
      outbox?.stop();
      await producer?.disconnect();
      await app.close();
      await pool.end();
    },
  };
}
