import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { HealthController } from './health.controller.js';
import { DEPS, ProblemFilter, ScopeGuard, type ApiDeps } from './http.js';
import { StoreConfigController } from './store-config.controller.js';

/** Builds the Nest module around the services made by the composition root. */
export function createAppModule(deps: ApiDeps) {
  @Module({
    controllers: [HealthController, StoreConfigController],
    providers: [
      { provide: DEPS, useValue: deps },
      { provide: APP_GUARD, useClass: ScopeGuard },
      { provide: APP_FILTER, useClass: ProblemFilter },
    ],
  })
  class AppModule {}
  return AppModule;
}
