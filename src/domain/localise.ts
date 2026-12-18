const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;

/** Locales to try for a request, best first: `es-MX` gives es-MX, es, then the default. */
export function localeChain(acceptLanguage: string | undefined, fallback: string): string[] {
  const wanted = (acceptLanguage ?? '')
    .split(',')
    .map((p) => p.trim().split(';')[0] ?? '')
    .filter((l) => /^[A-Za-z]{2}(-[A-Za-z]{2})?$/.test(l))
    .map((l) =>
      l.length === 2
        ? l.toLowerCase()
        : `${l.slice(0, 2).toLowerCase()}-${l.slice(3).toUpperCase()}`,
    );
  const out: string[] = [];
  for (const l of [...wanted, fallback]) {
    for (const c of [l, l.slice(0, 2)]) if (!out.includes(c)) out.push(c);
  }
  return out;
}

const isLocaleMap = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  Object.keys(v).length > 0 &&
  Object.keys(v).every((k) => LOCALE.test(k));

/** Replaces every per-locale map in copy and menus with the text for the first locale of the chain that has one. */
export function localise(value: unknown, chain: string[]): unknown {
  if (isLocaleMap(value)) {
    const hit = chain.find((l) => value[l] !== undefined);
    return localise(hit ? value[hit] : Object.values(value)[0], chain);
  }
  if (Array.isArray(value)) return value.map((v) => localise(v, chain));
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localise(v, chain)]));
  return value;
}
