import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import client from 'prom-client';
import { DEPS, type ApiDeps } from './http.js';

const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

@Controller()
export class HealthController {
  constructor(@Inject(DEPS) private readonly d: ApiDeps) {}

  @Get('health/live')
  live() {
    return { status: 'up' };
  }

  @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const checks = await this.d.ready();
    const ok = Object.values(checks).every(Boolean);
    if (!ok) res.status(503);
    return { status: ok ? 'up' : 'down', checks };
  }

  @Get('metrics')
  async metrics(@Res() res: Response) {
    res.type(registry.contentType).send(await registry.metrics());
  }
}
