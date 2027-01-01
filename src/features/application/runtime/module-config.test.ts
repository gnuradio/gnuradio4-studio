import { expect, it } from 'vitest';
import { validateModuleConfig } from './module-config';
import { validateModule } from './verified-module';

it('copies JSON configuration and rejects non-JSON or oversized values', () => {
  const original = { palette: ['amber'], log: true };
  const saved = validateModuleConfig(original);
  original.palette[0] = 'cyan';
  expect(saved).toEqual({ palette: ['amber'], log: true });
  expect(Object.isFrozen(saved.palette)).toBe(true);
  for (const value of [[], null, { nan: NaN }, { bad: new Date() }, { text: 'a'.repeat(17000) },
    JSON.parse('{"__proto__":{"unexpected":true}}')]) {
    expect(() => validateModuleConfig(value)).toThrow();
  }
});

it('validates the module export contract', () => {
  expect(() => validateModule({ default: () => {} })).toThrow();
  expect(() => validateModule({ mount: () => {}, migrateConfig: 'invalid' })).toThrow();
  expect(validateModule({ mount: () => {} }).mount).toBeTypeOf('function');
});

it('counts the root, containers, and leaves toward the 2,048 value limit', () => {
  const atLimit = { bins: Array(2046).fill(0) };
  expect(validateModuleConfig(atLimit)).toEqual(atLimit);
  expect(() => validateModuleConfig({ bins: [...atLimit.bins, 0] })).toThrow('structural limits');
});

it('counts nesting edges from the root at depth zero', () => {
  const nested = (depth: number) => Array.from({ length: depth }).reduce<unknown>(value => ({ child: value }), 0);
  expect(validateModuleConfig(nested(16))).toEqual(nested(16));
  expect(() => validateModuleConfig(nested(17))).toThrow('structural limits');
});

it('limits keys to 256 UTF-16 code units and rejects reserved names at any depth', () => {
  const key = '😀'.repeat(128);
  expect(validateModuleConfig({ [key]: 1 })).toEqual({ [key]: 1 });
  expect(() => validateModuleConfig({ [key + 'a']: 1 })).toThrow('Invalid configuration key');
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    expect(() => validateModuleConfig({ nested: { [key]: 1 } })).toThrow('Invalid configuration key');
  }
});

it('measures serialized UTF-8 bytes including JSON escapes and punctuation', () => {
  const atLimit = { value: 'é'.repeat(8185) + '\n' };
  expect(new TextEncoder().encode(JSON.stringify(atLimit))).toHaveLength(16384);
  expect(validateModuleConfig(atLimit)).toEqual(atLimit);
  expect(() => validateModuleConfig({ value: atLimit.value + 'a' })).toThrow('16 KiB');
});
