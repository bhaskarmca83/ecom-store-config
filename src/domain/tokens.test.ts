import { describe, expect, it } from 'vitest';
import { validateTokens } from './tokens.js';

describe('validateTokens', () => {
  it('accepts groups, tokens and aliases', () => {
    expect(
      validateTokens({
        color: { $type: 'color', brand: { $value: '#fff' }, action: { $value: '{color.brand}' } },
        space: { sm: { $value: '4px', $type: 'dimension', $description: 'small' } },
      }),
    ).toEqual([]);
  });
  it('rejects a leaf that is not a token', () => {
    expect(validateTokens({ color: { brand: '#fff' } })[0]).toMatch(
      /color.brand: must be a group or a token/,
    );
  });
  it('rejects an alias to nothing and an alias cycle', () => {
    expect(validateTokens({ a: { $value: '{b.c}' } })[0]).toMatch(/does not exist/);
    expect(validateTokens({ a: { $value: '{b}' }, b: { $value: '{a}' } }).join()).toMatch(/cycle/);
  });
  it('rejects empty values and names with dots or braces', () => {
    expect(validateTokens({ a: { $value: null } })[0]).toMatch(/\$value is empty/);
    expect(validateTokens({ 'a.b': { $value: 1 } })[0]).toMatch(/names must not contain/);
  });
  it('rejects a non-object', () => {
    expect(validateTokens([])).toEqual(['tokens: must be an object']);
  });
});
