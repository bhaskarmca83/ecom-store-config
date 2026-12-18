import type {} from 'vitest';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    pgUrl: string;
  }
}

/**
 * Starts Postgres once for the whole run: a throw-away container that only tests use (project rule: test data
 * stays in QA, never in the demo environment). Each test file creates its own database inside it.
 */
export default async function setup(project: TestProject) {
  // TEST_PG_URL points the tests at an existing throw-away Postgres (for a machine without Docker).
  if (process.env.TEST_PG_URL) {
    project.provide('pgUrl', process.env.TEST_PG_URL);
    return async () => {};
  }
  const pg = await new PostgreSqlContainer('postgres:17').start();
  project.provide('pgUrl', pg.getConnectionUri());
  return async () => {
    await pg.stop();
  };
}
