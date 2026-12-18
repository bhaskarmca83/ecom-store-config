// Copies the store-config contract and the shared schemas it references from ecom-contracts into ./contracts,
// so contract tests run without the other repo. Usage: pnpm contracts:sync [path-to-ecom-contracts | git-ref]
// With no argument it reads main from GitHub using the gh CLI.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';

const FILES = [
  'openapi/store-config.yaml',
  'schemas/common/problem.schema.json',
  'schemas/events/envelope.schema.json',
  'schemas/events/store-config-changed.v1.schema.json',
  'schemas/events/brand-theme-published.v1.schema.json',
];
const arg = process.argv[2];
for (const f of FILES) {
  const dest = `contracts/${f}`;
  mkdirSync(dest.slice(0, dest.lastIndexOf('/')), { recursive: true });
  if (arg && existsSync(arg)) cpSync(`${arg}/${f}`, dest);
  else {
    const ref = arg ?? 'main';
    const out = execFileSync('gh', [
      'api',
      `repos/bhaskarmca83/ecom-contracts/contents/${f}?ref=${ref}`,
      '--jq',
      '.content',
    ]);
    writeFileSync(dest, Buffer.from(out.toString().trim(), 'base64'));
  }
}
console.log(`Synced ${FILES.length} files into contracts/`);
