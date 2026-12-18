import 'reflect-metadata';
import { createLogger } from '@ecom/sdk-core';
import { startTelemetry } from '@ecom/sdk-telemetry';
import { compose } from './compose.js';
import { readConfig } from './config.js';

async function main() {
  const config = readConfig(); // throws on invalid config: the process refuses to start
  const log = createLogger(config.SERVICE_NAME, { level: config.LOG_LEVEL });
  const stopTelemetry = startTelemetry({
    serviceName: config.SERVICE_NAME,
    ...(config.OTLP_ENDPOINT ? { otlpEndpoint: config.OTLP_ENDPOINT } : {}),
  });
  const mod = await compose(config, log);
  await mod.listen(config.PORT);
  log.info('listening', { port: config.PORT });
  await mod.startBackground();
  const stop = () => {
    void mod
      .close()
      .then(() => stopTelemetry())
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  process.stderr.write(`${String(err)}\n`);
  process.exit(1);
});
