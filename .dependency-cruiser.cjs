/** Hexagonal layer rules (TDD 3 section 1): dependencies point inward. */
module.exports = {
  forbidden: [
    {
      name: 'domain-is-pure',
      severity: 'error',
      from: { path: '^src/domain/' },
      to: { path: '^src/(app|infra|api)/|node_modules' },
    },
    {
      name: 'app-not-on-outer',
      severity: 'error',
      from: { path: '^src/app/' },
      to: { path: '^src/(infra|api)/|node_modules/(express|pg|kafkajs|jose)' },
    },
    {
      name: 'api-not-on-infra',
      severity: 'error',
      from: { path: '^src/api/' },
      to: { path: '^src/infra/' },
    },
    {
      name: 'infra-not-on-api',
      severity: 'error',
      from: { path: '^src/infra/' },
      to: { path: '^src/api/' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    exclude: { path: '\\.test\\.ts$' },
  },
};
