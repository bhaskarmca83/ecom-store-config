/**
 * Validates W3C Design Tokens (DTCG) format: groups are objects, a token is an object with `$value`, `$`-keys are
 * reserved metadata, and every `{group.token}` alias resolves to a token without a cycle.
 * Returns the problems found (empty when valid).
 */
export function validateTokens(tokens: unknown): string[] {
  const problems: string[] = [];
  const found = new Map<string, unknown>();
  const walk = (node: unknown, path: string[]) => {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      problems.push(`${path.join('.') || 'tokens'}: must be a group or a token object`);
      return;
    }
    const obj = node as Record<string, unknown>;
    if ('$value' in obj) {
      if (obj['$value'] === undefined || obj['$value'] === null)
        problems.push(`${path.join('.')}: $value is empty`);
      const type = obj['$type'];
      if (type !== undefined && typeof type !== 'string')
        problems.push(`${path.join('.')}: $type must be a string`);
      found.set(path.join('.'), obj['$value']);
      return;
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k.startsWith('$')) continue; // $type, $description, $extensions on a group
      if (/[{}.]/.test(k)) {
        problems.push(`${[...path, k].join('.')}: names must not contain "{", "}" or "."`);
        continue;
      }
      walk(v, [...path, k]);
    }
  };
  if (typeof tokens !== 'object' || tokens === null || Array.isArray(tokens))
    return ['tokens: must be an object'];
  walk(tokens, []);
  const alias = (v: unknown) => (typeof v === 'string' ? /^\{([^{}]+)\}$/.exec(v)?.[1] : undefined);
  for (const [path, value] of found) {
    const seen = new Set([path]);
    let target = alias(value);
    while (target !== undefined) {
      if (!found.has(target)) {
        problems.push(`${path}: alias {${target}} does not exist`);
        break;
      }
      if (seen.has(target)) {
        problems.push(`${path}: alias cycle through {${target}}`);
        break;
      }
      seen.add(target);
      target = alias(found.get(target));
    }
  }
  return problems;
}
